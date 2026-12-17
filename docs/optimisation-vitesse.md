---
description: Recherche de vitesse sur le moteur de lecture (4 processeurs logiques, WebAssembly) ; synthèse, tableau de toutes les pistes, détail des expériences.
---

# Optimisation de la vitesse du moteur

## Synthèse

**Le nouveau moteur est environ 6 fois plus rapide que l'original, sans perte de précision détectée et avec moins d'erreurs muettes.**
En contrepartie, il affiche un peu plus d'alertes inutiles sur les pages synthétiques.

| Machine libre, 3 tours alternés dans la même session | Original | Nouveau | Rapport (étendue) |
|---|---|---|---|
| 2 cœurs P, lot de 12 pages | 0,41 page/s | **2,44 pages/s** | ×5,9 (5,8 à 6,1) |
| 2 cœurs P, document de 2 pages, moteur froid puis chaud | 5,2 puis 4,8 s | **1,1 puis 1,0 s** | |
| 4 cœurs E, lot de 12 pages | 0,34 page/s | **1,97 page/s** | ×5,8 (5,5 à 6,2) |
| 4 cœurs E, document de 2 pages, froid puis chaud | 5,9 puis 5,5 s | **1,5 puis 1,2 s** | |

Le rendu du PDF est exclu : le chronomètre va des pixels de la page aux mots reconnus.

### Précision : série neuve, jamais utilisée pour les réglages

| Original → nouveau, écart et intervalle à 95 % (par page) | 131 pages synthétiques | 60 nouveaux scans réels |
|---|---|---|
| Nombres lus | 99,82 → 99,96 % ; +0,05 à +0,28 | 81,66 → 81,17 % ; −1,53 à +0,50 |
| Lignes à valeur juste | 99,29 → 99,60 % ; −0,05 à +0,72 | 77,12 → 82,03 % ; +1,80 à +8,24 |
| Normes justes | 99,34 → 99,51 % ; −0,13 à +0,52 | 51,96 → 58,17 % ; +2,52 à +10,15 |
| Antérieurs justes | 98,79 → 98,11 % ; −3,69 à +2,18 | 69,44 → 74,54 % ; −1,75 à +13,81 |
| **Faux muets** | **4 → 0** | **0 → 0** |
| **Alertes à tort** | **80 → 92** | **117 → 118** |

Les pourcentages réels sont bas dès l'origine : la plupart de ces scans sont volontairement dégradés.

Sur les anciennes séries, qui ont servi aux réglages : faux muets 1 → 1 sur 266 pages synthétiques et 1 → 0 sur 130 pages réelles ;
**alertes à tort 148 → 181 en synthétique** (197 avant l'exclusion des marges blanches) et 237 → 229 en réel.
Ces chiffres sont ceux de la dernière version complète relue sur ces séries, plus la séparation des unités collées, appliquée après coup aux mots enregistrés.
Le faux muet restant est le même qu'avec l'original : CRP 76,7 lue 76,2 par les deux lecteurs. « 0 » sur la série neuve ne veut donc pas dire « jamais ».

### Ce qui a fait gagner

1. Moteur sur mesure en Rust et WebAssembly, calcul en entiers 8 bits : ×3,9 à lui seul.
2. Noyaux de calcul, préparation de l'image, répartition du travail entre les workers : environ ×1,3 au total.
3. Libellés et unités exactement connus non relus par le grand lecteur : ×1,16. **Les nombres gardent leurs deux lectures**, sauf dans les lignes de 60 caractères ou plus, exactement comme dans le moteur d'origine.

### Ce qui n'est pas prouvé

- **Nombres lus sur le réel** : pas de différence significative, mais une perte jusqu'à 1,5 point n'est pas exclue.
- **Diversité du réel** : 5 extraits d'une seule brochure, rescannés par simulation. Aucun vrai scan d'hôpital n'a été testé.
- **Antérieurs synthétiques** (98,79 → 98,11 %) : 42 perdus, 25 gagnés. Sur ces 42, 41 ont la bonne valeur mais **sans leur date** (affichés « antérieur »),
  et 1 ligne manque. Ils viennent de 4 documents, 25 d'un seul. Sur les deux documents à bandeau coloré (35 des 41), les dates d'en-tête
  sont lues mais marquées douteuses, et l'analyse du tableau les ignore ; cause probable : la nouvelle alerte « le texte continue hors de la boîte ». Défaut visible, non corrigé.
- **Processeurs plus anciens, sans instructions VNNI** : le résultat est prévu identique, mais le gain y sera plus faible. Non mesuré.
- **Navigateur** : mesures faites dans Chrome 158 ; lecture vérifiée dans Edge 159. Il faut Chrome 114 ou plus (SIMD relâché) : la page le détecte et renvoie vers le moteur initial.

### Intégration dans la page (faite le 13/12/2026)

- Réglage « Moteur de lecture » : optimisé (par défaut), initial, initial sans second avis. Le choix est gardé dans le navigateur.
- Le moteur optimisé est inclus dans la page, compressé (gzip puis base64) : `dist/bilans.html` pèse 11,6 Mo, sans rien à télécharger.
- Le moteur initial se télécharge (42 Mo) seulement si on le choisit. Export et import d'un fichier moteur ne concernent que lui.

Application complète, rendu du PDF compris, machine libre, **8 workers sans limite de cœurs** (`bench/app-times.mjs`, 3 tours alternés) :

| Document synthétique | Moteur initial | Moteur optimisé | Gain |
|---|---|---|---|
| 2 pages | 2,8 à 3,1 s | 0,8 s | ×3,6 |
| 3 pages | 4,7 à 4,8 s | 0,9 à 1,0 s | ×4,8 |

Le gain est plus petit que ×6 parce que l'ouverture du PDF, elle, ne change pas. Non mesuré sous la limite de 4 processeurs logiques.

**Dates d'antérieurs.** La cause supposée plus haut (la nouvelle alerte) n'est pas la bonne : sur ces pages pâles, tout le bandeau coloré est lu
comme un seul bloc illisible. Le moteur initial a le même défaut sur d'autres documents. `src/parse.ts` reprend maintenant les dates d'un autre
tableau du bilan quand les colonnes lisibles sont exactement à la même place, et accepte « antéreurs » : 92 antérieurs fautifs deviennent 86
sur les lectures de la série neuve, sans nouvelle erreur. Le reste s'affiche « antérieur », sans date.

### Deux erreurs muettes trouvées en route, et corrigées

La première version int8 affichait un CA 15-3 à 61 au lieu de 161,5, sans alerte ; une version suivante, un CA 19-9 à 37 au lieu de 137,5. Le jeu de tri de 12 pages
montrait 0 : elles sont apparues sur les grandes séries. Sur ces nombres pâles et soulignés, le détecteur ne marque qu'un morceau de la ligne. Les deux lecteurs
reçoivent la même image tronquée et s'accordent : **le second avis ne protège pas d'une erreur du détecteur**, dans l'original non plus.
Désormais, une boîte trop basse est étendue à toute l'encre de la ligne ; si du texte continue hors d'une boîte, son nombre est signalé douteux.
C'est ce contrôle qui produit l'essentiel des alertes à tort en plus.

Une troisième, sur un scan réel : « 30,0p » (unité coupée) n'était pas compris comme un nombre, et l'antérieur voisin s'affichait à sa place. Les deux sont maintenant séparés.

## Toutes les pistes, par gain décroissant

« Gain sur l'original » : pour les n° 12, 13, 43, 53, 54 et 56, mesuré en alternance avec l'original dans la même session. Pour les autres essais jusqu'au n° 32, c'est un rapport
à la référence n° 11 (0,395 page/s), mesurée machine libre le même après-midi mais à un autre moment : compter 10 % d'incertitude et se fier plutôt au gain sur le témoin. « Gain sur le témoin » : face au moteur du moment, indiqué entre parenthèses. Les essais n° 33 à 49 ont été faits
pendant qu'un jeu tournait sur la machine (« chargée ») : leurs pages/s ne se comparent pas à celles de la machine libre, seuls leurs rapports comptent.

« synth. » et « réel » : part des nombres imprimés retrouvés. « muets » : valeurs fausses affichées sans avertissement. « – » : non mesuré.

<!-- tableau -->
| n° | Direction | pages/s | machine | gain sur l'original | gain sur le témoin | synth. | réel | muets | verdict |
|---|---|---|---|---|---|---|---|---|---|
| 30 | Élagage du grand lecteur : erreur tolérée 8 % | 2,471 | libre | ×6,26 | ×1,280 (q5 rogné) | 98,42 % | 75,69 % | 0 | rejeté |
| 53 | Moteur final, machine libre : 3 pages en vol | 2,464 | libre | ×6,04 | ×6,041 (baseline) | 100,00 % | 87,50 % | 0 | gardé |
| 43 | Moteur courant contre l'original, machine chargée : toutes les étapes gardées à ce jour, plus marges blanches exclues de la détection | 1,539 | chargée | ×5,86 | ×5,862 (baseline demi) | 100,00 % | 86,36 % | 0 | gardé |
| 54 | Moteur final, machine libre : 4 pages en vol | 2,440 | libre | ×5,86 | ×5,861 (baseline) | 100,00 % | 87,50 % | 0 | gardé |
| 56 | Moteur final, 4 cœurs E : 4 pages en vol, machine libre | 1,973 | libre | ×5,78 | ×5,776 (baseline) | 100,00 % | 87,50 % | 0 | gardé |
| 29 | Élagage du grand lecteur : erreur tolérée 4 % | 2,257 | libre | ×5,72 | ×1,170 (q5 rogné) | 99,57 % | 84,03 % | 0 | rejeté |
| 28 | Élagage du grand lecteur : canaux internes inutiles au français retirés, erreur tolérée 2 % | 2,091 | libre | ×5,29 | ×1,083 (q5 rogné) | 100,00 % | 84,03 % | 1 | rejeté |
| 32 | Lexique : libellés et unités lus exactement comme un mot connu, non relus par le grand lecteur | 2,024 | libre | ×5,12 | ×1,157 (x1 sans lexique) | 99,86 % | 86,81 % | 0 | gardé |
| 25 | Rognage des marges blanches : 12 % de la hauteur à chaque bout, sans marge ajoutée | 2,010 | libre | ×5,09 | ×1,104 (q5) | 100,00 % | 86,11 % | 0 | rejeté |
| 26 | Rognage des marges blanches : 18 % de la hauteur à chaque bout, sans marge ajoutée | 2,006 | libre | ×5,08 | ×1,101 (q5) | 99,86 % | 86,11 % | 0 | rejeté |
| 24 | Rognage des marges blanches : 6 % de la hauteur à chaque bout, sans marge ajoutée | 1,953 | libre | ×4,94 | ×1,072 (q5) | 100,00 % | 87,50 % | 0 | rejeté |
| 27 | Fragments de ligne réparés : boîtes anormalement basses agrandies à la ligne, sinon nombre signalé douteux (+ rognage 12 %) | 1,940 | libre | ×4,91 | ×1,005 (q5 rogné) | 100,00 % | 86,11 % | 0 | gardé |
| 23 | Remplissage : chaque ligne à sa largeur, arrondie à 8 px sans marge ajoutée | 1,922 | libre | ×4,87 | ×1,056 (q5) | 99,86 % | 86,11 % | 0 | rejeté |
| 18 | Moins de relectures : libellés courts sans chiffre non relus par le grand lecteur | 1,911 | libre | ×4,84 | ×1,126 (q2) | 100,00 % | 86,81 % | 0 | rejeté |
| 16 | Compression horizontale, grand lecteur : texte réduit à 80 % en largeur | 1,848 | libre | ×4,68 | ×1,089 (q2) | 99,86 % | 82,64 % | 0 | rejeté |
| 22 | Noyaux déroulés : GELU et quantification fusionnées (GELU approché à 7e-4), boucles déroulées, pas constant entre pixels | 1,766 | libre | ×4,47 | ×1,063 (q3) | 99,86 % | 86,81 % | 0 | gardé |
| 14 | Remplissage des lignes : chaque ligne complétée à sa propre largeur au lieu de celle du lot | 1,703 | libre | ×4,31 | ×1,003 (q2) | 99,86 % | 86,81 % | 0 | non concluant |
| 15 | Compression horizontale, petit lecteur : texte réduit à 80 % en largeur | 1,674 | libre | ×4,24 | ×0,987 (q2) | 100,00 % | 86,81 % | 0 | rejeté |
| 20 | Taille des blocs de calcul : 16 pixels quantifiés ensemble au lieu de 8 | 1,670 | libre | ×4,23 | ×1,017 (q3) | 100,00 % | 86,81 % | 0 | rejeté |
| 17 | Ordonnancement : 4 pages en vol | 1,665 | libre | ×4,22 | ×0,981 (q2) | 100,00 % | 86,81 % | 0 | rejeté |
| 21 | Taille des blocs de calcul : 24 pixels quantifiés ensemble au lieu de 8 | 1,661 | libre | ×4,21 | ×1,011 (q3) | 100,00 % | 86,81 % | 0 | rejeté |
| 13 | Noyaux de calcul (remesuré) : classifieur par groupes, convolutions en profondeur, attention et copies réécrites | 1,653 | libre | ×4,18 | ×4,206 (baseline) | 100,00 % | 86,81 % | 0 | gardé |
| 19 | Taille des blocs de calcul : 4 pixels quantifiés ensemble au lieu de 8 | 1,616 | libre | ×4,09 | ×0,984 (q3) | 100,00 % | 86,81 % | 0 | rejeté |
| 10 | Noyaux de calcul : classifieur par groupes, convolutions en profondeur, attention et copies réécrites | 1,541 | libre | ×3,90 | – | 100,00 % | 86,81 % | 0 | mesure annulée |
| 9 | Moteur WebAssembly sur mesure, int8 : idem, produits en entiers 8 bits avec échelle par pixel | 1,534 | libre | ×3,88 | – | 100,00 % | 88,19 % | 0 | gardé |
| 12 | Moteur WebAssembly sur mesure, int8 (remesuré) : premier moteur int8 | 1,525 | libre | ×3,86 | ×3,880 (baseline) | 100,00 % | 88,19 % | 0 | gardé |
| 6 | Un seul lecteur (ORT) : petit modèle seul, sans second avis | 1,269 | libre | ×3,21 | – | 99,14 % | 84,03 % | 0 | rejeté |
| 8 | Moteur WebAssembly sur mesure : Rust, SIMD relâché, opérations fusionnées, poids 32 bits | 0,730 | libre | ×1,85 | – | 99,86 % | 86,11 % | 0 | intermédiaire |
| 1 | Référence : moteur d'origine | 0,408 | libre | ×1,03 | – | 99,86 % | 86,11 % | 0 | référence |
| 4 | Détection plus petite (ORT) : grand côté 960 au lieu de 1280 | 0,402 | libre | ×1,02 | – | 99,86 % | 87,50 % | 0 | rejeté |
| 11 | Référence remesurée : moteur d'origine, machine vérifiée libre | 0,395 | libre | ×1,00 | – | 99,86 % | 86,11 % | 0 | référence |
| 5 | Ordonnancement (ORT) : 4 pages en vol au lieu de 3 | 0,387 | libre | ×0,98 | – | 99,86 % | 86,11 % | 0 | rejeté |
| 3 | Référence : moteur d'origine | 0,382 | libre | ×0,97 | – | 99,86 % | 86,11 % | 0 | rejeté |
| 2 | Référence : moteur d'origine | 0,354 | libre | ×0,90 | – | 99,86 % | 86,11 % | 0 | rejeté |
| 47 | Ordonnancement par affinité (refait, n° 36) : idem, 5 pages en vol | 1,415 | chargée | – | ×1,096 (x1) | 99,86 % | 86,81 % | 0 | non concluant |
| 40 | Ordonnancement par affinité : 4 pages en vol | 1,466 | chargée | – | ×1,074 (x1) | 99,86 % | 86,81 % | 0 | non concluant |
| 46 | Ordonnancement par affinité (refait, n° 35) : idem, 4 pages en vol | 1,386 | chargée | – | ×1,057 (x1) | 99,86 % | 86,81 % | 0 | gardé |
| 45 | Ordonnancement par affinité (refait, n° 34) : un worker continue la page qu'il détient | 1,326 | chargée | – | ×1,054 (x1) | 99,86 % | 86,81 % | 0 | gardé |
| 39 | Boîtes tronquées et ordonnancement par affinité : extension selon l'encre, alerte si le texte déborde ; un worker continue la page qu'il détient | 1,435 | chargée | – | ×1,052 (x1) | 99,86 % | 86,81 % | 0 | gardé |
| 38 | Préparation, encodeur, convolutions en profondeur : rotation en entiers, recherche d'angle en deux temps, encodeur int8, adresses fixes | 1,433 | chargée | – | ×1,050 (x1) | 99,86 % | 86,81 % | 0 | gardé |
| 44 | Préparation, encodeur, convolutions en profondeur (refait, n° 33) : rotation en entiers, angle en deux temps, encodeur int8, adresses fixes | 1,292 | chargée | – | ×1,032 (x1) | 99,86 % | 86,81 % | 0 | gardé |
| 42 | Référence, machine chargée : moteur d'origine pendant le jeu | 0,263 | chargée | – | ×1,000 (baseline demi) | 100,00 % | 86,36 % | 0 | référence |
| 52 | Référence, machine libre : moteur d'origine, 2 cœurs P | 0,409 | libre | – | ×1,000 (baseline) | 99,86 % | 86,11 % | 0 | référence |
| 55 | Référence, 4 cœurs E : moteur d'origine, machine libre | 0,337 | libre | – | ×1,000 (baseline) | 99,86 % | 86,11 % | 0 | référence |
| 49 | wasm-opt -O4 : passe de Binaryen sur le module compilé, en plus du n° précédent | 1,452 | chargée | – | ×0,991 (c1 4) | 100,00 % | 87,50 % | 0 | rejeté |
| 48 | Convolution en profondeur enchaînée aux produits : résultat gardé en cache, calculé par groupes de 8 pixels | 1,410 | chargée | – | ×0,978 (c1 4) | 100,00 % | 87,50 % | 0 | rejeté |
| 7 | Modèles int8 dans ONNX Runtime : quantification dynamique par canal des trois modèles | – | – | – | – | – | – | – | rejeté |
| 31 | Réentraînement d'un lecteur plus petit : distillation du grand lecteur vers un réseau réduit, sur lignes synthétiques | – | – | – | – | – | – | – | rejeté |
| 33 | Préparation, encodeur, convolutions en profondeur : rotation en entiers, recherche d'angle en deux temps, encodeur int8, adresses fixes | 1,403 | chargée | – | – | 99,86 % | 86,81 % | 0 | mesure annulée |
| 34 | Ordonnancement par affinité : un worker continue la page qu'il détient | 1,522 | chargée | – | – | 99,86 % | 86,81 % | 0 | mesure annulée |
| 35 | Ordonnancement par affinité : idem, 4 pages en vol | 1,437 | chargée | – | – | 99,86 % | 86,81 % | 0 | mesure annulée |
| 36 | Ordonnancement par affinité : idem, 5 pages en vol | 1,436 | chargée | – | – | 99,86 % | 86,81 % | 0 | mesure annulée |
| 37 | Autre grand lecteur  :  PP-OCRv5 latin mobile à la place de PP-OCRv6 small, dans ONNX Runtime | 0,316 | chargée | – | – | 99,86 % | 86,81 % | 1 | rejeté |
| 41 | Boîtes élargies : unclip 1,7 et 1,9 au lieu de 1,5 : texte plus petit, donc moins de pixels | – | – | – | – | – | – | – | rejeté |
| 50 | Détection d'une page partagée entre workers : découper la page en deux pour occuper 4 workers dès le début d'un document court | – | – | – | – | – | – | – | rejeté |
| 51 | Classes rares retirées du classifieur : ne garder que les caractères qui pèsent dans la confiance | – | – | – | – | – | – | – | rejeté |
<!-- fin du tableau -->

**Lire les pourcentages.** Le jeu de tri compte 12 pages : 8 synthétiques (697 nombres, un nombre = 0,14 point) et 4 extraits réels
(144 nombres, un nombre = 0,69 point). Il sert à écarter vite les mauvaises idées, pas à prouver une égalité. Les extraits réels
comprennent deux scans très dégradés, d'où un pourcentage bas dès l'origine. Les candidats sont ensuite comparés page à page sur toutes les séries.

## Conditions de mesure

- Processeur : Core Ultra 7 155H. `bench/topology.ps1` donne la carte des cœurs. Jeu P : masque `0x3C00`, puis `0x3C000` à partir du n° 42
  (2 cœurs P, 4 processeurs logiques). Jeu E : masque `0x3C` (4 cœurs E d'un même groupe).
- **Affinité.** Tous les processus de Chrome héritent du masque, sauf un : le processus GPU (compositeur d'affichage), qui remet lui-même
  son masque à `0x3FFFFF`. Il a consommé 0,08 s de processeur, contre 91 à 120 s pour le processus de rendu, qui contient la page et tous les workers.
  C'est vrai de **tous** les essais : à partir du n° 4, le journal ne note plus que le masque du processus de rendu. Les conditions
  sont donc les mêmes et la vitesse de référence n'est pas faussée.
- Un seul essai à la fois, 55 s au maximum (arrêt automatique).
- **Erreur corrigée dans l'ancienne documentation** : `bench/weak.ps1` croyait utiliser 4 cœurs E avec le masque `0xF000`. C'étaient
  2 cœurs P. Les « 2,9 s par page sur PC modeste simulé » ne décrivent donc pas des cœurs E.
- Node n'est pas un bon substitut de Chrome ici : son V8 (12.4) calcule les produits 8 bits à 37 milliards par seconde, Chrome 158 à 108.
  Toutes les mesures se font donc dans Chrome.

### Une seule mesure à la fois : vérification

- **Verrou.** Toute mesure passe par `bench/guard.mjs`. Un second lancement est refusé aussitôt (code 3), testé. Le verrou est un canal
  nommé tenu par le processus : Windows le libère à sa mort, il ne peut donc pas rester bloqué après une panne.
- **Contrôle avant départ.** Refus si une compilation, une conversion, un test ou un Chrome de mesure est encore vivant, testé.
- **Trace.** Début et fin à la seconde, et « charge étrangère » : part des 4 processeurs utilisée par autre chose que l'essai.
- **Essais passés.** Les n° 1 à 9 ont été lancés l'un après l'autre par le même terminal, sans chevauchement entre essais ni compilation
  pendant une mesure. Cela repose sur la façon dont ils ont été lancés : leur heure n'est notée qu'à la minute. Deux réserves : le n° 4 a
  démarré pendant l'arrêt forcé de l'essai précédent ; le n° 10 et un essai non journalisé ont tourné pendant des lectures de contrôle
  (13:55:49 à 13:57).
- **Remesuré** machine libre et en alternance : référence, n° 4, moteur int8 (n° 9) et noyaux (n° 10). Les conclusions ne changent pas.
- Les 31 tranches de lecture du moteur d'origine (13:37 à 13:55) n'ont servi qu'à enregistrer les mots, qui ne dépendent pas
  de la charge. Leurs vitesses ne sont pas utilisées.
- **Jeu dans le Chrome de l'utilisateur** (de 15:20 à 16:20 au moins, un processeur occupé en continu ; machine constatée libre à 16:39). Les n° 33 à 36 ont été annulés puis refaits en
  alternance (n° 44 à 47). La paire de cœurs la moins touchée a été retenue : 12 % de charge étrangère contre 25 % pour celle utilisée jusque-là. Masque `0x3C000` depuis.
- **Comparaison interrompue** : un essai arrêté par l'utilisateur et un autre coupé par une limite de temps trop courte n'ont pas été journalisés.
- **Bruit.** D'une session à l'autre, un même moteur varie d'environ 10 %. Les décisions de vitesse se prennent donc en alternance.

## Détail

### 1 à 3. Référence

Moteur d'origine avec 4, 2 et 3 workers : 0,41, 0,35 et 0,38 page/s. La référence est le meilleur réglage, 4 workers.

### 4 à 7. Réglages d'ONNX Runtime

- Détection à 960 px : aucun gain mesurable, et 31 lignes réelles justes au lieu de 36 sur 41. Rejeté.
- Quatre pages en vol : aucun gain, les workers sont déjà occupés. Rejeté.
- Petit lecteur seul : trois fois plus rapide, mais plus de second avis. Rejeté ; utile pour savoir où part le temps.
- Modèles quantifiés en 8 bits dans ONNX Runtime : interrompu, non terminé après plus d'une minute (cause non recherchée).

### Plafond du processeur (diagnostic)

Produits élémentaires en WebAssembly, un cœur P : 25 milliards par seconde en flottant simple, 31 avec FMA, 108 en entiers 8 bits.
D'où le choix d'un moteur sur mesure en entiers.

### 8 et 9. Moteur sur mesure

`tools/convert.py` simplifie les trois réseaux et fusionne les opérations ; `engine/` (Rust) les exécute, sans dépendance.

- En flottant : 1,8 fois plus vite que l'original, mêmes nombres lus.
- En entiers : poids sur 8 bits, une échelle par canal de sortie ; entrées sur 7 bits, une échelle par pixel calculée à la volée, donc sans calibration.
- Le grand lecteur n'évalue ses 18 710 classes que pour les positions qui portent un caractère ; ailleurs, les classes utiles en français suffisent.

### 14 à 18, 23 à 26. Réglages de lecture

- Marge et rognage : invisibles sur les 12 pages de tri, ces réglages font perdre 1 à 2 points de nombres lus sur les 120 scans réels. Rejetés.
  Depuis, aucun réglage de lecture n'est retenu sans ce contrôle.
- Ne pas relire les libellés courts : le petit lecteur perd le « / » des unités (« GL ») en étant sûr de lui. Rejeté sous cette forme.

### 27. Fragments de ligne

Voir l'erreur muette décrite dans la synthèse. Code : `mend_fragments` dans `engine/src/boxes.rs`, `doubtful` dans `src/fast/engine.ts`.

### 28 à 30. Élagage du grand lecteur

Ce réseau connaît 18 710 caractères, surtout chinois. `tools/prune.py` retire les canaux internes peu utiles au français et réajuste la couche suivante
par moindres carrés. Calibration sans les extraits réels. À 2 % d'erreur tolérée : 8 % plus rapide, mais un faux muet et une lecture réelle moins bonne. Rejeté.

### 32. Lexique

Un libellé sans chiffre, lu exactement comme un mot ou une unité connus (`src/fast/lexicon.ts`), n'est pas relu. Sur 105 pages synthétiques, la relecture
ne changeait presque jamais ces textes, et souvent en mal (« g/L » devenait « 9/L »). Tout texte inconnu et **tout nombre** gardent leurs deux lectures.

### 33 à 47. Préparation, répartition, boîtes tronquées

- Rotation en calcul entier, angle cherché d'abord sur une partie des points : préparation de 49 à 18 ms par page sur un seul fil.
- Un worker continue la page qu'il détient : moins de copies de pages de 4 Mo. Sur machine libre, 3 ou 4 pages en vol se valent.
- Marges blanches exclues de la détection : utile surtout aux pages peu remplies.

### 37. PP-OCRv5 latin à la place du grand lecteur

28 lignes réelles justes sur 41 au lieu de 36, et une erreur muette. Rejeté.

### 41. Boîtes élargies

Un texte plus petit coûte moins cher, mais fait perdre jusqu'à 5 points de nombres lus sur le réel. Rejeté.

### 48 et 49. Dernières passes sur le calcul

Enchaîner la convolution en profondeur aux produits, ou passer `wasm-opt` : aucun gain mesurable. Le calcul des gros produits atteint environ 80 % de la vitesse
maximale relevée sur un cœur. Les pistes restantes connues (classifieur réduit, page partagée entre workers) promettaient quelques pour cent.

## Refaire les mesures

```
node tools/build-engine.mjs                      # engine/dist
node bench/pages.mjs data/synth data/real        # pages en pixels
node bench/variant.mjs baseline                  # exige : git worktree add .variants/baseline baseline
node bench/variant.mjs final
pwsh -NoProfile -File bench/pin.ps1 P2 node bench/ab.mjs 3 baseline "final --flight 4"
bash bench/full.sh essai final --flight 4        # toutes les anciennes séries, comparaison appariée (séries à rendre d'abord)
```
