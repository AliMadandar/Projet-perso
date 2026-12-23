# EXP-010 · Qualification du contrat interne d’acquisition

**PASS sur les événements synthétiques.** Le contrat distingue les prises finales selon leur identifiant, leur session, leur armement et leur cible. Il accepte deux nouvelles prises de 2,500 m sur deux murs. Il ignore le renvoi du premier événement, y compris si le simulateur lui associe la cible suivante. [Traces du rejeu](../../results/EXP-010/run-01/event-traces-synthetic.jsonl)

Le rejeu du jeu [DS-10](../../datasets/DS-10.json) à la graine 20261221 affecte correctement **50 tirs sur 50**. Les **299 événements parasites** injectés durant ce guidage sont ignorés, ainsi que les parasites des cas complémentaires, pour **455 refus** au total. Un flux continu intermédiaire, une surface, un volume, un rappel mémoire, un mauvais armement ou une session antérieure laissent la cible et les cotes intactes. [Affectations attendues et obtenues](../../results/EXP-010/run-01/target-map.csv) · [Mesures de latence synthétique](../../results/EXP-010/run-01/summary.json)

Le profil fictif « Tir identifié » permet le guidage dans le sens horaire à partir du mur choisi. L’application arme automatiquement la cible suivante après l’enregistrement de la cote. On peut suspendre le tour, passer un mur et revenir à la dernière prise. Une coupure invalide la prise en attente. La reprise demande une action explicite après reconnexion.

Le profil « Tir sans identifiant » demande une confirmation pour chaque cote. Le profil « Entrée clavier » passe par un champ dédié, avec unité explicite et touche Entrée, puis confirmation. Le champ se désarme à la perte de focus. La saisie manuelle reste disponible dès l’ouverture du croquis et après un refus d’accès. Playwright a contrôlé ces parcours dans Chromium à 390 et 1 280 pixels CSS, sans requête vers un service externe. [Résultats Chromium](../../results/EXP-010/run-01/browser-summary.json) · [Capture mobile](../../results/EXP-010/run-01/guidage-mobile.png)

La qualification concerne les profils fictifs et l’interface du PoC. L’activation d’un profil Bluetooth relève des essais par modèle et micrologiciel d’EXP-011 et d’EXP-012. Les temps relevés mesurent le traitement des événements en JavaScript. Le test Chromium à 390 pixels ne remplace pas un essai Safari sur iPhone.

## Rejouer l’expérience

Depuis le dossier du PoC, avec Node 24. Le dossier de sortie doit être nouveau.

```sh
node --test tests/exp-010.test.mjs
node scripts/run-exp.mjs EXP-010 ./rejeu-exp-010 --seed 20261221
python3 scripts/check-acquisition-browser.py ./rejeu-exp-010-browser /usr/bin/chromium
```

Le dernier test nécessite Playwright pour Python et Chromium. Le [journal TAP](../../logs/EXP-010/test.tap) couvre le contrat et les tests du premier simulateur. La [fiche d’expérience d’origine](../../experiments/EXP-010.md) définit les critères.
