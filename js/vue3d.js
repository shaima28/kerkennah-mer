// ==========================================================
// vue3d.js — La mer en 3D autour d'un endroit (6 × 6 km)
// ----------------------------------------------------------
// Ce que l'on voit :
//   • le FOND en relief, habillé de l'image satellite de l'app (herbiers, sable, oueds) ;
//   • l'EAU, qui monte et descend avec la marée prévue (météo déjà téléchargée) ;
//   • en ROUGE, les endroits où il n'y a pas assez d'eau pour le bateau à l'heure choisie ;
//   • les points du pêcheur, les rochers à vérifier, le bateau, les noms des îles.
//
// D'où vient le relief ? Tout est déjà dans le téléphone, rien à télécharger :
//   1. les profondeurs EMODnet (vraies valeurs en mètres, mais une case tous les ~115 m,
//      et autour de Kerkennah les relevés d'origine sont encore moins détaillés) ;
//   2. la « profondeur relative » tirée du satellite (6 classes, une case tous les ~10 m) :
//      elle voit les oueds et les bancs, mais ne donne pas de mètres.
//   On « étalonne » 2 avec 1 : pour chaque classe du satellite, on regarde la profondeur
//   EMODnet habituelle dans la zone (médiane), puis on mélange les deux. Les oueds
//   apparaissent ainsi en creux, avec des profondeurs plausibles.
//   C'est une ESTIMATION : pour « est-ce que je passe ? », on garde la plus PRUDENTE
//   des deux valeurs (la moins profonde).
//
// La marée : Open-Meteo donne la hauteur de l'eau par rapport au niveau moyen ; les
// profondeurs de la carte sont données à la plus basse mer. On compte donc la hauteur
// au-dessus du plus bas niveau prévu sur la période (estimation prudente).
// Sans météo téléchargée, l'eau est montrée à marée basse : le cas le plus prudent.
//
// three.js (affichage 3D) est chargé seulement à l'ouverture, depuis vendor/three/
// (gardé dans le téléphone : marche sans internet).
// ==========================================================

import { t, u, enArabe, nomLieu } from "./langue.js";
import * as geo from "./geo.js";
import { profondeurA, auBordDeLEau, dansLaGrille, grilleDisponible } from "./profondeur.js";
import { lireMeteo, pointLePlusProche } from "./meteo.js";
import { echapper, virgule, vibrer } from "./ui.js";

const TAILLE_KM = 6;          // côté de la zone affichée
const N = 161;                // points du relief par côté (~37 m entre deux points)
const EXAG = 130;             // relief exagéré ×130 : le fond de Kerkennah est très plat (quelques mètres sur des km)
const HAUT_TERRE = 0.6;       // la terre est dessinée un peu au-dessus de l'eau (m)
const CLE_TIRANT = "tirantEau";

export const lireTirant = () => {
  const v = parseFloat(localStorage.getItem(CLE_TIRANT));
  return isFinite(v) && v > 0 ? v : 1.0;
};

let vue = null;   // la vue ouverte (pour la fermer proprement)

// ---------------- Petits outils de carte (Web Mercator, comme les tuiles) ----------------
const pxX = (lon, z) => (lon + 180) / 360 * 256 * 2 ** z;
const pxY = (lat, z) => {
  const r = lat * Math.PI / 180;
  return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 256 * 2 ** z;
};
const KM_LAT = 110.57;
const kmLon = (lat) => 111.32 * Math.cos(lat * Math.PI / 180);
const metres = (v) => virgule(v, 1);

/** Zone de la carte la plus détaillée qui contient l'endroit (« detail » 10 m, sinon « large »). */
function choisirZone(zones, lat, lon) {
  const dedans = zones.filter((z) => {
    const [o, s, e, n] = z.bounds;
    return lon >= o && lon <= e && lat >= s && lat <= n;
  });
  return dedans.sort((a, b) => b.maxzoom - a.maxzoom)[0] || null;
}

/**
 * Assemble les tuiles (déjà gardées dans le téléphone) d'une couche sur un canevas
 * qui couvre exactement la zone. Retourne { canevas, trouvees, total }.
 */
async function mosaique(modele, z, bornes) {
  const { o, s, e, n } = bornes;
  const x0 = pxX(o, z), x1 = pxX(e, z), y0 = pxY(n, z), y1 = pxY(s, z);
  const can = document.createElement("canvas");
  can.width = Math.max(64, Math.round(x1 - x0));
  can.height = Math.max(64, Math.round(y1 - y0));
  const ctx = can.getContext("2d", { willReadFrequently: true });
  const taches = [];
  let trouvees = 0, total = 0;
  for (let tx = Math.floor(x0 / 256); tx <= Math.floor(x1 / 256); tx++) {
    for (let ty = Math.floor(y0 / 256); ty <= Math.floor(y1 / 256); ty++) {
      total++;
      const url = modele.replace("{z}", z).replace("{x}", tx).replace("{y}", ty);
      taches.push(fetch(url).then(async (r) => {
        if (!r.ok) return;
        const img = await createImageBitmap(await r.blob());
        ctx.drawImage(img, tx * 256 - x0, ty * 256 - y0);
        trouvees++;
      }).catch(() => { /* tuile absente : zone laissée vide */ }));
    }
  }
  await Promise.all(taches);
  return { canevas: can, ctx, trouvees, total, x0, y0, x1, y1 };
}

/**
 * Prépare le relief : profondeur estimée (affichage), profondeur prudente (rouge / « je passe ? »)
 * et terre, pour chacun des N × N points.
 */
function calculerRelief(bornes, mosProf, legende) {
  const { o, s, e, n } = bornes;
  const total = N * N;
  const emod = new Float32Array(total).fill(NaN);
  const classe = new Int8Array(total).fill(-1);
  const terre = new Uint8Array(total);
  const bord = new Uint8Array(total);
  const couleurs = (legende || []).map((c) => [1, 3, 5].map((k) => parseInt(c.couleur.slice(k, k + 2), 16)));
  const pix = mosProf?.trouvees ? mosProf.ctx.getImageData(0, 0, mosProf.canevas.width, mosProf.canevas.height) : null;

  for (let r = 0; r < N; r++) {
    const lat = n - (n - s) * r / (N - 1);
    for (let c = 0; c < N; c++) {
      const lon = o + (e - o) * c / (N - 1), i = r * N + c;
      const p = profondeurA(lat, lon);
      if (p != null) emod[i] = p;
      else if (auBordDeLEau(lat, lon)) bord[i] = 1;
      else if (dansLaGrille(lat, lon)) terre[i] = 1;
      // Classe de profondeur relative du satellite (la couleur la plus proche de la légende)
      if (pix && couleurs.length) {
        const x = Math.min(pix.width - 1, Math.max(0, Math.round(pxX(lon, mosProf.z) - mosProf.x0)));
        const y = Math.min(pix.height - 1, Math.max(0, Math.round(pxY(lat, mosProf.z) - mosProf.y0)));
        const k = (y * pix.width + x) * 4;
        if (pix.data[k + 3] > 128) {
          let meilleur = -1, dMin = 2500;
          couleurs.forEach(([cr, cg, cb], j) => {
            const d = (pix.data[k] - cr) ** 2 + (pix.data[k + 1] - cg) ** 2 + (pix.data[k + 2] - cb) ** 2;
            if (d < dMin) { dMin = d; meilleur = j; }
          });
          classe[i] = meilleur;
        }
      }
    }
  }

  // Étalonnage : profondeur EMODnet habituelle (médiane) pour chaque classe du satellite
  const parClasse = couleurs.map(() => []);
  for (let i = 0; i < total; i++) if (classe[i] >= 0 && !isNaN(emod[i])) parClasse[classe[i]].push(emod[i]);
  const mediane = parClasse.map((v) => {
    if (v.length < 15) return null;
    v.sort((a, b) => a - b);
    return v[Math.floor(v.length / 2)];
  });
  // Une classe « plus profonde » ne doit jamais donner moins d'eau que la précédente
  for (let j = 1; j < mediane.length; j++) {
    if (mediane[j] != null && mediane[j - 1] != null && mediane[j] < mediane[j - 1]) mediane[j] = mediane[j - 1];
  }
  const detaille = mediane.filter((m) => m != null).length >= 3;

  const estime = new Float32Array(total), prudent = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    if (terre[i]) { estime[i] = prudent[i] = 0; continue; }
    const m = detaille && classe[i] >= 0 ? mediane[classe[i]] : null;
    let d;
    if (!isNaN(emod[i])) d = m != null ? 0.4 * emod[i] + 0.6 * m : emod[i];
    else if (bord[i]) d = Math.min(0.3, m ?? 0.3);
    else d = m ?? 2;                                          // hors de la grille EMODnet
    estime[i] = Math.max(0.05, d);
    prudent[i] = !isNaN(emod[i]) ? Math.min(emod[i], estime[i]) : estime[i];
  }

  // Hauteur affichée (m ; négatif sous la plus basse mer), lissée : côtes en pente douce, pas de « pointes »
  const hauteur = new Float32Array(total);
  for (let i = 0; i < total; i++) hauteur[i] = terre[i] ? HAUT_TERRE : -estime[i];
  for (let passe = 0; passe < 2; passe++) {
    const copie = hauteur.slice();
    for (let r = 1; r < N - 1; r++) for (let c = 1; c < N - 1; c++) {
      let somme = 0;
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) somme += copie[(r + dr) * N + c + dc];
      hauteur[r * N + c] = somme / 9;
    }
  }
  return { estime, prudent, terre, hauteur, detaille, emod };
}

/** Marée du point météo le plus proche : hauteur au-dessus du plus bas niveau prévu, par heure. */
function preparerMaree(centre) {
  const donnees = lireMeteo();
  const p = donnees && pointLePlusProche(donnees, centre);
  if (!p?.maree?.some((v) => v != null)) return null;
  const valeurs = p.maree.filter((v) => v != null);
  const plusBas = Math.min(...valeurs);
  return { heures: p.heures, niveaux: p.maree.map((v) => (v == null ? null : v - plusBas)), max: Math.max(...valeurs) - plusBas };
}
function niveauA(maree, ms) {
  if (!maree) return 0;
  const h = maree.heures;
  if (ms <= h[0] || ms >= h[h.length - 1]) return null;
  let k = h.findIndex((x) => x > ms) - 1;
  const a = maree.niveaux[k], b = maree.niveaux[k + 1];
  if (a == null || b == null) return a ?? b;
  return a + (b - a) * (ms - h[k]) / (h[k + 1] - h[k]);
}

// =====================================================================
// OUVRIR LA VUE 3D
// ctx = { centre:{lat,lon}, meta, zones, points:[{nom,emoji,lat,lon}], bateau:{lat,lon,cap}|null,
//         rochers:[{lat,lon,niveau}], noms:[{nom,nom_ar,lat,lon,categorie}] }
// =====================================================================
export async function ouvrir3D(ctx) {
  if (vue) return;
  const racine = document.createElement("div");
  racine.id = "vue3d";
  racine.innerHTML = `
    <div class="v3-scene"></div>
    <div class="v3-haut">
      <button class="v3-rond" id="v3-fermer" aria-label="${t("Fermer")}">✕</button>
      <div class="v3-titre"><b>${t("La mer en 3D")}</b><small id="v3-sous">${t("Préparation…")}</small></div>
      <div class="v3-segments"><button data-vue="biais" class="actif">${t("Biais")}</button><button data-vue="dessus">${t("Dessus")}</button></div>
    </div>
    <div class="v3-info cache" id="v3-info"></div>
    <div class="v3-bas">
      <div class="v3-ligne" id="v3-ligne-heure"><span>⏰</span><input id="v3-heure" type="range" dir="ltr"><b id="v3-heure-val"></b></div>
      <svg id="v3-courbe" viewBox="0 0 300 30" preserveAspectRatio="none" dir="ltr"></svg>
      <div class="v3-etat" id="v3-etat"></div>
      <div class="v3-ligne"><span>🚤</span><label for="v3-tirant">${t("Mon bateau s'enfonce de")}</label><input id="v3-tirant" type="range" min="0.4" max="2.5" step="0.1" dir="ltr"><b id="v3-tirant-val"></b></div>
      <div class="v3-pied">
        <span><i style="background:#ff3b4a"></i>${t("trop bas pour le bateau")}</span>
        <span><i style="background:#3aa0ff"></i>${t("assez d'eau")}</span>
        <button class="v3-puce actif" id="v3-eau">${t("Eau")}</button>
        <button class="v3-puce actif" id="v3-noms">${t("Noms")}</button>
      </div>
    </div>
    <div class="v3-chargement" id="v3-chargement"><div class="v3-roue"></div>${t("Préparation de la vue 3D…")}</div>`;
  document.body.appendChild(racine);
  vue = { racine, fini: false };
  const $v = (sel) => racine.querySelector(sel);
  // Bouton « retour » d'Android : ferme la 3D au lieu de quitter l'app
  history.pushState({ vue3d: true }, "");
  vue.surRetour = () => fermer3D(true);
  window.addEventListener("popstate", vue.surRetour);
  $v("#v3-fermer").addEventListener("click", () => fermer3D());

  try {
    const THREE = await import("../vendor/three/three.module.min.js");
    const { OrbitControls } = await import("../vendor/three/OrbitControls.js");
    if (vue?.racine !== racine) return;   // fermée pendant le chargement

    // ---- Zone : TAILLE_KM autour du centre ----
    const { lat: latC, lon: lonC } = ctx.centre;
    const demi = TAILLE_KM / 2;
    const bornes = { n: latC + demi / KM_LAT, s: latC - demi / KM_LAT, o: lonC - demi / kmLon(latC), e: lonC + demi / kmLon(latC) };
    const zone = choisirZone(ctx.zones, latC, lonC);
    let mosFond = null, mosProf = null;
    // Le zoom le plus détaillé de la zone ; s'il manque (téléchargement incomplet), on descend d'un cran
    for (let z = zone?.maxzoom ?? 0; zone && z >= Math.max(zone.minzoom, zone.maxzoom - 2); z--) {
      [mosFond, mosProf] = await Promise.all([mosaique(zone.fond, z, bornes), mosaique(zone.profondeur, z, bornes)]);
      mosFond.z = mosProf.z = z;
      if (mosFond.trouvees > 0) break;
    }
    const relief = calculerRelief(bornes, mosProf, ctx.meta?.legende_profondeur);
    const maree = preparerMaree(ctx.centre);
    if (vue?.racine !== racine) return;

    // ---- Scène ----
    const rendu = new THREE.WebGLRenderer({ antialias: true });
    rendu.setPixelRatio(Math.min(devicePixelRatio, 2));
    rendu.setSize(innerWidth, innerHeight);
    $v(".v3-scene").appendChild(rendu.domElement);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#0b1520");
    const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.02, 200);
    const controles = new OrbitControls(camera, rendu.domElement);
    controles.enableDamping = true;
    controles.maxPolarAngle = Math.PI / 2 - 0.08;
    controles.minDistance = 0.6; controles.maxDistance = 20;
    scene.add(new THREE.AmbientLight(0xffffff, 0.95));
    const soleil = new THREE.DirectionalLight(0xffffff, 1.25);
    soleil.position.set(-8, 2.5, -6);    // soleil bas : les pentes des oueds font de l'ombre
    scene.add(soleil);
    vue.rendu = rendu;

    const H = (m) => m * EXAG / 1000;    // mètres → unités de la scène (km)
    const largeurKm = (bornes.e - bornes.o) * kmLon(latC), hauteurKm = (bornes.n - bornes.s) * KM_LAT;
    const versX = (lon) => (lon - bornes.o) / (bornes.e - bornes.o) * largeurKm - largeurKm / 2;
    const versZ = (lat) => (bornes.n - lat) / (bornes.n - bornes.s) * hauteurKm - hauteurKm / 2;
    const indiceDe = (lat, lon) => {
      const r = Math.round((bornes.n - lat) / (bornes.n - bornes.s) * (N - 1));
      const c = Math.round((lon - bornes.o) / (bornes.e - bornes.o) * (N - 1));
      return r < 0 || c < 0 || r >= N || c >= N ? -1 : r * N + c;
    };

    // Le fond
    const geoFond = new THREE.PlaneGeometry(largeurKm, hauteurKm, N - 1, N - 1);
    geoFond.rotateX(-Math.PI / 2);
    const pos = geoFond.attributes.position, uv = geoFond.attributes.uv;
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      const i = r * N + c;
      pos.setY(i, H(relief.hauteur[i]));
      // Coordonnées de texture en Web Mercator (comme les tuiles), pour que l'image tombe juste
      if (mosFond?.trouvees) {
        const lat = bornes.n - (bornes.n - bornes.s) * r / (N - 1), lon = bornes.o + (bornes.e - bornes.o) * c / (N - 1);
        uv.setXY(i, (pxX(lon, mosFond.z) - mosFond.x0) / (mosFond.x1 - mosFond.x0), 1 - (pxY(lat, mosFond.z) - mosFond.y0) / (mosFond.y1 - mosFond.y0));
      }
    }
    geoFond.computeVertexNormals();
    let matFond;
    if (mosFond?.trouvees) {
      const tex = new THREE.CanvasTexture(mosFond.canevas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = rendu.capabilities.getMaxAnisotropy();
      matFond = new THREE.MeshLambertMaterial({ map: tex });
    } else {
      // Pas d'image satellite (carte pas encore téléchargée) : couleurs selon la profondeur
      const cols = new Float32Array(N * N * 3), c = new THREE.Color();
      const paliers = [[0, "#f4d35e"], [1, "#c9e27a"], [2, "#7fd6c2"], [5, "#3fa9e0"], [10, "#2f6fc4"], [20, "#27408b"]];
      for (let i = 0; i < N * N; i++) {
        if (relief.terre[i]) c.set("#c8b48a");
        else c.set(paliers.filter(([p]) => relief.estime[i] >= p).pop()[1]);
        c.toArray(cols, i * 3);
      }
      geoFond.setAttribute("color", new THREE.BufferAttribute(cols, 3));
      matFond = new THREE.MeshLambertMaterial({ vertexColors: true });
    }
    const fond = new THREE.Mesh(geoFond, matFond);
    scene.add(fond);

    // L'eau : nappe transparente à la hauteur de la marée, rouge là où le bateau ne passe pas
    const masque = new Uint8Array(N * N * 4);
    const texMasque = new THREE.DataTexture(masque, N, N, THREE.RGBAFormat);
    texMasque.magFilter = texMasque.minFilter = THREE.LinearFilter;
    const geoEau = new THREE.PlaneGeometry(largeurKm, hauteurKm);
    geoEau.rotateX(-Math.PI / 2);
    const eau = new THREE.Mesh(geoEau, new THREE.MeshBasicMaterial({ map: texMasque, transparent: true, depthWrite: false }));
    scene.add(eau);

    // ---- Ce qui se trouve dans la mer ----
    const etiquettes = [];
    const coucheEtiquettes = document.createElement("div");
    coucheEtiquettes.className = "v3-etiquettes";
    racine.insertBefore(coucheEtiquettes, $v(".v3-haut"));
    const dans = (lat, lon) => lat > bornes.s && lat < bornes.n && lon > bornes.o && lon < bornes.e;
    const fondA = (lat, lon) => { const i = indiceDe(lat, lon); return i < 0 ? 0 : relief.hauteur[i]; };
    function etiquette(texte, classe, lat, lon, y) {
      const el = document.createElement("div");
      el.className = "v3-etiquette " + classe; el.textContent = texte;
      coucheEtiquettes.appendChild(el);
      etiquettes.push({ el, v: new THREE.Vector3(versX(lon), y, versZ(lat)), classe });
    }
    function piquet(lat, lon, couleur) {
      const bas = H(fondA(lat, lon)), haut = H(2.4);
      const mat = new THREE.MeshLambertMaterial({ color: couleur });
      const tige = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, haut - bas, 6), mat);
      tige.position.set(versX(lon), (haut + bas) / 2, versZ(lat));
      const boule = new THREE.Mesh(new THREE.SphereGeometry(0.035, 14, 10), mat);
      boule.position.set(versX(lon), haut, versZ(lat));
      scene.add(tige, boule);
      return haut + 0.05;
    }
    for (const p of ctx.points) if (dans(p.lat, p.lon)) etiquette(`${p.emoji} ${p.nom}`, "point", p.lat, p.lon, piquet(p.lat, p.lon, "#ffd23f"));
    for (const r of ctx.rochers) if (dans(r.lat, r.lon)) {
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 8), new THREE.MeshLambertMaterial({ color: "#ff8a00" }));
      b.position.set(versX(r.lon), H(fondA(r.lat, r.lon)) + 0.015, versZ(r.lat));
      scene.add(b);
      etiquette(t("🪨 rocher ?"), "rocher", r.lat, r.lon, piquet(r.lat, r.lon, "#ff8a00"));
    }
    for (const l of ctx.noms) if (dans(l.lat, l.lon)) etiquette((l.categorie === "port" ? "⚓ " : "") + nomLieu(l), "lieu", l.lat, l.lon, H(HAUT_TERRE) + 0.05);
    let bateau = null;
    if (ctx.bateau && dans(ctx.bateau.lat, ctx.bateau.lon)) {
      bateau = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.15, 4), new THREE.MeshLambertMaterial({ color: "#ffeb3b" }));
      bateau.rotation.order = "YXZ";
      bateau.rotation.x = -Math.PI / 2;                                   // pointe vers le nord…
      bateau.rotation.y = -((ctx.bateau.cap ?? 0) * Math.PI / 180);       // …puis tourne selon sa route
      scene.add(bateau);
      etiquette(t("⛵ ton bateau"), "bateau", ctx.bateau.lat, ctx.bateau.lon, H(3));
    }

    // ---- Marée, tirant d'eau, zones rouges ----
    const maintenant = Math.ceil(Date.now() / 900000) * 900000;   // arrondi au quart d'heure
    const curseur = $v("#v3-heure");
    curseur.min = 0; curseur.max = 96; curseur.step = 1; curseur.value = 0;   // 24 h par quarts d'heure
    let tirant = lireTirant();
    $v("#v3-tirant").value = tirant;
    const heureChoisie = () => maintenant + curseur.value * 900000;
    if (!maree) $v("#v3-ligne-heure").classList.add("cache");

    function majEau() {
      const ms = heureChoisie();
      const niveau = maree ? niveauA(maree, ms) ?? 0 : 0;
      eau.position.y = H(niveau) + 0.0005;
      let rouges = 0, mer = 0;
      for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
        const i = r * N + c, k = ((N - 1 - r) * N + c) * 4;   // la texture commence par le sud
        if (relief.terre[i]) { masque[k + 3] = 0; continue; }
        mer++;
        if (relief.prudent[i] + niveau < tirant) { masque.set([255, 59, 74, 120], k); rouges++; }
        else masque.set([58, 160, 255, 38], k);
      }
      texMasque.needsUpdate = true;
      const quand = new Date(ms);
      $v("#v3-heure-val").textContent = curseur.value == 0 ? t("maintenant") : texteHeure15(quand);
      $v("#v3-tirant-val").textContent = `${metres(tirant)} ${u("m")}`;
      const part = mer ? Math.round(100 * rouges / mer) : 0;
      $v("#v3-etat").innerHTML = maree
        ? t`Eau à +${metres(niveau)} m au-dessus de la marée basse · <b>${part} %</b> de la zone trop basse pour ton bateau`
        : t`Sans météo téléchargée : eau montrée à marée basse (le plus prudent) · <b>${part} %</b> trop bas`;
      dessinerCourbe(ms);
    }
    const texteHeure15 = (d) => (enArabe ? `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`
      : `${d.getHours()} h ${String(d.getMinutes()).padStart(2, "0")}`);
    function dessinerCourbe(ms) {
      const svg = $v("#v3-courbe");
      if (!maree) { svg.innerHTML = ""; return; }
      const max = Math.max(0.3, maree.max), pts = [];
      for (let q = 0; q <= 96; q += 2) {
        const v = niveauA(maree, maintenant + q * 900000);
        if (v != null) pts.push(`${(q / 96 * 300).toFixed(1)},${(27 - v / max * 24).toFixed(1)}`);
      }
      const x = curseur.value / 96 * 300, v = niveauA(maree, ms) ?? 0;
      svg.innerHTML = `<polyline points="${pts.join(" ")}" fill="none" stroke="#4aa8ff" stroke-width="2"/>` +
        `<line x1="${x}" x2="${x}" y1="0" y2="30" stroke="#ffd23f" stroke-width="1.5"/><circle cx="${x}" cy="${27 - v / max * 24}" r="4" fill="#ffd23f"/>`;
    }
    curseur.addEventListener("input", majEau);
    $v("#v3-tirant").addEventListener("input", (e) => {
      tirant = +e.target.value;
      try { localStorage.setItem(CLE_TIRANT, String(tirant)); } catch { /* rien */ }
      majEau();
    });
    $v("#v3-eau").addEventListener("click", (e) => { eau.visible = !eau.visible; e.currentTarget.classList.toggle("actif", eau.visible); });
    let nomsVisibles = true;
    $v("#v3-noms").addEventListener("click", (e) => { nomsVisibles = !nomsVisibles; e.currentTarget.classList.toggle("actif", nomsVisibles); });

    // ---- Vues ----
    function placerCamera(type) {
      controles.target.set(0, 0, 0);
      if (type === "dessus") camera.position.set(0, TAILLE_KM * 1.25, 0.001);
      else camera.position.set(-TAILLE_KM * 0.12, TAILLE_KM * 0.2, TAILLE_KM * 0.62);   // vue rasante : le relief se voit
      racine.querySelectorAll(".v3-segments button").forEach((b) => b.classList.toggle("actif", b.dataset.vue === type));
    }
    racine.querySelectorAll(".v3-segments button").forEach((b) => b.addEventListener("click", () => placerCamera(b.dataset.vue)));

    // ---- Toucher le fond : « est-ce que je passe ici ? » ----
    const rayon = new THREE.Raycaster(), souris = new THREE.Vector2();
    let depart = null;
    rendu.domElement.addEventListener("pointerdown", (e) => { depart = [e.clientX, e.clientY]; });
    rendu.domElement.addEventListener("pointerup", (e) => {
      if (!depart || Math.hypot(e.clientX - depart[0], e.clientY - depart[1]) > 8) return;
      souris.set(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
      rayon.setFromCamera(souris, camera);
      const touche = rayon.intersectObject(fond)[0];
      const info = $v("#v3-info");
      if (!touche) { info.classList.add("cache"); return; }
      const lon = bornes.o + (touche.point.x + largeurKm / 2) / largeurKm * (bornes.e - bornes.o);
      const lat = bornes.n - (touche.point.z + hauteurKm / 2) / hauteurKm * (bornes.n - bornes.s);
      const i = indiceDe(lat, lon);
      if (i < 0) return;
      if (relief.terre[i]) info.innerHTML = `<b>${t("Terre")}</b>`;
      else {
        const p = relief.prudent[i], niveau = maree ? niveauA(maree, heureChoisie()) ?? 0 : 0, dispo = p + niveau;
        const estime = !isNaN(relief.emod[i]) && Math.abs(relief.estime[i] - relief.emod[i]) > 0.1;
        info.innerHTML = `${t`Fond ≈ ${metres(p)} m à marée basse`}${estime ? ` <small>(${t("estimé")})</small>` : ""}<br>` +
          `${curseur.value == 0 ? t`Maintenant : <b>${metres(dispo)} m d'eau</b>` : t`À ${$v("#v3-heure-val").textContent} : <b>${metres(dispo)} m d'eau</b>`} · ` +
          (dispo >= tirant ? `<span class="v3-ok">✓ ${t("ton bateau passe")}</span>` : `<span class="v3-non">✕ ${t("trop bas pour ton bateau")}</span>`);
      }
      info.classList.remove("cache");
      vibrer(15);
      clearTimeout(info._t); info._t = setTimeout(() => info.classList.add("cache"), 5000);
    });

    // ---- Boucle d'affichage ----
    const surTaille = () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); rendu.setSize(innerWidth, innerHeight); };
    addEventListener("resize", surTaille);
    vue.nettoyer = () => {
      removeEventListener("resize", surTaille);
      scene.traverse((o) => { o.geometry?.dispose(); if (o.material) { o.material.map?.dispose(); o.material.dispose(); } });
      texMasque.dispose(); controles.dispose(); rendu.dispose();
    };
    const vecteur = new THREE.Vector3();
    const horloge = new THREE.Clock();
    (function boucle() {
      if (!vue || vue.racine !== racine) return;
      vue.anim = requestAnimationFrame(boucle);
      if (bateau) {
        const niv = maree ? niveauA(maree, heureChoisie()) ?? 0 : 0;
        bateau.position.set(versX(ctx.bateau.lon), H(niv) + 0.03 + Math.sin(horloge.getElapsedTime() * 2) * 0.004, versZ(ctx.bateau.lat));
      }
      controles.update();
      rendu.render(scene, camera);
      for (const e of etiquettes) {
        vecteur.copy(e.v).project(camera);
        const ok = (nomsVisibles || e.classe === "point" || e.classe === "bateau") && vecteur.z < 1 && Math.abs(vecteur.x) < 1.05 && Math.abs(vecteur.y) < 1.05;
        e.el.style.display = ok ? "block" : "none";
        if (ok) e.el.style.transform = `translate(${(vecteur.x + 1) / 2 * innerWidth}px, ${(1 - vecteur.y) / 2 * innerHeight}px) translate(-50%, -100%)`;
      }
    })();

    // ---- Prêt ----
    majEau();
    placerCamera("biais");
    const source = !mosFond?.trouvees ? t("sans image satellite (carte pas téléchargée)")
      : relief.detaille ? t("relief affiné par le satellite") : t("relief EMODnet");
    $v("#v3-sous").textContent = `${TAILLE_KM} × ${TAILLE_KM} ${u("km")} · ${source}`;
    if (!grilleDisponible()) $v("#v3-sous").textContent = t("Profondeurs pas encore préparées");
    $v("#v3-chargement").remove();
    vue.fini = true;
    window.__vue3dPrete = true;   // (pour les tests)
  } catch (err) {
    console.error(err);
    const ch = $v("#v3-chargement");
    if (ch) ch.innerHTML = `⚠ ${t("Vue 3D impossible sur ce téléphone")}<br><small>${echapper(err.message || "")}</small>`;
  }
}

/** Ferme la vue 3D et libère la mémoire. */
export function fermer3D(depuisRetour = false) {
  if (!vue) return;
  const v = vue;
  vue = null;
  cancelAnimationFrame(v.anim);
  window.removeEventListener("popstate", v.surRetour);
  try { v.nettoyer?.(); } catch { /* rien */ }
  v.racine.remove();
  if (!depuisRetour && history.state?.vue3d) history.back();
}
