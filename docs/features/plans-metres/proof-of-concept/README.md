# Plans et métrés · Premier lot du PoC

Cette branche exécute les expériences EXP-001 et EXP-002 du dossier « Rivqo – Plans et métrés – PoC Étape A v0.1.0 ». Le code est isolé de l’application. Les jeux DS-01 et DS-02 sont les fichiers originaux de l’archive. Les [empreintes vérifiées](evidence/EXP-001/hashes.json) couvrent les 26 documents de référence et les 13 jeux du manifeste fourni.

| Expérience | Résultat observé | Portée |
| --- | --- | --- |
| EXP-001 · Socle | 47/47 tests historiques, 58/58 contrôles de syntaxe, génération de l’aperçu réussie. Le devis fictif de 56,36 € passe par quatre révisions. Le document signé correspond à la révision 3 présentée au portail. | Copie des fichiers suivis au commit `890156e`, Linux x64 et Node 24.22.3. La préparation initiale utilisait Windows et Node 24.24.0. |
| EXP-002 · Géométrie | 127/127 cas synthétiques conformes sous Node et Chromium, résultats bruts identiques. Le corpus comprend 100 contours en L générés avec la graine 20261221. | Géométrie plane sous hypothèse orthogonale. L’angle mesuré par une diagonale visible qualifie le coin sélectionné. |

Le [solveur](src/geometry.mjs) reçoit une liste ordonnée de murs avec identifiant, direction E/S/W/N et longueur en millimètres entiers. Une cote absente vaut `null`. La fermeture permet de déduire une seule inconnue par axe et de la restituer séparément des mesures. Une indétermination, un écart de fermeture ou un contour invalide suspend le calcul du sol. L’aire est exprimée en mm² sous forme de chaîne entière et le périmètre en mm.

Pour le L de référence, l’oracle indépendant donne 4 × 3 − 1 × 1 = **11 m²** et **14 ml**. Les mêmes côtés de 3 et 4 m peuvent délimiter un rectangle de 12 m² ou un parallélogramme à 60° d’environ 10,39 m². La fermeture seule ne suffit donc pas à établir l’aire réelle d’une pièce.

## Rejouer

Depuis ce dossier, avec Node 24 et sans dépendance npm supplémentaire, exécuter les commandes suivantes. Le dernier argument du runner désigne un nouveau dossier dont le parent existe. Il conserve les entrées générées, les observations et leurs empreintes.

```sh
bash scripts/reproduce-baseline.sh
node --test tests/exp-002.test.mjs
node scripts/run-exp.mjs EXP-002 /tmp/rivqo-exp-002-rejeu
```

Pour rejouer dans un navigateur, servir ce dossier avec `python3 -m http.server 3401 --bind 127.0.0.1` et ouvrir `http://127.0.0.1:3401/tests/exp-002.html`. La page affiche le décompte et une ligne par observation. Le contrôle archivé utilise Chromium 156 en mode headless.

Les [commandes du socle](logs/EXP-001/commands.json), le [témoin commercial](results/EXP-001/commercial-witness.json), le [résumé Node](results/EXP-002/run-01/summary.json), les [observations attendues et obtenues](results/EXP-002/run-01/topology-cases.jsonl) et la [comparaison Chromium](evidence/EXP-002/chromium.json) permettent de vérifier chaque résultat. Le [registre](results/experiment-status.csv) conserve l’avancement des 15 expériences.

Le prochain lot géométrique est EXP-003, qui évalue les écarts de mesure et les conditions d’une estimation. Les essais tactiles, hors ligne et Bluetooth demandent leurs propres preuves. La décision de passage au produit reste ouverte.
