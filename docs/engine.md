# Engine basics: reading text, the job loop, table tools

Moved from CLAUDE.md.

- `src/engine/text.ts` — reads card text: keywords (Guard, Toughness, Retaliate 2, Incite 1, Uses (3)…),
  constant modifiers ("Your hero gets +1 ATK"), "Attach to …", and abilities (`timing`, Hero/Alter-Ego form,
  `(attack)` tag, trigger + `window`, costs before "→", limits) whose effect sentences become `Step`s.
  Conditions "(5 instead if …)", "If X, Y", "You may X" become a quick yes/no `choose`. Anything unread
  becomes a `manual` step (shown with the table tools). `manualCount()` / `/tmp`-style coverage scripts: see
  `npm run sim` output ("manual prompts").
- `src/engine/constants.ts` — reads text that is always true (stat bonuses, who may play it, costs, resources).
- `src/engine/engine.ts` — the rules, pure: `newGame(setup)`, `apply(game, intent)` (structuredClone, never
  mutates). Jobs stack (`g.jobs`: steps, villainPhase, activate, reveal, endRound) run by `run()` until a
  `Prompt` is queued (`g.queue`: mulligan, target, choose, defend, window, manual, searchPick, allyLimit).
  Round: player phase (each player's turn; `endTurn` with optional discards) → end of player phase draw up +
  ready → villain phase (threat + acceleration, villain then minions activate per player with boost cards,
  deal 1 + hazard encounter cards, reveal in order) → end of round (Temporary, first player).
  Competitive (`mode: 'pvp'`): area 0 = Registration team (faces the Resistance leader), area 1 =
  Resistance; round = Registration player phase, Resistance player phase, both villain phases. Choosing
  Sides is revealed at setup; co-op leader games reveal the leader's side scheme.
  Trigger windows (`openWindow`): villainAttacksYou (free identity interrupts like Spider-Sense resolve by
  themselves), attackDamage (Backflip-style prevention), treachery (cancel When Revealed).
  Whole effects of a single card go in `known1()` in text.ts, after `Ability.text` is kept: rewriting `raw` would put the ⟪do …⟫ marks on screen.
  Obligations with only an Alter-Ego Action stay in front of you: their plain orders ("Search …", "Flip …") are a When Revealed, the rest is constant text.
  Looking through piles (`PileView`, Kris's request): `pileCards()` = discards any time, decks only under a `manual` prompt (`peekLimit()`: "top N cards"); taking one is a `tool` op, `Prompt.took` shuffles the deck on Done.
  Table tools (`tool` intent) fix anything by hand; the card's box stays open after each change until Done / × (Kris's request).

## Several villains at once

`Area.villains` is the row (only set by the `villainRow` setup step, so older saves have none); `Area.villain` is
whoever holds the active counter, which is what "the villain" means. `enemies()` includes the whole row; villain-phase
activations (`counter`) take the holder when they start; `nextVillain` passes it on. None leaves play alone:
`checkDefeats` wins when every one is out of hit points. Built for Four Horsemen (the other scenarios: F6-F8).
