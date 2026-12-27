// ==========================================================
// meteo.js — Météo PÊCHE : téléchargement, stockage hors ligne, avis « sortir ou pas »
// ----------------------------------------------------------
// Source : Open-Meteo (gratuit pour un usage non commercial, sans clé, licence CC-BY 4.0).
//   - api.open-meteo.com/v1/forecast        : vent, rafales, orage, pluie, visibilité, pression
//   - marine-api.open-meteo.com/v1/marine   : vagues, houle, température de l'eau, marée
// HORS LIGNE : la prévision est téléchargée avec internet (au port, à la maison) pour
// 7 jours et plusieurs points autour de Kerkennah, puis gardée dans le téléphone :
// en mer, sans réseau, on lit la prévision du point le plus proche du bateau.
// ==========================================================

import { t, cle, enArabe } from "./langue.js";

const CLE_DONNEES = "meteoPeche";
const CLE_SEUILS = "seuilsMeteo";

/**
 * Points de prévision. Choisis pour couvrir les zones de pêche autour de l'archipel
 * (les modèles météo travaillent sur des mailles de plusieurs km : plus de points
 * n'apporterait rien). La position du bateau est ajoutée au téléchargement si on la connaît.
 */
export const POINTS_METEO = [
  // Les noms restent en français dans les données gardées ; ils sont traduits à l'affichage
  { nom: cle("Kerkennah nord-est (bancs)"), lat: 34.85, lon: 11.40 },
  { nom: cle("Kerkennah sud-est"), lat: 34.55, lon: 11.45 },
  { nom: cle("Chenal Sfax – Kerkennah"), lat: 34.68, lon: 10.95 },
  { nom: cle("Large est (~50 km)"), lat: 34.75, lon: 11.90 },
  { nom: cle("Golfe de Gabès"), lat: 34.30, lon: 11.10 },
];

/**
 * Seuils par défaut pour un bateau MOYEN (7 à 12 m), choisis prudents.
 * Le pêcheur peut les changer dans l'onglet Météo : c'est lui qui connaît son bateau.
 * Seul le seuil « rouge » est réglable ; l'orange en découle (5 nœuds / 0,5 m plus bas).
 */
export const SEUILS_DEFAUT = { ventRouge: 20, vaguesRouge: 1.5 };

// Variables demandées (noms exacts de l'API Open-Meteo)
const VARIABLES_METEO = ["wind_speed_10m", "wind_direction_10m", "wind_gusts_10m", "weather_code",
  "precipitation", "precipitation_probability", "visibility", "pressure_msl", "temperature_2m", "cape"];
const VARIABLES_MER = ["wave_height", "wave_direction", "wave_period", "wind_wave_height",
  "swell_wave_height", "swell_wave_direction", "swell_wave_period", "sea_surface_temperature", "sea_level_height_msl"];

// ---------------- Réglages ----------------

export function lireSeuils() {
  try { return { ...SEUILS_DEFAUT, ...(JSON.parse(localStorage.getItem(CLE_SEUILS)) || {}) }; }
  catch { return { ...SEUILS_DEFAUT }; }
}
export function ecrireSeuils(s) {
  try { localStorage.setItem(CLE_SEUILS, JSON.stringify(s)); } catch { /* sans gravité */ }
}

// ---------------- Téléchargement et stockage ----------------

export function lireMeteo() {
  try { return JSON.parse(localStorage.getItem(CLE_DONNEES)); } catch { return null; }
}

/** Âge de la prévision en heures (Infinity si aucune). */
export function ageHeures(donnees = lireMeteo()) {
  return donnees ? (Date.now() - new Date(donnees.telechargeLe)) / 3600000 : Infinity;
}

function construireURL(base, points, variables, extra = "") {
  const lat = points.map((p) => p.lat.toFixed(3)).join(",");
  const lon = points.map((p) => p.lon.toFixed(3)).join(",");
  // timeformat=unixtime + timezone=GMT : heures sans ambiguïté, converties ensuite
  // dans l'heure du téléphone. past_days=1 : les heures passées servent à la tendance
  // de la pression et à la courbe de marée.
  return `${base}?latitude=${lat}&longitude=${lon}&hourly=${variables.join(",")}`
    + `&timeformat=unixtime&timezone=GMT&past_days=1&forecast_days=7${extra}`;
}

async function lireJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json();
  return Array.isArray(j) ? j : [j];   // plusieurs points → liste ; un seul → objet
}

/**
 * Télécharge la prévision (vent + mer) pour les points fixes et, si on la connaît,
 * la position du bateau. Remplace la prévision gardée seulement si tout s'est bien passé
 * pour la partie « vent » (la plus importante) ; la partie « mer » peut manquer.
 */
export async function telechargerMeteo(position = null) {
  const points = [...POINTS_METEO];
  // Bateau loin de tous les points fixes (> 15 km) → on ajoute sa position
  if (position && points.every((p) => distanceKm(p, position) > 15)) {
    points.push({ nom: cle("Position du bateau"), lat: position.lat, lon: position.lon });
  }
  const [vent, mer] = await Promise.all([
    lireJSON(construireURL("https://api.open-meteo.com/v1/forecast", points, VARIABLES_METEO, "&wind_speed_unit=kn")),
    // cell_selection=sea : prendre la maille de MER la plus proche (sinon, près des îles,
    // le modèle peut choisir une maille de terre et ne rien donner)
    lireJSON(construireURL("https://marine-api.open-meteo.com/v1/marine", points, VARIABLES_MER, "&cell_selection=sea"))
      .catch(() => null),
  ]);
  const donnees = {
    telechargeLe: new Date().toISOString(),
    points: points.map((p, i) => {
      const h = vent[i].hourly;
      const m = mer?.[i]?.hourly || {};
      return {
        ...p,
        heures: h.time.map((t) => t * 1000),
        vent: h.wind_speed_10m, dirVent: h.wind_direction_10m, rafales: h.wind_gusts_10m,
        code: h.weather_code, pluie: h.precipitation, probaPluie: h.precipitation_probability,
        visibilite: h.visibility, pression: h.pressure_msl, temperature: h.temperature_2m, cape: h.cape,
        // La partie « mer » a ses propres heures : on les aligne sur celles du vent
        ...alignerMer(h.time, m),
      };
    }),
  };
  try {
    localStorage.setItem(CLE_DONNEES, JSON.stringify(donnees));
  } catch {
    throw new Error(t("mémoire du téléphone pleine"));
  }
  return donnees;
}

function alignerMer(heuresVent, m) {
  const index = new Map((m.time || []).map((t, i) => [t, i]));
  const prendre = (cle) => heuresVent.map((t) => (index.has(t) && m[cle] ? m[cle][index.get(t)] : null));
  return {
    vagues: prendre("wave_height"), dirVagues: prendre("wave_direction"), periode: prendre("wave_period"),
    vaguesVent: prendre("wind_wave_height"), houle: prendre("swell_wave_height"),
    dirHoule: prendre("swell_wave_direction"), periodeHoule: prendre("swell_wave_period"),
    eau: prendre("sea_surface_temperature"), maree: prendre("sea_level_height_msl"),
  };
}

// ---------------- Choix du point ----------------

export function distanceKm(a, b) {
  const R = 6371, dLat = (b.lat - a.lat) * Math.PI / 180, dLon = (b.lon - a.lon) * Math.PI / 180;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

/** Point de prévision le plus proche (du bateau, ou du centre de la carte). */
export function pointLePlusProche(donnees, position) {
  if (!donnees?.points?.length) return null;
  if (!position) return donnees.points[0];
  return donnees.points.reduce((best, p) => (distanceKm(p, position) < distanceKm(best, position) ? p : best));
}

/** Indice de l'heure en cours (ou de la plus proche) dans une prévision. */
export function indiceMaintenant(point, maintenant = Date.now()) {
  let meilleur = 0;
  point.heures.forEach((t, i) => { if (Math.abs(t - maintenant) < Math.abs(point.heures[meilleur] - maintenant)) meilleur = i; });
  return meilleur;
}

// ---------------- Avis « sortir ou pas » ----------------

export const NIVEAUX = {
  // texte en français : traduit à l'affichage avec t()
  vert:   { rang: 0, texte: cle("Mer maniable"), emoji: "🟢" },
  orange: { rang: 1, texte: cle("Prudence"), emoji: "🟠" },
  rouge:  { rang: 2, texte: cle("Ne pas sortir"), emoji: "🔴" },
};

/**
 * Avis pour UNE heure : niveau + raisons en mots simples.
 * Règles (bateau moyen par défaut, seuils réglables) :
 *   ROUGE  : vent ≥ seuil, rafales ≥ seuil + 8 nd, vagues ≥ seuil, orage annoncé
 *   ORANGE : vent ≥ seuil − 5 nd, rafales ≥ seuil + 2 nd, vagues ≥ seuil − 0,5 m,
 *            risque d'orage (air instable + pluie probable), brouillard (< 1 km), forte pluie
 */
export function avisHeure(p, i, seuils = lireSeuils()) {
  const raisons = [];
  let niveau = "vert";
  const monter = (n, raison) => {
    if (NIVEAUX[n].rang > NIVEAUX[niveau].rang) niveau = n;
    raisons.push({ niveau: n, texte: raison });
  };
  const vent = p.vent[i], rafales = p.rafales[i], vagues = p.vagues?.[i], code = p.code[i];
  if (vent != null) {
    if (vent >= seuils.ventRouge) monter("rouge", t`vent fort ${Math.round(vent)} nd`);
    else if (vent >= seuils.ventRouge - 5) monter("orange", t`vent soutenu ${Math.round(vent)} nd`);
  }
  if (rafales != null) {
    if (rafales >= seuils.ventRouge + 8) monter("rouge", t`rafales ${Math.round(rafales)} nd`);
    else if (rafales >= seuils.ventRouge + 2) monter("orange", t`rafales ${Math.round(rafales)} nd`);
  }
  if (vagues != null) {
    const v = String(vagues.toFixed(1)).replace(".", ",");
    if (vagues >= seuils.vaguesRouge) monter("rouge", t`vagues ${v} m`);
    else if (vagues >= seuils.vaguesRouge - 0.5) monter("orange", t`vagues ${v} m`);
  }
  if (code >= 95) monter("rouge", t("orage"));
  else if ((p.cape?.[i] ?? 0) >= 1000 && (p.probaPluie?.[i] ?? 0) >= 40) monter("orange", t("risque d'orage"));
  if (code === 45 || code === 48 || (p.visibilite?.[i] != null && p.visibilite[i] < 1000)) monter("orange", t("brouillard"));
  if ((p.pluie?.[i] ?? 0) >= 4) monter("orange", t("forte pluie"));
  return { niveau, raisons };
}

/**
 * Avis pour une PÉRIODE (journée, matinée…) : le PIRE moment de la période compte.
 * Les raisons sont celles du niveau retenu, sans doublons : pour « vent fort 21 nd »
 * puis « vent fort 24 nd », on ne garde que la valeur la plus forte.
 */
export function avisPeriode(p, indices, seuils = lireSeuils()) {
  const avis = indices.map((i) => avisHeure(p, i, seuils));
  const niveau = avis.reduce((pire, a) => (NIVEAUX[a.niveau].rang > NIVEAUX[pire].rang ? a.niveau : pire), "vert");
  const parGenre = new Map();   // « vent fort » → { texte, valeur }
  for (const a of avis) {
    for (const r of a.raisons) {
      if (r.niveau !== niveau) continue;
      const genre = r.texte.replace(/[\d,]+/g, "").trim();
      const valeur = parseFloat((r.texte.match(/[\d,]+/)?.[0] || "0").replace(",", "."));
      if (!parGenre.has(genre) || valeur > parGenre.get(genre).valeur) parGenre.set(genre, { texte: r.texte, valeur });
    }
  }
  return { niveau, raisons: [...parGenre.values()].map((r) => r.texte) };
}

// ---------------- Petits outils de description ----------------

/** Force du vent sur l'échelle de Beaufort (nœuds → 0 à 12). */
export function beaufort(noeuds) {
  const limites = [1, 4, 7, 11, 17, 22, 28, 34, 41, 48, 56, 64];
  const f = limites.findIndex((l) => noeuds < l);
  return f === -1 ? 12 : f;
}

const DIRECTIONS = ["Nord", "Nord-Est", "Est", "Sud-Est", "Sud", "Sud-Ouest", "Ouest", "Nord-Ouest"];
const DIRECTIONS_AR = ["من الشمال", "من الشمال الشرقي", "من الشرق", "من الجنوب الشرقي", "من الجنوب",
  "من الجنوب الغربي", "من الغرب", "من الشمال الغربي"];
/** « du Nord-Est » : d'où vient le vent (ou la houle). */
export function directionDe(deg) {
  if (deg == null) return "";
  const k = Math.round(deg / 45) % 8;
  if (enArabe) return DIRECTIONS_AR[k];
  return `du ${DIRECTIONS[k]}`.replace("du Est", "d'Est").replace("du Ouest", "d'Ouest");
}

/** État de la mer (échelle de Douglas) d'après la hauteur des vagues. */
export function etatMer(m) {
  if (m == null) return "";
  if (m < 0.1) return t("mer calme");
  if (m < 0.5) return t("mer belle");
  if (m < 1.25) return t("mer peu agitée");
  if (m < 2.5) return t("mer agitée");
  if (m < 4) return t("mer forte");
  return t("mer très forte");
}

/** Mots simples pour le temps (codes météo internationaux WMO). */
export function texteTemps(code) {
  if (code == null) return "";
  if (code >= 95) return t("Orage");
  if (code >= 80) return t("Averses");
  if (code >= 71) return t("Neige");
  if (code >= 61) return t("Pluie");
  if (code >= 51) return t("Bruine");
  if (code === 45 || code === 48) return t("Brouillard");
  if (code === 3) return t("Couvert");
  if (code === 2) return t("Nuageux");
  if (code === 1) return t("Peu nuageux");
  return t("Ciel clair");
}
export function emojiTemps(code, nuit = false) {
  if (code == null) return "·";
  if (code >= 95) return "⛈️";
  if (code >= 80) return "🌦️";
  if (code >= 61) return "🌧️";
  if (code >= 51) return "🌦️";
  if (code === 45 || code === 48) return "🌫️";
  if (code === 3) return "☁️";
  if (code === 2) return nuit ? "☁️" : "⛅";
  if (code === 1) return nuit ? "🌙" : "🌤️";
  return nuit ? "🌙" : "☀️";
}

/**
 * Tendance de la pression : écart sur les 3 dernières heures.
 * Une baisse rapide (≥ 3 hPa en 3 h) annonce souvent du vent et du mauvais temps.
 */
export function tendancePression(p, i) {
  const maintenant = p.pression[i], avant = p.pression[i - 3];
  if (maintenant == null || avant == null) return { ecart: null, texte: "" };
  const e = maintenant - avant;
  if (e <= -3) return { ecart: e, texte: t("baisse RAPIDE : mauvais temps probable"), alerte: true };
  if (e <= -1) return { ecart: e, texte: t("en baisse") };
  if (e >= 1) return { ecart: e, texte: t("en hausse") };
  return { ecart: e, texte: t("stable") };
}

/** Pleines et basses mers (estimées) entre deux instants, d'après la courbe de niveau de la mer. */
export function extremesMaree(p, debut, fin) {
  const res = [];
  for (let i = 1; i < p.heures.length - 1; i++) {
    const [a, b, c] = [p.maree[i - 1], p.maree[i], p.maree[i + 1]];
    if (a == null || b == null || c == null || p.heures[i] < debut || p.heures[i] > fin) continue;
    if (b > a && b >= c) res.push({ type: "haute", t: p.heures[i], h: b });
    if (b < a && b <= c) res.push({ type: "basse", t: p.heures[i], h: b });
  }
  return res;
}
