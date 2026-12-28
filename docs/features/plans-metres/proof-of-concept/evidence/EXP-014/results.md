# EXP-014 · Migration, sauvegarde et restauration

**PASS sur les bases fictives de test.** Trois répétitions vérifient le passage du schéma commercial 008 au schéma privé du PoC. Le démarrage d’une base vierge crée les tables privées vides. Sur une base 008 existante, la migration ne rattache aucun devis automatiquement. Une deuxième ouverture laisse schéma, migrations et données identiques. [Empreintes du schéma](../../results/EXP-014/run-01/schema-hash.txt) · [Comparaisons par table](../../results/EXP-014/run-01/comparisons.json)

Une instruction SQL échoue en fin de migration. La transaction annule aussi les tables, les déclencheurs et les enregistrements de migration déjà exécutés. Le même fichier test s’ouvre ensuite avec la migration correcte. Après création des liens, une deuxième faute provoquée après la création du reçu annule ensemble le devis, sa révision, le lien et l’événement. [Intégrité SQLite](../../results/EXP-014/run-01/integrity.txt)

| Vérification | Résultat observé |
| --- | --- |
| Sauvegarde avant migration et après l’échec d’écriture | Script Rivqo avec lecture SQLite en ligne et destination neuve |
| Sauvegarde pendant une écriture | Trois copies cohérentes. Elles contiennent chacune l’écriture concurrente complète et son reçu |
| Restauration et vérification via le serveur HTTP | Six restaurations dans de nouveaux fichiers. Temps maximal de 426,33 ms |
| Âge de la sauvegarde juste avant restauration hors écriture | Au plus 4 ms dans ce scénario enchaîné |
| Intégrité et clés étrangères | `integrity_check` renvoie `ok` et `foreign_key_check` est vide |

La relecture HTTP vérifie les devis signés d’avant et d’après migration, leurs montants et leurs preuves, les liens privés et les reçus. La commande acquittée peut être rejouée avec le reçu d’origine et sans seconde révision. La sauvegarde en activité est réalisée par étapes avec l’API de sauvegarde SQLite. Le test vérifie les deux états cohérents possibles autour du commit. Il aurait échoué si la copie avait retenu seulement une partie de la transaction. [Temps et tailles](../../results/EXP-014/run-01/restore-times.csv) · [Empreintes des fichiers](../../results/EXP-014/run-01/backup.sha256)

## Retour arrière

L’ancien code commercial peut ouvrir et écrire sur une copie migrée dont les tables privées sont vides. Après rattachement, le déclencheur de la copie de test refuse ses insertions et modifications de devis, ses changements de statut et ses suppressions de devis. Le nouveau serveur exige aussi la carte des liens d’un ancien client lors d’un enregistrement. Le marqueur de connexion du déclencheur protège contre un retour de version accidentel. Pour une exploitation future, couper l’ancien serveur avant d’activer les écritures liées, puis garder un binaire compatible pour le retour en lecture ou la réparation. La sauvegarde et les files locales restent à préserver en cas d’incident.

Une régression séparée sous Playwright et Chromium a contrôlé la file IndexedDB du PoC hors ligne. Elle confirme la conservation d’une saisie récente après un accusé tardif et le rejeu de la même commande après une coupure. Les saisies locales non acquittées restent sur l’appareil. [Contrôles du navigateur](../../results/EXP-014/run-01/browser-replay.json)

Les mesures utilisent Node 24 et SQLite sur ce banc Linux local. Les objectifs de reprise de quatre heures et de perte de données maximale de 24 heures sont évalués pour la série de test. Le délai réel de restauration, la cadence des sauvegardes et la reprise sur iPhone restent à qualifier. Les copies SQLite sont temporaires. Les résultats publiés contiennent des compteurs et des empreintes.

## Rejouer

Depuis le dossier du PoC avec Node 24, Git et tar.

```sh
node --test tests/exp-014.test.mjs
node scripts/run-exp.mjs EXP-014 ./rejeu-exp-014 --test-db
```

[Journal TAP de la migration](../../logs/EXP-014/migration-tests.tap) · [47 tests historiques sur le clone](../../logs/EXP-014/historical-commercial.tap) · [Fiche EXP-014](../../experiments/EXP-014.md)
