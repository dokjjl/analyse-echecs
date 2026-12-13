// =====================================================================
// stockage.js — Mémoire de l'appli (reste sur l'iPhone, même hors ligne)
// ---------------------------------------------------------------------
// On utilise IndexedDB, la "base de données" intégrée au navigateur.
// Elle peut contenir des dizaines de Mo (alors que localStorage est
// limité à ~5 Mo, trop peu pour des milliers de parties).
// On s'en sert comme d'un simple tiroir : lire(clé) / ecrire(clé, valeur).
// =====================================================================

let basePromise = null;

// Ouvre (ou crée) la base "analyse-echecs" avec un seul tiroir "kv".
function ouvrirBase() {
  if (!basePromise) {
    basePromise = new Promise((resoudre, rejeter) => {
      const demande = indexedDB.open('analyse-echecs', 1);
      demande.onupgradeneeded = () => demande.result.createObjectStore('kv');
      demande.onsuccess = () => resoudre(demande.result);
      demande.onerror = () => rejeter(demande.error);
    });
  }
  return basePromise;
}

// Lit la valeur rangée sous "cle" (ou undefined si rien).
export async function lire(cle) {
  try {
    const base = await ouvrirBase();
    return await new Promise((ok, ko) => {
      const r = base.transaction('kv').objectStore('kv').get(cle);
      r.onsuccess = () => ok(r.result);
      r.onerror = () => ko(r.error);
    });
  } catch (e) {
    console.warn('Lecture impossible', cle, e);
    return undefined;
  }
}

// Range "valeur" sous "cle" (remplace l'ancienne valeur).
export async function ecrire(cle, valeur) {
  try {
    const base = await ouvrirBase();
    await new Promise((ok, ko) => {
      const t = base.transaction('kv', 'readwrite');
      t.objectStore('kv').put(valeur, cle);
      t.oncomplete = () => ok();
      t.onerror = () => ko(t.error);
    });
  } catch (e) {
    console.warn('Écriture impossible', cle, e);
  }
}

// Liste toutes les clés qui commencent par "prefixe" (ex. "analyse:").
export async function clesAvec(prefixe) {
  try {
    const base = await ouvrirBase();
    return await new Promise((ok, ko) => {
      const r = base.transaction('kv').objectStore('kv').getAllKeys();
      r.onsuccess = () => ok(r.result.filter(k => String(k).startsWith(prefixe)));
      r.onerror = () => ko(r.error);
    });
  } catch (e) {
    return [];
  }
}

// Supprime toutes les clés qui commencent par "prefixe".
export async function effacerAvec(prefixe) {
  const cles = await clesAvec(prefixe);
  const base = await ouvrirBase();
  await new Promise(ok => {
    const t = base.transaction('kv', 'readwrite');
    for (const k of cles) t.objectStore('kv').delete(k);
    t.oncomplete = () => ok();
    t.onerror = () => ok();
  });
}

// Supprime une seule clé.
export async function supprimer(cle) {
  try {
    const base = await ouvrirBase();
    await new Promise(ok => {
      const t = base.transaction('kv', 'readwrite');
      t.objectStore('kv').delete(cle);
      t.oncomplete = () => ok();
      t.onerror = () => ok();
    });
  } catch (e) {}
}
