// =====================================================================
// ouvertures.js — Nom de l'ouverture (base libre lichess-org/chess-openings)
// ---------------------------------------------------------------------
// donnees/ouvertures.json associe une position (pièces + trait + roques)
// à [code ECO, nom]. Si la position y est, le coup est « théorie ».
// =====================================================================
let base = null;

export async function chargerOuvertures() {
  if (!base) {
    try { base = await (await fetch('donnees/ouvertures.json')).json(); }
    catch (e) { base = {}; }
  }
  return base;
}

// Pour le robot (Node.js) : on lui donne directement le contenu du fichier.
export function definirOuvertures(donnees) { base = donnees; }

// Clé d'une position : les 3 premiers champs de la FEN.
const cle = fen => fen.split(' ').slice(0, 3).join(' ');

// Renvoie { eco, nom } si la position est une ouverture connue, sinon null.
export function ouverture(fen) {
  const r = base && base[cle(fen)];
  return r ? { eco: r[0], nom: r[1] } : null;
}
