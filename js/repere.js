// ==========================================================
// repere.js — « Où suis-je ? » en langage de marin
// ----------------------------------------------------------
// Transforme une position GPS en phrase :
//     « 1,2 km au nord-est de Chergui »
//     « ⚓ Port le plus proche : Kraten, 4,5 km SE »
//
// Repères utilisés :
//   - îles et îlots (distance à leur CÔTE, pas à leur centre) ;
//   - ports, phares (données OpenStreetMap) ;
//   - les points de l'utilisateur de type « Port » et « Lieu nommé »
//     (c'est ainsi qu'on ajoute les noms locaux que les cartes ignorent).
// ==========================================================

import * as geo from "./geo.js";
import { t, enArabe, nomLieu } from "./langue.js";

const CATEGORIES_REPERE = ["ile", "ilot", "port", "phare", "repere"];

/**
 * « de » + nom, en français correct selon la façon dont le nom est écrit dans OSM :
 *   « Île de Chergui »         → « de l'île de Chergui »
 *   « Ilot Gremdi »            → « de l'îlot Gremdi »
 *   « Port de Pêche El Ataya » → « du port de pêche El Ataya »
 *   « Marina de Kraten »       → « de la marina de Kraten »
 *   port « Sidi Youssef »      → « du port de Sidi Youssef »
 *   feu sans nom « Feu »       → « d'un feu »
 *   « Lazdad »                 → « de Lazdad »
 */
export function deNom(repere) {
  // En arabe, pas d'article à accorder : « شمال شرق جزيرة شرقي » (= au nord-est de l'île de Chergui)
  if (enArabe) return nomLieu(repere);
  const nom = repere.nom.trim();
  const mot = nom.split(/\s+/)[0].toLowerCase();
  const reste = nom.slice(nom.split(/\s+/)[0].length);
  const minuscule = (texte) => texte.charAt(0).toLowerCase() + texte.slice(1);
  if (["île", "ile", "îlot", "ilot"].includes(mot)) return "de l'" + mot.replace(/^i/, "î") + minuscule(reste).replace(/ pêche/i, " pêche");
  if (mot === "port") return "du port" + reste.replace(/Pêche/, "pêche");
  if (mot === "marina") return "de la marina" + reste;
  if (mot === "phare") return "du phare" + reste;
  if (["feu", "balise", "marque"].includes(mot) && reste === "") return "d'un " + mot;
  // « de » devient « d' » devant une voyelle : « d'El Attaya », « d'Ellouza »
  const de = (/^[aeiouyéèêàâîôûh]/i.test(nom) ? "d'" : "de ") + nom;
  if (repere.categorie === "port") return "du port " + de;
  if (repere.categorie === "phare") return "du feu " + de;
  return de;
}

/**
 * Rassemble les repères : ceux de noms.geojson + les points de l'utilisateur.
 * Pour une île qui a une côte, on garde la côte et on ignore le point-étiquette
 * (sinon on mesurerait la distance au milieu de l'île).
 */
export function assemblerReperes(reperesCarte, pointsUtilisateur) {
  const avecCote = new Set(reperesCarte.filter((r) => r.lignes).map((r) => r.nom));
  const liste = reperesCarte.filter((r) =>
    CATEGORIES_REPERE.includes(r.categorie) && (r.lignes || !avecCote.has(r.nom)));
  for (const p of pointsUtilisateur) {
    if (p.type === "port" || p.type === "repere") {
      liste.push({ nom: p.nom, nom_ar: p.nom, categorie: p.type, lat: p.lat, lon: p.lon });   // nom donné par le pêcheur : tel quel
    }
  }
  return liste;
}

/** Distance et point le plus proche d'un repère (côte ou point). */
function mesurer(pos, repere) {
  if (repere.lignes) {
    let meilleur = { distance: Infinity };
    for (const ligne of repere.lignes) {
      const m = geo.plusProcheSurLigne(pos, ligne);
      if (m.distance < meilleur.distance) meilleur = m;
    }
    return meilleur;
  }
  return { distance: geo.distanceMetres(pos.lat, pos.lon, repere.lat, repere.lon), lat: repere.lat, lon: repere.lon };
}

/**
 * Calcule le texte du repère pour une position.
 * @returns {{principal: string, port: string|null}} ou null s'il n'y a aucun repère.
 */
export function decrirePosition(pos, reperes) {
  if (!pos || reperes.length === 0) return null;

  // 1. Repère le plus proche (toutes catégories)
  let proche = null;
  for (const r of reperes) {
    const m = mesurer(pos, r);
    if (!proche || m.distance < proche.mesure.distance) proche = { repere: r, mesure: m };
  }

  const { repere, mesure } = proche;
  let principal;
  if (mesure.distance < 60) {
    principal = repere.lignes ? t`Le long de la côte ${deNom(repere)}` : t`Sur place : ${nomLieu(repere)}`;
  } else {
    // Direction DEPUIS le repère VERS moi : « je suis au nord-est de Chergui »
    const cap = geo.capDegres(mesure.lat, mesure.lon, pos.lat, pos.lon);
    principal = `${geo.formaterDistance(mesure.distance)} ${geo.directionEnMots(cap)} ${deNom(repere)}`;
  }

  // 2. Port le plus proche (utile pour rentrer), s'il est différent du repère principal
  let port = null;
  const ports = reperes.filter((r) => r.categorie === "port");
  if (ports.length) {
    let meilleur = null;
    for (const p of ports) {
      const d = geo.distanceMetres(pos.lat, pos.lon, p.lat, p.lon);
      if (!meilleur || d < meilleur.d) meilleur = { p, d };
    }
    if (meilleur.p !== repere) {
      const cap = geo.capDegres(pos.lat, pos.lon, meilleur.p.lat, meilleur.p.lon);
      port = `⚓ ${nomLieu(meilleur.p)} : ${geo.formaterDistance(meilleur.d)} ${geo.pointCardinal(cap)}`;
    }
  }
  return { principal, port };
}
