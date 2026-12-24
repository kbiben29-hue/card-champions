# Card data and pictures

Moved from CLAUDE.md.

- `src/data/cards.json`, `meta.json` — compact MarvelCDB card data (all packs), built by
  `scripts/build-data.mjs` from github.com/zzorba/marvelsdb-json-data; `.github/workflows/update-cards.yml`
  refreshes it every Monday. Reprints (`duplicate_of`) carry the original's fields and picture (`img`).
- `src/data/data.ts` — typed access; `heroes()` (identity sides, kit, obligation, nemesis set),
  `scenarios()` read from each main scheme 1A's Contents text (villain stages for standard/expert, scheme
  deck, story sets, recommended modular sets) plus the Civil War / Synthezoid Smackdown leaders (with their
  Registration/Resistance scheme decks). Pictures: `https://marvelcdb.com/bundles/cards/<code>.png|jpg`.
  MarvelCDB lacks ~400 pictures (many villain/scheme a/b sides): `scripts/check-images.mjs` (weekly, in
  update-cards.yml) writes `src/data/images.json` {missing, jpg}; `imageUrls()` asks for the right file first,
  `CardImg` retries twice on errors, missing ones get a comic-styled `TextCard`, and menus use
  `pictureOf()` / `scenarioPicture()` to pick a card from the set that has a picture. Second source:
  `scripts/fetch-missing-images.mjs` downloads missing ones into `public/cards/<code>.jpg` (served by the game,
  listed in images.json → local) from FFG's CDN (`lcgcdn.s3.amazonaws.com/mc/MC<product>en_<n><side>.jpg`, old
  packs; prefix → product map `FFG`) and Hall of Heroes pack pages (scans named by code; slug map `HOH`), shrunk
  to 560px. ~160 still have none (Mad Titan's Shadow a/b sides, Age of Apocalypse, Elektra, Iron Fist…).
