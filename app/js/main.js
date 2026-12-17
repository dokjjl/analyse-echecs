// =====================================================================
// main.js — L'interface : écrans, échiquier, coach, graphe, bilan
// ---------------------------------------------------------------------
// Organisation du fichier :
//   1. Outils et réglages
//   2. Écran « Mes parties » (récupération, liste)
//   3. Écran « Bilan d'une partie » (échiquier, navigation, tes coups)
//   4. L'analyse (2 passes : rapide puis profondeur 22)
//   5. Affichage (coach, joueurs, barre d'éval, graphe, bande des coups)
//   6. Feuilles du bas : Bilan, Détails, Réglages
//   7. « Demander à Claude », démarrage
// =====================================================================
import { Chess } from '../lib/chess.js';
import { Chessground } from '../lib/chessground.js';
import { lire, ecrire, effacerAvec, clesAvec, supprimer } from './stockage.js';
import { recupererParties, partiesEnMemoire } from './chesscom.js';
import { Moteur } from './moteur.js';
import { chargerOuvertures, ouverture } from './ouvertures.js';
import { CLASSES, MAUVAIS, analyserPartie, evaluerPosition, classerCoup, chancesGain, inverser, scoreBlanc, uciDe } from './analyse.js';
import { decrireCoup, decrireSuite, coupNumerote, pourquoiMauvais, sanFr, versCoup } from './commentaires.js';
import { iconeClasse, badgeCase, iconeCadence } from './icones.js';
import { dessinerGraphe } from './graphe.js';
import { jouerSon, sonDuCoup, activerSons, sonsMemeEnSilencieux } from './sons.js';

const $ = id => document.getElementById(id);
const moteur = new Moteur();
window.__moteur = moteur; // pour les tests
moteur.surRedemarrage = () => toast('Stockfish s\'était bloqué : relancé automatiquement.', 3000);

// =====================================================================
// 1. OUTILS ET RÉGLAGES
// =====================================================================
const reglages = { profondeur: 22, cloud: true, tables: true, sons: true, silencieux: false, pieces: 'maestro' };
try { Object.assign(reglages, JSON.parse(localStorage.getItem('reglages') || '{}')); } catch (e) {}
function sauverReglages() { try { localStorage.setItem('reglages', JSON.stringify(reglages)); } catch (e) {} }
activerSons(reglages.sons);
sonsMemeEnSilencieux(reglages.silencieux);
$('css-pieces').href = `pieces/${reglages.pieces}.css`;

const nf1 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'always' });
const echapper = t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Score vu par les Blancs → texte : « +1,35 », « M3 », « −M2 »
function texteScore(s, court = false) {
  if (!s) return '';
  if (s.mat !== undefined) {
    if (s.mat === 0) return 'Mat';
    return (s.mat > 0 ? 'M' : '−M') + Math.abs(s.mat);
  }
  const v = s.cp / 100;
  if (court) return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1).replace('.', ',');
  return nf2.format(v).replace('-', '−');
}
// Score vu par le joueur au trait → vu par les Blancs.
const versBlanc = (s, fen) => (fen.split(' ')[1] === 'b' ? inverser(s) : s);

function toast(html, duree = 4000) {
  const t = $('toast');
  t.innerHTML = html;
  t.hidden = false;
  clearTimeout(toast.minuteur);
  toast.minuteur = setTimeout(() => { t.hidden = true; }, duree);
}

// =====================================================================
// 2. ÉCRAN « MES PARTIES »
// =====================================================================
let pseudo = '';
let toutesParties = [];
let resumes = {};            // id → { w, b } : précisions des parties déjà analysées
let filtreCadence = '', filtreTexte = '', nbAffichees = 40;

$('form-pseudo').addEventListener('submit', async e => {
  e.preventDefault();
  pseudo = $('pseudo').value.trim().toLowerCase();
  if (!pseudo) return;
  $('pseudo').blur();
  $('etat-recup').textContent = 'Connexion à chess.com…';
  $('barre-recup').hidden = false;
  try {
    toutesParties = await recupererParties(pseudo, (fait, total) => {
      $('etat-recup').textContent = `Récupération : mois ${fait} / ${total}`;
      $('barre-recup').firstElementChild.style.width = (100 * fait / total) + '%';
    });
    $('etat-recup').textContent = `${toutesParties.length} parties terminées.`;
  } catch (err) {
    $('etat-recup').textContent = 'Échec : ' + err.message;
    toutesParties = await partiesEnMemoire(pseudo);
  }
  $('barre-recup').hidden = true;
  nbAffichees = 40;
  afficherListe();
});

for (const b of $('filtres').querySelectorAll('button')) {
  b.addEventListener('click', () => {
    filtreCadence = b.dataset.cadence;
    for (const x of $('filtres').querySelectorAll('button')) x.classList.toggle('actif', x === b);
    nbAffichees = 40;
    afficherListe();
  });
}
$('recherche').addEventListener('input', () => { filtreTexte = $('recherche').value.trim().toLowerCase(); nbAffichees = 40; afficherListe(); });
$('plus').addEventListener('click', () => { nbAffichees += 40; afficherListe(); });

// Résultat vu par toi : 'gagne' / 'perdu' / 'nulle'
function monResultat(p) {
  const moi = p.blanc.nom.toLowerCase() === pseudo ? p.blanc : p.noir;
  if (moi.resultat === 'win') return 'gagne';
  if (['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'].includes(moi.resultat)) return 'nulle';
  return 'perdu';
}
const scoreDe = r => (r === 'win' ? '1' : ['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'].includes(r) ? '½' : '0');

// Une ligne de l'historique : cadence, joueurs, score, précision, date.
function ligneHistorique(p) {
  const r = monResultat(p);
  const jeSuisBlanc = p.blanc.nom.toLowerCase() === pseudo;
  const res = resumes[p.id];
  const date = new Date(p.fin * 1000).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' });
  const nbCoups = Math.ceil(((p.pgn.split('\n\n')[1] || '').match(/\d+\./g) || []).length);
  return `<li><button class="ligne-partie" data-id="${echapper(p.id)}">
    ${iconeCadence(p.cadence)}
    <span class="joueurs">
      <span><i class="b"></i><b>${echapper(p.blanc.nom)}</b> <small>(${echapper(p.blanc.elo)})</small></span>
      <span><i class="n"></i><b>${echapper(p.noir.nom)}</b> <small>(${echapper(p.noir.elo)})</small></span>
    </span>
    <span class="score"><span>${scoreDe(p.blanc.resultat)}</span><span>${scoreDe(p.noir.resultat)}</span>
      <span class="signe ${r}">${{ gagne: '+', perdu: '−', nulle: '=' }[r]}</span></span>
    <span class="cote-droit">
      ${res ? `<span class="prec">${nf1.format(jeSuisBlanc ? res.w : res.b)} %</span>` : ''}
      <span>${nbCoups} c.</span><span>${date}</span>
    </span>
  </button></li>`;
}

function afficherListe() {
  const liste = toutesParties.filter(p =>
    (!filtreCadence || p.cadence === filtreCadence) &&
    (!filtreTexte || (p.blanc.nom + ' ' + p.noir.nom).toLowerCase().includes(filtreTexte)));
  $('filtres').hidden = $('recherche').hidden = toutesParties.length === 0;
  $('liste-parties').innerHTML = liste.slice(0, nbAffichees).map(ligneHistorique).join('');
  $('plus').hidden = liste.length <= nbAffichees;
}

$('liste-parties').addEventListener('click', e => {
  const b = e.target.closest('button[data-id]');
  if (!b) return;
  const p = toutesParties.find(x => String(x.id) === b.dataset.id);
  if (p) ouvrirPartie(p);
});

// ---------- Place occupée : on garde les 50 analyses les plus récentes ----------
const MAX_ANALYSES = 50;
async function faireLeMenage() {
  const liste = [];
  for (const cle of await clesAvec('analyse:')) {
    const a = await lire(cle);
    liste.push({ cle, id: cle.slice('analyse:'.length), date: (a && a.date) || 0 });
  }
  liste.sort((x, y) => y.date - x.date);
  for (const d of liste.slice(MAX_ANALYSES)) { await supprimer(d.cle); delete resumes[d.id]; }
  await ecrire('resumes', resumes);
}

// =====================================================================
// 3. ÉCRAN « BILAN D'UNE PARTIE »
// =====================================================================
let partie = null;           // partie ouverte
let historique = [];         // coups de la partie (chess.js, détaillés)
let fens = [];               // fens[i] = position après i demi-coups
let resultat = null;         // analyse (ou null)
let ply = 0;                 // position affichée
let variante = null;         // tes coups à toi : { base, coups: [...] }
let orientation = 'white';
let cg = null;               // l'échiquier
let numeroAnalyse = 0, analyseAnnulee = false;
let progres = null;          // { texte, pct } pendant l'analyse

async function ouvrirPartie(p) {
  partie = p;
  const jeu = new Chess();
  jeu.loadPgn(p.pgn);
  historique = jeu.history({ verbose: true });
  fens = historique.length ? [historique[0].before, ...historique.map(m => m.after)] : [jeu.fen()];
  variante = null;
  orientation = p.noir.nom.toLowerCase() === pseudo ? 'black' : 'white';
  ply = 0;
  progres = null;
  $('accueil').hidden = true;
  $('partie').hidden = false;
  document.documentElement.classList.add('fixe'); // la page ne défile plus
  window.scrollTo(0, 0);
  $('titre-partie').textContent = `${p.blanc.nom} – ${p.noir.nom}`;
  if (!cg) creerEchiquier();
  ajusterTaille();
  resultat = null;
  rafraichir();
  resultat = await lire('analyse:' + p.id);
  rafraichir();
  // Pas d'analyse, ou analyse moins profonde que le réglage (et reprenable) : on lance.
  if (!resultat || (resultat.brut && resultat.profondeur < reglages.profondeur)) lancerAnalyse();
}

$('retour').addEventListener('click', () => {
  arreterAnalyse();
  $('partie').hidden = true;
  $('accueil').hidden = false;
  document.documentElement.classList.remove('fixe');
  afficherListe();
});
$('tourner').addEventListener('click', () => { orientation = orientation === 'white' ? 'black' : 'white'; rafraichir(); });

// ---------- Navigation ----------
$('nav-debut').addEventListener('click', () => (apercu ? allerDansLigne(0) : allerA(0)));
$('nav-prec').addEventListener('click', () => (apercu ? allerDansLigne(apercu.pos - 1) : variante ? reculerVariante() : allerA(ply - 1)));
$('nav-suiv').addEventListener('click', () => (apercu ? allerDansLigne(apercu.pos + 1, true) : allerA(ply + 1, true)));
$('nav-fin').addEventListener('click', () => (apercu ? allerDansLigne(apercu.coups.length) : allerA(fens.length - 1)));
$('btn-bilan').addEventListener('click', ouvrirBilan);
document.addEventListener('keydown', e => {
  if ($('partie').hidden || e.target.tagName === 'INPUT' || !$('voile').hidden) return;
  if (e.key === 'ArrowLeft') $('nav-prec').click();
  if (e.key === 'ArrowRight') $('nav-suiv').click();
  if (e.key === 'ArrowUp') $('nav-debut').click();
  if (e.key === 'ArrowDown') $('nav-fin').click();
  if (e.key === 'Escape' && apercu) quitterLigne();
});

// avecSon : on joue le bruit du coup quand on avance d'un seul coup.
function allerA(n, avecSon = false) {
  const avant = ply;
  variante = null;
  apercu = null;
  ply = Math.max(0, Math.min(fens.length - 1, n));
  if (avecSon && ply === avant + 1) sonDuCoup(historique[ply - 1]);
  rafraichir();
}

// ---------- L'échiquier ----------
function creerEchiquier() {
  cg = Chessground($('plateau'), {
    coordinates: true,
    animation: { enabled: true, duration: 170 },
    highlight: { lastMove: true, check: true },
    movable: { free: false, showDests: true, events: { after: quandJeJoue } },
    draggable: { enabled: true, showGhost: true, distance: 3, autoDistance: true },
    selectable: { enabled: true },
    premovable: { enabled: false },
    drawable: {
      enabled: true, visible: true,
      brushes: {
        // Flèches semi-transparentes, épaisses, comme sur les sites d'échecs habituels
        meilleur: { key: 'mb', color: '#81b64c', opacity: 0.85, lineWidth: 13 },
        joue:     { key: 'mj', color: '#fa412d', opacity: 0.55, lineWidth: 11 },
        green:    { key: 'g', color: '#81b64c', opacity: 0.85, lineWidth: 13 },
        red:      { key: 'r', color: '#fa412d', opacity: 0.8, lineWidth: 13 },
        blue:     { key: 'b', color: '#52a8e8', opacity: 0.8, lineWidth: 13 },
        yellow:   { key: 'y', color: '#ffaa00', opacity: 0.8, lineWidth: 13 },
      },
    },
  });
}

// Taille de l'échiquier et du coach : tout doit tenir dans l'écran, sans défiler.
// On mesure ce qui a une hauteur fixe (barres, joueurs, graphe…), puis on partage
// le reste entre l'échiquier (prioritaire) et le coach.
const hauteur = el => {
  if (!el) return 0;
  const st = getComputedStyle(el);
  return el.getBoundingClientRect().height + parseFloat(st.marginTop) + parseFloat(st.marginBottom);
};
const COACH_MIN = 104, COACH_MAX = 176;
function ajusterTaille() {
  if ($('partie').hidden) return;
  const col = document.querySelector('.colonne-jeu');
  const largeur = col.clientWidth - 16 - 12; // barre d'éval + marges
  const fixes = hauteur(document.querySelector('.barre-partie')) + hauteur($('joueur-haut')) + hauteur($('joueur-bas')) +
    hauteur($('graphe')) + hauteur($('bande-coups')) + hauteur(document.querySelector('.barre-bas')) + 8 /* marges du coach */ + 4;
  const dispo = window.innerHeight - fixes;
  // L'échiquier prend toute la largeur si possible, en laissant au moins COACH_MIN au coach.
  let taille = Math.min(largeur, dispo - COACH_MIN, 720);
  taille = Math.max(200, Math.floor(taille / 8) * 8);
  const coach = Math.max(COACH_MIN - 20, Math.min(COACH_MAX, dispo - taille));
  appliquerTailles(taille, coach);
  // Vérification : si ça dépasse encore (marges imprévues), on réduit l'échiquier d'autant.
  const p = $('partie');
  const depasse = p.scrollHeight - p.clientHeight;
  if (depasse > 0 && window.innerWidth < 1000) appliquerTailles(Math.max(200, taille - Math.ceil(depasse / 8) * 8), coach);
  if (cg) cg.redrawAll();
}
function appliquerTailles(taille, coach) {
  document.documentElement.style.setProperty('--taille', taille + 'px');
  document.documentElement.style.setProperty('--coach', coach + 'px');
  // Nombre de lignes d'explication qui tiennent dans le coach (0 = petit écran : on la cache,
  // elle reste dans « Détails »).
  const lignes = Math.max(0, Math.floor((coach - 108) / 18));
  document.documentElement.style.setProperty('--lignes', String(Math.max(1, lignes)));
  document.documentElement.classList.toggle('coach-compact', lignes === 0);
}
window.addEventListener('resize', () => { ajusterTaille(); rafraichir(); });

const fenActuelle = () => {
  if (apercu) return apercu.pos ? apercu.coups[apercu.pos - 1].fen : apercu.fenDepart;
  return variante && variante.coups.length ? variante.coups.at(-1).fen : fens[ply];
};

// ---------- Voir une ligne de Stockfish sur l'échiquier ----------
// apercu = { fenDepart, coups:[{uci, fr, san, fen, from, to, captured}], pos, titre, score, retour }
// pos = nombre de coups de la ligne déjà joués sur l'échiquier (0 = position de départ).
// Les flèches ◀ ▶ parcourent la ligne ; « Revenir » remet la partie comme avant.
let apercu = null;
function voirLigne(fen, pv, titre, scoreBlancLigne) {
  const jeu = new Chess(fen);
  const coups = [];
  for (const uci of pv) {
    let m;
    try { m = jeu.move(versCoup(uci)); } catch (e) { break; }
    coups.push({ uci, fr: sanFr(m.san), san: m.san, fen: jeu.fen(), from: m.from, to: m.to, captured: m.captured || null, avant: m.before });
  }
  apercu = { fenDepart: fen, coups, pos: 0, titre, score: scoreBlancLigne, retour: { ply, variante } };
  fermerFeuille();
  rafraichir();
}
function allerDansLigne(n, avecSon = false) {
  const avant = apercu.pos;
  apercu.pos = Math.max(0, Math.min(apercu.coups.length, n));
  if (avecSon && apercu.pos === avant + 1) sonDuCoup(apercu.coups[apercu.pos - 1]);
  rafraichir();
}
function quitterLigne() {
  ply = apercu.retour.ply;
  variante = apercu.retour.variante;
  apercu = null;
  rafraichir();
}

function coupsLegaux(fen) {
  const dests = new Map();
  for (const m of new Chess(fen).moves({ verbose: true })) {
    if (!dests.has(m.from)) dests.set(m.from, []);
    dests.get(m.from).push(m.to);
  }
  return dests;
}

// ---------- Tu joues un coup sur l'échiquier ----------
async function quandJeJoue(orig, dest) {
  const fenAvant = fenActuelle();
  if (apercu) { ply = apercu.retour.ply; variante = { base: ply, coups: [] }; apercu = null; }
  const jeu = new Chess(fenAvant);
  const piece = jeu.get(orig);
  const promo = piece && piece.type === 'p' && (dest[1] === '8' || dest[1] === '1') ? 'q' : undefined;
  const m = jeu.move({ from: orig, to: dest, promotion: promo });
  sonDuCoup(m);
  const uci = uciDe(m);
  // C'est le coup de la partie ? On avance simplement.
  if (!variante && ply < fens.length - 1 && uciDe(historique[ply]) === uci) { allerA(ply + 1); return; }
  if (!variante) variante = { base: ply, coups: [] };
  const coup = { uci, fr: sanFr(m.san), san: m.san, fenAvant, fen: jeu.fen(), from: m.from, to: m.to,
                 captured: m.captured || null, enCours: true, precedent: variante.coups.at(-1) || historique[ply - 1] || null };
  variante.coups.push(coup);
  rafraichir();
  await analyserCoupVariante(coup);
}

function reculerVariante() {
  variante.coups.pop();
  if (!variante.coups.length) variante = null;
  rafraichir();
}

// Stockfish note ton coup avec la même méthode que pour la partie.
async function analyserCoupVariante(coup) {
  await moteur.demarrer();
  const ctx = { moteur, profondeur: reglages.profondeur, cloud: reglages.cloud, tables: reglages.tables, prioritaire: true };
  try {
    const avant = await evaluerPosition(coup.fenAvant, coup.uci, ctx);
    const apres = await evaluerPosition(coup.fen, null, ctx);
    const camp = coup.fenAvant.split(' ')[1];
    const elo = camp === 'w' ? partie.blanc.elo : partie.noir.elo;
    Object.assign(coup, classerCoup({ fenAvant: coup.fenAvant, uci: coup.uci, lignes: avant.lignes, joue: avant.joue, elo, theorie: false }));
    coup.lignesAvant = avant.lignes;
    coup.lignesApres = apres.lignes;
    coup.joue = avant.joue;
    coup.evalBlanc = apres.source === 'fin' ? scoreBlanc(apres, coup.fen) : versBlanc(apres.lignes[0].score, coup.fen);
  } catch (e) { coup.erreur = true; }
  coup.enCours = false;
  rafraichir();
}

// =====================================================================
// 4. L'ANALYSE (passe rapide, puis affinage à la profondeur choisie)
// =====================================================================
let verrouEcran = null;
const PROFONDEUR_RAPIDE = 12;

async function lancerAnalyse() {
  const numero = ++numeroAnalyse;
  const annule = () => analyseAnnulee || numero !== numeroAnalyse;
  analyseAnnulee = false;
  progres = { texte: 'Démarrage de Stockfish…', pct: 0 };
  rafraichir();
  try { verrouEcran = await navigator.wakeLock.request('screen'); } catch (e) {}
  const p = partie;
  // Si plus rien n'avance pendant 60 s (écran visible), on relance l'analyse tout
  // seul, exactement comme si tu revenais à la liste et rouvrais la partie.
  dernierProgres = Date.now();
  clearInterval(lancerAnalyse.garde);
  lancerAnalyse.garde = setInterval(() => {
    if (numero !== numeroAnalyse) { clearInterval(lancerAnalyse.garde); return; }
    if (document.hidden) { dernierProgres = Date.now(); return; }
    if (Date.now() - dernierProgres > 60000) {
      clearInterval(lancerAnalyse.garde);
      console.warn('Analyse bloquée : relance automatique');
      arreterAnalyse();
      moteur.redemarrer('analyse bloquée');
      lancerAnalyse();
    }
  }, 5000);
  try {
    await moteur.demarrer();
    const cible = reglages.profondeur;
    // Passe 1 : rapide (tout le bilan en quelques secondes)
    if (!resultat || !resultat.brut) {
      resultat = await analyserPartie(p, {
        moteur, profondeur: Math.min(PROFONDEUR_RAPIDE, cible), cloud: reglages.cloud, tables: reglages.tables, annule,
        progres: suiviProgres('Analyse rapide'),
      });
      if (annule()) return;
      await sauverAnalyse(p, resultat);
      rafraichir();
    }
    // Passe 2 : affinage, l'écran se met à jour au fur et à mesure
    if (resultat.profondeur < cible) {
      let dernierAffichage = 0, derniereSauvegarde = performance.now();
      const fin = await analyserPartie(p, {
        moteur, profondeur: cible, cloud: false, tables: reglages.tables, annule,
        evalsDepart: resultat.brut,
        progres: suiviProgres(`Affinage (profondeur ${cible})`),
        surMiseAJour: r => {
          if (annule()) return;
          r.profondeur = resultat.profondeur;
          resultat = r;
          if (performance.now() - dernierAffichage > 1500) { dernierAffichage = performance.now(); rafraichir(); }
          if (performance.now() - derniereSauvegarde > 10000) { derniereSauvegarde = performance.now(); sauverAnalyse(p, r); }
        },
      });
      if (annule()) return;
      resultat = fin;
      await sauverAnalyse(p, fin);
    }
    progres = null;
    clearInterval(lancerAnalyse.garde);
    rafraichir();
  } catch (e) {
    if (numero === numeroAnalyse) {
      progres = null;
      if (e.message !== 'annulé') toast('Analyse interrompue : ' + echapper(e.message));
      rafraichir();
    }
  } finally {
    try { if (verrouEcran) await verrouEcran.release(); } catch (e) {}
  }
}

let dernierProgres = Date.now();
function suiviProgres(libelle) {
  const debut = performance.now();
  return (fait, total) => {
    dernierProgres = Date.now();
    const s = (performance.now() - debut) / 1000;
    const reste = fait > 2 ? Math.round(s / fait * (total - fait)) : null;
    progres = { texte: `${libelle} : ${fait}/${total}` + (reste ? ` · ≈ ${reste < 60 ? reste + ' s' : Math.round(reste / 60) + ' min'}` : ''), pct: 100 * fait / total };
    const barre = document.querySelector('.coach-progres div');
    const txt = document.querySelector('.coach-etat');
    if (barre) barre.style.width = progres.pct + '%';
    if (txt) txt.textContent = progres.texte;
  };
}

function arreterAnalyse() {
  clearInterval(lancerAnalyse.garde);
  analyseAnnulee = true;
  numeroAnalyse++;
  moteur.toutArreter();
  progres = null;
}

async function sauverAnalyse(p, res) {
  await ecrire('analyse:' + p.id, res);
  resumes[p.id] = { w: res.resume.w.precision, b: res.resume.b.precision };
  await ecrire('resumes', resumes);
}

// =====================================================================
// 5. AFFICHAGE
// =====================================================================
// Toutes les infos sur le coup n° i de la partie (i = 0 : 1er demi-coup).
function infosCoup(i) {
  const m = historique[i];
  const base = { uci: uciDe(m), fr: sanFr(m.san), san: m.san, from: m.from, to: m.to, fenAvant: fens[i], fen: fens[i + 1], index: i, precedent: historique[i - 1] || null };
  if (!resultat) return base;
  return { ...base, ...resultat.coups[i], lignesAvant: resultat.positions[i].lignes, lignesApres: resultat.positions[i + 1].lignes };
}
const coupAffiche = () => (variante && variante.coups.length ? variante.coups.at(-1) : (ply > 0 ? infosCoup(ply - 1) : null));

function rafraichir() {
  if (!partie || !cg) return;
  // Recalcule les tailles juste après l'affichage (le contenu peut changer de hauteur).
  if (!rafraichir.ajustement) rafraichir.ajustement = requestAnimationFrame(() => { rafraichir.ajustement = 0; ajusterTaille(); });
  if (apercu) { rafraichirLigne(); return; }
  const fen = fenActuelle();
  const jeu = new Chess(fen);
  const c = coupAffiche();
  const trait = jeu.turn() === 'w' ? 'white' : 'black';
  cg.set({
    fen, orientation, turnColor: trait, check: jeu.inCheck(),
    lastMove: c ? [c.from, c.to] : undefined,
    movable: { color: trait, dests: coupsLegaux(fen) },
  });
  cg.setAutoShapes(formes(c));
  afficherJoueurs();
  afficherBarreEval();
  afficherCoach(c);
  afficherGraphe();
  afficherBandeCoups();
  if (getComputedStyle($('panneau-droit')).display !== 'none') $('panneau-droit').innerHTML = htmlBilan();
}

// Affichage quand on regarde une ligne de Stockfish.
function rafraichirLigne() {
  const a = apercu;
  const fen = fenActuelle();
  const jeu = new Chess(fen);
  const dernier = a.pos ? a.coups[a.pos - 1] : null;
  const prochain = a.coups[a.pos];
  const trait = jeu.turn() === 'w' ? 'white' : 'black';
  cg.set({
    fen, orientation, turnColor: trait, check: jeu.inCheck(),
    lastMove: dernier ? [dernier.from, dernier.to] : undefined,
    movable: { color: trait, dests: coupsLegaux(fen) },
  });
  // Flèche bleue : le prochain coup de la ligne.
  cg.setAutoShapes(prochain ? [{ orig: prochain.from, dest: prochain.to, brush: 'blue' }] : []);
  afficherJoueurs();
  // Barre d'évaluation : le score de la ligne.
  const pct = a.score ? chancesGain(a.score) : 50;
  $('eval-blanc').style.height = pct + '%';
  $('eval-texte').textContent = a.score ? texteScore(a.score, true).replace('+', '') : '';
  // Coach : la ligne, le coup affiché en gras, et ce que fait ce coup.
  const morceaux = a.coups.map((m, k) => {
    const [, t, , , , num] = (k === 0 ? a.fenDepart : a.coups[k - 1].fen).split(' ');
    const n = t === 'w' ? num + '. ' : (k === 0 ? num + '… ' : '');
    return k === a.pos - 1 ? `<b style="color:#fff">${echapper(n + m.fr)}</b>` : echapper(n + m.fr);
  }).join(' ');
  const d = dernier ? decrireCoup(a.coups[a.pos - 2] ? a.coups[a.pos - 2].fen : a.fenDepart, dernier.uci, a.pos >= 2 ? a.coups[a.pos - 2] : null) : null;
  $('coach').innerHTML =
    `<div class="coach-tete"><span class="coach-titre">${echapper(a.titre)}</span>${a.score ? `<span class="puce-eval ${chancesGain(a.score) < 50 ? 'noir' : ''}">${texteScore(a.score, true)}</span>` : ''}</div>` +
    `<div class="coach-ligne">${dernier ? `Coup ${a.pos}/${a.coups.length} : <b>${echapper(dernier.fr)}</b>${d && d.tags.length ? ' — ' + echapper(d.tags.slice(0, 2).join(', ')) : ''}` : 'Touche ▶ pour jouer la ligne coup par coup.'}</div>` +
    `<div class="coach-texte">${morceaux}</div>` +
    `<div class="coach-actions"><button class="vert" data-action="quitter-ligne">↩ Revenir à la partie</button></div>`;
  // Bande des coups : ceux de la ligne (touche-les pour y aller).
  const z = $('bande-coups');
  z.innerHTML = a.coups.map((m, k) => `<button class="coup variante${k === a.pos - 1 ? ' courant' : ''}" data-ligne="${k + 1}">${echapper(m.fr)}</button>`).join('');
  const cur = z.querySelector('.courant');
  z.scrollLeft = cur ? cur.offsetLeft - z.clientWidth / 2 + cur.clientWidth / 2 : 0;
}

// Flèche verte du meilleur coup + pastille du type de coup sur la case d'arrivée.
function formes(c) {
  const f = [];
  if (!c || !c.classe) return f;
  f.push({ orig: c.to, customSvg: { html: badgeCase(c.classe) } });
  const meilleur = c.lignesAvant && c.lignesAvant[0] && c.lignesAvant[0].pv[0];
  if (meilleur && meilleur !== c.uci && !['theorie', 'meilleur', 'brillant', 'tresbon'].includes(c.classe)) {
    f.push({ orig: meilleur.slice(0, 2), dest: meilleur.slice(2, 4), brush: 'meilleur' });
  }
  return f;
}

function afficherJoueurs() {
  const carte = (camp) => {
    const j = camp === 'w' ? partie.blanc : partie.noir;
    const prec = resultat ? `<span class="prec">${nf1.format(resultat.resume[camp].precision)}</span>` : '';
    return `<span class="avatar ${camp === 'w' ? 'b' : 'n'}">${echapper(j.nom[0].toUpperCase())}</span>` +
      `<span class="nom">${echapper(j.nom)}</span><span class="elo">(${echapper(j.elo)})</span>${prec}`;
  };
  $('joueur-haut').innerHTML = carte(orientation === 'white' ? 'b' : 'w');
  $('joueur-bas').innerHTML = carte(orientation === 'white' ? 'w' : 'b');
}

// Score affiché (vu des Blancs) pour la position à l'écran.
function scoreActuel() {
  if (variante && variante.coups.length) return variante.coups.at(-1).evalBlanc || null;
  return resultat ? resultat.evalBlanc[ply] : null;
}

function afficherBarreEval() {
  const s = scoreActuel();
  const pct = s ? chancesGain(s) : 50;
  $('eval-blanc').style.height = pct + '%';
  $('barre-eval').classList.toggle('retournee', orientation === 'black');
  const t = $('eval-texte');
  t.textContent = s ? texteScore(s, true).replace('+', '') : '';
  // Le chiffre s'écrit du côté de celui qui a l'avantage.
  const blancAvantage = pct >= 50;
  const enBas = blancAvantage === (orientation === 'white');
  t.style.top = enBas ? 'auto' : '3px';
  t.style.bottom = enBas ? '3px' : 'auto';
  t.style.color = blancAvantage ? '#262421' : '#f0efeb';
}

// Phrase du coach selon le type de coup.
const PHRASES = {
  brillant: 'est brillant', tresbon: 'est un très bon coup', meilleur: 'est le meilleur coup',
  excellent: 'est excellent', bon: 'est un bon coup', theorie: 'est un coup de théorie',
  imprecision: 'est une imprécision', erreur: 'est une erreur', occasion: 'est une occasion manquée', gaffe: 'est une gaffe',
};

function afficherCoach(c) {
  const z = $('coach');
  const barre = progres ? `<div class="coach-progres"><div style="width:${progres.pct}%"></div></div>` : '';
  const etat = progres ? `<div class="coach-texte coach-etat">${echapper(progres.texte)}</div>` : '';

  // Position de départ : petit résumé de la partie.
  if (!c) {
    const r = resultat && resultat.resume;
    z.innerHTML = `<div class="coach-tete"><span class="coach-titre">Bilan de la partie</span></div>` +
      (r ? `<div class="coach-ligne">Précision : <b>${nf1.format(r.w.precision)}</b> (Blancs) · <b>${nf1.format(r.b.precision)}</b> (Noirs)</div>`
         : `<div class="coach-ligne">Analyse en préparation…</div>`) +
      (etat || `<div class="coach-texte">Touche ▶ pour revoir chaque coup. Déplace une pièce pour tester tes idées.</div>`) +
      `<div class="coach-actions">${resultat ? '<button class="vert" data-action="commencer">Commencer</button><button class="gris" data-action="bilan">Bilan complet</button>' : ''}</div>` + barre;
    return;
  }
  const num = coupNumerote(c.fenAvant, c.uci);
  if (c.enCours || !c.classe) {
    z.innerHTML = `<div class="coach-tete"><span class="coach-titre">${echapper(num)}</span></div>` +
      `<div class="coach-ligne">${c.enCours ? 'Stockfish réfléchit à ton coup…' : 'Pas encore analysé.'}</div>` + etat +
      (variante ? '<div class="coach-actions"><button class="gris" data-action="revenir">↩ Revenir à la partie</button></div>' : '') + barre;
    return;
  }
  const s = c.evalBlanc || (resultat && !variante ? resultat.evalBlanc[ply] : null);
  const pucheEval = s ? `<span class="puce-eval ${chancesGain(s) < 50 ? 'noir' : ''}">${texteScore(s, true)}</span>` : '';
  let ligne2 = '', texte = '';
  const meilleur = c.lignesAvant && c.lignesAvant[0];
  const estMeilleur = !meilleur || meilleur.pv[0] === c.uci || ['meilleur', 'brillant', 'tresbon', 'theorie'].includes(c.classe);
  if (!estMeilleur) {
    const d = decrireCoup(c.fenAvant, meilleur.pv[0], c.precedent);
    ligne2 = `Meilleur : <b>${echapper(d.fr)}</b>${d.tags.length ? ' — ' + echapper(d.tags[0]) : ''}`;
    texte = MAUVAIS.includes(c.classe) ? pourquoiMauvais(c.fenAvant, c.uci, c.lignesApres).join(' ') : `Perte : ${nf1.format(c.perte)} % de chances de gain.`;
  } else {
    const tags = decrireCoup(c.fenAvant, c.uci, c.precedent).tags;
    ligne2 = tags.length ? echapper(tags.join(' · ')) : (c.classe === 'theorie' ? 'Coup connu des ouvertures.' : 'Rien à redire.');
    texte = { brillant: 'Sacrifice juste : du matériel est offert, et c\'est le meilleur coup.', tresbon: 'Le seul coup qui tenait : les autres perdaient beaucoup.' }[c.classe] || '';
  }
  if (c.classe === 'occasion') texte = 'L\'adversaire venait de se tromper : il y avait mieux à prendre. ' + texte;
  if (etat) texte = '';
  const actions = [];
  if (!estMeilleur) actions.push('<button class="vert" data-action="meilleur">Meilleur coup</button>');
  actions.push('<button class="gris" data-action="details">Détails</button>');
  actions.push('<button class="gris" data-action="claude">Demander à Claude</button>');
  if (variante) actions.push('<button class="gris" data-action="revenir">↩ Partie</button>');
  z.innerHTML =
    `<div class="coach-tete">${iconeClasse(c.classe, 26)}<span class="coach-titre">${variante ? 'Ton coup ' : ''}${echapper(sanFr(c.san || c.fr))} ${PHRASES[c.classe]}</span>${pucheEval}</div>` +
    `<div class="coach-ligne">${ligne2}</div>` +
    (texte ? `<div class="coach-texte">${echapper(texte)}</div>` : etat) +
    `<div class="coach-actions">${actions.join('')}</div>` + barre;
}

// Boutons du coach.
$('coach').addEventListener('click', e => {
  const b = e.target.closest('button[data-action]');
  if (!b) return;
  const c = coupAffiche();
  const a = b.dataset.action;
  if (a === 'commencer') allerA(1, true);
  else if (a === 'bilan') ouvrirBilan();
  else if (a === 'details') ouvrirDetails(c);
  else if (a === 'claude') demanderAClaude(c);
  else if (a === 'revenir') { variante = null; rafraichir(); }
  else if (a === 'quitter-ligne') quitterLigne();
  else if (a === 'meilleur') {
    // On revient juste avant le coup et on joue le meilleur coup en « variante ».
    const m = versCoup(c.lignesAvant[0].pv[0]);
    if (!variante) { ply = c.index; } else { variante.coups.pop(); if (!variante.coups.length) variante = null; }
    rafraichir();
    quandJeJoue(m.from, m.to);
  }
});

function afficherGraphe() {
  dessinerGraphe($('graphe'), {
    valeurs: resultat ? resultat.evalBlanc.map(s => chancesGain(s)) : null,
    classes: resultat ? resultat.coups.map(c => c.classe) : null,
    ply,
    allerA: n => { if (n !== ply || variante) allerA(n); },
  });
}

// Bande horizontale des coups, centrée sur le coup affiché.
const ICONES_BANDE = ['brillant', 'tresbon', 'imprecision', 'erreur', 'occasion', 'gaffe'];
function afficherBandeCoups() {
  let html = '';
  historique.forEach((m, j) => {
    if (j % 2 === 0) html += `<span class="num">${j / 2 + 1}.</span>`;
    const c = resultat && resultat.coups[j];
    const icone = c && ICONES_BANDE.includes(c.classe) ? iconeClasse(c.classe, 15) : '';
    html += `<button class="coup${!variante && ply === j + 1 ? ' courant' : ''}" data-ply="${j + 1}">${icone}${echapper(sanFr(m.san))}</button>`;
    // Tes coups à toi s'affichent juste après le coup d'où ils partent.
    if (variante && variante.base === j + 1) {
      html += variante.coups.map((v, k) => `<button class="coup variante${k === variante.coups.length - 1 ? ' courant' : ''}" data-var="${k}">${v.classe ? iconeClasse(v.classe, 15) : ''}${echapper(v.fr)}</button>`).join('');
    }
  });
  if (variante && variante.base === 0) html = variante.coups.map((v, k) => `<button class="coup variante courant" data-var="${k}">${echapper(v.fr)}</button>`).join('') + html;
  const z = $('bande-coups');
  z.innerHTML = html;
  const cur = z.querySelector('.courant');
  if (cur) z.scrollLeft = cur.offsetLeft - z.clientWidth / 2 + cur.clientWidth / 2;
  else if (ply === 0) z.scrollLeft = 0;
}
$('bande-coups').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.ligne) allerDansLigne(+b.dataset.ligne);
  else if (b.dataset.ply) allerA(+b.dataset.ply);
  else if (b.dataset.var !== undefined) { variante.coups = variante.coups.slice(0, +b.dataset.var + 1); rafraichir(); }
});

// =====================================================================
// 6. FEUILLES DU BAS : Bilan, Détails, Réglages
// =====================================================================
function ouvrirFeuille(titre, html) {
  $('feuille-titre').textContent = titre;
  $('feuille-contenu').innerHTML = html;
  $('feuille-contenu').scrollTop = 0;
  $('voile').hidden = false;
}
function fermerFeuille() { $('voile').hidden = true; }
$('feuille-fermer').addEventListener('click', fermerFeuille);
$('voile').addEventListener('click', e => { if (e.target === $('voile')) fermerFeuille(); });

// --- Bilan de la partie ---
function htmlBilan() {
  if (!resultat) return `<p class="note">${progres ? echapper(progres.texte) : 'Analyse en préparation…'}</p>`;
  const r = resultat.resume;
  const joueur = camp => {
    const j = camp === 'w' ? partie.blanc : partie.noir;
    return `<div class="bilan-joueur"><div class="nom">${echapper(j.nom)} <span class="sous">(${echapper(j.elo)})</span></div>
      <div class="boite-prec ${camp === 'w' ? 'b' : 'n'}">${nf1.format(r[camp].precision)}</div>
      <div class="sous">Précision · Elo estimé ≈ ${r[camp].elo}</div></div>`;
  };
  const lignes = Object.entries(CLASSES).map(([k, def]) => {
    const nw = r.w.compte[k], nb = r.b.compte[k];
    return `<div class="ligne-classe">
      <button data-classe="${k}" data-camp="w" ${nw ? '' : 'disabled'} style="color:${nw ? def.couleur : ''}">${nw}</button>
      <span class="milieu">${iconeClasse(k, 22)}${def.nom}</span>
      <button data-classe="${k}" data-camp="b" ${nb ? '' : 'disabled'} style="color:${nb ? def.couleur : ''}">${nb}</button></div>`;
  }).join('');
  let ouv = null;
  for (let i = fens.length - 1; i >= 0 && !ouv; i--) ouv = ouverture(fens[i]);
  return `<div class="bilan-joueurs">${joueur('w')}${joueur('b')}</div>
    <div class="tableau-classes">${lignes}</div>
    <p class="note">Touche un nombre pour aller aux coups de ce type.${ouv ? ` Ouverture : ${echapper(ouv.eco)} · ${echapper(ouv.nom)}.` : ''}
    Profondeur ${resultat.profondeur}. Elo estimé : approximatif.</p>`;
}
function ouvrirBilan() { ouvrirFeuille('Bilan de la partie', htmlBilan()); }

// Clic sur un nombre du bilan → prochain coup de ce type pour ce joueur.
function allerAuType(classe, camp) {
  const plies = resultat.coups.map((c, i) => (c.classe === classe && c.couleur === camp ? i + 1 : null)).filter(x => x !== null);
  if (!plies.length) return;
  allerA(plies.find(x => x > ply) || plies[0]);
}
for (const zone of ['feuille-contenu', 'panneau-droit']) {
  $(zone).addEventListener('click', e => {
    const b = e.target.closest('.ligne-classe button');
    if (!b || !resultat) return;
    allerAuType(b.dataset.classe, b.dataset.camp);
    fermerFeuille();
  });
}

// --- Détails d'un coup : suite commentée, pourquoi, lignes de Stockfish ---
function suiteCourte(fen, pv, max) {
  const jeu = new Chess(fen);
  const morceaux = [];
  for (let i = 0; i < Math.min(max, pv.length); i++) {
    const [, trait, , , , num] = jeu.fen().split(' ');
    let m;
    try { m = jeu.move(versCoup(pv[i])); } catch (e) { break; }
    morceaux.push((trait === 'w' ? num + '. ' : i === 0 ? num + '… ' : '') + sanFr(m.san));
  }
  return morceaux.join(' ');
}

function ouvrirDetails(c) {
  if (!c || !c.classe) return;
  const def = CLASSES[c.classe];
  const meilleur = c.lignesAvant && c.lignesAvant[0];
  let h = `<div class="encadre"><p style="display:flex;gap:8px;align-items:center">${iconeClasse(c.classe, 24)}<b>${echapper(coupNumerote(c.fenAvant, c.uci))} — ${def.nom}</b></p>`;
  const tags = decrireCoup(c.fenAvant, c.uci, c.precedent).tags;
  if (tags.length) h += `<p>${echapper(tags.join(' · '))}</p>`;
  if (c.classe !== 'theorie') h += `<p>Chances de gain : ${nf1.format(c.winMeilleur)} % avec le meilleur coup, ${nf1.format(c.winJoue)} % avec ce coup (perte ${nf1.format(c.perte)} %).</p>`;
  h += `</div>`;
  // Chaque ligne cliquable est rangée ici ; le bouton porte son numéro (data-ligne).
  const lignesCliquables = [];
  const bouton = (fen, pv, titre, score, contenu) => {
    lignesCliquables.push({ fen, pv, titre, score });
    return `<button class="ligne-cliquable" data-ligne="${lignesCliquables.length - 1}">${contenu}<span class="voir">Voir ▶</span></button>`;
  };
  if (meilleur && meilleur.pv[0] !== c.uci) {
    const d = decrireCoup(c.fenAvant, meilleur.pv[0], c.precedent);
    const sb = versBlanc(meilleur.score, c.fenAvant);
    h += `<p class="section">Meilleur coup</p><div class="encadre">` + bouton(c.fenAvant, meilleur.pv, 'Meilleur coup', sb,
      `<span><b>${echapper(coupNumerote(c.fenAvant, meilleur.pv[0]))}</b>${d.tags.length ? ' — ' + echapper(d.tags.join(', ')) : ''} (${texteScore(sb)})<br>` +
      `<span class="sous">${echapper(decrireSuite(c.fenAvant, meilleur.pv, 8, c.precedent))}</span></span>`) + `</div>`;
    if (MAUVAIS.includes(c.classe)) {
      const p = pourquoiMauvais(c.fenAvant, c.uci, c.lignesApres);
      if (p.length) h += `<p class="section">Pourquoi ce coup est moins bon</p><div class="encadre"><p>${echapper(p.join(' '))}</p></div>`;
    }
  }
  if (c.lignesAvant && c.lignesAvant.length) {
    h += `<p class="section">Lignes de Stockfish (touche une ligne pour la voir sur l'échiquier)</p><div class="encadre">` +
      c.lignesAvant.map((l, i) => {
        const sb = versBlanc(l.score, c.fenAvant);
        return bouton(c.fenAvant, l.pv, `Ligne ${i + 1} de Stockfish`, sb,
          `<b class="eval-ligne">${texteScore(sb)}</b><span>${echapper(suiteCourte(c.fenAvant, l.pv, 10))}</span>`);
      }).join('') +
      (c.joue && meilleur && meilleur.pv[0] !== c.uci ? (() => {
        const sb = versBlanc(c.joue.score, c.fenAvant);
        return bouton(c.fenAvant, c.joue.pv, 'Suite du coup joué', sb,
          `<b class="eval-ligne">${texteScore(sb)}</b><span>Coup joué : ${echapper(suiteCourte(c.fenAvant, c.joue.pv, 10))}</span>`);
      })() : '') + `</div>`;
  }
  detailsLignes = lignesCliquables;
  h += `<button class="vert large" style="margin:14px 0 0;width:100%" id="details-claude">Demander à Claude</button>`;
  ouvrirFeuille('Détails du coup', h);
  $('details-claude').addEventListener('click', () => demanderAClaude(c));
}
let detailsLignes = [];
// Toucher une ligne dans « Détails » → elle s'affiche sur l'échiquier.
$('feuille-contenu').addEventListener('click', e => {
  const b = e.target.closest('.ligne-cliquable');
  if (!b) return;
  const l = detailsLignes[+b.dataset.ligne];
  if (l) voirLigne(l.fen, l.pv, l.titre, l.score);
});

// --- Réglages ---
const JEUX_PIECES = ['maestro', 'cardinal', 'cburnett', 'california'];
function ouvrirReglages() {
  const options = [14, 16, 18, 20, 22, 24].map(p => `<option ${p === reglages.profondeur ? 'selected' : ''}>${p}</option>`).join('');
  ouvrirFeuille('Réglages', `
    <div class="reglage"><span>Profondeur de Stockfish</span><select id="r-prof">${options}</select></div>
    <div class="reglage"><span>Sons des pièces</span><input type="checkbox" id="r-sons" ${reglages.sons ? 'checked' : ''}></div>
    <div class="reglage"><span>Sons même en mode silencieux<br><small class="note">peut couper la musique d'une autre appli</small></span><input type="checkbox" id="r-silencieux" ${reglages.silencieux ? 'checked' : ''}></div>
    <div class="reglage"><span>Analyse cloud Lichess</span><input type="checkbox" id="r-cloud" ${reglages.cloud ? 'checked' : ''}></div>
    <div class="reglage"><span>Tables de finales (≤ 7 pièces)</span><input type="checkbox" id="r-tables" ${reglages.tables ? 'checked' : ''}></div>
    <div class="reglage"><span>Pièces</span><span class="choix-pieces">${JEUX_PIECES.map(j => `<button data-jeu="${j}" class="${j === reglages.pieces ? 'actif' : ''}" aria-label="Pièces ${j}"></button>`).join('')}</span></div>
    <p class="note">${self.crossOriginIsolated ? 'Moteur multi-cœur disponible.' : 'Moteur en mode 1 cœur (ouvre l\'appli directement, pas dans un aperçu).'}
    Stockfish 19 (WebAssembly officiel). Pièces : lichess-org (licences libres).</p>
    <button class="gris large" style="width:100%;margin:8px 0" id="r-effacer">Effacer les analyses gardées</button>`);
  // Aperçu de chaque jeu de pièces : un cavalier blanc dessiné avec son propre fichier.
  for (const b of document.querySelectorAll('.choix-pieces button')) {
    fetch(`pieces/${b.dataset.jeu}.css`).then(r => r.text()).then(css => {
      const m = css.match(/\.piece-wN\{background-image:url\('([^']+)'\)/);
      if (m) b.style.backgroundImage = `url('${m[1]}')`;
    });
    b.addEventListener('click', () => {
      reglages.pieces = b.dataset.jeu; sauverReglages();
      $('css-pieces').href = `pieces/${reglages.pieces}.css`;
      for (const x of document.querySelectorAll('.choix-pieces button')) x.classList.toggle('actif', x === b);
    });
  }
  $('r-prof').addEventListener('change', () => { reglages.profondeur = +$('r-prof').value; sauverReglages(); });
  $('r-sons').addEventListener('change', () => { reglages.sons = $('r-sons').checked; activerSons(reglages.sons); sauverReglages(); jouerSon('coup'); });
  $('r-silencieux').addEventListener('change', () => { reglages.silencieux = $('r-silencieux').checked; sonsMemeEnSilencieux(reglages.silencieux); sauverReglages(); jouerSon('coup'); });
  $('r-cloud').addEventListener('change', () => { reglages.cloud = $('r-cloud').checked; sauverReglages(); });
  $('r-tables').addEventListener('change', () => { reglages.tables = $('r-tables').checked; sauverReglages(); });
  $('r-effacer').addEventListener('click', async () => {
    await effacerAvec('analyse:');
    resumes = {}; await ecrire('resumes', resumes);
    toast('Analyses effacées.');
    afficherListe();
  });
}
$('btn-reglages').addEventListener('click', ouvrirReglages);

// =====================================================================
// 7. « DEMANDER À CLAUDE » ET DÉMARRAGE
// =====================================================================
function demanderAClaude(c) {
  if (!c || !c.classe) return;
  const fen = c.fenAvant;
  const def = CLASSES[c.classe];
  const lignes = (c.lignesAvant || []).map((l, i) => `${i + 1}) ${texteScore(versBlanc(l.score, fen))} : ${suiteCourte(fen, l.pv, 10)}`).join('\n');
  const joue = c.joue ? `${texteScore(versBlanc(c.joue.score, fen))} : ${suiteCourte(fen, c.joue.pv, 10)}` : '';
  let ouv = null;
  for (let i = Math.min(ply, fens.length - 1); i >= 0 && !ouv; i--) ouv = ouverture(fens[i]);
  const texte =
`J'analyse une de mes parties d'échecs (partie terminée, jouée sur chess.com). Peux-tu m'expliquer ce coup simplement ?

Partie : ${partie.blanc.nom} (${partie.blanc.elo}) avec les Blancs contre ${partie.noir.nom} (${partie.noir.elo}) avec les Noirs${ouv ? ', ouverture : ' + ouv.eco + ' ' + ouv.nom : ''}.
Position avant le coup (FEN) : ${fen}
Trait : ${fen.split(' ')[1] === 'w' ? 'Blancs' : 'Noirs'}
Coup joué : ${coupNumerote(fen, c.uci)} — classé « ${def.nom} » (perte de ${nf1.format(c.perte)} % de chances de gain)

Lignes de Stockfish 19 (scores du point de vue des Blancs) :
${lignes}
Coup joué : ${joue}

Explique-moi pourquoi ce coup est ${MAUVAIS.includes(c.classe) ? 'moins bon que celui de Stockfish' : 'bon (ou pas)'}, quelle idée il fallait voir, et comment repérer ce genre de situation à l'avenir.`;
  copier(texte).then(ok => toast(ok
    ? 'Question copiée. <a href="https://claude.ai/new" target="_blank" rel="noopener">Ouvrir claude.ai</a> puis colle-la.'
    : 'Copie impossible ici.', 7000));
}

async function copier(texte) {
  try { await navigator.clipboard.writeText(texte); return true; } catch (e) {}
  try {
    const t = document.createElement('textarea');
    t.value = texte; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
    document.body.appendChild(t); t.select(); t.setSelectionRange(0, texte.length);
    const ok = document.execCommand('copy'); t.remove(); return ok;
  } catch (e) { return false; }
}

(async () => {
  await chargerOuvertures();
  resumes = (await lire('resumes')) || {};
  const dernier = await lire('dernier-pseudo');
  if (dernier) {
    pseudo = dernier;
    $('pseudo').value = dernier;
    toutesParties = await partiesEnMemoire(dernier);
    if (toutesParties.length) $('etat-recup').textContent = `${toutesParties.length} parties en mémoire · « Récupérer » ajoute les nouvelles.`;
    afficherListe();
    faireLeMenage();
  }
  moteur.demarrer().catch(e => console.warn('Stockfish', e));
})();

// Service worker : hors ligne + multi-cœur (voir sw.js).
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').then(() => {
    if (!self.crossOriginIsolated && !sessionStorage.getItem('recharge-coi')) {
      sessionStorage.setItem('recharge-coi', '1');
      navigator.serviceWorker.ready.then(() => location.reload());
    }
  }).catch(() => {});
}
