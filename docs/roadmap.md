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
1. More card text read automatically (sim reports manual prompts): "for each …", "deal damage equal to",
   "it gets +N DEF for that defense", player-side "Search the encounter deck …", resource-colour conditions
   (track which resources paid), hero alt forms (Ironheart upgrades, SP//dr),
   hero special decks (Invocation, Weather, Labor/Gift, Sense, Ninja).
2. Scenario special rules: multi-villain scenarios (Wrecking Crew, Sinister Six, Mansion Attack, Horsemen,
   Tower Defense), Kang, Fear No Evil underlings (not listed yet), campaign modes.
3. Competitive mode: "the enemy team chooses" searches (now automatic/manual), leader basic cards from
   Choosing Sides / Now It's Personal, the equal-phases tie rule, 2v2 teams.
4. Tutorial / coach like Holodeck and Argaia; card motion like Earthborne's `motion.ts`.
