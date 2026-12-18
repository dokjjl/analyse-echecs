// =====================================================================
// config-firebase.js — Les « clés » du projet Firebase (comptes + sauvegarde)
// ---------------------------------------------------------------------
// Tant que CONFIG_FIREBASE vaut null, l'appli marche sans comptes
// (tout reste sur le téléphone). Pour activer les comptes, on remplace
// null par l'objet donné par Firebase (Paramètres du projet → Vos applis
// → Configuration), par exemple :
//
// export const CONFIG_FIREBASE = {
//   apiKey: "AIza...",
//   authDomain: "mon-projet.firebaseapp.com",
//   projectId: "mon-projet",
//   appId: "1:123:web:abc",
// };
//
// Ces valeurs ne sont pas secrètes : la sécurité vient des « règles »
// Firestore (fichier firestore.rules), qui interdisent à chacun de lire
// ou modifier les données des autres.
// =====================================================================
// Projet « analyse-echecs » (créé le 18/12/2026, base Firestore en Europe : eur3).
export const CONFIG_FIREBASE = {
  apiKey: "AIzaSyAABjTKv2N5XnwZV-QMCCPr_loMsR90tD0",
  authDomain: "analyse-echecs-1d3ac.firebaseapp.com",
  projectId: "analyse-echecs-1d3ac",
  storageBucket: "analyse-echecs-1d3ac.firebasestorage.app",
  messagingSenderId: "534707514045",
  appId: "1:534707514045:web:933409a52207bc2fd425d4",
};
