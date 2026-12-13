// =====================================================================
// analyser.mjs — Le robot : analyse tes nouvelles parties tout seul
// ---------------------------------------------------------------------
// GitHub le lance toutes les heures (voir .github/workflows/analyse.yml).
//  1. Il récupère tes 50 dernières parties TERMINÉES sur chess.com.
//  2. Il analyse celles qui ne le sont pas encore (Stockfish 19 natif,
//     profondeur 22, MultiPV 2, searchmoves, cloud + tables Lichess),
//     avec exactement le même code que l'appli (app/js/analyse.js).
//  3. Il range chaque analyse dans analyses/<id>.json, efface celles des
//     parties plus anciennes que les 50 dernières, et met à jour
//     analyses/index.json (la liste que l'appli télécharge).
// Il s'arrête de lui-même après ~45 min ; le passage suivant continue.
// =====================================================================
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { analyserPartie } from '../app/js/analyse.js';
import { definirOuvertures } from '../app/js/ouvertures.js';
import { MoteurNatif } from './moteur-natif.mjs';
import { execSync } from 'child_process';

const ICI = path.dirname(fileURLToPath(import.meta.url));
const RACINE = path.join(ICI, '..');
const DOSSIER = path.join(RACINE, 'analyses');
const config = JSON.parse(fs.readFileSync(path.join(ICI, 'config.json'), 'utf8'));
if (process.env.PROFONDEUR) config.profondeur = +process.env.PROFONDEUR; // pour les tests
if (process.env.MINUTES_MAX) config.minutes_max_par_passage = +process.env.MINUTES_MAX;
const debut = Date.now();
const tempsEcoule = () => (Date.now() - debut) / 60000; // en minutes

// chess.com demande qu'on se présente (sinon il peut refuser).
const ENTETES = { 'User-Agent': 'analyse-echecs-robot (github.com/dokjjl/analyse-echecs)', Accept: 'application/json' };

async function telechargerJSON(url) {
  for (let essai = 0; essai < 3; essai++) {
    const r = await fetch(url, { headers: ENTETES });
    if (r.ok) return r.json();
    if (r.status === 404) throw new Error('Introuvable : ' + url);
    await new Promise(ok => setTimeout(ok, 5000)); // on attend un peu et on réessaie
  }
  throw new Error('chess.com ne répond pas : ' + url);
}

// Une partie est-elle bien terminée ? (anti-triche : jamais de partie en cours)
function estTerminee(p) {
  if (!p || !p.pgn || !p.end_time || !p.white || !p.black) return false;
  if (!p.white.result || !p.black.result) return false;
  const res = (p.pgn.match(/\[Result "([^"]*)"\]/) || [])[1];
  return res === '1-0' || res === '0-1' || res === '1/2-1/2';
}

// Même format que l'appli (app/js/chesscom.js).
const simplifier = p => ({
  id: p.uuid || p.url, url: p.url, pgn: p.pgn, fin: p.end_time, cadence: p.time_class,
  blanc: { nom: p.white.username, elo: p.white.rating, resultat: p.white.result },
  noir: { nom: p.black.username, elo: p.black.rating, resultat: p.black.result },
});

// Les N dernières parties terminées (en remontant les mois).
async function dernieresParties(pseudo, n) {
  const { archives } = await telechargerJSON(`https://api.chess.com/pub/player/${encodeURIComponent(pseudo)}/games/archives`);
  let parties = [];
  for (let i = archives.length - 1; i >= 0 && parties.length < n; i--) {
    const { games } = await telechargerJSON(archives[i]);
    parties = parties.concat((games || []).filter(p => (p.rules || 'chess') === 'chess').filter(estTerminee).map(simplifier));
  }
  return parties.sort((a, b) => b.fin - a.fin).slice(0, n);
}

// Sur GitHub : on enregistre dans le dépôt APRÈS CHAQUE PARTIE, pour ne rien perdre
// si le passage est coupé (variable SAUVER_GIT=1, voir le workflow).
function sauverDansGit(message) {
  if (process.env.SAUVER_GIT !== '1') return;
  try {
    execSync('git add analyses', { cwd: RACINE });
    execSync('git diff --cached --quiet || (git commit -q -m "' + message.replace(/"/g, '') + '" && git pull -q --rebase && git push -q)', { cwd: RACINE, stdio: 'inherit', shell: '/bin/bash' });
  } catch (e) { console.warn('Enregistrement git impossible :', e.message); }
}

// Nom de fichier sûr à partir de l'identifiant de la partie.
const nomFichier = id => String(id).replace(/[^a-zA-Z0-9-]/g, '_') + '.json';

async function main() {
  fs.mkdirSync(DOSSIER, { recursive: true });
  definirOuvertures(JSON.parse(fs.readFileSync(path.join(RACINE, 'app/donnees/ouvertures.json'), 'utf8')));

  const parties = await dernieresParties(config.pseudo.toLowerCase(), config.nombre_de_parties);
  console.log(`${parties.length} parties terminées récupérées pour ${config.pseudo}.`);

  // Index existant (ce qui est déjà analysé).
  const cheminIndex = path.join(DOSSIER, 'index.json');
  const ancien = fs.existsSync(cheminIndex) ? JSON.parse(fs.readFileSync(cheminIndex, 'utf8')) : { parties: [] };
  const deja = new Map(ancien.parties.map(p => [p.id, p]));

  const moteur = new MoteurNatif(process.env.STOCKFISH || 'stockfish', (process.env.STOCKFISH_ARGS || '').split(' ').filter(Boolean));
  await moteur.demarrer();
  console.log(`Moteur : ${moteur.nom}, ${moteur.threads} cœurs, profondeur ${config.profondeur}.`);

  const index = [];
  const ecrireIndex = () => fs.writeFileSync(cheminIndex, JSON.stringify({
    pseudo: config.pseudo, maj: Date.now(), profondeur: config.profondeur, parties: index,
  }, null, 1));

  // Des plus récentes aux plus anciennes : les nouvelles parties passent en premier.
  for (const p of parties) {
    const fichier = path.join(DOSSIER, nomFichier(p.id));
    const connu = deja.get(p.id);
    if (connu && connu.profondeur >= config.profondeur && fs.existsSync(fichier)) { index.push(connu); continue; }
    if (tempsEcoule() > config.minutes_max_par_passage) { console.log('Temps écoulé : la suite au prochain passage.'); continue; }

    const t0 = Date.now();
    console.log(`→ ${p.blanc.nom} – ${p.noir.nom} (${p.url})`);
    // Journal : où en est l'analyse, toutes les 10 positions.
    const progres = (fait, total) => {
      if (fait % 10 === 0 || fait === total) console.log(`   position ${fait}/${total} après ${Math.round((Date.now() - t0) / 1000)} s`);
    };
    const res = await analyserPartie(p, { moteur, profondeur: config.profondeur, cloud: true, tables: true, progres });
    delete res.brut;            // inutile ici : on économise la moitié de la place
    res.robot = true;
    res.moteur = moteur.nom;
    fs.writeFileSync(fichier, JSON.stringify(res));
    index.push({ id: p.id, fichier: nomFichier(p.id), fin: p.fin, profondeur: config.profondeur,
                 w: res.resume.w.precision, b: res.resume.b.precision });
    ecrireIndex(); // à chaque partie : rien n'est perdu si le passage est coupé
    console.log(`✓ ${p.blanc.nom} – ${p.noir.nom} (${res.coups.length} demi-coups) en ${Math.round((Date.now() - t0) / 1000)} s`);
    sauverDansGit(`Analyse : ${p.blanc.nom} – ${p.noir.nom}`);
  }

  // Ménage : on efface les analyses des parties sorties des 50 dernières.
  const gardes = new Set(index.map(e => e.fichier));
  for (const f of fs.readdirSync(DOSSIER)) {
    if (f !== 'index.json' && !gardes.has(f)) { fs.unlinkSync(path.join(DOSSIER, f)); console.log('Effacé :', f); }
  }
  ecrireIndex();
  sauverDansGit('Ménage des analyses');
  moteur.arreter();
  console.log(`Terminé en ${tempsEcoule().toFixed(1)} min. ${index.length} analyses disponibles.`);
}

main().catch(e => { console.error(e); process.exit(1); });
