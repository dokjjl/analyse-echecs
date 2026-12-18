// =====================================================================
// sw.js — « Service worker » : un petit relais entre l'appli et le réseau
// ---------------------------------------------------------------------
// 1) Il garde une copie des fichiers de l'appli → elle s'ouvre même sans
//    réseau (l'analyse marche hors ligne ; seules la récupération des
//    parties et les aides Lichess ont besoin d'internet).
// 2) Il ajoute les en-têtes COOP/COEP qui « isolent » la page : c'est ce
//    qui autorise Stockfish à utiliser plusieurs cœurs. (Sur Netlify, le
//    fichier _headers les envoie déjà ; ceci sert de roue de secours.)
// =====================================================================
const CACHE = 'analyse-echecs-v18';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

// Ajoute les en-têtes d'isolation à une réponse.
function avecIsolation(rep) {
  if (!rep || rep.status === 0) return rep;
  const h = new Headers(rep.headers);
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  h.set('Cross-Origin-Embedder-Policy', 'require-corp');
  h.set('Cross-Origin-Resource-Policy', 'same-origin');
  return new Response(rep.body, { status: rep.status, statusText: rep.statusText, headers: h });
}

self.addEventListener('fetch', e => {
  const req = e.request;
  // On ne touche qu'aux fichiers de l'appli (pas à chess.com ni Lichess).
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith((async () => {
    try {
      // D'abord le réseau (pour avoir la dernière version)…
      const rep = await fetch(req);
      if (rep.ok) { const copie = rep.clone(); caches.open(CACHE).then(c => c.put(req, copie)); }
      return avecIsolation(rep);
    } catch (err) {
      // … sinon la copie gardée (hors ligne).
      const enCache = await caches.match(req);
      if (enCache) return avecIsolation(enCache);
      throw err;
    }
  })());
});
