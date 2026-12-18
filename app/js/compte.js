// =====================================================================
// compte.js — Comptes utilisateurs et sauvegarde en ligne (Firebase)
// ---------------------------------------------------------------------
// - Connexion par e-mail + mot de passe. On reste connecté (même après
//   avoir fermé l'appli) grâce à la mémoire du navigateur.
// - Les données de chaque utilisateur sont rangées dans Firestore sous
//   utilisateurs/<son identifiant>/… : personne d'autre ne peut les lire.
//
//   utilisateurs/<uid>                 → profil : { pseudo, analyses:{id:date}, gaffes:{id:date} }
//   utilisateurs/<uid>/analyses/<id>   → { json } : une analyse de partie
//   utilisateurs/<uid>/gaffes/<id>     → { json } : une gaffe à rejouer
//
// Le profil contient la liste (id → date) de ce qui est en ligne : à la
// connexion, on ne télécharge que ce qui manque ou a changé.
// =====================================================================
import { CONFIG_FIREBASE } from './config-firebase.js';

let fb = null, auth = null, db = null, utilisateur = null;
const ecouteurs = [];

export const comptesActifs = () => !!CONFIG_FIREBASE;
export const utilisateurActuel = () => utilisateur;
export const surChangementCompte = f => ecouteurs.push(f);

// Démarre Firebase (seulement si la configuration est remplie).
// Le module (250 Ko) peut mettre quelques secondes à arriver juste après une mise à jour :
// initCompte() renvoie toujours la même « promesse », que les boutons attendent (voir pret()).
// En cas d'échec, on retient la cause et on pourra réessayer.
let demarrage = null, erreurDemarrage = null, appFb = null;
export function initCompte() {
  if (!CONFIG_FIREBASE) return Promise.resolve();
  if (!demarrage) demarrage = (async () => {
    try {
      fb = await import('../lib/firebase.js');
      if (!appFb) appFb = fb.initializeApp(CONFIG_FIREBASE);
      const app = appFb;
      // On garde la connexion dans le téléphone : pas besoin de se reconnecter.
      auth = fb.initializeAuth(app, { persistence: [fb.indexedDBLocalPersistence, fb.browserLocalPersistence] });
      db = fb.getFirestore(app);
      fb.onAuthStateChanged(auth, u => { utilisateur = u; for (const f of ecouteurs) f(u); });
      erreurDemarrage = null;
    } catch (e) {
      console.warn('Firebase indisponible :', e);
      erreurDemarrage = e;
      fb = auth = db = null;
      demarrage = null; // on pourra réessayer
    }
  })();
  return demarrage;
}

// Avant chaque action de compte : on attend que Firebase soit prêt (au besoin on réessaie).
async function pret() {
  await initCompte();
  if (!auth) await initCompte();
  if (!auth) {
    const cause = erreurDemarrage ? (erreurDemarrage.message || String(erreurDemarrage)) : 'raison inconnue';
    throw new Error(`Le module de connexion n'a pas pu se charger (${cause}). Vérifie ta connexion internet, puis réessaie.`);
  }
}

// Messages d'erreur en français.
function traduire(e) {
  const code = (e && e.code) || '';
  return ({
    'auth/invalid-email': 'Adresse e-mail invalide.',
    'auth/email-already-in-use': 'Un compte existe déjà avec cet e-mail. Connecte-toi.',
    'auth/weak-password': 'Mot de passe trop court (6 caractères minimum).',
    'auth/invalid-credential': 'E-mail ou mot de passe incorrect.',
    'auth/wrong-password': 'E-mail ou mot de passe incorrect.',
    'auth/user-not-found': 'Aucun compte avec cet e-mail.',
    'auth/too-many-requests': 'Trop d\'essais. Réessaie dans quelques minutes.',
    'auth/network-request-failed': 'Pas de connexion internet.',
    'auth/missing-password': 'Entre un mot de passe.',
  })[code] || ('Erreur : ' + (e && e.message ? e.message : code));
}
const avecMessage = async f => {
  await pret(); // (message clair si le module de connexion n'est pas chargé)
  try { return await f(); } catch (e) { throw new Error(traduire(e)); }
};

export const creerCompte = (email, mdp) => avecMessage(() => fb.createUserWithEmailAndPassword(auth, email.trim(), mdp));
export const connecter = (email, mdp) => avecMessage(() => fb.signInWithEmailAndPassword(auth, email.trim(), mdp));
export const motDePasseOublie = email => avecMessage(() => fb.sendPasswordResetEmail(auth, email.trim()));
export const deconnecter = async () => { await pret(); return fb.signOut(auth); };

// ---------- Données ----------
// Un identifiant de document ne peut pas contenir « / » : on le nettoie.
export const cleSure = id => String(id).replace(/[^a-zA-Z0-9_-]/g, '_');
const refProfil = () => fb.doc(db, 'utilisateurs', utilisateur.uid);
const refElement = (type, id) => fb.doc(db, 'utilisateurs', utilisateur.uid, type, cleSure(id));

export async function lireProfil() {
  if (!utilisateur) return null;
  const s = await fb.getDoc(refProfil());
  return s.exists() ? s.data() : {};
}

// Fusionne des champs dans le profil (ex. { pseudo: 'qokjjl' }).
export async function majProfil(champs) {
  if (!utilisateur) return;
  try { await fb.setDoc(refProfil(), champs, { merge: true }); } catch (e) { console.warn('Profil non sauvé', e); }
}

// type : 'analyses' ou 'gaffes' ; date : quand l'élément a changé (sert à la synchro).
export async function sauverEnLigne(type, id, objet, date) {
  if (!utilisateur) return;
  try {
    await fb.setDoc(refElement(type, id), { id: String(id), json: JSON.stringify(objet), date });
    await fb.setDoc(refProfil(), { [type]: { [cleSure(id)]: date } }, { merge: true });
  } catch (e) { console.warn('Sauvegarde en ligne impossible', e); }
}

export async function supprimerEnLigne(type, id) {
  if (!utilisateur) return;
  try {
    await fb.deleteDoc(refElement(type, id));
    await fb.setDoc(refProfil(), { [type]: { [cleSure(id)]: fb.deleteField() } }, { merge: true });
  } catch (e) { console.warn('Suppression en ligne impossible', e); }
}

// Renvoie { id (l'identifiant d'origine), objet, date } ou null.
export async function lireEnLigne(type, cle) {
  if (!utilisateur) return null;
  const s = await fb.getDoc(refElement(type, cle));
  if (!s.exists()) return null;
  const d = s.data();
  return { id: d.id || cle, objet: JSON.parse(d.json), date: d.date };
}

// =====================================================================
// AMIS ET CLASSEMENT
// ---------------------------------------------------------------------
//   joueurs/<uid>  → ta fiche publique : { nom, pseudo, code, stats, maj }
//                    (lisible par les autres joueurs connectés : seulement
//                    ton pseudo chess.com et tes moyennes, rien d'autre)
//   codes/<CODE>   → { uid } : retrouver quelqu'un grâce à son code ami
//   Ta liste d'amis reste PRIVÉE, dans ton profil : utilisateurs/<uid>.amis
// =====================================================================
const refJoueur = uid => fb.doc(db, 'joueurs', uid);
const refCode = code => fb.doc(db, 'codes', code);

// Met à jour ta fiche publique (nom, pseudo, statistiques…).
export async function publierJoueur(champs) {
  if (!utilisateur) return;
  try { await fb.setDoc(refJoueur(utilisateur.uid), { ...champs, maj: Date.now() }, { merge: true }); }
  catch (e) { console.warn('Fiche joueur non publiée', e); }
}

// La fiche publique d'un joueur (ou null).
export async function lireJoueur(uid) {
  try { const s = await fb.getDoc(refJoueur(uid)); return s.exists() ? { uid, ...s.data() } : null; }
  catch (e) { return null; }
}

// Ton code ami (6 caractères faciles à lire). Créé la première fois.
const LETTRES = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sans I, O, 0, 1 (trop faciles à confondre)
export async function monCodeAmi() {
  if (!utilisateur) return null;
  const profil = (await lireProfil()) || {};
  if (profil.code) return profil.code;
  for (let essai = 0; essai < 5; essai++) {
    let code = '';
    for (let i = 0; i < 6; i++) code += LETTRES[Math.floor(Math.random() * LETTRES.length)];
    const s = await fb.getDoc(refCode(code));
    if (s.exists()) continue; // déjà pris : on en tire un autre
    await fb.setDoc(refCode(code), { uid: utilisateur.uid });
    await majProfil({ code });
    await publierJoueur({ code });
    return code;
  }
  throw new Error('Impossible de créer un code ami, réessaie.');
}

// Retrouve un joueur par son code ami → son identifiant (uid) ou null.
export async function trouverParCode(code) {
  const propre = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (propre.length !== 6) return null;
  const s = await fb.getDoc(refCode(propre));
  return s.exists() ? s.data().uid : null;
}
