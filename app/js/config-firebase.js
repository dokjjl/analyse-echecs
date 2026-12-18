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
export const CONFIG_FIREBASE = null;
