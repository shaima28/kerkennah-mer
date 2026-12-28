// ==========================================================
// couches.js — Les couches de la carte
// ----------------------------------------------------------
//  • Fond « Kerkennah (hors ligne) » : NOS tuiles Sentinel-2, fabriquées par
//    preparation/preparer_carte.py et publiées avec l'app (dossier donnees/).
//    → téléchargeables en une fois pour la mer (pas de restriction : ce sont les nôtres).
//  • Fonds « internet » (Esri satellite, OpenStreetMap) : en secours, en dehors
//    de notre zone ou si la carte Kerkennah n'a pas encore été préparée.
//  • Profondeur relative (tuiles semi-transparentes) + sa légende.
//  • Noms et côtes (noms.geojson, issu d'OpenStreetMap).
// ==========================================================

import { echapper } from "./ui.js";
import { t, nomLieu } from "./langue.js";

const CACHE_CARTE = "carte-kerkennah";   // même nom que dans sw.js

/** Lit un fichier JSON de l'app ; renvoie null s'il n'existe pas (carte pas encore préparée). */
export async function chargerJSON(url) {
  try {
    const r = await fetch(url);
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

/** Fonds de carte en ligne. crossOrigin: true → mise en cache propre par le service worker. */
function esri() {
  return L.tileLayer(
    "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    { maxZoom: 18, crossOrigin: true, attribution: t("Imagerie © Esri, Maxar, Earthstar Geographics") });
}
function osm() {
  return L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    { maxZoom: 18, crossOrigin: true, attribution: t("© contributeurs OpenStreetMap") });
}

/**
 * Zones de notre carte. Depuis la version 3 de preparer_carte.py, carte.json
 * contient deux zones : « large » (îles + 35 km, 40 m) puis « detail »
 * (îles + 12 km, 10 m). L'ancien format (une seule zone) reste accepté.
 */
export function zonesDe(meta) {
  if (!meta) return [];
  if (meta.zones) return meta.zones;
  return [{ nom: "unique", bounds: meta.bounds, minzoom: meta.minzoom, maxzoom: meta.maxzoom,
    fond: meta.fond, profondeur: meta.profondeur,
    tuiles_fond: meta.tuiles_fond, tuiles_profondeur: meta.tuiles_profondeur }];
}

/** Options Leaflet d'une zone : ne charger que dans sa zone, agrandir au-delà de son zoom max. */
function optionsZone(z) {
  const [o, s, e, n] = z.bounds;
  return {
    bounds: L.latLngBounds([s, o], [n, e]),
    minNativeZoom: z.minzoom,   // plus dézoomé : on réduit les tuiles du zoom minimum
    maxNativeZoom: z.maxzoom,   // plus zoomé : on agrandit celles du zoom maximum
    maxZoom: 18,
  };
}

/**
 * Crée les fonds de carte et la couche de profondeur.
 * Les zones sont empilées dans l'ordre de carte.json : la zone large d'abord,
 * la zone détail par-dessus (plus nette là où elle existe).
 * @returns { fonds: {label: couche}, profondeur: couche|null, defaut: couche }
 */
export function creerFonds(meta) {
  const fonds = {};
  let profondeur = null;
  const zones = zonesDe(meta);

  if (zones.length) {
    // Sous nos tuiles, l'imagerie Esri complète au-delà de la zone (seulement avec internet)
    fonds[t("Kerkennah (hors ligne)")] = L.layerGroup([
      esri(),
      ...zones.map((z, i) => L.tileLayer(z.fond, {
        ...optionsZone(z), attribution: i === 0 ? echapper(meta.attribution) : "",
      })),
    ]);
    profondeur = L.layerGroup(zones.map((z) => L.tileLayer(z.profondeur, optionsZone(z))));
  }
  fonds[t("Satellite (internet)")] = esri();
  fonds[t("Plan (internet)")] = osm();
  return { fonds, profondeur, defaut: Object.values(fonds)[0] };
}

/** Petite légende de la profondeur relative, affichée seulement quand la couche est active. */
export function creerLegende(meta) {
  const legende = L.control({ position: "bottomleft" });
  legende.onAdd = () => {
    const div = L.DomUtil.create("div", "legende");
    div.innerHTML = `<b>${t("Profondeur relative")}</b>` +
      meta.legende_profondeur.map((c) =>
        `<div><i style="background:${c.couleur}"></i>${echapper(t(c.label))}</div>`).join("") +
      `<small>${t("Estimation satellite, pas en mètres.<br>Ne remplace pas la sonde.")}</small>`;
    return div;
  };
  return legende;
}

/**
 * Couche des noms (îles, îlots, villages, ports, phares) et des côtes.
 * Retourne aussi la liste des « repères » pour le calcul « X km au nord de … ».
 */
export function creerCoucheNoms(geojson) {
  const groupe = L.layerGroup();
  const reperes = [];
  const symboles = { phare: "✷ ", balise: "◆ ", marque: "◆ ", port: "⚓ " };
  // Les côtes n'ont pas de nom arabe dans OSM : on reprend celui du point-étiquette de la même île
  const arabeDe = new Map(geojson.features.filter((f) => f.properties.nom_ar).map((f) => [f.properties.nom, f.properties.nom_ar]));

  for (const f of geojson.features) {
    const p = f.properties;
    if (p.categorie.startsWith("cote_")) {
      // Côte : trait blanc fin, visible même si les tuiles ne sont pas chargées
      const lignes = f.geometry.coordinates.map((l) => l.map(([lon, lat]) => [lat, lon]));
      L.polyline(lignes, { color: "#ffffff", weight: 1.5, opacity: 0.85, interactive: false }).addTo(groupe);
      reperes.push({ nom: p.nom, nom_ar: p.nom_ar || arabeDe.get(p.nom), categorie: p.categorie.slice(5), lignes: f.geometry.coordinates });
    } else {
      const [lon, lat] = f.geometry.coordinates;
      // Balises et feux : dessinés par balises.js (icône visible de loin) ; on garde le repère
      if (["balise", "phare", "marque"].includes(p.categorie)) {
        reperes.push({ nom: p.nom, nom_ar: p.nom_ar, categorie: p.categorie, lat, lon });
        continue;
      }
      L.marker([lat, lon], {
        interactive: false,
        keyboard: false,
        icon: L.divIcon({
          className: `nom-carte nom-${p.categorie}`,
          html: `<span>${symboles[p.categorie] || ""}${echapper(nomLieu(p))}</span>`,
          iconSize: [0, 0],   // le texte est centré par le CSS
        }),
      }).addTo(groupe);
      reperes.push({ nom: p.nom, nom_ar: p.nom_ar, categorie: p.categorie, lat, lon });
    }
  }
  return { couche: groupe, reperes };
}

/** Liste des URLs de toutes nos tuiles (toutes zones, fond + profondeur). */
function urlsTuiles(meta) {
  const vers = (modele, t) => modele.replace("{z}/{x}/{y}", t);
  return zonesDe(meta).flatMap((z) => [
    ...z.tuiles_fond.map((t) => vers(z.fond, t)),
    ...z.tuiles_profondeur.map((t) => vers(z.profondeur, t)),
  ]);
}

/** Nombre total de tuiles (pour l'affichage). */
export const nombreTuiles = (meta) => urlsTuiles(meta).length;

/**
 * Télécharge TOUTES nos tuiles dans le cache du téléphone, pour la mer.
 * Par lots de 6 (le navigateur limite les connexions simultanées).
 * Les tuiles déjà présentes sont sautées : on peut relancer après une coupure.
 */
// Fichiers de données à garder aussi pour la mer (noms, profondeurs en mètres…)
const FICHIERS_DONNEES = ["donnees/carte.json", "donnees/noms.geojson", "donnees/profondeurs.json",
  "donnees/profondeurs.bin.gz", "donnees/isobathes.geojson", "donnees/hjar_possibles.geojson"];

export async function telechargerCarte(meta, surProgres) {
  const urls = [...FICHIERS_DONNEES, ...urlsTuiles(meta)];
  const cache = await caches.open(CACHE_CARTE);
  let fait = 0, erreurs = 0;
  for (let i = 0; i < urls.length; i += 6) {
    await Promise.all(urls.slice(i, i + 6).map(async (url) => {
      try {
        if (!(await cache.match(url))) {
          const r = await fetch(url, { cache: "no-store" });
          if (r.ok) await cache.put(url, r);
          else if (!FICHIERS_DONNEES.includes(url)) erreurs++;   // fichier optionnel absent : pas grave
        }
      } catch {
        erreurs++;
      }
      fait++;
    }));
    surProgres(fait, urls.length);
  }
  if (erreurs === 0) {
    localStorage.setItem("carteTelechargee", meta.cree_le);
  }
  return { total: urls.length, erreurs };
}

/** La carte actuellement publiée a-t-elle déjà été téléchargée sur ce téléphone ? */
export function carteDejaTelechargee(meta) {
  return meta && localStorage.getItem("carteTelechargee") === meta.cree_le;
}
