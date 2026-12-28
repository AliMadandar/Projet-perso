# Rivqo · Arbitrages pour le passage à l’implémentation

Les propositions suivantes découlent du [bilan du PoC](../../15-GO-NO-GO-REPORT.md). Les décisions utilisateur de la préparation restent la référence jusqu’à approbation des amendements.

## Changements proposés

| Proposition | Règle proposée et impact |
| --- | --- |
| CR-001 · Sol strict et remesure, Q07 | Le cahier des charges prévoit une surface estimée sous seuil approuvé, avec conservation des cotes et confirmation. EXP-003 laisse ce seuil ouvert. Pour le périmètre manuel initial, calculer et reporter le sol seulement quand le contour ferme sous hypothèse orthogonale. Afficher les écarts et conserver les cotes indépendantes pour la remesure. Garder l’estimation et son report en attente d’un protocole neuf sur des références indépendantes. Revoir FR-011/012/014/020, ADR-05/07 et TC-A01–03 avant les cartes B04 et C03. [Calibration](../EXP-003/decision.md) |
| CR-002 · Stockage local et reçus, Q09/Q15 | Garder la préparation des pièces en ligne, la saisie locale pendant la visite ouverte et la reconnexion sous le même compte après fermeture. Afficher le commit local et l’accusé serveur comme deux états. Exiger une résolution explicite du conflit avant réémission. Préciser la rétention et le traitement de l’appareil partagé avant persistance de données réelles. Revoir FR-026/027/030, ADR-09 et TC-A06/07 avant D01–D03. [Stockage](../EXP-006/results.md) · [Rejeu](../EXP-007/results.md) |
| CR-003 · Rattachement et preuve, Q08/Q16 | Conserver le lien par ligne et par version hors du document commercial. Une source obsolète bloque la validation du brouillon jusqu’à actualisation ou détachement confirmé. Le rapport d’essai prouve qu’une visite peut servir plusieurs devis et laisse la relation inverse ouverte. Fixer la règle inverse dans le modèle et les validations de C03. Garder les oracles d’atomicité et de preuve des FR-020/021/029, ADR-07 et TC-A04/05. [Rattachement](../EXP-008/results.md) · [Cycle commercial](../EXP-009/results.md) |
| CR-004 · Acquisition manuelle, Q10 | Cadrer la première cible sur la prise manuelle. Réserver les modes connectés aux profils testés sur le matériel et le système exacts. Le simulateur sert aux tests du contrat interne. Garder EXP-011/012 et TC-022 à TC-025 dans le lot matériel distinct. [Simulation](../EXP-010/qualification-sim-only.md) |

## Conditions encore ouvertes

| Condition | À recueillir | Dépendance |
| --- | --- | --- |
| Recette iPhone | Modèle, version d’iOS et Safari, résultat du L et du Bain, reprise après coupure et appréciation des gestes | B2 et décision C1. [Fiche de recette](../EXP-015/iphone.md) |
| Q07 · Périmètre du sol | Accord explicite sur le calcul strict et la remesure pour le premier périmètre. Si l’estimation reste exigée dès le départ, refaire la qualification avant le report estimé | G0, B04 et C03 |
| Q08 inverse | Décider si un devis peut être alimenté par plusieurs visites dès le premier périmètre | Modèle et recette C03 |
| Q09 et Q13 · Données | Délais de rétention du plan, des reçus et des sauvegardes. Règles de retrait, appareil partagé, compte désactivé et procédure d’effacement ou de reprise | G0, A04 et D01–D05 |
| Q11 · Usage terrain | Confirmer les langues et le niveau de prise en charge persan et RTL, puis vérifier les gestes et l’accessibilité sur appareil | A05 et D03 |
| Q12 · Critères du pilote | Ratifier les cibles de réponse, de charge, de rétention et de reprise. Reproduire sauvegarde et restauration sur l’environnement de préproduction avant activation | G0, G-D et exploitation |
| Q14 · Achat | Trancher le mémo quantité et marge et le périmètre des conditionnements | C02 |

Les règles déjà données sur les rôles Q05, les murs entiers Q06, les pièces préparées Q15 et le détachement Q16 restent le point de départ. Le développement des cartes A01 ou A02 suit une décision C1 explicite avec le périmètre retenu, puis la réconciliation des oracles dans la spécification.
