# Triggers: moments, attacks, activations, damage, cards, defeats

Moved from CLAUDE.md.

  **Moments** (`momentOf()` in text.ts ↔ `emit()` / `stepEvent()` in engine.ts): phases, rounds, turns, changing form,
  recovering, defending, damage, threat. `momentOf` reads a trigger into a `Moment`; `emit(g, { on, … })` pushes an `event` job: forced
  abilities first, then each player's (free ones from play just happen, the rest are offered, cards in hand too). New
  triggers: add the moment to both; the to-do checker follows `momentOf` by itself.
  **Your attacks and thwarts** (`powerMoment()` / `powerBody()` in text.ts ↔ `stepPower()` / `resolve()` in engine.ts): every basic
  attack / thwart and every "(attack)" / "(thwart)" event or ability is one `power` job: stun / confuse → `using` ("when you attack") →
  damage (`hitFoe`: piercing, overkill) → retaliate → `used` ("after you attack") → `powerEnd` steps → consequential damage. Defending
  announces the same two with act `defend`. Events with a label also announce `playing` / `playedEvent`. `powerBody()` rewrites "+2 ATK for
  that attack", "that attack deals 1 additional damage"… into `⟪plus n⟫` marks (step `powerPlus`, this use only); what it can't read stays by
  hand (`⟪hand⟫`). `current(g)` is the innermost attack going on; `Ctx.foe` is "that enemy" for responses. `g.paid` = resources last spent.
  **Enemy activations** (`foeMoment()` / `foeBody()` in text.ts ↔ `stepActivate()` in engine.ts): `foeWould` ("would attack": `switchTo`, `cancelAttack`)
  → `foeActs` ("when … attacks / schemes / activates") → boost cards dealt → `villainAttacksYou` window → defenders → each boost card one by one:
  `boosting` (`cancelBoost`) / `boosted` → `attackDamage` window, then `hurting` ("would take damage from an attack") → damage → `foeActed`, `hurt`.
  In these events `attacker` is the enemy ("that enemy") and `card` the character hit ("that character"); `attackJob(g)` is the activation to change.
  Your own attacks announce `hurting` / `hurt` for enemies too (`aboutToHit()`; `PowerJob.less` / `cap` change the damage). "Attacks you" is also
  true when an ally defends (FFG ruling); "damages you" is not. `foeBody()` writes `⟪do {step}⟫` marks; if any is left unread, the printed text is read instead.
  **Damage, status, threat** (`damageMoment()` / `threatMoment()` / `damageBody()` in text.ts): damage from *any* source announces `hurting` / `hurt`.
  Steps announce it in `dmg`; anything else that hurts (retaliate, overkill, consequential) must go through `strike()`, never bare `damage()`.
  `soften()` is the one place that prevents / caps / adds damage (`prevent` with a negative n adds). Also `soak` (counters instead), `absorb` (this card
  takes it), `ifHere` (N threat / damage here), `allBut`, `lose`. "Place it here instead … discard at N" is `ARMOUR` (in `damage()`), not a moment.
  `setStatus()` announces `statusing` (instead) / `statusOn`; remove tough with `dropTough()` (`toughOff`). `placeThreat()` queues a `place` job when a card
  cares (`threatening`, `lessThreat`), then `threatened`; `removeThreat()` → `lifted`; `checkState()` → `completing` before the main scheme is completed.
  **Cards** (`cardMoment()` / `cardBody()` in text.ts ↔ `cardFits()` / `isWhat()` in engine.ts): `enters`, `played`, `playingAny` (`cancelPlay`), `engages`,
  `revealing` (`cancel`, with `discard` the card is thrown away) / `revealed`, `surging`, `dealing` (`cancelDeal`) / `dealtTo`, `inHand`, `milled`, `spent`,
  `countUp` / `countOut`, `accel`, `attachedTo`, `readying` / `readied`, `encReset` / `deckReset`, `abUsed` (by name: `Ability.name`, "Magnetic Pull").
  `Moment.what` is the kind of card ("aerial event"). Announce with `tell()` (silent during setup). Always use the helpers: `entered()` after putting
  anything into play, `bump()` for counters, `readyCard()` to ready, `dealTo()`, `spend(…, paidFor)`; spent cards react from `run()`, before what they paid for.
  **Defeats** (`defeatMoment()` / `defeatSteps()` in text.ts ↔ `falls()` / `defeated()` in engine.ts): `checkState()` finds a card
  with no hit points (or a side scheme marked `doomed`), announces `falling` ("would be defeated"; `cleared` for schemes), then
  `defeat` ("when … is defeated", still in play), then removes it and announces `fell` ("after …") and `leaves`. The last two are
  collected *before* the card goes (`witnesses()` → `announce()`). `Inst.hit` says who did it and how; pass `how` / `basic` in the
  `Ctx` of damage() / removeThreat() ("attack", "thwart", "cons"equential). `Noun` describes "you", "an ally you control",
  "attached minion"…. Villains whose "would be defeated" needs scenario rules that don't exist yet are in `LATER` (text.ts). Ends of turns are a
  `turnEnd` job. "+N DEF for that attack" is undone after the attack; `noDamage` steps wait for its result.
- `trailingGains()`: "X attacks you. … that character is stunned / that attack gains overkill": `attackGains` steps right after `enemyAttacks` / `activate` go with that attack. "Give X a tough status card. If X already has one, …" is parsed with the check first.
