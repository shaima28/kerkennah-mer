// ==========================================================
// alerte.js — Alerte HAUT-FOND : le téléphone sonne et vibre quand le bateau
// entre dans une zone où le fond est ≤ au seuil (1,5 m par défaut).
// ----------------------------------------------------------
// Fonctionne SANS INTERNET : la profondeur vient de la grille déjà stockée dans
// le téléphone (profondeur.js), le son est fabriqué par le téléphone lui-même
// (Web Audio : pas de fichier son à télécharger).
//
// Fonctionnement (une petite « machine à états ») :
//   normal ──(2 positions de suite en zone peu profonde)──▶ ALERTE : bips + vibrations
//                                                           toutes les 6 s, bandeau rouge
//   ALERTE ──(bouton « OK, compris »)──▶ acquittée : silence (ex. travail sur une charfia)
//   ALERTE ou acquittée ──(fond > seuil + 0,3 m)──▶ normal : l'alerte est « réarmée »
// La marge de 0,3 m évite que l'alarme se déclenche/s'arrête sans cesse quand le bateau
// longe exactement la limite.
// ==========================================================

import { t } from "./langue.js";

const CLE_REGLAGE = "alerteHautFond";
const REGLAGE_DEFAUT = { active: true, seuil: 1.5 };
const MARGE_REARMEMENT_M = 0.3;    // il faut repasser au-dessus de seuil + 0,3 m
const POSITIONS_CONFIRMATION = 2;  // 2 positions de suite : évite l'alarme sur un « saut » GPS
const PRECISION_MAX_M = 50;        // GPS trop imprécis → on ne décide rien
const INTERVALLE_BIPS_MS = 6000;

// ---------------- Réglages (gardés dans le téléphone) ----------------

export function lireReglage() {
  try {
    return { ...REGLAGE_DEFAUT, ...(JSON.parse(localStorage.getItem(CLE_REGLAGE)) || {}) };
  } catch {
    return { ...REGLAGE_DEFAUT };
  }
}

export function ecrireReglage(reglage) {
  try { localStorage.setItem(CLE_REGLAGE, JSON.stringify(reglage)); } catch { /* sans gravité */ }
}

// ---------------- Son ----------------
// Les navigateurs n'autorisent le son qu'après un premier toucher de l'utilisateur :
// app.js appelle preparerSon() à chaque toucher, ce qui « déverrouille » le son pour la suite.

let contexteAudio = null;

export function preparerSon() {
  try {
    contexteAudio = contexteAudio || new (window.AudioContext || window.webkitAudioContext)();
    if (contexteAudio.state === "suspended") contexteAudio.resume();
  } catch { /* pas de son possible : il restera la vibration et le bandeau */ }
}

/** 3 bips aigus alternés (son « carré », qui porte bien même avec le bruit du moteur) + vibrations. */
export function sonner() {
  preparerSon();
  if (contexteAudio) {
    const t0 = contexteAudio.currentTime + 0.05;
    for (let i = 0; i < 3; i++) {
      const debut = t0 + i * 0.35;
      const osc = contexteAudio.createOscillator();
      const volume = contexteAudio.createGain();
      osc.type = "square";
      osc.frequency.value = i % 2 ? 1320 : 880;
      // Montée et descente rapides : pas de « clic » désagréable
      volume.gain.setValueAtTime(0.0001, debut);
      volume.gain.exponentialRampToValueAtTime(0.7, debut + 0.02);
      volume.gain.setValueAtTime(0.7, debut + 0.22);
      volume.gain.exponentialRampToValueAtTime(0.0001, debut + 0.25);
      osc.connect(volume).connect(contexteAudio.destination);
      osc.start(debut);
      osc.stop(debut + 0.27);
    }
  }
  if (navigator.vibrate) navigator.vibrate([400, 150, 400, 150, 400]);
}

// ---------------- Logique de l'alerte ----------------

/**
 * @param profondeurA    (lat, lon) → profondeur en m, ou null si pas de chiffre
 * @param auBordDeLEau   (lat, lon) → vrai si on est au bord de l'eau (pas de chiffre mais très peu d'eau)
 * @param afficher       (texte | null) → montre / cache le bandeau rouge
 */
export function creerAlerteHautFond({ profondeurA, auBordDeLEau, afficher }) {
  let etat = "normal";          // "normal" | "alerte" | "acquittee"
  let suiteDanger = 0;          // nombre de positions de suite en zone peu profonde
  let minuterie = null;
  let dernierTexte = "";

  function demarrerBips() {
    sonner();
    clearInterval(minuterie);
    minuterie = setInterval(sonner, INTERVALLE_BIPS_MS);
  }

  function arreterBips() {
    clearInterval(minuterie);
    minuterie = null;
    if (navigator.vibrate) navigator.vibrate(0);
  }

  function retourNormal() {
    etat = "normal";
    suiteDanger = 0;
    arreterBips();
    afficher(null);
  }

  /** À appeler à chaque nouvelle position GPS. */
  function verifier(lat, lon, precision) {
    const reglage = lireReglage();
    if (!reglage.active) { if (etat !== "normal") retourNormal(); return; }
    if (precision != null && precision > PRECISION_MAX_M) return;   // on attend un meilleur GPS

    const p = profondeurA(lat, lon);
    const bord = p == null && auBordDeLEau(lat, lon);
    const danger = p != null ? p <= reglage.seuil : bord;
    const horsDanger = p != null ? p > reglage.seuil + MARGE_REARMEMENT_M : !bord;

    if (danger) {
      suiteDanger++;
      dernierTexte = p != null
        ? t`⚠ HAUT-FOND : fond ≈ ${String(p.toFixed(1)).replace(".", ",")} m`
        : t("⚠ HAUT-FOND : très peu d'eau (bord de côte)");
      if (etat === "normal" && suiteDanger >= POSITIONS_CONFIRMATION) {
        etat = "alerte";
        demarrerBips();
      }
      if (etat === "alerte") afficher(dernierTexte);
    } else {
      suiteDanger = 0;
      if (horsDanger && etat !== "normal") retourNormal();
    }
  }

  /** Bouton « OK, compris » : silence jusqu'à ce que le bateau ressorte de la zone. */
  function acquitter() {
    if (etat !== "alerte") return;
    etat = "acquittee";
    arreterBips();
    afficher(null);
  }

  return { verifier, acquitter, etat: () => etat };
}
