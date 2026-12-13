// =====================================================================
// moteur-natif.mjs — Pilote Stockfish 19 NATIF (programme officiel compilé)
// ---------------------------------------------------------------------
// Même "mode d'emploi" que app/js/moteur.js (chercher, nouvellePartie…),
// pour que le robot réutilise exactement le code d'analyse de l'appli.
// Ici, Stockfish est un vrai programme lancé à côté de Node.js : on lui
// écrit des commandes UCI sur son entrée et on lit ses réponses ligne par ligne.
// =====================================================================
import { spawn } from 'child_process';
import readline from 'readline';
import os from 'os';

export class MoteurNatif {
  // commande : chemin du programme Stockfish (ex. ./stockfish-bin/stockfish)
  constructor(commande, args = []) {
    this.commande = commande;
    this.args = args;
    this.file = [];
    this.enCours = null;
    this.ecouteurs = [];
    this.threads = Math.max(1, os.cpus().length); // tous les cœurs de la machine
    this.multiCoeur = this.threads > 1;
  }

  async demarrer() {
    if (this.pret) return this.pret;
    this.pret = (async () => {
      this.proc = spawn(this.commande, this.args, { stdio: ['pipe', 'pipe', 'inherit'] });
      readline.createInterface({ input: this.proc.stdout }).on('line', l => this.recevoir(l));
      this.envoyer('uci');
      const id = await this.attendreMot('id name');
      this.nom = id.replace('id name ', '');
      await this.attendreMot('uciok');
      this.envoyer('setoption name Threads value ' + this.threads);
      this.envoyer('setoption name Hash value 1024'); // 1 Go de mémoire de calcul
      this.envoyer('isready');
      await this.attendreMot('readyok');
    })();
    return this.pret;
  }

  envoyer(cmd) { this.proc.stdin.write(cmd + '\n'); }

  attendreMot(mot) { return new Promise(ok => this.ecouteurs.push({ mot, ok })); }

  recevoir(ligne) {
    for (const e of [...this.ecouteurs]) {
      if (ligne.startsWith(e.mot)) { this.ecouteurs.splice(this.ecouteurs.indexOf(e), 1); e.ok(ligne); }
    }
    const r = this.enCours;
    if (!r) return;
    if (ligne.startsWith('info') && ligne.includes(' pv ')) {
      const info = lireInfo(ligne);
      if (info && !info.borne) r.lignes[info.multipv - 1] = info;
    } else if (ligne.startsWith('bestmove')) {
      this.enCours = null;
      r.ok({ lignes: r.lignes.filter(Boolean), meilleur: ligne.split(' ')[1] });
      this.suivante();
    }
  }

  chercher(fen, options = {}) {
    return new Promise((ok, ko) => {
      this.file.push({ fen, options, ok, ko, lignes: [] });
      if (!this.enCours) this.suivante();
    });
  }

  async suivante() {
    if (this.enCours || !this.file.length) return;
    await this.demarrer();
    if (this.enCours || !this.file.length) return;
    const r = this.file.shift();
    this.enCours = r;
    const o = r.options;
    this.envoyer('setoption name MultiPV value ' + (o.multipv || 1));
    this.envoyer('position fen ' + r.fen);
    let go = 'go depth ' + (o.profondeur || 22);
    if (o.coups && o.coups.length) go += ' searchmoves ' + o.coups.join(' ');
    this.envoyer(go);
  }

  nouvellePartie() { if (this.proc) this.envoyer('ucinewgame'); }

  arreter() { if (this.proc) { this.envoyer('quit'); this.proc.stdin.end(); } }
}

// Même découpage des lignes "info" que dans l'appli.
function lireInfo(ligne) {
  const mots = ligne.split(' ');
  const info = { multipv: 1, profondeur: 0, score: null, pv: [], borne: false };
  for (let i = 0; i < mots.length; i++) {
    const m = mots[i];
    if (m === 'depth') info.profondeur = +mots[i + 1];
    else if (m === 'multipv') info.multipv = +mots[i + 1];
    else if (m === 'score') {
      const type = mots[i + 1], val = +mots[i + 2];
      info.score = type === 'mate' ? { mat: val } : { cp: val };
    } else if (m === 'lowerbound' || m === 'upperbound') info.borne = true;
    else if (m === 'pv') { info.pv = mots.slice(i + 1); break; }
  }
  return info.score ? info : null;
}
