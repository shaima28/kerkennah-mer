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

// ----------------------------------------------------------
// LIRE DES COORDONNÉES COLLÉES OU TAPÉES (partage d'un endroit entre pêcheurs)
// ----------------------------------------------------------
// Accepte tous les formats courants, pour qu'un pêcheur puisse coller ce qu'il a reçu
// sans rien retoucher :
//   • le message de partage de l'app (avec son lien « …#aller=34.73538,11.20760,Nom ») ;
//   • degrés-minutes des marins : 34°44,123' N 11°12,456' E ;
//   • degrés-minutes-secondes (Google Maps) : 34°44'07.4"N 11°12'27.4"E ;
//   • décimal : 34.73538, 11.20760 — ou avec virgules : 34,73538 ; 11,20760 ;
//   • un lien Google Maps (…?q=34.73538,11.20760) ;
//   • chiffres arabes (٣٤٫٧٣٥) convertis.
// Retourne { lat, lon, nom } ou null si rien de valable n'est reconnu.

const CHIFFRES_ARABES = "٠١٢٣٤٥٦٧٨٩";

export function lireCoordonnees(texte) {
  if (!texte) return null;
  let t = String(texte)
    .replace(/[\u2066-\u2069\u200e\u200f]/g, "")                         // marques de sens d'écriture invisibles
    .replace(/[٠-٩]/g, (c) => CHIFFRES_ARABES.indexOf(c)).replace(/٫/g, ".")
    .replace(/[’′‘`´]/g, "'").replace(/[″“”]|''/g, '"').replace(/º/g, "°");

  // 1. Lien de l'app (le plus sûr : il contient aussi le nom de l'endroit)
  let m = t.match(/aller=(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:,([^\s&#]*))?/);
  if (m) return verifier(+m[1], +m[2], m[3] ? decodeURIComponent(m[3]).trim() || null : null);

  // 2. Degrés (minutes (secondes)) suivis de N/S/E/O/W
  const morceaux = [...t.matchAll(/(\d{1,3}(?:[.,]\d+)?)\s*°\s*(?:(\d{1,2}(?:[.,]\d+)?)\s*'?\s*(?:(\d{1,2}(?:[.,]\d+)?)\s*"?)?)?\s*([NSEOW])\b/gi)];
  if (morceaux.length >= 2) {
    let lat = null, lon = null;
    for (const [, d, mn, s, h] of morceaux) {
      const nb = (x) => (x ? parseFloat(x.replace(",", ".")) : 0);
      const v = nb(d) + nb(mn) / 60 + nb(s) / 3600;
      const hh = h.toUpperCase();
      if (hh === "N" || hh === "S") lat = hh === "S" ? -v : v;
      else lon = hh === "O" || hh === "W" ? -v : v;
    }
    if (lat != null && lon != null) return verifier(lat, lon, null);
  }

  // 3. Deux nombres décimaux (point ou virgule) : latitude puis longitude
  const nombres = [...t.matchAll(/-?\d{1,3}[.,]\d{2,}/g)].map((x) => parseFloat(x[0].replace(",", ".")));
  if (nombres.length >= 2) {
    let [a, b] = nombres.slice(-2);   // les 2 derniers : dans un lien, ce sont les coordonnées
    // Ordre inversé (longitude d'abord, comme dans certains fichiers) : on le remet à l'endroit
    if (Math.abs(a) < 20 && Math.abs(b) >= 30 && Math.abs(b) <= 40) [a, b] = [b, a];
    return verifier(a, b, null);
  }
  return null;
}

function verifier(lat, lon, nom) {
  if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon, nom };
}

/** Coordonnées en texte simple, sans marques de sens d'écriture (pour copier ou partager). */
export const texteCoordonnees = (lat, lon) =>
  `${formaterDM(lat, lon).replace(/[\u2066-\u2069]/g, "")}\n${lat.toFixed(5)}, ${lon.toFixed(5)}`;

// ----------------------------------------------------------
// SAISIE RAPIDE PAR CHIFFRES (degrés-minutes, comme sur un GPS de bateau)
// ----------------------------------------------------------
// Le pêcheur tape seulement les chiffres ; l'app ajoute ° , ' et N / E.
//   « 3444123 » → 34°44,123' N   (2 chiffres de degrés, 2 de minutes, puis les décimales des minutes)
// Autour de Kerkennah, latitude et longitude ont toujours 2 chiffres de degrés (34-35 N, 10-12 E).

/** Chiffres → texte formaté au fur et à mesure de la frappe : « 34 » → « 34° N », « 34441 » → « 34°44,1' N ». */
export function formaterChiffresDM(chiffres, hemisphere) {
  const ch = String(chiffres).replace(/\D/g, "");
  if (!ch) return "";
  let f = ch.slice(0, 2);
  if (ch.length >= 2) f += "°";
  f += ch.slice(2, 4);
  if (ch.length > 4) f += "," + ch.slice(4);
  if (ch.length >= 4) f += "'";
  if (ch.length >= 2) f += " " + hemisphere;
  return f;
}

/**
 * Chiffres → degrés décimaux. null si incomplet (moins de 4 chiffres : il faut au moins
 * degrés + minutes) ; NaN si les minutes sont impossibles (60 ou plus).
 */
export function lireChiffresDM(chiffres) {
  const ch = String(chiffres).replace(/\D/g, "");
  if (ch.length < 4) return null;
  const deg = parseInt(ch.slice(0, 2), 10), mm = parseInt(ch.slice(2, 4), 10), dec = ch.slice(4);
  if (mm >= 60) return NaN;
  return deg + (mm + (dec ? parseInt(dec, 10) / 10 ** dec.length : 0)) / 60;
}
