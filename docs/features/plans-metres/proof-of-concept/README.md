# Plans et métrés · PoC de géométrie

Cette branche exécute les expériences EXP-001 à EXP-008 du dossier « Rivqo – Plans et métrés – PoC Étape A v0.1.0 ». Le code est isolé de l’application. Les jeux DS-01 à DS-08 sont les fichiers originaux de l’archive. Les [empreintes vérifiées](evidence/EXP-001/hashes.json) couvrent les 26 documents de référence et les 13 jeux du manifeste fourni.

| Expérience | Résultat observé | Portée |
| --- | --- | --- |
| EXP-001 · Socle | 47/47 tests historiques, 58/58 contrôles de syntaxe, génération de l’aperçu réussie. Le devis fictif de 56,36 € passe par quatre révisions. Le document signé correspond à la révision 3 présentée au portail. | Copie des fichiers suivis au commit `890156e`, Linux x64 et Node 24.22.3. La préparation initiale utilisait Windows et Node 24.24.0. |
| EXP-002 · Géométrie | 127/127 cas synthétiques conformes sous Node et Chromium, résultats bruts identiques. Le corpus comprend 100 contours en L générés avec la graine 20261221. | Géométrie plane sous hypothèse orthogonale. L’angle mesuré par une diagonale visible qualifie le coin sélectionné. |

Le [solveur](src/geometry.mjs) reçoit une liste ordonnée de murs avec identifiant, direction E/S/W/N et longueur en millimètres entiers. Une cote absente vaut `null`. La fermeture permet de déduire une seule inconnue par axe et de la restituer séparément des mesures. Une indétermination, un écart de fermeture ou un contour invalide suspend le calcul du sol. L’aire est exprimée en mm² sous forme de chaîne entière et le périmètre en mm.

Pour le L de référence, l’oracle indépendant donne 4 × 3 − 1 × 1 = **11 m²** et **14 ml**. Les mêmes côtés de 3 et 4 m peuvent délimiter un rectangle de 12 m² ou un parallélogramme à 60° d’environ 10,39 m². La fermeture seule ne suffit donc pas à établir l’aire réelle d’une pièce.

## EXP-003 · Ajustement des cotes

Deux méthodes de fermeture de contour ont été évaluées sur 2 800 contours de calibration et 2 800 contours de test, répartis entre quatre formes. Aucune des 32 combinaisons de méthode et de seuil ne respecte le critère surfacique en calibration. Le test indépendant confirme le problème à titre descriptif. Les deux méthodes demeurent expérimentales. [Décision et contre-exemple synthétique](evidence/EXP-003/decision.md)

Les cotes saisies restent intactes. Le prototype lie la confirmation d’une estimation à la révision de la pièce et à l’empreinte du résultat, et le report interne simulé exige un second accord. Une différence de mesures ou de révision invalide l’accord précédent. [Protocole](evidence/EXP-003/protocol.md)

## EXP-004 · Croquis tactile

En mode **À main levée**, revenez dans le cercle du départ et relâchez quand la page l’indique. Si le trait reste ouvert, vérifiez le pointillé puis choisissez **Relier le dernier point au départ**. Un repère rouge signale où les lignes se coupent. En mode **Coin par coin**, touchez chaque coin dans l’ordre des murs, puis cliquez sur **Fermer le contour**. **Annuler** retire le dernier coin posé. Les murs et leurs sommets sont également accessibles depuis la liste. Une correction reste en aperçu jusqu’à sa confirmation. Les cotes d’ouverture restent visibles dans la fiche d’ouverture. La position des sommets est en pixels et le croquis ne crée aucune longueur mesurée.

Depuis la racine du dépôt sous PowerShell :

```powershell
npx.cmd --yes --package=node@24 -- node docs/features/plans-metres/proof-of-concept/scripts/serve-poc.mjs --port 3401
```

Ouvrir [le croquis local](http://127.0.0.1:3401/sketch/). **Exemple en L** prépare un contour à six murs. **Pièce d’essai** charge le cas fictif avec 30 murs, 20 ouvertures et 20 références de calcul. Depuis le répertoire du PoC, `node --test tests/exp-004.test.mjs` exécute les tests Node. `node scripts/run-sketch-corpus.mjs ./rejeu-exp-004` rejoue les traces synthétiques. `python3 scripts/check-sketch-browser.py ./rejeu-navigateur-exp-004` exécute les contrôles d’interaction avec Playwright Python et Chromium installé.

Le [protocole](evidence/EXP-004/protocol.md), le [bilan Chromium](results/EXP-004/browser/browser-summary.json) et la [fiche d’essai iPhone](evidence/EXP-004/iphone.md) décrivent la portée des vérifications. Le prototype fonctionne localement. Un essai iPhone nécessite une origine HTTPS de test accessible à l’appareil.

### Essayer une mesure sur un mur

Sur [le croquis local](http://127.0.0.1:3401/sketch/), accepter un contour, puis sélectionner un mur dans le plan ou dans la liste. Choisir la distance et l’unité, puis **Armer le tir simulé** et **Simuler un tir**. La mesure est affectée uniquement au mur armé. Pour saisir une cote directement, utiliser **Enregistrer à la main**. Une nouvelle mesure qui remplace une cote déjà prise demande confirmation.

Avec **Exemple en L**, les distances fictives sont préremplies mur par mur. Après les six prises, vérifier **11 m² et 14 m de périmètre**, sous hypothèse orthogonale. L’aperçu conserve les cotes dans la page et utilise des événements simulés. Le parcours du télémètre physique reste à qualifier. Pour reproduire les contrôles, exécuter `node --test tests/acquisition-preview.test.mjs` ou `python3 scripts/check-capture-browser.py ./rejeu-capture` avec Playwright Python et Chromium. [Capture du L mesuré](results/capture-preview/mesures-simulees.png)

## EXP-005 · Unités, métrés et quantité à reporter

Le moteur partagé [normalise les cotes](src/units.mjs) en millimètres et [calcule les métrés](src/quantities.mjs) avec des fractions exactes. L’arrondi au centième intervient en fin de calcul. Une confirmation dépend de la valeur et des sources utilisées. Le report reste simulé dans le PoC.

Depuis ce dossier, lancer `node --test tests/exp-005.test.mjs`, puis `node scripts/run-exp.mjs EXP-005 ./rejeu-exp-005` pour rejouer l’oracle indépendant. Le runner utilise `py` sous Windows et `python3` ailleurs. La variable `RIVQO_PYTHON` permet de choisir un autre exécutable. Pour vérifier Chromium, lancer `python3 scripts/check-quantities-browser.py ./rejeu-exp-005` avec Playwright Python et Chromium installés. [Résultats détaillés](evidence/EXP-005/results.md)

## EXP-006 · Stockage local et reprise d’une visite

Démarrer le serveur du PoC sur le port 3401 comme pour le croquis, puis ouvrir [la visite fictive](http://127.0.0.1:3401/offline/). Se connecter avec le compte **A** et le code **test-A**, préparer P1 et P2, puis passer le navigateur hors connexion en gardant la visite ouverte. Les cotes et le calcul fictif sont stockés sur l’appareil avec un journal local. P3 reste en lecture en ligne et P4 est indisponible.

Pour reprendre après une fermeture, se reconnecter sous A quand le réseau revient. Le compte **B** et le code **test-B** reproduisent le cas sans accès. EXP-006 conserve le journal. Le mode normal du prototype inclut désormais le rejeu d’EXP-007. Le serveur lancé avec `--local-only` reproduit le test de stockage isolé. Pour rejouer les contrôles, exécuter `node --test tests/exp-006.test.mjs` puis `python3 scripts/check-offline-browser.py ./rejeu-exp-006` depuis ce dossier. Le second script requiert Playwright Python et Chromium. [Protocole](evidence/EXP-006/protocol.md) · [Résultats](evidence/EXP-006/results.md)

## EXP-007 · Synchronisation de la visite

Lancer le serveur habituel, ouvrir [la visite fictive](http://127.0.0.1:3401/offline/) et préparer les deux pièces sous A. Enregistrer une cote pendant la coupure puis rétablir le réseau. L’envoi reprend automatiquement après contrôle de la session. Le bouton **Synchroniser** permet une relance manuelle. Le compteur baisse à réception d’un accusé. En cas de conflit, **Comparer** affiche la cote locale et celle du serveur avant export ou réapplication explicite.

Depuis ce dossier, `node --test tests/exp-007.test.mjs` exécute les contrôles Node et SQLite. `node scripts/run-exp.mjs EXP-007 ./rejeu-exp-007` archive les métriques serveur. `python3 scripts/check-replay-browser.py ./rejeu-chromium-exp-007` rejoue les parcours Chromium avec Playwright Python. [Résultats détaillés](evidence/EXP-007/results.md)

## EXP-008 · Report privé sur un devis

Le prototype rattache une source de métré à une ligne et à une révision du devis sur une copie de Rivqo. Une même visite peut alimenter deux brouillons. La confirmation d’un nouveau métré s’applique au devis choisi et conserve le tarif. Le protocole couvre aussi la permutation des lignes, la rupture confirmée du rattachement et la reprise après une erreur de transaction. Les références de provenance sont stockées dans le schéma privé 009 de la copie.

Depuis ce dossier, lancer `node --test tests/exp-008.test.mjs` ou `node scripts/run-exp.mjs EXP-008 ./rejeu-exp-008` avec Node 24, Git et tar. Le runner reconstruit le socle depuis Git et applique le patch dans un répertoire temporaire. [Résultats détaillés](evidence/EXP-008/results.md)

## EXP-009 · Cycle commercial et confidentialité

La provenance privée suit les révisions d'un devis sur la copie commerciale de test, jusqu'à l'archivage. La validation renvoie un conflit si un métré lié a changé. Mettre à jour la quantité ou confirmer le détachement permet de reprendre. Le portail, la preuve et les exports utilisent la projection commerciale.

Depuis ce dossier, lancer `node --test tests/exp-009.test.mjs` avec Node 24, Git et tar. Le rejeu complet ajoute les vérifications Chromium du portail, du PDF, du CSV et du cache. [Protocole et commandes](evidence/EXP-009/protocol.md) · [Résultats détaillés](evidence/EXP-009/results.md)

## EXP-010 · Prise de cotes simulée

Dans [le croquis local](http://127.0.0.1:3401/sketch/), choisir **Exemple en L**, accepter le contour, puis sélectionner un mur. **Démarrer le guidage ici** arme ce mur. Cliquer sur **Simuler un tir** pour enregistrer la cote et passer à la cible suivante. Pour une prise indépendante, utiliser **Armer le tir simulé**. Les **Options du simulateur** permettent de choisir un tir sans identifiant, de simuler une coupure ou un refus et de tester la saisie clavier avec confirmation.

Depuis ce dossier, lancer `node --test tests/exp-010.test.mjs` avec Node 24. [Qualification et commandes de rejeu](evidence/EXP-010/qualification-sim-only.md)

## EXP-013 · Charge SQLite

Le banc reproduit les lectures paginées et l’enregistrement de snapshots versionnés sur une base SQLite fictive. Il compare les mêmes visites avec et sans l’index de pagination et provoque un verrou réel pour vérifier le rejeu d’une commande.

Avec Node 24, Git et tar, lancer depuis ce dossier `node scripts/run-exp.mjs EXP-013 ./rejeu-exp-013 --seed 20261221`. [Protocole, mesures et limites](evidence/EXP-013/results.md)

## EXP-014 · Migration, sauvegarde et restauration

Le rejeu ajoute les migrations privées à une copie de Rivqo avec données fictives. Il vérifie le retour arrière sur erreur SQL, la sauvegarde de la base pendant une écriture et la relecture des devis signés et des reçus sur une instance restaurée.

Depuis ce dossier, avec Node 24, Git et tar, lancer `node scripts/run-exp.mjs EXP-014 ./rejeu-exp-014 --test-db`. Le script crée ses bases temporaires dans le nouveau dossier de sortie. [Résultats et protocole](evidence/EXP-014/results.md)

## EXP-015 · Visite, relevé et devis

Depuis la racine du dépôt sous PowerShell, lancer le démonstrateur avec les données fictives L et Bain.

```powershell
npx.cmd --yes --package=node@24 -- node docs/features/plans-metres/proof-of-concept/scripts/serve-poc.mjs --port 3401 --vertical
```

Ouvrir la visite, se connecter avec **A / test-A** et préparer P1 et P2. Le parcours réunit le croquis, le calcul, le relevé hors ligne, le conflit et le report de la faïence. [Visite et devis d’essai](http://127.0.0.1:3401/essai/) · [Recette iPhone et HTTPS](evidence/EXP-015/iphone.md) · [Ergonomie du parcours mobile](evidence/EXP-015/refonte-mobile.md) · [Résultats Chromium](evidence/EXP-015/results.md)

## Audit C · Passage à l’implémentation

Le bilan rassemble les résultats des 15 expériences, le nouveau rejeu Chromium et les décisions encore ouvertes. [Rapport et portes de passage](15-GO-NO-GO-REPORT.md) · [Arbitrages métier](evidence/audit-c/decisions.md)

## Rejouer

Depuis ce dossier, avec Node 24 et sans dépendance npm supplémentaire, exécuter les commandes suivantes. Le dernier argument du runner désigne un nouveau dossier dont le parent existe. Il conserve les entrées générées, les observations et leurs empreintes.

```sh
bash scripts/reproduce-baseline.sh
node --test tests/exp-002.test.mjs
node scripts/run-exp.mjs EXP-002 /tmp/rivqo-exp-002-rejeu
```

Pour rejouer dans un navigateur, servir ce dossier avec `python3 -m http.server 3401 --bind 127.0.0.1` et ouvrir `http://127.0.0.1:3401/tests/exp-002.html`. La page affiche le décompte et une ligne par observation. Le contrôle archivé utilise Chromium 156 en mode headless.

Les [commandes du socle](logs/EXP-001/commands.json), le [témoin commercial](results/EXP-001/commercial-witness.json), le [résumé Node](results/EXP-002/run-01/summary.json), les [observations attendues et obtenues](results/EXP-002/run-01/topology-cases.jsonl) et la [comparaison Chromium](evidence/EXP-002/chromium.json) permettent de vérifier chaque résultat. Le [registre](results/experiment-status.csv) conserve l’avancement des 15 expériences.

Pour EXP-003 sous PowerShell, depuis ce dossier :

```powershell
npx.cmd --yes --package=node@24 -- node --test tests/exp-003.test.mjs
npx.cmd --yes --package=node@24 -- node scripts/run-exp.mjs EXP-003 ./rejeu-exp-003
```

Le runner écrit les observations avant de renvoyer le code 1 si le critère synthétique échoue, comme dans le run archivé. Le [résumé](results/EXP-003/run-02/summary.json), la [grille](results/EXP-003/run-02/grid-results.csv) et les fichiers compressés du run conservent les entrées, la comparaison et les distributions par forme, résidu, échelle et profil de bruit. La [preuve Chromium](evidence/EXP-003/chromium.json) se reproduit avec `python3 scripts/check-estimation-browser.py results/EXP-003/run-02` et Playwright pour Python avec Chromium installé.

Les contours physiques de référence et les essais tactiles, hors ligne et Bluetooth restent à réaliser. La décision de passage au produit reste ouverte.
