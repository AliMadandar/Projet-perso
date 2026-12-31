# EXP-015 · Parcours manuel de la visite au devis

**PARTIAL PASS sur banc Chromium à 390 px CSS.** Une seule visite d’essai relie le croquis manuel, les calculs, le journal IndexedDB, le serveur de synchronisation et la copie du moteur de devis. L’essai réel dans Safari sur iPhone reste à réaliser.

- Le L croqué puis corrigé donne **11,00 m²**, **14 ml** et **33,31 m²** de murs nets avec la porte fictive. Le calcul du sol exige la fermeture orthogonale. L’ajustement approximatif reste suspendu selon EXP-003.
- Le Bain affiche **8,94 m²** nets à **1,80 m** et **10,35 m²** nets à **2,10 m**. La hauteur sous plafond reste à **2,50 m**. L’achat à 10 % du premier relevé donne **9,83 m²**.
- Le badge d’enregistrement suit le commit local. Après une coupure et un rechargement, le compte B reste hors de la visite. La reconnexion avec A retrouve le relevé. Le conflit déclenché par un deuxième client garde les valeurs distinctes et permet de télécharger le relevé avant confirmation.
- Les devis A et B démarrent à **8,94 m²**. Le serveur refuse la validation de B après changement de la source. Seul A passe à **10,35 m²** après confirmation. Le détachement de B conserve sa quantité. Le témoin signé conserve sa preuve et ne révèle aucun identifiant de provenance. Le cache ne contient que les ressources de la page.
- SQLite contient exactement **quatre** révisions de relevé, quatre événements et quatre reçus de synchronisation pour le scénario. La copie commerciale contient trois devis, huit révisions et une preuve signée. Les vérifications SQLite et de clés étrangères passent.

[Checklist](../../results/EXP-015/run-01/e2e-checklist.csv) · [Compteurs SQLite](../../results/EXP-015/run-01/DB-counts.json) · [Capture des devis](../../results/EXP-015/run-01/03-devis.png)

Le test tactile Chromium du croquis a rejoué 20 tracés. Les 100 interactions mesurées après dix gestes d’échauffement sur la pièce à 30 murs donnent un p95 de **29,6 ms**. La mesure utilise deux animations pour approcher le rendu. Le contrôle HTTPS local a chargé la page et vérifié le cookie sécurisé avec un certificat fictif explicitement approuvé par le client de test. [Temps bruts](../../results/EXP-015/run-01/timings.csv) · [Contrôle HTTPS](../../results/EXP-015/run-01/https.json)

Le passage du pilote manuel demande une démonstration physique sur iPhone, le contrôle du stockage dans Safari et l’avis de l’utilisateur sur l’ergonomie. Les profils Bluetooth réels restent au périmètre des essais EXP-011 et EXP-012. [Recette iPhone](iphone.md)

## Conditions du pilote

| Étape du plan | État observé |
| --- | --- |
| Socle et calcul | Socle testé sur clone. Géométrie stricte retenue à ce stade. Ajustement approximatif suspendu après EXP-003 |
| Terrain | Parcours Chromium démontré. Essai Safari iPhone et retour utilisateur attendus |
| Intégrité | Rejeu, provenance et confidentialité vérifiés sur les scénarios synthétiques EXP-007 à EXP-009 |
| Exploitation | Seuil de charge et restauration vérifiés sur les copies EXP-013 et EXP-014 |
| Matériel | Simulation EXP-010 validée. Qualification physique EXP-011 et EXP-012 en attente |

## Refonte mobile

Playwright a exécuté un tracé à main levée avec événements tactiles Chromium à 390 × 844. La page est restée en place. Le scénario vérifie la suppression d’un sommet, son annulation, le passage aux cotes après validation et l’isolation des écrans de métrés et de devis. Le parcours s’achève avec les mêmes quantités, conflits et compteurs SQLite que le scénario initial.

Sous Chromium et WebKit, le tracé coin par coin, la validation et la modification ont été vérifiés à 320 × 568 puis en paysage à 667 × 375 et 932 × 430. À 390 × 844, le banc WebKit Linux a utilisé la souris pour le trait à main levée, puis des touches pour sélectionner et retirer un sommet. La recette tactile sur un iPhone physique reste à faire.

[Tracé](../../results/EXP-015/mobile-v2/01-trace.png) · [Cotes](../../results/EXP-015/mobile-v2/02-cotes.png) · [Métrés](../../results/EXP-015/mobile-v2/03-metres.png) · [Bilan Chromium](../../results/EXP-015/mobile-v2/chromium.json) · [Bilan WebKit](../../results/EXP-015/mobile-v2/webkit.json) · [Compteurs SQLite](../../results/EXP-015/mobile-v2/DB-counts.json) · [Choix ergonomiques](refonte-mobile.md)

## Première observation sur iPhone

Dans la vidéo de recette, le tracé en L atteint l’écran de mesure. Sept murs sont cotés et le contrôle signale un écart de fermeture de 200 mm. La saisie manuelle redemande une confirmation pour une valeur identique. Le commit `40a065b` traite la ressaisie identique et le cas reproductible d’un geste commencé au milieu d’un mur. Le modèle d’iPhone et la version d’iOS restent à renseigner.

Le prochain contrôle sur l’appareil couvre le passage du contour de référence aux métrés, puis l’enregistrement local et la synchronisation de P1. Les valeurs et les gestes figurent dans la [recette iPhone](iphone.md#redessiner-et-coter-le-l).

## Rejouer

Depuis le dossier du PoC, avec Node 24, Git et tar. Les tests navigateur utilisent Playwright Python. Le contrôle WebKit demande son installation via `python3 -m playwright install webkit`.

```sh
node --test tests/exp-015.test.mjs
python3 scripts/check-vertical-browser.py ./rejeu-exp-015 /usr/bin/chromium
python3 scripts/check-sketch-browser.py ./rejeu-exp-015-croquis /usr/bin/chromium
python3 scripts/check-vertical-browser.py ./rejeu-exp-015-webkit --webkit
```

[Fiche EXP-015](../../experiments/EXP-015.md)
