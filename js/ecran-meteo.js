// ==========================================================
// ecran-meteo.js — Affichage de l'onglet « Météo pêche »
// ----------------------------------------------------------
// Tout est calculé à partir de la prévision gardée dans le téléphone (meteo.js) :
// l'écran marche donc aussi EN MER SANS RÉSEAU. Seul le bouton ⟳ a besoin d'internet.
// Le soleil et la lune sont calculés dans le téléphone (astro.js).
// ==========================================================

import * as M from "./meteo.js";
import { soleil, lune, estNuit } from "./astro.js";
import { $, echapper, toast, virgule, lireNombre } from "./ui.js";
import { t, u, nomJour, nomMois, texteHeure, texteHeureMinute, gaucheADroite } from "./langue.js";
const CLE_POINT = "pointMeteo";   // point choisi à la main ("" = automatique : le plus proche)

let ctx = null;   // { position: () => {lat, lon}|null, centreCarte: () => {lat, lon}, surMiseAJour: () => void }
let enCours = false;
let reglagesOuverts = false;   // garde le panneau « Réglages » ouvert après un changement

export function initMeteo(contexte) {
  ctx = contexte;
  $("#btn-maj-meteo").addEventListener("click", () => mettreAJourMeteo(true));
  // Retour du réseau (au port) : on en profite pour rafraîchir si la prévision a vieilli
  window.addEventListener("online", () => majMeteoAuto());
}

// ---------------- Mise à jour (internet) ----------------

/** Télécharge une nouvelle prévision. manuel = le pêcheur a touché ⟳ (on lui répond toujours). */
export async function mettreAJourMeteo(manuel = false) {
  if (enCours) return;
  if (!navigator.onLine) {
    if (manuel) toast(t("Pas d'internet : mets la météo à jour au port ou à la maison"), 4000);
    return;
  }
  enCours = true;
  $("#btn-maj-meteo").classList.add("tourne");
  try {
    await M.telechargerMeteo(ctx.position());
    if (manuel) toast(t("Météo mise à jour ✓"));
  } catch (e) {
    if (manuel) toast(t`Mise à jour impossible (${e.message}). L'ancienne prévision est gardée.`, 4500);
  } finally {
    enCours = false;
    $("#btn-maj-meteo").classList.remove("tourne");
    dessinerMeteo();
    ctx.surMiseAJour?.();
  }
}

/** Mise à jour silencieuse si internet est là et que la prévision a plus de 2 heures. */
export function majMeteoAuto() {
  if (navigator.onLine && M.ageHeures() > 2) mettreAJourMeteo(false);
}

// ---------------- Outils d'affichage ----------------

const heure = (ms) => texteHeure(new Date(ms));
const heureMinute = texteHeureMinute;
const jourCourt = (d) => `${nomJour(d)} ${d.getDate()} ${nomMois(d)}`;
const nomPoint = (p) => t(p.nom);   // noms des points de prévision : gardés en français, traduits ici
const un = (v) => (v == null ? "—" : virgule(v, 1));
const entier = (v) => (v == null ? "—" : Math.round(v));
const memeJour = (a, b) => a.toDateString() === b.toDateString();

function texteAge(h) {
  if (h < 1) return t("à l'instant");
  if (h < 24) return t`il y a ${Math.round(h)} h`;
  const j = Math.round(h / 24);
  return j > 1 ? t`il y a ${j} jours` : t("il y a 1 jour");
}

/** Le point de prévision affiché : choisi à la main, sinon le plus proche du bateau (ou de la carte). */
function pointAffiche(donnees) {
  let choix = "";
  try { choix = localStorage.getItem(CLE_POINT) || ""; } catch { /* rien */ }
  const manuel = donnees.points.find((p) => p.nom === choix);
  if (manuel) return { point: manuel, auto: false };
  return { point: M.pointLePlusProche(donnees, ctx.position() || ctx.centreCarte()), auto: true };
}

// ---------------- Résumé pour la carte (pastille) et alerte ----------------

/** Résumé de l'heure en cours pour la pastille sur la carte. null s'il n'y a pas de prévision utile. */
export function resumeMaintenant() {
  const d = M.lireMeteo();
  if (!d?.points?.length || M.ageHeures(d) > 72) return null;
  const { point } = pointAffiche(d);
  const i = M.indiceMaintenant(point);
  if (Math.abs(point.heures[i] - Date.now()) > 2 * 3600000) return null;   // prévision dépassée
  const avis = M.avisPeriode(point, [i, i + 1, i + 2].filter((k) => k < point.heures.length));
  const vagues = point.vagues?.[i];
  return {
    niveau: avis.niveau,
    texte: `${entier(point.vent[i])} ${u("nd")}` + (vagues != null ? ` · ${un(vagues)} ${u("m")}` : ""),
  };
}

/**
 * Danger annoncé dans les 3 prochaines heures alors que la mer est encore maniable maintenant :
 * retourne { cle, texte } (la clé sert à ne prévenir qu'une fois), sinon null.
 */
export function dangerProche() {
  const d = M.lireMeteo();
  if (!d?.points?.length || M.ageHeures(d) > 24) return null;
  const { point } = pointAffiche(d);
  const i = M.indiceMaintenant(point);
  if (M.avisHeure(point, i).niveau === "rouge") return null;   // déjà rouge : l'écran le dit
  for (let k = i + 1; k <= i + 3 && k < point.heures.length; k++) {
    const a = M.avisHeure(point, k);
    if (a.niveau === "rouge") {
      return { cle: `${point.nom}-${point.heures[k]}`, texte: t`Vers ${heure(point.heures[k])} : ${a.raisons.map((r) => r.texte).join(t(", "))}` };
    }
  }
  return null;
}

// ---------------- Écran complet ----------------

export function dessinerMeteo() {
  const zone = $("#meteo-contenu");
  const donnees = M.lireMeteo();
  if (!donnees?.points?.length) {
    $("#meteo-sous-titre").textContent = t("Aucune prévision enregistrée");
    zone.innerHTML = `
      <div class="bloc vide-meteo">
        <div class="grand">🌤️</div>
        <h2>${t("Pas encore de météo")}</h2>
        <p class="petit">${t("Avec internet (au port ou à la maison), touche le bouton ci-dessous : la prévision de 7 jours est gardée dans le téléphone et reste lisible en mer, sans réseau.")}</p>
        <button class="btn-gros btn-principal bloc" id="btn-premiere-meteo">${t("⬇ Télécharger la météo")}</button>
      </div>`;
    $("#btn-premiere-meteo").addEventListener("click", () => mettreAJourMeteo(true));
    return;
  }

  const { point: p, auto } = pointAffiche(donnees);
  const age = M.ageHeures(donnees);
  const classeAge = age > 48 ? "tres-vieux" : age > 12 ? "vieux" : "ok";
  $("#meteo-sous-titre").innerHTML = `${echapper(nomPoint(p))}${auto ? t(" · le plus proche") : ""}<br>
    <span class="meteo-etat ${classeAge}">${t`Mise à jour ${texteAge(age)}`}${navigator.onLine ? "" : t(" · hors ligne")}</span>`;

  const i = M.indiceMaintenant(p);
  if (p.heures[p.heures.length - 1] < Date.now()) {
    zone.innerHTML = `<div class="bloc vide-meteo"><div class="grand">⌛</div><h2>${t("Prévision terminée")}</h2>
      <p class="petit">${t("Cette prévision ne couvre plus aujourd'hui. Mets-la à jour avec internet.")}</p></div>`
      + blocReglages(donnees);
    brancherReglages();
    return;
  }

  zone.innerHTML = blocAvis(p, i) + blocMaintenant(p, i) + blocHeures(p, i) + blocJours(p, i)
    + blocMaree(p, i) + blocSoleilLune(p) + blocEauPression(p, i) + blocReglages(donnees)
    + `<p class="petit" style="padding:0 8px">${t("Prévision Open-Meteo (modèles météo, CC-BY 4.0) : une aide, pas un bulletin officiel. Écoute aussi les avis de l'INM avant de sortir.")}</p>`;
  brancherReglages();
}

function blocAvis(p, i) {
  const indices = [...Array(6).keys()].map((k) => i + k).filter((k) => k < p.heures.length);
  const a = M.avisPeriode(p, indices);
  const n = M.NIVEAUX[a.niveau];
  // Que se passe-t-il ensuite (dans les 24 h) ? On signale le premier changement de niveau.
  let ensuite = "";
  for (let k = i + 6; k < Math.min(i + 24, p.heures.length); k++) {
    const b = M.avisHeure(p, k);
    if (b.niveau !== a.niveau) {
      const pire = M.NIVEAUX[b.niveau].rang > n.rang;
      ensuite = pire
        ? t`⚠ Ça se gâte vers ${heure(p.heures[k])} : ${b.raisons.map((r) => r.texte).join(t(", "))}`
        : t`Ça s'améliore vers ${heure(p.heures[k])} (${t(M.NIVEAUX[b.niveau].texte).toLowerCase()})`;
      break;
    }
  }
  const raisons = a.raisons.length ? `<ul>${a.raisons.map((r) => `<li>${echapper(r)}</li>`).join("")}</ul>`
    : `<div>${t("Vent et mer dans tes limites (réglables en bas de l'écran).")}</div>`;
  return `<div class="avis ${a.niveau}">
    <div class="quand">${t("Maintenant et 6 prochaines heures")}</div>
    <div class="verdict">${n.emoji} ${t(n.texte)}</div>
    ${raisons}
    ${ensuite ? `<div class="ensuite">${echapper(ensuite)}</div>` : ""}
  </div>`;
}

function blocMaintenant(p, i) {
  const vent = p.vent[i], dir = p.dirVent[i];
  const vagues = p.vagues?.[i], houle = p.houle?.[i];
  const nuit = estNuit(new Date(p.heures[i]), p.lat, p.lon);
  const visi = p.visibilite?.[i];
  const textVisi = visi == null ? "—" : visi >= 10000 ? `> 10 ${u("km")}` : visi >= 1000 ? `${Math.round(visi / 1000)} ${u("km")}` : `${Math.round(visi)} ${u("m")}`;
  // La flèche montre où VA le vent (d'où il vient + 180°)
  const fleche = dir == null ? "" : `<span class="fleche-vent" style="transform:rotate(${dir + 180}deg)">⬆</span>`;
  return `<div class="bloc">
    <div class="bloc-titre"><span class="bulle">${M.emojiTemps(p.code[i], nuit)}</span>
      <div><h2>${t("Maintenant")}</h2><div class="petit" style="margin:0">${M.texteTemps(p.code[i])}${p.temperature?.[i] != null ? ` · ${gaucheADroite(`${entier(p.temperature[i])} °C`)}` : ""}</div></div></div>
    <div class="grille-valeurs">
      <div class="valeur"><div class="etiquette">${t("Vent")}</div>
        <div class="chiffre">${entier(vent)} <small>${u("nd")}</small> ${fleche}</div>
        <div class="detail">${t`Force ${M.beaufort(vent ?? 0)}`} · ${M.directionDe(dir)}</div></div>
      <div class="valeur"><div class="etiquette">${t("Rafales")}</div>
        <div class="chiffre">${entier(p.rafales[i])} <small>${u("nd")}</small></div>
        <div class="detail">${p.rafales[i] != null && vent != null && p.rafales[i] - vent >= 10 ? t("vent irrégulier") : "&nbsp;"}</div></div>
      <div class="valeur"><div class="etiquette">${t("Vagues")}</div>
        <div class="chiffre">${un(vagues)} <small>${u("m")}</small></div>
        <div class="detail">${vagues == null ? t("pas de donnée ici") : M.etatMer(vagues)}</div></div>
      <div class="valeur"><div class="etiquette">${t("Houle")}</div>
        <div class="chiffre">${un(houle)} <small>${u("m")}</small></div>
        <div class="detail">${houle == null ? "&nbsp;" : `${M.directionDe(p.dirHoule?.[i])}${p.periodeHoule?.[i] ? ` · ${entier(p.periodeHoule[i])} ${u("s")}` : ""}`}</div></div>
      <div class="valeur"><div class="etiquette">${t("Pluie")}</div>
        <div class="chiffre">${p.probaPluie?.[i] ?? "—"} <small>%</small></div>
        <div class="detail">${p.pluie?.[i] ? t`${un(p.pluie[i])} mm cette heure` : t("pas de pluie prévue")}</div></div>
      <div class="valeur"><div class="etiquette">${t("Visibilité")}</div>
        <div class="chiffre" style="font-size:1.3rem">${textVisi}</div>
        <div class="detail">${visi != null && visi < 1000 ? `<span class="alerte-texte">${t("brouillard")}</span>` : "&nbsp;"}</div></div>
    </div>
  </div>`;
}

function blocHeures(p, i) {
  const cases = [];
  for (let k = i; k < Math.min(i + 24, p.heures.length); k++) {
    const a = M.avisHeure(p, k);
    const nuit = estNuit(new Date(p.heures[k]), p.lat, p.lon);
    cases.push(`<div class="heure">
      <div class="h">${k === i ? t("Mtn") : heure(p.heures[k])}</div>
      <div class="em">${M.emojiTemps(p.code[k], nuit)}</div>
      <div class="v">${entier(p.vent[k])}<small style="font-size:.7rem"> ${u("nd")}</small></div>
      <div class="w">${p.vagues?.[k] != null ? `${un(p.vagues[k])} ${u("m")}` : "&nbsp;"}</div>
      <div class="barre ${a.niveau}"></div>
    </div>`);
  }
  return `<div class="bloc">
    <div class="bloc-titre"><span class="bulle">🕒</span><h2>${t("Prochaines heures")}</h2></div>
    <div class="heures">${cases.join("")}</div>
    <p class="petit">${t("Vent en nœuds, vagues en mètres. Barre : vert = maniable, orange = prudence, rouge = ne pas sortir.")}</p>
  </div>`;
}

function blocJours(p, i) {
  // Regroupe les heures par jour (heure du téléphone), à partir d'aujourd'hui
  const jours = new Map();
  p.heures.forEach((t, k) => {
    if (k < i - new Date(p.heures[i]).getHours()) return;   // jours passés
    const d = new Date(t);
    const cle = d.toDateString();
    if (!jours.has(cle)) jours.set(cle, { date: d, indices: [] });
    jours.get(cle).indices.push(k);
  });
  const aujourdhui = new Date();
  const demain = new Date(Date.now() + 86400000);
  const lignes = [...jours.values()].slice(0, 7).map(({ date, indices }) => {
    // Avis sur TOUTE la journée, nuit comprise (on pêche aussi la nuit : charfia, filets)
    const avis = M.avisPeriode(p, indices);
    // Pour l'icône du temps, on regarde surtout la journée (6 h – 20 h)
    const jour = indices.filter((k) => { const h = new Date(p.heures[k]).getHours(); return h >= 6 && h < 20; });
    const max = (tab) => { const v = indices.map((k) => tab?.[k]).filter((x) => x != null); return v.length ? Math.max(...v) : null; };
    // Temps « le plus marquant » de la journée (le code le plus élevé = le plus sévère)
    const code = Math.max(...(jour.length ? jour : indices).map((k) => p.code[k] ?? 0));
    const quarts = [[0, 6], [6, 12], [12, 18], [18, 24]].map(([a, b]) => {
      const q = indices.filter((k) => { const h = new Date(p.heures[k]).getHours(); return h >= a && h < b; });
      return q.length ? M.avisPeriode(p, q).niveau : "";
    });
    const nom = memeJour(date, aujourdhui) ? t("Aujourd'hui") : memeJour(date, demain) ? t("Demain") : nomJour(date);
    return `<li class="jour">
      <div class="nom">${nom}<small>${date.getDate()} ${nomMois(date)}</small></div>
      <div class="em">${M.emojiTemps(code)}</div>
      <div>
        <div class="chiffres">${M.NIVEAUX[avis.niveau].emoji} ${t`vent <b>${entier(max(p.vent))}</b> nd (raf. ${entier(max(p.rafales))})`}
          · ${t`vagues <b>${un(max(p.vagues))}</b> m`}</div>
        <div class="quarts">${quarts.map((q) => `<span class="barre ${q || ""}" style="${q ? "" : "background:var(--ligne)"}"></span>`).join("")}</div>
      </div>
    </li>`;
  });
  return `<div class="bloc">
    <div class="bloc-titre"><span class="bulle">📅</span><h2>${t("7 jours")}</h2></div>
    <ul class="jours">${lignes.join("")}</ul>
    <div class="quarts-legende"><span>${t("nuit")}</span><span>${t("matin")}</span><span>${t("après-midi")}</span><span>${t("soir")}</span></div>
  </div>`;
}

function blocMaree(p, i) {
  if (!p.maree || p.maree.every((v) => v == null)) return "";
  // Fenêtre : 6 h avant maintenant → 30 h après
  const debut = Date.now() - 6 * 3600000, fin = Date.now() + 30 * 3600000;
  const pts = p.heures.map((t, k) => [t, p.maree[k]]).filter(([t, v]) => v != null && t >= debut && t <= fin);
  if (pts.length < 6) return "";
  const L = 340, H = 110, haut = 14, bas = 22;
  const vMin = Math.min(...pts.map((x) => x[1])), vMax = Math.max(...pts.map((x) => x[1]));
  const X = (t) => ((t - debut) / (fin - debut)) * L;
  const Y = (v) => haut + (1 - (v - vMin) / (vMax - vMin || 1)) * (H - haut - bas);
  const ligne = pts.map(([t, v], k) => `${k ? "L" : "M"}${X(t).toFixed(1)},${Y(v).toFixed(1)}`).join(" ");
  const aire = `${ligne} L${X(pts[pts.length - 1][0]).toFixed(1)},${H - bas} L${X(pts[0][0]).toFixed(1)},${H - bas} Z`;
  const extremes = M.extremesMaree(p, Date.now(), fin).slice(0, 4);
  const marques = extremes.map((e) => `<text x="${X(e.t).toFixed(0)}" y="${e.type === "haute" ? Y(e.h) - 4 : Y(e.h) + 14}" text-anchor="middle">${heure(e.t)}</text>`).join("");
  const graduations = [0, 6, 12, 18, 24, 30].map((h) => {
    const ms = Date.now() + h * 3600000;
    return `<text x="${X(ms).toFixed(0)}" y="${H - 6}" text-anchor="middle">${h === 0 ? t("mtn") : heure(ms)}</text>`;
  }).join("");
  const ecart = vMax - vMin;
  return `<div class="bloc">
    <div class="bloc-titre"><span class="bulle">🌊</span><div><h2>${t("Marée (estimée)")}</h2>
      <div class="petit" style="margin:0">${t`Marnage ≈ ${virgule(ecart, 1)} m sur la période`}</div></div></div>
    <svg class="maree-svg" viewBox="0 0 ${L} ${H}" preserveAspectRatio="none">
      <path class="aire" d="${aire}"/><path class="courbe" d="${ligne}"/>
      <line class="maintenant" x1="${X(Date.now())}" x2="${X(Date.now())}" y1="${haut - 4}" y2="${H - bas}"/>
      ${marques}${graduations}
    </svg>
    <div class="extremes">${extremes.map((e) => `<span>${e.type === "haute" ? t("⬆ Pleine mer") : t("⬇ Basse mer")} ${heure(e.t)}</span>`).join("")}</div>
    <p class="avertissement">${t("Modèle sur des mailles d'environ 8 km : près des côtes et des hauts-fonds, l'heure et la hauteur réelles peuvent différer. Les profondeurs de la carte sont données à marée basse.")}</p>
  </div>`;
}

function blocSoleilLune(p) {
  const maintenant = new Date();
  const s = soleil(maintenant, p.lat, p.lon);
  const l = lune(maintenant);
  let texteSoleil = "—";
  if (s) {
    if (maintenant < s.lever) texteSoleil = t`Lever à <b>${heureMinute(s.lever)}</b> · coucher ${heureMinute(s.coucher)}`;
    else if (maintenant < s.coucher) texteSoleil = t`Coucher à <b>${heureMinute(s.coucher)}</b> · levé à ${heureMinute(s.lever)}`;
    else {
      const d = soleil(new Date(Date.now() + 86400000), p.lat, p.lon);
      texteSoleil = t`Couché à ${heureMinute(s.coucher)} · lever demain <b>${heureMinute(d.lever)}</b>`;
    }
  }
  const nuitNoire = l.eclairee < 0.25;
  return `<div class="bloc">
    <div class="bloc-titre"><span class="bulle bulle-orange">☀️</span><h2>${t("Soleil et lune")}</h2></div>
    <p style="margin:4px 0 12px">${texteSoleil}</p>
    <div class="grille-valeurs">
      <div class="valeur"><div class="etiquette">${t("Lune")}</div>
        <div class="chiffre">${l.emoji} <small>${Math.round(l.eclairee * 100)} %</small></div>
        <div class="detail">${t(l.nom)}</div></div>
      <div class="valeur"><div class="etiquette">${t("Nuit")}</div>
        <div class="chiffre" style="font-size:1.2rem">${nuitNoire ? t("🌑 Noire") : l.eclairee > 0.75 ? t("🌕 Claire") : t("🌗 Moyenne")}</div>
        <div class="detail">${t`Pleine lune ${jourCourt(l.prochainePleine)}`}<br>${t`Nouvelle lune ${jourCourt(l.prochaineNouvelle)}`}</div></div>
    </div>
    <p class="avertissement">${t("Calculé dans le téléphone : toujours disponible, même sans internet.")}</p>
  </div>`;
}

function blocEauPression(p, i) {
  const tendance = M.tendancePression(p, i);
  const dans12 = p.pression[i + 12] != null && p.pression[i] != null ? p.pression[i + 12] - p.pression[i] : null;
  const fleche = tendance.ecart == null ? "" : tendance.ecart <= -1 ? "↘" : tendance.ecart >= 1 ? "↗" : "→";
  return `<div class="bloc">
    <div class="bloc-titre"><span class="bulle">🌡️</span><h2>${t("Eau et pression")}</h2></div>
    <div class="grille-valeurs">
      <div class="valeur"><div class="etiquette">${t("Eau")}</div>
        <div class="chiffre"><bdi dir="ltr">${un(p.eau?.[i])} <small>°C</small></bdi></div>
        <div class="detail">${t("température en surface")}</div></div>
      <div class="valeur"><div class="etiquette">${t("Pression")}</div>
        <div class="chiffre">${entier(p.pression[i])} <small>hPa ${fleche}</small></div>
        <div class="detail ${tendance.alerte ? "alerte-texte" : ""}">${tendance.texte || "&nbsp;"}</div></div>
    </div>
    ${dans12 != null && dans12 <= -5 ? `<p class="petit alerte-texte">${t`⚠ La pression va baisser de ${entier(-dans12)} hPa en 12 h : vent et mauvais temps probables.`}</p>` : ""}
    <p class="avertissement">${t("Une pression qui baisse vite annonce souvent du vent fort ou un orage.")}</p>
  </div>`;
}

function blocReglages(donnees) {
  const s = M.lireSeuils();
  let choix = "";
  try { choix = localStorage.getItem(CLE_POINT) || ""; } catch { /* rien */ }
  // value = nom d'origine (en français, comme dans les données gardées) ; texte affiché = traduit
  const options = [`<option value="">${t("Automatique (le plus proche)")}</option>`]
    .concat(donnees.points.map((p) => `<option value="${echapper(p.nom)}" ${p.nom === choix ? "selected" : ""}>${echapper(nomPoint(p))}</option>`));
  return `<div class="bloc">
    <details class="reglages" ${reglagesOuverts ? "open" : ""}>
      <summary><span class="bulle">⚙️</span>${t("Réglages de la météo")}</summary>
      <label class="petit" style="display:block;margin-top:14px">${t("Point de prévision")}</label>
      <select class="choix-point" id="choix-point-meteo">${options.join("")}</select>
      <label class="ligne-champ">${t("Ne pas sortir dès un vent de (nœuds)")}
        <input id="seuil-vent" inputmode="decimal" value="${virgule(s.ventRouge, 0)}"></label>
      <label class="ligne-champ">${t("Ne pas sortir dès des vagues de (m)")}
        <input id="seuil-vagues" inputmode="decimal" value="${virgule(s.vaguesRouge, 1)}"></label>
      <p class="petit">${t`Réglé pour un bateau de 7 à 12 m. Orange dès 5 nœuds / 0,5 m en dessous. Rafales : orange dès ${s.ventRouge + 2} nd, rouge dès ${s.ventRouge + 8} nd. Orage annoncé = rouge ; risque d'orage, brouillard ou forte pluie = orange.`}</p>
    </details>
  </div>`;
}

function brancherReglages() {
  document.querySelector("details.reglages")?.addEventListener("toggle", (e) => { reglagesOuverts = e.target.open; });
  $("#choix-point-meteo")?.addEventListener("change", (e) => {
    try { localStorage.setItem(CLE_POINT, e.target.value); } catch { /* rien */ }
    dessinerMeteo(); ctx.surMiseAJour?.();
  });
  const enregistrer = () => {
    const vent = lireNombre($("#seuil-vent").value), vagues = lireNombre($("#seuil-vagues").value);
    if (vent == null || vent < 8 || vent > 40 || vagues == null || vagues < 0.3 || vagues > 5) {
      toast(t("Vent entre 8 et 40 nœuds, vagues entre 0,3 et 5 m")); dessinerMeteo(); return;
    }
    M.ecrireSeuils({ ventRouge: Math.round(vent), vaguesRouge: Math.round(vagues * 10) / 10 });
    toast(t("Seuils enregistrés")); dessinerMeteo(); ctx.surMiseAJour?.();
  };
  $("#seuil-vent")?.addEventListener("change", enregistrer);
  $("#seuil-vagues")?.addEventListener("change", enregistrer);
}
