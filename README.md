# Lecture de bilans biologiques

Une page HTML autonome (`dist/bilans.html`) qui lit des bilans biologiques français scannés (PDF ou images) et en tire un tableau :
analyse, résultat, unité, normes, antérieurs. Tout se fait dans le navigateur (Chrome ou Edge), sur le processeur, sans serveur.

**Démo :** https://lescientifik.github.io/local_ocr/

Les exemples proposés dans la démo sont **fictifs** : laboratoires, patients, médecins et valeurs sont inventés et générés par
`synth/` (dossier `exemples/`). Vous pouvez aussi y déposer vos propres documents : ils restent sur votre ordinateur.

## Confidentialité

- Aucun document ne quitte l'ordinateur : la page interdit toute connexion (Content-Security-Policy), sauf vers les hôtes qui
  servent le moteur initial facultatif (huggingface.co et ses serveurs de téléchargement *.hf.co, cdn.jsdelivr.net), et seulement
  pour le télécharger. La démo en ligne peut en plus charger ses propres exemples, sur son propre site.
- La page peut être téléchargée et ouverte hors ligne, en `file://`.
- Priorité du projet : zéro erreur silencieuse. Une valeur douteuse est signalée, une valeur non lue reste vide, jamais devinée.
  Relisez toujours le tableau avant de vous en servir : ce n'est pas un dispositif médical.

## Construire

```
npm ci
node tools/build-engine.mjs    # moteur optimisé (Rust -> wasm32-unknown-unknown) ; modèles PP-OCRv6 dans models/
node build.mjs                 # dist/bilans.html
npx tsc -p .                   # types
npm test                       # tests (après la construction)
node tools/demo.mjs            # la démo en local sur http://127.0.0.1:8787, comme GitHub Pages la sert
```

Documents factices : `uv run synth/generate.py DOSSIER NB GRAINE`, puis `node synth/render.mjs DOSSIER`, puis
`uv run synth/degrade.py DOSSIER`.

La démo est servie par GitHub Pages directement depuis `main` (racine) : `index.html` affiche `dist/bilans.html` sans le
modifier et y ajoute les boutons d'exemples. Après un changement de la page, il suffit de commiter `dist/bilans.html`.

Détails, mesures et choix : `CLAUDE.md` et `docs/`.

## Licences tierces

La page inclut des composants d'autres auteurs : modèles PP-OCRv6 (PaddlePaddle, Apache 2.0, convertis et élagués), pdf.js
(Mozilla, Apache 2.0), décodeurs OpenJPEG (BSD 2 clauses), JBIG2 de PDFium (BSD 3 clauses) et qcms (MIT), ONNX Runtime Web
(Microsoft, MIT). Textes complets et modifications : [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
