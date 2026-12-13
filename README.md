# Analyse d'échecs

Appli web (iPhone) d'analyse de mes parties chess.com, façon « bilan de partie ».

- `app/` : l'appli (celle mise en ligne sur Netlify).
- `robot/` : le robot qui analyse tout seul mes 50 dernières parties terminées,
  avec Stockfish 19 natif (profondeur 22), toutes les heures.
- `analyses/` : les résultats du robot, téléchargés par l'appli à l'ouverture.
- `.github/workflows/analyse.yml` : le réglage « toutes les heures » du robot.

Changer de pseudo chess.com : modifier `robot/config.json`.
Lancer le robot à la main : onglet **Actions** → « Analyse automatique des parties » → **Run workflow**.
