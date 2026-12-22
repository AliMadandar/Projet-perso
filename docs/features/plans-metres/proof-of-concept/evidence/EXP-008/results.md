# EXP-008 · Résultats

**PASS pour le report strict sur la copie commerciale.** Les cinq scénarios passent sous Node 24.22.3 et SQLite 3.54, ainsi que les 47 tests historiques exécutés sur le socle patché.

| Scénario | Observation |
| --- | --- |
| Deux devis et une seule visite | A et B démarrent à 9,90 m² et 490,05 €. La correction du métré laisse les deux devis tels quels. Après confirmation sur A, A passe à 11,00 m² et 544,50 €. B reste à 9,90 m² et 490,05 € et sa validation demande une révision de la source. Le tarif reste à 45,00 €/m². |
| Lignes identiques | Les deux clés privées suivent la permutation. Une ligne dupliquée ou un devis copié démarre sans lien. Le refus 409 protège le lien quand le mapping manque. Le détachement confirmé garde la quantité et le tarif. |
| Rupture du rattachement | Administrateur, Bureau et Terrain peuvent confirmer le retrait. Le rôle Lecture peut consulter et reçoit un refus s’il tente de délier. Les lignes et les révisions passées restent identiques. |
| Version et autorisation | La quantité est recalculée par le moteur d’EXP-005. La source archivée, le mélange de visites, le changement de tarif lors du report et l’unité incompatible sont refusés. Deux confirmations concurrentes sur la même version produisent une écriture et un conflit. |
| Pannes | Quatre injections annulent le document, la révision, le lien et le reçu. Les empreintes avant et après concordent et le rejeu suivant aboutit. Aucun écart lors du contrôle des clés étrangères. |

Le contrôle de séparation recherche les identifiants de visite, pièce, calcul et ligne, l’empreinte de source et un marqueur fictif dans le devis retourné, son JSON enregistré et sa révision. Aucun marqueur n’apparaît dans ces trois représentations. Le reçu rejoué renvoie exactement le devis confirmé. Un identifiant réutilisé avec un autre corps est refusé.

Les cinq chemins d’écriture audités dans le socle sont l’import historique, l’enregistrement du brouillon, le changement de statut, l’envoi par correspondance et la décision sur le portail. Le PoC de cette étape enveloppe l’enregistrement du brouillon et le contrôle de validation. Le cycle complet, le rendu et les canaux client restent à vérifier en EXP-009. Le report de surfaces estimées reste bloqué par le résultat EXP-003. Le patch et le schéma 009 sont appliqués exclusivement à une copie de test.

[Résumé](../../results/EXP-008/run-01/summary.json) · [Empreintes des quatre retours arrière](../../results/EXP-008/run-01/transaction-results.csv) · [Suite commerciale sur la copie](../../logs/EXP-008/patched-commercial.tap)
