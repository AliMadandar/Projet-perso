# EXP-007 · Résultats

**PARTIAL PASS.** Les essais Node 24, SQLite 3.54 et Chromium 156 passent sur le PoC sous Linux. Les essais Safari sur iPhone physique restent à réaliser.

- La perte de la réponse après le premier commit produit un seul changement, une seule version v4, un reçu et un événement. Les 100 rejeux et la reprise après redémarrage renvoient le même reçu. Réutiliser cet identifiant avec un contenu modifié donne 409 et conserve v4.
- Les 100 commandes distinctes du second essai ont chacune une version, un reçu et un événement uniques. Les réponses sont perdues après commit pour 50 commandes. Pour les 50 autres, le 503 est injecté avant commit. Le rejeu récupère toutes les commandes. Le contrôle d’intégrité SQLite passe.
- La course sur v3 entre deux acteurs habilités dans le scénario isolé donne une v4 et un conflit. Dans le parcours Chromium, la saisie conflictuelle reste sur l’appareil, la comparaison affiche les deux versions, et l’export permet de conserver une copie du brouillon. Une réapplication explicite repart de la version affichée côté serveur.
- Dans Chromium, un ancien accusé laisse intacte la nouvelle cote saisie entre-temps. Le bail bloque un second videur de file et son expiration autorise la reprise de la commande identique. Un ancien détenteur du bail ne peut plus appliquer d’accusé. La mise à niveau IndexedDB a préservé une intention créée sous EXP-006.
- Le retour après un 503 est observé après environ 2,09 s, et après la perte de réponse suivante après 5,07 s, avec un corps identique. Une horloge d’essai vérifie la série complète 2/5/15/30/60 s et la relance manuelle avec la même commande. Les 401 et 403 verrouillent la reprise. Un 422 attend une nouvelle saisie, puis utilise une nouvelle commande. Le compte B de la démonstration n’émet aucune modification de A.

Le serveur conserve la base d’essai à part dans `.poc-data/sync.sqlite`. Les preuves versionnées contiennent identifiants fictifs de scénario, versions, délais et codes de réponse. Les formulaires d’EXP-006 restent le support fictif de l’expérience. Le test de transport injecte des pertes de réponse et des erreurs sur une instance locale.

[Résumé SQLite](../../results/EXP-007/run-01/server-summary.json) · [Résumé Chromium](../../results/EXP-007/run-01/browser-summary.json) · [Capture de comparaison](../../results/EXP-007/run-01/comparaison-conflit.png)
