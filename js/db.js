// ==========================================================
// db.js — Stockage des données SUR LE TÉLÉPHONE (IndexedDB)
// ----------------------------------------------------------
// Pourquoi IndexedDB et pas localStorage ?
//  - localStorage est limité (~5 Mo) et ne stocke que du texte.
//  - IndexedDB stocke des objets, sans limite pratique pour notre usage,
//    et fonctionne hors ligne.
// Pourquoi pas un serveur ?
//  - En mer il n'y a souvent pas de réseau : tout doit marcher localement.
//  - Les données restent privées (ses coins de pêche !).
//    L'export CSV / la sauvegarde JSON servent à les récupérer.
// ==========================================================

// Même nom de base que la V1 : si l'app est publiée à la même adresse,
// les points et relèves déjà saisis sont conservés.
const NOM_BASE = "kerkennah-peche";
// VERSION 2 : ajout de la table « traces ». En passant de 1 à 2, le navigateur
// appelle onupgradeneeded, qui crée seulement les tables manquantes.
const VERSION = 2;

// Quatre « tables » (object stores) :
//  - points      : ports, lieux nommés, charfias, filets, dangers…
//  - profondeurs : mesures manuelles (corde / perche) → calibration future
//  - traces      : trajets enregistrés pendant les sorties (pour le retour)
//  - releves     : carnet de pêche
export const TABLES = ["points", "profondeurs", "traces", "releves"];

let promesseBase = null;

/** Ouvre la base (une seule fois) et crée les tables au premier lancement. */
function ouvrirBase() {
  if (promesseBase) return promesseBase;
  promesseBase = new Promise((resolve, reject) => {
    const requete = indexedDB.open(NOM_BASE, VERSION);

    // Appelé uniquement à la création ou lors d'un changement de VERSION
    requete.onupgradeneeded = () => {
      const base = requete.result;
      for (const table of TABLES) {
        if (!base.objectStoreNames.contains(table)) {
          // keyPath "id" : chaque objet porte son propre identifiant unique
          base.createObjectStore(table, { keyPath: "id" });
        }
      }
    };
    requete.onsuccess = () => resolve(requete.result);
    requete.onerror = () => reject(requete.error);
  });
  return promesseBase;
}

/** Petit utilitaire : transforme une requête IndexedDB en Promise. */
function enPromesse(requete) {
  return new Promise((resolve, reject) => {
    requete.onsuccess = () => resolve(requete.result);
    requete.onerror = () => reject(requete.error);
  });
}

/** Génère un identifiant unique (date + aléatoire, suffisant pour un seul téléphone). */
export function nouvelId() {
  return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
}

/** Ajoute ou met à jour un objet dans une table. */
export async function enregistrer(table, objet) {
  const base = await ouvrirBase();
  const tx = base.transaction(table, "readwrite");
  await enPromesse(tx.objectStore(table).put(objet));
  return objet;
}

/** Lit tous les objets d'une table. */
export async function lireTout(table) {
  const base = await ouvrirBase();
  return enPromesse(base.transaction(table).objectStore(table).getAll());
}

/** Lit un objet par son identifiant. */
export async function lire(table, id) {
  const base = await ouvrirBase();
  return enPromesse(base.transaction(table).objectStore(table).get(id));
}

/** Supprime un objet. */
export async function supprimer(table, id) {
  const base = await ouvrirBase();
  const tx = base.transaction(table, "readwrite");
  await enPromesse(tx.objectStore(table).delete(id));
}

/** Remplace TOUT le contenu d'une table (utilisé pour restaurer une sauvegarde). */
export async function remplacerTable(table, objets) {
  const base = await ouvrirBase();
  const tx = base.transaction(table, "readwrite");
  const store = tx.objectStore(table);
  await enPromesse(store.clear());
  for (const o of objets) store.put(o);
  return new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Demande au navigateur de ne JAMAIS effacer nos données automatiquement.
 * Sans cela, Android peut vider le stockage d'un site quand la mémoire est pleine.
 * Pour une app installée sur l'écran d'accueil, Chrome accepte en général.
 */
export async function demanderStockagePersistant() {
  if (navigator.storage && navigator.storage.persist) {
    return navigator.storage.persist();
  }
  return false;
}
