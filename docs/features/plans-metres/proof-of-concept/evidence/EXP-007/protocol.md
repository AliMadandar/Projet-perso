# EXP-007 · Protocole de synchronisation

Reprendre DS-06 et DS-07 à l’octet près. Les formulaires expérimentaux conservent une mesure fictive et un calcul par pièce pour isoler le protocole de synchronisation. Les données de l’atelier sont hors périmètre.

Sous Node 24, ouvrir une base SQLite fictive. Écrire la version, l’historique, le reçu lié au compte et l’événement dans la même transaction. Comparer les retournements de réponse perdue après commit et les 503 avant commit. Prouver l’identité du reçu après 100 rejeux et après redémarrage. Exécuter 100 commandes distinctes, puis un second essai concurrent de deux comptes autorisés sur une base v3 neuve. Ce droit partagé est réservé au scénario de test. Dans la démonstration le compte B reste sans accès.

Dans Chromium, vérifier la file IndexedDB, le bail expirant, l’ancien accusé face à une saisie récente, la conservation en cas de conflit, la reprise après réauthentification et les états 401, 403, 409, 422 et 503. Rejouer le corps déjà préparé à l’identique. Grouper les éditions encore non envoyées après l’accusé précédent. Mesurer un premier délai réel de reprise, puis contrôler la série 2, 5, 15, 30 et 60 secondes avec une horloge d’essai. À épuisement, attendre une relance explicite.

Contrôler l’intégrité SQLite, les totaux d’événements et de reçus, et des traces sans cotes ni identifiants de session. Les fautes réseau sont injectées. Les comportements Safari physique et les données de chantier restent à qualifier.
