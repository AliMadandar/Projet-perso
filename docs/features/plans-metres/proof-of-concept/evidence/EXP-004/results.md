# EXP-004 · Résultats

**PARTIAL PASS.** La géométrie de référence, la correction et les contrôles d’interaction ont été vérifiés sous Node 24.22.3 et Chromium 156 headless sous Linux. Les tests de la branche passent (187/187). L’essai ergonomique iPhone et la qualification Safari restent ouverts.

Le réglage expérimental du TDD reconnaît les 32 traces L à 0 ou 1 px de bruit. Les 48 traces à 3, 6 ou 12 px demandent une correction. Aucune proposition ne retire silencieusement le décroché dans le corpus testé. Le test unitaire de la petite encoche vérifie qu’un décroché perdu dans la simplification reste signalé et récupérable à partir du trait détaillé. Les variantes sont descriptives. Le bruit ajouté point par point peut créer des boucles qui n’apparaîtraient pas avec un geste humain.

Sous Chromium, 20 tracés nominaux sur 20 soumis avec des événements tactiles émulés donnent six murs. Annulation, second doigt et rotation conservent le contour antérieur. Le pincement fonctionne en mode Déplacer. Les gestes commencés dans le plan ne remontent pas au gestionnaire tactile parent. L’intégration du balayage dans l’atelier complet reste à vérifier. Au clavier, la liste permet la sélection et la correction, et Échap ferme la fiche d’ouverture puis restitue le focus. À 320 px avec texte à 200 % et direction RTL, les cibles de la liste contrôlées dépassent 44 px. Les contrastes mesurés pour le bouton sélectionné dépassent 4,5:1 en clair et sombre.

Sur la pièce fictive 30/20/20, le délai clic → double requestAnimationFrame de sélection d’un mur atteint un p95 de 48,4 ms sur 100 gestes après 10 gestes d’échauffement. Ce proxy Chromium ne donne ni la latence du doigt à l’écran sur iPhone ni le temps de correction d’un tracé réel.

Le prototype ne stocke que l’état de la page. Les références de calcul de la pièce d’essai servent à mesurer le rendu et à tester la confirmation des modifications. EXP-004 ne calcule pas de métré à partir des distances dessinées.

[Pistes, cas et variantes](../../results/EXP-004/run-01/summary.json) · [Contrôles Chromium et latences](../../results/EXP-004/browser/browser-summary.json) · [Capture du croquis](../../results/EXP-004/browser/sketch-mobile.png) · [Parcours iPhone](iphone.md)

## Rejeu de la fermeture près du départ

Un tracé en L terminé à environ 7 à 11 pixels du départ créait parfois un septième mur oblique, malgré une distance de fermeture admissible. Quand le contour complet est ambigu, le prototype peut maintenant proposer un raccord direct au départ. Le tracé d’origine reste affiché et la confirmation de cette proposition exige une vérification explicite. Une extrémité hors du seuil reste ouverte. Le rejeu Chromium couvre cette vérification et les 80 traces du corpus donnent les mêmes résultats sur les 21 réglages.

## Rejeu visuel du dessin et des croisements

Sur un écran de 390 × 844 CSS px, Playwright a reproduit trois difficultés avant correction. Un léger dépassement du point de départ bloquait le L entier, un vrai croisement n’était pas repéré sur le plan, et les ondulations d’un tracé manuel donnaient 10 murs pour un L de 6 murs. Après correction, le cercle indique quand relâcher, les extrémités éloignées affichent le raccord proposé et un vrai croisement est marqué en rouge. Un dépassement de fermeture réparé exige une vérification du tracé brut. La fusion des portions alignées est limitée au tracé à main levée, ce qui conserve une scission manuelle.

Le scénario Chromium rejoue le mode coin par coin, vérifie le refus d’un segment croisé et ferme un L de 6 murs avec le bouton. Le réglage du TDD conserve 32 L reconnus, 48 cas à corriger et zéro modification silencieuse sur les 80 traces de DS-04. Les entrées tactiles restent émulées.

[Repère de fermeture en cours de geste](../../results/EXP-004/browser/fermeture-pendant-geste.png) · [Croisement marqué sur le plan](../../results/EXP-004/browser/croisement-localise.png)
