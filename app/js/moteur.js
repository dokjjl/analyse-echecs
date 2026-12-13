// =====================================================================
// moteur.js — Pilote Stockfish 19 (version WebAssembly officielle)
// ---------------------------------------------------------------------
// Stockfish tourne dans un "Web Worker" (un fil d'exécution à part, pour
// ne pas figer l'écran). On lui parle avec le protocole UCI, en texte :
//   position fen <...>          → on lui donne la position
//   go depth 22                 → il cherche jusqu'à la profondeur 22
//   go depth 22 searchmoves e2e4 → il n'étudie QUE le coup e2e4
// Il répond par des lignes "info depth ... score cp 35 ... pv e2e4 e7e5"
// puis "bestmove e2e4".
//
// Plusieurs cœurs : possible seulement si la page est "isolée"
// (en-têtes COOP/COEP, voir _headers et sw.js). Sinon on retombe sur la
// version 1 cœur, plus lente mais qui marche partout.
// =====================================================================

export class Moteur {
  constructor() {
    this.worker = null;
    this.file = [];          // recherches en attente (une seule à la fois)
    this.enCours = null;     // recherche en train de tourner
    this.ecouteurs = [];     // fonctions qui attendent un mot précis (uciok, readyok)
    this.threads = 1;
    this.multiCoeur = false;
  }

  // Lance Stockfish et le règle. À appeler une seule fois.
  async demarrer() {
    if (this.pret) return this.pret;
    this.pret = (async () => {
      this.multiCoeur = self.crossOriginIsolated === true && typeof SharedArrayBuffer !== 'undefined';
      const fichier = this.multiCoeur ? 'moteur/stockfish-19-lite.js' : 'moteur/stockfish-19-lite-single.js';
      this.worker = new Worker(fichier);
      this.worker.onmessage = e => this.recevoir(String(e.data));
      this.envoyer('uci');
      await this.attendreMot('uciok');
      // On laisse 1 cœur libre pour que l'écran reste fluide.
      const coeurs = navigator.hardwareConcurrency || 2;
      this.threads = this.multiCoeur ? Math.max(1, Math.min(8, coeurs - 1)) : 1;
      this.envoyer('setoption name Threads value ' + this.threads);
      this.envoyer('setoption name Hash value 128'); // 128 Mo de mémoire de calcul
      this.envoyer('isready');
      await this.attendreMot('readyok');
    })();
    return this.pret;
  }

  envoyer(cmd) { this.worker.postMessage(cmd); }

  // Attend que Stockfish écrive une ligne qui commence par "mot".
  attendreMot(mot) {
    return new Promise(ok => this.ecouteurs.push({ mot, ok }));
  }

  // Chaque ligne envoyée par Stockfish arrive ici.
  recevoir(ligne) {
    for (const e of [...this.ecouteurs]) {
      if (ligne.startsWith(e.mot)) {
        this.ecouteurs.splice(this.ecouteurs.indexOf(e), 1);
        e.ok(ligne);
      }
    }
    const r = this.enCours;
    if (!r) return;
    if (ligne.startsWith('info') && ligne.includes(' pv ')) {
      const info = lireInfo(ligne);
      // On ignore les scores "provisoires" (lowerbound / upperbound).
      if (info && !info.borne) {
        r.lignes[info.multipv - 1] = info;
        if (r.options.surInfo) r.options.surInfo(r.lignes.filter(Boolean));
      }
    } else if (ligne.startsWith('bestmove')) {
      this.enCours = null;
      r.ok({ lignes: r.lignes.filter(Boolean), meilleur: ligne.split(' ')[1] });
      this.suivante();
    }
  }

  // Demande une analyse. Renvoie une promesse avec { lignes:[...], meilleur }.
  // options : { profondeur, multipv, coups (liste pour searchmoves), prioritaire, surInfo }
  chercher(fen, options = {}) {
    return new Promise((ok, ko) => {
      const demande = { fen, options, ok, ko, lignes: [] };
      if (options.prioritaire) this.file.unshift(demande); else this.file.push(demande);
      if (!this.enCours) this.suivante();
    });
  }

  // Lance la recherche suivante de la file d'attente.
  async suivante() {
    if (this.enCours || this.file.length === 0) return;
    await this.demarrer();
    if (this.enCours || this.file.length === 0) return;
    const r = this.file.shift();
    this.enCours = r;
    const o = r.options;
    this.envoyer('setoption name MultiPV value ' + (o.multipv || 1));
    this.envoyer('position fen ' + r.fen);
    let go = 'go depth ' + (o.profondeur || 22);
    if (o.coups && o.coups.length) go += ' searchmoves ' + o.coups.join(' ');
    this.envoyer(go);
  }

  // Nouvelle partie : on vide la mémoire de calcul de Stockfish.
  nouvellePartie() {
    if (this.worker) { this.envoyer('ucinewgame'); }
  }

  // Annule tout ce qui attend et arrête la recherche en cours.
  toutArreter() {
    for (const r of this.file) r.ko(new Error('annulé'));
    this.file = [];
    if (this.enCours) this.envoyer('stop');
  }
}

// Découpe une ligne "info" de Stockfish en morceaux utiles.
// Exemple : "info depth 22 seldepth 31 multipv 1 score cp 35 nodes 123 pv e2e4 e7e5"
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
