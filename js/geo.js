// ==========================================================
// geo.js — Calculs géographiques (distance, cap, formats)
// ----------------------------------------------------------
// Tout est calculé sur le téléphone : ça marche hors ligne.
// ==========================================================

import { u, enArabe, gaucheADroite } from "./langue.js";

const RAYON_TERRE_M = 6371000;
const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;

/**
 * Distance entre deux points GPS (formule de haversine).
 * La Terre est une sphère : on ne peut pas faire Pythagore sur des degrés.
 */
export function distanceMetres(lat1, lon1, lat2, lon2) {
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * RAYON_TERRE_M * Math.asin(Math.sqrt(a));
}

/** Cap pour aller du point 1 au point 2, en degrés (0 = nord, 90 = est…). */
export function capDegres(lat1, lon1, lat2, lon2) {
  const y = Math.sin(rad(lon2 - lon1)) * Math.cos(rad(lat2));
  const x = Math.cos(rad(lat1)) * Math.sin(rad(lat2)) -
    Math.sin(rad(lat1)) * Math.cos(rad(lat2)) * Math.cos(rad(lon2 - lon1));
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

/** Point cardinal court : N, NE, E… */
export function pointCardinal(cap) {
  const fr = ["N", "NE", "E", "SE", "S", "SO", "O", "NO"];
  const ar = ["شمال", "شمال شرق", "شرق", "جنوب شرق", "جنوب", "جنوب غرب", "غرب", "شمال غرب"];
  return (enArabe ? ar : fr)[Math.round(cap / 45) % 8];
}

/** Direction en toutes lettres, pour les phrases : « au nord-est ». */
export function directionEnMots(cap) {
  // En arabe : « 1,2 كم شمال شرق X » (= au nord-est de X)
  if (enArabe) return pointCardinal(cap);
  return ["au nord", "au nord-est", "à l'est", "au sud-est", "au sud", "au sud-ouest",
    "à l'ouest", "au nord-ouest"][Math.round(cap / 45) % 8];
}

/** « 350 m » ou « 2,4 km ». */
export function formaterDistance(metres) {
  if (metres < 1000) return Math.round(metres) + " " + u("m");
  return (metres / 1000).toFixed(1).replace(".", ",") + " " + u("km");
}

/** Coordonnées décimales : « 34.71234, 11.18765 » (5 décimales ≈ 1 m). */
export function formaterCoord(lat, lon) {
  return lat.toFixed(5) + ", " + lon.toFixed(5);
}

/**
 * Coordonnées en degrés et minutes, le format des marins :
 * 34°44,123' N  11°12,456' E
 */
export function formaterDM(lat, lon) {
  const dm = (v, pos, neg) => {
    const a = Math.abs(v);
    const d = Math.floor(a);
    const m = ((a - d) * 60).toFixed(3).replace(".", ",");
    return `${d}°${m.padStart(6, "0")}' ${v >= 0 ? pos : neg}`;
  };
  return gaucheADroite(`${dm(lat, "N", "S")}  ${dm(lon, "E", "O")}`);
}

/** « 11/12 17:05 » */
export function formaterDate(iso) {
  const d = new Date(iso);
  return d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" }) + " " +
    d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
}

/** « 5 h 20 » */
export function formaterDuree(isoDebut, isoFin) {
  const minutes = Math.round((new Date(isoFin) - new Date(isoDebut)) / 60000);
  if (minutes < 60) return minutes + " " + u("min");
  return Math.floor(minutes / 60) + " " + u("h") + " " + String(minutes % 60).padStart(2, "0");
}

// ----------------------------------------------------------
// Distance à une CÔTE (ligne brisée)
// ----------------------------------------------------------
// Pour dire « 1,2 km au nord de Chergui », il faut la distance à la CÔTE la plus
// proche, pas au centre de l'île (Chergui fait ~20 km de long !).
// Sur quelques dizaines de km, on peut « aplatir » la Terre autour de sa position
// (projection équirectangulaire locale) et faire de la géométrie plane simple.
// Erreur négligeable à cette échelle.

/** Convertit (lat, lon) en mètres (x vers l'est, y vers le nord) autour d'une origine. */
function versMetres(lat, lon, lat0, lon0) {
  return {
    x: rad(lon - lon0) * RAYON_TERRE_M * Math.cos(rad(lat0)),
    y: rad(lat - lat0) * RAYON_TERRE_M,
  };
}

/**
 * Point le plus proche de `pos` sur une ligne brisée [[lon, lat], …].
 * Retourne { distance, lat, lon } du point le plus proche sur la côte.
 */
export function plusProcheSurLigne(pos, coords) {
  let meilleur = { distance: Infinity, lat: null, lon: null };
  for (let i = 0; i < coords.length - 1; i++) {
    const a = versMetres(coords[i][1], coords[i][0], pos.lat, pos.lon);
    const b = versMetres(coords[i + 1][1], coords[i + 1][0], pos.lat, pos.lon);
    // Projection du point (0, 0) — notre position — sur le segment [a, b]
    const dx = b.x - a.x, dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    let t = l2 > 0 ? -(a.x * dx + a.y * dy) / l2 : 0;
    t = Math.max(0, Math.min(1, t));   // rester sur le segment
    const px = a.x + t * dx, py = a.y + t * dy;
    const d = Math.hypot(px, py);
    if (d < meilleur.distance) {
      meilleur = {
        distance: d,
        lat: coords[i][1] + t * (coords[i + 1][1] - coords[i][1]),
        lon: coords[i][0] + t * (coords[i + 1][0] - coords[i][0]),
      };
    }
  }
  return meilleur;
}

/** Longueur totale d'une trace [[lat, lon, …], …] en mètres. */
export function longueurTrace(points) {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += distanceMetres(points[i - 1][0], points[i - 1][1], points[i][0], points[i][1]);
  }
  return total;
}

/**
 * Réduit une trace à des « points de passage » espacés d'au moins `pas` mètres.
 * Pour le retour, inutile de viser chaque point GPS enregistré (bruit) :
 * un point tous les ~80 m suffit pour suivre le même chemin.
 */
export function pointsDePassage(points, pas = 80) {
  if (points.length === 0) return [];
  const sortie = [points[0]];
  for (const p of points.slice(1)) {
    const dernier = sortie[sortie.length - 1];
    if (distanceMetres(dernier[0], dernier[1], p[0], p[1]) >= pas) sortie.push(p);
  }
  const fin = points[points.length - 1];
  if (sortie[sortie.length - 1] !== fin) sortie.push(fin);
  return sortie.map((p) => ({ lat: p[0], lon: p[1] }));
}
