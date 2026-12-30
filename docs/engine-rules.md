# Costs, always-true text, gained keywords, "cannot", "treat as"

Moved from CLAUDE.md.

  **Costs** (`src/engine/costs.ts` `readCosts()` ↔ `canPay()` / `use()` / `stepCost()` in engine.ts): what stands before the "→" becomes `Cost[]`.
  Start every ability and event with `use()`: plain costs (`payNow()`: exhaust, counters, fixed resources) are charged at once, the rest is a
  `steps` job with `cost: true` on top of the effect (`cards` = pick cards that fit a `Match`, `or`, `if`, "up to N", X, `do` = effect steps).
  `shareBill()` hands what was paid to the effect's ctx by `Ctx.bill`: `paid` {n, cards} (= "X", "for each … this way" → "thing paid" in `paidBody()`),
  `that`, `picks`, `milled`. `payFor()` picks cards for an event's printed cost and keeps what its "→" cost needs; resource types are checked by
  `pays()`. "Take N damage" can't be paid with a tough status card, "deal N damage to" can (FFG). Unread costs are a "First: …" manual prompt.
  **Printed oddly** (R11): `Ability.when` (`Gain[]`: "If / While …, this card gains: "…"", checked by `holds()`; `inHand` abilities act from the hand),
  `Parsed.gives` (abilities given to each minion / each encounter card without a Preparation; read with `given()`), `must` = Forced Action
  (`forcedLeft()`: whatever is still payable is used by `stepTurnEnd()` before the player phase ends, FFG rule), `first` = first player only,
  `villain` = "When Revealed (Norman Osborn)". "Preparation" abilities run from the `prepare` step during your attack (`prepBody()`, `PowerJob.shut` / `prepared`).
  Cards played from hand are announced by `arrived()`, after the player chose what they attach to.
  **Always-true text** (R12–R14; `src/engine/constants.ts` `readConstant()` → `Parsed.mods` / `Parsed.rules`; unread halves stay in `notes`): conditions are
  `Cond` (`readCond()` ↔ `standing()`), "for each …" / "X is …" are checked against `COUNTS` and counted by `tally()`: a new wording goes in both.
  `stat()` / `handSize()` / `allyLimit()` add `bonusOf()` (every card in play; `Mod.who` = hero, attached, self, villain, a name, or `each`). Situations ("while
  attacking …", "if undefended") come from the attack going on (`aim()`). `rulesProblem()` = Play only if / Max 1 per … (`g.plays` = cards played this round);
  "Max 1 per ally" is in `attachTargets(…, uid)`. Always pay with `costOf()` + `payFor()` + `spend(…, paidFor)`, and use `resourcesOf(g, uid, paidFor)` for what a
  card generates, `printedRes()` for its icons. `covers()` checks Requirement types. `tolls()` = "as an additional cost to attack / change form". The ally
  limit is checked in `checkState()` only.
  **Gained keywords and traits** (R15; `readGrant()` / `cutGrant()` in constants.ts → `Parsed.grants` ↔ `kw()`, `grantedTraits()`, `icons()`): `Grant.who` like `Mod.who`, or `card`
  = encounter cards while they are revealed ("each Tech attachment gains surge"). Special names in `Grant.kw`: `basic:piercing` (basic attacks), `arrow:ranged` (attacks from Arrow cards),
  `against:overkill` / `against:plus` / `against:blunt` (attacks aimed at it, `gainsOn()`), `lose:ranged`, `icon:acc|haz|cri|amp`. `per` = retaliate X, `copy` = somebody else's keywords / traits.
  Always count icons with `icons()`, never `card.ic`. Teamwork (`Parsed.team`) activates only the new minion, from `entered()` (Rules Reference 1.6). `firstSurge` uses `g.shown`.
  **"Cannot"** (R16; `readBan()` in constants.ts → `Rule` `no` {act, who, by, at, if} ↔ `banned(g, act, uid, ctx, at)`, `stopped()` = the same with a log line): asked in `damage()`,
  `removeThreat()`, `readyCard()`, `discard()` (`sure` = the game takes it away), `falls()`, `setStatus()`, `cancel`, `stepActivate()`, `attackTargets()` / `thwartTargets()` (pass the ally as `by`),
  `cannotBasic()`, `cannotFlip()`, `playProblem()`. `by` = where it comes from (thwart, player cards, everybody but Cable…), `at` = what the attack / defense is aimed at. `most` = damage
  limit per attack or in total; `allyMustDefend` → `must` on the defend prompt. New conditions: `present`, `alive`, `not` ("unless").
  **"Treat as", reductions, ignoring** (R17; `readTreat()` in constants.ts → `Rule` `less` / `ignore` / `blank` / `turn` / `allRes` / `extraRes` ↔ `rulesAbout()` in engine.ts): `reduced()` runs in `damage()`
  before tough (needs `ctx.how`: attack / cons; once per attack), `ignores(g, uid, 'guard'|'patrol'|'cri'|'retaliate', basic)`. `turnSides()` (start of `checkState()`) keeps `Inst.as` (ally ↔ minion while Beguiled / Mind Control
  is on it; no triggers needed when it leaves) and `Inst.blank`. So never use `card(x.code)` / `parse(card(x.code))` for a card in play: use `face(x)` / `C()` and `textOf(x)` / `P()`. `attachAlly` = "Attach to the ally with the highest cost".
  Restricted (2 cards) and player side schemes (1, or 2 with 3–4 players) are limits now: `tooRestricted()` / `tooManySchemes()` reuse the `allyLimit` prompt with `options`.
- "Limit twice per round/phase": `Ability.times`; `usedUp()` counts that key in `Inst.used`.
