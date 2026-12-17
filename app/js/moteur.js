// =====================================================================
// moteur.js — Pilote Stockfish 19 (version WebAssembly officielle)
// ---------------------------------------------------------------------
// Stockfish tourne dans un "Web Worker" (un fil d'exécution à part, pour
// ne pas figer l'écran). On lui parle avec le protocole UCI, en texte :
//   position fen <...>           → on lui donne la position
//   go depth 22                  → il cherche jusqu'à la profondeur 22
//   go depth 22 searchmoves e2e4 → il n'étudie QUE le coup e2e4
// Il répond par des lignes "info depth ... score cp 35 ... pv e2e4 e7e5"
// puis "bestmove e2e4".
//
// ANTI-BLOCAGE : sur iPhone, le moteur peut parfois se figer (écran mis en
// veille, mémoire, bug du multi-cœur…). Un « chien de garde » surveille :
//   - s'il ne dit plus rien pendant 10 s, ou si une recherche dure anormalement
//     longtemps, on lui demande d'arrêter (stop) ;
//   - s'il ne répond toujours pas, on le redémarre et on reprend la
//     recherche en cours, comme si tu relançais l'analyse à la main ;
//   - après deux pannes en multi-cœur, on passe en mode 1 cœur (plus sûr).
// =====================================================================

const SILENCE_MAX = 10000;   // ms sans aucune réponse avant de réagir
const DELAI_DEMARRAGE = 15000;

export class Moteur {
  constructor() {
    this.worker = null;
    this.file = [];          // recherches en attente (une seule à la fois)
    this.enCours = null;     // recherche en train de tourner
    this.ecouteurs = [];     // fonctions qui attendent un mot précis (uciok, readyok)
    this.threads = 1;
    this.multiCoeur = false;
    this.pannes = 0;         // nombre de redémarrages forcés
    // Après 2 pannes en multi-cœur, on reste en 1 cœur (souvenir gardé).
    try { this.uncoeurForce = localStorage.getItem('moteur-1-coeur') === '1'; } catch (e) { this.uncoeurForce = false; }
    // Quand l'appli revient au premier plan, on laisse au moteur le temps de se réveiller.
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.derniereActivite = Date.now(); });
    // Le chien de garde passe toutes les 2 secondes.
    setInterval(() => this.surveiller(), 2000);
  }

  // Lance Stockfish et le règle (une seule fois, sauf redémarrage).
  demarrer() {
    if (!this.pret) this.pret = this.lancerWorker();
    return this.pret;
  }

  async lancerWorker() {
    const peutMulti = self.crossOriginIsolated === true && typeof SharedArrayBuffer !== 'undefined' && !this.uncoeurForce;
    try {
      await this.creer(peutMulti);
    } catch (e) {
      // Le multi-cœur n'a pas démarré : on réessaie en 1 cœur.
      if (!peutMulti) throw e;
      console.warn('Stockfish multi-cœur indisponible, passage en 1 cœur :', e.message);
      this.detruire();
      await this.creer(false);
    }
  }

  async creer(multi) {
    this.multiCoeur = multi;
    const fichier = multi ? 'moteur/stockfish-19-lite.js' : 'moteur/stockfish-19-lite-single.js';
    this.worker = new Worker(fichier);
    this.worker.onmessage = e => this.recevoir(String(e.data));
    this.worker.onerror = e => { console.warn('Stockfish a planté :', e.message || e); this.redemarrer('erreur'); };
    this.derniereActivite = Date.now();
    this.envoyer('uci');
    await this.attendreMot('uciok', DELAI_DEMARRAGE);
    const coeurs = navigator.hardwareConcurrency || 2;
    this.threads = multi ? Math.max(1, Math.min(8, coeurs - 1)) : 1; // 1 cœur laissé à l'écran
    this.envoyer('setoption name Threads value ' + this.threads);
    this.envoyer('setoption name Hash value ' + (multi ? 64 : 32));
    this.envoyer('isready');
    await this.attendreMot('readyok', DELAI_DEMARRAGE);
  }

  detruire() {
    try { if (this.worker) this.worker.terminate(); } catch (e) {}
    this.worker = null;
    for (const e of this.ecouteurs) e.ko(new Error('moteur redémarré'));
    this.ecouteurs = [];
  }

  envoyer(cmd) { if (this.worker) this.worker.postMessage(cmd); }

  // Attend que Stockfish écrive une ligne qui commence par "mot" (avec une limite de temps).
  attendreMot(mot, delai) {
    return new Promise((ok, ko) => {
      const e = { mot, ok, ko };
      this.ecouteurs.push(e);
      setTimeout(() => {
        const i = this.ecouteurs.indexOf(e);
        if (i >= 0) { this.ecouteurs.splice(i, 1); ko(new Error('Stockfish ne répond pas')); }
      }, delai);
    });
  }

  // Chaque ligne envoyée par Stockfish arrive ici.
  recevoir(ligne) {
    this.derniereActivite = Date.now();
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
      this.pannes = 0;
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
    try { await this.demarrer(); } catch (e) { this.echecDemarrage(e); return; }
    if (this.enCours || this.file.length === 0) return;
    const r = this.file.shift();
    this.enCours = r;
    r.stopEnvoye = false;
    r.lignes = [];
    r.debut = Date.now();
    const o = r.options;
    this.derniereActivite = Date.now();
    this.envoyer('setoption name MultiPV value ' + (o.multipv || 1));
    this.envoyer('position fen ' + r.fen);
    let go = 'go depth ' + (o.profondeur || 22);
    if (o.coups && o.coups.length) go += ' searchmoves ' + o.coups.join(' ');
    this.envoyer(go);
  }

  // Le moteur ne démarre pas du tout : on prévient toutes les demandes.
  echecDemarrage(e) {
    this.pret = null;
    for (const r of this.file) r.ko(e);
    this.file = [];
  }

  // Le chien de garde.
  surveiller() {
    const r = this.enCours;
    if (!r || document.hidden) return;
    const silence = Date.now() - this.derniereActivite;
    // Durée maximale d'une recherche : 10 s en analyse rapide, 60 s sinon.
    // (Normalement c'est moins d'1 s et de quelques secondes.) Au-delà, on arrête :
    // Stockfish rend le meilleur coup trouvé jusque-là et l'analyse continue.
    const limite = (r.options.profondeur || 22) <= 14 ? 10000 : 60000;
    if (!r.stopEnvoye && Date.now() - r.debut > limite) {
      console.warn('Recherche trop longue : stop');
      r.stopEnvoye = true;
      this.derniereActivite = Date.now();
      this.envoyer('stop');
      return;
    }
    if (silence > SILENCE_MAX && !r.stopEnvoye) {
      // 1re étape : on demande gentiment d'arrêter (il rend alors son meilleur coup).
      console.warn('Stockfish silencieux depuis', Math.round(silence / 1000), 's : stop');
      r.stopEnvoye = true;
      this.derniereActivite = Date.now() - SILENCE_MAX + 4000; // 4 s pour répondre
      this.envoyer('stop');
    } else if (silence > SILENCE_MAX && r.stopEnvoye) {
      // 2e étape : toujours rien → redémarrage complet.
      this.redemarrer('bloqué');
    }
  }

  // Redémarre Stockfish et reprend la recherche interrompue.
  redemarrer(raison) {
    const r = this.enCours;
    this.enCours = null;
    this.pannes++;
    console.warn('Redémarrage de Stockfish (' + raison + '), panne n°' + this.pannes);
    if (this.multiCoeur && this.pannes >= 2) {
      this.uncoeurForce = true;
      try { localStorage.setItem('moteur-1-coeur', '1'); } catch (e) {}
    }
    this.detruire();
    this.pret = null;
    if (r && !r.annulee) this.file.unshift(r); // la recherche coupée repasse en premier
    if (this.surRedemarrage) this.surRedemarrage(raison);
    this.suivante();
  }

  // Nouvelle partie : on vide la mémoire de calcul de Stockfish.
  nouvellePartie() {
    if (this.worker && !this.enCours) this.envoyer('ucinewgame');
  }

  // Annule tout ce qui attend et arrête la recherche en cours.
  toutArreter() {
    for (const r of this.file) r.ko(new Error('annulé'));
    this.file = [];
    if (this.enCours) { this.enCours.stopEnvoye = true; this.enCours.annulee = true; this.envoyer('stop'); }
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
