// =====================================================================
// icones.js — Petits dessins (SVG) dessinés pour l'appli
// ---------------------------------------------------------------------
// Une pastille ronde pastel par type de coup, avec un symbole foncé,
// et des pictogrammes pour les cadences (bullet, blitz, rapide, quotidienne).
// Tout est du texte SVG : pas de fichier image à charger.
// =====================================================================
import { CLASSES } from './analyse.js';

// Symbole dessiné au centre d'un cercle de 100 × 100, dans la couleur « currentColor »
// (= la couleur foncée de la catégorie, donnée par le <svg> qui l'entoure).
const T = (txt, taille = 52) =>
  `<text x="50" y="${50 + taille * 0.36}" font-size="${taille}" font-weight="900" text-anchor="middle" fill="currentColor" font-family="-apple-system,'Segoe UI',Roboto,Arial,sans-serif" letter-spacing="-3">${txt}</text>`;
const GLYPHES = {
  brillant:    T('!!', 50),
  tresbon:     T('!', 58),
  meilleur:    '<path d="M50 20l8.8 18.5 20.2 2.6-14.8 14 3.8 20L50 65.4 32 75.1l3.8-20L21 41.1l20.2-2.6z" fill="currentColor"/>',
  excellent:   '<path d="M27 51l14 14 32-32" stroke="currentColor" stroke-width="11" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
  bon:         '<path d="M31 51l12 12 26-26" stroke="currentColor" stroke-width="9" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
  theorie:     '<path d="M24 33c9-4 18-4 26 2v38c-8-6-17-6-26-2zM76 33c-9-4-18-4-26 2v38c8-6 17-6 26-2z" fill="currentColor"/>',
  imprecision: T('?!', 48),
  erreur:      T('?', 58),
  occasion:    '<path d="M34 34l32 32M66 34L34 66" stroke="currentColor" stroke-width="11" stroke-linecap="round"/>',
  gaffe:       T('??', 50),
};

// Pastille d'un type de coup, prête à mettre dans la page.
export function iconeClasse(classe, taille = 22) {
  const c = CLASSES[classe];
  if (!c) return '';
  return `<svg class="icone-classe" width="${taille}" height="${taille}" viewBox="0 0 100 100" aria-label="${c.nom}" role="img" style="color:${c.texte}">` +
    `<circle cx="50" cy="50" r="48" fill="${c.fond}"/>${GLYPHES[classe]}</svg>`;
}

// Même pastille, version « posée sur l'échiquier » (coin haut-droit de la case).
// Chessground dessine customSvg dans un carré de 100 × 100 = une case.
export function badgeCase(classe) {
  const c = CLASSES[classe];
  // Ombre légère + liseré blanc pour bien se détacher des cases.
  return `<g transform="translate(62 -10) scale(0.44)" style="color:${c.texte}"><circle cx="50" cy="53" r="50" fill="rgba(30,39,51,.22)"/>` +
    `<circle cx="50" cy="48" r="49" fill="#fff"/><circle cx="50" cy="48" r="43" fill="${c.fond}"/>` +
    `<g transform="translate(5 1) scale(0.9)">${GLYPHES[classe]}</g></g>`;
}

// Pictogrammes des cadences.
const CADENCES = {
  bullet: '<path d="M7 17l3-3 6-6a3.5 3.5 0 015 5l-6 6-3 3z" fill="#C9874A"/><path d="M5 19l2-2" stroke="#C9874A" stroke-width="2" stroke-linecap="round"/>',
  blitz:  '<path d="M13 2L5 13.5h6L10 22l9-12h-6z" fill="#D9A43A"/>',
  rapid:  '<circle cx="12" cy="13" r="8" fill="none" stroke="#43699E" stroke-width="2.4"/><path d="M12 13V8.5M10 2.5h4" stroke="#43699E" stroke-width="2.4" stroke-linecap="round"/>',
  daily:  '<circle cx="12" cy="12" r="4.5" fill="#D9A43A"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2" stroke="#D9A43A" stroke-width="2" stroke-linecap="round"/>',
};
export function iconeCadence(cadence, taille = 20) {
  return `<svg width="${taille}" height="${taille}" viewBox="0 0 24 24" aria-hidden="true">${CADENCES[cadence] || CADENCES.rapid}</svg>`;
}
