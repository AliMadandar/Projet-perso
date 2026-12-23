# EXP-013 · Charge SQLite et révisions de pièces

**PASS sur le corpus synthétique.** Les trois répétitions, avec et sans l’index de pagination, sont sous le seuil de 500 ms en lecture et en écriture. Les 1 200 requêtes standard mesurées ont abouti. Aucun acquittement perdu, aucune révision dupliquée et aucune erreur d’intégrité n’ont été détectés. [Mesures brutes](../../results/EXP-013/run-01/raw-latency.csv) · [Statistiques](../../results/EXP-013/run-01/stats.json)

| Série | Sans index de pagination, lecture / écriture p95 | Avec index de pagination, lecture / écriture p95 |
| --- | ---: | ---: |
| 1 | 29,21 / 42,02 ms | 19,61 / 38,84 ms |
| 2 | 9,10 / 15,65 ms | 18,31 / 21,04 ms |
| 3 | 17,14 / 39,99 ms | 13,91 / 19,43 ms |

SQLite utilise l’index ajouté pour chercher par visite, état d’archive et curseur. L’index ajoute 84 Kio à la base initiale de 71,39 Mio. Les temps HTTP varient d’une série à l’autre. Ce rejeu établit la tenue du seuil dans les deux configurations. [Plans de requête](../../results/EXP-013/run-01/query-plans.txt) · [Tailles SQLite et WAL](../../results/EXP-013/run-01/sizes.csv)

## Corpus et méthode

[DS-12](../../datasets/DS-12.json) fixe la graine 20261221. Le corpus comprend 100 visites et 1 000 pièces, avec 30 murs, 20 ouvertures et 20 calculs par pièce. Chaque visite contient huit pièces à une révision, une à dix et une à cent, soit 11 800 révisions initiales. Les formules sont transportées dans les snapshots. La mesure porte sur le stockage et le transport HTTP.

Le banc reprend l’authentification et les transactions SQLite du socle commercial ainsi que le schéma privé d’EXP-008. Ses routes expérimentales paginent les pièces par cinq et enregistrent la révision, le reçu et l’événement dans la même transaction, selon les invariants d’EXP-007. Les sessions d’essai, les routes et les bases sont isolées du serveur utilisé pour le croquis.

Chaque série démarre d’une copie du même corpus et utilise cinq sessions distinctes. Les 100 lectures et les 100 écritures se déroulent en deux séquences, chacune précédée de dix requêtes d’échauffement. Les deux variantes utilisent la même permutation par répétition. La variante sans index de pagination conserve les index de clés et de contraintes existants. Le client et le serveur Node tournent dans deux processus sur la même machine. Le temps HTTP va de la requête à la lecture complète de la réponse. Le temps interne, la taille des corps et les métriques CPU, mémoire et boucle d’événements sont conservés séparément. [Environnement du test](../../results/EXP-013/run-01/system-env.json)

Les contrôles HTTP distincts vérifient les droits de lecture et d’écriture, la visite de la pièce, le plafond de 512 Kio et le rejeu de commande. Pour deux écritures concurrentes sur la même version, une seule aboutit. Le concurrent reçoit HTTP 409. Après chaque série, les révisions acquittées et leurs versions précédentes sont comparées aux snapshots attendus. `integrity_check` renvoie `ok` et `foreign_key_check` ne signale aucune ligne. Les journaux de mesures ne contiennent ni valeurs de cotes ni identifiants de session.

## Charge exploratoire

Sur 200 visites, 2 000 pièces et dix sessions, les p95 HTTP sont de 45,90 ms en lecture et 92,90 ms en écriture. Parmi les requêtes mesurées figure une écriture de 415 248 octets. La base indexée occupe 143,13 Mio au départ. Le WAL atteint 5,65 Mio à la dernière observation avant fermeture. La configuration suspend les checkpoints automatiques pendant le relevé pour observer l’accumulation du WAL sur une série.

Une deuxième connexion tient un verrou d’écriture SQLite réel. La commande bloquée reçoit HTTP 503 `STORE_BUSY` avec sa version et ses reçus intacts. Après libération du verrou et pause, le même identifiant de commande crée une seule révision. Un rejeu renvoie le reçu d’origine. Ce 503 attendu figure dans les contrôles, hors séries mesurées.

## Rejouer

Depuis le dossier du PoC avec Node 24, Git et tar. Le dossier de sortie doit être nouveau.

```sh
node --test tests/exp-013.test.mjs
node scripts/run-exp.mjs EXP-013 ./rejeu-exp-013 --seed 20261221
```

Le test a été exécuté sous Linux sur le Cloud, avec deux CPU disponibles et une limite mémoire de 8 Gio. Les chiffres caractérisent ce banc local et ce corpus. La tenue en production, le réseau terrain et la rétention restent à mesurer. La qualification physique du télémètre, EXP-011 et EXP-012, reste bloquée dans le plan en attendant un modèle, son micrologiciel et un mode de transfert autorisé. [Fiche EXP-013](../../experiments/EXP-013.md)
