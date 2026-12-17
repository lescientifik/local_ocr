---
description: Méthode réutilisable pour optimiser un logiciel avec un agent Claude (étapes, consigne à copier, pièges) ; base possible d'un futur skill.
---

# Optimiser un logiciel avec Claude

13 décembre 2026

**En bref.** Mesurer la version d'origine, puis laisser un agent essayer beaucoup d'idées avec des tests très courts, un seul à la fois. Trier sur un petit jeu, confirmer sur un grand, tout noter. Garder une idée seulement si elle accélère sans perte de qualité.

**\[U\]** : exigé par l'utilisateur. **\[C\]** : proposé par Claude ou l'agent. Exemples tirés d'un moteur de lecture de documents.

## Les étapes, dans l'ordre

1. **Cadrer.** Demander à Claude ses questions avant de lancer **\[U\]** : toutes celles auxquelles il pense, dès le départ, pour travailler ensuite en autonomie totale. Par exemple : qualité attendue, matériel, outils, livrable, périmètre exact, durée maximale d'un test. Pour chaque question, marquer explicitement l'option RECOMMANDÉE et laisser une réponse libre. Demander aussi comment valider, avec une proposition sensée (ex. : grand jeu, série jamais utilisée, autre matériel).
2. **Définir « qualité égale ».** Critère à redemander à chaque projet. Ex. : pas de différence statistiquement significative **\[U\]**, toujours face à l'origine : sinon, les petites pertes s'additionnent **\[C\]**.
3. **Préparer.** Point de retour et branche git à part **\[C\]**. Matériel limité **\[U\]** et vérifié **\[C\]**.
4. **Mesurer l'origine.** Vitesse et qualité, dans la durée fixée (ex. : 2 minutes) **\[U\]**, au meilleur réglage **\[C\]**.
5. **Explorer en largeur.** Chercher où passe le temps **\[C\]**, puis tester beaucoup de pistes, une à la fois, dans la durée fixée (ex. : 1 minute chacune) **\[U\]**. Persévérer, et ne pas hésiter à construire une solution sur mesure (ex. : un moteur de calcul écrit en Rust) **\[U\]**. Le petit jeu élimine, il ne prouve rien **\[C\]**.
6. **Départager.** Alterner ancienne et nouvelle version (A, B, A, B). Un écart plus petit que le bruit n'est pas un gain **\[C\]**.
7. **Valider.**
8. **Rendre compte.** Synthèse claire de toutes les pistes, données synthétiques et réelles séparées **\[U\]**, avec ce qui n'est pas prouvé **\[C\]**.

## Consigne à copier pour l'agent

- **Objectif :** accélérer \[composant\] à qualité égale, sans toucher au reste.
- **Autonomie :** choisis la voie, décide sans attendre, note pourquoi. Persévère, et construis du sur-mesure si le problème le mérite.
- **Qualité :** \[critère fixé avec l'utilisateur\], toujours face à l'origine, mêmes cas comparés un à un, échantillon assez grand, marge d'incertitude donnée.
- **Erreurs dangereuses :** examine chaque nouvelle \[erreur sans avertissement\], même si la moyenne monte.
- **Matériel :** \[limite\], vérifiée sur tous les processus.
- **Une mesure à la fois :** rien d'autre ne tourne. Un verrou refuse tout second lancement.
- **Durée :** \[durée fixée avec l'utilisateur\] au plus par test, arrêt automatique. Découpe les grands jeux.
- **Données :** synthétiques et réelles toujours séparées. Garde une série neuve pour la fin.
- **Environnement :** mesure dans \[cible réelle\].
- **Journal :** une ligne par piste, échecs et idées écartées compris : début, fin, changement, vitesse, qualité, décision, raison. Case vide si non mesuré.
- **Rapport :** dès le premier essai, un tableau vitesse et qualité côte à côte. Tiens-le à jour dans un fichier texte, qu'un autre agent peut lire en ligne de commande sans perturber les mesures.
- **Git :** enregistre chaque étape acceptée, ne publie rien.
- **Fin :** arrête-toi quand les pistes restantes ne dépassent plus le bruit.

## Pièges rencontrés

- **Tests en parallèle.** Rien ne les empêchait. D'où le verrou, l'heure notée à la seconde et les mesures refaites **\[U\]**.
- **Surveiller, c'est perturber.** Claude a lancé des vérifications pendant un test, au risque de le fausser. Depuis, il lit seulement le journal.
- **Matériel supposé.** Un test « cœurs lents » tournait sur des cœurs rapides.
- **Faux environnement.** Un même calcul allait environ trois fois plus vite dans le navigateur visé que dans l'outil de substitution.
- **Petit jeu trompeur.** Une idée 13 % plus rapide semblait sans défaut sur 12 pages. Sur 280, elle perdait des informations : rejetée.
- **Moyenne trompeuse.** Une version lisait un peu mieux les pages synthétiques, mais affichait 61 au lieu de 161,5 sans avertir.
- **Jargon.** Expliquer les termes, annoncer les changements et les erreurs.
- **Périmètre trop large.** Trop peu de questions au départ : agent recentré en cours de route **\[U\]**. Le fixer dès le cadrage.
- **Bouton stop.** Il peut aussi arrêter les agents. À la reprise, jeter la mesure interrompue.
