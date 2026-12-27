// ==========================================================
// ui.js — Petits outils d'interface partagés par tous les écrans
// ==========================================================

import { t } from "./langue.js";

export const $ = (sel) => document.querySelector(sel);

/** Protège le texte saisi avant de l'insérer dans le HTML. */
export function echapper(texte) {
  return String(texte ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

let minuteurToast = null;
/** Message court en bas de l'écran (remplace alert(), qui bloque l'app). */
export function toast(message, duree = 2800) {
  const el = $("#toast");
  el.textContent = message;
  el.classList.remove("cache");
  clearTimeout(minuteurToast);
  minuteurToast = setTimeout(() => el.classList.add("cache"), duree);
}

/** Ouvre la fenêtre modale (qui monte du bas, facile au pouce). */
export function ouvrirModale(html) {
  $("#modale-contenu").innerHTML = html;
  $("#modale").classList.remove("cache");
  return $("#modale-contenu");
}
export function fermerModale() {
  $("#modale").classList.add("cache");
  $("#modale-contenu").innerHTML = "";
}

/** Confirmation avec gros boutons (remplace confirm()). */
export function demanderConfirmation(message, texteOui = t("Oui"), danger = false) {
  return new Promise((resolve) => {
    const boite = ouvrirModale(`
      <h2>${echapper(message)}</h2>
      <div class="actions">
        <button class="btn-gros btn-discret" data-r="non">${t("Annuler")}</button>
        <button class="btn-gros ${danger ? "btn-danger" : "btn-principal"}" data-r="oui">${echapper(texteOui)}</button>
      </div>`);
    boite.querySelectorAll("[data-r]").forEach((b) =>
      b.addEventListener("click", () => { fermerModale(); resolve(b.dataset.r === "oui"); }));
  });
}

/** Valeur pour <input type="datetime-local"> (heure locale du téléphone). */
export function maintenantLocal(date = new Date()) {
  return new Date(date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

/** Vibration courte de confirmation (utile avec le bruit du moteur). */
export function vibrer(motif = 80) {
  if (navigator.vibrate) navigator.vibrate(motif);
}

/**
 * Lit un nombre saisi : accepte « 2,5 » et « 2.5 ».
 * On évite <input type="number"> : selon la langue du téléphone, il peut
 * refuser la virgule et renvoyer une valeur vide.
 */
export function lireNombre(texte) {
  const v = parseFloat(String(texte ?? "").trim().replace(",", "."));
  return isNaN(v) ? null : v;
}

/** Nombre avec virgule française : 2.5 → « 2,5 ». */
export const virgule = (n, decimales = 1) => Number(n).toFixed(decimales).replace(".", ",");
