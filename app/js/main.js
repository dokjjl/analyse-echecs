// =====================================================================
// main.js — L'interface : relie les écrans, l'échiquier et l'analyse
// =====================================================================
import { Chess } from '../lib/chess.js';
import { Chessground } from '../lib/chessground.js';
import { lire, ecrire, effacerAvec, clesAvec, supprimer } from './stockage.js';
import { recupererParties, partiesEnMemoire } from './chesscom.js';
import { Moteur } from './moteur.js';
import { chargerOuvertures, ouverture } from './ouvertures.js';
import { CLASSES, MAUVAIS, analyserPartie, evaluerPosition, classerCoup, chancesGain, inverser, scoreBlanc, uciDe } from './analyse.js';
import { decrireCoup, decrireSuite, coupNumerote, pourquoiMauvais, sanFr, versCoup } from './commentaires.js';

const $ = id => document.getElementById(id);
const moteur = new Moteur();

// ---------- Réglages (gardés dans le navigateur) ----------
const reglages = { profondeur: 22, cloud: true, tables: true };
try { Object.assign(reglages, JSON.parse(localStorage.getItem('reglages') || '{}')); } catch (e) {}
function sauverReglages() { try { localStorage.setItem('reglages', JSON.stringify(reglages)); } catch (e) {} }

// ---------- État de l'appli ----------
let pseudo = '';
let toutesParties = [];      // toutes les parties récupérées
let resumes = {};            // id de partie → { w, b } précisions (pour la liste)
let filtreCadence = '', filtreTexte = '', nbAffichees = 40;

let partie = null;           // partie ouverte
let jeuPgn = null;           // coups de la partie (chess.js)
let fens = [];               // fens[i] = position après i demi-coups
let resultat = null;         // analyse complète (ou null)
let ply = 0;                 // position affichée (0 = départ)
let variante = null;         // { base: ply, coups: [{uci, fr, fen, fenAvant, eval, classe...}] }
let orientation = 'white';
let analyseAnnulee = false;
let numeroAnalyse = 0;
let cg = null;               // l'échiquier

// ---------- Utilitaires d'affichage ----------
const nf1 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'always' });
const echapper = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Score (point de vue des Blancs) → texte « +1,35 », « M3 », « −M2 », « Gain (table) »
function texteScore(s) {
  if (!s) return '…';
  if (s.tb === 'nulle') return '0,00';
  if (s.mat !== undefined) {
    if (s.mat === 0) return 'Mat';
    return (s.mat > 0 ? 'M' : '−M') + Math.abs(s.mat);
  }
  return nf2.format(s.cp / 100).replace('-', '−');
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
// ÉCRAN 1 : récupérer et lister les parties
// =====================================================================
$('form-pseudo').addEventListener('submit', async e => {
  e.preventDefault();
  pseudo = $('pseudo').value.trim().toLowerCase();
  if (!pseudo) return;
  $('etat-recup').textContent = 'Connexion à chess.com…';
  $('barre-recup').hidden = false;
  try {
    toutesParties = await recupererParties(pseudo, (fait, total) => {
      $('etat-recup').textContent = `Mois récupérés : ${fait} / ${total}`;
      $('barre-recup').firstElementChild.style.width = (100 * fait / total) + '%';
    });
    $('etat-recup').textContent = `${toutesParties.length} parties terminées récupérées.`;
  } catch (err) {
    $('etat-recup').textContent = 'Échec : ' + err.message;
    // Si on avait déjà des parties en mémoire, on les montre quand même.
    toutesParties = await partiesEnMemoire(pseudo);
  }
  $('barre-recup').hidden = true;
  nbAffichees = 40;
  afficherListe();
  synchroniserRobot();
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

// Résultat de la partie vu par toi : 'gagne' / 'perdu' / 'nulle'
function monResultat(p) {
  const moi = p.blanc.nom.toLowerCase() === pseudo ? p.blanc : p.noir;
  if (moi.resultat === 'win') return 'gagne';
  if (['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'].includes(moi.resultat)) return 'nulle';
  return 'perdu';
}
const CADENCES = { bullet: 'Bullet', blitz: 'Blitz', rapid: 'Rapide', daily: 'Quotidienne' };

function nomOuverturePgn(pgn) {
  const u = (pgn.match(/\[ECOUrl "[^"]*\/openings\/([^"]*)"\]/) || [])[1];
  return u ? decodeURIComponent(u).replace(/-/g, ' ').replace(/\.\.\./g, '…') : '';
}

function afficherListe() {
  const liste = toutesParties.filter(p =>
    (!filtreCadence || p.cadence === filtreCadence) &&
    (!filtreTexte || (p.blanc.nom + ' ' + p.noir.nom).toLowerCase().includes(filtreTexte)));
  $('filtres').hidden = $('recherche').hidden = toutesParties.length === 0;
  $('compte-parties').textContent = toutesParties.length ? `${liste.length} parties` : '';
  const ul = $('liste-parties');
  ul.innerHTML = liste.slice(0, nbAffichees).map((p, i) => {
    const r = monResultat(p);
    const jeSuisBlanc = p.blanc.nom.toLowerCase() === pseudo;
    const adv = jeSuisBlanc ? p.noir : p.blanc;
    const date = new Date(p.fin * 1000).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
    const res = resumes[p.id];
    const prec = res ? `${nf1.format(jeSuisBlanc ? res.w : res.b)} %` : '';  // précision = analyse déjà prête
    return `<li><button data-id="${echapper(p.id)}">
      <span class="resultat ${r}">${{ gagne: 'G', perdu: 'P', nulle: '½' }[r]}</span>
      <span class="adversaire">${jeSuisBlanc ? '♙' : '♟'} ${echapper(adv.nom)} (${echapper(adv.elo)})</span>
      <span class="pastille">${prec}</span>
      <span class="details">${CADENCES[p.cadence] || echapper(p.cadence)} · ${date}${nomOuverturePgn(p.pgn) ? ' · ' + echapper(nomOuverturePgn(p.pgn)) : ''}</span>
    </button></li>`;
  }).join('');
  $('plus').hidden = liste.length <= nbAffichees;
}

$('liste-parties').addEventListener('click', e => {
  const b = e.target.closest('button[data-id]');
  if (!b) return;
  const p = toutesParties.find(x => String(x.id) === b.dataset.id);
  if (p) ouvrirPartie(p);
});

// =====================================================================
// ANALYSES PRÉPARÉES PAR LE ROBOT (GitHub, toutes les heures)
// ---------------------------------------------------------------------
// Le robot analyse tes 50 dernières parties avec Stockfish 19 natif et
// publie les résultats ici. L'appli les télécharge à l'ouverture : elles
// sont alors prêtes instantanément, même hors ligne.
// Pour limiter la place : on garde ces 50 analyses + les 20 dernières
// parties plus anciennes analysées en direct sur le téléphone.
// =====================================================================
const URL_ROBOT = 'https://raw.githubusercontent.com/dokjjl/analyse-echecs/main/analyses/';
const MAX_ANALYSES_DIRECTES = 20;
const nomFichierRobot = id => String(id).replace(/[^a-zA-Z0-9-]/g, '_') + '.json';

async function synchroniserRobot() {
  let index;
  try {
    const r = await fetch(URL_ROBOT + 'index.json', { cache: 'no-store' });
    if (!r.ok) return;
    index = await r.json();
  } catch (e) { return; }
  // Le robot ne travaille que pour un pseudo (robot/config.json).
  if (!pseudo || String(index.pseudo).toLowerCase() !== pseudo) return;

  // 1) Télécharger les analyses qu'on n'a pas encore (ou moins profondes).
  let nouvelles = 0;
  for (const e of index.parties) {
    const locale = await lire('analyse:' + e.id);
    if (locale && locale.profondeur >= e.profondeur) continue;
    try {
      const r = await fetch(URL_ROBOT + e.fichier, { cache: 'no-store' });
      if (!r.ok) continue;
      await ecrire('analyse:' + e.id, await r.json());
      resumes[e.id] = { w: e.w, b: e.b };
      nouvelles++;
    } catch (err) {}
  }

  // 2) Ménage : analyses du robot sorties des 50 dernières → effacées ;
  //    analyses faites en direct → on garde seulement les 20 plus récentes.
  const duRobot = new Set(index.parties.map(e => e.id));
  const directes = [];
  for (const cle of await clesAvec('analyse:')) {
    const id = cle.slice('analyse:'.length);
    if (duRobot.has(id)) continue;
    const a = await lire(cle);
    if (!a || a.robot) { await supprimer(cle); delete resumes[id]; }
    else directes.push({ cle, id, date: a.date || 0 });
  }
  directes.sort((x, y) => y.date - x.date);
  for (const d of directes.slice(MAX_ANALYSES_DIRECTES)) { await supprimer(d.cle); delete resumes[d.id]; }
  await ecrire('resumes', resumes);

  const heure = new Date(index.maj).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  $('etat-robot').textContent = `Robot : ${index.parties.length} parties analysées à l'avance (profondeur ${index.profondeur}, mis à jour le ${heure})` +
    (nouvelles ? ` · ${nouvelles} nouvelle${nouvelles > 1 ? 's' : ''}` : '');
  if (!$('accueil').hidden) afficherListe();
}

// Une seule analyse du robot (si la partie n'est pas encore synchronisée).
async function analyseDuRobot(id) {
  try {
    const r = await fetch(URL_ROBOT + nomFichierRobot(id), { cache: 'no-store' });
    return r.ok ? await r.json() : null;
  } catch (e) { return null; }
}

// =====================================================================
// ÉCRAN 2 : une partie
// =====================================================================
async function ouvrirPartie(p) {
  partie = p;
  jeuPgn = new Chess();
  jeuPgn.loadPgn(p.pgn);
  const hist = jeuPgn.history({ verbose: true });
  fens = hist.length ? [hist[0].before, ...hist.map(m => m.after)] : [jeuPgn.fen()];
  variante = null;
  orientation = p.noir.nom.toLowerCase() === pseudo ? 'black' : 'white';
  ply = 0;
  $('accueil').hidden = true;
  $('partie').hidden = false;
  window.scrollTo(0, 0);
  $('titre-partie').textContent = `${p.blanc.nom} – ${p.noir.nom}`;
  if (!cg) creerEchiquier();
  resultat = null;
  rafraichir(); // affiche tout de suite la nouvelle partie (sans analyse)
  resultat = await lire('analyse:' + p.id);
  if (!resultat || resultat.profondeur < reglages.profondeur) {
    const r = await analyseDuRobot(p.id);
    if (r && (!resultat || r.profondeur > resultat.profondeur)) { resultat = r; await sauverAnalyse(p, r); }
  }
  if (resultat && resultat.profondeur !== reglages.profondeur) {
    // Analyse faite à une autre profondeur : on la garde affichée mais on propose de refaire.
  }
  rafraichir();
  // Pas d'analyse, ou analyse moins profonde que le réglage : on lance / on affine.
  if (!resultat || (resultat.brut && resultat.profondeur < reglages.profondeur)) lancerAnalyse();
  else {
    $('lancer-analyse').hidden = resultat.profondeur >= reglages.profondeur;
    $('lancer-analyse').textContent = `Réanalyser à la profondeur ${reglages.profondeur}`;
  }
}

$('retour').addEventListener('click', () => {
  arreterAnalyse();
  $('partie').hidden = true;
  $('accueil').hidden = false;
  afficherListe();
});
$('tourner').addEventListener('click', () => { orientation = orientation === 'white' ? 'black' : 'white'; rafraichir(); });
$('nav-debut').addEventListener('click', () => allerA(0));
$('nav-prec').addEventListener('click', () => (variante ? reculerVariante() : allerA(ply - 1)));
$('nav-suiv').addEventListener('click', () => allerA(ply + 1));
$('nav-fin').addEventListener('click', () => allerA(fens.length - 1));
document.addEventListener('keydown', e => {
  if ($('partie').hidden || e.target.tagName === 'INPUT') return;
  if (e.key === 'ArrowLeft') $('nav-prec').click();
  if (e.key === 'ArrowRight') $('nav-suiv').click();
});

function allerA(n) {
  variante = null;
  ply = Math.max(0, Math.min(fens.length - 1, n));
  rafraichir();
}

// ---------- L'échiquier ----------
function creerEchiquier() {
  cg = Chessground($('plateau'), {
    coordinates: true,
    animation: { duration: 180 },
    highlight: { lastMove: true, check: true },
    movable: { free: false, showDests: true, events: { after: quandJeJoue } },
    premovable: { enabled: false },
    drawable: { enabled: true, visible: true },
  });
}

// Position affichée en ce moment (partie ou variante).
const fenActuelle = () => (variante && variante.coups.length ? variante.coups.at(-1).fen : fens[ply]);

// Coups légaux pour l'échiquier (Map : case de départ → cases d'arrivée).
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
  const jeu = new Chess(fenAvant);
  const piece = jeu.get(orig);
  // Promotion : dame automatiquement.
  const promo = piece && piece.type === 'p' && (dest[1] === '8' || dest[1] === '1') ? 'q' : undefined;
  const m = jeu.move({ from: orig, to: dest, promotion: promo });
  const uci = uciDe(m);
  // C'est le coup de la partie ? On avance simplement.
  if (!variante && ply < fens.length - 1 && uciDe(jeuPgn.history({ verbose: true })[ply]) === uci) {
    allerA(ply + 1);
    return;
  }
  if (!variante) variante = { base: ply, coups: [] };
  const coup = { uci, fr: sanFr(m.san), fenAvant, fen: jeu.fen(), from: m.from, to: m.to, captured: m.captured || null, enCours: true };
  variante.coups.push(coup);
  rafraichir();
  await analyserCoupVariante(coup);
}

function reculerVariante() {
  variante.coups.pop();
  if (!variante.coups.length) variante = null;
  rafraichir();
}
$('quitter-variante').addEventListener('click', () => { variante = null; rafraichir(); });

// Stockfish note ton coup : même méthode que pour la partie.
async function analyserCoupVariante(coup) {
  await moteur.demarrer();
  const ctx = { moteur, profondeur: reglages.profondeur, cloud: reglages.cloud, tables: reglages.tables, prioritaire: true };
  try {
    const avant = await evaluerPosition(coup.fenAvant, coup.uci, ctx);
    const apres = await evaluerPosition(coup.fen, null, ctx);
    const camp = coup.fenAvant.split(' ')[1];
    const elo = partie ? (camp === 'w' ? partie.blanc.elo : partie.noir.elo) : null;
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
// L'ANALYSE DE LA PARTIE
// =====================================================================
$('lancer-analyse').addEventListener('click', () => {
  // Analyse plus profonde que le réglage, ou sans données brutes : on repart de zéro.
  if (resultat && (!resultat.brut || resultat.profondeur > reglages.profondeur)) resultat = null;
  lancerAnalyse();
});
$('arreter').addEventListener('click', () => arreterAnalyse());

let verrouEcran = null;
const PROFONDEUR_RAPIDE = 12; // 1re passe : tout le bilan en quelques secondes

// L'analyse se fait en 2 passes :
//  1) passe RAPIDE (profondeur 12) → classement, précision, résumé affichés très vite ;
//  2) AFFINAGE à la profondeur choisie (22) → chaque position est refaite, et l'écran
//     se met à jour au fur et à mesure. Si tu arrêtes, le travail fait est gardé.
async function lancerAnalyse() {
  const numero = ++numeroAnalyse;
  const annule = () => analyseAnnulee || numero !== numeroAnalyse;
  analyseAnnulee = false;
  $('lancer-analyse').hidden = true;
  $('analyse-en-cours').hidden = false;
  $('texte-progres').textContent = 'Démarrage de Stockfish…';
  $('barre-progres').style.width = '0';
  // Empêche l'iPhone de se mettre en veille pendant l'analyse (si possible).
  try { verrouEcran = await navigator.wakeLock.request('screen'); } catch (e) {}
  const p = partie;
  try {
    await moteur.demarrer();
    const cible = reglages.profondeur;
    const infoMoteur = prof => `Stockfish 19 · ${moteur.threads} cœur${moteur.threads > 1 ? 's' : ''} · profondeur ${prof}` +
      (moteur.multiCoeur ? '' : ' · (1 cœur : ouvre l\'appli directement, pas dans un aperçu)');

    // --- Passe 1 : rapide (sauf si on a déjà une analyse) ---
    if (!resultat || !resultat.brut) {
      const rapide = Math.min(PROFONDEUR_RAPIDE, cible);
      $('info-moteur').textContent = infoMoteur(rapide);
      resultat = await analyserPartie(p, {
        moteur, profondeur: rapide, cloud: reglages.cloud, tables: reglages.tables, annule,
        progres: suiviProgres('Analyse rapide'),
      });
      if (annule()) return;
      await sauverAnalyse(p, resultat);
      rafraichir();
    }

    // --- Passe 2 : affinage jusqu'à la profondeur choisie ---
    if (resultat.profondeur < cible) {
      $('info-moteur').textContent = infoMoteur(cible);
      let dernierAffichage = 0, derniereSauvegarde = performance.now();
      const fin = await analyserPartie(p, {
        moteur, profondeur: cible, cloud: false, tables: reglages.tables, annule,
        evalsDepart: resultat.brut,
        progres: suiviProgres(`Affinage profondeur ${cible}`),
        surMiseAJour: r => {
          if (annule()) return;
          r.profondeur = resultat.profondeur; // pas encore fini : on garde l'ancienne étiquette
          resultat = r;
          // On redessine au plus toutes les 1,5 s pour ne pas gêner la navigation.
          if (performance.now() - dernierAffichage > 1500) { dernierAffichage = performance.now(); rafraichir(); }
          // Sauvegarde régulière : si tu quittes, l'affinage reprendra où il en était.
          if (performance.now() - derniereSauvegarde > 10000) { derniereSauvegarde = performance.now(); sauverAnalyse(p, r); }
        },
      });
      if (annule()) return;
      resultat = fin;
      await sauverAnalyse(p, fin);
    }
    $('analyse-en-cours').hidden = true;
    rafraichir();
  } catch (e) {
    if (numero === numeroAnalyse) {
      $('analyse-en-cours').hidden = true;
      $('lancer-analyse').hidden = false;
      $('lancer-analyse').textContent = 'Relancer l\'analyse';
      if (e.message !== 'annulé') toast('Analyse interrompue : ' + echapper(e.message));
    }
  } finally {
    try { if (verrouEcran) await verrouEcran.release(); } catch (e) {}
  }
}

// Met à jour la barre de progression (avec une estimation du temps restant).
function suiviProgres(libelle) {
  const debut = performance.now();
  return (fait, total) => {
    const s = (performance.now() - debut) / 1000;
    const reste = fait > 2 ? Math.round(s / fait * (total - fait)) : null;
    $('texte-progres').textContent = `${libelle} : ${fait} / ${total}` +
      (reste !== null && reste > 0 ? ` · reste ≈ ${reste < 60 ? reste + ' s' : Math.round(reste / 60) + ' min'}` : '');
    $('barre-progres').style.width = (100 * fait / total) + '%';
  };
}

async function sauverAnalyse(p, res) {
  await ecrire('analyse:' + p.id, res);
  resumes[p.id] = { w: res.resume.w.precision, b: res.resume.b.precision };
  await ecrire('resumes', resumes);
}

function arreterAnalyse() {
  analyseAnnulee = true;
  numeroAnalyse++;
  moteur.toutArreter();
  $('analyse-en-cours').hidden = true;
  if (partie) {
    $('lancer-analyse').hidden = false;
    $('lancer-analyse').textContent = !resultat ? 'Analyser la partie'
      : resultat.profondeur < reglages.profondeur ? `Reprendre l'affinage (profondeur ${reglages.profondeur})` : 'Réanalyser';
  }
}

// =====================================================================
// AFFICHAGE
// =====================================================================
function rafraichir() {
  if (!partie) return;
  const fen = fenActuelle();
  const jeu = new Chess(fen);
  const coupCourant = variante && variante.coups.length ? variante.coups.at(-1) : (ply > 0 ? infosCoup(ply - 1) : null);

  // --- Échiquier ---
  cg.set({
    fen,
    orientation,
    turnColor: jeu.turn() === 'w' ? 'white' : 'black',
    check: jeu.inCheck(),
    lastMove: coupCourant ? [coupCourant.from, coupCourant.to] : undefined,
    movable: { color: jeu.turn() === 'w' ? 'white' : 'black', dests: coupsLegaux(fen) },
  });
  cg.setAutoShapes(formesSurEchiquier(coupCourant));

  // --- Joueurs (en haut celui qui est en face) ---
  const blanc = `${echapper(partie.blanc.nom)} <span>${echapper(partie.blanc.elo)}</span>`;
  const noir = `${echapper(partie.noir.nom)} <span>${echapper(partie.noir.elo)}</span>`;
  const precW = resultat ? ` <span>${nf1.format(resultat.resume.w.precision)} %</span>` : '';
  const precB = resultat ? ` <span>${nf1.format(resultat.resume.b.precision)} %</span>` : '';
  $('joueur-haut').innerHTML = orientation === 'white' ? `<div>♟ ${noir}</div>${precB}` : `<div>♙ ${blanc}</div>${precW}`;
  $('joueur-bas').innerHTML = orientation === 'white' ? `<div>♙ ${blanc}</div>${precW}` : `<div>♟ ${noir}</div>${precB}`;

  // --- Barre d'évaluation ---
  let sBlanc = null;
  if (variante && variante.coups.length) sBlanc = variante.coups.at(-1).evalBlanc || null;
  else if (resultat) sBlanc = resultat.evalBlanc[ply];
  const pctBlanc = sBlanc ? chancesGain(sBlanc) : 50;
  $('eval-blanc').style.height = pctBlanc + '%';
  $('barre-eval').classList.toggle('retournee', orientation === 'black');
  $('eval-texte').textContent = sBlanc ? texteScore(sBlanc) : '';
  $('eval-texte').style.color = pctBlanc >= 50 ? '#403d38' : '#f2efe9';
  $('eval-texte').style.top = (pctBlanc >= 50) === (orientation === 'white') ? 'auto' : '4px';
  $('eval-texte').style.bottom = (pctBlanc >= 50) === (orientation === 'white') ? '4px' : 'auto';

  // --- Ouverture ---
  let ouv = null;
  for (let i = Math.min(ply, fens.length - 1); i >= 0 && !ouv; i--) ouv = ouverture(fens[i]);
  $('ouverture').innerHTML = ouv ? `<b>${echapper(ouv.eco)}</b> · ${echapper(ouv.nom)}` : '';

  afficherCarteCoup(coupCourant);
  afficherLignesMoteur();
  afficherVariante();
  afficherResume();
  afficherListeCoups();
}

// Toutes les infos sur le coup n° i de la partie (i = 0 pour le 1er demi-coup).
function infosCoup(i) {
  const m = jeuPgn.history({ verbose: true })[i];
  const precedent = i > 0 ? jeuPgn.history({ verbose: true })[i - 1] : null;
  const base = { uci: uciDe(m), fr: sanFr(m.san), from: m.from, to: m.to, fenAvant: fens[i], fen: fens[i + 1], index: i, precedent };
  if (!resultat) return base;
  const c = resultat.coups[i];
  return { ...base, ...c, lignesAvant: resultat.positions[i].lignes, lignesApres: resultat.positions[i + 1].lignes };
}

// Flèche du meilleur coup + pastille de couleur sur la case d'arrivée.
function formesSurEchiquier(c) {
  const formes = [];
  if (!c || !c.classe) return formes;
  const def = CLASSES[c.classe];
  formes.push({
    orig: c.to,
    customSvg: { html: `<g><circle cx="80" cy="20" r="17" fill="${def.couleur}" stroke="#fff" stroke-width="3"/><text x="80" y="26.5" font-size="${def.symbole.length > 1 ? 17 : 20}" font-weight="800" text-anchor="middle" fill="#fff" font-family="-apple-system,sans-serif">${def.symbole}</text></g>` },
  });
  const meilleur = c.lignesAvant && c.lignesAvant[0] && c.lignesAvant[0].pv[0];
  if (meilleur && meilleur !== c.uci && !['theorie', 'meilleur', 'brillant', 'tresbon'].includes(c.classe)) {
    formes.push({ orig: meilleur.slice(0, 2), dest: meilleur.slice(2, 4), brush: 'green' });
  }
  return formes;
}

const nomCamp = fen => (fen.split(' ')[1] === 'w' ? 'Blancs' : 'Noirs');

// La carte qui explique le coup affiché.
function afficherCarteCoup(c) {
  const carte = $('carte-coup');
  if (!c) {
    carte.innerHTML = `<p>Position de départ. ${resultat ? 'Avance coup par coup avec ▶, ou touche un coup dans la liste.' : 'Les coups apparaissent dès que l\'analyse avance.'}</p><p class="petit">Tu peux aussi déplacer les pièces pour essayer tes propres coups : Stockfish les note.</p>`;
    return;
  }
  const num = coupNumerote(c.fenAvant, c.uci);
  if (c.enCours) { carte.innerHTML = `<h3>${echapper(num)}</h3><p>Stockfish réfléchit à ton coup…</p>`; return; }
  if (!c.classe) { carte.innerHTML = `<h3>${echapper(num)}</h3><p class="petit">Pas encore analysé.</p>`; return; }

  const def = CLASSES[c.classe];
  const tags = decrireCoup(c.fenAvant, c.uci, c.precedent).tags;
  let html = `<h3><span class="symbole" style="background:${def.couleur}">${def.symbole}</span>${echapper(num)} : ${def.nom.toLowerCase()}</h3>`;
  if (tags.length) html += `<p class="petit">${echapper(tags.join(' · '))}</p>`;

  const meilleur = c.lignesAvant && c.lignesAvant[0];
  const pertePct = nf1.format(c.perte);
  if (c.classe === 'theorie') html += `<p>Coup connu de la théorie des ouvertures.</p>`;
  else if (c.classe === 'brillant') html += `<p>Sacrifice juste : du matériel est offert, et c'est le meilleur coup (ou presque).</p>`;
  else if (c.classe === 'tresbon') html += `<p>Le seul bon coup : les autres faisaient perdre beaucoup.</p>`;
  else if (c.classe === 'meilleur') {
    html += meilleur && meilleur.pv[0] !== c.uci
      ? `<p>Aussi bon que le choix de Stockfish, ${echapper(coupNumerote(c.fenAvant, meilleur.pv[0]))}.</p>`
      : `<p>C'est le coup de Stockfish.</p>`;
  }
  else html += `<p>Perte : ${pertePct} % de chances de gain (${nf1.format(c.winMeilleur)} % → ${nf1.format(c.winJoue)} %).</p>`;
  if (c.classe === 'occasion') html += `<p>Le coup précédent était une erreur de l'adversaire, et ce coup laisse passer l'occasion d'en profiter.</p>`;

  // Pour un coup raté : le meilleur coup, la suite commentée, et pourquoi le tien est moins bon.
  if (meilleur && meilleur.pv[0] !== c.uci && !['theorie', 'meilleur'].includes(c.classe)) {
    const d = decrireCoup(c.fenAvant, meilleur.pv[0], c.precedent);
    html += `<p><b>Meilleur coup : ${echapper(coupNumerote(c.fenAvant, meilleur.pv[0]))}</b>${d.tags.length ? ' — ' + echapper(d.tags.join(', ')) : ''} (${texteScore(versBlanc(meilleur.score, c.fenAvant))})</p>`;
    html += `<p class="suite">${echapper(decrireSuite(c.fenAvant, meilleur.pv, 8, c.precedent))}</p>`;
    if (MAUVAIS.includes(c.classe)) {
      const pourquoi = pourquoiMauvais(c.fenAvant, c.uci, c.lignesApres);
      if (pourquoi.length) html += `<p><b>Pourquoi ce coup est moins bon :</b> ${echapper(pourquoi.join(' '))}</p>`;
    }
  }
  html += `<div class="boutons"><button class="secondaire" id="demander">Demander à Claude</button>`;
  if (!variante && meilleur && meilleur.pv[0] !== c.uci) html += `<button class="secondaire" id="jouer-meilleur">Jouer le meilleur coup</button>`;
  html += `</div>`;
  carte.innerHTML = html;
  $('demander').addEventListener('click', () => demanderAClaude(c));
  const jm = $('jouer-meilleur');
  if (jm) jm.addEventListener('click', () => {
    // On revient avant le coup et on joue le meilleur coup en variante.
    const m = versCoup(meilleur.pv[0]);
    if (c.index !== undefined) { ply = c.index; variante = null; }
    quandJeJoue(m.from, m.to);
  });
}

// Les 2 lignes de Stockfish pour la position affichée.
function afficherLignesMoteur() {
  const zone = $('lignes-moteur');
  let lignes = null, fen = fenActuelle();
  if (variante && variante.coups.length) lignes = variante.coups.at(-1).lignesApres;
  else if (resultat) lignes = resultat.positions[ply] && resultat.positions[ply].lignes;
  if (!lignes || !lignes.length) { zone.hidden = true; return; }
  zone.hidden = false;
  const source = !variante && resultat ? resultat.positions[ply].source : 'stockfish';
  zone.innerHTML = `<p class="petit">Lignes (${echapper(source)}) — ${nomCamp(fen)} au trait</p>` + lignes.map(l =>
    `<p><span class="eval">${texteScore(versBlanc(l.score, fen))}</span> ${echapper(suiteCourte(fen, l.pv, 10))}</p>`).join('');
}

// Suite en notation française, sans commentaires (pour les lignes du moteur).
function suiteCourte(fen, pv, max) {
  const jeu = new Chess(fen);
  const morceaux = [];
  for (let i = 0; i < Math.min(max, pv.length); i++) {
    const [, trait, , , , num] = jeu.fen().split(' ');
    let m;
    try { m = jeu.move(versCoup(pv[i])); } catch (e) { break; }
    if (trait === 'w') morceaux.push(num + '. ' + sanFr(m.san));
    else morceaux.push((i === 0 ? num + '… ' : '') + sanFr(m.san));
  }
  return morceaux.join(' ');
}

function afficherVariante() {
  const zone = $('variante');
  if (!variante || !variante.coups.length) { zone.hidden = true; return; }
  zone.hidden = false;
  $('coups-variante').innerHTML = variante.coups.map(c => {
    const def = c.classe ? CLASSES[c.classe] : null;
    return `<span class="coup">${echapper(coupNumerote(c.fenAvant, c.uci))} ${def ? `<span class="s" style="color:${def.couleur}">${def.symbole}</span>` : '…'}</span>`;
  }).join('');
}

// Résumé : précision, Elo estimé, nombre de coups par catégorie (cliquable).
function afficherResume() {
  const zone = $('resume');
  if (!resultat) { zone.hidden = true; return; }
  zone.hidden = false;
  const colonne = couleur => {
    const r = resultat.resume[couleur];
    const nom = couleur === 'w' ? partie.blanc.nom : partie.noir.nom;
    const lignes = Object.entries(CLASSES).map(([k, def]) => {
      const n = r.compte[k];
      return `<button class="compte" data-classe="${k}" data-couleur="${couleur}" ${n ? '' : 'disabled'}>
        <span class="symbole" style="background:${def.couleur}">${def.symbole}</span>${def.nom}<span class="nb">${n}${n ? ' ›' : ''}</span></button>`;
    }).join('');
    return `<div><div class="sous">${couleur === 'w' ? '♙' : '♟'} ${echapper(nom)}</div>
      <div class="precision">${nf1.format(r.precision)} %</div>
      <div class="sous">précision · Elo estimé ≈ ${r.elo}</div>${lignes}</div>`;
  };
  zone.innerHTML = `<div class="duo">${colonne('w')}${colonne('b')}</div>
    <p class="petit">Elo estimé : correspondance approximative avec la précision (pas de formule officielle). Profondeur ${resultat.profondeur}${resultat.robot ? ` · analysée à l'avance par le robot (${echapper(resultat.moteur || 'Stockfish 19')})` : ''}.</p>`;
}

// Clic sur « Gaffe : 2 › » → va au prochain coup de ce type (puis recommence).
$('resume').addEventListener('click', e => {
  const b = e.target.closest('button.compte');
  if (!b || !resultat) return;
  const indices = resultat.coups.map((c, i) => (c.classe === b.dataset.classe && c.couleur === b.dataset.couleur ? i + 1 : null)).filter(x => x !== null);
  if (!indices.length) return;
  const suivant = indices.find(x => x > ply) || indices[0];
  allerA(suivant);
  $('carte-coup').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
});

function afficherListeCoups() {
  const hist = jeuPgn.history({ verbose: true });
  let html = '';
  for (let i = 0; i < hist.length; i += 2) {
    html += `<span class="num">${Math.floor(i / 2) + 1}.</span>` + [i, i + 1].map(j => {
      if (j >= hist.length) return '<span></span>';
      const c = resultat && resultat.coups[j];
      const def = c ? CLASSES[c.classe] : null;
      const courant = !variante && ply === j + 1 ? ' courant' : '';
      return `<button class="coup${courant}" data-ply="${j + 1}">${echapper(sanFr(hist[j].san))}${def ? ` <span class="s" style="color:${def.couleur}">${def.symbole}</span>` : ''}</button>`;
    }).join('');
  }
  const zone = $('liste-coups');
  zone.innerHTML = html;
  const courant = zone.querySelector('.courant');
  if (courant && zone.scrollHeight > zone.clientHeight) courant.scrollIntoView({ block: 'nearest' });
}
$('liste-coups').addEventListener('click', e => {
  const b = e.target.closest('button[data-ply]');
  if (b) allerA(+b.dataset.ply);
});

// =====================================================================
// « Demander à Claude » : copie une question toute prête
// =====================================================================
function demanderAClaude(c) {
  const fen = c.fenAvant;
  const def = CLASSES[c.classe];
  const lignes = (c.lignesAvant || []).map((l, i) =>
    `${i + 1}) ${texteScore(versBlanc(l.score, fen))} : ${suiteCourte(fen, l.pv, 10)}`).join('\n');
  const joue = c.joue ? `${texteScore(versBlanc(c.joue.score, fen))} : ${suiteCourte(fen, c.joue.pv, 10)}` : '';
  const ouv = $('ouverture').textContent;
  const texte =
`J'analyse une de mes parties d'échecs (partie terminée, jouée sur chess.com). Peux-tu m'expliquer ce coup simplement ?

Partie : ${partie.blanc.nom} (${partie.blanc.elo}) avec les Blancs contre ${partie.noir.nom} (${partie.noir.elo}) avec les Noirs${ouv ? ', ouverture : ' + ouv : ''}.
Position avant le coup (FEN) : ${fen}
Trait : ${nomCamp(fen)}
Coup joué : ${coupNumerote(fen, c.uci)} — classé « ${def.nom} » (perte de ${nf1.format(c.perte)} % de chances de gain)

Lignes de Stockfish 19 (profondeur ${reglages.profondeur}, scores du point de vue des Blancs) :
${lignes}
Coup joué : ${joue}

Explique-moi pourquoi ce coup est ${MAUVAIS.includes(c.classe) ? 'moins bon que celui de Stockfish' : 'bon (ou pas)'}, quelle idée il fallait voir, et comment repérer ce genre de situation à l'avenir.`;
  copier(texte).then(ok => {
    toast(ok ? 'Question copiée. <a href="https://claude.ai/new" target="_blank" rel="noopener">Ouvrir claude.ai</a> puis colle-la.'
             : 'Copie impossible ici. Sélectionne le texte à la main.', 7000);
  });
}

// Copie dans le presse-papiers (avec une méthode de secours).
async function copier(texte) {
  try { await navigator.clipboard.writeText(texte); return true; } catch (e) {}
  try {
    const t = document.createElement('textarea');
    t.value = texte; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
    document.body.appendChild(t); t.select(); t.setSelectionRange(0, texte.length);
    const ok = document.execCommand('copy'); t.remove(); return ok;
  } catch (e) { return false; }
}

// =====================================================================
// Réglages
// =====================================================================
$('btn-reglages').addEventListener('click', () => {
  $('profondeur').value = String(reglages.profondeur);
  $('opt-cloud').checked = reglages.cloud;
  $('opt-tables').checked = reglages.tables;
  $('moteur-etat').textContent = self.crossOriginIsolated
    ? 'Multi-cœur disponible (page isolée).'
    : 'Mode 1 cœur (la page n\'est pas isolée : plus lent).';
  $('reglages').hidden = false;
});
$('fermer-reglages').addEventListener('click', () => { $('reglages').hidden = true; });
$('reglages').addEventListener('click', e => { if (e.target === $('reglages')) $('reglages').hidden = true; });
$('profondeur').addEventListener('change', () => { reglages.profondeur = +$('profondeur').value; sauverReglages(); });
$('opt-cloud').addEventListener('change', () => { reglages.cloud = $('opt-cloud').checked; sauverReglages(); });
$('opt-tables').addEventListener('change', () => { reglages.tables = $('opt-tables').checked; sauverReglages(); });
$('effacer').addEventListener('click', async () => {
  await effacerAvec('analyse:');
  resumes = {}; await ecrire('resumes', resumes);
  toast('Analyses effacées.');
  afficherListe();
});

// =====================================================================
// Démarrage
// =====================================================================
(async () => {
  await chargerOuvertures();
  resumes = (await lire('resumes')) || {};
  const dernier = await lire('dernier-pseudo');
  if (dernier) {
    pseudo = dernier;
    $('pseudo').value = dernier;
    toutesParties = await partiesEnMemoire(dernier);
    if (toutesParties.length) $('etat-recup').textContent = `${toutesParties.length} parties en mémoire. « Récupérer » ajoute les nouvelles.`;
    afficherListe();
    synchroniserRobot();
  }
  moteur.demarrer().catch(e => console.warn('Stockfish', e)); // on le prépare en avance
})();

// Service worker : fonctionne hors ligne + permet le multi-cœur (voir sw.js).
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').then(() => {
    // Première visite sans isolation : on recharge une fois pour l'activer.
    if (!self.crossOriginIsolated && !sessionStorage.getItem('recharge-coi')) {
      sessionStorage.setItem('recharge-coi', '1');
      navigator.serviceWorker.ready.then(() => location.reload());
    }
  }).catch(() => {});
}
