# EXP-009 · Protocole exécuté

Le [protocole de départ](../../experiments/EXP-009.md) et les jeux [DS-08](../../datasets/DS-08.json) et [DS-09](../../datasets/DS-09.json) définissent les critères. Le rejeu part du commit commercial `890156e264a21f5fb2480cc4578f6efa0ac4a0b2` et crée deux bases SQLite temporaires. La première conserve le contrat commercial du socle EXP-008. L'autre reçoit le schéma privé et les raccordements EXP-009. Les deux utilisent les mêmes données commerciales fictives, identifiants de devis et dates. Le devis importé en version 1 conserve sa date historique.

Le déclencheur s'exécute dans la transaction qui crée une révision commerciale. Il recopie la provenance de la version précédente pour chaque transition de statut. L'enregistrement d'un brouillon continue de vérifier et d'écrire ses liens dans la transaction EXP-008. La validation appelle ce contrôle avant le changement de statut. Une source obsolète exige une actualisation explicite ou un détachement confirmé.

Les appels HTTP utilisent les routes et les sessions du serveur extrait. Le portail répond avec un jeton fictif, puis les tests vérifient les réponses d'acceptation et de refus ainsi que la preuve. L'échec d'envoi est injecté après l'écriture du statut et de sa révision, lors de l'enregistrement de l'événement. Les simulacres OAuth, Gmail et Gemini refusent les autres destinations.

Playwright ouvre le portail et l'atelier dans Chromium. Le rejeu contrôle le bouton d'impression, le texte du PDF, les pages rasterisées, le téléchargement CSV et la réponse du service worker hors connexion. Pour les pièces jointes Gmail, le moteur d'export commercial produit son HTML habituel. Un adaptateur de test le transmet à Chromium avec Playwright, car le lancement direct prévu par le socle est incompatible avec la configuration du navigateur de cet environnement. Les PDF produits par ces deux parcours sont de vrais PDF Chromium. Les fichiers bruts temporaires restent dans les copies de test et sont supprimés à la fin du rejeu.

## Commandes

Depuis ce dossier, avec Node 24, Git et tar.

```sh
node --test tests/exp-009.test.mjs
node scripts/run-exp.mjs EXP-009 /tmp/rivqo-exp009-no-browser
```

Sous Linux, ajouter Playwright pour Python, Chromium et les outils Poppler `pdftotext` et `pdftoppm` pour rejouer toutes les mesures. Le chemin de sortie désigne un dossier à créer.

```sh
RIVQO_CHROMIUM=/usr/bin/chromium node scripts/run-exp.mjs EXP-009 /tmp/rivqo-exp009-full --browser
```

Le rejeu Node seul utilise une pièce jointe fictive pour tester la transaction. L'option `--browser` inclut les contrôles d'export. Le rapport CSV et les empreintes n'enregistrent aucun jeton de session ou de lien.
