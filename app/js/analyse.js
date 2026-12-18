// =====================================================================
// analyse.js — Le cœur : évalue chaque coup et le classe
// ---------------------------------------------------------------------
// Pour chaque position de la partie :
//   1. analyse cloud Lichess si la position est connue (profondeur ≥ 22)
//   2. sinon Stockfish : profondeur 22, MultiPV 2 (les 2 meilleurs coups)
//   3. si le coup joué n'est pas dans ces 2 lignes, Stockfish l'évalue
//      depuis la MÊME position, même profondeur, avec "searchmoves"
//      (sa mémoire de calcul est encore chaude, c'est rapide)
//   4. 7 pièces ou moins : la table de finales Lichess corrige les scores
// Ensuite on compare « chances de gain » du meilleur coup et du coup joué.
// =====================================================================
import { Chess } from '../lib/chess.js';
import { analyseCloud, tableFinales, nombrePieces, reinitialiserCloud } from './sources.js';
import { estSacrifice, versCoup, sanFr } from './commentaires.js';
import { ouverture } from './ouvertures.js';

// Les catégories, dans l'ordre d'affichage du résumé.
// couleur = couleur vive (points du graphe) ; fond / texte = version pastel
// (pastilles et textes de l'interface claire « Brume bleue »).
export const CLASSES = {
  brillant:    { nom: 'Brillant',         symbole: '!!', couleur: '#26c2a3', fond: '#CDEEE6', texte: '#11695C' },
  tresbon:     { nom: 'Très bon',         symbole: '!',  couleur: '#749bbf', fond: '#DCE7F5', texte: '#2D5689' },
  meilleur:    { nom: 'Meilleur',         symbole: '★',  couleur: '#81b64c', fond: '#DCEDD0', texte: '#3A6A1F' },
  excellent:   { nom: 'Excellent',        symbole: '✓✓', couleur: '#96bc4b', fond: '#E4F0DA', texte: '#456B2C' },
  bon:         { nom: 'Bon',              symbole: '✓',  couleur: '#96af8b', fond: '#E8ECE4', texte: '#4D5C47' },
  theorie:     { nom: 'Théorie',          symbole: 'Th', couleur: '#a88865', fond: '#EEE4D6', texte: '#795833' },
  imprecision: { nom: 'Imprécision',      symbole: '?!', couleur: '#f7c045', fond: '#FAEDC4', texte: '#775800' },
  erreur:      { nom: 'Erreur',           symbole: '?',  couleur: '#ffa459', fond: '#FBDFCB', texte: '#97470F' },
  occasion:    { nom: 'Occasion manquée', symbole: '×',  couleur: '#ff7769', fond: '#F9DADA', texte: '#962E2E' },
  gaffe:       { nom: 'Gaffe',            symbole: '??', couleur: '#fa412d', fond: '#F7D2CD', texte: '#A2281C' },
};
export const MAUVAIS = ['imprecision', 'erreur', 'occasion', 'gaffe'];

// ---------- Formules ----------

// Score → chances de gain (%) pour le joueur qui a le trait. Formule Lichess :
// 50 + 50 × (2 / (1 + e^(−0,00368208 × cp)) − 1), cp limité à ±1000.
// Un mat en N compte comme (21 − min(10, N)) × 100 centipions.
export function chancesGain(score) {
  if (!score) return 50;
  let cp;
  if (score.mat !== undefined) {
    if (score.mat === 0) return 0; // déjà maté
    cp = (21 - Math.min(10, Math.abs(score.mat))) * 100 * Math.sign(score.mat);
  } else cp = score.cp;
  cp = Math.max(-1000, Math.min(1000, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

// Précision d'un coup (formule Lichess) : 103,1668 × e^(−0,04354 × perte) − 3,1669
export function precisionCoup(perte) {
  return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * perte) - 3.1669));
}

// Précision d'une partie : 30 % moyenne simple + 70 % moyenne harmonique.
// (La moyenne harmonique punit fort les gros ratés ; on met un plancher à 1
// pour éviter une division par zéro.)
export function precisionPartie(liste) {
  if (!liste.length) return null;
  const moyenne = liste.reduce((a, b) => a + b, 0) / liste.length;
  const harmonique = liste.length / liste.reduce((a, p) => a + 1 / Math.max(1, p), 0);
  return 0.3 * moyenne + 0.7 * harmonique;
}

// Elo estimé à partir de la précision. Il n'existe pas de formule officielle :
// c'est une correspondance approximative (interpolée entre ces points).
const POINTS_ELO = [[30, 100], [40, 250], [50, 500], [60, 800], [70, 1150], [75, 1400],
                    [80, 1650], [85, 1950], [90, 2300], [95, 2700], [98, 3000], [100, 3200]];
export function eloEstime(precision) {
  if (precision == null) return null;
  if (precision <= POINTS_ELO[0][0]) return POINTS_ELO[0][1];
  for (let i = 1; i < POINTS_ELO.length; i++) {
    const [p1, e1] = POINTS_ELO[i - 1], [p2, e2] = POINTS_ELO[i];
    if (precision <= p2) return Math.round((e1 + (e2 - e1) * (precision - p1) / (p2 - p1)) / 25) * 25;
  }
  return 3200;
}

// Score vu par l'autre joueur.
export const inverser = s => (s.mat !== undefined ? { ...s, mat: -s.mat } : { ...s, cp: -s.cp });

// Compare deux scores : >0 si a est meilleur que b (pour le joueur au trait).
function comparer(a, b) {
  const d = chancesGain(a) - chancesGain(b);
  if (Math.abs(d) > 1e-9) return d;
  if (a.mat > 0 && b.mat > 0) return b.mat - a.mat; // mat plus court = mieux
  return 0;
}

// ---------- Évaluer UNE position (+ le coup joué depuis cette position) ----------
// Renvoie { lignes:[{score, pv, profondeur}], joue:{score, pv} | null, source, fin }
export async function evaluerPosition(fen, coupJoue, ctx) {
  const jeu = new Chess(fen);
  if (jeu.isGameOver()) {
    // Partie finie sur l'échiquier : pas besoin de moteur.
    const score = jeu.isCheckmate() ? { mat: 0 } : { cp: 0 };
    return { lignes: [], joue: null, source: 'fin', fin: jeu.isCheckmate() ? 'mat' : 'nulle', score };
  }
  let lignes = null, source = 'stockfish';

  // 1) Analyse cloud Lichess (on ne la garde que si le coup joué y figure,
  //    pour que les deux scores comparés viennent de la même analyse).
  if (ctx.cloud) {
    const c = await analyseCloud(fen);
    if (c && c.profondeur >= ctx.profondeur && (!coupJoue || c.lignes.some(l => l.pv[0] === coupJoue))) {
      lignes = c.lignes; source = 'cloud Lichess';
    }
  }
  // 2) Sinon Stockfish, MultiPV 2.
  if (!lignes) {
    const r = await ctx.moteur.chercher(fen, { profondeur: ctx.profondeur, multipv: 2, prioritaire: ctx.prioritaire });
    lignes = r.lignes;
    if (!lignes.length) lignes = [{ score: { cp: 0 }, pv: [r.meilleur], profondeur: 0 }];
  }
  lignes = lignes.map(l => ({ score: l.score, pv: l.pv, profondeur: l.profondeur }));

  // 3) Le coup joué : dans les lignes, sinon "searchmoves".
  let joue = null;
  if (coupJoue) {
    const trouvee = lignes.find(l => l.pv[0] === coupJoue);
    if (trouvee) joue = { score: trouvee.score, pv: trouvee.pv };
    else {
      const r = await ctx.moteur.chercher(fen, { profondeur: ctx.profondeur, multipv: 1, coups: [coupJoue], prioritaire: ctx.prioritaire });
      const l = r.lignes[0] || { score: { cp: 0 }, pv: [coupJoue] };
      joue = { score: l.score, pv: l.pv };
      if (source === 'cloud Lichess') source = 'cloud + Stockfish';
    }
  }

  // 4) Tables de finales (7 pièces ou moins) : le résultat exact remplace le score.
  if (ctx.tables && nombrePieces(fen) <= 7) {
    const tb = await tableFinales(fen);
    if (tb) {
      for (const l of lignes) if (tb.coups.has(l.pv[0])) l.score = tb.coups.get(l.pv[0]);
      if (joue && tb.coups.has(coupJoue)) joue.score = tb.coups.get(coupJoue);
      if (!lignes.some(l => l.pv[0] === tb.meilleur)) lignes.unshift({ score: tb.coups.get(tb.meilleur), pv: [tb.meilleur], profondeur: 0 });
      lignes.sort((a, b) => comparer(b.score, a.score));
      lignes = lignes.slice(0, 2);
      source += ' + tables de finales';
    }
  }
  return { lignes, joue, source, prof: ctx.profondeur };
}

// ---------- Classer UN coup ----------
// p : { fenAvant, uci, lignes, joue, elo, precedente, theorie, dernierCoup }
export function classerCoup(p) {
  const meilleur = p.lignes[0];
  const winMeilleur = chancesGain(meilleur.score);
  const winJoue = chancesGain(p.joue.score);
  // Un coup aussi bon que celui de Stockfish (écart < 0,1 %) compte comme « meilleur ».
  const perteBrute = Math.max(0, winMeilleur - winJoue);
  const estMeilleur = p.uci === meilleur.pv[0] || perteBrute < 0.1;
  const perte = p.uci === meilleur.pv[0] ? 0 : perteBrute;

  // Seuils 2,5 / 6 / 12 / 22 %, 25 % plus larges sous 1400 Elo.
  const f = p.elo && p.elo < 1400 ? 1.25 : 1;
  const [sExc, sBon, sImp, sErr] = [2.5, 6, 12, 22].map(x => x * f);

  let classe;
  if (p.theorie) classe = 'theorie';
  else if (perte <= sExc && winJoue >= 50 && estSacrifice(p.fenAvant, p.uci)) classe = 'brillant';
  else if (estMeilleur) {
    // « Très bon » : seul coup qui tient — le 2e choix est bien pire (≥ 20 %),
    // et ce n'est ni un coup forcé ni une simple reprise de pièce.
    const second = p.lignes[1];
    const nbCoups = new Chess(p.fenAvant).moves().length;
    const reprise = p.dernierCoup && p.dernierCoup.captured && p.dernierCoup.to === p.uci.slice(2, 4);
    const matImmediat = p.joue.score.mat === 1; // donner mat en 1 : « meilleur », pas « très bon »
    if (p.uci === meilleur.pv[0] && second && nbCoups > 1 && !reprise && !matImmediat &&
        winMeilleur - chancesGain(second.score) >= 20) classe = 'tresbon';
    else classe = 'meilleur';
  }
  else if (perte < sExc) classe = 'excellent';
  else if (perte < sBon) classe = 'bon';
  // « Occasion manquée » : l'adversaire venait de se tromper, il y avait
  // un vrai avantage à prendre, et tu ne l'as pas pris (sans pour autant perdre).
  else if (['erreur', 'gaffe'].includes(p.precedente) && winMeilleur >= 60 && winJoue >= 30) classe = 'occasion';
  else if (perte < sImp) classe = 'imprecision';
  else if (perte < sErr) classe = 'erreur';
  else classe = 'gaffe';

  return { classe, perte, winMeilleur, winJoue, precision: precisionCoup(perte) };
}

// UCI d'un coup chess.js ("e2e4", "e7e8q").
export const uciDe = m => m.from + m.to + (m.promotion || '');

// ---------- Analyser une partie complète ----------
// partie : objet de chesscom.js
// options : { moteur, profondeur, cloud, tables, progres, annule,
//             evalsDepart  : analyse déjà faite (plus rapide) qu'on AFFINE position par position,
//             surMiseAJour : appelée après chaque position affinée, avec le résultat à jour }
export async function analyserPartie(partie, options) {
  const jeu = new Chess();
  jeu.loadPgn(partie.pgn);
  const historique = jeu.history({ verbose: true });
  const fens = historique.length ? [historique[0].before, ...historique.map(m => m.after)] : [jeu.fen()];
  const ctx = { moteur: options.moteur, profondeur: options.profondeur, cloud: options.cloud, tables: options.tables };

  // En affinage on garde la mémoire de calcul de Stockfish (elle aide), sinon on la vide.
  if (!options.evalsDepart) options.moteur.nouvellePartie();
  reinitialiserCloud();
  const evals = options.evalsDepart ? [...options.evalsDepart] : [];
  for (let i = 0; i < fens.length; i++) {
    if (options.annule && options.annule()) throw new Error('annulé');
    // Inutile de refaire une position finie, ou venue telle quelle du cloud Lichess (déjà très profonde).
    const deja = evals[i];
    const dejaBon = deja && (deja.source === 'fin' || deja.source.startsWith('cloud Lichess') || deja.prof >= options.profondeur);
    if (!dejaBon) {
      const coup = historique[i] ? uciDe(historique[i]) : null;
      evals[i] = await evaluerPosition(fens[i], coup, ctx);
    }
    if (options.progres) options.progres(i + 1, fens.length);
    if (options.surMiseAJour) options.surMiseAJour(construireResultat(partie, historique, fens, evals, options.profondeur));
  }
  if (options.annule && options.annule()) throw new Error('annulé');
  return construireResultat(partie, historique, fens, evals, options.profondeur);
}

// Score d'une position du point de vue des Blancs (pour la barre d'évaluation).
export function scoreBlanc(ev, fen) {
  const s = ev.source === 'fin' ? ev.score : (ev.lignes[0] ? ev.lignes[0].score : { cp: 0 });
  return fen.split(' ')[1] === 'b' ? inverser(s) : s;
}

// Assemble tout : classes, précisions, résumé par joueur, ouvertures.
function construireResultat(partie, historique, fens, evals, profondeur) {
  const coups = [];
  let encoreTheorie = true, nomOuv = null;
  const ouverturesParCoup = [];
  for (let i = 0; i < historique.length; i++) {
    const m = historique[i];
    const ev = evals[i];
    const ouv = ouverture(m.after);
    if (ouv) nomOuv = ouv;
    ouverturesParCoup.push(nomOuv);
    encoreTheorie = encoreTheorie && !!ouv;
    const elo = m.color === 'w' ? partie.blanc.elo : partie.noir.elo;
    const c = classerCoup({
      fenAvant: m.before, uci: uciDe(m), lignes: ev.lignes, joue: ev.joue, elo,
      precedente: i > 0 ? coups[i - 1].classe : null,
      theorie: encoreTheorie, dernierCoup: historique[i - 1],
    });
    coups.push({
      san: m.san, fr: sanFr(m.san), uci: uciDe(m), couleur: m.color,
      from: m.from, to: m.to, captured: m.captured || null,
      ...c, joue: ev.joue,
    });
  }
  // Résumé par joueur.
  const resume = {};
  for (const couleur of ['w', 'b']) {
    const siens = coups.filter(c => c.couleur === couleur);
    const prec = precisionPartie(siens.map(c => c.precision));
    const compte = {};
    for (const k of Object.keys(CLASSES)) compte[k] = siens.filter(c => c.classe === k).length;
    resume[couleur] = { precision: prec, elo: eloEstime(prec), compte };
  }
  return {
    version: 1, profondeur, date: Date.now(), fens, coups, resume,
    // positions[i] = analyse de la position i (avant le coup i+1) : 2 meilleures lignes.
    positions: evals.map(ev => ({ lignes: ev.lignes, source: ev.source })),
    ouvertures: ouverturesParCoup,
    brut: evals, // analyse brute, gardée pour pouvoir l'affiner plus tard
    evalBlanc: evals.map((ev, i) => scoreBlanc(ev, fens[i])),
  };
}
