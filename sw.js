// ==========================================================
// sw.js — Service worker : ce qui rend l'application HORS LIGNE
// ----------------------------------------------------------
// Trois caches :
//  1. "app-<VERSION>"    : fichiers de l'application (HTML, JS, CSS, Leaflet,
//                          carte.json, noms.geojson). Remplacé à chaque version.
//  2. "carte-kerkennah"  : NOS tuiles Sentinel-2 (fond + profondeur).
//                          Remplies par le bouton « Télécharger la carte pour la mer »
//                          ou au fur et à mesure qu'on les regarde. Gardées entre versions.
//  3. "tuiles-internet"  : tuiles Esri / OpenStreetMap vues avec du réseau (secours).
//
// IMPORTANT : à chaque modification de l'app, augmenter VERSION.
// ==========================================================

const VERSION = "v3.8"; // V3.8 : balises et feux sur la carte
const CACHE_APP = "app-" + VERSION;
const CACHE_CARTE = "carte-kerkennah";
const CACHE_INTERNET = "tuiles-internet";
const MAX_TUILES_INTERNET = 3000;

const FICHIERS_APP = [
  "./", "./index.html", "./css/style.css", "./manifest.webmanifest",
  "./js/app.js", "./js/db.js", "./js/geo.js", "./js/ui.js", "./js/couches.js",
  "./js/repere.js", "./js/trace.js", "./js/carnet.js", "./js/profondeur.js", "./js/rochers.js", "./js/alerte.js",
  "./js/astro.js", "./js/meteo.js", "./js/ecran-meteo.js", "./js/theme.js", "./js/langue.js", "./js/langue-ar.js",
  "./js/vue3d.js", "./js/balises.js", "./vendor/three/three.module.min.js", "./vendor/three/OrbitControls.js",
  "./icons/icon-192.png", "./icons/icon-512.png",
  "./vendor/leaflet/leaflet.js", "./vendor/leaflet/leaflet.css", "./vendor/leaflet-rotate/leaflet-rotate.js",
  "./vendor/leaflet/images/layers.png", "./vendor/leaflet/images/layers-2x.png",
  "./vendor/leaflet/images/marker-icon.png", "./vendor/leaflet/images/marker-icon-2x.png",
  "./vendor/leaflet/images/marker-shadow.png",
];
// Données de carte : présentes seulement si les scripts de préparation ont été lancés
const DONNEES_OPTIONNELLES = ["./donnees/carte.json", "./donnees/noms.geojson", "./donnees/profondeurs.json",
  "./donnees/profondeurs.bin.gz", "./donnees/isobathes.geojson", "./donnees/hjar_possibles.geojson"];

// { cache: "reload" } : on télécharge VRAIMENT depuis le serveur, sans passer par le
// cache HTTP du navigateur. Sans ça, juste après une publication, le téléphone pouvait
// mélanger d'anciens et de nouveaux fichiers (GitHub les garde ~10 min en cache),
// et l'app restait bloquée sur « Recherche du GPS… ».
const fraiche = (url) => new Request(url, { cache: "reload" });

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_APP);
    await cache.addAll(FICHIERS_APP.map(fraiche));
    // Les données optionnelles : on essaie, sans bloquer l'installation si absentes
    await Promise.all(DONNEES_OPTIONNELLES.map((u) => cache.add(fraiche(u)).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const noms = await caches.keys();
    await Promise.all(noms.filter((n) => n.startsWith("app-") && n !== CACHE_APP).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

const estTuileInternet = (url) =>
  url.hostname.endsWith("tile.openstreetmap.org") || url.hostname === "server.arcgisonline.com";
const estNotreTuile = (url) =>
  url.origin === self.location.origin && url.pathname.includes("/donnees/") && url.pathname.endsWith(".webp");

/** Cache d'abord ; sinon réseau, et on garde une copie. */
async function cacheDabord(requete, nomCache) {
  const cache = await caches.open(nomCache);
  const trouve = await cache.match(requete, { ignoreSearch: true });
  if (trouve) return trouve;
  try {
    const reponse = await fetch(requete);
    if (reponse.ok) cache.put(requete, reponse.clone());
    return reponse;
  } catch {
    return new Response("", { status: 504 });   // hors ligne et jamais vu : zone vide
  }
}

async function limiterCache(nom, max) {
  const cache = await caches.open(nom);
  const cles = await cache.keys();
  for (let i = 0; i < cles.length - max; i++) await cache.delete(cles[i]);
}

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);

  if (estNotreTuile(url)) {
    event.respondWith(cacheDabord(event.request, CACHE_CARTE));
  } else if (estTuileInternet(url)) {
    event.respondWith(cacheDabord(event.request, CACHE_INTERNET));
    if (Math.random() < 0.02) limiterCache(CACHE_INTERNET, MAX_TUILES_INTERNET);
  } else if (url.origin === self.location.origin) {
    // Fichiers de l'app : cherchés dans TOUS les caches, sinon réseau
    event.respondWith((async () => {
      const trouve = await caches.match(event.request, { ignoreSearch: true });
      if (trouve) return trouve;
      try { return await fetch(event.request); } catch { return new Response("", { status: 504 }); }
    })());
  }
});
