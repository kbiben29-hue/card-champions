# CLAUDE.md

Card Champions is an unofficial browser table for **Marvel Champions: The Card Game** (Fantasy Flight Games).
Sibling of Argaia (kbiben29-hue/Argaia), Earthborne Rangers, Afterlife and Holodeck; same tooling
(Vite + React + TypeScript, Pages + Tauri release workflow). Kris plays on iPhone and iPad.

Layouts (Kris's request): **solo / team-up = the Earthborne Rangers table** (villain and schemes across the
top, your minions, your hero mat, fanned hand; drag cards from hand; tray prompts), **hero vs hero (Civil War
competitive) = the Argaia console** (table left, side column with status / prompt / viewer / log on the right,
other team's area across the top).

## Commands

```bash
npm run dev     # Vite app on :5173
npm test        # tsx --test src/**/*.test.ts (node:test)
npm run sim -- 50  # autoplayer games over every scenario; prints results and manual-prompt count
npm run todo    # next card-automation job from CARD-TODO.md (see Next steps)
npm run build   # vite build (base './')
npm run data -- /path/to/marvelsdb-json-data   # rebuild src/data/cards.json + meta.json
```

## Layout

Short index. Read a docs file only when the job touches it (search inside it for the part you need).
New details about one scenario, set or feature go in docs/, with at most one index line here.

| File | Read it when changing |
| --- | --- |
| `docs/card-data.md` | card data, `data.ts`, pictures, the data scripts |
| `docs/engine.md` | `text.ts` / `constants.ts` / `engine.ts` basics, the job and prompt loop, round order, one-card specials (`known1()`), table tools |
| `docs/engine-events.md` | triggers: moments, your attacks and thwarts, enemy activations, damage / status / threat, cards, defeats |
| `docs/engine-rules.md` | costs, printed-oddly abilities, always-true text, gained keywords, "cannot", "treat as", card limits |
| `docs/heroes-1.md` | hero shared bits; special decks, Scarlet Witch, Guardians, X-Men, Ant-Man, Wasp, Daredevil, Phoenix, Vision, Shadowcat, Hercules |
| `docs/heroes-2.md` | X-23, Falcon, Ms. Marvel, She-Hulk, Nick Fury, Gambit to Nightcrawler, Ghost-Spider, Quicksilver, Nebula, War Machine, Valkyrie, Iceman, Colossus, Luke Cage, Jessica Jones, Silk, Ironheart, Domino, Magik, Spectrum, Maria Hill, Wonder Man, Spider-Ham, SP//dr |
| `docs/ui.md` | starter decks, autoplay, new-game wizard, precons, rules panel, look, layouts, `App.tsx`, saves, pull to refresh, online play |
| `docs/ask.md` | the Ask window: questions to Gemini about the table (`AskGemini.tsx`, `gemini.ts`, `snapshot.ts`) |
| `docs/roadmap.md` | picking work beyond CARD-TODO.md, or unread card text (`npm run sim -- 120 --why`) |

## Hard rules

- **No Mac / Windows builds until Kris says so** (Dec 2026): release.yml only publishes the site; don't wait for or check desktop builds.
- **Engine determinism**: no `Math.random`, `Date.now` or `new Date` in `src/engine/**`; use `g.rng`.
- **The engine is DOM-free**: no imports from `src/ui`.
- **Rules source**: the Marvel Champions Rules Reference (+ Civil War rulebook for competitive mode). Card text overrides rules.
- Every rules change gets a test in `src/engine/*.test.ts`; run `npm test` before committing.

## Next steps

0. **Card automation: work down `CARD-TODO.md`** (Kris's request; "go down the card to-do list"). Run `npm run todo`
   for the next job with just its lines, fix, test, `npm run todo -- done [R…]` to cross it off, commit. Per go, do as many jobs as is cheapest in tokens: together when they share code, one when not. Don't read
   the card data or the whole list. Order: shared rules → fixes (F1-F5) → heroes by popularity → aspect cards → villains → modular sets.
1. **Tutorial: `TUTORIAL-TODO.md`** ("next Marvel tutorial"): only that list, first unticked step, one per chat.

Notes trimmed: 2026-12-24
