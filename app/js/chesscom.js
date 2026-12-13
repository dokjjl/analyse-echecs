// =====================================================================
// chesscom.js — Récupère tes parties via l'API publique de chess.com
// ---------------------------------------------------------------------
// 1) https://api.chess.com/pub/player/<pseudo>/games/archives
//    → la liste des mois où tu as joué (une adresse par mois)
// 2) pour chaque mois : la liste des parties de ce mois.
//
// ANTI-TRICHE : on ne garde QUE les parties terminées.
// Les archives de chess.com ne contiennent déjà que des parties finies,
// mais on revérifie quand même (résultat présent, pas de "*").
//
// Les mois passés ne changent plus : on les garde en mémoire et on ne
// les retélécharge jamais. Seul le mois en cours est remis à jour.
// =====================================================================
import { lire, ecrire } from './stockage.js';

const API = 'https://api.chess.com/pub/player/';

// Télécharge une adresse et renvoie le JSON (avec un message clair si ça rate).
async function telechargerJSON(url) {
  const rep = await fetch(url, { headers: { Accept: 'application/json' } });
  if (rep.status === 404) throw new Error('Pseudo introuvable sur chess.com');
  if (rep.status === 429) {
    // chess.com demande de ralentir : on attend 3 s puis on réessaie une fois.
    await new Promise(r => setTimeout(r, 3000));
    return telechargerJSON(url);
  }
  if (!rep.ok) throw new Error('chess.com ne répond pas (' + rep.status + ')');
  return rep.json();
}

// Une partie est-elle bien terminée ? (sinon on l'ignore)
function estTerminee(p) {
  if (!p || !p.pgn || !p.end_time) return false;
  if (!p.white || !p.black || !p.white.result || !p.black.result) return false;
  const resultat = (p.pgn.match(/\[Result "([^"]*)"\]/) || [])[1];
  return resultat === '1-0' || resultat === '0-1' || resultat === '1/2-1/2';
}

// On garde seulement ce qui sert à l'appli (ça prend moins de place).
function simplifier(p) {
  return {
    id: p.uuid || p.url,
    url: p.url,
    pgn: p.pgn,
    fin: p.end_time,              // date de fin (secondes depuis 1970)
    cadence: p.time_class,        // bullet, blitz, rapid, daily
    blanc: { nom: p.white.username, elo: p.white.rating, resultat: p.white.result },
    noir: { nom: p.black.username, elo: p.black.rating, resultat: p.black.result },
  };
}

// Fonction principale : renvoie TOUTES tes parties terminées (les plus récentes d'abord).
// "progres(fait, total)" est appelée après chaque mois pour la barre de progression.
export async function recupererParties(pseudo, progres = () => {}) {
  pseudo = pseudo.trim().toLowerCase();
  const { archives } = await telechargerJSON(API + encodeURIComponent(pseudo) + '/games/archives');
  const moisActuel = new Date().toISOString().slice(0, 7).replace('-', '/'); // ex. 2026/12
  let toutes = [];
  for (let i = 0; i < archives.length; i++) {
    const urlMois = archives[i];
    const mois = urlMois.slice(-7); // "2024/05"
    const cle = 'mois:' + pseudo + ':' + mois;
    let parties = await lire(cle);
    // On retélécharge si on n'a rien en mémoire, ou si c'est le mois en cours.
    if (!parties || mois >= moisActuel) {
      const donnees = await telechargerJSON(urlMois);
      parties = (donnees.games || [])
        .filter(p => (p.rules || 'chess') === 'chess') // pas les variantes (960, etc.)
        .filter(estTerminee)
        .map(simplifier);
      await ecrire(cle, parties);
    }
    toutes = toutes.concat(parties);
    progres(i + 1, archives.length);
  }
  toutes.sort((a, b) => b.fin - a.fin);
  await ecrire('dernier-pseudo', pseudo);
  return toutes;
}

// Relit les parties déjà en mémoire, sans internet (pour un démarrage instantané).
export async function partiesEnMemoire(pseudo) {
  pseudo = pseudo.trim().toLowerCase();
  const { clesAvec } = await import('./stockage.js');
  const cles = await clesAvec('mois:' + pseudo + ':');
  let toutes = [];
  for (const c of cles) toutes = toutes.concat((await lire(c)) || []);
  return toutes.sort((a, b) => b.fin - a.fin);
}
