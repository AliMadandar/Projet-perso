# Ergonomie mobile du croquis Rivqo

La référence principale est **« Staged Disclosure: One Step at a Time »** de Jakob Nielsen. Pour un parcours dont les décisions dépendent de la précédente, Nielsen recommande de les présenter dans l’ordre et de garder une navigation explicite pour revenir en arrière. Rivqo peut ainsi présenter les cotes dès que le contour est validé, puis les métrés quand l’utilisateur les demande. [Nielsen Norman Group · Progressive Disclosure](https://www.nngroup.com/articles/progressive-disclosure/)

Les recommandations Apple complètent ce principe sur trois aspects. Les gestes doivent rester prévisibles, les actions secondaires doivent rester accessibles et une tâche qui demande de se concentrer peut occuper son propre écran. Le tracé se fait donc dans un écran dédié, avec un retour visible et deux modes de dessin. Les boutons principaux et le bouton de suppression ont une cible de 44 × 44 pixels CSS au minimum. [Apple · Gestures](https://developer.apple.com/design/human-interface-guidelines/gestures) · [Apple · Layout](https://developer.apple.com/design/human-interface-guidelines/layout) · [Apple · Modality](https://developer.apple.com/design/human-interface-guidelines/modality) · [W3C · Target Size (Enhanced)](https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced.html)

Dans un navigateur, `touch-action` doit être en place avant le premier contact. Le navigateur peut déclencher `pointercancel` quand il prend la main pour défiler. La propriété ne traverse pas un iframe. Rivqo intègre désormais le plan à la page de visite et réserve les gestes commencés sur le plan au dessin pendant l’étape Tracé. Les cotes et les champs conservent le défilement vertical. [W3C · Pointer Events 3](https://www.w3.org/TR/pointerevents3/#the-touch-action-css-property) · [MDN · touch-action](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/touch-action)

## Parcours retenu

| Écran | Travail à faire |
| --- | --- |
| Visite | Choisir une pièce préparée, synchroniser ou ouvrir un devis. |
| Tracé | Dessiner à main levée ou coin par coin. Une fois le contour proposé, toucher un sommet pour faire apparaître sa croix. **Annuler** restaure le sommet. L’exemple, le recentrage et la liste des sommets sont sous **Options du tracé**. |
| Cotes | Sélectionner un mur sur le plan, utiliser **Mur suivant** ou ouvrir la liste. Saisir les mesures, le plafond et les ouvertures. |
| Métrés | Vérifier les résultats, enregistrer sur l’appareil, puis synchroniser quand le réseau est disponible. |
| Devis | Vérifier les quantités reportées et confirmer l’action voulue. |

Cette évolution cible la visite mobile de l’EXP-015. Le [protocole iPhone](iphone.md) sert à vérifier la prise du trait dans Safari, l’accès aux actions d’une seule main et les changements de taille avec la barre d’adresse. Les tests de navigateur du dépôt couvrent le parcours automatisé.

## Style de la visite et du croquis

Sur téléphone, le tracé occupe un écran bleu nuit. Les modes de dessin, l’annulation et la validation se trouvent sous le plan. Le menu **…** regroupe les réglages et l’exemple en L. Sur l’écran des cotes, toucher un segment affiche son numéro, puis sa longueur dès qu’elle est enregistrée. Les flèches à côté de la saisie permettent de changer de mur. Le cartouche ambre laisse passer les touches vers le plan.

Après préparation, la visite affiche les pièces disponibles. La préparation reste accessible dans **Autres actions** et la synchronisation apparaît quand une modification est en attente. L’apparence claire ou sombre du système s’applique aux écrans de visite, de saisie et de résultats. [Skill frontend-design](https://github.com/anthropics/skills/tree/main/skills/frontend-design)

[Connexion](../../results/EXP-015/atelier/connexion.png) · [Tracé avec un sommet sélectionné](../../results/EXP-015/atelier/trace-clair.png) · [Tracé de référence](../../results/EXP-015/atelier/trace-sombre.png) · [Cote du mur sélectionné](../../results/EXP-015/atelier/cotes.png)
