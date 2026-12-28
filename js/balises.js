// ==========================================================
// balises.js — Balises, bouées et feux autour de Kerkennah
// ----------------------------------------------------------
// Les balises viennent d'OpenSeaMap (fichier donnees/noms.geojson, catégories
// « balise », « phare », « marque »). Avant, elles n'étaient qu'un petit texte visible
// en zoomant très près ; ici elles ont une vraie icône (losange) visible de loin,
// une fiche quand on les touche, et le pêcheur peut leur donner leur NUMÉRO
// (« Balise 5 ») : OpenSeaMap ne connaît souvent pas les numéros, lui si.
// Les noms donnés sont gardés dans le téléphone (et dans la sauvegarde ? non : réglage local).
// ==========================================================

import { t, nomLieu } from "./langue.js";
import { echapper } from "./ui.js";

const CLE_NOMS = "nomsBalises";   // { "node/123": "Balise 5" }

export function lireNomsBalises() {
  try { return JSON.parse(localStorage.getItem(CLE_NOMS)) || {}; } catch { return {}; }
}

/** Donne (ou efface, si vide) le nom choisi par le pêcheur pour une balise. */
export function nommerBalise(id, nom) {
  const noms = lireNomsBalises();
  if (nom) noms[id] = nom; else delete noms[id];
  try { localStorage.setItem(CLE_NOMS, JSON.stringify(noms)); } catch { /* stockage plein : sans gravité */ }
}

/** Liste des balises et feux du fichier de noms : { id, categorie, nom, nom_ar, couleur, lat, lon }. */
export function listeBalises(geojson) {
  return (geojson?.features || [])
    .filter((f) => ["balise", "phare", "marque"].includes(f.properties.categorie) && f.geometry.type === "Point")
    .map((f) => ({
      id: f.properties.osm, categorie: f.properties.categorie,
      nom: f.properties.nom, nom_ar: f.properties.nom_ar, couleur: f.properties.couleur || null,
      lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0],
    }));
}

/** Nom affiché : celui donné par le pêcheur, sinon celui d'OpenSeaMap (traduit si générique). */
export function nomBalise(b) {
  return lireNomsBalises()[b.id] || nomLieu(b);
}

/** Petite description : « Balise » / « Feu (phare) » / « Marque ». */
export function typeBalise(b) {
  return b.categorie === "phare" ? t("Feu (phare)") : b.categorie === "marque" ? t("Marque") : t("Balise");
}

function icone(b) {
  const couleur = b.couleur === "verte" ? " verte" : b.couleur === "rouge" ? " rouge" : "";
  // Une balise sans nom ni numéro : pas d'étiquette « Balise » répétée partout, le losange suffit
  const sansNom = nomBalise(b) === typeBalise(b) ? " sans-nom" : "";
  return L.divIcon({
    className: `balise-carte ${b.categorie}${couleur}${sansNom}`,
    html: `<span class="balise-ico"></span><span class="balise-nom">${echapper(nomBalise(b))}</span>`,
    iconSize: [18, 18], iconAnchor: [9, 9],
  });
}

/**
 * Couche des balises : une icône par balise, toucher → surClic(balise).
 * Retourne { couche, rafraichir } (rafraichir() redessine les noms après un renommage).
 */
export function creerCoucheBalises(liste, surClic) {
  const couche = L.layerGroup();
  const marqueurs = liste.map((b) => {
    const m = L.marker([b.lat, b.lon], { icon: icone(b), zIndexOffset: 400, keyboard: false });
    m.on("click", () => surClic(b));
    m.addTo(couche);
    return [b, m];
  });
  return { couche, rafraichir: () => marqueurs.forEach(([b, m]) => m.setIcon(icone(b))) };
}
