# Lecture de bilans biologiques

Page HTML autonome (`dist/bilans.html`, 11,6 Mo) qui lit des bilans biologiques français scannés (PDF, images), sur CPU, dans Chrome/Edge,
sans serveur. Deux moteurs au choix dans les réglages : l'optimisé (par défaut, inclus dans la page) et l'initial (ONNX Runtime, 42 Mo
téléchargés une fois puis gardés dans IndexedDB). Aucun document ne quitte l'ordinateur (CSP).

## Commandes

```
node tools/build-engine.mjs    # moteur optimisé -> engine/dist (Rust, cible wasm32-unknown-unknown), à faire avant la page
node build.mjs                 # construit dist/bilans.html
node bench/app-times.mjs       # temps de l'application complète avec chaque moteur (seul sur la machine)
npx tsc -p .                   # types
npm test                       # tests de fonctionnalités + application réelle dans Chrome en file:// (après build)
node tools/site.mjs            # site de démo -> site/ (page + exemples fictifs de site/exemples/), publié par .github/workflows/pages.yml
node tools/demo.mjs            # même démo servie en local sur 127.0.0.1:8787, pour essayer avant de publier
node bench/run.mjs tiny small 8 1280 . --save bench/out/x   # OCR dans Chrome (DIRS="data/synth ..." pour choisir)
node bench/score.ts bench/out/x . -v                        # précision du tableau, ligne par ligne
pwsh -NoProfile -File bench/pin.ps1 P2 node bench/ab.mjs 3 baseline final   # vitesse, essais alternés (voir le rapport)
node bench/paired.ts baseline final    # précision appariée
node bench/report.mjs              # tableau du rapport depuis bench/experiments.csv
uv run --group granite bench/compare.py                     # Granite Docling contre PP-OCRv6 (environ 25 min)
```

Série factice : `uv run synth/generate.py DOSSIER NB GRAINE`, puis `node synth/render.mjs DOSSIER`, puis `uv run synth/degrade.py DOSSIER`.

## Organisation

- `src/imaging.ts` niveaux, redressement ; `src/ocr.ts` détection et lecture ; `src/worker.ts`, `src/engine.ts` parallélisme
- `src/fast/` moteur optimisé (entrée : `engine.ts`, même contrat que `src/engine.ts`) ; `engine/` son code Rust ;
  `tools/convert.py` conversion des modèles ; `src/words.ts` lignes vers mots, commun aux deux moteurs
- `src/parse.ts` mots vers tableau (cœur des règles) ; `src/check.ts` cohérence et avertissements ; `src/catalog.ts` analyses et synonymes
- `src/report.ts` fusion des documents, texte copié ; `src/store.ts` téléchargement et stockage du moteur ; `src/main.ts` interface
- `synth/` documents factices ; `tools/examples.mjs` page de démo (boutons d'exemples), commune à `tools/site.mjs` et `tools/demo.mjs` ; `tools/real_*.py` extraits réels annotés à la main ; `bench/` mesures

## Règles du projet

- **Priorité : zéro erreur silencieuse.** Une valeur douteuse est signalée, une valeur non lue reste vide. Jamais de valeur devinée.
- Après tout changement de `src/parse.ts` : rejouer `bench/score.ts` sur les séries enregistrées et regarder « faux muets ».
- Pour un chiffre honnête, générer une série avec une graine jamais utilisée (déjà vues : 1000, 5000, 9000, 20000, 31000, 64000).
- Mesures de temps : toujours en séquentiel, par `bench/guard.mjs` (verrou), une minute au plus, chaque essai dans `bench/experiments.csv`. Toujours présenter séparément synthétique et réel.
- Un réglage de lecture se juge sur `data/real_plus` et les grandes séries, jamais sur les 12 pages de tri seules.
- `data/real*/` reste local : ni démo, ni publication. La démo publique n'utilise que nos documents factices (`site/exemples/`, graine 64000).
- Le dépôt est destiné à être public : aucune donnée personnelle, aucun contenu sous droits d'autrui. Composants tiers : `THIRD_PARTY_NOTICES.md`.
- Ajouter une analyse : une ligne dans `src/catalog.ts`.

## Documentation

- [docs/choix-moteur-et-mesures.md](docs/choix-moteur-et-mesures.md) : choix du moteur, mesures, limites, pièges
- [docs/optimisation-vitesse.md](docs/optimisation-vitesse.md) : moteur rapide, toutes les pistes de vitesse, validation
- [docs/methode-optimisation.md](docs/methode-optimisation.md) : méthode d'optimisation réutilisable avec un agent (copie figée du document Claude)
