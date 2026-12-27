// ==========================================================
// profondeur.js — Profondeurs EN MÈTRES (grille EMODnet)
// ----------------------------------------------------------
// Fichiers fabriqués par preparation/preparer_profondeurs.py :
//   donnees/profondeurs.json     → description de la grille (zone, taille…)
//   donnees/profondeurs.bin.gz   → les valeurs, en décimètres, compressées
//   donnees/isobathes.geojson    → lignes d'égale profondeur
//
// ⚠ Profondeurs à la PLUS BASSE MER (LAT) : la profondeur réelle est presque
// toujours égale ou supérieure. Maille de ~115 m : un chenal étroit peut ne pas
// apparaître. C'est une aide, pas une sonde.
// ==========================================================

import * as geo from "./geo.js";
import { echapper, virgule } from "./ui.js";
import { t, u } from "./langue.js";

let grille = null;   // { o, s, e, n, largeur, hauteur, res, dm: Int16Array }

/**
 * Charge et décompresse la grille. Le fichier est stocké en « écarts » par ligne
 * (voir le script Python) : on refait la somme cumulée pour retrouver les valeurs.
 * DecompressionStream est le décompresseur gzip intégré à Chrome (pas de bibliothèque).
 */
export async function chargerGrille() {
  try {
    const repMeta = await fetch("donnees/profondeurs.json");
    if (!repMeta.ok) return null;
    const meta = await repMeta.json();
    const rep = await fetch("donnees/profondeurs.bin.gz");
    if (!rep.ok) return null;
    const flux = rep.body.pipeThrough(new DecompressionStream("gzip"));
    const ecarts = new Int16Array(await new Response(flux).arrayBuffer());
    const { largeur, hauteur } = meta;
    const dm = new Int16Array(ecarts.length);
    for (let r = 0; r < hauteur; r++) {
      let cumul = 0;
      const debut = r * largeur;
      for (let c = 0; c < largeur; c++) {
        cumul += ecarts[debut + c];
        dm[debut + c] = cumul;
      }
    }
    const [o, s, e, n] = meta.bounds;
    grille = { o, s, e, n, largeur, hauteur, res: (e - o) / largeur, dm };
    return meta;
  } catch (erreur) {
    console.warn("Profondeurs non chargées :", erreur);
    return null;
  }
}

export const grilleDisponible = () => grille !== null;

/** Vrai si le point est dans la zone couverte par la grille des profondeurs. */
export function dansLaGrille(lat, lon) {
  return !!grille && lon >= grille.o && lon <= grille.e && lat >= grille.s && lat <= grille.n;
}

/**
 * Profondeur (m) en un point, par interpolation bilinéaire entre les 4 points de
 * grille voisins. Les voisins « terre » (0) sont ignorés ; null si tout est terre
 * ou si le point est hors de la grille.
 */
export function profondeurA(lat, lon) {
  if (!grille) return null;
  const { o, n, largeur, hauteur, res, dm } = grille;
  const x = (lon - o) / res - 0.5;   // position en « pixels », centre des mailles
  const y = (n - lat) / res - 0.5;
  if (x < 0 || y < 0 || x > largeur - 1 || y > hauteur - 1) return null;
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const x1 = Math.min(x0 + 1, largeur - 1), y1 = Math.min(y0 + 1, hauteur - 1);
  const fx = x - x0, fy = y - y0;
  let somme = 0, poids = 0;
  for (const [xx, yy, p] of [[x0, y0, (1 - fx) * (1 - fy)], [x1, y0, fx * (1 - fy)],
                             [x0, y1, (1 - fx) * fy], [x1, y1, fx * fy]]) {
    const v = dm[yy * largeur + xx];
    if (v > 0) { somme += v * p; poids += p; }
  }
  return poids > 0.25 ? somme / poids / 10 : null;
}

/**
 * Vrai si le point est AU BORD DE L'EAU : parmi les 4 points de grille voisins, il y a
 * au moins un point « eau ». Sert à l'alerte haut-fond : là où profondeurA() ne donne
 * pas de chiffre (côte, zone qui découvre à marée basse), il y a très peu d'eau.
 * Faux en pleine terre (port, maison) et hors de la grille.
 */
export function auBordDeLEau(lat, lon) {
  if (!grille) return false;
  const { o, n, largeur, hauteur, res, dm } = grille;
  const x = (lon - o) / res - 0.5, y = (n - lat) / res - 0.5;
  if (x < 0 || y < 0 || x > largeur - 1 || y > hauteur - 1) return false;
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const x1 = Math.min(x0 + 1, largeur - 1), y1 = Math.min(y0 + 1, hauteur - 1);
  return [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].some(([xx, yy]) => dm[yy * largeur + xx] > 0);
}

/** « 3,4 m » sous 10 m, « 27 m » au-delà (la précision au décimètre n'a pas de sens en profondeur). */
export function formaterProfondeur(m) {
  return chiffreProfondeur(m) + " " + u("m");
}
/** Le chiffre seul (sans l'unité), pour les « sondes » de la carte. */
export const chiffreProfondeur = (m) => (m < 10 ? virgule(m, 1) : String(Math.round(m)));

// ---------------- Lignes d'égale profondeur (isobathes) ----------------

/**
 * Couleurs pensées pour la sécurité : rouge = très peu d'eau (≤ 2 m),
 * jaune = attention (≤ 5 m), blanc puis bleus de plus en plus foncés au large.
 */
export function couleurIsobathe(p) {
  if (p <= 2) return "#ff5252";
  if (p <= 5) return "#ffd740";
  if (p <= 10) return "#ffffff";
  if (p <= 20) return "#80d8ff";
  if (p <= 50) return "#40c4ff";
  return "#2979ff";
}

export function creerCoucheIsobathes(geojson) {
  const groupe = L.layerGroup();
  for (const f of geojson.features) {
    const p = f.properties.profondeur;
    const coords = f.geometry.coordinates.map(([lon, lat]) => [lat, lon]);
    const principale = [2, 5, 10, 20, 50, 100].includes(p);
    L.polyline(coords, {
      color: couleurIsobathe(p), weight: principale ? 2 : 1, opacity: 0.9, interactive: false,
    }).addTo(groupe);
    // Étiquette au milieu des lignes assez longues (sinon la carte serait illisible)
    if (coords.length >= 25) {
      L.marker(coords[Math.floor(coords.length / 2)], {
        interactive: false, keyboard: false, pane: "paneSondes",
        icon: L.divIcon({ className: "etiquette-isobathe", html: `<span>${p} ${u("m")}</span>`, iconSize: [0, 0] }),
      }).addTo(groupe);
    }
  }
  return groupe;
}

/**
 * Légende COMPACTE (une ligne de pastilles) : sur un téléphone, une grande légende
 * cacherait la mer. Toucher la légende affiche / cache l'explication.
 */
export function creerLegendeMetres(meta) {
  const legende = L.control({ position: "bottomleft" });
  legende.onAdd = () => {
    const div = L.DomUtil.create("div", "legende legende-compacte");
    const paliers = [[2, "2"], [5, "5"], [10, "10"], [20, "20"], [50, "50"], [100, "+"]];
    div.innerHTML = `<div class="pastilles">` +
      paliers.map(([p, t]) => `<span style="border-color:${couleurIsobathe(p)}">${t}</span>`).join("") +
      ` ${u("m")} ⓘ</div><small class="cache">${t("Lignes : profondeur à marée basse (LAT).<br>Chiffres : fond lu sur la carte.<br>Maille ~115 m : un chenal étroit peut manquer.")}<br>` +
      `${echapper(meta?.source || "EMODnet")}</small>`;
    L.DomEvent.disableClickPropagation(div);
    div.addEventListener("click", () => div.querySelector("small").classList.toggle("cache"));
    return div;
  };
  return legende;
}

// ---------------- Chiffres de profondeur (« sondes ») ----------------

/**
 * Comme sur une carte marine : des chiffres répartis sur l'écran.
 * Recalculés à chaque déplacement : un chiffre tous les ~90 pixels, lu dans la grille.
 */
export function creerCoucheSondes(carte) {
  const couche = L.layerGroup();
  const dessiner = () => {
    couche.clearLayers();
    if (!grille || !carte.hasLayer(couche) || carte.getZoom() < 10) return;
    const taille = carte.getSize();
    const pas = 90;
    for (let x = pas / 2; x < taille.x; x += pas) {
      for (let y = pas / 2; y < taille.y; y += pas) {
        const ll = carte.containerPointToLatLng([x, y]);
        const p = profondeurA(ll.lat, ll.lng);
        if (p == null) continue;
        L.marker(ll, {
          interactive: false, keyboard: false, pane: "paneSondes",
          icon: L.divIcon({ className: "sonde", html: `<span>${chiffreProfondeur(p)}</span>`, iconSize: [0, 0] }),
        }).addTo(couche);
      }
    }
  };
  carte.on("moveend zoomend", dessiner);
  couche.on("add", () => setTimeout(dessiner, 0));
  return couche;
}

/** Texte pour un point touché : « Fond ≈ 3,4 m · 34°44,1' N … ». */
export function texteProfondeurIci(lat, lon) {
  const p = profondeurA(lat, lon);
  const coord = geo.formaterDM(lat, lon);
  return p == null ? t`Terre ou pas de donnée · ${coord}` : t`Fond ≈ ${formaterProfondeur(p)} (marée basse) · ${coord}`;
}
