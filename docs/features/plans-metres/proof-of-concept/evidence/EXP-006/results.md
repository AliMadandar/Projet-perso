# EXP-006 · Résultats

**PARTIAL PASS.** Les contrôles ont été exécutés sous Chromium 156 headless sur Linux, en coupure réseau émulée, avec des comptes et une visite fictifs. L’essai réel sur Safari iPhone reste à réaliser.

- Les deux pièces préparées et le calcul fictif ont produit trois couples instantané–intention validés dans IndexedDB. P3 et P4 sont restées indisponibles pendant la coupure. La sauvegarde d’une pièce conserve une saisie non validée faite dans l’autre.
- Dix fermetures d’onglet suivies de dix reprises sous A ont retrouvé les trois modifications. Avant reconnexion, l’écran est verrouillé et les champs sont vides. B n’affiche pas la visite et la lecture serveur est refusée. La connexion de B dans un autre onglet verrouille l’écran de A. La révocation de la session côté serveur est contrôlée séparément.
- Trente interruptions ont été injectées, dix exceptions de quota, dix annulations avant l’écriture du journal et dix après sa mise en attente. Aucun badge de sauvegarde n’a été affiché pour ces échecs et les instantanés déjà confirmés sont restés intacts. Le refus de persistance est simulé. La purge IndexedDB dans un contexte Chromium jetable a confirmé la perte attendue des brouillons locaux.
- CacheStorage contient uniquement les cinq ressources de la coque après l’activation du worker v2. Les données privées restent dans IndexedDB sous le compte A et le journal n’a émis aucune écriture réseau. La mise à jour du service worker a conservé les trois intentions.
- Le nombre affiché et le message « Enregistré sur cet appareil » sont issus de la transaction terminée. Les éventuels accusés, rejeux, conflits et permissions du compte au moment de la transmission seront éprouvés dans EXP-007.

La connexion A/B et la preuve de session servent à l’isolement applicatif du PoC. Le test ne garantit ni rétention du stockage, ni protection contre une lecture directe du profil du navigateur. Les interruptions avant commit sont des injections contrôlées dans le navigateur, et les reprises après commit sont des fermetures ordinaires d’onglets. [Fiche iPhone](iphone.md)

[Résumé Chromium](../../results/EXP-006/run-01/browser-summary.json) · [Inventaire du cache](../../results/EXP-006/run-01/cache-inventory.json) · [Visite hors ligne](../../results/EXP-006/run-01/visite-hors-ligne.png) · [Reprise verrouillée](../../results/EXP-006/run-01/reprise-verrouillee.png)
