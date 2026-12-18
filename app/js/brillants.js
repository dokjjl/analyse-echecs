// =====================================================================
// brillants.js — Tes coups brillants, et POURQUOI ils sont brillants
// ---------------------------------------------------------------------
// Un coup est « brillant » quand c'est un SACRIFICE (tu laisses prendre
// une pièce) et que c'est quand même le meilleur coup (ou presque).
//
// Après chaque analyse, on range chacun de TES coups brillants (pas ceux de
// l'adversaire) avec : la position juste avant, le coup, et la ligne de
// Stockfish qui montre comment le sacrifice fonctionne.
// expliquerBrillant() fabrique les phrases affichées dans la rubrique.
// =====================================================================
import { Chess } from '../lib/chess.js';
import { VALEUR, versCoup, sanFr, coupNumerote, decrireCoup } from './commentaires.js';
import { cleSure } from './compte.js';

const NOM_PIECE = { p: 'ton pion', n: 'ton cavalier', b: 'ton fou', r: 'ta tour', q: 'ta dame' };
const PRONOM = { p: 'le', n: 'le', b: 'le', r: 'la', q: 'la' };

// --- Les coups brillants du joueur "pseudo" dans une partie analysée ---
export function extraireBrillants(partie, resultat, pseudo) {
  const moi = partie.blanc.nom.toLowerCase() === pseudo ? 'w' : partie.noir.nom.toLowerCase() === pseudo ? 'b' : null;
  if (!moi || !resultat) return [];
  const adv = moi === 'w' ? partie.noir : partie.blanc;
  const res = [];
  resultat.coups.forEach((c, i) => {
    if (c.couleur !== moi || c.classe !== 'brillant') return;
    const fen = resultat.fens[i];
    const pos = resultat.positions[i];
    // La ligne de Stockfish qui commence par TON coup (sinon : ton coup seul).
    const ligne = c.joue && c.joue.pv && c.joue.pv[0] === c.uci ? c.joue.pv.slice(0, 16) : [c.uci];
    res.push({
      id: cleSure(partie.id + '-b' + i),
      partieId: partie.id, index: i, fen, couleur: moi,
      uci: c.uci, san: sanFr(c.san), numero: coupNumerote(fen, c.uci),
      ligne, score: c.joue ? c.joue.score : null,           // score vu par toi (le joueur au trait)
      meilleur: pos && pos.lignes && pos.lignes[0] ? pos.lignes[0].pv[0] : c.uci,
      perte: c.perte || 0,
      adversaire: adv.nom, eloAdversaire: adv.elo, monElo: moi === 'w' ? partie.blanc.elo : partie.noir.elo,
      datePartie: partie.fin, cadence: partie.cadence,
    });
  });
  return res;
}

// --- Quelle pièce est offerte par le coup ? ---
// On joue le coup, puis on cherche ta pièce (cavalier ou plus) que l'adversaire
// peut prendre en y gagnant le plus. Renvoie { type, case, gain } ou null.
export function pieceOfferte(fenAvant, uci) {
  const jeu = new Chess(fenAvant);
  const m = jeu.move(versCoup(uci));
  const moi = m.color;
  let meilleure = null;
  for (const r of jeu.moves({ verbose: true })) {
    if (!r.captured) continue;
    const p = jeu.get(r.to);
    if (!p || p.color !== moi || p.type === 'k') continue;
    const protegee = jeu.attackers(r.to, moi).length > 0;
    const gain = protegee ? VALEUR[p.type] - VALEUR[r.piece] : VALEUR[p.type];
    if (VALEUR[p.type] >= 3 && gain >= 1 && (!meilleure || gain > meilleure.gain)) meilleure = { type: p.type, case: r.to, gain };
  }
  return meilleure;
}

// Matériel de la couleur "c" moins celui de l'adversaire.
function bilanMateriel(jeu, c) {
  let total = 0;
  for (const rangee of jeu.board()) for (const p of rangee) {
    if (!p || p.type === 'k') continue;
    total += (p.color === c ? 1 : -1) * VALEUR[p.type];
  }
  return total;
}

// --- Les phrases qui expliquent le coup brillant ---
// Renvoie { titre, offre, raisons: [...], suite } (textes simples, en français).
export function expliquerBrillant(b) {
  const raisons = [];
  const offre = pieceOfferte(b.fen, b.uci);
  let texteOffre = 'Tu laisses du matériel à prendre.';
  if (offre) texteOffre = `Tu offres ${NOM_PIECE[offre.type]} en ${offre.case} : l'adversaire peut ${PRONOM[offre.type]} prendre.`;

  // 1. Le coup lui-même (échec, menace, fourchette…)
  const d = decrireCoup(b.fen, b.uci);
  if (d.tags.length) raisons.push(`Le coup : ${d.tags.join(', ')}.`);

  // 2. Stockfish est d'accord
  raisons.push(b.uci === b.meilleur ? 'C\'est exactement le coup choisi par Stockfish.' : 'Stockfish le classe parmi les meilleurs coups : il ne perd presque rien.');

  // 3. Ce que rapporte la suite : mat, ou matériel regagné
  const jeu = new Chess(b.fen);
  const avant = bilanMateriel(jeu, b.couleur);
  let joues = 0, prisLaPiece = false;
  for (const uci of b.ligne) {
    let m;
    try { m = jeu.move(versCoup(uci)); } catch (e) { break; }
    joues++;
    if (offre && joues === 2 && m.to === offre.case && m.captured) prisLaPiece = true;
  }
  const apres = bilanMateriel(jeu, b.couleur);
  const score = b.score;
  if (score && score.mat !== undefined && score.mat > 0) {
    raisons.push(`La suite mène au mat en ${score.mat} coup${score.mat > 1 ? 's' : ''}.`);
  } else if (jeu.isCheckmate()) {
    raisons.push('Au bout de la ligne, c\'est mat.');
  } else if (joues >= 2) {
    const diff = apres - avant;
    if (diff > 0) raisons.push(`Au bout de la ligne de Stockfish (${joues} demi-coups), tu as gagné ${diff} point${diff > 1 ? 's' : ''} de matériel.`);
    else if (diff === 0) raisons.push(`Au bout de la ligne de Stockfish (${joues} demi-coups), tu as récupéré tout le matériel sacrifié.`);
    else raisons.push(`Même avec ${-diff} point${-diff > 1 ? 's' : ''} de matériel en moins au bout de la ligne, ta position est meilleure (attaque, roi adverse exposé…).`);
  }
  if (prisLaPiece) raisons.push('Si l\'adversaire accepte le cadeau, la ligne montre comment tu en profites.');
  if (score && score.cp !== undefined) {
    const v = score.cp / 100;
    raisons.push(`Évaluation après le coup : ${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1).replace('.', ',')} pour toi.`);
  }
  return { titre: `${b.numero} est brillant`, offre: texteOffre, raisons };
}
