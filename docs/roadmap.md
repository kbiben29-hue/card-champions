# Card automation background and later steps

Moved from CLAUDE.md.

## Card automation so far
   Being *read* isn't the same as *working*: some triggers never fire and most constant text
   (`Parsed.notes`) is ignored, all without a manual prompt. That is what the shared rules (R1–R17, all done) were for.
   `npm run sim -- 120 --why` lists the unread text players actually hit, most first. Already there:
   "When X attacks" abilities now run as steps during the activation (`attackPlus`, choices, discard after
   attack); "Special" abilities (with their italic labels, e.g. The Hood's Foul Play) resolve via `special`;
   coloured costs inside choices via `spendRes`. Also: `fallback()` in text.ts (tidy qualifiers, split "A and
   B", "each player …s", "the player who defeated …"), `cardFilter()` for deck searches, `deckUntil`, `later`
   ("at the end of the phase/round"), `branch` (resource / form / pick-a-row lists), `fdBoost` (facedown
   boost cards for the next activation), `{expr}` numbers ("equal to your ATK", "where X is …"). Engine steps added: encounter searches (`encSearch`), drones (facedown 1/1/1
   minions), "if X is (not) in play", "(N instead if …)" yes/no, "for each …" counts (`countOf`),
   look-at-top-N, counters on named cards, shield, win… Next: the long tail from the coverage script
   (scenario-specific: Kang, Hood, Loki, Mojo, missions; resource-colour conditions).

## Later steps
Rechecked Dec 2026: hero special decks and alt forms are done, movement and effects are in (`fx.tsx`, `show.tsx`).
Several villains at once, wrong sets and scenario checks are now jobs F1-F5 in CARD-TODO.md. Still open, not started
until Kris asks:
1. A play-through on a real iPhone, upright and sideways (tests don't see the screen).
2. Coach / guided first game, like Holodeck and Argaia (today: tips the first time something happens).
3. Campaign modes (nothing carries over between games yet); Fear No Evil underling choice.
4. Competitive mode: "the enemy team chooses" searches, leader basic cards from Choosing Sides / Now It's
   Personal, the equal-phases tie rule, 2v2 teams.
