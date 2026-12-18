// =====================================================================
// stats.js — Tes chiffres par période, pour le classement entre amis
// ---------------------------------------------------------------------
// Pour chaque partie analysée, on garde un tout petit « bilan » (jamais
// effacé, même quand la grosse analyse est supprimée pour faire de la place) :
//   { id, fin (date), precision, gaffes, brillants }
// À partir de ces bilans on calcule, pour la semaine en cours, le mois en
// cours et depuis toujours : nombre de parties, gaffes, brillants, précision.
// Le classement compare des MOYENNES PAR PARTIE : c'est juste même pour
// quelqu'un qui joue peu.
// =====================================================================

// Bilan d'une partie pour le joueur "pseudo" (null si ce n'est pas sa partie).
export function bilanPartie(partie, resultat, pseudo) {
  const moi = partie.blanc.nom.toLowerCase() === pseudo ? 'w' : partie.noir.nom.toLowerCase() === pseudo ? 'b' : null;
  if (!moi || !resultat || !resultat.resume) return null;
  const r = resultat.resume[moi];
  return { id: String(partie.id), fin: partie.fin, precision: r.precision, gaffes: r.compte.gaffe || 0, brillants: r.compte.brillant || 0 };
}

// Numéro de semaine (norme ISO : la semaine commence le lundi), ex. « 2026-S51 ».
function cleSemaine(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const jour = t.getUTCDay() || 7;          // lundi = 1 … dimanche = 7
  t.setUTCDate(t.getUTCDate() + 4 - jour);  // le jeudi de la même semaine
  const debutAnnee = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const semaine = Math.ceil(((t - debutAnnee) / 86400000 + 1) / 7);
  return `${t.getUTCFullYear()}-S${String(semaine).padStart(2, '0')}`;
}
const cleMois = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

// Les clés de période « maintenant » (ou à la date donnée, en secondes).
export function clesPeriodes(secondes = Date.now() / 1000) {
  const d = new Date(secondes * 1000);
  return { semaine: cleSemaine(d), mois: cleMois(d), tout: 'tout' };
}

// Additionne les bilans de chaque période.
export function calculerStats(bilans) {
  const maintenant = clesPeriodes();
  const vide = cle => ({ cle, parties: 0, gaffes: 0, brillants: 0, sommePrecision: 0 });
  const stats = { semaine: vide(maintenant.semaine), mois: vide(maintenant.mois), tout: vide('tout') };
  for (const b of bilans) {
    const cles = clesPeriodes(b.fin);
    for (const periode of ['semaine', 'mois', 'tout']) {
      if (cles[periode] !== stats[periode].cle) continue;
      const s = stats[periode];
      s.parties++; s.gaffes += b.gaffes; s.brillants += b.brillants; s.sommePrecision += b.precision;
    }
  }
  return stats;
}

// Les 3 valeurs du classement pour une période.
// Si les chiffres d'un ami datent d'une autre semaine (ou d'un autre mois), ils ne comptent pas.
export function valeursClassement(stats, periode) {
  const s = stats && stats[periode];
  const cleAttendue = clesPeriodes()[periode];
  if (!s || s.cle !== cleAttendue || !s.parties) return { parties: 0, precision: null, gaffes: null, brillants: null };
  return {
    parties: s.parties,
    precision: s.sommePrecision / s.parties,
    gaffes: s.gaffes / s.parties,
    brillants: s.brillants / s.parties,
  };
}
