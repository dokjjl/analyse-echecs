// =====================================================================
// sources.js — Les deux aides gratuites de Lichess
// ---------------------------------------------------------------------
// 1) Analyse cloud : https://lichess.org/api/cloud-eval?fen=...&multiPv=2
//    Lichess a déjà analysé des millions de positions (surtout les
//    ouvertures). Si la position est connue, c'est instantané.
// 2) Tables de finales : https://tablebase.lichess.ovh/standard?fen=...
//    Pour 7 pièces ou moins (rois compris), le résultat PARFAIT est connu.
//
// Tous les scores rendus ici sont du point de vue du joueur qui a le trait
// (comme Stockfish), pour pouvoir les comparer directement.
// =====================================================================

let cloudActif = true;   // passe à false si Lichess nous demande de ralentir
let manquesDeSuite = 0;  // après plusieurs positions inconnues, on arrête de demander

export function reinitialiserCloud() { manquesDeSuite = 0; }

// Analyse cloud. Renvoie { lignes, profondeur } ou null si inconnue.
export async function analyseCloud(fen) {
  if (!cloudActif || manquesDeSuite >= 3) return null;
  try {
    // 8 s maximum : si Lichess ne répond pas, on passe à Stockfish.
    const rep = await fetch('https://lichess.org/api/cloud-eval?multiPv=2&fen=' + encodeURIComponent(fen), { signal: AbortSignal.timeout(8000) });
    if (rep.status === 429) { cloudActif = false; return null; }
    if (!rep.ok) { manquesDeSuite++; return null; }
    const d = await rep.json();
    manquesDeSuite = 0;
    const traitNoir = fen.split(' ')[1] === 'b';
    const lignes = (d.pvs || []).map((p, i) => {
      // Lichess donne le score du point de vue des Blancs : on le retourne si c'est aux Noirs.
      let score = p.mate !== undefined ? { mat: p.mate } : { cp: p.cp };
      if (traitNoir) score = score.mat !== undefined ? { mat: -score.mat } : { cp: -score.cp };
      return { multipv: i + 1, profondeur: d.depth, score, pv: p.moves.split(' ') };
    });
    return lignes.length ? { lignes, profondeur: d.depth } : null;
  } catch (e) {
    manquesDeSuite++;
    return null;
  }
}

// Nombre de pièces sur l'échiquier (rois compris) d'après la FEN.
export function nombrePieces(fen) {
  return (fen.split(' ')[0].match(/[a-zA-Z]/g) || []).length;
}

// Convertit un résultat de table de finales en score "comme Stockfish".
// categorie est du point de vue du joueur qui a le trait.
function scoreTable(categorie, dtm) {
  // "tb: true" sert juste à afficher « Gain (table) » au lieu d'un nombre.
  const n = dtm ? Math.max(1, Math.ceil(Math.abs(dtm) / 2)) : 50;
  if (categorie === 'win') return { mat: n, tb: 'gain' };
  if (categorie === 'loss') return { mat: -n, tb: 'perte' };
  // draw, cursed-win, blessed-loss (gain/perte annulés par la règle des 50 coups)
  return { cp: 0, tb: 'nulle' };
}

// Table de finales. Renvoie { coups: Map(uci → score) , meilleur: uci } ou null.
export async function tableFinales(fen) {
  if (nombrePieces(fen) > 7) return null;
  try {
    const rep = await fetch('https://tablebase.lichess.ovh/standard?fen=' + encodeURIComponent(fen), { signal: AbortSignal.timeout(8000) });
    if (!rep.ok) return null;
    const d = await rep.json();
    if (!d.moves || !d.moves.length) return null;
    const coups = new Map();
    for (const m of d.moves) {
      // La catégorie d'un coup est donnée du point de vue de l'ADVERSAIRE
      // (celui qui joue après) : on l'inverse.
      const inverse = { win: 'loss', loss: 'win', 'cursed-win': 'blessed-loss', 'blessed-loss': 'cursed-win' }[m.category] || m.category;
      coups.set(m.uci, m.checkmate ? { mat: 1, tb: 'gain' } : scoreTable(inverse, m.dtm));
    }
    return { coups, meilleur: d.moves[0].uci };
  } catch (e) {
    return null;
  }
}
