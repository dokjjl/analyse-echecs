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
//   8. Rubrique « Mes gaffes » (entraînement)
//   9. Comptes et sauvegarde en ligne
//  10. Rubrique « Coups brillants »
//  11. Amis et classement
//  12. Entraînement : hub, ouvertures (étude et bot)
//  13. Analyse automatique en fond des 10 dernières parties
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
import { comptesActifs, initCompte, surChangementCompte, utilisateurActuel, creerCompte, connecter, deconnecter,
         motDePasseOublie, lireProfil, majProfil, sauverEnLigne, supprimerEnLigne, lireEnLigne, cleSure } from './compte.js';
import { extraireGaffes, fusionner, aRevoir, noterTentative, trier } from './gaffes.js';
import { extraireBrillants, expliquerBrillant, pieceOfferte } from './brillants.js';
import { bilanPartie, calculerStats, valeursClassement } from './stats.js';
import { publierJoueur, lireJoueur, monCodeAmi, trouverParCode } from './compte.js';
import { chargerRepertoire, nomFr, ouverturesPour, ouvertureNo, lignesDe, commencePar, suitesTheoriques,
         nomPosition, feuillesAvec, lignePrincipale } from './repertoire.js';

const $ = id => document.getElementById(id);
const moteur = new Moteur();
window.__moteur = moteur; // pour les tests
// (pour les tests automatiques de l'entraînement aux ouvertures)
window.__ouv = { etat: () => ouv, jouer: (o, d) => coupOuverture(o, d) };
moteur.surRedemarrage = () => toast('Stockfish s\'était bloqué : relancé automatiquement.', 3000);

// =====================================================================
// 1. OUTILS ET RÉGLAGES
// =====================================================================
const reglages = { profondeur: 22, cloud: true, tables: true, sons: true, silencieux: false, pieces: 'perso', erreursAussi: false, analyseAuto: true };
try { Object.assign(reglages, JSON.parse(localStorage.getItem('reglages') || '{}')); } catch (e) {}
// Une seule fois : on passe tout le monde sur le nouveau jeu de pièces « perso » (on peut revenir aux autres dans Réglages).
if (!localStorage.getItem('pieces-perso-vues')) { reglages.pieces = 'perso'; localStorage.setItem('pieces-perso-vues', '1'); sauverReglages(); }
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
// 2. L'APPLI À ONGLETS : Accueil (menu), Parties, Gaffes, Profil
// =====================================================================
let pseudo = '';             // ton pseudo chess.com (en minuscules)
let toutesParties = [];      // tes parties terminées, la plus récente d'abord
let resumes = {};            // id → { w, b } : précisions des parties déjà analysées
let filtreCadence = '', filtreTexte = '', nbAffichees = 40;
let ongletActuel = 'accueil';
let recuperationEnCours = false;

// --- Quel écran montrer : 'connexion', 'appli' (les onglets) ou 'partie' ---
function montrerEcran(nom) {
  // Avant de cacher l'échiquier, on enlève flèches et pastilles (sinon il les recalcule sur une taille nulle).
  if (nom !== 'partie' && cg && !$('partie').hidden) cg.setAutoShapes([]);
  $('connexion').hidden = nom !== 'connexion';
  $('accueil').hidden = nom !== 'appli';
  $('partie').hidden = nom !== 'partie';
  // L'écran de partie ne défile jamais (tout tient sur l'écran).
  document.documentElement.classList.toggle('fixe', nom === 'partie');
  window.scrollTo(0, 0);
  // L'analyse automatique laisse la place à l'écran de partie, et reprend ailleurs.
  if (nom === 'partie') arreterFond(); else if (nom === 'appli') planifierFond();
}

// --- Les 4 onglets du bas ---
// Le « Profil » n'est pas un onglet : il s'ouvre depuis ton avatar (en haut à droite)
// et la flèche « retour » ramène à l'onglet d'avant.
let ongletAvantProfil = 'accueil';
function montrerOnglet(nom) {
  if (nom === 'profil' && ongletActuel !== 'profil') ongletAvantProfil = ongletActuel;
  ongletActuel = nom;
  const onglet = nom === 'gaffes' ? 'entrainement' : nom; // « Mes gaffes » fait partie de l'entraînement
  for (const b of document.querySelectorAll('.onglets-bas button')) b.classList.toggle('actif', b.dataset.onglet === onglet);
  for (const v of ['accueil', 'parties', 'gaffes', 'entrainement', 'brillants', 'amis', 'profil']) $('vue-' + v).hidden = v !== nom;
  window.scrollTo(0, 0);
  if (nom === 'accueil') afficherMenu();
  if (nom === 'parties') afficherListe();
  if (nom === 'gaffes') afficherGaffes();
  if (nom === 'brillants') afficherBrillants();
  if (nom === 'entrainement') afficherEntrainement();
  if (nom === 'amis') afficherAmis();
  if (nom === 'profil') afficherProfil();
}
for (const b of document.querySelectorAll('.onglets-bas button')) b.addEventListener('click', () => montrerOnglet(b.dataset.onglet));
for (const b of document.querySelectorAll('.bouton-profil')) b.addEventListener('click', () => montrerOnglet('profil'));
$('retour-profil').addEventListener('click', () => montrerOnglet(ongletAvantProfil));
for (const b of document.querySelectorAll('.retour-entrainement')) b.addEventListener('click', () => montrerOnglet('entrainement'));

// --- Changer de joueur chess.com ---
async function choisirPseudo(nouveau) {
  pseudo = nouveau.trim().toLowerCase();
  await ecrire('dernier-pseudo', pseudo);
  toutesParties = await partiesEnMemoire(pseudo);
  nbAffichees = 40;
  if (utilisateurActuel()) majProfil({ pseudo }).catch(() => {});
}

// --- Aller chercher les nouvelles parties sur chess.com ---
// Les mois passés sont gardés dans le téléphone : seul le mois en cours est retéléchargé.
async function recuperer() {
  if (!pseudo || recuperationEnCours) return;
  recuperationEnCours = true;
  const etat = (t, aussiMenu = true) => { $('etat-recup').textContent = t; if (aussiMenu) $('etat-menu').textContent = t; };
  etat(toutesParties.length ? 'Recherche des nouvelles parties…' : 'Récupération de tes parties sur chess.com…');
  $('barre-recup').hidden = false;
  try {
    const avant = toutesParties.length;
    toutesParties = await recupererParties(pseudo, (fait, total) => {
      $('barre-recup').firstElementChild.style.width = (100 * fait / total) + '%';
      if (total > 2) etat(`Récupération : mois ${fait} / ${total}`);
    });
    const nouvelles = toutesParties.length - avant;
    etat(`${toutesParties.length} parties terminées` + (avant && nouvelles > 0 ? ` · ${nouvelles} nouvelle${nouvelles > 1 ? 's' : ''}` : '') + '.', false);
    $('etat-menu').textContent = '';
  } catch (err) {
    etat('Chess.com ne répond pas (' + err.message + '). Parties gardées en mémoire affichées.');
    if (!toutesParties.length) toutesParties = await partiesEnMemoire(pseudo);
  }
  $('barre-recup').hidden = true;
  recuperationEnCours = false;
  afficherListe();
  afficherMenu();
  await extraireToutesLesGaffes();
  planifierFond(500);
}
$('btn-recuperer').addEventListener('click', recuperer);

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
const NULLES = ['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'];
const jeSuisBlanc = p => p.blanc.nom.toLowerCase() === pseudo;
function monResultat(p) {
  const moi = jeSuisBlanc(p) ? p.blanc : p.noir;
  if (moi.resultat === 'win') return 'gagne';
  if (NULLES.includes(moi.resultat)) return 'nulle';
  return 'perdu';
}
const LETTRE = { gagne: 'G', perdu: 'P', nulle: 'N' };
const MOT = { gagne: 'Gagnée', perdu: 'Perdue', nulle: 'Nulle' };
const NOM_CADENCE = { bullet: 'Bullet', blitz: 'Blitz', rapid: 'Rapide', daily: 'Quotidienne' };
const dateCourte = p => new Date(p.fin * 1000).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' });
const maPrecision = p => (resumes[p.id] ? resumes[p.id][jeSuisBlanc(p) ? 'w' : 'b'] : null);

// Une ligne de l'historique : résultat, adversaire, cadence et date, ta précision.
function ligneHistorique(p) {
  const r = monResultat(p);
  const adv = jeSuisBlanc(p) ? p.noir : p.blanc;
  const prec = maPrecision(p);
  return `<li><button class="ligne-partie" data-id="${echapper(p.id)}">
    <span class="resultat ${r}" aria-label="${MOT[r]}">${LETTRE[r]}</span>
    <span class="milieu">
      <span class="adv">contre ${echapper(adv.nom)} <small>(${echapper(adv.elo)})</small></span>
      <span class="sous">${iconeCadence(p.cadence, 14)}${NOM_CADENCE[p.cadence] || ''} · ${dateCourte(p)} · ${jeSuisBlanc(p) ? 'Blancs' : 'Noirs'}</span>
    </span>
    <span class="prec${prec == null ? ' vide' : ''}">${prec == null ? '—' : nf1.format(prec)}</span>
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

// Ouvrir une partie touchée (dans la liste ou sur le menu).
function ouvrirParId(id) {
  const p = toutesParties.find(x => String(x.id) === String(id));
  if (p) ouvrirPartie(p);
}
$('liste-parties').addEventListener('click', e => {
  const b = e.target.closest('button[data-id]');
  if (b) ouvrirParId(b.dataset.id);
});

// --- Le menu d'accueil ---
// Ton nom tel qu'écrit sur chess.com (avec ses majuscules).
function nomAffiche() {
  const p = toutesParties[0];
  if (p) return jeSuisBlanc(p) ? p.blanc.nom : p.noir.nom;
  return pseudo || '';
}
const SVG_FLECHE = '<svg class="fleche" viewBox="0 0 24 24" width="22" height="22"><path d="M9 5l7 7-7 7" stroke="currentColor" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';

async function afficherMenu() {
  $('nom-menu').textContent = nomAffiche() || 'Bienvenue';
  // L'initiale de ton nom dans tous les avatars (le 1er nœud texte, pour garder la pastille).
  for (const b of document.querySelectorAll('.bouton-profil')) b.firstChild.nodeValue = (nomAffiche()[0] || '?').toUpperCase();
  if ($('vue-accueil').hidden) return;
  const z = $('contenu-menu');
  if (!toutesParties.length) {
    z.innerHTML = `<div class="carte accueil-vide">${recuperationEnCours ? 'Récupération de tes parties…' : 'Aucune partie terminée pour l\'instant.'}
      ${recuperationEnCours ? '' : '<button class="principal" data-action="recuperer" style="width:100%">Chercher mes parties</button>'}</div>`;
    return;
  }
  // 1) Dernière partie
  const p = toutesParties[0];
  const r = monResultat(p);
  const adv = jeSuisBlanc(p) ? p.noir : p.blanc;
  const camp = jeSuisBlanc(p) ? 'w' : 'b';
  const analyse = resumes[p.id] ? await lire('analyse:' + p.id) : null;
  let detail = fond.actif && fond.partieId === p.id ? 'Analyse automatique en cours…' : 'Pas encore analysée';
  if (analyse) {
    const c = analyse.resume[camp].compte;
    const morceaux = [`Précision ${nf1.format(analyse.resume[camp].precision)}`];
    if (c.gaffe) morceaux.push(`${c.gaffe} gaffe${c.gaffe > 1 ? 's' : ''}`);
    if (c.erreur) morceaux.push(`${c.erreur} erreur${c.erreur > 1 ? 's' : ''}`);
    if (c.brillant) morceaux.push(`${c.brillant} brillant${c.brillant > 1 ? 's' : ''}`);
    detail = morceaux.join(' · ');
  }
  // 2) Gaffes à revoir
  const gs = await toutesGaffes();
  const nbRevoir = gs.filter(aRevoir).length, nbApprises = gs.filter(g => g.apprise).length;
  let carteGaffes;
  if (!gs.length) {
    carteGaffes = `<div class="carte carte-douce" style="display:flex;align-items:center;gap:14px">${iconeClasse('gaffe', 40)}
      <div><div class="grand">Pas encore de gaffe à rejouer</div><div class="petit">Analyse tes parties : tes gaffes seront rangées ici.</div></div></div>`;
  } else {
    carteGaffes = `<button class="carte carte-douce" data-action="${nbRevoir ? 'entrainer' : 'onglet-gaffes'}">${iconeClasse('gaffe', 40)}
      <div><div class="grand">${nbRevoir ? `${nbRevoir} gaffe${nbRevoir > 1 ? 's' : ''} à revoir` : 'Rien à revoir aujourd\'hui'}</div>
      <div class="petit">${nbRevoir ? `Environ ${Math.max(1, Math.round(nbRevoir * 0.6))} min · ` : ''}${nbApprises} apprise${nbApprises > 1 ? 's' : ''} sur ${gs.length}</div></div>${SVG_FLECHE}</button>`;
  }
  // 3) Chiffres clés
  const analysees = toutesParties.filter(x => resumes[x.id]);
  const moyenne = analysees.length ? analysees.reduce((t, x) => t + maPrecision(x), 0) / analysees.length : null;
  z.innerHTML = `
    <div class="carte">
      <div class="carte-titre"><span>Dernière partie</span><span>${dateCourte(p)} · ${NOM_CADENCE[p.cadence] || ''}</span></div>
      <div class="derniere"><span class="resultat gros ${r}" aria-label="${MOT[r]}">${LETTRE[r]}</span>
        <div><div class="grand">contre ${echapper(adv.nom)} <span class="petit">(${echapper(adv.elo)})</span></div><div class="petit">${detail}</div></div></div>
      <button class="principal" data-id="${echapper(p.id)}">${analyse ? 'Voir le bilan' : 'Analyser la partie'}</button>
    </div>
    ${carteGaffes}
    <div class="stats">
      <div class="stat"><b>${moyenne == null ? '—' : nf1.format(moyenne)}</b><span>Précision moyenne</span></div>
      <div class="stat"><b>${analysees.length}</b><span>Parties analysées</span></div>
      <div class="stat"><b>${nbApprises}</b><span>Gaffes apprises</span></div>
    </div>
    ${toutesParties.length > 1 ? `<div class="carte carte-liste">
      <div class="carte-titre"><span>Parties récentes</span><button class="lien" data-action="onglet-parties">Tout voir</button></div>
      <ul class="liste-simple">${toutesParties.slice(1, 4).map(ligneHistorique).join('')}</ul>
    </div>` : ''}`;
}
$('contenu-menu').addEventListener('click', async e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.id) return ouvrirParId(b.dataset.id);
  const a = b.dataset.action;
  if (a === 'recuperer') recuperer();
  if (a === 'onglet-parties') montrerOnglet('parties');
  if (a === 'onglet-gaffes') montrerOnglet('gaffes');
  if (a === 'entrainer') {
    const ids = (await toutesGaffes()).filter(aRevoir).map(g => g.id);
    if (ids.length) ouvrirEntrainement(ids, 0);
  }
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
  for (const d of liste.slice(MAX_ANALYSES)) { await supprimer(d.cle); delete resumes[d.id]; supprimerEnLigne('analyses', d.id); }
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
  await arreterFond(); // (l'analyse en fond garde ce qu'elle a fait : on le reprend ici)
  modeEntrainement(false);
  brillantOuvert = null;
  partie = p;
  const jeu = new Chess();
  jeu.loadPgn(p.pgn);
  historique = jeu.history({ verbose: true });
  fens = historique.length ? [historique[0].before, ...historique.map(m => m.after)] : [jeu.fen()];
  variante = null;
  orientation = p.noir.nom.toLowerCase() === pseudo ? 'black' : 'white';
  ply = 0;
  progres = null;
  montrerEcran('partie');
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
  if (entrainement) { quitterEntrainement(); return; }
  if (brillantOuvert) { quitterBrillant(); return; }
  if (ouv) { quitterOuverture(); return; }
  arreterAnalyse();
  // Retour à l'onglet d'où l'on venait (menu, parties…), mis à jour.
  montrerEcran('appli');
  montrerOnglet(ongletActuel);
});
$('tourner').addEventListener('click', () => { orientation = orientation === 'white' ? 'black' : 'white'; rafraichir(); });

// ---------- Navigation ----------
// (En étude d'ouverture, ces boutons parcourent la variante : voir section 12.)
$('nav-debut').addEventListener('click', () => (ouv ? naviguerEtude('debut') : apercu ? allerDansLigne(0) : allerA(0)));
$('nav-prec').addEventListener('click', () => (ouv ? naviguerEtude('prec') : apercu ? allerDansLigne(apercu.pos - 1) : variante ? reculerVariante() : allerA(ply - 1)));
$('nav-suiv').addEventListener('click', () => (ouv ? naviguerEtude('suiv') : apercu ? allerDansLigne(apercu.pos + 1, true) : allerA(ply + 1, true)));
$('nav-fin').addEventListener('click', () => (ouv ? naviguerEtude('fin') : apercu ? allerDansLigne(apercu.coups.length) : allerA(fens.length - 1)));
$('btn-bilan').addEventListener('click', () => (ouv ? ouvrirListeVariantes() : ouvrirBilan()));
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
        // (couleurs choisies pour bien ressortir sur les cases bleu pâle)
        meilleur: { key: 'mb', color: '#5E9E3F', opacity: 0.85, lineWidth: 13 },
        joue:     { key: 'mj', color: '#D2442F', opacity: 0.55, lineWidth: 11 },
        green:    { key: 'g', color: '#5E9E3F', opacity: 0.85, lineWidth: 13 },
        red:      { key: 'r', color: '#D2442F', opacity: 0.8, lineWidth: 13 },
        blue:     { key: 'b', color: '#D9822B', opacity: 0.85, lineWidth: 13 }, // lignes de Stockfish : ambre
        yellow:   { key: 'y', color: '#E3A21A', opacity: 0.8, lineWidth: 13 },
        theorie:  { key: 'th', color: '#43699E', opacity: 0.45, lineWidth: 10 }, // autres coups de théorie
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
const COACH_MIN = 104, COACH_MAX = 210;
function ajusterTaille() {
  if ($('partie').hidden) return;
  const col = document.querySelector('.colonne-jeu');
  const largeur = col.clientWidth - 16 - 12; // barre d'éval + marges
  const fixes = hauteur(document.querySelector('.barre-partie')) + hauteur($('joueur-haut')) + hauteur($('joueur-bas')) +
    hauteur($('graphe')) + hauteur($('bande-coups')) + hauteur(document.querySelector('.barre-bas:not([hidden])')) + 8 /* marges du coach */ + 4;
  const dispo = window.innerHeight - fixes;
  // L'échiquier prend toute la largeur si possible, en laissant au moins COACH_MIN au coach.
  let taille = Math.min(largeur, dispo - COACH_MIN, 720);
  taille = Math.max(200, Math.floor(taille / 8) * 8);
  // En entraînement, le coach a moins à dire : on le garde plus compact.
  const coach = Math.max(COACH_MIN - 20, Math.min(entrainement || ouv ? 150 : COACH_MAX, dispo - taille));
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
  if (apercu.brillant) { quitterBrillant(); return; }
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
  if (ouv) { coupOuverture(orig, dest); return; }
  if (entrainement && !apercu) { if (entrainement.etat === 'attente') essaiEntrainement(orig, dest); return; }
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
    finaliserAnalyse(p, resultat);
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

// Analyse terminée : on range les gaffes du joueur et on sauvegarde en ligne (si connecté).
async function finaliserAnalyse(p, res) {
  if (!res || res.profondeur < reglages.profondeur) return;
  await rangerGaffes(p, res);
  await rangerBrillants(p, res);
  await rangerBilan(p, res);
  publierStats();
  const { brut, ...sansBrut } = res; // les données brutes ne servent qu'à affiner : inutile en ligne
  sauverEnLigne('analyses', p.id, sansBrut, res.date);
}

async function sauverAnalyse(p, res) {
  await ecrire('analyse:' + p.id, res);
  // Les coups brillants sont rangés tout de suite (même si l'analyse n'est pas finie) :
  // dès qu'un « !! » s'affiche dans la partie, il est aussi dans la rubrique « Brillants ».
  // L'affinage peut changer d'avis : rangerBrillants() retire alors ceux qui n'en sont plus.
  await rangerBrillants(p, res);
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
  // Rien à dessiner si l'écran de partie est caché (l'échiquier ferait des calculs sur une taille nulle).
  if (!partie || !cg || $('partie').hidden) return;
  // Recalcule les tailles juste après l'affichage (le contenu peut changer de hauteur).
  if (!rafraichir.ajustement) rafraichir.ajustement = requestAnimationFrame(() => { rafraichir.ajustement = 0; ajusterTaille(); });
  if (ouv) { rafraichirOuverture(); return; }
  if (apercu) { rafraichirLigne(); return; }
  if (entrainement) { rafraichirEntrainement(); return; }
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
    movable: { color: entrainement ? undefined : trait, dests: coupsLegaux(fen) },
  });
  // Flèche ambrée : le prochain coup de la ligne.
  const formesLigne = prochain ? [{ orig: prochain.from, dest: prochain.to, brush: 'blue' }] : [];
  // Coup brillant : la pastille « !! » sur la case d'arrivée une fois le coup joué.
  if (a.brillant && a.pos === 1) formesLigne.push({ orig: dernier.to, customSvg: { html: badgeCase('brillant') } });
  cg.setAutoShapes(formesLigne);
  afficherJoueurs();
  // Barre d'évaluation : le score de la ligne.
  const pct = a.score ? chancesGain(a.score) : 50;
  $('eval-blanc').style.height = pct + '%';
  $('eval-texte').textContent = a.score ? texteScore(a.score, true).replace('+', '') : '';
  // Coach : la ligne, le coup affiché en gras, et ce que fait ce coup.
  const morceaux = a.coups.map((m, k) => {
    const [, t, , , , num] = (k === 0 ? a.fenDepart : a.coups[k - 1].fen).split(' ');
    const n = t === 'w' ? num + '. ' : (k === 0 ? num + '… ' : '');
    return k === a.pos - 1 ? `<b>${echapper(n + m.fr)}</b>` : echapper(n + m.fr);
  }).join(' ');
  const d = dernier ? decrireCoup(a.coups[a.pos - 2] ? a.coups[a.pos - 2].fen : a.fenDepart, dernier.uci, a.pos >= 2 ? a.coups[a.pos - 2] : null) : null;
  if (a.brillant) { coachBrillant(a, dernier, d, morceaux); afficherBandeLigne(a); return; }
  $('coach').innerHTML =
    `<div class="coach-tete"><span class="coach-titre">${echapper(a.titre)}</span>${a.score ? `<span class="puce-eval ${chancesGain(a.score) < 50 ? 'noir' : ''}">${texteScore(a.score, true)}</span>` : ''}</div>` +
    `<div class="coach-ligne">${dernier ? `Coup ${a.pos}/${a.coups.length} : <b>${echapper(dernier.fr)}</b>${d && d.tags.length ? ' — ' + echapper(d.tags.slice(0, 2).join(', ')) : ''}` : 'Touche ▶ pour jouer la ligne coup par coup.'}</div>` +
    `<div class="coach-texte">${morceaux}</div>` +
    `<div class="coach-actions"><button class="vert" data-action="quitter-ligne">↩ Revenir à la partie</button></div>`;
  afficherBandeLigne(a);
}
// Bande des coups : ceux de la ligne (touche-les pour y aller).
function afficherBandeLigne(a) {
  const z = $('bande-coups');
  z.innerHTML = a.coups.map((m, k) => `<button class="coup variante${k === a.pos - 1 ? ' courant' : ''}" data-ligne="${k + 1}">${k === 0 && a.brillant ? iconeClasse('brillant', 15) : ''}${echapper(m.fr)}</button>`).join('');
  const cur = z.querySelector('.courant');
  z.scrollLeft = cur ? cur.offsetLeft - z.clientWidth / 2 + cur.clientWidth / 2 : 0;
}

// Coach d'un coup brillant : d'abord POURQUOI il est brillant, puis la ligne de Stockfish coup par coup.
function coachBrillant(a, dernier, d, morceaux) {
  const b = a.brillant;
  const ex = a.explication || (a.explication = expliquerBrillant(b));
  const actions = `<div class="coach-actions">${a.pos === 0
      ? '<button class="vert" data-action="ligne-suivant">Jouer la ligne ▶</button>'
      : '<button class="gris" data-action="ligne-debut">Explication</button>'}<button class="gris" data-action="voir-partie">Voir dans la partie</button></div>`;
  if (a.pos === 0) {
    $('coach').innerHTML =
      `<div class="coach-tete">${iconeClasse('brillant', 26)}<span class="coach-titre">${echapper(ex.titre)}</span>${a.score ? `<span class="puce-eval ${chancesGain(a.score) < 50 ? 'noir' : ''}">${texteScore(a.score, true)}</span>` : ''}</div>` +
      `<div class="coach-ligne multi">${echapper(ex.offre)}</div>` +
      `<div class="coach-texte">${echapper(ex.raisons.join(' '))}</div>` + actions;
  } else {
    const titre = a.pos === 1 ? `Ton coup brillant : ${dernier.fr}` : `Ligne de Stockfish · ${a.pos}/${a.coups.length}`;
    $('coach').innerHTML =
      `<div class="coach-tete">${a.pos === 1 ? iconeClasse('brillant', 26) : ''}<span class="coach-titre">${echapper(titre)}</span></div>` +
      `<div class="coach-ligne"><b>${echapper(dernier.fr)}</b>${d && d.tags.length ? ' — ' + echapper(d.tags.slice(0, 2).join(', ')) : ''}</div>` +
      `<div class="coach-texte">${morceaux}</div>` + actions;
  }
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
  t.style.color = blancAvantage ? '#1E2733' : '#FFFFFF';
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
  actions.push('<button class="gris" data-action="claude"><span class="sur-grand-ecran">Demander à </span>Claude</button>');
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
  else if (a === 'ligne-suivant') allerDansLigne(apercu.pos + 1, true);
  else if (a === 'ligne-debut') allerDansLigne(0);
  else if (a === 'voir-partie') voirBrillantDansPartie();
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
      <button data-classe="${k}" data-camp="w" ${nw ? '' : 'disabled'} style="color:${nw ? def.texte : ''}">${nw}</button>
      <span class="milieu">${iconeClasse(k, 22)}${def.nom}</span>
      <button data-classe="${k}" data-camp="b" ${nb ? '' : 'disabled'} style="color:${nb ? def.texte : ''}">${nb}</button></div>`;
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

// --- Réglages (affichés dans l'onglet Profil) ---
const JEUX_PIECES = ['perso', 'maestro', 'cardinal', 'cburnett', 'california'];
function htmlReglages() {
  const options = [14, 16, 18, 20, 22, 24].map(p => `<option ${p === reglages.profondeur ? 'selected' : ''}>${p}</option>`).join('');
  return `
    <div class="reglage"><span>Profondeur de Stockfish</span><select id="r-prof">${options}</select></div>
    <div class="reglage"><span>Analyser automatiquement mes ${NB_FOND} dernières parties<br><small>dès que l'appli est ouverte</small></span><input type="checkbox" id="r-auto" ${reglages.analyseAuto !== false ? 'checked' : ''}></div>
    <div class="reglage"><span>Sons des pièces</span><input type="checkbox" id="r-sons" ${reglages.sons ? 'checked' : ''}></div>
    <div class="reglage"><span>Sons même en mode silencieux<br><small>peut couper la musique d'une autre appli</small></span><input type="checkbox" id="r-silencieux" ${reglages.silencieux ? 'checked' : ''}></div>
    <div class="reglage"><span>« Mes gaffes » : inclure aussi erreurs et occasions manquées</span><input type="checkbox" id="r-erreurs" ${reglages.erreursAussi ? 'checked' : ''}></div>
    <div class="reglage"><span>Analyse cloud Lichess</span><input type="checkbox" id="r-cloud" ${reglages.cloud ? 'checked' : ''}></div>
    <div class="reglage"><span>Tables de finales (≤ 7 pièces)</span><input type="checkbox" id="r-tables" ${reglages.tables ? 'checked' : ''}></div>
    <div class="reglage"><span>Pièces</span><span class="choix-pieces">${JEUX_PIECES.map(j => `<button data-jeu="${j}" class="${j === reglages.pieces ? 'actif' : ''}" aria-label="Pièces ${j}"></button>`).join('')}</span></div>`;
}
function brancherReglages() {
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
  $('r-erreurs').addEventListener('change', async () => { reglages.erreursAussi = $('r-erreurs').checked; sauverReglages(); localStorage.removeItem('gaffes-extraites'); await extraireToutesLesGaffes(); });
  $('r-cloud').addEventListener('change', () => { reglages.cloud = $('r-cloud').checked; sauverReglages(); });
  $('r-auto').addEventListener('change', () => { reglages.analyseAuto = $('r-auto').checked; sauverReglages(); if (reglages.analyseAuto) planifierFond(); else arreterFond(); });
  $('r-tables').addEventListener('change', () => { reglages.tables = $('r-tables').checked; sauverReglages(); });
}

// --- L'onglet « Profil » : compte, joueur chess.com, réglages ---
function afficherProfil() {
  $('contenu-profil').innerHTML = `
    <p class="section-titre">Compte</p>
    <div class="carte" id="zone-compte"></div>
    <p class="section-titre">Joueur chess.com</p>
    <div class="carte">
      <form id="form-profil-pseudo" class="ligne-pseudo">
        <input id="profil-pseudo" class="champ" value="${echapper(nomAffiche())}" autocomplete="off" autocapitalize="none" spellcheck="false" aria-label="Pseudo chess.com" required>
        <button class="principal" type="submit">Changer</button>
      </form>
      <p class="note" style="margin-bottom:0">${toutesParties.length} parties terminées en mémoire.</p>
    </div>
    <p class="section-titre">Réglages</p>
    <div class="carte">${htmlReglages()}</div>
    <button class="secondaire large" id="r-effacer">Effacer les analyses gardées</button>
    <p class="note centre" style="margin:0 24px 24px">${self.crossOriginIsolated ? 'Moteur multi-cœur disponible.' : 'Moteur en mode 1 cœur (ouvre l\'appli depuis l\'écran d\'accueil).'}
      Stockfish 19 (WebAssembly officiel). Pièces : jeu perso (Nano Banana) et lichess-org. Police : Inter.</p>`;
  afficherCompte();
  brancherReglages();
  $('form-profil-pseudo').addEventListener('submit', async e => {
    e.preventDefault();
    const v = $('profil-pseudo').value.trim();
    if (!v || v.toLowerCase() === pseudo) return;
    $('profil-pseudo').blur();
    await choisirPseudo(v);
    montrerOnglet('accueil');
    await recuperer();
  });
  $('r-effacer').addEventListener('click', async () => {
    await effacerAvec('analyse:');
    resumes = {}; await ecrire('resumes', resumes);
    toast('Analyses effacées.');
  });
}

// =====================================================================
// 8. RUBRIQUE « MES GAFFES » : rejouer les positions où tu as gaffé
// =====================================================================
const REUSSIS = ['brillant', 'tresbon', 'meilleur', 'excellent'];
let entrainement = null; // { ids, pos, gaffe, essai, etat: 'attente'|'calcul'|'fini', compte, indice }

// --- Enregistrer les gaffes d'une partie analysée ---
async function sauverGaffe(g) {
  await ecrire('gaffe:' + g.id, g);
  sauverEnLigne('gaffes', g.id, g, g.maj);
}

async function rangerGaffes(p, res) {
  if (!pseudo) return;
  const nouvelles = extraireGaffes(p, res, pseudo, reglages.erreursAussi).map(g => ({ ...g, pseudo }));
  const prefixe = 'gaffe:' + cleSure(p.id) + '-';
  const anciennes = await clesAvec(prefixe);
  const gardees = new Set(nouvelles.map(g => 'gaffe:' + g.id));
  // Une analyse plus précise peut changer d'avis : on retire les gaffes qui n'en sont plus.
  for (const cle of anciennes) if (!gardees.has(cle)) { await supprimer(cle); supprimerEnLigne('gaffes', cle.slice(6)); }
  for (const g of nouvelles) {
    const ancienne = await lire('gaffe:' + g.id);
    // On ne réécrit que si c'est nouveau (sinon on garde le suivi d'entraînement tel quel).
    if (!ancienne) await sauverGaffe(g);
    else if (ancienne.meilleur !== g.meilleur || ancienne.classe !== g.classe) await sauverGaffe(fusionner(ancienne, g));
  }
  afficherGaffes();
}

// Une seule fois (ou quand le réglage change) : extraire les gaffes des analyses déjà faites.
// (Range aussi les coups brillants et les bilans pour le classement.)
async function extraireToutesLesGaffes() {
  const cle = pseudo + reglages.erreursAussi + '-v3';
  if (!pseudo || localStorage.getItem('gaffes-extraites') === cle) return;
  for (const p of toutesParties) {
    const res = await lire('analyse:' + p.id);
    if (!res) continue;
    await rangerBrillants(p, res); // (même si l'analyse n'est pas finie)
    if (res.profondeur >= Math.min(reglages.profondeur, 22)) {
      await rangerGaffes(p, res);
      await rangerBilan(p, res);
    }
  }
  try { localStorage.setItem('gaffes-extraites', cle); } catch (e) {}
  afficherGaffes();
  afficherBrillants();
  publierStats();
}

async function toutesGaffes() {
  const liste = [];
  for (const cle of await clesAvec('gaffe:')) {
    const g = await lire(cle);
    if (g && (!pseudo || !g.pseudo || g.pseudo === pseudo)) liste.push(g);
  }
  return trier(liste);
}

// --- Liste des gaffes ---
async function afficherGaffes() {
  const gs = await toutesGaffes();
  const nbRevoir = gs.filter(aRevoir).length;
  const nbApprises = gs.filter(g => g.apprise).length;
  $('nb-gaffes').hidden = nbRevoir === 0;
  $('nb-gaffes').textContent = nbRevoir;
  if (!$('vue-accueil').hidden && !$('accueil').hidden) afficherMenu();
  if ($('vue-gaffes').hidden) return;
  if (!gs.length) {
    $('resume-gaffes').innerHTML = '';
    $('liste-gaffes').innerHTML = `<li class="vide">Aucune gaffe pour l'instant.<br>Analyse tes parties : chaque gaffe que tu fais sera rangée ici pour que tu puisses la rejouer.</li>`;
    return;
  }
  $('resume-gaffes').innerHTML = `
    <div class="stats">
      <div class="stat"><b>${gs.length}</b><span>Gaffes</span></div>
      <div class="stat"><b class="chiffre-rouge">${nbRevoir}</b><span>À revoir</span></div>
      <div class="stat"><b class="chiffre-vert">${nbApprises}</b><span>Apprises</span></div>
    </div>
    <button class="principal" id="btn-entrainer">${nbRevoir ? `S'entraîner (${nbRevoir} à revoir)` : 'Revoir toutes mes gaffes'}</button>`;
  $('btn-entrainer').addEventListener('click', () => {
    const ids = (nbRevoir ? gs.filter(aRevoir) : gs).map(g => g.id);
    ouvrirEntrainement(ids, 0);
  });
  const maintenant = Date.now();
  $('liste-gaffes').innerHTML = gs.map((g, k) => {
    let etat;
    if (g.apprise) etat = '<span class="etat-gaffe apprise">Apprise</span>';
    else if (aRevoir(g)) etat = '<span class="etat-gaffe revoir">À revoir</span>';
    else etat = `<span class="etat-gaffe plustard">Dans ${Math.max(1, Math.round((g.prochaine - maintenant) / 86400000))} j</span>`;
    const date = new Date(g.datePartie * 1000).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' });
    return `<li><button class="ligne-gaffe" data-k="${k}">${iconeClasse(g.classe, 28)}
      <span><b>${echapper(g.numero)}</b> <small>contre ${echapper(g.adversaire)} (${echapper(g.eloAdversaire)}) · ${date} · ${g.reussites || 0}/${g.essais || 0} réussi${(g.reussites || 0) > 1 ? 's' : ''}</small></span>${etat}</button></li>`;
  }).join('');
  $('liste-gaffes').onclick = e => {
    const b = e.target.closest('.ligne-gaffe');
    if (b) ouvrirEntrainement(gs.map(g => g.id), +b.dataset.k);
  };
}

// --- L'entraînement (réutilise l'écran de partie) ---
function modeEntrainement(oui) {
  $('btn-bilan').style.visibility = '';   // (caché seulement pour un coup brillant)
  $('btn-bilan').querySelector('span').textContent = 'Bilan';
  ouv = null;                             // (on quitte l'entraînement aux ouvertures)
  $('barre-eval').style.visibility = '';
  $('ent-reessayer').querySelector('span').textContent = 'Réessayer';
  $('barre-entrainement').hidden = !oui;
  $('barre-partie').hidden = oui;
  $('graphe').hidden = oui;
  if (!oui) entrainement = null;
}

async function ouvrirEntrainement(ids, depart) {
  arreterAnalyse();
  entrainement = { ids, pos: depart };
  modeEntrainement(true);
  montrerEcran('partie');
  if (!cg) creerEchiquier();
  await chargerExercice(depart);
  ajusterTaille();
}

async function chargerExercice(k) {
  const e = entrainement;
  const g = await lire('gaffe:' + e.ids[k]);
  if (!g) return quitterEntrainement();
  Object.assign(e, { pos: k, gaffe: g, essai: null, etat: 'attente', compte: false, indice: false });
  // Faux « objet partie » pour réutiliser l'affichage des joueurs.
  const moi = { nom: nomAffiche() || 'Moi', elo: g.monElo }, adv = { nom: g.adversaire, elo: g.eloAdversaire };
  partie = { id: g.partieId, blanc: g.couleur === 'w' ? moi : adv, noir: g.couleur === 'w' ? adv : moi };
  historique = []; fens = [g.fen]; resultat = null; ply = 0; variante = null; apercu = null; progres = null;
  orientation = g.couleur === 'w' ? 'white' : 'black';
  $('titre-partie').textContent = `Mes gaffes · ${k + 1}/${e.ids.length}`;
  rafraichir();
}

function quitterEntrainement() {
  modeEntrainement(false);
  apercu = null;
  montrerEcran('appli');
  montrerOnglet(ongletActuel);
}

function rafraichirEntrainement() {
  const e = entrainement, g = e.gaffe;
  if (!g) return;
  const fen = e.essai ? e.essai.fen : g.fen;
  const jeu = new Chess(fen);
  const trait = jeu.turn() === 'w' ? 'white' : 'black';
  const maCouleur = g.couleur === 'w' ? 'white' : 'black';
  cg.set({
    fen, orientation, turnColor: trait, check: jeu.inCheck(),
    lastMove: e.essai ? [e.essai.from, e.essai.to] : undefined,
    movable: { color: e.etat === 'attente' ? maCouleur : undefined, dests: e.etat === 'attente' ? coupsLegaux(fen) : new Map() },
  });
  // Formes : indice (cercle sur la pièce à jouer), puis pastille + flèche du meilleur coup.
  const formesEnt = [];
  if (e.etat === 'attente' && e.indice) formesEnt.push({ orig: g.meilleur.slice(0, 2), brush: 'green' });
  if (e.etat === 'fini' && e.essai.classe) {
    formesEnt.push({ orig: e.essai.to, customSvg: { html: badgeCase(e.essai.classe) } });
    if (!e.essai.reussi) formesEnt.push({ orig: g.meilleur.slice(0, 2), dest: g.meilleur.slice(2, 4), brush: 'meilleur' });
  }
  cg.setAutoShapes(formesEnt);
  afficherJoueurs();
  $('barre-eval').classList.toggle('retournee', orientation === 'black');
  // Barre d'évaluation : cachée tant que tu n'as pas joué (sinon c'est un indice !).
  const s = e.etat === 'fini' ? e.essai.evalBlanc : null;
  $('eval-blanc').style.height = (s ? chancesGain(s) : 50) + '%';
  $('eval-texte').textContent = s ? texteScore(s, true).replace('+', '') : '';
  afficherCoachEntrainement();
  // Bande du bas : où on en est.
  const date = new Date(g.datePartie * 1000).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' });
  $('bande-coups').innerHTML = `<span class="num">Exercice ${e.pos + 1}/${e.ids.length} · contre ${echapper(g.adversaire)} · ${date} · série ${g.serie || 0}/3</span>`;
  $('ent-indice').disabled = e.etat !== 'attente' || e.indice;
  $('ent-reessayer').disabled = e.etat !== 'fini';
  $('ent-suivante').innerHTML = e.pos + 1 < e.ids.length
    ? 'Suivante <svg viewBox="0 0 24 24" width="20" height="20"><path d="M9 5l7 7-7 7" stroke="currentColor" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>'
    : 'Terminer';
}

function afficherCoachEntrainement() {
  const e = entrainement, g = e.gaffe, z = $('coach');
  const camp = g.fen.split(' ')[1] === 'w' ? 'Blancs' : 'Noirs';
  z.classList.toggle('reussi', e.etat === 'fini' && e.essai.reussi);
  z.classList.toggle('rate', e.etat === 'fini' && !e.essai.reussi);
  if (e.etat === 'attente') {
    const piece = new Chess(g.fen).get(g.meilleur.slice(0, 2));
    const nomPiece = piece ? { p: 'un pion', n: 'un cavalier', b: 'un fou', r: 'une tour', q: 'ta dame', k: 'ton roi' }[piece.type] : '';
    z.innerHTML =
      `<div class="coach-tete">${iconeClasse(g.classe, 26)}<span class="coach-titre">À toi de jouer (${camp})</span></div>` +
      `<div class="coach-ligne">Dans ta partie : <b style="color:${CLASSES[g.classe].texte}">${echapper(g.numero)}</b> (${CLASSES[g.classe].nom.toLowerCase()})</div>` +
      `<div class="coach-texte">${e.indice ? `Indice : le bon coup se joue avec ${nomPiece} (cerclé en vert).` : 'Trouve un meilleur coup que celui de la partie.'}</div>`;
    return;
  }
  if (e.etat === 'calcul') {
    z.innerHTML = `<div class="coach-tete"><span class="coach-titre">${echapper(e.essai.fr)}…</span></div><div class="coach-ligne">Stockfish vérifie ton coup…</div>`;
    return;
  }
  const es = e.essai;
  if (!es.classe) { z.innerHTML = `<div class="coach-tete"><span class="coach-titre">Impossible de vérifier ce coup</span></div><div class="coach-texte">Réessaie dans un instant.</div>`; return; }
  const memeGaffe = es.uci === g.coupJoue;
  const meilleurFr = sanFr(new Chess(g.fen).move(versCoup(g.meilleur)).san);
  let titre, ligne, texte = '';
  if (es.reussi) {
    titre = `Bravo ! ${es.fr} ${PHRASES[es.classe]}`;
    ligne = es.uci === g.meilleur ? `C'est exactement le coup de Stockfish.` : `Stockfish préférait <b>${echapper(meilleurFr)}</b>, mais ton coup est aussi bon.`;
    texte = !es.premier ? 'Bien ! Comme ce n\'était pas ton premier essai, elle reviendra : il faudra la trouver du premier coup.'
      : g.apprise ? 'Gaffe apprise : tu l\'as réussie 3 fois de suite.'
      : `Série : ${g.serie}/3. Elle reviendra dans quelques jours pour vérifier que c'est acquis.`;
  } else {
    titre = memeGaffe ? 'Encore la même gaffe…' : `${es.fr} ${PHRASES[es.classe]}`;
    const d = decrireCoup(g.fen, g.meilleur);
    ligne = `Meilleur : <b>${echapper(meilleurFr)}</b>${d.tags.length ? ' — ' + echapper(d.tags[0]) : ''}`;
    texte = pourquoiMauvais(g.fen, es.uci, es.lignesApres || []).join(' ') || 'Regarde la solution, puis réessaie.';
  }
  z.innerHTML =
    `<div class="coach-tete">${iconeClasse(es.classe, 26)}<span class="coach-titre">${echapper(titre)}</span>` +
    (es.evalBlanc ? `<span class="puce-eval ${chancesGain(es.evalBlanc) < 50 ? 'noir' : ''}">${texteScore(es.evalBlanc, true)}</span>` : '') + `</div>` +
    `<div class="coach-ligne">${ligne}</div><div class="coach-texte">${echapper(texte)}</div>`;
}

// Tu joues un coup pendant l'exercice.
async function essaiEntrainement(orig, dest) {
  const e = entrainement, g = e.gaffe;
  const jeu = new Chess(g.fen);
  const p = jeu.get(orig);
  const m = jeu.move({ from: orig, to: dest, promotion: p && p.type === 'p' && (dest[1] === '8' || dest[1] === '1') ? 'q' : undefined });
  sonDuCoup(m);
  const uci = uciDe(m);
  e.essai = { uci, san: m.san, fr: sanFr(m.san), fen: jeu.fen(), from: m.from, to: m.to };
  e.etat = 'calcul';
  rafraichir();
  try {
    if (uci === g.meilleur) {
      // Le coup de Stockfish : réponse immédiate.
      Object.assign(e.essai, { classe: 'meilleur', evalBlanc: versBlanc(g.lignes[0].score, g.fen) });
    } else if (uci === g.coupJoue) {
      // La même gaffe que dans la partie.
      Object.assign(e.essai, { classe: g.classe, lignesApres: g.lignesApres });
    } else {
      const ctx = { moteur, profondeur: Math.min(reglages.profondeur, 18), cloud: reglages.cloud, tables: reglages.tables, prioritaire: true };
      const avant = await evaluerPosition(g.fen, uci, ctx);
      const c = classerCoup({ fenAvant: g.fen, uci, lignes: avant.lignes, joue: avant.joue, elo: g.monElo, theorie: false });
      Object.assign(e.essai, { classe: c.classe, evalBlanc: versBlanc(avant.joue.score, g.fen) });
      if (!REUSSIS.includes(c.classe)) e.essai.lignesApres = (await evaluerPosition(e.essai.fen, null, ctx)).lignes;
    }
  } catch (err) { e.essai.classe = null; }
  if (entrainement !== e || !e.essai || e.essai.uci !== uci) return; // on a changé d'exercice entre-temps
  e.essai.reussi = REUSSIS.includes(e.essai.classe);
  e.etat = 'fini';
  // Seul le 1er essai compte pour la révision (sinon on pourrait tricher en réessayant).
  e.essai.premier = !e.compte;
  if (!e.compte && e.essai.classe) { e.compte = true; noterTentative(g, e.essai.reussi); await sauverGaffe(g); afficherGaffes(); }
  if (e.essai.reussi) setTimeout(() => jouerSon('fin'), 200);
  rafraichir();
}

$('ent-indice').addEventListener('click', () => { if (ouv) { boutonBot('indice'); return; } if (entrainement) { entrainement.indice = true; rafraichir(); } });
$('ent-reessayer').addEventListener('click', () => {
  if (ouv) { boutonBot('recommencer'); return; }
  if (!entrainement) return;
  Object.assign(entrainement, { essai: null, etat: 'attente' });
  apercu = null;
  rafraichir();
});
$('ent-solution').addEventListener('click', async () => {
  if (ouv) { boutonBot('solution'); return; }
  const e = entrainement;
  if (!e) return;
  const g = e.gaffe;
  // Regarder la solution avant d'avoir essayé = exercice raté.
  if (!e.compte) { e.compte = true; noterTentative(g, false); await sauverGaffe(g); afficherGaffes(); }
  voirLigne(g.fen, g.lignes[0].pv, 'Solution', versBlanc(g.lignes[0].score, g.fen));
});
$('ent-suivante').addEventListener('click', () => {
  if (ouv) { boutonBot('nouvelle'); return; }
  const e = entrainement;
  if (!e) return;
  apercu = null;
  if (e.pos + 1 < e.ids.length) chargerExercice(e.pos + 1);
  else { toast('Série terminée. Bien joué !'); quitterEntrainement(); }
});

// =====================================================================
// 9. COMPTES ET SAUVEGARDE EN LIGNE
// =====================================================================
function afficherCompte() {
  const z = $('zone-compte');
  if (!z) return;
  if (!comptesActifs()) {
    z.innerHTML = `<div class="petit">Les comptes ne sont pas encore activés pour cette appli. En attendant, tout reste enregistré sur ce téléphone.</div>`;
    return;
  }
  const u = utilisateurActuel();
  if (u) {
    z.innerHTML = `
      <div class="compte-connecte"><span class="avatar-rond" style="display:grid;place-items:center">${echapper((u.email || '?')[0].toUpperCase())}</span>
        <div style="min-width:0"><div class="grand">${echapper(u.email)}</div><div class="petit" id="etat-synchro">${echapper(etatSynchro || 'Connecté')}</div></div></div>
      <div class="boutons-ligne"><button class="secondaire" id="c-synchro">Synchroniser</button><button class="secondaire" id="c-deconnexion">Se déconnecter</button></div>`;
    $('c-synchro').addEventListener('click', () => synchroniser(true));
    $('c-deconnexion').addEventListener('click', async () => { await deconnecter(); toast('Déconnecté. Tes données restent sur ce téléphone.'); afficherCompte(); });
    return;
  }
  z.innerHTML = `<div class="petit">Crée un compte pour sauvegarder tes analyses et tes gaffes, et les retrouver sur tous tes appareils.</div>
    <button class="principal" id="c-connexion" style="width:100%;margin-top:12px">Se connecter ou créer un compte</button>`;
  $('c-connexion').addEventListener('click', () => ouvrirConnexion('compte'));
}

// --- L'écran de connexion (au démarrage, ou depuis le Profil) ---
// etape : 'compte' (e-mail + mot de passe) ou 'pseudo' (joueur chess.com)
function ouvrirConnexion(etape) {
  $('form-connexion').hidden = etape !== 'compte';
  $('form-pseudo').hidden = etape !== 'pseudo';
  $('cx-erreur').textContent = '';
  montrerEcran('connexion');
}
// Après la connexion : demander le pseudo si on ne le connaît pas, sinon aller au menu.
async function allerAuMenu() {
  if (!pseudo && utilisateurActuel()) {
    const profil = await lireProfil().catch(() => null);
    if (profil && profil.pseudo) await choisirPseudo(profil.pseudo);
  }
  if (!pseudo) return ouvrirConnexion('pseudo');
  montrerEcran('appli');
  montrerOnglet('accueil');
}
const actionCompte = async (f, message) => {
  $('cx-erreur').textContent = '';
  try {
    await f($('cx-email').value, $('cx-mdp').value);
    if (message) toast(message);
    localStorage.removeItem('sans-compte');
    await allerAuMenu();
  } catch (err) { $('cx-erreur').textContent = err.message; }
};
$('form-connexion').addEventListener('submit', e => { e.preventDefault(); actionCompte(connecter, 'Connecté !'); });
$('cx-creer').addEventListener('click', () => { $('cx-mdp').setAttribute('autocomplete', 'new-password'); actionCompte(creerCompte, 'Compte créé, bienvenue !'); });
$('cx-oubli').addEventListener('click', async () => {
  $('cx-erreur').textContent = '';
  try { await motDePasseOublie($('cx-email').value); toast('E-mail de réinitialisation envoyé.'); }
  catch (err) { $('cx-erreur').textContent = err.message; }
});
$('cx-sans-compte').addEventListener('click', () => { localStorage.setItem('sans-compte', '1'); allerAuMenu(); });

// Étape « pseudo chess.com » : on va au menu tout de suite, les parties arrivent en fond.
$('form-pseudo').addEventListener('submit', async e => {
  e.preventDefault();
  const v = $('pseudo').value.trim();
  if (!v) return;
  $('pseudo').blur();
  await choisirPseudo(v);
  montrerEcran('appli');
  montrerOnglet('accueil');
  await recuperer();
});

// Synchronisation : on compare la liste en ligne (dans le profil) avec ce qu'il y a
// sur le téléphone ; on télécharge ce qui manque, on envoie ce qui n'est pas en ligne.
let etatSynchro = '', synchroEnCours = false;
async function synchroniser(manuelle = false) {
  if (!utilisateurActuel() || synchroEnCours) return;
  synchroEnCours = true;
  const majEtat = t => { etatSynchro = t; const z = $('etat-synchro'); if (z) z.textContent = t; };
  majEtat('Synchronisation…');
  try {
    const profil = (await lireProfil()) || {};
    // Pseudo chess.com : retrouvé depuis le compte sur un nouvel appareil.
    if (profil.pseudo && !pseudo) {
      await choisirPseudo(profil.pseudo);
      afficherListe();
      afficherMenu();
    } else if (pseudo && profil.pseudo !== pseudo) await majProfil({ pseudo });

    let recues = 0, envoyees = 0;
    for (const [type, prefixe, dateDe] of [['analyses', 'analyse:', o => o.date || 0], ['gaffes', 'gaffe:', o => o.maj || 0]]) {
      const enLigne = profil[type] || {};
      const locales = {};
      for (const cle of await clesAvec(prefixe)) {
        const o = await lire(cle);
        if (o) locales[cleSure(cle.slice(prefixe.length))] = { id: cle.slice(prefixe.length), o };
      }
      // 1) Télécharger ce qui manque ici (ou qui est plus récent en ligne).
      for (const [cle, date] of Object.entries(enLigne)) {
        const loc = locales[cle];
        if (loc && dateDe(loc.o) >= date) continue;
        const r = await lireEnLigne(type, cle);
        if (!r) continue;
        await ecrire(prefixe + r.id, r.objet);
        if (type === 'analyses') resumes[r.id] = { w: r.objet.resume.w.precision, b: r.objet.resume.b.precision };
        recues++;
      }
      // 2) Envoyer ce qui n'est pas en ligne (analyses terminées seulement).
      for (const [cle, loc] of Object.entries(locales)) {
        if (type === 'analyses' && loc.o.profondeur < reglages.profondeur) continue;
        if (cle in enLigne && enLigne[cle] >= dateDe(loc.o)) continue;
        const objet = type === 'analyses' ? (({ brut, ...reste }) => reste)(loc.o) : loc.o;
        await sauverEnLigne(type, loc.id, objet, dateDe(loc.o));
        envoyees++;
      }
    }
    await ecrire('resumes', resumes);
    if (recues) { localStorage.removeItem('gaffes-extraites'); await extraireToutesLesGaffes(); }
    publierStats();
    afficherListe();
    afficherGaffes();
    majEtat(`Synchronisé à ${new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}` +
      (recues || envoyees ? ` · ${recues} reçu${recues > 1 ? 's' : ''}, ${envoyees} envoyé${envoyees > 1 ? 's' : ''}` : ''));
    if (manuelle) toast('Synchronisation terminée.');
  } catch (e) {
    majEtat('Synchronisation impossible : ' + e.message);
  } finally {
    synchroEnCours = false;
  }
}

// =====================================================================
// 10. RUBRIQUE « COUPS BRILLANTS » : pourquoi c'est brillant + la ligne de Stockfish
// =====================================================================
let brillantOuvert = null; // le coup brillant affiché (ou null)

// Après une analyse : range tes coups brillants (« brillant:<id> »).
async function rangerBrillants(p, res) {
  if (!pseudo) return;
  const prefixe = 'brillant:' + cleSure(p.id) + '-';
  const nouveaux = extraireBrillants(p, res, pseudo).map(b => ({ ...b, pseudo }));
  const gardes = new Set(nouveaux.map(b => 'brillant:' + b.id));
  // Une analyse plus précise peut changer d'avis : on retire ceux qui n'en sont plus.
  for (const cle of await clesAvec(prefixe)) if (!gardes.has(cle)) await supprimer(cle);
  for (const b of nouveaux) await ecrire('brillant:' + b.id, b);
}

async function tousBrillants() {
  const liste = [];
  for (const cle of await clesAvec('brillant:')) {
    const b = await lire(cle);
    if (b && (!pseudo || b.pseudo === pseudo)) liste.push(b);
  }
  return liste.sort((x, y) => (y.datePartie - x.datePartie) || (x.index - y.index));
}

const NOM_OFFERT = { n: 'cavalier', b: 'fou', r: 'tour', q: 'dame' };
async function afficherBrillants() {
  if ($('vue-brillants').hidden) return;
  const bs = await tousBrillants();
  if (!bs.length) {
    $('resume-brillants').innerHTML = '';
    $('liste-brillants').innerHTML = `<li class="vide">Aucun coup brillant pour l'instant.<br>Analyse tes parties : chaque sacrifice réussi sera rangé ici, avec l'explication et la ligne de Stockfish.</li>`;
    return;
  }
  const parties = new Set(bs.map(b => b.partieId)).size;
  const debutMois = new Date(); debutMois.setDate(1); debutMois.setHours(0, 0, 0, 0);
  const ceMois = bs.filter(b => b.datePartie * 1000 >= debutMois.getTime()).length;
  $('resume-brillants').innerHTML = `<div class="stats">
    <div class="stat"><b class="chiffre-brillant">${bs.length}</b><span>Coups brillants</span></div>
    <div class="stat"><b>${parties}</b><span>Parties</span></div>
    <div class="stat"><b>${ceMois}</b><span>Ce mois-ci</span></div></div>`;
  $('liste-brillants').innerHTML = bs.map(b => {
    let offre = '';
    try { const o = pieceOfferte(b.fen, b.uci); if (o) offre = ` · sacrifie ${o.type === 'q' ? 'la' : o.type === 'r' ? 'une' : 'un'} ${NOM_OFFERT[o.type]}`; } catch (e) {}
    return `<li><button class="ligne-gaffe" data-id="${echapper(b.id)}">${iconeClasse('brillant', 28)}
      <span><b>${echapper(b.numero)}</b> <small>contre ${echapper(b.adversaire)} (${echapper(b.eloAdversaire)}) · ${new Date(b.datePartie * 1000).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' })}${offre}</small></span>${SVG_FLECHE}</button></li>`;
  }).join('');
}
$('liste-brillants').addEventListener('click', e => {
  const b = e.target.closest('button[data-id]');
  if (b) ouvrirBrillant(b.dataset.id);
});

// Ouvre un coup brillant : la position juste avant, l'explication, puis la ligne à rejouer.
async function ouvrirBrillant(id) {
  const b = await lire('brillant:' + id);
  if (!b) return;
  arreterAnalyse();
  modeEntrainement(false);
  brillantOuvert = b;
  // Faux « objet partie » pour réutiliser l'affichage des joueurs.
  const moi = { nom: nomAffiche() || 'Moi', elo: b.monElo }, adv = { nom: b.adversaire, elo: b.eloAdversaire };
  partie = { id: b.partieId, blanc: b.couleur === 'w' ? moi : adv, noir: b.couleur === 'w' ? adv : moi };
  historique = []; fens = [b.fen]; resultat = null; ply = 0; variante = null; progres = null;
  orientation = b.couleur === 'w' ? 'white' : 'black';
  montrerEcran('partie');
  $('titre-partie').textContent = 'Coup brillant';
  $('btn-bilan').style.visibility = 'hidden';
  $('graphe').hidden = true;
  if (!cg) creerEchiquier();
  voirLigne(b.fen, b.ligne, 'Coup brillant', b.score ? versBlanc(b.score, b.fen) : null);
  apercu.brillant = b;
  rafraichir();
  ajusterTaille();
}

function quitterBrillant() {
  brillantOuvert = null;
  apercu = null;
  modeEntrainement(false);
  montrerEcran('appli');
  montrerOnglet(ongletActuel);
}

// « Voir dans la partie » : ouvre la vraie partie, juste après ton coup brillant.
async function voirBrillantDansPartie() {
  const b = brillantOuvert;
  const p = b && toutesParties.find(x => String(x.id) === String(b.partieId));
  if (!p) { toast('Cette partie n\'est plus dans ta liste.'); return; }
  apercu = null;
  await ouvrirPartie(p);
  allerA(b.index + 1);
}

// =====================================================================
// 11. AMIS ET CLASSEMENT
// ---------------------------------------------------------------------
// Chacun publie sur son compte une petite fiche : son nom, et ses moyennes
// par période (semaine, mois, depuis toujours) calculées à partir de ses
// parties analysées. On ajoute un ami avec son code ami (6 caractères).
// =====================================================================
let periodeAmis = 'semaine';
let classementCharge = null; // { code, amis:[uid], joueurs:[{uid, nom, stats, moi}] }

// Bilan léger de chaque partie analysée (jamais effacé) → statistiques.
async function rangerBilan(p, res) {
  const b = bilanPartie(p, res, pseudo);
  if (!b) return;
  const bilans = (await lire('bilans')) || {};
  bilans[b.id] = { ...b, pseudo };
  await ecrire('bilans', bilans);
}
async function mesStats() {
  const bilans = Object.values((await lire('bilans')) || {}).filter(b => b.pseudo === pseudo);
  return calculerStats(bilans);
}
// Publie tes chiffres sur ta fiche (si tu es connecté).
async function publierStats() {
  if (!utilisateurActuel() || !pseudo) return;
  await publierJoueur({ nom: nomAffiche(), pseudo, stats: await mesStats() });
}

async function afficherAmis() {
  const z = $('contenu-amis');
  if (!comptesActifs()) {
    z.innerHTML = `<div class="carte"><div class="grand">Bientôt disponible</div>
      <div class="petit" style="margin-top:4px">Les amis et le classement ont besoin des comptes. Ils apparaîtront ici dès que les comptes seront activés.</div></div>`;
    return;
  }
  if (!utilisateurActuel()) {
    z.innerHTML = `<div class="carte"><div class="grand">Joue contre tes amis… au classement</div>
      <div class="petit" style="margin-top:4px">Connecte-toi pour ajouter des amis et comparer vos gaffes, vos coups brillants et votre précision.</div>
      <button class="principal" id="amis-connexion" style="width:100%;margin-top:12px">Se connecter ou créer un compte</button></div>`;
    $('amis-connexion').addEventListener('click', () => ouvrirConnexion('compte'));
    return;
  }
  if (!classementCharge) z.innerHTML = `<p class="info">Chargement du classement…</p>`;
  try {
    const moi = utilisateurActuel().uid;
    const code = await monCodeAmi();
    await publierStats();
    const profil = (await lireProfil()) || {};
    const amis = (profil.amis || []).filter(u => u !== moi);
    const fiches = (await Promise.all(amis.map(lireJoueur))).filter(Boolean);
    classementCharge = {
      code, amis,
      joueurs: [{ uid: moi, nom: nomAffiche() || 'Moi', stats: await mesStats(), moi: true }, ...fiches.map(f => ({ uid: f.uid, nom: f.nom || f.pseudo || '?', stats: f.stats }))],
    };
  } catch (e) {
    z.innerHTML = `<div class="carte petit">Classement indisponible : ${echapper(e.message)}</div>`;
    return;
  }
  rendreAmis();
}

const nfMoy = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function htmlClassement(titre, icone, cle, format, explication) {
  const lignes = classementCharge.joueurs.map(j => ({ j, v: valeursClassement(j.stats, periodeAmis) }));
  const avec = lignes.filter(l => l.v.parties > 0).sort((a, b) => b.v[cle] - a.v[cle]);
  const sans = lignes.filter(l => !l.v.parties);
  const ligne = (l, rang) => `<li class="ligne-classement${l.j.moi ? ' moi' : ''}">
      <span class="rang">${rang ?? '–'}</span>
      <span class="avatar-rond mini">${echapper((l.j.nom[0] || '?').toUpperCase())}</span>
      <span class="qui"><b>${echapper(l.j.nom)}${l.j.moi ? ' (toi)' : ''}</b><small>${l.v.parties ? `${l.v.parties} partie${l.v.parties > 1 ? 's' : ''}` : 'aucune partie analysée'}</small></span>
      <span class="valeur">${l.v.parties ? format(l.v[cle]) : '—'}</span></li>`;
  return `<div class="carte carte-liste">
    <div class="carte-titre"><span style="display:flex;align-items:center;gap:8px">${icone}${titre}</span><small>${explication}</small></div>
    <ul class="liste-simple">${avec.map((l, i) => ligne(l, i + 1)).join('')}${sans.map(l => ligne(l, null)).join('')}</ul></div>`;
}

function rendreAmis() {
  const c = classementCharge;
  const z = $('contenu-amis');
  const solo = c.amis.length === 0;
  z.innerHTML = `
    <div class="carte code-ami">
      <div><div class="petit">Ton code ami</div><div class="code">${echapper(c.code)}</div></div>
      <button class="secondaire" id="amis-partager">Partager</button>
    </div>
    <form class="carte ligne-pseudo" id="form-ami">
      <input id="code-ami" class="champ" placeholder="Code de ton ami" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="8" aria-label="Code ami">
      <button class="principal" type="submit">Ajouter</button>
    </form>
    ${solo ? '<p class="info">Ajoute un ami avec son code (il le trouve dans cet onglet), ou partage le tien.</p>' : ''}
    <div class="segments" role="tablist">
      ${[['semaine', 'Semaine'], ['mois', 'Mois'], ['tout', 'Toujours']].map(([k, n]) => `<button data-periode="${k}" class="${k === periodeAmis ? 'actif' : ''}">${n}</button>`).join('')}
    </div>
    ${htmlClassement('Meilleure précision', iconeClasse('meilleur', 22), 'precision', v => nf1.format(v), 'moyenne')}
    ${htmlClassement('Le plus de brillants', iconeClasse('brillant', 22), 'brillants', v => nfMoy.format(v), 'par partie')}
    ${htmlClassement('Le plus de gaffes', iconeClasse('gaffe', 22), 'gaffes', v => nfMoy.format(v), 'par partie')}
    ${solo ? '' : `<p class="section-titre">Mes amis</p><ul class="liste-carte">${c.joueurs.filter(j => !j.moi).map(j => `<li class="ligne-ami">
      <span class="avatar-rond mini">${echapper((j.nom[0] || '?').toUpperCase())}</span><b>${echapper(j.nom)}</b>
      <button class="lien discret" data-retirer="${echapper(j.uid)}">Retirer</button></li>`).join('')}</ul>`}
    <p class="note centre" style="margin:0 24px 24px">Seules les parties analysées dans l'appli comptent. Tes amis voient ton pseudo et tes moyennes, rien d'autre.</p>`;

  for (const b of z.querySelectorAll('.segments button')) b.addEventListener('click', () => { periodeAmis = b.dataset.periode; rendreAmis(); });
  $('amis-partager').addEventListener('click', async () => {
    const texte = `Ajoute-moi sur Analyse d'échecs avec mon code ami : ${c.code}\n${location.origin}${location.pathname}`;
    try { if (navigator.share) { await navigator.share({ title: 'Mon code ami', text: texte }); return; } } catch (e) { return; }
    toast((await copier(texte)) ? 'Code copié : envoie-le à ton ami.' : 'Ton code : ' + c.code);
  });
  $('form-ami').addEventListener('submit', async e => {
    e.preventDefault();
    const saisie = $('code-ami').value;
    $('code-ami').blur();
    try {
      const uid = await trouverParCode(saisie);
      if (!uid) { toast('Code inconnu. Vérifie les 6 caractères.'); return; }
      if (uid === utilisateurActuel().uid) { toast('C\'est ton propre code !'); return; }
      if (c.amis.includes(uid)) { toast('Vous êtes déjà amis.'); return; }
      await majProfil({ amis: [...c.amis, uid] });
      const fiche = await lireJoueur(uid);
      toast(`${fiche && fiche.nom ? fiche.nom : 'Ton ami'} a été ajouté.`);
      afficherAmis();
    } catch (err) { toast('Ajout impossible : ' + err.message); }
  });
  for (const b of z.querySelectorAll('[data-retirer]')) b.addEventListener('click', async () => {
    await majProfil({ amis: c.amis.filter(u => u !== b.dataset.retirer) });
    afficherAmis();
  });
}

// =====================================================================
// 12. ENTRAÎNEMENT : hub, puis entraînement aux ouvertures
// ---------------------------------------------------------------------
// Parcours : Entraînement → Ouvertures → Blancs ou Noirs → une ouverture →
//   - « Étudier les variantes » : on parcourt chaque variante coup par coup
//     (▶ avance ; à la fin d'une variante, ▶ passe à la suivante, depuis
//     l'endroit où elles se séparent) ;
//   - « S'entraîner contre le bot » : le bot joue une variante au hasard,
//     tu dois répondre avec les coups de la théorie. À la fin : « Bravo ! ».
// Les variantes validées sont gardées dans le téléphone (« ouv-valides »).
// =====================================================================
let ouv = null;              // étude ou bot en cours (ou null)
let ecranEnt = { ecran: 'hub', couleur: 'w', idx: null, recherche: '' };
let valides = null;          // { coups de la variante : date de validation }
const ouvertureIdx = d => d.idx;

async function chargerValides() { if (!valides) valides = (await lire('ouv-valides')) || {}; return valides; }
const nbValidees = idx => lignesDe(idx).feuilles.filter(l => valides[l.cle]).length;

// Les coups « 1.e4 c5 2.Cf3 » en français, numérotés.
function coupsNumerotes(san, max = 99) {
  return san.slice(0, max).map((c, i) => (i % 2 === 0 ? `${i / 2 + 1}.` : '') + sanFr(c)).join(' ') + (san.length > max ? ' …' : '');
}
const SVG_RETOUR = '<svg viewBox="0 0 24 24" width="24" height="24"><path d="M15 5l-7 7 7 7" stroke="currentColor" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const SVG_LIVRE = '<svg viewBox="0 0 24 24" width="26" height="26"><path d="M4 5c3-1.3 5.7-1.3 8 .6v14c-2.3-1.9-5-1.9-8-.6zM20 5c-3-1.3-5.7-1.3-8 .6v14c2.3-1.9 5-1.9 8-.6z" stroke="currentColor" stroke-width="1.9" fill="none" stroke-linejoin="round"/></svg>';

// Petit échiquier figé (aperçu d'une ouverture), dessiné avec les pièces choisies dans les réglages.
function htmlMiniPlateau(fen, couleur) {
  const rangees = fen.split(' ')[0].split('/');
  let cases = [];
  rangees.forEach((r, i) => {
    let c = 0;
    for (const ch of r) {
      if (/\d/.test(ch)) { for (let k = 0; k < +ch; k++) cases.push({ i, c: c++, p: null }); }
      else cases.push({ i, c: c++, p: (ch === ch.toUpperCase() ? 'w' : 'b') + ch.toUpperCase() });
    }
  });
  if (couleur === 'b') cases = cases.reverse();
  return `<div class="mini-plateau" aria-hidden="true">${cases.map(x =>
    `<div class="${(x.i + x.c) % 2 ? 'f' : 'c'}">${x.p ? `<span class="piece-${x.p}"></span>` : ''}</div>`).join('')}</div>`;
}

// --- L'onglet Entraînement : en-tête + contenu selon l'écran ---
async function afficherEntrainement() {
  const e = ecranEnt, z = $('contenu-entrainement'), tete = $('entete-entrainement');
  await chargerValides();
  if (e.ecran === 'hub') {
    tete.className = 'entete-vue';
    tete.innerHTML = `<h1>Entraînement</h1><button class="avatar-rond bouton-profil" aria-label="Mon profil">${echapper((nomAffiche()[0] || '?').toUpperCase())}</button>`;
    tete.querySelector('.bouton-profil').addEventListener('click', () => montrerOnglet('profil'));
    const gs = await toutesGaffes();
    const nbRevoir = gs.filter(aRevoir).length;
    const nbVal = Object.keys(valides).length;
    z.innerHTML = `
      <button class="carte carte-hub" data-aller="ouvertures"><span class="icone-hub">${SVG_LIVRE}</span>
        <div><div class="grand">Ouvertures</div><div class="petit">121 ouvertures, 3 865 variantes${nbVal ? ` · ${nbVal} validée${nbVal > 1 ? 's' : ''}` : ''}</div></div>${SVG_FLECHE}</button>
      <button class="carte carte-hub" data-aller="gaffes"><span class="icone-hub">${iconeClasse('gaffe', 30)}</span>
        <div><div class="grand">Rejouer mes gaffes</div><div class="petit">${gs.length ? `${nbRevoir} à revoir · ${gs.length} au total` : 'Tes gaffes analysées, à rejouer'}</div></div>${SVG_FLECHE}</button>
      <div class="carte carte-bientot"><div class="grand">Bientôt</div><div class="petit">D'autres entraînements arrivent : finales, tactiques…</div></div>`;
    z.onclick = ev => {
      const b = ev.target.closest('[data-aller]');
      if (!b) return;
      if (b.dataset.aller === 'gaffes') montrerOnglet('gaffes');
      else { ecranEnt = { ...ecranEnt, ecran: 'ouvertures' }; afficherEntrainement(); }
    };
    return;
  }
  // En-tête avec retour
  tete.className = 'entete-vue entete-retour';
  const titre = e.ecran === 'ouvertures' ? 'Ouvertures' : '';
  tete.innerHTML = `<button class="bouton-icone" id="ent-retour" aria-label="Retour">${SVG_RETOUR}</button><h1>${titre}</h1>`;
  $('ent-retour').addEventListener('click', () => {
    ecranEnt = { ...ecranEnt, ecran: e.ecran === 'ouverture' ? 'ouvertures' : 'hub' };
    afficherEntrainement();
    window.scrollTo(0, 0);
  });
  if (!z.dataset.charge) z.innerHTML = '<p class="info">Chargement des ouvertures…</p>';
  await chargerRepertoire();
  z.dataset.charge = '1';
  if (e.ecran === 'ouvertures') afficherListeOuvertures();
  else afficherFicheOuverture();
}

// --- Liste des ouvertures (Blancs / Noirs, recherche) ---
function afficherListeOuvertures() {
  const e = ecranEnt, z = $('contenu-entrainement');
  const { miennes, adverses } = ouverturesPour(e.couleur);
  const q = e.recherche.trim().toLowerCase();
  const filtre = o => !q || o.nom.toLowerCase().includes(q) || o.nomEn.toLowerCase().includes(q) || o.eco.toLowerCase().includes(q);
  const ligne = o => {
    const tot = lignesDe(o.idx).feuilles.length, v = nbValidees(o.idx);
    return `<li><button class="ligne-ouverture" data-idx="${o.idx}">
      <span class="milieu"><b>${echapper(o.nom)}</b><small>${o.nom !== o.nomEn ? echapper(o.nomEn) + ' · ' : ''}${echapper(o.eco)} · ${tot} variante${tot > 1 ? 's' : ''}</small></span>
      ${v ? `<span class="badge-valide">${v}/${tot}</span>` : ''}${SVG_FLECHE}</button></li>`;
  };
  const m = miennes.filter(filtre), a = adverses.filter(filtre);
  z.innerHTML = `
    <div class="segments segments-couleur" role="tablist">
      <button data-couleur="w" class="${e.couleur === 'w' ? 'actif' : ''}"><i class="pion-b"></i>Avec les Blancs</button>
      <button data-couleur="b" class="${e.couleur === 'b' ? 'actif' : ''}"><i class="pion-n"></i>Avec les Noirs</button>
    </div>
    <input id="recherche-ouv" class="champ champ-large" placeholder="Chercher une ouverture (nom, code ECO…)" value="${echapper(e.recherche)}" aria-label="Chercher une ouverture">
    ${m.length ? `<p class="section-titre">${e.couleur === 'w' ? 'Ouvertures des Blancs' : 'Défenses des Noirs'}</p><ul class="liste-carte">${m.map(ligne).join('')}</ul>` : ''}
    ${a.length ? `<p class="section-titre">${e.couleur === 'w' ? 'Face aux défenses des Noirs' : 'Face aux ouvertures des Blancs'}</p><ul class="liste-carte">${a.map(ligne).join('')}</ul>` : ''}
    ${!m.length && !a.length ? '<p class="info">Aucune ouverture ne correspond.</p>' : ''}
    <p class="note centre" style="margin:0 24px 24px">Base libre de Lichess (3 865 variantes nommées). Noms des variantes en anglais, comme dans la plupart des livres.</p>`;
  for (const b of z.querySelectorAll('[data-couleur]')) b.addEventListener('click', () => { ecranEnt.couleur = b.dataset.couleur; afficherListeOuvertures(); });
  $('recherche-ouv').addEventListener('input', ev => {
    ecranEnt.recherche = ev.target.value;
    const pos = ev.target.selectionStart;
    afficherListeOuvertures();
    const champ = $('recherche-ouv'); champ.focus(); champ.setSelectionRange(pos, pos);
  });
  z.onclick = ev => {
    const b = ev.target.closest('.ligne-ouverture');
    if (!b) return;
    ecranEnt = { ...ecranEnt, ecran: 'ouverture', idx: +b.dataset.idx };
    afficherEntrainement();
    window.scrollTo(0, 0);
  };
}

// --- Fiche d'une ouverture : aperçu, progression, étude, bot, liste des variantes ---
function afficherFicheOuverture() {
  const e = ecranEnt, z = $('contenu-entrainement');
  const o = ouvertureNo(e.idx), d = lignesDe(e.idx);
  const princ = lignePrincipale(e.idx);
  const jeu = new Chess();
  for (const c of princ.san) jeu.move(c);
  const tot = d.feuilles.length, v = nbValidees(e.idx);
  $('entete-entrainement').querySelector('h1').textContent = o.nom;
  z.innerHTML = `
    <div class="carte fiche-ouverture">
      ${htmlMiniPlateau(jeu.fen(), e.couleur)}
      <div class="fiche-texte">
        <div class="petit">${echapper(o.nomEn)} · ${echapper(o.eco)}</div>
        <div class="fiche-coups">${echapper(coupsNumerotes(princ.san))}</div>
        <div class="petit">Tu joues avec les <b>${e.couleur === 'w' ? 'Blancs' : 'Noirs'}</b></div>
      </div>
    </div>
    <div class="carte">
      <div class="carte-titre" style="margin-bottom:8px"><span>Variantes validées</span><span>${v} / ${tot}</span></div>
      <div class="progression" style="margin:0 0 14px"><div style="width:${tot ? 100 * v / tot : 0}%"></div></div>
      <div class="boutons-fiche">
        <button class="principal" id="fiche-bot">S'entraîner contre le bot</button>
        <button class="secondaire" id="fiche-etude">Étudier les variantes coup par coup</button>
      </div>
    </div>
    <p class="section-titre">Les ${tot} variante${tot > 1 ? 's' : ''}</p>
    <ul class="liste-carte" id="liste-variantes">${d.feuilles.map((l, k) => `<li><button class="ligne-variante" data-k="${k}">
      <span class="milieu"><b>${echapper(nomFr(l.nom))}</b><small>${echapper(coupsNumerotes(l.san, 12))}</small></span>
      ${valides[l.cle] ? '<span class="coche" aria-label="Validée">✓</span>' : ''}</button></li>`).join('')}</ul>`;
  $('fiche-bot').addEventListener('click', () => lancerBot(e.idx, e.couleur));
  $('fiche-etude').addEventListener('click', () => lancerEtude(e.idx, e.couleur, 0));
  $('liste-variantes').addEventListener('click', ev => {
    const b = ev.target.closest('[data-k]');
    if (b) lancerEtude(e.idx, e.couleur, +b.dataset.k);
  });
}

// --- L'écran d'échiquier en mode ouverture ---
function preparerEcranOuverture(titre) {
  const o = ouv;
  partie = { id: 'ouverture', blanc: { nom: 'Blancs', elo: '' }, noir: { nom: 'Noirs', elo: '' } };
  historique = []; fens = [new Chess().fen()]; resultat = null; ply = 0; variante = null; apercu = null; progres = null; brillantOuvert = null;
  orientation = o.couleur === 'w' ? 'white' : 'black';
  montrerEcran('partie');
  $('titre-partie').textContent = titre;
  $('graphe').hidden = true;
  $('barre-eval').style.visibility = 'hidden'; // pas d'évaluation : on apprend la théorie
  $('btn-bilan').querySelector('span').textContent = 'Variantes';
  if (!cg) creerEchiquier();
  rafraichir();
  ajusterTaille();
}

// Rejoue des coups (uci) depuis le début ; renvoie { jeu, dernier }.
function rejouer(coups) {
  const jeu = new Chess();
  let dernier = null;
  for (const u of coups) dernier = jeu.move(versCoup(u));
  return { jeu, dernier };
}
const coupsAffiches = () => (ouv.type === 'etude' ? ouv.d.feuilles[ouv.k].uci.slice(0, ouv.pos) : ouv.coups);

function rafraichirOuverture() {
  const o = ouv;
  const coups = coupsAffiches();
  const { jeu, dernier } = rejouer(coups);
  const fen = jeu.fen();
  const trait = jeu.turn() === 'w' ? 'white' : 'black';
  const maCouleur = o.couleur === 'w' ? 'white' : 'black';
  const aMoi = o.type === 'etude' || (!o.fini && !o.botReflechit && trait === maCouleur);
  cg.set({
    fen, orientation, turnColor: trait, check: jeu.inCheck(),
    lastMove: dernier ? [dernier.from, dernier.to] : undefined,
    movable: aMoi ? { color: o.type === 'etude' ? trait : maCouleur, dests: coupsLegaux(fen) } : { color: undefined, dests: new Map() },
  });
  // Joueurs
  const nomMoi = nomAffiche() || 'Toi';
  const carte = c => `<span class="avatar ${c === 'w' ? 'b' : 'n'}">${c === 'w' ? 'B' : 'N'}</span><span class="nom">${
    o.type === 'bot' ? (c === o.couleur ? echapper(nomMoi) : 'Bot (théorie)') : (c === 'w' ? 'Blancs' : 'Noirs')}</span>`;
  $('joueur-haut').innerHTML = carte(o.couleur === 'w' ? 'b' : 'w');
  $('joueur-bas').innerHTML = carte(o.couleur);
  const nom = nomPosition(o.d, coups);
  if (o.type === 'etude') rafraichirEtude(coups, nom); else rafraichirBot(coups, nom, aMoi);
}

// ---------- Mode ÉTUDE ----------
function lancerEtude(idx, couleur, k = 0) {
  arreterAnalyse();
  modeEntrainement(false);
  ouv = { type: 'etude', idx, couleur, d: lignesDe(idx), k, pos: 0 };
  preparerEcranOuverture('Étude · ' + ouvertureNo(idx).nom);
}

function rafraichirEtude(coups, nom) {
  const o = ouv, L = o.d.feuilles[o.k], N = o.d.feuilles.length;
  const suites = suitesTheoriques(o.d, coups);
  const prochain = L.uci[o.pos];
  // Flèches : le coup de la variante (vert), les autres coups de théorie (bleu pâle).
  cg.setAutoShapes(suites.map(s => ({ orig: s.uci.slice(0, 2), dest: s.uci.slice(2, 4), brush: s.uci === prochain ? 'green' : 'theorie' })));
  const fin = o.pos >= L.uci.length;
  const autres = suites.filter(s => s.uci !== prochain);
  let texte;
  if (fin) texte = o.k + 1 < N ? `Fin de la variante. ▶ passe à la suivante (${o.k + 2}/${N}).` : 'Fin de la dernière variante : tu as tout vu !';
  else if (autres.length) texte = `Ici, la théorie connaît aussi : ${autres.slice(0, 4).map(s => `<button class="lien-coup" data-coup="${s.uci}">${echapper(sanFr(s.san))}</button>${s.nom ? ` <span class="sous">(${echapper(nomCourt(s.nom))})</span>` : ''}`).join(', ')}${autres.length > 4 ? ` et ${autres.length - 4} autre${autres.length - 4 > 1 ? 's' : ''}` : ''}.`;
  else texte = `Coup suivant : <b>${echapper(sanFr(L.san[o.pos]))}</b> (seul coup de théorie ici).`;
  $('coach').classList.remove('reussi', 'rate');
  $('coach').innerHTML =
    `<div class="coach-tete"><span class="coach-titre">${echapper(nom ? nomFr(nom) : ouvertureNo(o.idx).nom)}</span><span class="puce-eval">${o.k + 1}/${N}</span></div>` +
    `<div class="coach-ligne">Variante : <b>${echapper(nomCourt(L.nom))}</b> · coup ${o.pos}/${L.uci.length}</div>` +
    `<div class="coach-texte">${texte}</div>` +
    `<div class="coach-actions">${fin && o.k + 1 < N ? '<button class="vert" data-action="etude-suivante">Variante suivante ▶</button>' : ''}<button class="gris" data-action="etude-bot">M'entraîner sur cette variante</button></div>`;
  // Bande : les coups de la variante (touche un coup pour y aller)
  const z = $('bande-coups');
  z.innerHTML = L.san.map((c, i) => (i % 2 === 0 ? `<span class="num">${i / 2 + 1}.</span>` : '') +
    `<button class="coup${i === o.pos - 1 ? ' courant' : ''}${i >= o.pos ? ' a-venir' : ''}" data-etude="${i + 1}">${echapper(sanFr(c))}</button>`).join('');
  const cur = z.querySelector('.courant');
  z.scrollLeft = cur ? cur.offsetLeft - z.clientWidth / 2 + cur.clientWidth / 2 : 0;
}
// Nom court : la variante sans la famille (« Najdorf Variation »), sinon le nom de famille en français.
const nomCourt = nom => (nom.includes(': ') ? nom.split(': ').slice(1).join(': ') : nomFr(nom));

function naviguerEtude(sens) {
  const o = ouv;
  if (o.type !== 'etude') return;
  const L = o.d.feuilles[o.k];
  if (sens === 'debut') o.pos = 0;
  else if (sens === 'prec') o.pos = Math.max(0, o.pos - 1);
  else if (sens === 'fin') o.pos = L.uci.length;
  else if (sens === 'suiv') {
    if (o.pos < L.uci.length) {
      const { jeu } = rejouer(L.uci.slice(0, o.pos));
      sonDuCoup(jeu.move(versCoup(L.uci[o.pos])));
      o.pos++;
    } else if (o.k + 1 < o.d.feuilles.length) return variantesuivante();
  }
  rafraichir();
}
// Variante suivante : on reprend là où elle se sépare de la précédente.
function variantesuivante() {
  const o = ouv, avant = o.d.feuilles[o.k];
  o.k++;
  const L = o.d.feuilles[o.k];
  let commun = 0;
  while (commun < L.uci.length && avant.uci[commun] === L.uci[commun]) commun++;
  o.pos = Math.min(commun, L.uci.length);
  toast(`Variante ${o.k + 1}/${o.d.feuilles.length} : ${nomCourt(L.nom)}`, 2500);
  rafraichir();
}
// Choisir un coup dans l'étude (sur l'échiquier ou dans le texte du coach).
function coupEtude(uci) {
  const o = ouv, coups = [...coupsAffiches(), uci];
  const L = o.d.feuilles[o.k];
  if (commencePar(L, coups)) o.pos = coups.length;
  else {
    const k = o.d.feuilles.findIndex(l => commencePar(l, coups));
    if (k < 0) { toast('Ce coup n\'est pas dans la théorie de cette ouverture.'); rafraichir(); return; }
    o.k = k; o.pos = coups.length;
  }
  const { jeu } = rejouer(coups.slice(0, -1));
  sonDuCoup(jeu.move(versCoup(uci)));
  rafraichir();
}

function ouvrirListeVariantes() {
  const o = ouv;
  ouvrirFeuille(`Variantes · ${ouvertureNo(o.idx).nom}`, `<div class="encadre">${o.d.feuilles.map((l, k) =>
    `<button class="ligne-cliquable" data-variante="${k}"><span><b>${k + 1}. ${echapper(nomFr(l.nom))}</b>${valides[l.cle] ? ' <span class="coche">✓</span>' : ''}<br>
     <span class="sous">${echapper(coupsNumerotes(l.san, 14))}</span></span><span class="voir">${o.type === 'etude' ? 'Voir' : 'Jouer'} ▶</span></button>`).join('')}</div>`);
}
$('feuille-contenu').addEventListener('click', e => {
  const b = e.target.closest('[data-variante]');
  if (!b || !ouv) return;
  const k = +b.dataset.variante;
  fermerFeuille();
  if (ouv.type === 'etude') { ouv.k = k; ouv.pos = 0; rafraichir(); }
  else lancerBot(ouv.idx, ouv.couleur, ouv.d.feuilles[k]);
});

// ---------- Mode BOT ----------
function choisirCible(d, coups) {
  let possibles = feuillesAvec(d, coups);
  // Tant qu'on est au début, on préfère l'ordre de coups principal de l'ouverture
  // (ex. 1.d4 d5 2.c4 pour le Gambit dame, plutôt qu'une transposition par 1.Cf3).
  const racine = lignePrincipale(ouvertureIdx(d)).uci;
  if (coups.length < racine.length) {
    const principales = possibles.filter(l => racine.every((u, i) => l.uci[i] === u));
    if (principales.length) possibles = principales;
  }
  const nouvelles = possibles.filter(l => !valides[l.cle]); // d'abord celles pas encore validées
  const choix = nouvelles.length ? nouvelles : possibles;
  return choix[Math.floor(Math.random() * choix.length)];
}

async function lancerBot(idx, couleur, cible = null) {
  await chargerValides();
  arreterAnalyse();
  modeEntrainement(true);
  $('bravo').hidden = true;
  const d = lignesDe(idx);
  ouv = { type: 'bot', idx, couleur, d, coups: [], erreurs: 0, aide: false, indice: false, solution: false, fini: false,
          message: '', essaisIci: 0, botReflechit: false, cible: cible || choisirCible(d, []) };
  $('ent-reessayer').querySelector('span').textContent = 'Recommencer';
  $('ent-suivante').textContent = 'Nouvelle';
  preparerEcranOuverture('Contre le bot · ' + ouvertureNo(idx).nom);
  // Le bot joue d'abord si tu as les Noirs.
  if (couleur === 'b') botJoue();
}

function botJoue() {
  const o = ouv;
  o.botReflechit = true;
  rafraichir();
  setTimeout(() => {
    if (ouv !== o) return; // on a quitté entre-temps
    const u = o.cible.uci[o.coups.length];
    const { jeu } = rejouer(o.coups);
    sonDuCoup(jeu.move(versCoup(u)));
    o.coups.push(u);
    o.botReflechit = false;
    o.essaisIci = 0; o.indice = false; o.solution = false;
    if (o.coups.length >= o.cible.uci.length) finirBot(); else rafraichir();
  }, 600);
}

function coupBot(uci, m) {
  const o = ouv;
  const nouveaux = [...o.coups, uci];
  const possibles = feuillesAvec(o.d, nouveaux);
  if (!possibles.length) {
    // Pas un coup de théorie : on le refuse (la pièce revient) et on compte l'erreur.
    o.erreurs++; o.essaisIci++;
    if (o.essaisIci >= 2) o.indice = true;
    o.message = o.essaisIci >= 2 ? 'Ce n\'est toujours pas la théorie. Indice : la pièce à jouer est entourée en vert.'
      : 'Ce coup n\'est pas dans la théorie de cette ouverture. Réessaie.';
    rafraichir();
    return;
  }
  sonDuCoup(m);
  o.coups = nouveaux;
  o.message = '';
  o.essaisIci = 0; o.indice = false; o.solution = false;
  // Un autre coup de théorie que celui prévu : très bien, le bot suit cette nouvelle variante.
  if (!commencePar(o.cible, nouveaux)) { o.cible = choisirCible(o.d, nouveaux); o.message = 'Bien : c\'est aussi de la théorie. Le bot s\'adapte.'; }
  if (o.coups.length >= o.cible.uci.length) finirBot(); else botJoue();
}

function rafraichirBot(coups, nom, aMoi) {
  const o = ouv;
  const attendu = o.cible.uci[coups.length];
  const formesBot = [];
  if (aMoi && attendu && o.solution) formesBot.push({ orig: attendu.slice(0, 2), dest: attendu.slice(2, 4), brush: 'green' });
  else if (aMoi && attendu && o.indice) formesBot.push({ orig: attendu.slice(0, 2), brush: 'green' });
  cg.setAutoShapes(formesBot);
  let ligne;
  if (o.fini) ligne = 'Variante terminée.';
  else if (o.botReflechit) ligne = 'Le bot joue…';
  else ligne = '<b>À toi de jouer</b> : le coup de la théorie.';
  const texte = o.message || (o.solution ? `Solution : <b>${echapper(sanFr(o.cible.san[coups.length]))}</b> (la variante ne sera pas validée cette fois).`
    : `Coup ${Math.floor(coups.length / 2) + 1} · ${o.erreurs} erreur${o.erreurs > 1 ? 's' : ''}`);
  const z = $('coach');
  z.classList.toggle('rate', !!o.message && !o.message.startsWith('Bien'));
  z.classList.toggle('reussi', o.fini && !o.aide);
  z.innerHTML =
    `<div class="coach-tete">${SVG_LIVRE}<span class="coach-titre">${echapper(nom ? nomFr(nom) : 'Position de départ')}</span></div>` +
    `<div class="coach-ligne">${ligne}</div><div class="coach-texte">${texte}</div>` +
    `<div class="coach-progres"><div style="width:${100 * coups.length / o.cible.uci.length}%"></div></div>`;
  // Bande : les coups joués
  const b = $('bande-coups');
  b.innerHTML = coups.length ? coupsNumerotes(o.cible.san.slice(0, coups.length)).split(' ').map(t =>
    /^\d+\.$/.test(t) ? `<span class="num">${t}</span>` : `<span class="coup">${echapper(t)}</span>`).join('') : '<span class="num">Les coups joués s\'afficheront ici.</span>';
  b.scrollLeft = b.scrollWidth;
  $('ent-indice').disabled = !aMoi || o.fini || o.indice || o.solution;
  $('ent-solution').disabled = !aMoi || o.fini || o.solution;
  $('ent-reessayer').disabled = false;
}

function boutonBot(action) {
  const o = ouv;
  if (o.type !== 'bot') return;
  if (action === 'indice') { o.indice = true; o.message = 'Indice : la pièce à jouer est entourée en vert.'; rafraichir(); }
  else if (action === 'solution') { o.solution = true; o.aide = true; o.message = ''; rafraichir(); }
  else if (action === 'recommencer') lancerBot(o.idx, o.couleur, o.cible);
  else if (action === 'nouvelle') lancerBot(o.idx, o.couleur);
}

async function finirBot() {
  const o = ouv;
  o.fini = true;
  if (!o.aide) {
    valides[o.cible.cle] = Date.now();
    await ecrire('ouv-valides', valides);
  }
  rafraichir();
  setTimeout(() => jouerSon('fin'), 150);
  // L'écran « Bravo »
  const nom = nomFr(o.cible.nom);
  $('contenu-bravo').innerHTML = o.aide ? `
      <div class="bravo-icone neutre">${SVG_LIVRE}</div>
      <h2>Variante terminée</h2>
      <p class="bravo-nom">${echapper(nom)}</p>
      <p class="petit">Tu as regardé la solution : rejoue-la sans aide pour la valider.</p>
      <button class="principal" data-bravo="rejouer">Rejouer cette variante</button>
      <button class="secondaire" data-bravo="nouvelle">Nouvelle variante</button>
      <button class="lien" data-bravo="quitter">Retour à l'ouverture</button>` : `
      <div class="bravo-icone">${iconeClasse('brillant', 64)}</div>
      <h2>Bravo !</h2>
      <p>Tu as validé la variante</p>
      <p class="bravo-nom">${echapper(nom)}</p>
      <p class="petit">${echapper(coupsNumerotes(o.cible.san, 16))}</p>
      <p class="petit">${o.erreurs ? `${o.erreurs} erreur${o.erreurs > 1 ? 's' : ''} en chemin` : 'Sans aucune erreur !'} · ${nbValidees(o.idx)}/${o.d.feuilles.length} variantes validées</p>
      <button class="principal" data-bravo="nouvelle">Nouvelle variante</button>
      <button class="secondaire" data-bravo="etudier">Revoir cette variante</button>
      <button class="lien" data-bravo="quitter">Retour à l'ouverture</button>`;
  $('bravo').hidden = false;
}
$('contenu-bravo').addEventListener('click', e => {
  const b = e.target.closest('[data-bravo]');
  if (!b || !ouv) return;
  const o = ouv, a = b.dataset.bravo;
  $('bravo').hidden = true;
  if (a === 'nouvelle') lancerBot(o.idx, o.couleur);
  else if (a === 'rejouer') lancerBot(o.idx, o.couleur, o.cible);
  else if (a === 'etudier') lancerEtude(o.idx, o.couleur, o.d.feuilles.indexOf(o.cible));
  else quitterOuverture();
});

// --- Coups joués sur l'échiquier, boutons du coach ---
function coupOuverture(orig, dest) {
  const { jeu } = rejouer(coupsAffiches());
  const p = jeu.get(orig);
  const m = jeu.move({ from: orig, to: dest, promotion: p && p.type === 'p' && (dest[1] === '8' || dest[1] === '1') ? 'q' : undefined });
  const uci = uciDe(m);
  if (ouv.type === 'etude') coupEtude(uci);
  else if (!ouv.fini && !ouv.botReflechit) coupBot(uci, m);
  else rafraichir();
}
$('coach').addEventListener('click', e => {
  if (!ouv) return;
  const lien = e.target.closest('[data-coup]');
  if (lien) { coupEtude(lien.dataset.coup); return; }
  const b = e.target.closest('button[data-action]');
  if (!b) return;
  if (b.dataset.action === 'etude-suivante') variantesuivante();
  if (b.dataset.action === 'etude-bot') lancerBot(ouv.idx, ouv.couleur, ouv.d.feuilles[ouv.k]);
});
$('bande-coups').addEventListener('click', e => {
  const b = e.target.closest('[data-etude]');
  if (b && ouv && ouv.type === 'etude') { ouv.pos = +b.dataset.etude; rafraichir(); }
});

function quitterOuverture() {
  const idx = ouv.idx, couleur = ouv.couleur;
  $('bravo').hidden = true;
  modeEntrainement(false);
  montrerEcran('appli');
  ecranEnt = { ...ecranEnt, ecran: 'ouverture', idx, couleur };
  montrerOnglet('entrainement');
}

// =====================================================================
// 13. ANALYSE AUTOMATIQUE EN FOND
// ---------------------------------------------------------------------
// Dès que l'appli est ouverte (menu, listes, entraînement…), Stockfish analyse
// tout seul tes 10 dernières parties, de la plus récente à la plus ancienne :
//   1) d'abord la passe RAPIDE de chacune (le bilan est prêt en quelques secondes),
//   2) puis l'AFFINAGE à la profondeur choisie, une partie après l'autre.
// Quand tu ouvres une partie, l'analyse en fond s'arrête (le travail fait est
// gardé et l'écran de la partie le reprend), puis elle repart quand tu reviens.
// Limite de l'iPhone : rien ne tourne quand l'appli est fermée ou l'écran éteint.
// =====================================================================
const NB_FOND = 10;
const fond = { actif: false, numero: 0, partieId: null, etape: '', pct: 0, rang: 0, total: 0,
               dernierP: null, dernierR: null, activite: 0, echecs: new Set(),
               termines: new Set(), finiA: 0 }; // termines : parties analysées jusqu'au bout (jamais refaites)

// Les parties à (finir d')analyser parmi les 10 dernières.
async function partiesAAnalyser() {
  const liste = [];
  for (const p of toutesParties.slice(0, NB_FOND)) {
    if (fond.echecs.has(p.id) || fond.termines.has(p.id)) continue;
    const r = await lire('analyse:' + p.id);
    if (!r) liste.push({ p, r: null });
    else if (r.brut && r.profondeur < reglages.profondeur) liste.push({ p, r });
  }
  return liste;
}

// Lance l'analyse en fond un peu plus tard (on laisse l'écran s'afficher d'abord).
function planifierFond(delai = 1500) {
  clearTimeout(planifierFond.t);
  if (reglages.analyseAuto === false) return;
  planifierFond.t = setTimeout(lancerFond, delai);
}

async function lancerFond() {
  if (fond.actif || !pseudo || !$('partie').hidden || reglages.analyseAuto === false) return;
  const numero = ++fond.numero;
  const annule = () => numero !== fond.numero || !$('partie').hidden;
  fond.actif = true;
  fond.activite = Date.now();
  try {
    const file = await partiesAAnalyser();
    if (!file.length || annule()) return;
    let aFait = false; // (pour n'afficher « ✓ … analysées » que si on vient de travailler)
    await moteur.demarrer();
    fond.total = file.length;
    // Passe 1 : rapide, pour toutes
    for (const [k, e] of file.entries()) {
      if (annule()) return;
      if (e.r) continue;
      aFait = true;
      Object.assign(fond, { partieId: e.p.id, etape: 'rapide', rang: k + 1, pct: 0, activite: Date.now() });
      majEtatFond();
      try {
        e.r = await analyserPartie(e.p, { moteur, profondeur: Math.min(PROFONDEUR_RAPIDE, reglages.profondeur),
          cloud: reglages.cloud, tables: reglages.tables, annule, progres: suiviFond });
      } catch (err) {
        if (annule() || err.message === 'annulé') return;
        console.warn('Analyse en fond impossible', e.p.id, err); fond.echecs.add(e.p.id); continue;
      }
      await sauverAnalyse(e.p, e.r);
      rafraichirApresFond();
    }
    // Passe 2 : affinage, une partie après l'autre
    for (const [k, e] of file.entries()) {
      if (annule()) return;
      if (!e.r || !e.r.brut || e.r.profondeur >= reglages.profondeur) continue;
      Object.assign(fond, { partieId: e.p.id, etape: 'affinage', rang: k + 1, pct: 0, dernierP: e.p, dernierR: null, activite: Date.now() });
      majEtatFond();
      const base = e.r;
      let derniereSauvegarde = performance.now();
      let fin;
      try {
        fin = await analyserPartie(e.p, {
          moteur, profondeur: reglages.profondeur, cloud: false, tables: reglages.tables, annule,
          evalsDepart: base.brut, progres: suiviFond,
          surMiseAJour: r => {
            r.profondeur = base.profondeur; // pas encore fini
            fond.dernierR = r;
            if (performance.now() - derniereSauvegarde > 10000) { derniereSauvegarde = performance.now(); sauverAnalyse(e.p, r); }
          },
        });
      } catch (err) {
        if (annule() || err.message === 'annulé') return;
        console.warn('Affinage en fond impossible', e.p.id, err); fond.echecs.add(e.p.id); continue;
      }
      fond.dernierR = null;
      await sauverAnalyse(e.p, fin);
      await finaliserAnalyse(e.p, fin);
      fond.termines.add(e.p.id);
      aFait = true;
      rafraichirApresFond();
    }
    if (aFait) fond.finiA = Date.now(); // tout est fait : on l'affiche quelques secondes
  } catch (err) {
    if (err.message !== 'annulé') console.warn('Analyse en fond :', err);
  } finally {
    if (numero === fond.numero) { fond.actif = false; fond.partieId = null; majEtatFond(); }
  }
}

// Arrête l'analyse en fond et garde le travail déjà fait (à attendre avant d'ouvrir une partie).
async function arreterFond() {
  clearTimeout(planifierFond.t);
  if (!fond.actif) return;
  fond.numero++;
  fond.actif = false;
  moteur.toutArreter();
  const { dernierP, dernierR } = fond;
  fond.dernierR = null; fond.partieId = null;
  if (dernierP && dernierR) await sauverAnalyse(dernierP, dernierR);
  majEtatFond();
}

function suiviFond(fait, total) {
  fond.pct = Math.round(100 * fait / total);
  fond.activite = Date.now();
  if (performance.now() - (suiviFond.dernier || 0) > 700) { suiviFond.dernier = performance.now(); majEtatFond(); }
}

// La petite ligne « Analyse automatique… » du menu et de la liste des parties.
function majEtatFond() {
  let texte = '', fini = false;
  if (fond.actif && fond.partieId) {
    const p = toutesParties.find(x => x.id === fond.partieId);
    const adv = p ? (jeSuisBlanc(p) ? p.noir.nom : p.blanc.nom) : '';
    texte = fond.etape === 'rapide'
      ? `Bilans rapides ${fond.rang}/${fond.total}${adv ? ' · contre ' + adv : ''}`
      : `Analyse précise ${fond.rang}/${fond.total}${adv ? ' · contre ' + adv : ''} · ${fond.pct} %`;
  } else if (Date.now() - fond.finiA < 10000) {
    const n = Math.min(NB_FOND, toutesParties.length);
    texte = n > 1 ? `✓ Tes ${n} dernières parties sont analysées` : '✓ Ta dernière partie est analysée';
    fini = true;
    setTimeout(majEtatFond, 10500); // puis la ligne disparaît
  }
  for (const el of document.querySelectorAll('.etat-fond')) { el.textContent = texte; el.hidden = !texte; el.classList.toggle('fini', fini); }
}

// Après chaque partie analysée : le menu et la liste montrent la nouvelle précision.
function rafraichirApresFond() {
  if (!$('accueil').hidden && !$('vue-accueil').hidden) afficherMenu();
  if (!$('accueil').hidden && !$('vue-parties').hidden) afficherListe();
}

// Garde-fou : si Stockfish ne donne plus AUCUN signe de vie pendant 2 minutes (écran allumé),
// on relance. (Une position difficile peut demander 1 à 2 min : tant que Stockfish calcule,
// il envoie des messages, donc on ne l'interrompt pas.)
setInterval(() => {
  if (document.hidden) { fond.activite = Date.now(); return; }
  const derniereVie = Math.max(fond.activite, moteur.derniereActivite || 0);
  if (fond.actif && Date.now() - derniereVie > 120000) {
    console.warn('Analyse en fond bloquée : relance');
    arreterFond().then(() => { moteur.redemarrer('analyse en fond bloquée'); planifierFond(3000); });
  }
}, 10000);
// Retour dans l'appli (après l'avoir quittée) : on reprend.
document.addEventListener('visibilitychange', () => { if (!document.hidden && $('partie').hidden) planifierFond(2000); });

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

// --- Démarrage ---
// 1. On retrouve le joueur et ses parties gardées dans le téléphone.
// 2. Si les comptes sont activés et qu'on n'est pas connecté : écran de connexion.
//    Si on ne connaît pas encore le pseudo chess.com : on le demande.
//    Sinon : directement le menu d'accueil.
// 3. En fond : Stockfish démarre et les nouvelles parties sont récupérées.
(async () => {
  resumes = (await lire('resumes')) || {};
  const dernier = await lire('dernier-pseudo');
  if (dernier) {
    pseudo = dernier;
    toutesParties = await partiesEnMemoire(dernier);
  }
  // Comptes : la connexion est retrouvée toute seule si on s'était déjà connecté.
  const compteVerifie = new Promise(ok => surChangementCompte(() => ok()));
  surChangementCompte(u => {
    for (const x of document.querySelectorAll('.pastille-compte')) x.hidden = !u;
    if (!$('vue-amis').hidden) afficherAmis();
    if (u) synchroniser();
    afficherCompte();
  });
  initCompte();
  // On attend au plus 2 s la réponse de Firebase (« déjà connecté ? »).
  if (comptesActifs()) await Promise.race([compteVerifie, new Promise(ok => setTimeout(ok, 2000))]);

  if (comptesActifs() && !utilisateurActuel() && !localStorage.getItem('sans-compte')) ouvrirConnexion('compte');
  else if (!pseudo) ouvrirConnexion('pseudo');
  else { montrerEcran('appli'); montrerOnglet('accueil'); }

  moteur.demarrer().catch(e => console.warn('Stockfish', e));
  await chargerOuvertures();
  if (pseudo) {
    await faireLeMenage();
    await extraireToutesLesGaffes();
  }
  afficherGaffes();
  if (pseudo) recuperer(); // les nouvelles parties arrivent toutes seules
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
