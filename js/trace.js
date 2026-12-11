// ==========================================================
// trace.js — Enregistrement du trajet pendant une sortie
// ----------------------------------------------------------
// Pourquoi ? À Kerkennah, les fonds sont très bas : le chemin par lequel on
// est passé est un chemin où le bateau PEUT passer. Le garder permet de
// rentrer par le même chemin (bouton « Retour »), même de nuit.
//
// Règles d'enregistrement :
//   - on ignore les positions imprécises (> 50 m) ;
//   - on ajoute un point si on a bougé d'au moins 15 m, ou toutes les 60 s ;
//     → assez fin pour suivre un chenal, sans remplir la mémoire.
//
// Limite des applications web : écran éteint, le GPS s'arrête. Pendant une
// sortie, l'app garde donc l'écran allumé (voir app.js, « wake lock »).
// ==========================================================

import * as db from "./db.js";
import * as geo from "./geo.js";

const PRECISION_MAX_M = 50;
const PAS_MIN_M = 15;
const DELAI_MAX_MS = 60000;
const CLE_EN_COURS = "traceEnCours";   // survit à une fermeture de l'app

export class Enregistreur {
  constructor() {
    this.trace = null;   // { id, debut, fin, points: [[lat, lon, horodatage_ms], …] }
  }

  get actif() { return this.trace !== null; }
  get points() { return this.trace ? this.trace.points : []; }

  /** Après un redémarrage de l'app : reprendre la sortie en cours s'il y en avait une. */
  async reprendre() {
    const id = localStorage.getItem(CLE_EN_COURS);
    if (!id) return false;
    this.trace = (await db.lire("traces", id)) || null;
    if (!this.trace) localStorage.removeItem(CLE_EN_COURS);
    return this.actif;
  }

  async demarrer() {
    this.trace = { id: db.nouvelId(), debut: new Date().toISOString(), fin: null, points: [] };
    localStorage.setItem(CLE_EN_COURS, this.trace.id);
    await db.enregistrer("traces", this.trace);
  }

  /** Ajoute une position si elle est utile. Renvoie true si un point a été ajouté. */
  async ajouter(pos) {
    if (!this.actif || pos.precision > PRECISION_MAX_M) return false;
    const pts = this.trace.points;
    const maintenant = Date.now();
    if (pts.length) {
      const [lat, lon, t] = pts[pts.length - 1];
      const d = geo.distanceMetres(lat, lon, pos.lat, pos.lon);
      if (d < PAS_MIN_M && maintenant - t < DELAI_MAX_MS) return false;
    }
    // 5 décimales ≈ 1 m : précision suffisante et données plus légères
    pts.push([+pos.lat.toFixed(5), +pos.lon.toFixed(5), maintenant]);
    await db.enregistrer("traces", this.trace);
    return true;
  }

  /** Termine la sortie. Renvoie la trace terminée (ou null si elle était vide, alors supprimée). */
  async arreter() {
    const trace = this.trace;
    this.trace = null;
    localStorage.removeItem(CLE_EN_COURS);
    if (!trace) return null;
    if (trace.points.length < 2) {
      await db.supprimer("traces", trace.id);
      return null;
    }
    trace.fin = new Date().toISOString();
    await db.enregistrer("traces", trace);
    return trace;
  }
}
