# EXP-003 · Décision sur le corpus synthétique

**Critère surfacique non atteint.** Aucune des 32 combinaisons (deux méthodes, quatre seuils absolus et quatre relatifs) ne passe la calibration. Les 32 combinaisons ont également au moins un dépassement sur le jeu test. Le test sert ici de comparaison descriptive, puisque la règle de sélection n’a gelé aucune politique.

Sur les 2 400 contours non fermés de chaque jeu, la combinaison relative la plus stricte (2 mm et 0,10 %) admet 622 estimations en calibration et 631 en test. Respectivement 170 et 162 de ces estimations dépassent l’une des limites d’aire de 0,05 m² et 1 %. Dans le jeu test, l’erreur absolue maximale atteint 1,576127 m² pour cette combinaison. Les 400 contours sans résidu de chaque jeu ont satisfait l’oracle analytique et relèvent du solveur strict.

Un biais commun sur deux côtés opposés peut passer inaperçu dans leur différence. Sur un rectangle de référence de 100 × 100 m, deux côtés saisis à 100 001 et 100 002 mm se ramènent à 100 001 ou 100 002 mm selon la quantification. Une correction maximale de 1 mm suffit à fermer le contour. L’erreur d’aire reste au moins de 0,1 m². Le risque constaté concerne donc aussi les petits résidus sur les grands contours.

La confirmation expérimentale et le report simulé utilisent une empreinte liée à la révision, aux mesures, aux paramètres et au résultat. Une autre révision ou une mesure modifiée demande un nouvel accord. Ces contrôles suivent un prototype local. En l’état, conserver le calcul de sol strict pour les contours qui ferment et demander une nouvelle mesure si les cotes ne ferment pas. Une future règle d’estimation nécessitera un protocole révisé et un jeu test neuf.

Les deux jeux sont synthétiques. La cible de 20 contours physiques, les mesures indépendantes de référence et la qualification des seuils de production restent ouverts. Le seuil de 1 mm pour la diagonale est une hypothèse expérimentale décrite dans le protocole.
