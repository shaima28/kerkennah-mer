// ==========================================================
// carnet.js — Carnet de pêche (secondaire) + export / sauvegarde
// ----------------------------------------------------------
// Repris de la V1. L'app est maintenant centrée sur la navigation ;
// le carnet reste disponible dans l'onglet « Plus ».
// ==========================================================

import * as db from "./db.js";
import * as geo from "./geo.js";
import {
  $, echapper, toast, ouvrirModale, fermerModale, demanderConfirmation,
  maintenantLocal, vibrer, lireNombre, virgule,
} from "./ui.js";
import { t, cle, u } from "./langue.js";

// Espèces et types de filet : ENREGISTRÉS en français (fichiers CSV identiques quelle que soit
// la langue), AFFICHÉS dans la langue choisie avec t().
const ESPECES = [
  cle("Seiche"), cle("Poulpe"), cle("Calamar"), cle("Crevette"), cle("Sar"), cle("Daurade"), cle("Loup (bar)"),
  cle("Rouget"), cle("Mulet"), cle("Saupe"), cle("Pageot"), cle("Sole"), cle("Marbré"), cle("Bogue"),
  cle("Raie"), cle("Crabe bleu"), cle("Autre"),
];
const TYPES_FILET = [cle("Trémail"), cle("Filet maillant"), cle("Monofilament"), cle("Filet à seiche")];

let ctx = null;   // { position: () => pos|null, rafraichir: async () => void }

export function initCarnet(contexte) {
  ctx = contexte;
  $("#btn-releve-charfia").addEventListener("click", ouvrirReleveCharfia);
  $("#btn-releve-filet").addEventListener("click", ouvrirReleveFilet);
  $("#btn-export-csv").addEventListener("click", exporterCSV);
  $("#btn-sauvegarde").addEventListener("click", sauvegarder);
  $("#btn-restaurer").addEventListener("click", () => $("#fichier-restaurer").click());
  $("#fichier-restaurer").addEventListener("change", restaurer);
}

// ---------------- Formulaires de relève ----------------

function ligneCaptureHTML() {
  return `<div class="ligne-capture">
    <select class="espece">${ESPECES.map((e) => `<option value="${e}">${t(e)}</option>`).join("")}</select>
    <input class="kg" type="text" inputmode="decimal" placeholder="${u("kg")}">
    <button class="btn-petit retirer" title="${t("Retirer")}">✕</button>
  </div>`;
}

function brancherCaptures(boite) {
  const zone = boite.querySelector("#captures");
  const brancherRetirer = () => zone.querySelectorAll(".retirer").forEach((b) => {
    b.onclick = () => b.closest(".ligne-capture").remove();
  });
  boite.querySelector("#ajouter-espece").addEventListener("click", () => {
    zone.insertAdjacentHTML("beforeend", ligneCaptureHTML());
    brancherRetirer();
  });
  brancherRetirer();
}

function lireCaptures(boite) {
  return [...boite.querySelectorAll(".ligne-capture")]
    .map((l) => ({ espece: l.querySelector(".espece").value, kg: lireNombre(l.querySelector(".kg").value) }))
    .filter((c) => c.kg != null && c.kg >= 0);
}

const champsCommuns = () => `
  <label>${t("Prises")}</label>
  <div id="captures">${ligneCaptureHTML()}</div>
  <button class="btn-gros btn-discret" id="ajouter-espece">${t("+ espèce")}</button>
  <label for="champ-note">${t("Note (facultatif)")}</label>
  <textarea id="champ-note" rows="2" placeholder="${t("vent, état de la mer…")}"></textarea>
  <div class="actions">
    <button class="btn-gros btn-discret" id="annuler">${t("Annuler")}</button>
    <button class="btn-gros btn-principal" id="valider">${t("Enregistrer")}</button>
  </div>`;

async function confirmerSiVide(captures) {
  return captures.length > 0 ||
    demanderConfirmation(t("Aucune prise saisie. Enregistrer quand même (relève vide) ?"));
}

/** Relève de CHARFIA : emplacement fixe. */
async function ouvrirReleveCharfia() {
  const charfias = (await db.lireTout("points")).filter((p) => p.type === "charfia");
  if (charfias.length === 0) {
    toast(t("Ajoute d'abord ta charfia : Carte → Marquer → Charfia"));
    return;
  }
  const boite = ouvrirModale(`
    <h2>${t("🌴 Relève de charfia")}</h2>
    <label for="champ-point">${t("Charfia")}</label>
    <select id="champ-point">${charfias.map((c) => `<option value="${c.id}">${echapper(c.nom)}</option>`).join("")}</select>
    <label for="champ-date">${t("Date et heure de la relève")}</label>
    <input id="champ-date" type="datetime-local" value="${maintenantLocal()}">
    ${champsCommuns()}`);
  brancherCaptures(boite);
  boite.querySelector("#annuler").addEventListener("click", fermerModale);
  boite.querySelector("#valider").addEventListener("click", async () => {
    const point = charfias.find((c) => c.id === boite.querySelector("#champ-point").value);
    const captures = lireCaptures(boite);
    const dateReleve = new Date(boite.querySelector("#champ-date").value || Date.now()).toISOString();
    const note = boite.querySelector("#champ-note").value.trim();
    if (!(await confirmerSiVide(captures))) return;
    await db.enregistrer("releves", {
      id: db.nouvelId(), technique: "charfia", pointId: point.id, pointNom: point.nom,
      lat: point.lat, lon: point.lon, datePose: null, dateReleve,
      typeFilet: null, longueur_m: null, captures, note, creeLe: new Date().toISOString(),
    });
    fermerModale(); vibrer(); toast(t("Relève enregistrée"));
    await ctx.rafraichir();
  });
}

/** Relève de FILET : idéalement marqué à la pose (« Filet posé ») → position + durée. */
async function ouvrirReleveFilet() {
  const filets = (await db.lireTout("points"))
    .filter((p) => p.type === "filet" && p.statut === "pose")
    .sort((a, b) => b.creeLe.localeCompare(a.creeLe));
  const boite = ouvrirModale(`
    <h2>${t("🕸️ Relève de filet")}</h2>
    <label for="champ-point">${t("Quel filet ?")}</label>
    <select id="champ-point">
      ${filets.map((f) => `<option value="${f.id}">${echapper(f.nom)} ${t`(posé ${geo.formaterDate(f.creeLe)})`}</option>`).join("")}
      <option value="">${t("— Pose non marquée : utiliser ma position actuelle —")}</option>
    </select>
    <label for="champ-pose">${t("Heure de pose")}</label>
    <input id="champ-pose" type="datetime-local">
    <label for="champ-date">${t("Heure de relève")}</label>
    <input id="champ-date" type="datetime-local" value="${maintenantLocal()}">
    <label for="champ-type">${t("Type de filet")}</label>
    <input id="champ-type" list="liste-types-filet" placeholder="${t("ex. Trémail")}">
    <datalist id="liste-types-filet">${TYPES_FILET.map((tf) => `<option value="${t(tf)}">`).join("")}</datalist>
    <label for="champ-longueur">${t("Longueur (m, facultatif)")}</label>
    <input id="champ-longueur" type="text" inputmode="decimal">
    ${champsCommuns()}`);
  brancherCaptures(boite);

  const selPoint = boite.querySelector("#champ-point");
  const champPose = boite.querySelector("#champ-pose");
  const majHeurePose = () => {
    const f = filets.find((x) => x.id === selPoint.value);
    champPose.value = f ? maintenantLocal(new Date(f.creeLe)) : "";
  };
  selPoint.addEventListener("change", majHeurePose);
  majHeurePose();

  boite.querySelector("#annuler").addEventListener("click", fermerModale);
  boite.querySelector("#valider").addEventListener("click", async () => {
    const filet = filets.find((x) => x.id === selPoint.value) || null;
    const pos = ctx.position();
    if (!filet && !pos) { toast(t("Position GPS pas encore trouvée")); return; }
    const captures = lireCaptures(boite);
    const dateReleve = new Date(boite.querySelector("#champ-date").value || Date.now()).toISOString();
    const valeurPose = champPose.value;
    const typeFilet = boite.querySelector("#champ-type").value.trim();
    const longueur = lireNombre(boite.querySelector("#champ-longueur").value);
    const note = boite.querySelector("#champ-note").value.trim();
    if (!(await confirmerSiVide(captures))) return;
    await db.enregistrer("releves", {
      id: db.nouvelId(), technique: "filet",
      pointId: filet?.id || null, pointNom: filet?.nom || t("Filet non marqué"),
      lat: filet ? filet.lat : pos.lat, lon: filet ? filet.lon : pos.lon,
      datePose: valeurPose ? new Date(valeurPose).toISOString() : null, dateReleve,
      typeFilet, longueur_m: longueur, captures, note, creeLe: new Date().toISOString(),
    });
    if (filet) {   // le filet n'est plus en mer
      filet.statut = "releve";
      filet.dateReleve = dateReleve;
      await db.enregistrer("points", filet);
    }
    fermerModale(); vibrer(); toast(t("Relève enregistrée"));
    await ctx.rafraichir();
  });
}

// ---------------- Liste des relèves ----------------

const totalKg = (r) => r.captures.reduce((s, c) => s + c.kg, 0);

export async function dessinerReleves() {
  const releves = (await db.lireTout("releves"))
    .sort((a, b) => b.dateReleve.localeCompare(a.dateReleve)).slice(0, 30);
  const ul = $("#liste-releves");
  if (releves.length === 0) {
    ul.innerHTML = `<li class="vide">${t("Aucune relève pour l'instant.")}</li>`;
    return;
  }
  ul.innerHTML = releves.map((r) => {
    const detail = r.captures.map((c) => `${t(c.espece)} ${virgule(c.kg)} ${u("kg")}`).join(t(", ")) || t("rien");
    const duree = r.datePose ? ` · ${t`${geo.formaterDuree(r.datePose, r.dateReleve)} en mer`}` : "";
    return `<li data-id="${r.id}">
      <span class="pastille">${r.technique === "charfia" ? "🌴" : "🕸️"}</span>
      <div class="infos">
        <div class="titre">${echapper(r.pointNom)} — ${virgule(totalKg(r))} ${u("kg")}</div>
        <div class="sous-titre">${geo.formaterDate(r.dateReleve)}${duree}<br>${echapper(detail)}</div>
      </div></li>`;
  }).join("");
  ul.querySelectorAll("li[data-id]").forEach((li) =>
    li.addEventListener("click", async () => {
      if (await demanderConfirmation(t("Supprimer cette relève ?"), t("Supprimer"), true)) {
        await db.supprimer("releves", li.dataset.id);
        await ctx.rafraichir();
      }
    }));
}

export async function dessinerStats() {
  const [p, m, tr, r] = await Promise.all(db.TABLES.map((x) => db.lireTout(x)));
  $("#stats").textContent =
    t`Sur ce téléphone : ${p.length} points · ${tr.length} sorties · ${m.length} profondeurs · ${r.length} relèves.`;
}

// ---------------- Export CSV / sauvegarde ----------------
// CSV : séparateur « ; » + BOM UTF-8 (Excel en français), point décimal (pandas).

function enCSV(entetes, lignes) {
  const cellule = (v) => {
    if (v == null) return "";
    const s = String(v);
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "﻿" + [entetes.join(";"), ...lignes.map((l) => l.map(cellule).join(";"))].join("\n");
}

/**
 * Menu « Partager » d'Android (WhatsApp, Gmail, Drive…) si disponible, sinon téléchargement.
 * Retourne false si le pêcheur a annulé le partage, true sinon (partagé ou téléchargé).
 */
async function partagerFichiers(fichiers, titre) {
  if (navigator.canShare && navigator.canShare({ files: fichiers })) {
    try { await navigator.share({ files: fichiers, title: titre }); return true; } catch (e) {
      if (e.name === "AbortError") return false;
    }
  }
  for (const f of fichiers) {
    const url = URL.createObjectURL(f);
    const a = Object.assign(document.createElement("a"), { href: url, download: f.name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  return true;
}

const horodatage = () => new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");

async function exporterCSV() {
  const [points, profondeurs, traces, releves] = await Promise.all(db.TABLES.map((tb) => db.lireTout(tb)));
  const h = horodatage();
  const type = { type: "text/csv" };

  const csvPoints = enCSV(
    ["id", "type", "nom", "lat", "lon", "precision_m", "origine", "cree_le", "statut", "date_releve", "note"],
    points.map((p) => [p.id, p.type, p.nom, p.lat, p.lon, p.precision_m, p.origine, p.creeLe, p.statut, p.dateReleve, p.note]));
  const csvProf = enCSV(["id", "lat", "lon", "precision_m", "profondeur_m", "date"],
    profondeurs.map((m) => [m.id, m.lat, m.lon, m.precision_m, m.profondeur_m, m.date]));
  // Traces : une ligne par point GPS (format long), heure en ISO
  const csvTraces = enCSV(["trace_id", "date", "lat", "lon"],
    traces.flatMap((tr) => tr.points.map(([lat, lon, ms]) => [tr.id, new Date(ms).toISOString(), lat, lon])));
  // Relèves : une ligne par espèce et par relève (format long)
  const lignes = [];
  for (const r of releves) {
    const duree = r.datePose ? ((new Date(r.dateReleve) - new Date(r.datePose)) / 3600000).toFixed(2) : "";
    const base = [r.id, r.technique, r.pointId, r.pointNom, r.lat, r.lon, r.datePose, r.dateReleve, duree, r.typeFilet, r.longueur_m];
    if (r.captures.length === 0) lignes.push([...base, "", 0, r.note]);
    for (const c of r.captures) lignes.push([...base, c.espece, c.kg, r.note]);
  }
  const csvReleves = enCSV(["releve_id", "technique", "point_id", "point_nom", "lat", "lon", "date_pose",
    "date_releve", "duree_h", "type_filet", "longueur_m", "espece", "kg", "note"], lignes);

  await partagerFichiers([
    new File([csvPoints], `points_${h}.csv`, type),
    new File([csvTraces], `traces_${h}.csv`, type),
    new File([csvProf], `profondeurs_${h}.csv`, type),
    new File([csvReleves], `releves_${h}.csv`, type),
  ], t("Données Kerkennah Mer"));
}

// ---------------- Suivi des sauvegardes (pour le rappel) ----------------
// Date de la dernière sauvegarde réussie, gardée dans le téléphone. Si les données sont
// effacées, cette date l'est aussi : le rappel repart de zéro, ce qui est le bon comportement.
const CLE_DERNIERE_SAUVEGARDE = "derniereSauvegarde";

export function dateDerniereSauvegarde() {
  try { return localStorage.getItem(CLE_DERNIERE_SAUVEGARDE); } catch { return null; }
}

function noterSauvegarde() {
  try { localStorage.setItem(CLE_DERNIERE_SAUVEGARDE, new Date().toISOString()); } catch { /* sans gravité */ }
}

/**
 * Ce qui n'est PAS encore dans une sauvegarde : points marqués, sorties et relèves
 * créés après la dernière sauvegarde (tout, si aucune sauvegarde n'a été faite).
 * Les profondeurs notées sont comptées avec les points (même table de marquage).
 */
export async function etatSauvegarde() {
  const derniere = dateDerniereSauvegarde();
  const apres = (d) => d && (!derniere || d > derniere);   // dates ISO : comparables comme du texte
  const [points, profondeurs, traces, releves] = await Promise.all(db.TABLES.map((tb) => db.lireTout(tb)));
  const n = {
    points: points.filter((p) => apres(p.creeLe)).length + profondeurs.filter((p) => apres(p.creeLe || p.date)).length,
    sorties: traces.filter((tr) => apres(tr.debut)).length,
    releves: releves.filter((r) => apres(r.creeLe)).length,
  };
  n.total = n.points + n.sorties + n.releves;
  return { derniere, ...n };
}

export async function sauvegarder() {
  const contenu = { application: "kerkennah-peche", version: 2, date: new Date().toISOString() };
  for (const tb of db.TABLES) contenu[tb] = await db.lireTout(tb);
  const fait = await partagerFichiers([new File([JSON.stringify(contenu)], `sauvegarde_kerkennah_${horodatage()}.json`,
    { type: "application/json" })], t("Sauvegarde Kerkennah Mer"));
  if (fait) {
    noterSauvegarde();
    toast(t("Sauvegarde faite : garde bien ce fichier (WhatsApp, Drive…)"), 4000);
    await ctx.rafraichir();
  }
  return fait;
}

async function restaurer(e) {
  const fichier = e.target.files[0];
  e.target.value = "";
  if (!fichier) return;
  try {
    const contenu = JSON.parse(await fichier.text());
    if (contenu.application !== "kerkennah-peche") throw new Error("format");
    if (!(await demanderConfirmation(t("Remplacer TOUTES les données actuelles par cette sauvegarde ?"), t("Restaurer"), true))) return;
    // Une sauvegarde V1 n'a pas de « traces » : on met une liste vide
    for (const tb of db.TABLES) await db.remplacerTable(tb, contenu[tb] || []);
    noterSauvegarde();   // les données sont maintenant exactement celles de la sauvegarde
    toast(t("Sauvegarde restaurée"));
    await ctx.rafraichir();
  } catch {
    toast(t("Fichier de sauvegarde invalide"));
  }
}
