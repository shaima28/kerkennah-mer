// ==========================================================
// rochers.js — « Rochers repérés par satellite » (à vérifier sur place)
// ----------------------------------------------------------
// Les candidats viennent de donnees/hjar_possibles.geojson, fabriqué sur le PC
// par preparation/preparer_hjar.py : petites taches sombres isolées dans le sable.
// Chaque candidat a un niveau : « probable » (tache nette) ou « possible ».
//
// Le pêcheur répond sur place :
//   - « Oui, c'est un rocher » → l'app crée un vrai point « Rocher » (dans app.js) ;
//   - « Non, rien ici »        → le candidat disparaît de sa carte.
// Les réponses sont gardées dans le téléphone (localStorage) : elles survivent
// aux mises à jour de l'app ET à une nouvelle analyse sur le PC, car un candidat
// est reconnu par sa position (arrondie à ~1 m), pas par son numéro.
// ==========================================================

import { t } from "./langue.js";

const CLE_REPONSES = "verdictsRochers";

/** Identifiant stable d'un candidat : sa position arrondie à 5 décimales (~1 m). */
export function idCandidat(lat, lon) {
  return `${lat.toFixed(5)},${lon.toFixed(5)}`;
}

/** Réponses déjà données : { id: "oui" | "non" }. Toujours un objet, même si rien n'est stocké. */
export function lireReponses() {
  try {
    return JSON.parse(localStorage.getItem(CLE_REPONSES)) || {};
  } catch {
    return {};   // stockage indisponible ou abîmé : on repart de zéro plutôt que de planter
  }
}

export function enregistrerReponse(id, reponse) {
  const r = lireReponses();
  if (reponse) r[id] = reponse; else delete r[id];
  try { localStorage.setItem(CLE_REPONSES, JSON.stringify(r)); } catch { /* stockage plein : sans gravité */ }
}

/** Remet sur la carte tous les candidats écartés (« Non, rien ici »). Retourne leur nombre. */
export function reafficherEcartes() {
  const r = lireReponses();
  const ecartes = Object.keys(r).filter((k) => r[k] === "non");
  ecartes.forEach((k) => delete r[k]);
  try { localStorage.setItem(CLE_REPONSES, JSON.stringify(r)); } catch { /* sans gravité */ }
  return ecartes.length;
}

/** Libellé en français pour un niveau. */
export function libelleNiveau(niveau) {
  return niveau === "probable" ? t("Rocher probable") : t("Rocher possible");
}

/** Diamètre approximatif (m) d'une tache de surface donnée, vue comme un disque. */
export function diametreApprox(surface_m2) {
  return Math.round(2 * Math.sqrt(surface_m2 / Math.PI) / 5) * 5;   // arrondi à 5 m : pas de fausse précision
}

/**
 * Crée la couche des candidats.
 * @param geojson   contenu de hjar_possibles.geojson (ou null si absent)
 * @param surClic   fonction appelée avec le candidat touché { id, lat, lon, ...propriétés }
 * @returns { couche, redessiner(), compter() }
 */
export function creerCoucheRochers(geojson, surClic) {
  const couche = L.layerGroup();
  const candidats = (geojson?.features || []).map((f) => {
    const [lon, lat] = f.geometry.coordinates;
    return { id: idCandidat(lat, lon), lat, lon, ...f.properties };
  });

  function redessiner() {
    couche.clearLayers();
    const reponses = lireReponses();
    for (const c of candidats) {
      if (reponses[c.id]) continue;   // déjà vérifié : confirmé (devenu un point) ou écarté
      L.marker([c.lat, c.lon], {
        icon: L.divIcon({
          className: `rocher-candidat ${c.niveau === "probable" ? "probable" : "possible"}`,
          html: "<span>?</span>",
          iconSize: [24, 24], iconAnchor: [12, 12],
        }),
        title: libelleNiveau(c.niveau),
      }).on("click", () => surClic(c)).addTo(couche);
    }
  }

  /** Bilan pour l'écran « Plus ». */
  function compter() {
    const reponses = lireReponses();
    const n = { aVerifier: 0, confirmes: 0, ecartes: 0, probables: 0 };
    for (const c of candidats) {
      const r = reponses[c.id];
      if (r === "oui") n.confirmes++;
      else if (r === "non") n.ecartes++;
      else { n.aVerifier++; if (c.niveau === "probable") n.probables++; }
    }
    return n;
  }

  redessiner();
  return { couche, redessiner, compter, total: candidats.length };
}
