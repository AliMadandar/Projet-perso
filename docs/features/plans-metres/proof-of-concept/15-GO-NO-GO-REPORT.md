# Rivqo · Bilan du PoC Plans et métrés

**Audit C · Révision testée `2ad048c` · Node 24.22.3 · Chromium 156 sur Linux**

**Passage à l’implémentation et au pilote en attente.** Le parcours manuel L et Bain a été rejoué jusqu’au devis dans Chromium au format mobile. La recette Safari sur iPhone et les arbitrages métier restent à valider. La voie manuelle stricte, avec remesure quand les cotes ne ferment pas, est la proposition issue de l’audit. [Décisions à valider](evidence/audit-c/decisions.md) · [Recette iPhone](evidence/EXP-015/iphone.md)

## Résultats

| Indicateur | Constat |
| --- | --- |
| Expériences | 13 exécutées sur 15. 6 réussites, 6 réussites partielles, 1 échec et 2 essais bloqués |
| Jeux de données et preuves | 13 empreintes identiques au manifeste, 23 hypothèses reliées au registre et 26 fichiers de preuve référencés vérifiés |
| Rejeu sur la branche | 273 tests Node passent. Le parcours de bout en bout rejoué dans Chromium retrouve les mêmes compteurs SQLite |
| Croquis et métrés | 127 cas du solveur strict et 1 055 vérifications de parité Node et Chromium. Le L donne 11 m² et 14 ml. Le Bain donne 8,94 puis 10,35 m² nets |
| Estimation | Aucune des 32 combinaisons n’atteint les critères surfaciques de calibration. Aucun seuil d’ajustement retenu |
| Confidentialité et intégrité | 31 contrôles canaris sans fuite sur les canaux testés, 4 retours arrière complets, preuve signée inchangée et rejet de la validation des brouillons obsolètes |
| Charge et sauvegarde | 1 200 requêtes standard avec un p95 maximal de 42,02 ms. Six restaurations vérifiées sur des copies fictives |
| Matériel | 50 tirs simulés sur 50 affectés à la bonne cible. Qualification physique EXP-011 et EXP-012 en attente |

[Registre des expériences](results/experiment-status.csv) · [Vérification et empreintes](evidence/audit-c/verification.json) · [Suite Node](logs/audit-c/node.tap) · [Rejeu Chromium](evidence/audit-c/browser-replay.json)

## Conditions de passage

| Porte du PoC | État au bilan | Preuve et condition de poursuite |
| --- | --- | --- |
| A0 · Périmètre et accès | Recette terrain à organiser | La branche et les données de test ont été utilisées pour le PoC. Le test iPhone requiert une origine HTTPS autorisée et reconnue par Safari. [Préparer l’essai](evidence/EXP-015/iphone.md) |
| B0 · Socle | Vérifié sur le clone Linux Node 24 | Le socle commercial épinglé a passé ses 47 tests historiques. Le nouvel environnement de livraison devra reproduire les témoins. [Journal historique](logs/EXP-001/baseline.tap) |
| B1 · Géométrie et quantités | Calcul strict vérifié. Ajustement en échec | Le périmètre strict reste candidat. Faire approuver le repli Q07 et différer l’estimation jusqu’à une nouvelle calibration. [Décision EXP-003](evidence/EXP-003/decision.md) · [Parité](evidence/EXP-005/results.md) |
| B2 · Terrain | Partiel | Le p95 de 29,6 ms concerne 100 sélections sous Chromium. Contrôler gestes, reprise hors ligne, réauthentification, latence et avis de l’utilisateur dans Safari sur iPhone réel. [Résultats EXP-015](evidence/EXP-015/results.md) |
| B3 · Intégrité et confidentialité | Vérifié sur les scénarios synthétiques | Rôles, concurrence, reçus et projections testés. Gmail et Gemini simulés. Rétention et usage d’un appareil partagé restent à cadrer avant données réelles. [Synchronisation](evidence/EXP-007/results.md) · [Devis](evidence/EXP-009/results.md) |
| B4 · Exploitation | Vérifié sur copies fictives | Mesures HTTP locales et restauration SQLite contrôlées. Cadence, supervision et procédure à exercer en préproduction. [Charge](evidence/EXP-013/results.md) · [Restauration](evidence/EXP-014/results.md) |
| B5 · Matériel | Simulation vérifiée. Physique bloqué | Pour chaque profil, obtenir modèle, micrologiciel, plateforme et accès autorisé au transfert. La prise de cotes manuelle peut faire l’objet d’une décision distincte. [Qualification simulée](evidence/EXP-010/qualification-sim-only.md) |
| C0 · Audit | Contrôles techniques effectués | Les 12 points ci-dessous distinguent la preuve disponible et les conditions du passage. Les amendements restent proposés. |
| C1 · Décision | En attente | Recueillir l’essai iPhone et les décisions critiques de G0. Le premier lot produit, après accord, couvre la migration additive A01 et les droits et l’activation A02. [Arbitrages](evidence/audit-c/decisions.md) |

## Contrôle des 12 points de l’audit

| Point | Constat et limite |
| --- | --- |
| 1 · Hypothèses | Les 23 identifiants sont reliés au registre. L’erreur de surface, la reprise iPhone et la politique de rétention concentrent les décisions manuelles restantes. |
| 2 · Couverture expérimentale | Les 15 expériences ont un état. Les 13 exécutées ont chacune une preuve. Les 2 profils physiques sont bloqués. |
| 3 · Reproductibilité | Les jeux correspondent au manifeste. Les deux commandes de rejeu sur la branche terminent avec succès. |
| 4 · Représentativité | Les mesures et comptes sont fictifs. L’ergonomie terrain et les contours physiques restent à observer. |
| 5 · Métriques | Les p95 sont recalculés à partir des relevés. Les seuils de test sont distincts des objectifs d’exploitation à décider. |
| 6 · Vérifiabilité | Les empreintes des fichiers référencés sont archivées. Les comparaisons de preuve signée et les mesures brutes restent consultables. |
| 7 · Conclusions | L’échec EXP-003 et les profils matériels bloqués restent visibles dans le registre. Les réussites s’appliquent aux environnements testés. |
| 8 · Limites | Navigateur, mode émulé, TLS de banc et dépendances simulées sont indiqués. L’essai réel iPhone est en attente. |
| 9 · Risques résiduels | Exactitude, perte locale, exposition de données et reprise en préproduction ont des conditions de passage. [Arbitrages](evidence/audit-c/decisions.md) |
| 10 · Cohérence | Les fichiers de preuve du registre existent. Les changements de la révision commerciale à la révision auditée se limitent au dossier PoC. |
| 11 · Impacts | Les propositions indiquent les règles, cartes et oracles à réviser ensemble avant le lot concerné. [Arbitrages](evidence/audit-c/decisions.md) |
| 12 · Décision | Le parcours manuel reste en attente de recette iPhone, de validation des arbitrages et d’accord explicite sur le lot produit. |

## Reproduire le contrôle

Depuis la racine du dépôt, avec Node 24 et Playwright Python avec Chromium. Choisir un nouveau répertoire de sortie navigateur.

```sh
node --test --test-reporter=tap > audit-node.tap
python3 docs/features/plans-metres/proof-of-concept/scripts/check-vertical-browser.py audit-browser /usr/bin/chromium
python3 docs/features/plans-metres/proof-of-concept/scripts/audit-poc.py --tap audit-node.tap --browser-counts audit-browser/DB-counts.json
```
