// ==========================================================
// theme.js — Thème CLAIR le jour, SOMBRE la nuit (ou choix fixe)
// ----------------------------------------------------------
// Le jour : thème clair très contrasté, le plus lisible en plein soleil.
// La nuit : thème sombre, qui n'éblouit pas (et garde la vision de nuit du pêcheur).
// « Automatique » se base sur le VRAI lever/coucher du soleil à la position du bateau,
// calculé dans le téléphone (astro.js) : ça marche sans internet.
// Le choix se fait dans Plus → Affichage et reste gardé dans le téléphone.
// ==========================================================

import { estNuit } from "./astro.js";

const CLE = "theme";                        // "auto" | "clair" | "sombre"
const CENTRE_KERKENNAH = { lat: 34.72, lon: 11.2 };
const COULEUR_BARRE = { clair: "#0a4f7a", sombre: "#0b1520" };   // barre d'état d'Android

export function lireChoixTheme() {
  try { return localStorage.getItem(CLE) || "auto"; } catch { return "auto"; }
}

export function ecrireChoixTheme(choix) {
  try { localStorage.setItem(CLE, choix); } catch { /* sans gravité */ }
}

/** Applique le thème maintenant. Retourne "clair" ou "sombre". */
export function appliquerTheme(position = null) {
  const choix = lireChoixTheme();
  const lieu = position || CENTRE_KERKENNAH;
  const theme = choix === "auto" ? (estNuit(new Date(), lieu.lat, lieu.lon) ? "sombre" : "clair") : choix;
  if (document.documentElement.dataset.theme !== theme) {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", COULEUR_BARRE[theme]);
  }
  return theme;
}

/** Applique le thème et le revérifie toutes les 5 minutes (passage jour ↔ nuit). */
export function demarrerTheme(positionActuelle) {
  appliquerTheme(positionActuelle());
  setInterval(() => appliquerTheme(positionActuelle()), 5 * 60 * 1000);
}
