# Recette iPhone · Visite fictive et devis

## Lancer l’essai sur ordinateur

Depuis la racine du dépôt sous PowerShell, après récupération de la branche.

```powershell
npx.cmd --yes --package=node@24 -- node docs/features/plans-metres/proof-of-concept/scripts/serve-poc.mjs --port 3401 --vertical
```

Ouvrir [Visite et devis d’essai](http://127.0.0.1:3401/essai/). L’option `--vertical` crée deux bases temporaires fictives pour cette session de test. Garder le serveur ouvert pendant les parcours.

## Ouvrir depuis Safari iPhone

Utiliser une adresse HTTPS de test que l’iPhone peut joindre, avec un certificat reconnu par Safari. Si le PC et l’iPhone sont sur le même réseau et que le certificat couvre l’adresse privée du PC, le serveur accepte les options `--host ADRESSE_PRIVEE_DU_PC --cert chemin-vers-certificat.pem --key chemin-vers-cle.pem` à la fin de la commande précédente. Ouvrir ensuite `https://ADRESSE_PRIVEE_DU_PC:3401/essai/` dans Safari. La boucle locale `127.0.0.1` désigne le téléphone lorsqu’on l’ouvre depuis l’iPhone.

Pour le compte d’essai, utiliser **A** et le code **test-A**.

## Redessiner et coter le L

1. Choisir **Préparer P1 et P2**, puis **P1 · Pièce en L**. Garder l’iPhone en portrait et tracer un L à main levée, sans relever le doigt. Revenir dans le cercle de départ. Le trait doit suivre le doigt et la page doit rester en place, même lors d’un geste vertical.
2. Sur le contour proposé, toucher un sommet. La croix doit apparaître à côté. La toucher pour retirer le sommet, puis choisir **Annuler** pour le retrouver. Choisir **Utiliser ce contour**. Les cotes doivent apparaître sur l’écran suivant. Le bouton **…** en haut à droite du plan, puis **Exemple en L**, permet de repartir du tracé de référence. **Coin par coin** permet de placer les sommets par touches successives.
3. Pour l’exemple en L, inscrire **3000, 3000, 4000, 2000, 1000, 1000 mm** sur les murs 1 à 6 avec **Enregistrer à la main** et **Mur suivant**. Garder le plafond à **2500 mm** et ajouter une porte de **830 × 2040 mm** sur le premier mur. Ouvrir puis fermer la fiche Porte et vérifier que les dimensions s’affichent dans la fiche.
4. Choisir **Voir les métrés**. Vérifier le sol à **11,00 m²**, le périmètre à **14 ml**, les murs nets de la porte à **33,31 m²** et l’achat du sol à **12,10 m²** avec 10 %. La porte se déduit des murs. Le calcul est de 14 × 2,50 − 0,83 × 2,04, arrondi au centième.
5. Avec une file de synchronisation vide au départ, choisir **Enregistrer sur cet appareil**. Vérifier **1 modification à synchroniser**, puis choisir **Synchroniser**. Attendre **0 modification à synchroniser**.

## Vérifier le Bain, la coupure et les devis

1. Ouvrir **P2 · Bain**. Le jeu de référence propose deux murs de **3000 et 2500 mm**, un plafond de **2500 mm** et une pose à **1800 mm**. Ouvrir le détail de la fenêtre. Le calcul affiche **8,94 m²** nets et **9,83 m²** d’achat. Enregistrer et synchroniser. Choisir **Ouvrir les devis** et confirmer le report dans les deux devis.
2. Sur l’iPhone, couper Wi-Fi et données mobiles. Revenir à la visite. Ouvrir **P2 · Bain**, passer la pose à **2100 mm**, puis choisir **Voir les métrés** et **Enregistrer sur cet appareil**. Vérifier **10,35 m²** nets, le plafond à **2500 mm**, le badge local et l’indisponibilité de P3 et de P4. Fermer puis rouvrir Safari hors ligne. Le relevé doit rester inaccessible tant que la session ne peut pas être vérifiée.
3. Pour créer un conflit, ouvrir l’essai sur un autre appareil pendant la coupure. Se connecter avec A, charger la visite et synchroniser une pose à **2000 mm**. Sur l’iPhone, rétablir le réseau. Essayer **B / test-B**, puis **A / test-A**. Sous A, comparer les relevés. Vérifier que la version locale est à **2100 mm**. Télécharger le relevé pour le préserver ou confirmer son envoi.
4. Essayer de valider le devis B, qui affiche encore **8,94 m²**. Rivqo doit refuser tant que le lien est obsolète. Confirmer l’actualisation de A, puis vérifier **10,35 m²** pour A et **8,94 m²** pour B. Confirmer le détachement de B. Ouvrir le témoin signé et vérifier qu’il garde sa quantité initiale.

## Relever les observations

Consigner le modèle, la version d’iOS, Safari, l’orientation et le mode navigateur ou PWA. Sur 20 tracés, compter les contours acceptés, corrigés ou à reprendre et relever les moments où un geste a été difficile. Rejouer aussi les dix gestes d’échauffement et les cent interactions du [protocole tactile](../EXP-004/iphone.md) sur la pièce d’essai. Distinguer les durées mesurées des impressions. Limiter les captures aux données fictives.

Pour transmettre le retour, indiquer **modèle et version iOS**, **L**, **Bain**, **coupure et reconnexion**, **geste le plus difficile**. Pour chaque parcours, préciser terminé, bloqué ou non essayé et relever l’étape exacte en cas de problème.
