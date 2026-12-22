# EXP-005 · Résultats

**PARTIAL PASS.** Sous Linux, Node 24.22.3 et Chromium 156 donnent le même résultat canonique sur les 1 055 cas, dont 1 000 générés avec l’oracle Python 3.12.14 Fraction (graine 20261221). Les 348 entrées invalides sont refusées comme prévu. Les 518 empreintes de résultats calculés sont identiques. Safari sur iPhone physique reste à qualifier.

| Cas | Observation |
| --- | --- |
| Bain, pose à 1,80 m | 9,90 m² bruts, 0,96 m² déduits, 8,94 m² nets. À 10 % de marge, 9,834 m² exacts et 9,83 m² affichés. |
| Bain, pose à 2,10 m | 10,35 m² nets. La cote physique du plafond reste à 2,50 m. |
| Pièce en L | 11 m² de sol sous hypothèse orthogonale. Après déduction de la porte, 33,3068 m² de murs et 33,31 m² pour le devis. |
| Plinthes | 5,50 ml bruts et 4,67 ml après déduction de la porte. La fenêtre sélectionnée ne réduit pas la longueur. |
| Arrondi des devis | 0,004 refusé, 0,005 devient 0,01, 1,005 devient 1,01, 10 000 accepté et 10 000,005 refusé. |
| Report simulé | Quantité recalculée et prix unitaire inchangé. Le renommage conserve l’empreinte. Une cote ou une position modifiée demande un nouvel accord, même si le résultat affiché reste identique. Un plafond inconnu demande une confirmation avant report. |

La comparaison avec `Math.round(Number(q) * 100)` diffère sur 7 des 105 entrées d’arrondi. Par exemple, Number retourne 1,00 pour 1,005 et accepte à tort 10 000,005. L’exemple 1,005 m multiplié par 100 illustre aussi l’erreur d’un arrondi intermédiaire, qui donne 100,00 m au lieu de 100,50 m dans ce comparatif.

Sur 100 recalculs locaux du cas Bain après 10 échauffements, le p95 observé est de 0,13 ms sous Node et de 0,20 ms sous Chromium. CPU et mémoire du processus Node sont dans le résumé. La série mesure le calcul et son empreinte sur les moteurs testés, sans rendu d’interface.

Le moteur et la simulation de report restent dans le PoC. Le rattachement privé des calculs et l’écriture réelle sur un devis relèvent des expériences suivantes. Les portions de largeur de mur restent hors périmètre.

[Résumé Node](../../results/EXP-005/run-01/summary.json) · [Parité Chromium](../../results/EXP-005/run-01/parity-chromium.json) · [Comparatif Number](../../results/EXP-005/run-01/number-comparison.json)
