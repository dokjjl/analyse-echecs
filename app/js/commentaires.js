// =====================================================================
// commentaires.js — Explique les coups en français
// ---------------------------------------------------------------------
// On regarde la position "à la main" (sans moteur) pour repérer :
// prise, pièce non défendue, échec, mat, fourchette, clouage, enfilade,
// promotion, roque, attaque sur une grosse pièce.
// Ce sont des règles simples : elles décrivent CE QUE FAIT le coup,
// Stockfish dit s'il est bon.
// =====================================================================
import { Chess } from '../lib/chess.js';

// Valeur des pièces (en pions) et noms français.
export const VALEUR = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const NOM = { p: 'pion', n: 'cavalier', b: 'fou', r: 'tour', q: 'dame', k: 'roi' };
const FEMININ = { r: true, q: true };

const le = t => (FEMININ[t] ? 'la ' : 'le ') + NOM[t];
export const ton = t => (FEMININ[t] ? 'ta ' : 'ton ') + NOM[t];
const nonDefendu = t => (FEMININ[t] ? 'non défendue' : 'non défendu');

// Notation française : N→C (cavalier), B→F (fou), R→T (tour), Q→D (dame), K→R (roi).
export function sanFr(san) {
  return san.replace(/[NBRQK]/g, l => ({ N: 'C', B: 'F', R: 'T', Q: 'D', K: 'R' })[l]);
}

// Transforme "e2e4" / "e7e8q" en objet coup pour chess.js.
export function versCoup(uci) {
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || undefined };
}

// ---------- Petits outils sur l'échiquier ----------

const col = sq => sq.charCodeAt(0) - 97;   // a→0 … h→7
const lig = sq => +sq[1] - 1;              // 1→0 … 8→7
const caseDe = (c, l) => (c >= 0 && c < 8 && l >= 0 && l < 8) ? String.fromCharCode(97 + c) + (l + 1) : null;

// Cases attaquées par la pièce posée sur "sq" (on suit les règles de déplacement).
function casesAttaquees(jeu, sq) {
  const p = jeu.get(sq);
  if (!p) return [];
  const c = col(sq), l = lig(sq), res = [];
  const sauts = { n: [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]],
                  k: [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]] };
  if (p.type === 'p') {
    const sens = p.color === 'w' ? 1 : -1;
    for (const dc of [-1, 1]) { const s = caseDe(c + dc, l + sens); if (s) res.push(s); }
  } else if (sauts[p.type]) {
    for (const [dc, dl] of sauts[p.type]) { const s = caseDe(c + dc, l + dl); if (s) res.push(s); }
  } else {
    for (const [dc, dl] of directions(p.type)) {
      for (let k = 1; k < 8; k++) {
        const s = caseDe(c + dc * k, l + dl * k);
        if (!s) break;
        res.push(s);
        if (jeu.get(s)) break; // bloqué par une pièce
      }
    }
  }
  return res;
}

function directions(type) {
  const droites = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const diagonales = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  if (type === 'b') return diagonales;
  if (type === 'r') return droites;
  if (type === 'q') return droites.concat(diagonales);
  return [];
}

const autre = c => (c === 'w' ? 'b' : 'w');
const defendue = (jeu, sq, couleur) => jeu.attackers(sq, couleur).length > 0;

// Combien de matériel la pièce en "sq" risque de perdre (règle simple) :
// - attaquée et pas défendue → on perd toute la pièce
// - attaquée par une pièce moins chère → on perd la différence
export function risque(jeu, sq) {
  const p = jeu.get(sq);
  if (!p || p.type === 'k') return 0;
  const att = jeu.attackers(sq, autre(p.color));
  if (!att.length) return 0;
  const moinsCher = Math.min(...att.map(a => VALEUR[jeu.get(a).type]));
  if (!defendue(jeu, sq, p.color)) return VALEUR[p.type];
  return moinsCher < VALEUR[p.type] ? VALEUR[p.type] - moinsCher : 0;
}

// Mes pièces (hors pions et roi) qui peuvent être prises avec perte.
export function piecesEnDanger(jeu, couleur) {
  const res = [];
  for (const rangee of jeu.board()) for (const p of rangee) {
    if (p && p.color === couleur && p.type !== 'p' && p.type !== 'k') {
      const r = risque(jeu, p.square);
      if (r > 0) res.push({ sq: p.square, type: p.type, perte: r });
    }
  }
  return res;
}

// ---------- Le coup est-il un SACRIFICE ? (pour « brillant ») ----------
// On joue le coup, puis on regarde si l'adversaire peut (légalement) prendre
// une de nos pièces (cavalier ou plus) avec un gain d'au moins 1 pion,
// en tenant compte de ce que notre coup a pris.
export function estSacrifice(fenAvant, uci) {
  const jeu = new Chess(fenAvant);
  const m = jeu.move(versCoup(uci));
  const moi = m.color;
  const gagne = m.captured ? VALEUR[m.captured] : 0;
  // Cases où l'adversaire peut prendre légalement, avec la pièce la moins chère.
  const prises = new Map();
  for (const r of jeu.moves({ verbose: true })) {
    if (!r.captured) continue;
    const v = VALEUR[r.piece];
    if (!prises.has(r.to) || prises.get(r.to) > v) prises.set(r.to, v);
  }
  let pirePerte = 0;
  for (const [sq, moinsCher] of prises) {
    const p = jeu.get(sq);
    if (!p || p.color !== moi || VALEUR[p.type] < 3 || p.type === 'k') continue;
    const perte = defendue(jeu, sq, moi) ? Math.max(0, VALEUR[p.type] - moinsCher) : VALEUR[p.type];
    pirePerte = Math.max(pirePerte, perte);
  }
  return pirePerte - gagne >= 1;
}

// ---------- Description d'UN coup ----------
// Renvoie { san, fr, tags:[...] } — tags = petites phrases (« prend le fou en c4 », « échec »…)
// "precedent" (facultatif) = coup juste avant, pour reconnaître une reprise.
export function decrireCoup(fenAvant, uci, precedent = null) {
  const jeu = new Chess(fenAvant);
  const avant = new Chess(fenAvant);
  let m;
  try { m = jeu.move(versCoup(uci)); } catch (e) { return { san: uci, fr: uci, tags: [] }; }
  const tags = [];
  const adv = autre(m.color);

  if (m.san.startsWith('O-O-O')) tags.push('grand roque');
  else if (m.san.startsWith('O-O')) tags.push('petit roque');

  if (m.captured) {
    if (precedent && precedent.captured && precedent.to === m.to) {
      tags.push('reprend ' + le(m.captured) + ' en ' + m.to);
    } else {
      const libre = m.flags.includes('e') ? false : !defendue(avant, m.to, adv);
      tags.push('prend ' + le(m.captured) + (libre ? ' ' + nonDefendu(m.captured) : '') + ' en ' + m.to);
    }
  }
  if (m.promotion) tags.push('promotion en ' + NOM[m.promotion]);

  if (m.san.includes('#')) tags.push('échec et mat');
  else if (m.san.includes('+')) {
    const roi = trouverRoi(jeu, adv);
    tags.push(casesAttaquees(jeu, m.to).includes(roi) ? 'échec' : 'échec à la découverte');
  }

  if (m.san.includes('#')) return { san: m.san, fr: sanFr(m.san), tags };

  // Fourchette : la pièce jouée attaque au moins 2 cibles intéressantes
  // (le roi, une pièce plus chère qu'elle, ou une pièce non défendue).
  const cibles = [];
  for (const s of casesAttaquees(jeu, m.to)) {
    const p = jeu.get(s);
    if (!p || p.color !== adv || p.type === 'p') continue;
    if (p.type === 'k' || VALEUR[p.type] > VALEUR[m.piece] || !defendue(jeu, s, adv)) cibles.push(p.type);
  }
  const tagsPieceSure = risque(jeu, m.to) === 0 || m.san.includes('+');
  if (cibles.length >= 2 && tagsPieceSure) {
    cibles.sort((a, b) => VALEUR[b] - VALEUR[a]);
    tags.push('fourchette sur ' + le(cibles[0]) + ' et ' + le(cibles[1]));
  } else {
    // Menaces nouvelles créées par le coup (y compris les attaques à la découverte).
    const nouvelles = menacesNouvelles(avant, jeu, m.color).filter(x => x.sq !== m.to);
    if (nouvelles.length >= 2) tags.push('double attaque : ' + nouvelles.slice(0, 2).map(x => NOM[x.type] + ' en ' + x.sq).join(' et '));
    else if (nouvelles.length === 1) tags.push('menace ' + le(nouvelles[0].type) + ' en ' + nouvelles[0].sq);
  }

  // La pièce jouée peut être prise avec perte : on le signale.
  // (si le coup a pris une pièce au moins aussi chère, c'est un échange, pas une offre)
  const pris = m.captured ? VALEUR[m.captured] : 0;
  if (m.piece !== 'p' && m.piece !== 'k' && risque(jeu, m.to) - pris >= 1) tags.push('offre ' + le(m.piece));

  // Clouage / enfilade (seulement pour fou, tour, dame).
  const ligne = clouageOuEnfilade(jeu, m.to);
  if (ligne) tags.push(ligne);

  return { san: m.san, fr: sanFr(m.san), tags: trierTags(tags) };
}

// Les informations les plus parlantes d'abord (mat, prise, fourchette…).
const ORDRE_TAGS = ['échec et mat', 'fourchette', 'prend', 'reprend', 'offre', 'double attaque', 'cloue', 'enfilade', 'échec', 'promotion', 'menace', 'grand roque', 'petit roque'];
function trierTags(tags) {
  const rang = t => { const i = ORDRE_TAGS.findIndex(o => t.startsWith(o)); return i < 0 ? 99 : i; };
  return [...tags].sort((a, b) => rang(a) - rang(b));
}

// Pièces adverses (hors roi) que "couleur" peut gagner : non défendues, attaquées par
// moins cher, ou défendues seulement par le roi alors qu'on les attaque 2 fois.
function menaces(jeu, couleur) {
  const res = [];
  const adv = autre(couleur);
  for (const r of jeu.board()) for (const p of r) {
    if (!p || p.color !== adv || p.type === 'k') continue;
    const att = jeu.attackers(p.square, couleur);
    if (!att.length) continue;
    const nbAtt = att.length + rayonsX(jeu, p.square, att, couleur);
    const def = jeu.attackers(p.square, adv).map(s => jeu.get(s).type);
    const defHorsRoi = def.filter(t => t !== 'k').length;
    const moinsCher = Math.min(...att.map(s => VALEUR[jeu.get(s).type]));
    if ((defHorsRoi === 0 && (!def.includes('k') || nbAtt >= 2)) || moinsCher < VALEUR[p.type])
      res.push({ sq: p.square, type: p.type });
  }
  return res.sort((a, b) => VALEUR[b.type] - VALEUR[a.type]);
}
// « Batterie » : une pièce à longue portée cachée derrière un attaquant, sur la même
// ligne (ex. dame derrière un fou). Elle attaque aussi, en second.
function rayonsX(jeu, cible, attaquants, couleur) {
  let n = 0;
  for (const a of attaquants) {
    const dc = Math.sign(col(a) - col(cible)), dl = Math.sign(lig(a) - lig(cible));
    const diagonale = dc !== 0 && dl !== 0;
    if (jeu.get(a).type === 'n' || jeu.get(a).type === 'k') continue; // pas de batterie derrière eux
    for (let k = 1; k < 8; k++) {
      const s = caseDe(col(a) + dc * k, lig(a) + dl * k);
      if (!s) break;
      const q = jeu.get(s);
      if (!q) continue;
      if (q.color === couleur && (q.type === 'q' || q.type === (diagonale ? 'b' : 'r'))) n++;
      break;
    }
  }
  return n;
}
function menacesNouvelles(avant, apres, couleur) {
  const deja = new Set(menaces(avant, couleur).map(x => x.sq));
  return menaces(apres, couleur).filter(x => !deja.has(x.sq));
}

function trouverRoi(jeu, couleur) {
  for (const r of jeu.board()) for (const p of r) if (p && p.type === 'k' && p.color === couleur) return p.square;
  return null;
}

// Regarde chaque direction de la pièce : 1re pièce adverse touchée, puis la suivante derrière.
function clouageOuEnfilade(jeu, sq) {
  const p = jeu.get(sq);
  if (!p || !directions(p.type).length) return null;
  for (const [dc, dl] of directions(p.type)) {
    let premiere = null;
    for (let k = 1; k < 8; k++) {
      const s = caseDe(col(sq) + dc * k, lig(sq) + dl * k);
      if (!s) break;
      const q = jeu.get(s);
      if (!q) continue;
      if (q.color === p.color) break;
      if (!premiere) { premiere = q; continue; }
      // q = la pièce derrière "premiere"
      if (q.type === 'k' && premiere.type !== 'p') return 'cloue ' + le(premiere.type) + ' au roi';
      if (VALEUR[q.type] > VALEUR[premiere.type] && VALEUR[q.type] > VALEUR[p.type] && premiere.type !== 'p')
        return 'cloue ' + le(premiere.type) + ' sur ' + le(q.type);
      if ((premiere.type === 'k' || VALEUR[premiere.type] > VALEUR[p.type]) && q.type !== 'p' && VALEUR[q.type] >= 3)
        return 'enfilade : ' + le(premiere.type) + ' puis ' + le(q.type);
      break;
    }
  }
  return null;
}

// ---------- Une suite de coups (la "ligne" de Stockfish) ----------
// Renvoie un texte du genre : « 13. Txd7 (prend le cavalier en d7) Txd7 14. Td1 … »
export function decrireSuite(fen, pv, maxDemiCoups = 6, precedent = null) {
  const jeu = new Chess(fen);
  let texte = '';
  for (let i = 0; i < Math.min(pv.length, maxDemiCoups); i++) {
    const fenIci = jeu.fen();
    const [, trait, , , , num] = fenIci.split(' ');
    const d = decrireCoup(fenIci, pv[i], precedent);
    try { precedent = jeu.move(versCoup(pv[i])); } catch (e) { break; }
    if (trait === 'w') texte += num + '. ';
    else if (i === 0) texte += num + '… ';
    texte += d.fr + (d.tags.length ? ' (' + d.tags.join(', ') + ')' : '') + ' ';
  }
  return texte.trim();
}

// Numéro + coup en français, ex. « 13. Txd7 » ou « 13… Txd7 ».
export function coupNumerote(fen, uci) {
  const [, trait, , , , num] = fen.split(' ');
  const d = decrireCoup(fen, uci);
  return num + (trait === 'w' ? '. ' : '… ') + d.fr;
}

// ---------- Pourquoi le coup joué est moins bon ----------
// fenAvant : position avant ton coup ; uci : ton coup ; lignesApres : analyse après ton coup.
export function pourquoiMauvais(fenAvant, uci, lignesApres) {
  const phrases = [];
  const avant = new Chess(fenAvant);
  const apres = new Chess(fenAvant);
  apres.move(versCoup(uci));
  const moi = avant.turn();
  // Pièces que ton coup vient de laisser en danger.
  const dangerAvant = new Set(piecesEnDanger(avant, moi).map(p => p.sq));
  const joue = apres.history({ verbose: true }).at(-1);
  const valeurPrise = joue && joue.captured ? VALEUR[joue.captured] : 0;
  for (const p of piecesEnDanger(apres, moi)) {
    // Une pièce qui vient de prendre une pièce au moins aussi chère : c'est un échange, pas une erreur.
    if (p.sq === joue.to && valeurPrise >= VALEUR[p.type]) continue;
    if (!dangerAvant.has(p.sq)) {
      const defendueEncore = apres.attackers(p.sq, moi).length > 0;
      const e = FEMININ[p.type] ? 'e' : '';
      const fin = defendueEncore
        ? ' peut être pris' + e + ' par une pièce moins chère'
        : ' est attaqué' + e + ' et n\'est pas défendu' + e;
      phrases.push(le(p.type)[0].toUpperCase() + le(p.type).slice(1) + ' en ' + p.sq + fin + '.');
    }
  }
  const refut = lignesApres && lignesApres[0];
  if (refut && refut.pv && refut.pv.length) {
    const fenApres = apres.fen();
    const d = decrireCoup(fenApres, refut.pv[0], apres.history({ verbose: true }).at(-1));
    let s = 'L\'adversaire peut répondre ' + coupNumerote(fenApres, refut.pv[0]);
    if (d.tags.length) s += ' (' + d.tags.join(', ') + ')';
    s += '.';
    if (refut.score && refut.score.mat > 0) s += ' Il a alors un mat en ' + refut.score.mat + '.';
    phrases.push(s);
  }
  return phrases;
}
