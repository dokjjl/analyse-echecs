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
      // Si Stockfish s'arrête ou ne se lance pas, on le dit tout de suite (au lieu d'attendre en vain).
      const panne = raison => {
        this.mort = raison;
        console.error('Stockfish : ' + raison);
        for (const e of this.ecouteurs) e.ko(new Error(raison));
        if (this.enCours) this.enCours.ko(new Error(raison));
        for (const r of this.file) r.ko(new Error(raison));
        this.ecouteurs = []; this.file = []; this.enCours = null;
      };
      this.proc.on('error', e => panne('impossible de lancer ' + this.commande + ' (' + e.message + ')'));
      this.proc.on('exit', code => panne('arrêté (code ' + code + ')'));
      let premieres = 0;
      readline.createInterface({ input: this.proc.stdout }).on('line', l => {
        if (premieres++ < 3) console.log('[stockfish] ' + l); // les premières lignes, pour le journal
        this.recevoir(l);
      });
      this.envoyer('uci');
      const uciok = await this.attendreMot('uciok', 60000);
      this.nom = this.nomLu || 'Stockfish';
      this.envoyer('setoption name Threads value ' + this.threads);
      this.envoyer('setoption name Hash value 1024'); // 1 Go de mémoire de calcul
      this.envoyer('isready');
      await this.attendreMot('readyok', 60000);
    })();
    return this.pret;
  }

  envoyer(cmd) { if (!this.mort) this.proc.stdin.write(cmd + '\n'); }

  // Attend une ligne qui commence par "mot" (avec une limite de temps).
  attendreMot(mot, delai = 60000) {
    return new Promise((ok, ko) => {
      if (this.mort) return ko(new Error(this.mort));
      const e = { mot, ok, ko };
      this.ecouteurs.push(e);
      setTimeout(() => {
        if (this.ecouteurs.includes(e)) { this.ecouteurs.splice(this.ecouteurs.indexOf(e), 1); ko(new Error('Stockfish ne répond pas (« ' + mot + ' » attendu)')); }
      }, delai);
    });
  }

  recevoir(ligne) {
    if (ligne.startsWith('id name ')) this.nomLu = ligne.slice(8);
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
      if (this.mort) return ko(new Error(this.mort));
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
    // Sécurité : une recherche ne doit jamais durer plus de 90 s. Sinon on l'arrête
    // (Stockfish rend alors son meilleur coup trouvé jusque-là) et on le note.
    const debut = Date.now();
    setTimeout(() => {
      if (this.enCours === r) {
        console.warn(`⚠ Recherche trop longue (${Math.round((Date.now() - debut) / 1000)} s), arrêtée : ${r.fen} | ${go}`);
        this.envoyer('stop');
      }
    }, 90000);
  }

  nouvellePartie() { if (this.proc) this.envoyer('ucinewgame'); }

  arreter() { if (this.proc) { this.envoyer('quit'); this.mort = 'fini'; this.proc.removeAllListeners('exit'); this.proc.stdin.end(); } }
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
