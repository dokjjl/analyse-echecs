// =====================================================================
// graphe.js — Le graphe d'évaluation de toute la partie
// ---------------------------------------------------------------------
// Zone blanche = avantage des Blancs, zone sombre = avantage des Noirs
// (en chances de gain, donc les gros écarts se voient bien).
// Des points de couleur marquent gaffes, erreurs, occasions et brillants,
// un trait vertical montre où on en est. Toucher / glisser = aller au coup.
// =====================================================================
import { CLASSES } from './analyse.js';

const MARQUES = ['brillant', 'tresbon', 'occasion', 'erreur', 'gaffe'];

// conteneur : élément <div> ; valeurs : chances de gain des Blancs (0–100) par position ;
// classes : classe de chaque coup ; ply : position affichée ; allerA(n) : navigation.
export function dessinerGraphe(conteneur, { valeurs, classes, ply, allerA }) {
  const L = conteneur.clientWidth || 300, H = conteneur.clientHeight || 52;
  if (!valeurs || valeurs.length < 2) {
    conteneur.innerHTML = `<svg width="${L}" height="${H}"><rect width="${L}" height="${H}" fill="#403d39"/>` +
      `<line x1="0" y1="${H / 2}" x2="${L}" y2="${H / 2}" stroke="#6b6865" stroke-width="1"/></svg>`;
    return;
  }
  const n = valeurs.length - 1;
  const x = i => (i / n) * L;
  const y = v => H - (v / 100) * H; // 100 % Blancs = en haut
  // Courbe : on part du bas à gauche, on suit les valeurs, on revient en bas à droite.
  let chemin = `M0 ${H}`;
  valeurs.forEach((v, i) => { chemin += ` L${x(i).toFixed(1)} ${y(v).toFixed(1)}`; });
  chemin += ` L${L} ${H} Z`;

  let points = '';
  (classes || []).forEach((c, i) => {
    if (!MARQUES.includes(c)) return;
    points += `<circle cx="${x(i + 1).toFixed(1)}" cy="${y(valeurs[i + 1]).toFixed(1)}" r="3.6" fill="${CLASSES[c].couleur}" stroke="#1f1e1c" stroke-width="1"/>`;
  });
  conteneur.innerHTML =
    `<svg width="${L}" height="${H}" role="img" aria-label="Graphe d'évaluation de la partie">` +
    `<rect width="${L}" height="${H}" fill="#403d39"/>` +
    `<path d="${chemin}" fill="#f0efeb"/>` +
    `<line x1="0" y1="${H / 2}" x2="${L}" y2="${H / 2}" stroke="#8a8885" stroke-width="1" stroke-dasharray="2 3" opacity=".7"/>` +
    `<line x1="${x(ply).toFixed(1)}" y1="0" x2="${x(ply).toFixed(1)}" y2="${H}" stroke="#81b64c" stroke-width="2"/>` +
    points + `</svg>`;

  // Toucher ou glisser le doigt sur le graphe pour se déplacer dans la partie.
  if (!conteneur.dataset.branche) {
    conteneur.dataset.branche = '1';
    const versCoup = e => {
      const r = conteneur.getBoundingClientRect();
      const t = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      conteneur._allerA(Math.round(t * conteneur._n));
    };
    conteneur.addEventListener('pointerdown', e => { conteneur.setPointerCapture(e.pointerId); versCoup(e); });
    conteneur.addEventListener('pointermove', e => { if (conteneur.hasPointerCapture(e.pointerId)) versCoup(e); });
  }
  conteneur._allerA = allerA;
  conteneur._n = n;
}
