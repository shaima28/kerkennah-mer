// ==========================================================
// langue.js — Langue de l'application : français ou arabe
// ----------------------------------------------------------
// Principe : le texte français EST la clé. Dans le code, on écrit
//     t("Mes points")                     → « Mes points » ou « نقاطي »
//     t`Alerte à ${x} m`                  → clé « Alerte à {0} m » ; en arabe « تنبيه عند {0} م »
// et le dictionnaire arabe (langue-ar.js) associe chaque phrase française à sa traduction.
// Une phrase absente du dictionnaire reste en français (jamais de texte vide).
//
// Le HTML fixe (index.html) est traduit au démarrage par traduirePage().
// Changer de langue recharge l'app (le plus simple et le plus sûr : tout est redessiné).
// L'arabe s'écrit de droite à gauche : <html dir="rtl">, la carte reste orientée normalement.
// ==========================================================

import { AR } from "./langue-ar.js";

const CLE = "langue";   // "fr" | "ar" ; absent = jamais choisie (on demandera au démarrage)

/** Langue choisie, ou null si le pêcheur n'a encore jamais choisi. */
export function langueChoisie() {
  try { const l = localStorage.getItem(CLE); return l === "ar" || l === "fr" ? l : null; } catch { return null; }
}

export const langue = langueChoisie() || "fr";
export const enArabe = langue === "ar";

/** Change la langue et recharge l'app. */
export function changerLangue(l) {
  try { localStorage.setItem(CLE, l); } catch { /* sans gravité */ }
  location.reload();
}

// Phrases sans traduction rencontrées (pour les tests : window.__manquants)
const manquants = new Set();
window.__manquants = manquants;

/**
 * Traduit une phrase. Deux façons de l'appeler :
 *   t("texte")                 → phrase fixe
 *   t`texte ${valeur} texte`   → phrase avec valeurs ; en arabe, l'ordre des valeurs peut changer ({0}, {1}…)
 */
export function t(texte, ...valeurs) {
  let cle = texte;
  if (Array.isArray(texte) && texte.raw) {
    cle = texte.reduce((acc, morceau, i) => acc + (i ? `{${i - 1}}` : "") + morceau, "");
  }
  let resultat = cle;
  if (enArabe) {
    if (cle in AR) resultat = AR[cle];
    else if (cle && /[A-Za-zÀ-ÿ]{2}/.test(cle)) manquants.add(cle);
  }
  return valeurs.length ? resultat.replace(/\{(\d+)\}/g, (_, i) => valeurs[i] ?? "") : resultat;
}

/** Marque une phrase « à traduire » dans une liste de données, sans la traduire tout de suite. */
export const cle = (texte) => texte;

// Noms de lieux sans version arabe dans OpenStreetMap : on traduit au moins le mot générique
// (« Port de Pêche Sidi Mansour » → « ميناء الصيد Sidi Mansour »), le nom propre reste en lettres latines.
const NOMS_GENERIQUES = { "Port": "ميناء", "Phare": "منارة", "Feu": "ضوء", "Balise": "علامة", "Marque": "علامة",
  "Phare Blanc": "المنارة البيضاء", "Phare Vert": "المنارة الخضراء", "Phare Rouge": "المنارة الحمراء",
  "shipwreck": "حطام سفينة", "Île de Gharbi": "جزيرة غربي" };
const PREFIXES_LIEUX = [
  [/^Presqu'île de\s+/i, "شبه جزيرة "], [/^(Île|Ile|Îlot|Ilot)( de| d')?\s+/i, "جزيرة "],
  [/^Port de Pêche( de| d')?\s+/i, "ميناء الصيد "], [/^Port( de| d')?\s+/i, "ميناء "],
  [/^(Marsa|Marina)\s+/i, "مرسى "], [/^Phare( de| du| d')?\s+/i, "منارة "],
];

/** Nom d'un lieu dans la langue choisie : le nom arabe d'OpenStreetMap s'il existe. */
export function nomLieu(lieu) {
  const nom = lieu?.nom ?? "";
  if (!enArabe) return nom;
  if (lieu?.nom_ar) return lieu.nom_ar;
  if (NOMS_GENERIQUES[nom]) return NOMS_GENERIQUES[nom];
  for (const [motif, arabe] of PREFIXES_LIEUX) if (motif.test(nom)) return arabe + nom.replace(motif, "");
  return nom;
}

/**
 * Garde un morceau de texte de gauche à droite à l'intérieur d'une phrase arabe
 * (coordonnées « 34°44,1' N », « 18 °C ») : sinon l'ordre des signes est inversé à l'écran.
 */
export const gaucheADroite = (texte) => (enArabe ? `\u2066${texte}\u2069` : texte);

// ---------------- Unités et dates ----------------

/** Unités courtes : « m », « km », « nd »… → « م », « كم », « عقدة »… */
export const u = (unite) => t(`unité:${unite}`).replace(/^unité:/, "");

const JOURS = { fr: ["Dim.", "Lun.", "Mar.", "Mer.", "Jeu.", "Ven.", "Sam."],
  ar: ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"] };
// Noms des mois utilisés en Tunisie
const MOIS = { fr: ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."],
  ar: ["جانفي", "فيفري", "مارس", "أفريل", "ماي", "جوان", "جويلية", "أوت", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"] };

export const nomJour = (d) => JOURS[langue][d.getDay()];
export const nomMois = (d) => MOIS[langue][d.getMonth()];

/** Heure ronde : « 14 h » en français, « 14:00 » en arabe. */
export const texteHeure = (d) => (enArabe ? `${d.getHours()}:00` : `${d.getHours()} h`);
/** Heure et minutes : « 7 h 05 » / « 7:05 ». */
export const texteHeureMinute = (d) =>
  enArabe ? `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}` : `${d.getHours()} h ${String(d.getMinutes()).padStart(2, "0")}`;

// ---------------- Page HTML fixe ----------------

/**
 * Traduit les textes écrits directement dans index.html (titres, boutons, explications)
 * et les attributs title / placeholder. Les espaces autour du texte sont gardés.
 */
export function traduirePage(racine = document.body) {
  document.documentElement.lang = langue;
  document.documentElement.dir = enArabe ? "rtl" : "ltr";
  if (!enArabe) return;
  const parcours = document.createTreeWalker(racine, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement.closest("script, style, svg, #carte") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const noeuds = [];
  while (parcours.nextNode()) noeuds.push(parcours.currentNode);
  for (const n of noeuds) {
    const propre = n.nodeValue.replace(/\s+/g, " ").trim();
    if (!propre) continue;
    const traduit = t(propre);
    if (traduit !== propre) n.nodeValue = n.nodeValue.match(/^\s*/)[0] + traduit + n.nodeValue.match(/\s*$/)[0];
  }
  racine.querySelectorAll("[title], [placeholder]").forEach((el) => {
    for (const attr of ["title", "placeholder"]) {
      if (el.hasAttribute(attr)) el.setAttribute(attr, t(el.getAttribute(attr)));
    }
  });
}
