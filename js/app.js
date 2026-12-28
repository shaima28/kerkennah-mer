// ==========================================================
// app.js — Kerkennah Mer : application de NAVIGATION autour de Kerkennah
// ----------------------------------------------------------
// Priorité : savoir où l'on est en mer, par rapport à quoi, et rentrer.
//
//   1. Constantes et état
//   2. Carte : fonds (hors ligne / internet), profondeur, noms, zoom
//   3. GPS et bandeau « où suis-je ? »
//   4. Points (marquer, profondeur, fiche)
//   5. Navigation : vers un point ou le long d'un trajet
//   6. Sorties : enregistrement du trajet et retour
//   7. Écrans Points, Sorties, Plus
//   8. Démarrage
// ==========================================================

import { t, cle, u, langue, enArabe, langueChoisie, changerLangue, traduirePage } from "./langue.js";
import * as db from "./db.js";
import * as geo from "./geo.js";
import { $, echapper, toast, ouvrirModale, fermerModale, demanderConfirmation, vibrer, lireNombre, virgule } from "./ui.js";
import { chargerJSON, creerFonds, creerLegende, creerCoucheNoms, telechargerCarte, carteDejaTelechargee, zonesDe, nombreTuiles } from "./couches.js";
import { assemblerReperes, decrirePosition } from "./repere.js";
import { Enregistreur } from "./trace.js";
import { initMeteo, dessinerMeteo, majMeteoAuto, resumeMaintenant, dangerProche } from "./ecran-meteo.js";
import { demarrerTheme, appliquerTheme, lireChoixTheme, ecrireChoixTheme } from "./theme.js";
import { creerAlerteHautFond, lireReglage, ecrireReglage, preparerSon, sonner } from "./alerte.js";
import { ouvrir3D } from "./vue3d.js";
import { listeBalises, creerCoucheBalises, nomBalise, typeBalise, nommerBalise } from "./balises.js";
import { creerCoucheRochers, enregistrerReponse, reafficherEcartes, libelleNiveau, diametreApprox, lireReponses, idCandidat } from "./rochers.js";
import { initCarnet, dessinerReleves, dessinerStats, etatSauvegarde, sauvegarder } from "./carnet.js";
import { chargerGrille, grilleDisponible, profondeurA, auBordDeLEau, dansLaGrille, formaterProfondeur, creerCoucheIsobathes,
         creerLegendeMetres, creerCoucheSondes, texteProfondeurIci } from "./profondeur.js";

// Textes fixes de index.html dans la langue choisie : AVANT tout le reste,
// pour ne jamais retraduire un texte saisi par le pêcheur (nom de point…)
traduirePage();

// ----------------------------------------------------------
// 1. CONSTANTES ET ÉTAT
// ----------------------------------------------------------

const CENTRE_KERKENNAH = [34.72, 11.22];

// Types de points. Les deux premiers servent aussi de REPÈRES dans le bandeau.
const TYPES_POINT = {
  port:    { label: cle("Port / mouillage"), emoji: "⚓" },
  repere:  { label: cle("Lieu nommé"), emoji: "🏷️" },
  chenal:  { label: cle("Chenal / passe"), emoji: "🌊" },
  danger:  { label: cle("Danger / haut-fond"), emoji: "⚠️" },
  charfia: { label: cle("Charfia"), emoji: "🌴" },
  filet:   { label: cle("Filet posé"), emoji: "🕸️" },
  coin:    { label: cle("Bon coin"), emoji: "🐟" },
  rocher:  { label: cle("Rocher"), emoji: "🪨" },
  balise:  { label: cle("Balise"), emoji: "🔶" },
  autre:   { label: cle("Autre"), emoji: "📍" },
};
// Libellé d'un type de point dans la langue choisie
const libelleType = (type) => t((TYPES_POINT[type] || TYPES_POINT.autre).label);

const etat = {
  position: null,          // {lat, lon, precision, vitesse, cap, date}
  premierFix: true,
  meta: null,              // donnees/carte.json
  reperesCarte: [],        // repères issus de noms.geojson
  rochers: null,           // couche « Rochers à vérifier » (rochers.js), si le fichier existe
  reperes: [],             // + points de l'utilisateur
  affichage: "repere",     // bandeau : "repere" ou "coord"
  nav: null,               // { nom, wps: [{lat, lon}], i, mode }
  capBoussole: null,
  suivre: true,            // la carte suit le bateau (désactivé dès qu'on fait glisser la carte)
  wakeLock: null,
  filtrePoints: "tous",
  derniereProfondeur: 2,
};
const enregistreur = new Enregistreur();

// ----------------------------------------------------------
// 2. CARTE
// ----------------------------------------------------------

// Rotation (extension leaflet-rotate) :
//  - touchRotate : tourner la carte avec deux doigts ;
//  - rotateControl : petit bouton « N » qui n'apparaît QUE si la carte est tournée,
//    et la remet nord en haut d'un toucher ;
//  - pitchDrag désactivé : pas d'inclinaison 3D accidentelle (inutile en mer).
const carte = L.map("carte", {
  zoomControl: false,
  rotate: true,
  touchRotate: true,
  bearing: 0,
  pitchDrag: false,
  rotateControl: { closeOnZeroBearing: true, visualizePitch: false, position: "topright" },
}).setView(CENTRE_KERKENNAH, 11);
carte.attributionControl.setPrefix(false);   // retire « Leaflet » pour gagner de la place
const couchePoints = L.layerGroup().addTo(carte);
const coucheProfondeursNotees = L.layerGroup();
// Le trajet en cours, en rouge ; une sortie passée affichée, en pointillés jaunes
const ligneTrajet = L.polyline([], { color: "#ff1744", weight: 4, opacity: 0.9 }).addTo(carte);
const ligneSortieAffichee = L.polyline([], { color: "#ffffff", weight: 4, dashArray: "6 8" }).addTo(carte);
const ligneNav = L.polyline([], { color: "#ef6c00", weight: 4, dashArray: "8 8" });

// ---- Le BATEAU ----
// Flèche jaune à contour noir (visible sur la mer sombre comme sur les bancs clairs),
// orientée dans la direction du bateau. Sans direction connue : un rond.
const SVG_BATEAU = `<svg viewBox="0 0 44 44" width="44" height="44">
  <path class="fleche" d="M22 3 L35 39 L22 31 L9 39 Z" fill="#ffeb3b" stroke="#000" stroke-width="2.5" stroke-linejoin="round"/>
  <circle class="rond" cx="22" cy="22" r="10" fill="#ffeb3b" stroke="#000" stroke-width="2.5"/>
</svg>`;
const marqueurMoi = L.marker(CENTRE_KERKENNAH, {
  icon: L.divIcon({ className: "bateau sans-cap", html: SVG_BATEAU, iconSize: [44, 44], iconAnchor: [22, 22] }),
  interactive: false, keyboard: false, zIndexOffset: 1000,   // toujours au-dessus des points
});

/**
 * Direction du bateau, par ordre de fiabilité :
 *  1. route GPS (direction réellement suivie) si le bateau avance (> ~1 nœud) ;
 *  2. boussole du téléphone (bateau à l'arrêt) ;
 *  3. inconnue → rond.
 * Pourquoi la route GPS d'abord ? La boussole du téléphone est perturbée par le
 * moteur et le métal du bateau ; la route GPS ne l'est pas.
 */
function capDuBateau() {
  const p = etat.position;
  if (p && p.cap != null && p.vitesse != null && p.vitesse > 0.5) return p.cap;
  return etat.capBoussole;
}

/**
 * Angle (degrés) dont la carte est tournée à l'écran. Avec la carte tournée de B°,
 * le nord n'est plus en haut mais à B° dans le sens des aiguilles d'une montre :
 * une direction « cap » apparaît donc à l'écran à l'angle cap + B.
 */
const rotationCarte = () => (typeof carte.getBearing === "function" ? carte.getBearing() : 0);

function majBateau() {
  const el = marqueurMoi.getElement();
  if (!el) return;
  const cap = capDuBateau();
  el.classList.toggle("sans-cap", cap == null);
  if (cap != null) el.querySelector("svg").style.transform = `rotate(${cap + rotationCarte()}deg)`;
}
const cerclePrecision = L.circle(CENTRE_KERKENNAH, { radius: 0, color: "#1565c0", weight: 1, fillOpacity: 0.12, interactive: false });

// Étiquettes de profondeur sous le point GPS (voir V1)
carte.createPane("paneProfondeurs").style.zIndex = 350;
// Chiffres de profondeur (sondes) et étiquettes des lignes : au-dessus des lignes (400),
// sous les points et le bateau (600)
carte.createPane("paneSondes").style.zIndex = 450;

/** Met en place fonds, profondeur et noms selon les données disponibles. */
async function installerCouches() {
  etat.meta = await chargerJSON("donnees/carte.json");
  const noms = await chargerJSON("donnees/noms.geojson");

  const { fonds, profondeur, defaut } = creerFonds(etat.meta);
  defaut.addTo(carte);

  const superposees = {};
  // Profondeurs EN MÈTRES (EMODnet) : lignes + chiffres, affichées par défaut
  const metaMetres = await chargerGrille();
  const isobathes = await chargerJSON("donnees/isobathes.geojson");
  if (metaMetres || isobathes) {
    const groupe = L.layerGroup();
    if (isobathes) creerCoucheIsobathes(isobathes).addTo(groupe);
    if (metaMetres) creerCoucheSondes(carte).addTo(groupe);
    groupe.addTo(carte);
    superposees[t("Profondeurs en mètres")] = groupe;
    const legendeMetres = creerLegendeMetres(metaMetres).addTo(carte);
    carte.on("overlayadd", (e) => { if (e.layer === groupe) legendeMetres.addTo(carte); });
    carte.on("overlayremove", (e) => { if (e.layer === groupe) legendeMetres.remove(); });
  }
  if (profondeur) {
    superposees[t("Profondeur satellite (relative)")] = profondeur;
    const legende = creerLegende(etat.meta);
    carte.on("overlayadd", (e) => { if (e.layer === profondeur) legende.addTo(carte); });
    carte.on("overlayremove", (e) => { if (e.layer === profondeur) legende.remove(); });
  }
  if (noms) {
    const { couche, reperes } = creerCoucheNoms(noms);
    couche.addTo(carte);
    superposees[t("Noms et côtes")] = couche;
    etat.reperesCarte = reperes;
    // Balises, bouées et feux : icônes visibles de loin, toucher → fiche
    etat.balises = listeBalises(noms);
    if (etat.balises.length) {
      etat.coucheBalises = creerCoucheBalises(etat.balises, ouvrirFicheBalise);
      etat.coucheBalises.couche.addTo(carte);
      superposees[t("Balises et feux")] = etat.coucheBalises.couche;
    }
  }
  // Rochers repérés par satellite (fichier optionnel : absent = pas de couche)
  const rochers = await chargerJSON("donnees/hjar_possibles.geojson");
  if (rochers?.features?.length) {
    etat.rochers = creerCoucheRochers(rochers, ouvrirFicheRocher);
    etat.rochersGeojson = rochers;   // aussi pour la vue 3D
    etat.rochers.couche.addTo(carte);
    superposees[t("Rochers à vérifier (satellite)")] = etat.rochers.couche;
  }
  superposees[t("Mes points")] = couchePoints;
  superposees[t("Profondeurs notées")] = coucheProfondeursNotees;
  L.control.layers(fonds, superposees, { position: "topright" }).addTo(carte);
  L.control.scale({ imperial: false, position: "bottomleft" }).addTo(carte);

  const zones = zonesDe(etat.meta);
  if (zones.length) {
    // Vue de départ : la zone détail de Kerkennah (pas toute la zone large, ni Lampedusa).
    // On la cherche par son nom : avec les zones de Lampedusa et Linosa, elle n'est plus la dernière.
    const zoneDepart = zones.find((z) => z.nom === "detail") || zones[zones.length - 1];
    const [o, s, e, n] = zoneDepart.bounds;
    // Sans animation : si la 1re position GPS arrive pendant une animation,
    // Leaflet ignorerait le zoom sur le bateau.
    carte.fitBounds([[s, o], [n, e]], { animate: false });
  }
}

/** Classes z11/z12/z13 sur la carte : le CSS affiche plus de noms quand on zoome. */
function majClassesZoom() {
  const z = carte.getZoom();
  const el = carte.getContainer();
  for (const seuil of [11, 12, 13]) el.classList.toggle(`z${seuil}`, z >= seuil);
}
carte.on("zoomend", majClassesZoom);
// Quand la carte tourne, la flèche du bateau et celle de navigation doivent suivre
carte.on("rotate", () => { majBateau(); mettreAJourNavigation(); });
majClassesZoom();

// ----------------------------------------------------------
// 3. GPS ET BANDEAU « OÙ SUIS-JE ? »
// ----------------------------------------------------------

function demarrerGPS() {
  if (!("geolocation" in navigator)) {
    $("#bandeau-principal").textContent = t("GPS non disponible");
    return;
  }
  // enableHighAccuracy : vraie puce GPS (indispensable en mer, loin des antennes)
  navigator.geolocation.watchPosition(surPosition, surErreurGPS,
    { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 });
}

// ----------------------------------------------------------
// ALERTE HAUT-FOND (alerte.js) : bandeau rouge + bips + vibrations
// ----------------------------------------------------------
const alerteHautFond = creerAlerteHautFond({
  profondeurA, auBordDeLEau,
  afficher: (texte) => {
    $("#alerte-hautfond").classList.toggle("cache", !texte);
    if (texte) {
      $("#texte-hautfond").textContent = texte;
      garderEcranAllume(true);   // l'écran ne doit pas s'éteindre pendant l'alerte
    }
  },
});
$("#btn-ok-hautfond").addEventListener("click", () => alerteHautFond.acquitter());
// Le son n'est autorisé qu'après un toucher : chaque toucher « déverrouille » le son
document.addEventListener("pointerdown", preparerSon, { passive: true });

/** Onglet Plus : réglages de l'alerte (activée, seuil, test du son). */
function dessinerReglageAlerte() {
  const r = lireReglage();
  $("#case-alerte").checked = r.active;
  $("#champ-seuil-alerte").value = virgule(r.seuil);
  $("#info-alerte").textContent = grilleDisponible()
    ? (r.active ? t`Le téléphone sonne si le fond est ≤ ${virgule(r.seuil)} m.` : t("Alerte désactivée."))
    : t("Profondeurs pas encore préparées : alerte impossible pour l'instant.");
}
$("#case-alerte").addEventListener("change", (e) => {
  ecrireReglage({ ...lireReglage(), active: e.target.checked });
  dessinerReglageAlerte();
  if (etat.position && grilleDisponible()) alerteHautFond.verifier(etat.position.lat, etat.position.lon, etat.position.precision);
});
$("#champ-seuil-alerte").addEventListener("change", (e) => {
  const v = lireNombre(e.target.value);
  if (v == null || v < 0.3 || v > 20) { toast(t("Seuil entre 0,3 et 20 m")); dessinerReglageAlerte(); return; }
  ecrireReglage({ ...lireReglage(), seuil: Math.round(v * 10) / 10 });
  dessinerReglageAlerte();
  toast(t`Alerte à ${virgule(lireReglage().seuil)} m`);
});
$("#btn-tester-alerte").addEventListener("click", () => {
  sonner();
  toast(t("Si tu n'entends rien : monte le volume des médias (pas celui de la sonnerie)"), 5000);
});

async function surPosition(pos) {
  const c = pos.coords;
  etat.position = {
    lat: c.latitude, lon: c.longitude, precision: c.accuracy,
    vitesse: c.speed, cap: c.heading, date: new Date(pos.timestamp).toISOString(),
  };
  const ll = [c.latitude, c.longitude];
  marqueurMoi.setLatLng(ll).addTo(carte);
  cerclePrecision.setLatLng(ll).setRadius(c.accuracy).addTo(carte);
  majBateau();
  if (etat.premierFix) { carte.setView(ll, 13, { animate: false }); etat.premierFix = false; }
  else if (etat.suivre) carte.panTo(ll);   // la carte suit le bateau

  majBandeau();
  mettreAJourNavigation();
  if (grilleDisponible()) alerteHautFond.verifier(c.latitude, c.longitude, c.accuracy);
  if (await enregistreur.ajouter(etat.position)) {
    ligneTrajet.setLatLngs(enregistreur.points.map((p) => [p[0], p[1]]));
    majBoutonsSortie();
  }
}

function surErreurGPS(err) {
  const messages = {
    1: t("GPS refusé : autorise la localisation dans Chrome"),
    2: t("Position indisponible : active le GPS"),
    3: t("GPS : recherche en cours…"),
  };
  $("#bandeau-principal").textContent = messages[err.code] || t("Erreur GPS");
}

/** Bandeau : repère en mots (par défaut) ou coordonnées en degrés-minutes. */
function majBandeau() {
  const p = etat.position;
  if (!p) return;
  // Ligne 2 : précision, vitesse en nœuds (1 m/s ≈ 1,94 nœud), route suivie
  let infos = t`GPS ± ${Math.round(p.precision)} m`;
  // Profondeur sous le bateau, d'après la carte (à marée basse)
  const fond = profondeurA(p.lat, p.lon);
  if (fond != null) infos = t`Fond ≈ ${formaterProfondeur(fond)}` + " · " + infos;
  if (p.vitesse != null && p.vitesse > 0.3) {
    infos += " · " + t`${virgule(p.vitesse * 1.94384)} nœuds`;
    if (p.cap != null) infos += " · " + t`route ${Math.round(p.cap)}°`;
  }

  if (etat.affichage === "coord") {
    $("#bandeau-principal").innerHTML = `<span class="coord-dm">${geo.formaterDM(p.lat, p.lon)}</span>`;
    $("#bandeau-secondaire").textContent = infos;
    return;
  }
  const description = decrirePosition(p, etat.reperes);
  if (description) {
    $("#bandeau-principal").textContent = description.principal;
    $("#bandeau-secondaire").textContent = [description.port, infos].filter(Boolean).join(" · ");
  } else {
    $("#bandeau-principal").innerHTML = `<span class="coord-dm">${geo.formaterDM(p.lat, p.lon)}</span>`;
    $("#bandeau-secondaire").textContent = infos;
  }
}

$("#bandeau").addEventListener("click", () => {
  etat.affichage = etat.affichage === "repere" ? "coord" : "repere";
  majBandeau();
});

/** Bouton ◎ : recentre sur le bateau ET réactive le suivi automatique. */
function majBoutonSuivre() {
  $("#btn-centrer").classList.toggle("actif", etat.suivre);
}
$("#btn-centrer").addEventListener("click", () => {
  etat.suivre = true;
  majBoutonSuivre();
  if (etat.position) carte.setView([etat.position.lat, etat.position.lon], Math.max(carte.getZoom(), 13));
  else toast(t("Position GPS pas encore trouvée"));
});
// Si on fait glisser la carte avec le doigt (pour regarder ailleurs), on arrête de suivre
carte.on("dragstart", () => { etat.suivre = false; majBoutonSuivre(); });

/** Garde l'écran allumé (sinon le GPS s'arrête). Utilisé pendant une sortie ou une navigation. */
async function garderEcranAllume(oui) {
  try {
    if (oui && "wakeLock" in navigator && !etat.wakeLock) {
      etat.wakeLock = await navigator.wakeLock.request("screen");
      etat.wakeLock.addEventListener("release", () => { etat.wakeLock = null; });
    } else if (!oui && etat.wakeLock) {
      await etat.wakeLock.release();
      etat.wakeLock = null;
    }
  } catch { /* refusé (batterie faible…) */ }
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && (enregistreur.actif || etat.nav)) garderEcranAllume(true);
});

// ----------------------------------------------------------
// 4. POINTS
// ----------------------------------------------------------

function iconePoint(p) {
  return L.divIcon({
    className: "marqueur-emoji" + (p.type === "filet" && p.statut === "releve" ? " ancien" : ""),
    html: TYPES_POINT[p.type]?.emoji || "📍",
    iconSize: [30, 30], iconAnchor: [15, 15],
  });
}

async function dessinerPointsCarte() {
  couchePoints.clearLayers();
  coucheProfondeursNotees.clearLayers();
  const points = await db.lireTout("points");
  for (const p of points) {
    const important = p.type === "port" || p.type === "repere";
    L.marker([p.lat, p.lon], { icon: iconePoint(p) })
      .bindTooltip(echapper(p.nom), {
        permanent: true, direction: "right", offset: [12, 0],
        className: "etiquette-point" + (important ? " etiquette-importante" : ""),
      })
      .on("click", () => ouvrirFichePoint(p.id))
      .addTo(couchePoints);
  }
  for (const m of await db.lireTout("profondeurs")) {
    L.marker([m.lat, m.lon], {
      pane: "paneProfondeurs", interactive: false,
      icon: L.divIcon({ className: "marqueur-profondeur", html: virgule(m.profondeur_m) + " " + u("m"), iconSize: [48, 18], iconAnchor: [24, 9] }),
    }).addTo(coucheProfondeursNotees);
  }
  // Les ports et lieux nommés de l'utilisateur deviennent des repères du bandeau
  etat.reperes = assemblerReperes(etat.reperesCarte, points);
  majBandeau();
}

/** Formulaire « Marquer ». emplacement = endroit choisi sur la carte (appui long), sinon le GPS. */
function ouvrirMarquer(emplacement = null) {
  const source = emplacement || etat.position;
  if (!source) { toast(t("Position GPS pas encore trouvée")); return; }
  let type = emplacement ? "repere" : "port";
  const boite = ouvrirModale(`
    <h2>${emplacement ? t("Marquer cet endroit") : t("Marquer ma position")}</h2>
    <p class="petit coord-dm">${geo.formaterDM(source.lat, source.lon)}</p>
    ${emplacement ? "" : `<button class="btn-gros btn-secondaire" id="btn-profondeur" style="width:100%">${t("📏 Noter une profondeur ici")}</button>`}
    <label>${t("Type")}</label>
    <div class="grille-choix" id="choix-type">
      ${Object.entries(TYPES_POINT).map(([code, tp]) =>
        `<button data-type="${code}" class="${code === type ? "actif" : ""}">${tp.emoji} ${t(tp.label)}</button>`).join("")}
    </div>
    <label for="champ-nom">${t("Nom")}</label>
    <input id="champ-nom" placeholder="${t("ex. Port de Kraten, passe nord…")}">
    <label for="champ-note">${t("Note (facultatif)")}</label>
    <textarea id="champ-note" rows="2"></textarea>
    <div class="actions">
      <button class="btn-gros btn-discret" id="annuler">${t("Annuler")}</button>
      <button class="btn-gros btn-principal" id="valider">${t("Enregistrer")}</button>
    </div>`);

  boite.querySelectorAll("#choix-type button").forEach((b) => b.addEventListener("click", () => {
    type = b.dataset.type;
    boite.querySelectorAll("#choix-type button").forEach((x) => x.classList.toggle("actif", x === b));
  }));
  boite.querySelector("#btn-profondeur")?.addEventListener("click", ouvrirProfondeur);
  boite.querySelector("#annuler").addEventListener("click", fermerModale);
  boite.querySelector("#valider").addEventListener("click", async () => {
    const tous = await db.lireTout("points");
    const nom = boite.querySelector("#champ-nom").value.trim() ||
      `${libelleType(type)} ${tous.filter((p) => p.type === type).length + 1}`;
    await db.enregistrer("points", {
      id: db.nouvelId(), type, nom,
      note: boite.querySelector("#champ-note").value.trim(),
      lat: source.lat, lon: source.lon,
      precision_m: emplacement ? null : Math.round(etat.position.precision),
      origine: emplacement ? "carte" : "gps",
      creeLe: new Date().toISOString(),
      statut: type === "filet" ? "pose" : null,   // filet : heure de pose = creeLe
    });
    fermerModale(); vibrer(); toast(t`« ${nom} » enregistré`);
    await rafraichirTout();
  });
}
$("#btn-marquer").addEventListener("click", () => ouvrirMarquer());
// Appui long : marquer un endroit vu sur la carte (ex. une passe repérée à la maison)
carte.on("contextmenu", (e) => ouvrirMarquer({ lat: e.latlng.lat, lon: e.latlng.lng }));
// Toucher simple : profondeur et coordonnées de l'endroit touché
carte.on("click", (e) => {
  toast(grilleDisponible() ? texteProfondeurIci(e.latlng.lat, e.latlng.lng) : geo.formaterDM(e.latlng.lat, e.latlng.lng), 4500);
});

/** Mesure de profondeur (corde / perche) : servira à calibrer la carte de profondeur. */
function ouvrirProfondeur() {
  if (!etat.position) { toast(t("Position GPS pas encore trouvée")); return; }
  const boite = ouvrirModale(`
    <h2>${t("📏 Profondeur mesurée ici")}</h2>
    <p class="petit">${t("Corde lestée ou perche. L'heure est notée (la marée change la profondeur).")}</p>
    <div class="compteur">
      <button id="moins">−</button>
      <input id="champ-prof" type="text" inputmode="decimal" value="${virgule(etat.derniereProfondeur)}">
      <button id="plus">+</button>
    </div>
    <p class="petit" style="text-align:center">${t("mètres")}</p>
    <div class="actions">
      <button class="btn-gros btn-discret" id="annuler">${t("Annuler")}</button>
      <button class="btn-gros btn-secondaire" id="valider">${t("Enregistrer")}</button>
    </div>`);
  const champ = boite.querySelector("#champ-prof");
  const ajuster = (d) => { champ.value = virgule(Math.max(0, (lireNombre(champ.value) || 0) + d)); };
  boite.querySelector("#moins").addEventListener("click", () => ajuster(-0.5));
  boite.querySelector("#plus").addEventListener("click", () => ajuster(0.5));
  boite.querySelector("#annuler").addEventListener("click", fermerModale);
  boite.querySelector("#valider").addEventListener("click", async () => {
    const valeur = lireNombre(champ.value);
    if (valeur == null || valeur < 0 || valeur > 60) { toast(t("Profondeur invalide")); return; }
    etat.derniereProfondeur = valeur;
    await db.enregistrer("profondeurs", {
      id: db.nouvelId(), lat: etat.position.lat, lon: etat.position.lon,
      precision_m: Math.round(etat.position.precision), profondeur_m: valeur, date: new Date().toISOString(),
    });
    fermerModale(); vibrer(); toast(t`${virgule(valeur)} m enregistré`);
    await rafraichirTout();
  });
}

/** Fiche d'un point : Aller / Modifier / Supprimer. */
/**
 * Fiche d'un rocher repéré par satellite : informations + réponse du pêcheur.
 *  « Oui » → nouveau point « Rocher » (gardé, sauvegardé, exporté comme les autres points) ;
 *  « Non » → le candidat disparaît de la carte (réversible dans l'onglet Plus).
 */
function ouvrirFicheRocher(c) {
  let distance = "";
  if (etat.position) {
    const d = geo.distanceMetres(etat.position.lat, etat.position.lon, c.lat, c.lon);
    const cap = geo.capDegres(etat.position.lat, etat.position.lon, c.lat, c.lon);
    distance = `<p><b>${geo.formaterDistance(d)}</b> · ${t`cap ${Math.round(cap)}°`} ${geo.pointCardinal(cap)}</p>`;
  }
  const fond = c.profondeur_m ? t`fond ≈ ${formaterProfondeur(c.profondeur_m)}` : "";
  const boite = ouvrirModale(`
    <h2>🪨 ${libelleNiveau(c.niveau)}</h2>
    <p class="petit">${fond}${fond ? " · " : ""}${t`tache d'environ ${diametreApprox(c.surface_m2)} m`}<br>
      <span class="coord-dm">${geo.formaterDM(c.lat, c.lon)}</span></p>
    ${distance}
    <p class="petit">${t("Tache sombre isolée dans le sable, vue par satellite. Ce peut être un rocher… ou une petite touffe d'herbier : <b>à vérifier sur place</b>.")}</p>
    <div class="actions">
      <button class="btn-gros btn-principal" id="oui">${t("✔ Oui, c'est un rocher")}</button>
      <button class="btn-gros btn-danger" id="non">${t("✖ Non, rien ici")}</button>
    </div>
    <div class="actions">
      <button class="btn-gros btn-discret" id="fermer">${t("Fermer")}</button>
      <button class="btn-gros btn-secondaire" id="aller">${t("➜ Aller")}</button>
    </div>`);
  boite.querySelector("#fermer").addEventListener("click", fermerModale);
  boite.querySelector("#aller").addEventListener("click", () => {
    fermerModale();
    demarrerNavigation({ nom: libelleNiveau(c.niveau), wps: [{ lat: c.lat, lon: c.lon }], mode: "point" });
  });
  boite.querySelector("#oui").addEventListener("click", async () => {
    const tous = await db.lireTout("points");
    const nom = `${libelleType("rocher")} ${tous.filter((p) => p.type === "rocher").length + 1}`;
    await db.enregistrer("points", {
      id: db.nouvelId(), type: "rocher", nom,
      note: t("Repéré par satellite, confirmé sur place"),
      lat: c.lat, lon: c.lon, precision_m: c.precision_m || null,
      origine: "satellite", creeLe: new Date().toISOString(), statut: null,
    });
    enregistrerReponse(c.id, "oui");
    etat.rochers.redessiner();
    fermerModale(); vibrer(); toast(t`« ${nom} » ajouté à tes points`);
    await rafraichirTout();
  });
  boite.querySelector("#non").addEventListener("click", async () => {
    enregistrerReponse(c.id, "non");
    etat.rochers.redessiner();
    fermerModale(); toast(t("Retiré de la carte"));
    dessinerInfoRochers();
  });
}

/** Fiche d'une balise (OpenSeaMap) : distance, cap, aller, partager, lui donner son numéro. */
function ouvrirFicheBalise(b) {
  let distance = "";
  if (etat.position) {
    const d = geo.distanceMetres(etat.position.lat, etat.position.lon, b.lat, b.lon);
    const cap = geo.capDegres(etat.position.lat, etat.position.lon, b.lat, b.lon);
    distance = `<div class="carte-coord"><div class="cc-chiffres" style="border-top:0">
      <div><small>${t("Distance")}</small><b>${geo.formaterDistance(d)}</b></div>
      <div><small>${t("Cap")}</small><b>${Math.round(cap)}° ${geo.pointCardinal(cap)}</b></div></div></div>`;
  }
  const boite = ouvrirModale(`
    <div class="modale-entete">
      <span class="bulle bulle-orange">${b.categorie === "phare" ? "✷" : "🔶"}</span>
      <div><h2>${echapper(nomBalise(b))}</h2>
        <p class="petit">${typeBalise(b)}${b.couleur ? ` · ${t(b.couleur)}` : ""} · <span class="coord-dm">${geo.formaterDM(b.lat, b.lon)}</span></p></div>
      <button class="fermer-x" id="fermer" aria-label="${t("Fermer")}">✕</button>
    </div>
    ${distance}
    <label for="champ-nom-balise">${t("Son nom ou son numéro")}</label>
    <div class="ligne-nom-balise">
      <input id="champ-nom-balise" placeholder="${t("ex. Balise 5")}" value="${echapper(nomBalise(b) === typeBalise(b) || nomBalise(b) === b.nom ? "" : nomBalise(b))}">
      <button class="btn-gros btn-discret" id="nommer">${t("OK")}</button>
    </div>
    <p class="aide">${t("Source : OpenSeaMap. Le numéro que tu donnes reste dans ton téléphone.")}</p>
    <div class="actions">
      <button class="btn-gros btn-discret" id="partager"><svg class="ico"><use href="#i-partage"/></svg>${t("Partager")}</button>
      <button class="btn-gros btn-principal" id="aller">${t("➜ Aller")}</button>
    </div>`);
  boite.querySelector("#fermer").addEventListener("click", fermerModale);
  boite.querySelector("#nommer").addEventListener("click", () => {
    nommerBalise(b.id, boite.querySelector("#champ-nom-balise").value.trim());
    etat.coucheBalises?.rafraichir();
    fermerModale(); vibrer(); toast(t`« ${nomBalise(b)} » enregistré`);
    dessinerListePoints();
  });
  boite.querySelector("#partager").addEventListener("click", () => partagerEndroit(b.lat, b.lon, nomBalise(b)));
  boite.querySelector("#aller").addEventListener("click", () => {
    fermerModale();
    demarrerNavigation({ nom: nomBalise(b), wps: [{ lat: b.lat, lon: b.lon }], mode: "point" });
  });
}

async function ouvrirFichePoint(id) {
  const p = await db.lire("points", id);
  if (!p) return;
  const tp = TYPES_POINT[p.type] || TYPES_POINT.autre;
  let distance = "";
  if (etat.position) {
    const d = geo.distanceMetres(etat.position.lat, etat.position.lon, p.lat, p.lon);
    const cap = geo.capDegres(etat.position.lat, etat.position.lon, p.lat, p.lon);
    distance = `<p><b>${geo.formaterDistance(d)}</b> · ${t`cap ${Math.round(cap)}°`} ${geo.pointCardinal(cap)}</p>`;
  }
  const boite = ouvrirModale(`
    <h2>${tp.emoji} ${echapper(p.nom)}</h2>
    <p class="petit">${t(tp.label)}<br><span class="coord-dm">${geo.formaterDM(p.lat, p.lon)}</span></p>
    ${distance}
    <label for="champ-nom">${t("Nom")}</label>
    <input id="champ-nom" value="${echapper(p.nom)}">
    <label for="champ-note">${t("Note")}</label>
    <textarea id="champ-note" rows="2">${echapper(p.note)}</textarea>
    <div class="actions">
      <button class="btn-gros btn-secondaire" id="aller">${t("➜ Aller")}</button>
      <button class="btn-gros btn-discret" id="partager"><svg class="ico"><use href="#i-partage"/></svg>${t("Partager")}</button>
    </div>
    <div class="actions">
      <button class="btn-gros btn-discret" id="fermer">${t("Fermer")}</button>
      <button class="btn-gros btn-danger" id="suppr">${t("Supprimer")}</button>
      <button class="btn-gros btn-principal" id="sauver">${t("Enregistrer")}</button>
    </div>`);
  boite.querySelector("#fermer").addEventListener("click", fermerModale);
  boite.querySelector("#partager").addEventListener("click", () => partagerEndroit(p.lat, p.lon, p.nom));
  boite.querySelector("#aller").addEventListener("click", () => {
    fermerModale();
    demarrerNavigation({ nom: p.nom, wps: [{ lat: p.lat, lon: p.lon }], mode: "point" });
  });
  boite.querySelector("#sauver").addEventListener("click", async () => {
    p.nom = boite.querySelector("#champ-nom").value.trim() || p.nom;
    p.note = boite.querySelector("#champ-note").value.trim();
    await db.enregistrer("points", p);
    fermerModale(); toast(t("Modifié"));
    await rafraichirTout();
  });
  boite.querySelector("#suppr").addEventListener("click", async () => {
    if (await demanderConfirmation(t`Supprimer « ${p.nom} » ?`, t("Supprimer"), true)) {
      await db.supprimer("points", p.id);
      await rafraichirTout();
    }
  });
}

// ----------------------------------------------------------
// 5. NAVIGATION
// ----------------------------------------------------------
// Une navigation = une liste de « points de passage » (wps).
//   - vers un point : un seul point de passage ;
//   - le long d'un trajet (Retour / Refaire) : un point tous les ~80 m.
// On vise le point de passage courant ; quand on s'en approche à moins de
// 40 m, on passe au suivant. La distance affichée est la distance RESTANTE
// le long du chemin, pas à vol d'oiseau.

const SEUIL_POINT_PASSAGE_M = 40;

function demarrerNavigation(nav) {
  etat.nav = { ...nav, i: 0 };
  // Si on est déjà en chemin, on commence au point de passage le plus proche
  if (etat.position && nav.wps.length > 1) {
    let meilleur = 0, dMin = Infinity;
    nav.wps.forEach((w, k) => {
      const d = geo.distanceMetres(etat.position.lat, etat.position.lon, w.lat, w.lon);
      if (d < dMin) { dMin = d; meilleur = k; }
    });
    etat.nav.i = meilleur;
  }
  $("#panneau-nav").classList.remove("cache");
  $("#nav-nom").textContent = nav.nom;
  $("#nav-garder").classList.toggle("cache", !(nav.versCible && etat.cible && !etat.cible.gardee));
  ligneNav.addTo(carte);
  afficherEcran("ecran-carte");
  activerBoussole();
  garderEcranAllume(true);
  dejaArrive = false;
  mettreAJourNavigation();
  const limites = L.latLngBounds(nav.wps.map((w) => [w.lat, w.lon]));
  if (etat.position) limites.extend([etat.position.lat, etat.position.lon]);
  carte.fitBounds(limites, { padding: [70, 70], maxZoom: 15 });
}

async function arreterNavigation() {
  // Endroit reçu jamais enregistré : on demande avant qu'il disparaisse de la carte
  if (etat.nav?.versCible && etat.cible && !etat.cible.gardee &&
      await proposerGarder(t`« ${etat.cible.nom} » n'est pas dans tes points : il disparaîtra de la carte.`, t("Ne pas garder"))) {
    await garderCible();
  }
  etat.nav = null;
  etat.cible = null;
  coucheCible.clearLayers();
  $("#nav-garder").classList.add("cache");
  $("#panneau-nav").classList.add("cache");
  carte.removeLayer(ligneNav);
  if (!enregistreur.actif) garderEcranAllume(false);
}
$("#nav-arreter").addEventListener("click", arreterNavigation);

let dejaArrive = false;
function mettreAJourNavigation() {
  const nav = etat.nav;
  if (!nav) return;
  const p = etat.position;
  if (!p) { $("#nav-distance").textContent = t("GPS…"); return; }
  const dist = (w) => geo.distanceMetres(p.lat, p.lon, w.lat, w.lon);
  const dernier = nav.wps.length - 1;

  // Avancer au point de passage suivant si on est assez près (ou si le suivant est plus proche)
  while (nav.i < dernier &&
         (dist(nav.wps[nav.i]) < Math.max(SEUIL_POINT_PASSAGE_M, p.precision) ||
          dist(nav.wps[nav.i + 1]) < dist(nav.wps[nav.i]))) {
    nav.i++;
  }
  const cible = nav.wps[nav.i];
  let restant = dist(cible);
  for (let k = nav.i; k < dernier; k++) {
    restant += geo.distanceMetres(nav.wps[k].lat, nav.wps[k].lon, nav.wps[k + 1].lat, nav.wps[k + 1].lon);
  }
  const cap = geo.capDegres(p.lat, p.lon, cible.lat, cible.lon);
  ligneNav.setLatLngs([[p.lat, p.lon], ...nav.wps.slice(nav.i).map((w) => [w.lat, w.lon])]);

  // Orientation de la flèche : boussole > route du bateau > nord en haut
  // Sans boussole ni route GPS : flèche orientée par rapport à la CARTE (qui peut être tournée)
  let rotation = cap + rotationCarte(), reference = rotationCarte() ? t("selon la carte") : t("nord en haut");
  if (etat.capBoussole != null) { rotation = cap - etat.capBoussole; reference = t("boussole"); }
  else if (p.cap != null && p.vitesse > 1) { rotation = cap - p.cap; reference = t("route du bateau"); }
  $("#nav-fleche").style.transform = `rotate(${rotation}deg)`;
  $("#nav-distance").textContent = geo.formaterDistance(restant);
  $("#nav-cap").textContent = `${t`Cap ${Math.round(cap)}°`} ${geo.pointCardinal(cap)} · ${reference}` +
    (nav.wps.length > 1 ? " · " + t`étape ${nav.i + 1}/${nav.wps.length}` : "");

  const seuil = Math.max(20, p.precision);
  if (nav.i === dernier && dist(cible) < seuil && !dejaArrive) {
    dejaArrive = true;
    vibrer([200, 100, 200]);
    toast(t`Arrivé : ${nav.nom}`);
  }
}

let boussoleActive = false;
let derniereBoussole = 0;
function activerBoussole() {
  if (boussoleActive) return;
  boussoleActive = true;
  // Chrome Android : orientation par rapport au nord ; alpha tourne en sens inverse.
  // Le capteur envoie ~60 mesures/s : on n'en traite que 10/s (batterie).
  window.addEventListener("deviceorientationabsolute", (e) => {
    if (e.alpha == null || Date.now() - derniereBoussole < 100) return;
    derniereBoussole = Date.now();
    etat.capBoussole = (360 - e.alpha) % 360;
    majBateau();
    mettreAJourNavigation();
  });
}

/** Suivre une sortie enregistrée : sens "retour" (vers le départ) ou "aller". */
function suivreTrace(trace, sens) {
  const pts = sens === "retour" ? [...trace.points].reverse() : trace.points;
  const wps = geo.pointsDePassage(pts, 80);
  if (wps.length < 2) { toast(t("Trajet trop court")); return; }
  demarrerNavigation({
    nom: sens === "retour" ? t("↩ Retour par le même chemin") : t`➜ Même chemin qu'à la sortie du ${geo.formaterDate(trace.debut)}`,
    wps, mode: "trace",
  });
}

// ----------------------------------------------------------
// VUE 3D (6 × 6 km autour du centre de la carte, voir vue3d.js)
// ----------------------------------------------------------
$("#btn-3d").addEventListener("click", async () => {
  const centre = carte.getCenter();
  const reponses = lireReponses();
  const points = await db.lireTout("points");
  ouvrir3D({
    centre: { lat: centre.lat, lon: centre.lng },
    meta: etat.meta,
    zones: zonesDe(etat.meta),
    points: points.map((p) => ({ nom: p.nom, emoji: (TYPES_POINT[p.type] || TYPES_POINT.autre).emoji, lat: p.lat, lon: p.lon })),
    bateau: etat.position ? { lat: etat.position.lat, lon: etat.position.lon, cap: etat.position.cap } : null,
    // Rochers à vérifier, sauf ceux que le pêcheur a écartés (« Non, rien ici »)
    rochers: (etat.rochersGeojson?.features || [])
      .map((f) => ({ lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], niveau: f.properties.niveau }))
      .filter((r) => reponses[idCandidat(r.lat, r.lon)] !== "non"),
    noms: (etat.reperesCarte || []).filter((r) => r.lat != null && ["ile", "ilot", "port"].includes(r.categorie)),
  });
});

// ----------------------------------------------------------
// PARTAGER UN ENDROIT / ALLER À DES COORDONNÉES
// ----------------------------------------------------------
// Un pêcheur partage un endroit (message WhatsApp avec les coordonnées et un lien) ;
// un autre colle ce message ou tape les coordonnées → l'endroit apparaît sur sa carte,
// il peut le garder comme point et s'y faire guider (flèche, distance, cap).
// Tout marche sans internet, sauf l'envoi du message lui-même.

const coucheCible = L.layerGroup().addTo(carte);

// Endroit reçu affiché sur la carte : { lat, lon, nom, gardee }. Tant qu'il n'est pas gardé,
// l'app propose de l'enregistrer (bouton « Garder » pendant le trajet, toucher l'épingle, ou à l'arrêt).
etat.cible = null;

async function garderCible() {
  const c = etat.cible;
  if (!c || c.gardee) return;
  await db.enregistrer("points", {
    id: db.nouvelId(), type: "autre", nom: c.nom, note: t("Reçu par coordonnées"),
    lat: c.lat, lon: c.lon, precision_m: null, origine: "partage", creeLe: new Date().toISOString(), statut: null,
  });
  c.gardee = true;
  $("#nav-garder").classList.add("cache");
  vibrer(); toast(t`« ${c.nom} » enregistré`);
  await rafraichirTout();
}
$("#nav-garder").addEventListener("click", garderCible);

/** Petite fenêtre « Garder cet endroit ? » ; résout true / false. */
function proposerGarder(message, texteNon) {
  return new Promise((resoudre) => {
    const boite = ouvrirModale(`
      <div class="modale-entete">
        <span class="bulle bulle-vert"><svg class="ico"><use href="#i-point"/></svg></span>
        <div><h2>${t("Garder cet endroit ?")}</h2><p class="petit">${message}</p></div>
      </div>
      <div class="actions">
        <button class="btn-gros btn-discret" id="non">${texteNon}</button>
        <button class="btn-gros btn-vert" id="oui">${t("💾 Garder")}</button>
      </div>`);
    boite.querySelector("#oui").addEventListener("click", () => { fermerModale(); resoudre(true); });
    boite.querySelector("#non").addEventListener("click", () => { fermerModale(); resoudre(false); });
  });
}

function montrerCible(c) {
  etat.cible = { lat: c.lat, lon: c.lon, nom: c.nom, gardee: !!c.gardee };
  coucheCible.clearLayers();
  const epingle = `<span class="anneau"></span><svg width="34" height="44" viewBox="0 0 34 44">
    <path d="M17 43C17 43 2 27 2 16.5A15 15 0 0 1 32 16.5C32 27 17 43 17 43Z" fill="#ff3d57" stroke="#fff" stroke-width="2.5"/>
    <circle cx="17" cy="16.5" r="6" fill="#fff"/></svg>`;
  L.marker([c.lat, c.lon], {
    zIndexOffset: 900,
    icon: L.divIcon({ className: "cible-partage", html: epingle, iconSize: [34, 44], iconAnchor: [17, 44] }),
  }).bindTooltip(echapper(c.nom), { permanent: true, direction: "right", offset: [14, -26], className: "etiquette-point etiquette-importante" })
    .on("click", async () => {
      if (etat.cible && !etat.cible.gardee &&
          await proposerGarder(t`« ${etat.cible.nom} » n'est pas encore dans tes points.`, t("Plus tard"))) garderCible();
    })
    .addTo(coucheCible);
}

/** Lien qui ouvre l'app directement sur l'endroit (si l'app est installée, Android l'ouvre dedans). */
const lienPartage = (lat, lon, nom) =>
  `${location.origin}${location.pathname}#aller=${lat.toFixed(5)},${lon.toFixed(5)},${encodeURIComponent(nom || "")}`;

async function partagerEndroit(lat, lon, nom) {
  const texte = `📍 ${nom}\n${geo.texteCoordonnees(lat, lon)}\n\n🧭 ${t("Ouvrir dans Kerkennah Mer :")}\n${lienPartage(lat, lon, nom)}`;
  // Menu « Partager » d'Android (WhatsApp, SMS…) ; sinon copie dans le presse-papiers
  if (navigator.share) {
    try { await navigator.share({ title: nom, text: texte }); return; } catch (e) { if (e.name === "AbortError") return; }
  }
  try {
    await navigator.clipboard.writeText(texte);
    toast(t("Coordonnées copiées : colle-les dans WhatsApp"), 4000);
  } catch {
    const boite = ouvrirModale(`<h2>${t("Copie ce texte")}</h2>
      <textarea rows="5" readonly dir="ltr" style="width:100%">${echapper(texte)}</textarea>
      <div class="actions"><button class="btn-gros btn-principal" id="fermer">${t("Fermer")}</button></div>`);
    boite.querySelector("#fermer").addEventListener("click", fermerModale);
  }
}

/**
 * La ligne droite jusqu'à l'endroit passe-t-elle sur de la terre ou des hauts-fonds ?
 * On regarde la carte des profondeurs tous les 50 m (sans les 200 premiers et derniers mètres :
 * on part souvent d'un port et on arrive souvent sur un banc).
 */
function analyserLigneDroite(depart, arrivee) {
  if (!grilleDisponible() || !depart) return null;
  const d = geo.distanceMetres(depart.lat, depart.lon, arrivee.lat, arrivee.lon);
  const n = Math.max(2, Math.ceil(d / 50));
  const seuil = lireReglage().seuil;
  const r = { terre: false, bas: false, seuil };
  for (let k = 1; k < n; k++) {
    if (k * 50 < 200 || (n - k) * 50 < 200) continue;
    const lat = depart.lat + (arrivee.lat - depart.lat) * k / n, lon = depart.lon + (arrivee.lon - depart.lon) * k / n;
    if (!dansLaGrille(lat, lon)) continue;
    const p = profondeurA(lat, lon);
    if (p == null) { if (auBordDeLEau(lat, lon)) r.bas = true; else r.terre = true; }
    else if (p <= seuil) r.bas = true;
  }
  return r;
}

/** Fenêtre « Aller à des coordonnées » : coller un message reçu ou taper des coordonnées. */
function ouvrirCoordonnees(texteInitial = "", nomInitial = "") {
  const boite = ouvrirModale(`
    <div class="modale-entete">
      <span class="bulle"><svg class="ico"><use href="#i-coord"/></svg></span>
      <div><h2>${t("Aller à des coordonnées")}</h2>
        <p class="petit">${t("Colle le message reçu ou tape les coordonnées")}</p></div>
      <button class="fermer-x" id="annuler" aria-label="${t("Fermer")}">✕</button>
    </div>
    <div class="segments mode-coord">
      <button data-mode="chiffres" class="actif">${t("🔢 Taper les chiffres")}</button>
      <button data-mode="message">${t("📋 Message reçu")}</button>
    </div>
    <!-- Mode 1 : chiffres seuls, l'app ajoute ° , ' N E (clavier numérique) -->
    <div id="mode-chiffres">
      <label for="champ-lat">${t("Latitude")}</label>
      <input id="champ-lat" class="champ-dm" inputmode="numeric" dir="ltr" autocomplete="off" placeholder="34°44,123' N">
      <label for="champ-lon">${t("Longitude")}</label>
      <input id="champ-lon" class="champ-dm" inputmode="numeric" dir="ltr" autocomplete="off" placeholder="11°12,456' E">
      <p class="aide">${t("Tape seulement les chiffres, l'app ajoute ° , ' N et E. Exemple :")} <span class="coord-dm">3444123 → 34°44,123' N</span></p>
    </div>
    <!-- Mode 2 : coller le message reçu (WhatsApp…) -->
    <div id="mode-message" class="cache">
      <div class="zone-coord">
        <textarea id="champ-coord" rows="2" dir="ltr" placeholder="34°44,123' N  11°12,456' E"></textarea>
        <button class="btn-coller" id="coller"><svg class="ico"><use href="#i-coller"/></svg>${t("Coller")}</button>
      </div>
      <p class="aide">${t("Degrés-minutes, décimal (34.73538, 11.20760) ou lien Google Maps : tout est accepté.")}</p>
    </div>
    <div id="apercu-coord"></div>
    <label for="champ-nom-coord">${t("Nom")}</label>
    <input id="champ-nom-coord" placeholder="${t("ex. Coin de Ali")}">
    <button class="btn-gros btn-principal bloc" id="aller"><svg class="ico"><use href="#i-cap"/></svg>${t("Y aller")}</button>
    <div class="actions" style="margin-top:8px">
      <button class="btn-gros btn-discret" id="voir"><svg class="ico"><use href="#i-carte"/></svg>${t("Voir")}</button>
      <button class="btn-gros btn-discret" id="garder"><svg class="ico"><use href="#i-point"/></svg>${t("Garder")}</button>
    </div>`);
  const champ = boite.querySelector("#champ-coord"), champNom = boite.querySelector("#champ-nom-coord");
  const champLat = boite.querySelector("#champ-lat"), champLon = boite.querySelector("#champ-lon");
  let c = null, mode = "chiffres";
  const chiffresDe = (el) => el.value.replace(/\D/g, "");

  /** Lit l'endroit selon le mode : { c } si complet, { erreur } si impossible, {} si pas encore fini. */
  function lire() {
    if (mode === "message") {
      if (!champ.value.trim()) return {};
      const r = geo.lireCoordonnees(champ.value);
      return r ? { c: r } : { erreur: t("Vérifie les chiffres, par exemple :") };
    }
    const lat = geo.lireChiffresDM(chiffresDe(champLat)), lon = geo.lireChiffresDM(chiffresDe(champLon));
    if (Number.isNaN(lat) || Number.isNaN(lon)) return { erreur: t("Les minutes vont de 00 à 59. Exemple :") };
    if (lat == null || lon == null) return {};
    return { c: { lat, lon, nom: null } };
  }

  const maj = () => {
    const r = lire();
    c = r.c || null;
    if (c?.nom && !champNom.value) champNom.value = c.nom;
    boite.querySelectorAll("#garder, #aller, #voir").forEach((b) => { b.disabled = !c; });
    const apercu = boite.querySelector("#apercu-coord");
    if (!c && !r.erreur) { apercu.innerHTML = ""; return; }
    if (!c) {
      apercu.innerHTML = `<div class="carte-coord erreur"><div class="cc-haut"><span class="cc-pastille">✕</span>${t("Coordonnées non reconnues")}</div>
        <div class="cc-sous">${r.erreur} <span class="coord-dm">34°44,123' N 11°12,456' E</span></div></div>`;
      return;
    }
    let html = `<div class="carte-coord"><div class="cc-haut"><span class="cc-pastille">✓</span><span class="coord-dm">${geo.formaterDM(c.lat, c.lon)}</span></div>`;
    if (etat.position) {
      const d = geo.distanceMetres(etat.position.lat, etat.position.lon, c.lat, c.lon);
      const cap = geo.capDegres(etat.position.lat, etat.position.lon, c.lat, c.lon);
      html += `<div class="cc-chiffres"><div><small>${t("Distance")}</small><b>${geo.formaterDistance(d)}</b></div>
        <div><small>${t("Cap")}</small><b>${Math.round(cap)}° ${geo.pointCardinal(cap)}</b></div></div>`;
      const alerte = (classe, texte) => `<div class="cc-alerte ${classe}"><span>${classe === "vert" ? "✓" : "⚠"}</span><span>${texte}</span></div>`;
      if (d > 150000) html += alerte("rouge", t("Très loin de toi : vérifie les coordonnées."));
      const l = analyserLigneDroite(etat.position, c);
      if (l?.terre) html += alerte("orange", t("La ligne droite traverse de la terre : contourne par la mer."));
      else if (l?.bas) html += alerte("orange", t`La ligne droite passe sur des fonds de ${virgule(l.seuil)} m ou moins : suis les chenaux.`);
      else if (l) html += alerte("vert", t("Ligne droite sans haut-fond connu sur la carte."));
    }
    apercu.innerHTML = html + "</div>";
  };
  champ.addEventListener("input", maj);

  // Cases « chiffres seuls » : on garde les chiffres et on réécrit le texte avec ° , ' N/E.
  // Effacer un symbole (° , ' ou la lettre) efface en fait le dernier chiffre.
  function brancherCase(el, hemisphere, suivant) {
    let precedent = "";
    el.addEventListener("input", () => {
      let ch = chiffresDe(el);
      if (el.value.length < precedent.length && ch === precedent.replace(/\D/g, "")) ch = ch.slice(0, -1);
      ch = ch.slice(0, 8);                                     // 2 degrés + 2 minutes + 4 décimales au plus
      el.value = precedent = geo.formaterChiffresDM(ch, hemisphere);
      el.setSelectionRange(el.value.length, el.value.length);  // le curseur reste à la fin
      if (suivant && ch.length >= 7 && el === document.activeElement) suivant.focus();   // latitude finie → longitude
      maj();
    });
  }
  brancherCase(champLat, "N", champLon);
  brancherCase(champLon, "E", null);

  function changerMode(m) {
    mode = m;
    boite.querySelectorAll(".mode-coord button").forEach((b) => b.classList.toggle("actif", b.dataset.mode === m));
    boite.querySelector("#mode-chiffres").classList.toggle("cache", m !== "chiffres");
    boite.querySelector("#mode-message").classList.toggle("cache", m !== "message");
    maj();
  }
  boite.querySelectorAll(".mode-coord button").forEach((b) => b.addEventListener("click", () => {
    changerMode(b.dataset.mode);
    (b.dataset.mode === "chiffres" ? champLat : champ).focus();
  }));

  champ.value = texteInitial;
  champNom.value = nomInitial;
  changerMode(texteInitial ? "message" : "chiffres");
  const nom = () => champNom.value.trim() || t("Endroit reçu");
  boite.querySelector("#annuler").addEventListener("click", fermerModale);
  // Bouton « Coller » : lit le presse-papiers (Android demande l'autorisation la première fois)
  boite.querySelector("#coller").addEventListener("click", async () => {
    try {
      champ.value = await navigator.clipboard.readText();
      maj();
    } catch {
      toast(t("Appuie longuement dans la case, puis « Coller »"), 4000);
      champ.focus();
    }
  });
  boite.querySelector("#voir").addEventListener("click", () => {
    const cible = { ...c, nom: nom() };
    fermerModale(); afficherEcran("ecran-carte"); montrerCible(cible);
    etat.suivre = false; majBoutonSuivre();
    carte.setView([cible.lat, cible.lon], Math.max(carte.getZoom(), 14));
  });
  boite.querySelector("#aller").addEventListener("click", () => {
    const cible = { ...c, nom: nom() };
    fermerModale(); montrerCible(cible);
    demarrerNavigation({ nom: cible.nom, wps: [{ lat: cible.lat, lon: cible.lon }], mode: "point", versCible: true });
  });
  boite.querySelector("#garder").addEventListener("click", async () => {
    fermerModale();
    etat.cible = { lat: c.lat, lon: c.lon, nom: nom(), gardee: false };
    await garderCible();
  });
  if (!texteInitial) champLat.focus();   // ouvre directement le clavier numérique
}

$("#btn-coordonnees").addEventListener("click", () => ouvrirCoordonnees());
$("#btn-partager-position").addEventListener("click", () => {
  if (!etat.position) { toast(t("Position GPS pas encore trouvée")); return; }
  const maintenant = new Date();
  partagerEndroit(etat.position.lat, etat.position.lon,
    t`Ma position (${geo.formaterDate(maintenant.toISOString())})`);
});

/** L'app a été ouverte par un lien partagé (…#aller=lat,lon,nom) : on propose d'y aller. */
function verifierLienPartage() {
  if (!location.hash.startsWith("#aller=")) return;
  const c = geo.lireCoordonnees(location.hash);   // décode aussi le nom (espaces, accents, arabe)
  history.replaceState(null, "", location.pathname + location.search);   // ne pas rouvrir au prochain rechargement
  if (c) ouvrirCoordonnees(`${c.lat.toFixed(5)}, ${c.lon.toFixed(5)}`, c.nom || "");
}
window.addEventListener("hashchange", verifierLienPartage);

// ----------------------------------------------------------
// 6. SORTIES (enregistrement du trajet)
// ----------------------------------------------------------

function majBoutonsSortie() {
  const b = $("#btn-sortie");
  if (enregistreur.actif) {
    const km = geo.longueurTrace(enregistreur.points) / 1000;
    b.textContent = t`■ Fin (${virgule(km)} km)`;
    b.classList.replace("btn-vert", "btn-rouge");
  } else {
    b.textContent = t("▶ Sortie");
    b.classList.replace("btn-rouge", "btn-vert");
  }
  $("#btn-retour").classList.toggle("cache", !(enregistreur.actif && enregistreur.points.length >= 2));
}

$("#btn-sortie").addEventListener("click", async () => {
  if (!enregistreur.actif) {
    await enregistreur.demarrer();
    if (etat.position) await enregistreur.ajouter(etat.position);
    ligneTrajet.setLatLngs([]);
    garderEcranAllume(true);
    toast(t("Sortie commencée : le trajet est enregistré. Garde l'app ouverte."), 4000);
  } else {
    if (!(await demanderConfirmation(t("Terminer la sortie ?"), t("Terminer")))) return;
    const trace = await enregistreur.arreter();
    if (!etat.nav) garderEcranAllume(false);
    toast(trace ? t`Sortie enregistrée : ${geo.formaterDistance(geo.longueurTrace(trace.points))}` : t("Sortie trop courte, non gardée"));
    ligneTrajet.setLatLngs([]);
    await rafraichirTout();
  }
  majBoutonsSortie();
});

$("#btn-retour").addEventListener("click", () => {
  if (enregistreur.actif) suivreTrace(enregistreur.trace, "retour");
});

// ----------------------------------------------------------
// 7. ÉCRANS POINTS, SORTIES, PLUS
// ----------------------------------------------------------

const FILTRES = { tous: t("Tous"), balises: `🔶 ${t("Balises")}`, ...Object.fromEntries(Object.entries(TYPES_POINT).map(([k, tp]) => [k, `${tp.emoji} ${t(tp.label)}`])) };

function dessinerFiltres() {
  $("#filtres-points").innerHTML = Object.entries(FILTRES).map(([k, l]) =>
    `<button data-f="${k}" class="${k === etat.filtrePoints ? "actif" : ""}">${l}</button>`).join("");
  $("#filtres-points").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
    etat.filtrePoints = b.dataset.f; dessinerFiltres(); dessinerListePoints();
  }));
}

/** Filtre « Balises » : balises OpenSeaMap + balises ajoutées par le pêcheur, de la plus proche à la plus loin. */
async function dessinerListeBalises() {
  const pos = etat.position;
  const miennes = (await db.lireTout("points")).filter((p) => p.type === "balise");
  // Le fichier contient aussi les feux de toute la côte (Sousse, Djerba, Lampedusa…) :
  // la liste ne garde que ceux à moins de 50 km du bateau (ou du centre de Kerkennah sans GPS).
  const centre = pos || { lat: CENTRE_KERKENNAH[0], lon: CENTRE_KERKENNAH[1] };
  let lignes = [
    ...(etat.balises || []).map((b) => {
      const nom = nomBalise(b), type = typeBalise(b);
      return { b, nom, sous: nom === type ? "" : type, lat: b.lat, lon: b.lon };
    }),
    ...miennes.map((p) => ({ p, nom: p.nom, sous: t("Ajoutée par toi"), lat: p.lat, lon: p.lon })),
  ];
  lignes.forEach((l) => { l.d = geo.distanceMetres(centre.lat, centre.lon, l.lat, l.lon); });
  lignes = lignes.filter((l) => l.d <= 50000).sort((a, b) => a.d - b.d);
  const ul = $("#liste-points");
  if (!lignes.length) {
    ul.innerHTML = `<li class="vide">${t("Aucune balise connue. Ajoute-les avec « Marquer » → Balise.")}</li>`;
    return;
  }
  ul.innerHTML = lignes.map((l, k) => {
    const ou = pos ? `${geo.formaterDistance(l.d)} ${geo.pointCardinal(geo.capDegres(pos.lat, pos.lon, l.lat, l.lon))}` : "";
    const sous = [l.sous, ou].filter(Boolean).join(" · ");
    return `<li data-k="${k}"><span class="pastille">${l.b?.categorie === "phare" ? "✷" : "🔶"}</span>
      <div class="infos"><div class="titre">${echapper(l.nom)}</div><div class="sous-titre">${sous}</div></div>
      <button class="btn-gros btn-secondaire" data-aller="${k}">${enArabe ? "⬅" : "➜"}</button></li>`;
  }).join("");
  ul.querySelectorAll("li[data-k]").forEach((li) => li.addEventListener("click", (e) => {
    if (e.target.closest("[data-aller]")) return;
    const l = lignes[li.dataset.k];
    l.b ? ouvrirFicheBalise(l.b) : ouvrirFichePoint(l.p.id);
  }));
  ul.querySelectorAll("[data-aller]").forEach((bt) => bt.addEventListener("click", () => {
    const l = lignes[bt.dataset.aller];
    demarrerNavigation({ nom: l.nom, wps: [{ lat: l.lat, lon: l.lon }], mode: "point" });
  }));
}

async function dessinerListePoints() {
  if (etat.filtrePoints === "balises") return dessinerListeBalises();
  let points = await db.lireTout("points");
  if (etat.filtrePoints !== "tous") points = points.filter((p) => p.type === etat.filtrePoints);
  const pos = etat.position;
  if (pos) {
    points.forEach((p) => { p._d = geo.distanceMetres(pos.lat, pos.lon, p.lat, p.lon); });
    points.sort((a, b) => a._d - b._d);
  } else {
    points.sort((a, b) => b.creeLe.localeCompare(a.creeLe));
  }
  const ul = $("#liste-points");
  if (!points.length) {
    ul.innerHTML = `<li class="vide">${t("Aucun point. Sur la carte : « Marquer », ou appui long sur un endroit.")}</li>`;
    return;
  }
  ul.innerHTML = points.map((p) => {
    const tp = TYPES_POINT[p.type] || TYPES_POINT.autre;
    let sous = t(tp.label);
    if (p._d != null) sous += ` · ${geo.formaterDistance(p._d)} ${geo.pointCardinal(geo.capDegres(pos.lat, pos.lon, p.lat, p.lon))}`;
    if (p.type === "filet") sous += " · " + (p.statut === "pose" ? t("🟢 en mer") : t("relevé"));
    return `<li data-id="${p.id}"><span class="pastille">${tp.emoji}</span>
      <div class="infos"><div class="titre">${echapper(p.nom)}</div><div class="sous-titre">${sous}</div></div>
      <button class="btn-gros btn-secondaire" data-aller="${p.id}">${enArabe ? "⬅" : "➜"}</button></li>`;
  }).join("");
  ul.querySelectorAll("li[data-id]").forEach((li) => li.addEventListener("click", (e) => {
    if (!e.target.closest("[data-aller]")) ouvrirFichePoint(li.dataset.id);
  }));
  ul.querySelectorAll("[data-aller]").forEach((b) => b.addEventListener("click", async () => {
    const p = await db.lire("points", b.dataset.aller);
    demarrerNavigation({ nom: p.nom, wps: [{ lat: p.lat, lon: p.lon }], mode: "point" });
  }));
}

async function dessinerSorties() {
  const traces = (await db.lireTout("traces"))
    .filter((tr) => tr.fin)   // la sortie en cours n'apparaît pas ici
    .sort((a, b) => b.debut.localeCompare(a.debut));
  const ul = $("#liste-sorties");
  if (!traces.length) {
    ul.innerHTML = `<li class="vide">${t("Aucune sortie enregistrée.<br>Sur la carte, appuie sur « ▶ Sortie » en partant.")}</li>`;
    return;
  }
  ul.innerHTML = traces.map((tr) => `
    <li data-id="${tr.id}">
      <div class="infos">
        <div class="titre">${geo.formaterDate(tr.debut)} · ${geo.formaterDistance(geo.longueurTrace(tr.points))}</div>
        <div class="sous-titre">${t`Durée ${geo.formaterDuree(tr.debut, tr.fin)}`}</div>
        <div class="boutons-ligne">
          <button class="btn-gros btn-discret" data-action="voir">${t("👁 Voir")}</button>
          <button class="btn-gros btn-secondaire" data-action="retour">${t("↩ Retour")}</button>
          <button class="btn-gros btn-principal" data-action="refaire">${t("➜ Refaire")}</button>
          <button class="btn-petit" data-action="suppr">🗑</button>
        </div>
      </div>
    </li>`).join("");
  ul.querySelectorAll("[data-action]").forEach((b) => b.addEventListener("click", async () => {
    const trace = await db.lire("traces", b.closest("li").dataset.id);
    const action = b.dataset.action;
    if (action === "voir") {
      ligneSortieAffichee.setLatLngs(trace.points.map((p) => [p[0], p[1]]));
      afficherEcran("ecran-carte");
      carte.fitBounds(ligneSortieAffichee.getBounds(), { padding: [60, 60] });
    } else if (action === "retour" || action === "refaire") {
      ligneSortieAffichee.setLatLngs(trace.points.map((p) => [p[0], p[1]]));
      suivreTrace(trace, action === "retour" ? "retour" : "aller");
    } else if (action === "suppr" && await demanderConfirmation(t("Supprimer cette sortie ?"), t("Supprimer"), true)) {
      await db.supprimer("traces", trace.id);
      ligneSortieAffichee.setLatLngs([]);
      await dessinerSorties();
    }
  }));
}

/** Section « Carte hors ligne » de l'onglet Plus. */
function dessinerInfoCarte() {
  const m = etat.meta;
  const bouton = $("#btn-telecharger-carte");
  if (!m) {
    $("#info-carte").textContent = t("La carte Kerkennah n'est pas encore préparée (voir README, preparer_carte.py). En attendant, la carte satellite internet est utilisée.");
    bouton.classList.add("cache");
    $("#alerte-carte").classList.add("cache");
    return;
  }
  const n = nombreTuiles(m);
  const ok = carteDejaTelechargee(m);
  $("#alerte-carte").classList.toggle("cache", ok);
  $("#info-carte").innerHTML = t`Image satellite du ${m.dates_images.join(", ")} · ${n} morceaux · ${virgule(m.taille_mo)} Mo` + "<br>" +
    (ok ? t("✅ Déjà téléchargée sur ce téléphone : utilisable en mer.") :
      t("⚠ Pas encore téléchargée : fais-le à la maison avec le wifi."));
  bouton.classList.remove("cache");
  bouton.textContent = ok ? t("⟳ Vérifier / compléter le téléchargement") : t("⬇ Télécharger la carte pour la mer");
}

/** Onglet Plus : bilan des rochers repérés par satellite. */
function dessinerInfoRochers() {
  const bloc = $("#bloc-rochers");
  if (!etat.rochers) { bloc.classList.add("cache"); return; }
  bloc.classList.remove("cache");
  const n = etat.rochers.compter();
  $("#info-rochers").innerHTML =
    t`${n.aVerifier} à vérifier (dont ${n.probables} probables) · ${n.confirmes} confirmés · ${n.ecartes} écartés`;
  $("#btn-reafficher-rochers").classList.toggle("cache", n.ecartes === 0);
}
$("#btn-reafficher-rochers").addEventListener("click", () => {
  const n = reafficherEcartes();
  etat.rochers?.redessiner();
  dessinerInfoRochers();
  toast(n > 1 ? t`${n} rochers remis sur la carte` : t`${n} rocher remis sur la carte`);
});

// Bandeau d'alerte sur la carte : toucher → onglet Plus
$("#alerte-carte").addEventListener("click", () => afficherEcran("ecran-plus"));

$("#btn-telecharger-carte").addEventListener("click", async (e) => {
  const bouton = e.currentTarget;
  bouton.disabled = true;
  const { total, erreurs } = await telechargerCarte(etat.meta, (fait, tot) => {
    $("#progres-carte").textContent = t`Téléchargement : ${Math.round((100 * fait) / tot)} % (${fait}/${tot})`;
  });
  bouton.disabled = false;
  $("#progres-carte").textContent = erreurs
    ? t`${erreurs} morceaux sur ${total} n'ont pas pu être téléchargés : relance avec une meilleure connexion.`
    : t("Carte prête pour la mer ✅");
  dessinerInfoCarte();
});

function afficherEcran(id) {
  document.querySelectorAll(".ecran").forEach((e) => e.classList.toggle("actif", e.id === id));
  document.querySelectorAll("#onglets button").forEach((b) => b.classList.toggle("actif", b.dataset.ecran === id));
  if (id === "ecran-meteo") { dessinerMeteo(); majMeteoAuto(); }
  if (id === "ecran-carte") carte.invalidateSize();
  if (id === "ecran-points") dessinerListePoints();
}
document.querySelectorAll("#onglets button").forEach((b) => b.addEventListener("click", () => afficherEcran(b.dataset.ecran)));
$("#modale").addEventListener("click", (e) => { if (e.target.id === "modale") fermerModale(); });

async function rafraichirTout() {
  await dessinerPointsCarte();
  await dessinerListePoints();
  await dessinerSorties();
  await dessinerReleves();
  await dessinerStats();
  dessinerInfoRochers();
  await dessinerSecurite();
}

// ----------------------------------------------------------
// SÉCURITÉ DES DONNÉES : protection contre l'effacement + rappel de sauvegarde
// ----------------------------------------------------------
// Les points ne sont QUE dans ce téléphone (pas de serveur). Deux risques :
//  1. le téléphone efface les données de l'app quand il manque de place, sauf si elles
//     sont « protégées » (navigator.storage.persist). Chrome accorde cette protection
//     surtout aux apps INSTALLÉES sur l'écran d'accueil, et peut la refuser sans rien dire :
//     on affiche donc le résultat, pour que le pêcheur sache s'il est protégé ;
//  2. téléphone perdu, cassé ou vidé : seule une sauvegarde (fichier) permet de tout récupérer.

const RAPPEL_NOUVEAUTES = 5;          // rappel dès 5 nouveautés non sauvegardées…
const RAPPEL_JOURS = 7;               // …ou dès la 1re nouveauté si la dernière sauvegarde a plus de 7 jours
const CLE_DERNIER_RAPPEL = "rappelSauvegardeLe";

async function protectionAccordee() {
  try {
    if (!navigator.storage?.persisted) return null;   // navigateur trop ancien : on ne sait pas
    return (await navigator.storage.persisted()) || (await db.demanderStockagePersistant());
  } catch {
    return null;
  }
}

function depuisQuand(iso) {
  if (!iso) return t("jamais");
  const jours = Math.floor((Date.now() - new Date(iso)) / 86400000);
  return jours === 0 ? t("aujourd'hui") : jours === 1 ? t("hier") : t`il y a ${jours} jours`;
}

function detailNouveautes(n) {
  const morceaux = [];
  if (n.points) morceaux.push(n.points > 1 ? t`${n.points} points` : t`${n.points} point`);
  if (n.sorties) morceaux.push(n.sorties > 1 ? t`${n.sorties} sorties` : t`${n.sorties} sortie`);
  if (n.releves) morceaux.push(n.releves > 1 ? t`${n.releves} relèves` : t`${n.releves} relève`);
  return morceaux.join(t(", "));
}

/** Onglet Plus : protection + état de la sauvegarde. */
async function dessinerSecurite() {
  const protege = await protectionAccordee();
  $("#info-protection").innerHTML = protege === true
    ? t("✅ <b>Données protégées</b> : le téléphone ne les effacera pas tout seul.")
    : protege === false
      ? t("⚠️ <b>Données NON protégées</b> : si le téléphone manque de place, il peut les effacer. Installe l'app sur l'écran d'accueil (menu ⋮ de Chrome → « Installer l'application » ou « Ajouter à l'écran d'accueil »), puis ouvre-la toujours depuis cette icône.")
      : t("Protection des données : inconnue sur ce téléphone.");
  const n = await etatSauvegarde();
  $("#info-sauvegarde").innerHTML = t`Dernière sauvegarde : <b>${depuisQuand(n.derniere)}</b>`
    + (n.total ? " · " + (n.total > 1 ? t`<b>${n.total}</b> nouveautés non sauvegardées (${detailNouveautes(n)})`
                                      : t`<b>${n.total}</b> nouveauté non sauvegardée (${detailNouveautes(n)})`)
               : " · " + (n.derniere ? t("tout est sauvegardé") : t("rien à sauvegarder pour l'instant")));
}

$("#btn-sauvegarde-haut").addEventListener("click", () => sauvegarder());

/** Au démarrage : rappel (au plus une fois par jour) s'il y a des choses à sauvegarder. */
async function rappelerSauvegarde() {
  if (enregistreur.actif) return;                         // pas pendant une sortie
  const n = await etatSauvegarde();
  if (!n.total) return;
  const vieille = !n.derniere || Date.now() - new Date(n.derniere) > RAPPEL_JOURS * 86400000;
  if (n.total < RAPPEL_NOUVEAUTES && !vieille) return;
  let dernierRappel = null;
  try { dernierRappel = localStorage.getItem(CLE_DERNIER_RAPPEL); } catch { /* rien */ }
  if (dernierRappel && Date.now() - new Date(dernierRappel) < 86400000) return;
  try { localStorage.setItem(CLE_DERNIER_RAPPEL, new Date().toISOString()); } catch { /* rien */ }

  const boite = ouvrirModale(`
    <h2>${t("💾 Pense à sauvegarder")}</h2>
    <p>${n.total > 1 ? t`<b>${detailNouveautes(n)}</b> ne sont pas encore dans une sauvegarde (dernière sauvegarde : ${depuisQuand(n.derniere)}).`
                     : t`<b>${detailNouveautes(n)}</b> n'est pas encore dans une sauvegarde (dernière sauvegarde : ${depuisQuand(n.derniere)}).`}</p>
    <p class="petit">${t("Tes points ne sont que dans ce téléphone. S'il est perdu, cassé ou vidé, seule une sauvegarde permet de les récupérer. Envoie-toi le fichier sur WhatsApp ou Drive.")}</p>
    <div class="actions">
      <button class="btn-gros btn-discret" id="plus-tard">${t("Plus tard")}</button>
      <button class="btn-gros btn-principal" id="sauver">${t("💾 Sauvegarder")}</button>
    </div>`);
  boite.querySelector("#plus-tard").addEventListener("click", fermerModale);
  boite.querySelector("#sauver").addEventListener("click", async () => {
    fermerModale();
    await sauvegarder();
  });
}

// ----------------------------------------------------------
// 8. DÉMARRAGE
// ----------------------------------------------------------

// ----------------------------------------------------------
// MÉTÉO PÊCHE (meteo.js + ecran-meteo.js) : pastille sur la carte + alerte de danger proche
// ----------------------------------------------------------
const positionSimple = () => (etat.position ? { lat: etat.position.lat, lon: etat.position.lon } : null);
const CLE_ALERTE_METEO = "alerteMeteoVue";

/** Pastille en haut à gauche de la carte : couleur de l'avis + vent et vagues de l'heure. */
function majPuceMeteo() {
  const r = resumeMaintenant();
  const puce = $("#puce-meteo");
  puce.classList.toggle("cache", !r);
  if (r) puce.innerHTML = `<span class="point ${r.niveau}"></span>${r.texte}`;
}
$("#puce-meteo").addEventListener("click", () => afficherEcran("ecran-meteo"));

/** Danger (rouge) annoncé dans les 3 h alors que c'est encore maniable : on prévient UNE fois. */
function verifierDangerMeteo() {
  const d = dangerProche();
  if (!d) return;
  let deja = null;
  try { deja = localStorage.getItem(CLE_ALERTE_METEO); } catch { /* rien */ }
  if (deja === d.cle) return;
  try { localStorage.setItem(CLE_ALERTE_METEO, d.cle); } catch { /* rien */ }
  vibrer([300, 150, 300]);
  toast(t`⚠ Météo : ${d.texte}`, 9000);
}

/** Plus → Affichage : Auto / Clair / Sombre. */
function majChoixTheme() {
  const choix = lireChoixTheme();
  document.querySelectorAll("#choix-theme button").forEach((b) => b.classList.toggle("actif", b.dataset.themeChoix === choix));
}
document.querySelectorAll("#choix-theme button").forEach((b) => b.addEventListener("click", () => {
  ecrireChoixTheme(b.dataset.themeChoix);
  appliquerTheme(positionSimple());
  majChoixTheme();
}));

/** Plus → Affichage : Français / العربية. Changer de langue recharge l'app. */
function majChoixLangue() {
  document.querySelectorAll("#choix-langue button").forEach((b) => b.classList.toggle("actif", b.dataset.langue === langue));
}
document.querySelectorAll("#choix-langue button").forEach((b) => b.addEventListener("click", () => {
  if (b.dataset.langue !== langue) changerLangue(b.dataset.langue);
}));

/** Première ouverture (ou première fois après la mise à jour) : on demande la langue, dans les deux langues. */
function demanderLangue() {
  if (langueChoisie()) return;
  const boite = ouvrirModale(`
    <h2 style="text-align:center">Langue · اللغة</h2>
    <div class="actions">
      <button class="btn-gros btn-principal" data-l="fr">Français</button>
      <button class="btn-gros btn-principal" data-l="ar" lang="ar">العربية</button>
    </div>
    <p class="petit" style="text-align:center">Modifiable dans Plus → Affichage<br>
      <span lang="ar" dir="rtl">يمكن تغييرها لاحقًا من «المزيد ← العرض»</span></p>`);
  boite.querySelectorAll("[data-l]").forEach((b) => b.addEventListener("click", () => {
    if (b.dataset.l === "ar") changerLangue("ar");          // recharge l'app en arabe
    else { try { localStorage.setItem("langue", "fr"); } catch { /* rien */ } fermerModale(); verifierLienPartage(); }
  }));
}

async function demarrer() {
  // Le code s'est chargé : on désactive le filet de sécurité de index.html
  window.__appDemarree = true;
  demarrerTheme(positionSimple);
  majChoixTheme();
  majChoixLangue();
  await installerCouches();
  initMeteo({
    position: positionSimple,
    centreCarte: () => { const c = carte.getCenter(); return { lat: c.lat, lon: c.lng }; },
    surMiseAJour: () => { majPuceMeteo(); verifierDangerMeteo(); },
  });
  initCarnet({ position: () => etat.position, rafraichir: rafraichirTout });
  dessinerFiltres();
  // Sortie en cours avant une fermeture de l'app ? On la reprend.
  if (await enregistreur.reprendre()) {
    ligneTrajet.setLatLngs(enregistreur.points.map((p) => [p[0], p[1]]));
    garderEcranAllume(true);
    toast(t("Sortie en cours reprise"));
  }
  majBoutonsSortie();
  await rafraichirTout();
  dessinerInfoCarte();
  dessinerReglageAlerte();
  majBoutonSuivre();
  activerBoussole();
  demarrerGPS();
  await dessinerSecurite();   // demande aussi la protection des données au téléphone
  demanderLangue();
  if (langueChoisie()) verifierLienPartage();   // ouverte par un lien d'endroit partagé ?
  // Rappel de sauvegarde après l'affichage de la carte et la 1re position (pas par-dessus le choix de langue)
  setTimeout(() => { if (langueChoisie()) rappelerSauvegarde(); }, 4000);
  // Météo : pastille tout de suite (prévision gardée), mise à jour si internet,
  // puis contrôle toutes les 10 minutes (heure qui avance, bateau qui bouge)
  majPuceMeteo();
  setTimeout(majMeteoAuto, 3000);
  setInterval(() => { majPuceMeteo(); verifierDangerMeteo(); majMeteoAuto(); }, 10 * 60 * 1000);
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch((e) => console.warn("Service worker :", e));
  }
}

demarrer();
