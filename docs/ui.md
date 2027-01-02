# Decks, new-game wizard, UI, layouts, online play

Moved from CLAUDE.md.

- `src/engine/decks.ts` — starter decks (hero kit + aspect + basic, 40 cards from owned packs),
  MarvelCDB import (`fromMarvelCdb`, public API `/api/public/decklist|deck/<id>`).
- `src/engine/autoplay.ts` — a simple autoplayer for tests and `npm run sim` (not an opponent).
- New-game wizard (`Screens.tsx`): 1 How to play (solo · two-handed solo · co-op on one device or online ·
  1 v 1 on one device or online; "New to Marvel Champions?" rules) → 2 Decks (seat tabs; every official
  precon `PRECONS`/`preconDeck()` as a gallery with aspect/owned filters, or upload a MarvelCDB link) →
  3 Villain (grid of every expansion → its scenarios, or search; 1 v 1: the two leaders) → 4 Ready
  (Standard/Expert, modular sets). Collection (📦) dims unowned packs. Online co-op: host + 1 friend in area 0.
- Precons: `src/data/precons.json` (built by `scripts/build-data.mjs`): each hero box prints its 40-card deck
  as one numbered run after the hero (stops at a gap or the next hero; hero-special decks left out); the
  core set's five come from MarvelCDB's starter decklists 1–5 (`data/core-precons.json`).
- Rules in context (`src/ui/rules.ts`, our own wording after the Rules Reference): `RULES` glossary (the 📖
  Rules panel, searchable), `rulesForText()` (rules for keywords on the card in the viewer),
  `ruleForPrompt()` (📖 note on prompts), `tipForLog()` (one-time tips the first time something happens;
  "No more tips" → localStorage `champions.tips`).
- Look: comic lettering — Bangers for titles and every button (black-outlined caption boxes with hard
  shadows), POW starburst (`clip-path`) for each screen's main action (`button.primary`), Comic Neue text.
- Solo / team-up / phones / upright screens use the **tabletop** (`.board.tabletop`, like Earthborne Rangers,
  Kris's favourite layout): a normal responsive page (no scaled stage; `--cw` card width from the screen),
  villain + schemes + piles at the top, an inked dashed "Engaged with …" zone, your mat (name chip, HP/THW/
  ATK/DEF stat chips, identity, in-play reach, piles), and the hand docked at the bottom with action pills
  (`.handbar`); prompts float bottom-right above it. Cards sit at small random tilts. The scaled
  comic-page grid below is only the 1 v 1 console on iPads/computers held sideways.
- Menus show hero portraits cropped from card art (`Face` in `Screens.tsx`), no emoji.
- The comic page (`.felt.page` CSS grid of `.cpanel` sections on white paper gutters, each with a
  `Caption` box, flat colour + Ben-Day halftone dots; the villain is the splash panel with speed lines):
  villain · scheme · encounter / minions (· team) / hero · in play · your deck / hand. Landscape grid,
  `.pocket` (phones sideways: villain row, your row, hand) and `.portrait` (upright: two columns, stacked).
  The hand fans with CSS container units so every card fits (`--n`, `--cw`).
- Screen sizes (`App.tsx useFit`): upright screens (`portrait`) get a 1080-wide stage (640 on phones); phones (coarse pointer, short side < 600) get a 960-wide stage and the
  `.pocket` CSS (compact cards, full-screen viewer/log sheets, 1 v 1 uses the table + enemy strip instead of
  the console); tablets/computers get 1440 wide, `.tall` bigger cards when the stage is ≥ 960 high (iPad).
  The stage sits inside the safe area (notch / home bar).
- `src/ui/` — `Board.tsx` (both layouts, drag & drop with window-level pointer listeners — `onDown`/`drop`,
  character effects from `src/ui/fx.tsx`: `HERO_FX` per hero set (land / hit effect, arrival, colours, sound
  word — Hulk smash, Cyclops red beam, Spider-Man webs, fliers swoop from the deck, Strange's sigil,
  Wolverine's claws, Nightcrawler's BAMF…), played when a card lands and when your hero hurts an enemy or
  thwarts; `?fxdemo` / `?fxdemo=hit` shows them all; `src/ui/show.tsx`: the villain intro splash (once
  per game), `BigBanner` phase/attack banners, floating damage/threat/heal numbers and K.O., the attacker's
  lunge + red edge flash, identity flip, new-stage flash, `GameOver` victory/defeat splash; on/off in the Rules panel (localStorage `champions.fx`), tap → `Viewer` with actions and
  table tools, `PromptBox`, `Reference` rules card, log), `Screens.tsx` (home, new game: heroes, aspects,
  deck import, collection, villain + modular + expert, Civil War leaders, join), `Card.tsx` (pictures with
  fallback text cards, rules text with icons), `styles.css`.
- `src/App.tsx` — 1440-wide stage scaled to fit (height follows the screen's shape: 800–1080), autosave
  (`champions.save.v1`), undo, hot-seat hand-off cover between competitive teams, online host/guest.
- `src/ui/pullRefresh.ts` — pull down from the top of the screen to reload (iPhone/iPad; the browser's own is
  off via `overscroll-behavior: none`). Never starts on cards (`touch-action: none`), inputs, during a drag, or
  inside a scrolled-down list. Autosave brings the table back.
- `src/ui/swipeClose.ts` — swipe right on a big window (card viewer, piles, rules, log, collection, "Your move") to
  close it; it presses the window's own close button. New window → add a line to `WINDOWS` there.
- `src/net/` — PeerJS online play copied from Argaia (`champions-<code>` peer ids; `?net=local` for tabs).

## Tutorial ("Learn to play")

- Home → `Learn` (`Screens.tsx`): the chapter list, plus "Go on" if a practice game is saved. A lesson is a normal `Session` with `chapter` set
  (`App.tsx`); it saves to `champions.lesson.v1`, never to `champions.save.v1`.
- `src/ui/chapters.ts`: `CHAPTERS`, `practiceGame()` (Spider-Man's precon vs Rhino, fixed seed, then the chapter's `setup`), `lessonAt()` (which step
  it is now), `stepBefore()` (the Back button), the saved place (`champions.lesson.place`, by step key: never rename a key, never use `over`), and
  finished chapters (`champions.chapters`; not for a chapter marked `unfinished`).
- `src/ui/lesson.ts`: `LessonStep` and chapter 1. A step has `next` (an explanation) or `done` (waits for the player). `back` returns to an earlier step
  after Undo: every step that needs something done first has one. `stackHand()` / `onTop()` stack the decks;
  `firstTurnSetup()` also puts 1 threat on the main scheme, so there is something to thwart. The action buttons have `data-act` (flip, attack, thwart, recover, ability) to point at.
- `src/ui/villainTurn.ts`: chapter 2. Its `setup` plays the first turn with `apply()` and stacks the encounter deck too. `[data-pile="encDiscard"]` points at the encounter discard pile.
- `src/ui/changeForm.ts`: chapter 3. Its `setup` plays round 1, then deals the hand for round 2 and sets Peter's damage to exactly what resting and Aunt May heal.
- `src/ui/cardKinds.ts`: chapter 4. `TODO` lists what there is to do in order; `undone(key)` is every step's `back`, so a new step only needs a line there. Its hand is used up exactly.
- `src/ui/allies.ts`: chapter 5, same shape. Its `setup` plays two rounds, in which Mockingbird attacks down to 1 hit point. The `limit` step only shows if Black Cat is played as a fourth ally.
- `src/ui/statuses.ts`: chapter 6, same shape. Its `setup` plays two rounds (I'm Tough, Stampede), so Rhino starts tough and Spider-Man stunned. The `charge` step only shows if Rhino wasn't stunned. The kick is last in hand, or it would pay for Mockingbird.
- `src/ui/sideTrouble.ts`: chapter 7, same shape. Its `setup` plays two rounds (Peter, then Spider-Man) that bring Breakin' & Takin', a Hydra Mercenary and Crowd Control. A step's `aim` is what gets the ring while the player picks a target. Sideways, the `choose` step (and chapter 8's `kick`) hides the question's tray (`.lesson.at-choose` in `styles.css`): it would lie over the card to tap.
- `src/ui/surprises.ts`: chapter 8, same shape. Its `setup` plays two rounds (suit, horn), then leaves exactly six cards in the deck, so it is empty in round 4 and Avengers Mansion reshuffles it. That shuffle and Shadow of the Past's are random: the chapter's seed was picked so that the kick isn't robbed and the harder answer to Eviction Notice can be survived (try others if the steps change). `help` (any question nobody planned) and `early` (Vulture a round early) only show off the main path.
- `src/ui/winLose.ts`: chapter 9 (step 10 of the list), same shape. Its `setup` plays two rounds, then sets 4 hit points, 5 threat and Rhino I at 2. Rhino II's arrival shuffles his deck (six cards left in it), so the seed was picked: boost 2, then a Hydra Bomber, and not defending or taking his damage really loses. `free` only shows off the main path, and waits there after a defeat.
- The end of the game in a lesson: `GameOver` gets "Go on" after a win (the last steps come on the table, `endSeen` in `Board.tsx`) and "Take that back" after a defeat (undo). A win ticks the chapter off. The "Low on health" hint stays quiet in a lesson.
- `src/ui/aroundApp.ts`: chapter 10 (step 11 of the list), same shape. Steps about a window wait for `ui.seen`: what `Board.tsx` noted as opened since the step began (card, hand, pile, log, rules, undo). It is emptied at every step and not saved, so no `back` may rest on it alone. The top bar buttons have `data-tool` (menu, undo, rules, log), your discard pile `[data-pile="discard"]`. Nick Fury is its card done by hand: if the engine learns to discard him at the end of the round, the chapter needs another one (its test says so).
- `src/ui/firstGame.ts`: the guided New game (step 12 of the list), not in `CHAPTERS`. `NewGame` with `guide` shows `GameGuide` (`spotlight.tsx`), which runs the same kind of steps on what the wizard shows (`Wiz`) instead of a game. Its place isn't saved.
  With `guide` the wizard puts the good first heroes and villains on top (`.first-picks`), only goes on with Solo, and has “Next” on the left. Starting the game ticks it off (`first-game`). Tests: `firstGame.test.ts`.
- `src/ui/spotlight.tsx`: `Caption` is the ring and the caption, shared by `Lesson` and `GameGuide`. `Lesson` rings the target and puts the caption beside it; the main button is first, on the left. Touches go through the dimmed part.
  A new window must be added to the `body:has(…) .lesson` rule in `styles.css`, so the caption makes way for it.
- In `Board.tsx`: during a lesson one-time tips stay quiet, the intro splash comes first, and an open question waits while a `next` step explains something.
- `src/ui/lesson.test.ts` plays each chapter: a new step needs its move in `follow()` and its numbers in "what each step says is true".
- Sideways phones: the defend buttons are smaller (`@media (max-height: 500px)` at the end of `styles.css`), so "Don't defend" fits above the hand with an ally in play, beside the caption; with four or more answers they stand two beside each other.
- Over the ally limit, the question shows the allies as cards to tap (it lies over the ones on the table on a sideways phone).
- `src/ui/coach.ts` (step 13): `adviceFor(g, p)` gives one suggested move, its reason, and what to ring (`uids`, `act` = a button's `data-act`, `end` = End turn). It tries every
  move on a copy (`trial()`, questions answered by `worth()`), so a suggestion is always allowed and its numbers are what really happens. `unseen()` puts hidden cards in a fixed
  order first: never skip it, or the coach gives secrets away; a Drone is never named. Order in `turn()`: win, main scheme, hit points, minions, side schemes and threat, cards (`value()` minus what pays for
  them), the villain, change form or end the turn. `question()` does mulligan, defend, ally limit, targets and choices, and says "Your call" when nothing is clearly better. Nothing for a card done by hand.
  The numbers were tuned on 300 Rhino games: followed blindly it wins about 6% (`autoplay.ts`: none), so it teaches priorities but is no expert.
  `Board.tsx`: `CoachBox` stands on the hand bar, or under the question; "Coach" in the top bar (`champions.coach`) switches it. Off in a normal game until switched on, on after a lesson ("Keep playing")
  and after the guided New game. Silent during lessons, online and in 1 v 1. Tests: `coach.test.ts`.
