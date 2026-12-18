// =====================================================================
// repertoire.js — La base des ouvertures pour l'entraînement
// ---------------------------------------------------------------------
// donnees/repertoire.json (fabriqué par outils/faire_repertoire.py depuis la
// base libre de Lichess) contient 121 ouvertures et 3 865 variantes nommées.
//
// Vocabulaire :
//  - une LIGNE = une variante nommée, avec ses coups depuis le début ;
//  - une FEUILLE = une ligne qui n'est le début d'aucune autre ligne de la même
//    ouverture : c'est une « variante complète » qu'on peut valider ;
//  - la THÉORIE à une position = les coups qui continuent au moins une ligne.
// =====================================================================
import { Chess } from '../lib/chess.js';

let base = null;
const cacheLignes = new Map(); // idx d'ouverture → lignes préparées

export async function chargerRepertoire() {
  if (!base) base = await (await fetch('donnees/repertoire.json')).json();
  return base;
}

// Nom d'affichage : famille en français + reste en anglais (noms usuels des variantes).
// « Slav Defense: Exchange Variation » → « Défense slave : Exchange Variation »
export function nomFr(nom) {
  const [famille, ...reste] = nom.split(': ');
  const fr = (base && base.nomsFr[famille]) || famille;
  return reste.length ? `${fr} : ${reste.join(': ')}` : fr;
}

// Les ouvertures pour une couleur : celles que cette couleur choisit, puis celles de l'adversaire.
export function ouverturesPour(couleur) {
  const toutes = base.ouvertures.map((o, idx) => ({ ...o, idx }));
  return { miennes: toutes.filter(o => o.camp === couleur), adverses: toutes.filter(o => o.camp !== couleur) };
}
export const ouvertureNo = idx => ({ ...base.ouvertures[idx], idx });

// Les lignes d'une ouverture, avec leurs coups en notation « uci » (e2e4) pour comparer facilement.
export function lignesDe(idx) {
  if (cacheLignes.has(idx)) return cacheLignes.get(idx);
  const lignes = [];
  for (const [i, eco, nom, coups] of base.lignes) {
    if (i !== idx) continue;
    const jeu = new Chess();
    const san = coups.split(' '), uci = [];
    try {
      for (const c of san) { const m = jeu.move(c); uci.push(m.from + m.to + (m.promotion || '')); }
    } catch (e) { continue; } // (ne devrait pas arriver : la base est vérifiée)
    lignes.push({ cle: coups, eco, nom, san, uci });
  }
  // Feuilles : pas le début d'une autre ligne.
  const cles = lignes.map(l => l.uci.join(' '));
  for (const l of lignes) {
    const moi = l.uci.join(' ') + ' ';
    l.feuille = !cles.some(c => c.startsWith(moi));
  }
  // Ordre des variantes « comme dans un livre » : à chaque embranchement, d'abord la
  // branche qui contient le plus de variantes (= la plus importante), puis les autres.
  const nbSous = new Map(); // début de coups → nombre de variantes complètes en dessous
  const feuilles = lignes.filter(l => l.feuille);
  for (const l of feuilles) for (let i = 1; i <= l.uci.length; i++) {
    const k = l.uci.slice(0, i).join(' ');
    nbSous.set(k, (nbSous.get(k) || 0) + 1);
  }
  feuilles.sort((a, b) => {
    for (let i = 0; i < Math.min(a.uci.length, b.uci.length); i++) {
      if (a.uci[i] === b.uci[i]) continue;
      const na = nbSous.get(a.uci.slice(0, i + 1).join(' ')), nb = nbSous.get(b.uci.slice(0, i + 1).join(' '));
      return nb - na || (a.uci[i] < b.uci[i] ? -1 : 1);
    }
    return a.uci.length - b.uci.length;
  });
  const res = { idx, lignes, feuilles };
  cacheLignes.set(idx, res);
  return res;
}

// Une ligne commence-t-elle par ces coups ?
export const commencePar = (ligne, coups) => coups.length <= ligne.uci.length && coups.every((c, i) => ligne.uci[i] === c);

// Les coups de théorie après « coups » : Map uci → { san, nb (feuilles en dessous), nom (ligne atteinte) }
export function suitesTheoriques(donnees, coups) {
  const suites = new Map();
  for (const l of donnees.feuilles) {
    if (l.uci.length <= coups.length || !commencePar(l, coups)) continue;
    const u = l.uci[coups.length];
    if (!suites.has(u)) suites.set(u, { uci: u, san: l.san[coups.length], nb: 0, nom: null });
    suites.get(u).nb++;
  }
  // Nom de la position atteinte par chaque coup (la ligne la plus longue qui y mène).
  for (const s of suites.values()) s.nom = nomPosition(donnees, [...coups, s.uci]);
  return [...suites.values()].sort((a, b) => b.nb - a.nb);
}

// Nom de la position après « coups » : la plus longue ligne nommée qui en est le début.
export function nomPosition(donnees, coups) {
  let meilleure = null;
  for (const l of donnees.lignes) {
    if (l.uci.length > coups.length || !l.uci.every((c, i) => coups[i] === c)) continue;
    if (!meilleure || l.uci.length > meilleure.uci.length) meilleure = l;
  }
  return meilleure ? meilleure.nom : null;
}

// Les feuilles qui commencent par « coups ».
export const feuillesAvec = (donnees, coups) => donnees.feuilles.filter(l => commencePar(l, coups));

// Ligne principale de l'ouverture (la plus courte de sa famille principale) : sert à l'aperçu.
export function lignePrincipale(idx) {
  const o = base.ouvertures[idx];
  const { lignes } = lignesDe(idx);
  const deLaFamille = lignes.filter(l => l.nom.split(':')[0] === o.nomEn);
  return (deLaFamille.length ? deLaFamille : lignes).reduce((a, b) => (b.uci.length < a.uci.length ? b : a));
}
