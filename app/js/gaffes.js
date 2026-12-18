// =====================================================================
// gaffes.js — Tes gaffes, transformées en exercices
// ---------------------------------------------------------------------
// Après chaque analyse, on garde chaque gaffe que TU as faite (pas celles
// de l'adversaire) : la position juste avant, le coup joué, le meilleur coup.
// Dans la rubrique « Mes gaffes », tu rejoues la position.
//
// Révision espacée (comme des fiches de vocabulaire) :
//   - réussie → on la repropose plus tard : 1 jour, puis 3, puis 7 jours ;
//     après 3 réussites de suite elle est « apprise » ;
//   - ratée   → elle revient tout de suite dans la liste « à revoir ».
// =====================================================================
import { sanFr, coupNumerote } from './commentaires.js';
import { cleSure } from './compte.js';

const JOUR = 24 * 3600 * 1000;
const INTERVALLES = [0, 1, 3, 7]; // jours avant de revoir, selon la série de réussites

// Les gaffes (et, si demandé, erreurs et occasions manquées) du joueur "pseudo".
export function extraireGaffes(partie, resultat, pseudo, inclureErreurs = false) {
  const moi = partie.blanc.nom.toLowerCase() === pseudo ? 'w' : partie.noir.nom.toLowerCase() === pseudo ? 'b' : null;
  if (!moi || !resultat) return [];
  const types = inclureErreurs ? ['gaffe', 'erreur', 'occasion'] : ['gaffe'];
  const adv = moi === 'w' ? partie.noir : partie.blanc;
  const res = [];
  resultat.coups.forEach((c, i) => {
    if (c.couleur !== moi || !types.includes(c.classe)) return;
    const pos = resultat.positions[i];
    if (!pos || !pos.lignes || !pos.lignes.length) return;
    const fen = resultat.fens[i];
    res.push({
      id: cleSure(partie.id + '-' + i),
      partieId: partie.id, index: i, fen, couleur: moi,
      coupJoue: c.uci, sanJoue: sanFr(c.san), numero: coupNumerote(fen, c.uci),
      classe: c.classe, perte: c.perte,
      meilleur: pos.lignes[0].pv[0], lignes: pos.lignes,
      lignesApres: resultat.positions[i + 1] ? resultat.positions[i + 1].lignes : [],
      adversaire: adv.nom, eloAdversaire: adv.elo, monElo: moi === 'w' ? partie.blanc.elo : partie.noir.elo,
      datePartie: partie.fin, cadence: partie.cadence,
      // Suivi de l'entraînement
      essais: 0, reussites: 0, serie: 0, prochaine: 0, apprise: false, maj: Date.now(),
    });
  });
  return res;
}

// Garde les statistiques d'entraînement d'une gaffe déjà connue.
export function fusionner(ancienne, nouvelle) {
  if (!ancienne) return nouvelle;
  const { essais, reussites, serie, prochaine, apprise } = ancienne;
  return { ...nouvelle, essais, reussites, serie, prochaine, apprise, maj: Date.now() };
}

// À revoir maintenant ?
export const aRevoir = g => !g.apprise && (g.prochaine || 0) <= Date.now();

// Enregistre le résultat d'une tentative.
export function noterTentative(g, reussi) {
  g.essais = (g.essais || 0) + 1;
  if (reussi) {
    g.reussites = (g.reussites || 0) + 1;
    g.serie = (g.serie || 0) + 1;
    g.apprise = g.serie >= 3;
    g.prochaine = Date.now() + INTERVALLES[Math.min(g.serie, INTERVALLES.length - 1)] * JOUR;
  } else {
    g.serie = 0;
    g.apprise = false;
    g.prochaine = 0; // à revoir tout de suite
  }
  g.maj = Date.now();
  return g;
}

// Ordre d'entraînement : d'abord celles à revoir (les plus récentes d'abord),
// puis les autres.
export function trier(gaffes) {
  return [...gaffes].sort((a, b) => (aRevoir(b) - aRevoir(a)) || (b.datePartie - a.datePartie) || (a.index - b.index));
}
