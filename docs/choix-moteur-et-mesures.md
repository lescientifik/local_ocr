---
description: Choix du moteur OCR (PP-OCRv6 contre Granite Docling V2), mesures de vitesse et de précision sur CPU, limites connues et pièges rencontrés.
---

# Choix du moteur et mesures

Mesures du 13/12/2026 sur Intel Core Ultra 7 155H, CPU seul, Chrome `--disable-gpu`.

## Décision

**PP-OCRv6 (PaddlePaddle, Apache 2.0) via ONNX Runtime Web, puis reconstruction du tableau par règles.**

Comparatif du 13/12/2026 (`bench/compare.py`) : mêmes premières pages, un moteur à la fois, rien d'autre en cours.
Temps hors démarrage du moteur et hors rendu du PDF. Précision = nombres du tableau (valeurs, normes, antérieurs) retrouvés dans le texte.

### Pages synthétiques (8 pages, une par mise en page, série n° 3)

| Moteur | Temps moyen (min à max) | Nombres retrouvés |
|---|---|---|
| PP-OCRv6 Standard | 2,0 s (1,2 à 2,5) | 705/706 = 99,9 % |
| PP-OCRv6 Rapide | 0,9 s (0,7 à 1,0) | 699/706 = 99,0 % |
| Granite Docling V2 500M | 104 s (82 à 120) | 665/706 = 94,2 % |

### Extraits réels, scan simulé de qualité normale (5 pages)

| Moteur | Temps moyen (min à max) | Nombres retrouvés |
|---|---|---|
| PP-OCRv6 Standard | 1,3 s (1,1 à 1,6) | 154/154 = 100 % |
| PP-OCRv6 Rapide | 0,6 s (0,6 à 0,7) | 149/154 = 96,8 % |
| Granite Docling V2 500M | 63 s (56 à 71) | 133/154 = 86,4 % |

### Les mêmes extraits réels, très dégradés (5 pages)

| Moteur | Temps moyen (min à max) | Nombres retrouvés |
|---|---|---|
| PP-OCRv6 Standard | 1,2 s (1,1 à 1,4) | 98/154 = 63,6 % |
| PP-OCRv6 Rapide | 0,6 s | 88/154 = 57,1 % |
| Granite Docling V2 500M | 62 s (52 à 77) | 86/154 = 55,8 % |

Lecture des résultats :

- Ce comptage **flatte Granite** : il ignore à quelle analyse un nombre est rattaché. Sur `04_courier` (synthétique), Granite décale
  l'hémogramme d'une ligne (« Hémoglobine 4.29 T/L », valeur des hématies). Sur `hepatique_perturbe_bureau` (réel), il attribue
  25,0 mg/l aux Gamma-GT et 201 U/L aux PAL (ce sont la bilirubine libre et les Gamma-GT). Nombres justes, ligne fausse, aucune alerte.
- Sur 7 pages synthétiques sur 8, Granite fait jeu égal (au plus un nombre manqué). L'écart vient de `04_courier` et des extraits réels.
- Biais en faveur de PP-OCRv6 : sa configuration a été choisie en regardant notamment ces extraits réels.
- Granite suit sa notice (routeur de densité : lecture normale choisie sur les 18 pages), en PyTorch natif 32 bits, sans quantification.
  Une version GGUF existe mais exige une branche non publiée de llama.cpp : non mesurée.
- PP-OCRv6 medium lit un peu mieux que small sur la série de développement (98,4 % contre 98,0 %), mais bien plus lentement.
  Son temps n'est pas rapporté : mesuré pendant d'autres tâches.

**PC modeste simulé** (Chrome épinglé sur 4 cœurs E, `bench/weak.ps1`) : 2,9 s par page en Standard, 1,1 s en Rapide.
**Erreur constatée depuis** : le masque `0xF000` désigne 2 cœurs P, pas 4 cœurs E. Mesures corrigées : [optimisation-vitesse.md](optimisation-vitesse.md).

## Précision du tableau final (mode Standard)

« Faux muet » = valeur fausse affichée sans avertissement : c'est le chiffre qui compte.

| Série (synthétique sauf mention « réels ») | Lignes | Valeur juste | Faux muets |
|---|---|---|---|
| Développement (24 documents) | 852 | 99,6 % | 1 |
| Neuve n° 1 (24) | 926 | 99,9 % | 0 |
| Neuve n° 2 (40) | 1455 | 99,8 % | 0 |
| Neuve n° 3 (40) | 1449 | 99,7 % | 0 |
| Extraits réels, scan « bureau » | 51 | 98 % | 0 |
| Extraits réels, scan volontairement extrême | 51 | 57 % | 0 |

À lire avec prudence :

- Chaque série a été neuve **une fois**. Au premier passage, elles donnaient 0, 4 et 1 faux muets ; les corrections ont suivi.
  La cause dominante (norme affichée à la place d'un résultat non lu) est corrigée et couverte par un test.
- Les documents factices viennent du même générateur : de vraies mises en page inconnues feront moins bien.
- Les extraits réels viennent d'une seule brochure publique (Actions Traitements, pages 45 à 55), redégradée par nos soins.
  Ce ne sont pas des scans d'origine. En « extrême », l'encre turquoise des normes est illisible même à l'œil.
- Le faux muet restant : CRP 76,7 lue 76,2 par les deux modèles, sur un scan très pâle.
- Série neuve n° 4 (17/12/2026, graine 77000, 40 documents, 84 pages, en-têtes de laboratoire fictifs) :
  moteur optimisé 0 faux muet sur 1447 lignes (99,5 % de valeurs justes) ;
  moteur initial (`bench/run.mjs tiny small`) 3 faux muets, tous sur un même document `zebre` pâle, où la décimale est perdue
  (hématocrite 34,1 lu 34, VGM 98,2 lu 98, TCMH 25,2 lu 25). Non corrigé.

## Sécurités contre les erreurs silencieuses

1. Deux modèles lisent chaque nombre ; un désaccord signale la valeur.
2. Contrôles de cohérence : % × leucocytes = valeur absolue, concordance des deux unités, virgule manquante, unité inattendue,
   écart de plus de 5 fois avec l'antérieur.
3. Une limite seule hors de la colonne des résultats est une norme : le résultat s'affiche « absent ou non lu ».
4. « Voir » montre la bande du scan ; toute valeur se corrige dans le tableau.
5. Dates de naissance différentes entre fichiers : avertissement.

## Pièges techniques

- **Page ouverte en `file://`** : origine `null`. ONNX Runtime échoue si `import.meta.url` ressemble à `file://` (corrigé dans
  `tools/bundle.mjs`) ; pdf.js refuse de créer son worker (on lui en fournit un, `src/input.ts`). Toujours tester en `file://`.
- **Pas de threads WASM** en `file://` (SharedArrayBuffer exige des en-têtes serveur) : parallélisme par workers indépendants.
- **Points de conduite** (« Hématies ........ ») : la détection colle parfois plusieurs lignes ; `splitTall` les recoupe.
- **Nom de méthode à hauteur de la seconde unité** (« Colorimétrie Roche   4,8 mmol/l ») : vu seulement sur les vrais comptes rendus.
- **JBIG2** : le décodeur est inclus mais n'a pas été testé (pas d'encodeur disponible). CCITT, JPEG et JPEG 2000 sont testés.

## Sources de documents

Les comptes rendus réels de Scribd trouvés par recherche étaient retirés (« avis de suppression »), sauf un formulaire vierge.
Restent utiles : la brochure [Vos bilans biologiques](https://2024.actions-traitements.org/wp-content/uploads/2015/07/Brochure-Vos-bilans-biologiques.pdf)
et [un modèle uOttawa](https://www.uottawa.ca/faculty-medicine/sites/g/files/bhrskd401/files/2023-05/Lab%20Results%20Template_2022_final-FR.pdf) (vierge).
Ces documents sont seulement consultés : seules des valeurs numériques de la brochure servent de vérité terrain (`tools/real_truth.py`),
aucune image ni aucun texte n'en est publié. La démo publique n'utilise que des documents factices.
