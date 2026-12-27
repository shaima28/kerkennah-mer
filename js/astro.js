// ==========================================================
// astro.js — Soleil et lune, calculés DANS LE TÉLÉPHONE (aucun internet)
// ----------------------------------------------------------
// Soleil : algorithme simplifié de la NOAA (précision ~1 minute, largement
// suffisante pour savoir quand il fera jour ou nuit en mer).
// Lune : âge de la lune depuis une nouvelle lune connue (6 janvier 2000, 18 h 14 UTC),
// avec la durée moyenne d'une lunaison (29,53 jours). Précision : ± 1 jour sur la phase.
// ==========================================================

import { cle } from "./langue.js";

const RAD = Math.PI / 180;

/**
 * Lever et coucher du soleil (objets Date) pour une date et un lieu.
 * Retourne { lever, coucher } ; null si le soleil ne se lève/couche pas (impossible en Tunisie).
 */
export function soleil(date, lat, lon) {
  // Jour de l'année (1 à 366)
  const debutAnnee = Date.UTC(date.getFullYear(), 0, 0);
  const jour = Math.floor((Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - debutAnnee) / 86400000);
  // Position de la Terre sur son orbite (« année fractionnaire », en radians)
  const g = (2 * Math.PI / 365) * (jour - 1);
  // Équation du temps (minutes) : décalage entre l'heure solaire et l'heure « de montre »
  const eqTemps = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g)
    - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  // Déclinaison du soleil (radians) : sa hauteur au-dessus de l'équateur selon la saison
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g)
    - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g)
    - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  // Angle horaire au lever/coucher (90,833° : réfraction de l'air + rayon du disque solaire)
  const cosH = (Math.cos(90.833 * RAD) / (Math.cos(lat * RAD) * Math.cos(decl))) - Math.tan(lat * RAD) * Math.tan(decl);
  if (cosH > 1 || cosH < -1) return null;
  const H = Math.acos(cosH) / RAD;
  // Minutes après minuit UTC
  const midiUTC = 720 - 4 * lon - eqTemps;
  const minuitUTC = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  return {
    lever: new Date(minuitUTC + (midiUTC - 4 * H) * 60000),
    coucher: new Date(minuitUTC + (midiUTC + 4 * H) * 60000),
  };
}

/** Vrai s'il fait nuit à ce moment et à cet endroit. */
export function estNuit(date, lat, lon) {
  const s = soleil(date, lat, lon);
  return s ? date < s.lever || date > s.coucher : false;
}

const LUNAISON = 29.530588853;                         // jours
const NOUVELLE_LUNE_REF = Date.UTC(2000, 0, 6, 18, 14); // une nouvelle lune connue

const PHASES = [
  // [âge max (jours), nom (en français, traduit à l'affichage), emoji]
  [1.85, cle("Nouvelle lune"), "🌑"], [5.54, cle("Premier croissant"), "🌒"], [9.23, cle("Premier quartier"), "🌓"],
  [12.92, cle("Gibbeuse croissante"), "🌔"], [16.61, cle("Pleine lune"), "🌕"], [20.30, cle("Gibbeuse décroissante"), "🌖"],
  [23.99, cle("Dernier quartier"), "🌗"], [27.68, cle("Dernier croissant"), "🌘"], [LUNAISON, cle("Nouvelle lune"), "🌑"],
];

/**
 * Phase de la lune à une date.
 * Retourne { age (jours), eclairee (0–1), nom, emoji, prochainePleine, prochaineNouvelle }.
 * « Éclairée » = part visible du disque : utile pour la pêche de nuit (nuit noire ou claire).
 */
export function lune(date = new Date()) {
  const jours = (date.getTime() - NOUVELLE_LUNE_REF) / 86400000;
  const age = ((jours % LUNAISON) + LUNAISON) % LUNAISON;
  const eclairee = (1 - Math.cos(2 * Math.PI * age / LUNAISON)) / 2;
  const [, nom, emoji] = PHASES.find(([max]) => age < max);
  const dans = (ageCible) => new Date(date.getTime() + (((ageCible - age) + LUNAISON) % LUNAISON) * 86400000);
  return { age, eclairee, nom, emoji, prochainePleine: dans(LUNAISON / 2), prochaineNouvelle: dans(0) };
}
