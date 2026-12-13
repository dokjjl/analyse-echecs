// =====================================================================
// sons.js — Petits bruits de pièces, fabriqués par le navigateur
// ---------------------------------------------------------------------
// Pas de fichier son : on synthétise un « toc » de bois (bruit filtré très
// court). Une prise est plus sèche, un échec ajoute une petite note.
// Sur iPhone, le son ne peut démarrer qu'après un premier toucher : c'est
// pourquoi on crée le "contexte audio" au premier geste.
// =====================================================================
let ctx = null;
export let sonsActifs = true;
export function activerSons(oui) { sonsActifs = oui; }

function contexte() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}
// iPhone : le son n'est autorisé qu'après un vrai geste (doigt RELÂCHÉ ou clic).
// À chaque geste, on (re)démarre l'audio et on joue un son vide pour le « réveiller ».
function debloquer() {
  const c = contexte();
  if (!c) return;
  try {
    const vide = c.createBufferSource();
    vide.buffer = c.createBuffer(1, 1, 22050);
    vide.connect(c.destination);
    vide.start(0);
  } catch (e) {}
}
for (const ev of ['touchend', 'click', 'keydown']) window.addEventListener(ev, debloquer, { passive: true });

// iPhone en mode silencieux : par défaut, Safari coupe le son des pages web.
// Si on veut quand même entendre les pièces, on passe en mode « lecture »
// (attention : ça peut mettre en pause la musique d'une autre appli).
export function sonsMemeEnSilencieux(oui) {
  try { if (navigator.audioSession) navigator.audioSession.type = oui ? 'playback' : 'auto'; } catch (e) {}
}

// Un « toc » : bruit blanc très bref passé dans un filtre.
function toc(frequence, duree, volume) {
  const c = contexte();
  if (!c) return;
  const n = Math.floor(c.sampleRate * duree);
  const tampon = c.createBuffer(1, n, c.sampleRate);
  const d = tampon.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 4);
  const src = c.createBufferSource();
  src.buffer = tampon;
  const filtre = c.createBiquadFilter();
  filtre.type = 'bandpass';
  filtre.frequency.value = frequence;
  filtre.Q.value = 1.2;
  const g = c.createGain();
  g.gain.value = volume;
  src.connect(filtre).connect(g).connect(c.destination);
  src.start();
}

function note(frequence, duree, volume) {
  const c = contexte();
  if (!c) return;
  const o = c.createOscillator(), g = c.createGain();
  o.type = 'sine';
  o.frequency.value = frequence;
  g.gain.setValueAtTime(volume, c.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + duree);
  o.connect(g).connect(c.destination);
  o.start();
  o.stop(c.currentTime + duree);
}

// type : 'coup' | 'prise' | 'echec' | 'roque' | 'fin'
export function jouerSon(type) {
  if (!sonsActifs) return;
  try {
    if (type === 'prise') { toc(1700, 0.09, 1.6); toc(900, 0.06, 0.8); }
    else if (type === 'roque') { toc(1100, 0.06, 1.1); setTimeout(() => toc(1100, 0.06, 1.1), 90); }
    else if (type === 'echec') { toc(1100, 0.07, 1.2); note(880, 0.18, 0.08); }
    else if (type === 'fin') { note(523, 0.25, 0.08); setTimeout(() => note(659, 0.35, 0.08), 160); }
    else toc(1100, 0.07, 1.2);
  } catch (e) {}
}

// Choisit le bon son pour un coup chess.js (san, captured…).
export function sonDuCoup(m) {
  if (!m) return;
  if (m.san.includes('#')) return jouerSon('fin');
  if (m.san.includes('+')) return jouerSon('echec');
  if (m.san.startsWith('O-O')) return jouerSon('roque');
  jouerSon(m.captured ? 'prise' : 'coup');
}
