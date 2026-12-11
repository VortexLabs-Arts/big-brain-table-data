# Big Brain Table – données des questions ouvertes

Données du jeu Roblox **Big Brain Table** pour les questions ouvertes (« Nommez un type de bateau »).

- **Source** : [Wikidata](https://www.wikidata.org), interrogé avec `scripts/build_open.mjs` (Node 18+, aucune dépendance).
- **Licence des données** : [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) (domaine public), comme Wikidata.
- **Adresse utilisée par le jeu** : https://vortexlabs-arts.github.io/big-brain-table-data/ouvertes.json

Pour chaque sujet (`scripts/sujets.mjs`), les réponses ont leurs noms et alias en français et en anglais,
classées par popularité (nombre de liens Wikipédia), avec une rareté sur 6 niveaux :
classique (10 points), commun (25), pas commun (45), épique (65), obscur (85), légendaire (100).

## Mise à jour

Le workflow `.github/workflows/monthly.yml` tourne le 1er de chaque mois : il régénère les JSON,
les garde dans le dossier `public/` du dépôt et les publie sur GitHub Pages.
Pour le lancer à la main : onglet **Actions** > **Mise à jour mensuelle** > **Run workflow**.

```sh
node scripts/build_open.mjs --out public              # tout régénérer
node scripts/build_open.mjs --only fruits,sports      # tester quelques sujets
```
