# Marvel Champions: tutorial to do

**Goal:** someone who has never played can learn the whole game inside the app, by doing it, on an iPhone.

**Kris:** say **"next Marvel tutorial"**. One step per chat.

**Claude:** do only the first unticked step here (not `CARD-TODO.md`), then stop.

1. Read the step, CLAUDE.md and the lines of `docs/ui.md` the step touches. Code here: `Home` in `src/ui/Screens.tsx`, `src/App.tsx` (saves, undo), `src/ui/Board.tsx`,
   `src/ui/rules.ts` (rules in our own words, one-time tips), `newGame()` in `src/engine/engine.ts`. Search the big files, don't read them whole.
2. The model is the tutorial of `kbiben29-hue/earthborne-rangers` (public, clone it read-only): `src/ui/chapters.ts`, `lesson.ts`, `spotlight.tsx`, `coach.ts`,
   `lesson.test.ts`, and the lesson lines of its `docs/ui.md`. Copy the way it works, not its look: here it is comic captions and POW buttons. After step 1, copy from this repo instead.
3. Teach by doing: point at one thing, two or three short sentences in our own words, then let the player make the move. Kris plays his own cards: never play them for him.
   Check each rule and number against the engine and the card before writing it down. No rulebook text copied into the repo.
4. Stack the decks on the UI side, after `newGame()` with a fixed seed. The engine stays untouched and DOM-free. Use only cards that need nothing done by hand.
5. Kris plays left-handed on an iPhone: keep Next and the thing to tap easy to reach with the left thumb, never cover what is being explained, stay out of the notch.
   Show choices as cards, not text buttons. Look at every new step at 430×932 and 932×430.
6. Each chapter gets a test that plays it start to end through the engine and checks what its steps say. Then `npm run typecheck`, `npm test`, `npm run build`.
7. In the same commit: tick the step with the date, update "Where it stands" and `docs/ui.md`, push to main. Then give Kris the play link
   (https://kbiben29-hue.github.io/card-champions/) and the name of the next step. No Mac or Windows builds.

**Where it stands (2027-01-01):** the lesson machine works (`src/ui/lesson.ts`, `chapters.ts`, `spotlight.tsx`; how it fits together: "Tutorial" in `docs/ui.md`).
Chapter 1, "Your first turn", is done (16 steps), and so is chapter 2, "The villain's turn" (12 steps, `src/ui/villainTurn.ts`): it starts after the kick and the thwart, and ends in
round 3 as Peter Parker. Chapter 3, "Hero or alter-ego", is done too (16 steps, `src/ui/changeForm.ts`): recover, Peter's own resource, Aunt May, the threat it costs, For Justice!.
Chapter 4, "Kinds of cards", is done (17 steps, `src/ui/cardKinds.ts`): Energy, Black Cat, Surveillance Team, Web-Shooter, Tenacity, Backflip; action, response, interrupt; the fist and wild symbols.
Chapter 5, "Allies", is done (13 steps, one only if a fourth ally comes too early, `src/ui/allies.ts`): attack and thwart with an ally, what it costs them, the limit of three, a worn-out ally's last punch, blocking.
Chapter 6, "Stunned, confused, tough", is done (15 steps, one only if Mockingbird isn't played, `src/ui/statuses.ts`): use up a stun with the free attack, tough with a small hit, a stunned Rhino, confusion with the free thwart.
Chapter 7, "Minions and side schemes", is done (17 steps, `src/ui/sideTrouble.ts`): Spider-Tracer and Haymaker on a guard, crisis, hazard (two cards come), acceleration, a Hydra Bomber's choice, Jessica Jones clears a scheme of the player's choice.
Chapter 8, "Nasty surprises", is done (22 steps, two only off the main path, `src/ui/surprises.ts`): the horn and the suit, a treachery that surges, Eviction Notice, an empty deck, Vulture and Highway Robbery.
Chapter 9, "Winning and losing", is done (17 steps, one only off the main path, `src/ui/winLose.ts`): both dangers, Rhino II, defend or lose, a choice between damage and threat, the last kick. A win in a lesson has "Go on", a defeat "Take that back".
Chapter 10, "Getting around the app", is done (20 steps, one only off the main path, `src/ui/aroundApp.ts`): read a card, a pile, the log, Rules, Ask, Undo, drag to play, hide a question, "Your move!", table tools, leaving and coming back. Steps can wait for a window to be opened (`ui.seen`).
Step 12, "Your first real game", is done (13 steps, `src/ui/firstGame.ts`): a guided New game over the wizard, started from the chapter list or chapter 10's last caption. It says what the four aspects are good at, Standard or Expert, modular sets. It ends when the real game starts, so the coach (step 13) can take over there.
Step 13, the coach, is done (`src/ui/coach.ts`, "Coach" in the top bar): one suggested move with its reason, ringed on the table; on after the lessons and the guided New game. It knows the priorities but is no expert (it wins few games by itself).
For a new chapter in its own file, copy the shape of `surprises.ts` or `winLose.ts` (`setup` makes the earlier moves with `apply()`, `stackHand()` deals the hand, and one `TODO` list gives every step its `done` and `back`) and of its tests.
Already said: a status card stays until used, one of each kind, tough stops one hit but not a stun, an ally stays on the table and fights beside you, can act the turn it arrives, is ready again after your turn, takes all the damage when it blocks (the rest is lost, unless "overkill"), uses counters, "Forced" always happens, a card is paid with other cards, some cards work only for Peter or only for the hero, supports stay and are exhausted, a brain symbol makes For Justice! better, a minion attacks every round after the villain, guard, crisis, hazard, acceleration, defending leaves you tired in your next turn, what to deal with first, attachments, treacheries, surge, the obligation, the nemesis, an empty deck (an extra encounter card) and Rhino's empty deck (1 more threat every round), villain stages (leftover damage is lost), both ways to lose, counting before ending a turn, Expert is stages II and III, main schemes with more stages.
Peter's resource and Spider-Sense show as "Resource ability" and "Interrupt ability" in the bar. For Justice! asks what paid for it: it needs a step that points at the question.
Nick Fury (01084): discarding him at the end of the round is still done by hand. Chapter 10 teaches table tools with exactly that; keep him out of the others. Mockingbird stuns Rhino when she arrives (chapter 5 uses that in `setup`, unseen).
Keep cards that interrupt (Backflip, Emergency, Great Responsibility, Enhanced Spider-Sense) out of stacked hands and draws, or they open an extra question (chapter 4 draws Backflip on purpose).
The game always picks the payment itself, so the lesson says so. It takes resource cards first: play the card that needs one before the cheap ones. Then it goes by hand order: put a card that must be kept last.
Check that each encounter card does what it prints before building on it (step 7 found two of Rhino's that didn't). Spider-Sense draws a card whenever Rhino attacks: count it when stacking draws. `npm run typecheck` reports 46 old errors in `src/engine`: only new ones matter.
With only one enemy or scheme to pick, “Attack” and “Thwart” happen at once: don't say "then Rhino".
When a step makes the player pick a target, give it an `aim` (what to point at while picking).
Sideways on a phone Rhino is scrolled away: never say "drag it onto Rhino", and keep captions to three lines.

**The practice game:** Spider-Man (his core starter deck) against Rhino, standard, unless a chapter names another hero.

## Part 1: the first game

- [x] **1. The lesson machine.** (done 2026-12-30) Bring over the spotlight, the lesson card and the chapter list. "Learn to play" on Home, with a Spider-Man picture. A lesson has its own save, so a game in
  progress is safe; the place is saved by step key. One-time tips stay quiet during a lesson. Undo, reload and leaving part way must all work. Try it with a short opening
  only: the goal, the villain, the main scheme, your identity, your hand.
- [x] **2. Chapter: your first turn.** (done 2026-12-30) Finish chapter 1: change to hero form, pay for a card with other cards, attack, thwart, end the turn, discard and draw back up.
- [x] **3. Chapter: the villain's turn.** (done 2026-12-30) Threat goes up, Rhino attacks, defend or take it, the boost card, the encounter card. Then the same phase in alter-ego form, where he schemes instead.
- [x] **4. Chapter: hero or alter-ego.** (done 2026-12-30) When to flip, recovering, alter-ego cards, the bigger hand, and what it costs you in threat.

## Part 2: your cards

- [x] **5. Chapter: kinds of cards.** (done 2026-12-31) Events, upgrades, supports, allies and resources; the coloured resources and cards that want one; actions, interrupts and responses, and when each can be used.
- [x] **6. Chapter: allies.** (done 2026-12-31) Attack and thwart with them, the damage they take for it, blocking with an ally, the limit of three.
- [x] **7. Chapter: stunned, confused and tough.** (done 2026-12-31) On you and on the villain, and how each is used up.

## Part 3: the villain's cards

- [x] **8. Chapter: minions and side schemes.** (done 2026-12-31) Engaged minions, guard, the crisis, hazard and acceleration icons, and choosing what to deal with first.
- [x] **9. Chapter: nasty surprises.** (done 2026-12-31) Treacheries, attachments, surge, your obligation, your nemesis, an empty deck.
- [x] **10. Chapter: winning and losing.** (done 2026-12-31) Rhino's next stage, finishing him, the ways it goes wrong (no hit points left, the last main scheme completes) and how close each one is on the table.
  Check the exact list against the engine first.

## Part 4: ready for real games

- [x] **11. Chapter: getting around the app.** (done 2027-01-01) Hold or tap a card to read it, drag to play, swipe back to close, piles, the log, Rules, Ask, table tools for a card done by hand, Undo.
- [x] **12. Your first real game.** (done 2027-01-01) A guided New game: ways to play, a few easy heroes and villains to tap first, what the four aspects are good at, Standard or Expert, modular sets.
- [x] **13. A coach.** (done 2027-01-01) After the lessons, and for any solo game if switched on: one suggested move with the reason (a danger of losing first, then threat, minions, the villain). Never played for you.
  Test that the suggestion is always allowed. `autoplay.ts` is too weak to copy its choices.
- [ ] **14. "What is this?" on any card.** From a card's window: its keywords, icons and numbers in plain words, with a link to the chapter. Build on `rulesForText()`.

## Part 5: extras

- [ ] **15. Chapter: more than one hero.** Two-handed and team-up: turn order, the first player, helping each other, what grows with the number of players.
- [ ] **16. Chapter: 1 v 1 (Civil War).** The leaders, the round, Choosing Sides, how to win. On its own table layout.
- [ ] **17. Last read-through.** Play it all as a beginner on iPhone and iPad: same words everywhere, nothing repeated, nothing too long.
