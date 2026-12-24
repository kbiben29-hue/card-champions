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
  **Hero jobs, shared bits**: every discarding step sets `Ctx.milled` (deck, hand, random), so "for each … discarded this way" = `eachNum()` → `milled:<kind>` in `evalExpr()` (`kinds` = resource types, `types` = card types).
  `myMinions` = engaged with you, `eachMinion` = all in play. `ifUndefended` (boosts), `eachSpared` ("each player who was not attacked this way"; `ActivateJob.by` reports a real attack back to the
  card's steps as `ctx.attacked` / `did`), `topAttack`, `stash` / `unstash` (cards facedown on a card: zone `removed` with `host`), `dmg.thru` (ignores tough), rule `onlyRes`; `worthFor()` = what resources count for.
  Identity **Setup** abilities run from `newGame()`: `bringIn` cards start in play before the opening hand, searches wait until after the mulligans; setups with anything else
  are skipped until that hero's job. A `cost` step also works as an effect ("discard a Preparation card you control"; `mine`, `playable` on card costs). `playThat` = play an event for free,
  `again` = repeat this attack, `collect` / `swapStash` = a card from the collection facedown under this one, `noRecover` (moment `recovering`), `Inst.bonus.prey` = +ATK against one enemy, `ActivateJob.onto` = where a scheme's
  threat goes, rules `raise` (main scheme target) and `quiet` (other players' cards during your turn). Choices that exhaust your identity are hidden while it is exhausted.
  "Make the following N attacks in order" = one `power` job each (`resolve()`); `Ctx.via` = the card that let you play the event. `layScheme()` puts player side schemes in zone `side` with their threat.
  **Special decks** (`Player.special`, `SPECIAL_DECKS`; so far Doctor Strange's Invocation deck, Storm's Weather deck and Daredevil's Sense deck, next Hercules, Elektra…): zones `spDeck` / `spDiscard`, kept by `moveTo()` (its cards discard to their own
  pile, an empty deck refills itself). Step `spell` uses / discards / puts back / stashes the top card; its cost is a `res` cost with `per: 'cost of the top invocation card'`. The top card is a pile on your mat (`Pile onTap`) that offers
  the identity's actions. `Inst.acc` = acceleration tokens on a side scheme (`icons()` counts them). `hunt` + `surgeIfKill` = "X attacks the player with the fewest hit points". "If you are in alter-ego form, …" is a `branch`, never a question.
  `asIfInHand(g, p)` = cards lying faceup on something of yours that you may play as if in hand (Hawkeye's Quiver: search with `then: 'under'` stashes them); `playProblem()`, the autoplayer and the hand on screen
  (`from-tag`) all use it. `Parsed.starts` = "Enters play with N counters" (stays in play when empty, unlike `uses`); always `countersOn()`. `Player.leech` = Schadenfreude. `stashNamed` / `setAsideIn` / `moveCounter`.
  **Boost icons** (Scarlet Witch): always count them with `boostOf()` (rule `moreBoost` = The Next Evolution; `Inst.icons` = changed for this count, gone when the card is drawn again). `counting(g, uids)` announces the moment
  `counting` before a count: boost cards in `stepActivate()`, `encMill` when a later step counts icons (`COUNTS_BOOSTS`), `countThat`. Steps `recount` / `icons` / `ifBoosts` / `byBoosts` (one row per number of icons). After `encMill`, "that enemy" is
  still the target from before (`ctx.foe`), "that card" the last one discarded. `playFree` = play any card from hand for free; `lay()` is what happens once a card is paid for. Who `anyone` = friend or foe.
  **Guardians** (Star-Lord, Gamora, Drax): "When you play a card from your hand, … → reduce the cost" = step `cheaper`: a second play button on the card in hand (`cheaper()`, play intent with `cheaper: true`, `Player.cheap` while it is paid for;
  your turn only, not for interrupt / response events in windows). `asPlayer` = the player with that identity does it, whoever revealed the card. `counter.max` = "(to a maximum of N)". "If you cannot, …" after `dropAll` / a capped counter and "If no attack was made this way, …"
  after `enemyAttacks` (`plus` = +N ATK) are an `otherwise`, no question. `swapTop` = swap a card in hand with the top of your deck / discard pile. "Remove all … counters" sets `ctx.paid`.
  "You may flip to alter-ego form" on obligations is a question in hero form (`noFlip()` in the tests says no).
  **X-Men** (Storm, Cyclops): Storm's Weather deck is a `Player.special` with `open` (no order, one card always in play; `mage()` skips it): step `weather` = choose one, it trades places with the one in play. `special` on a Weather card belongs to whoever controls it, is no part of the attack
  it came from, and announces `abUsed` with label `special` (Storm's Cape). `Inst.hush` = blank until the end of the round (`blankMinion`), `bonus.vs` = ATK only while attacking that player, `thwart.among` = split one by one. `Ability.only` + `aid()` = a resource for one named ability (Ruby Quartz Visor → Optic Blast, by itself);
  `PowerMoment.ability` = "when you use your "…" ability" (`PowerJob.name`). Who `upgraded` = an enemy with an upgrade attached (`noTarget()`: can't be used without one). `opener()` = who takes the first turn (rule `firstTurn`), `keepTemp`. "Increase the damage … by 1" is a `less` of -1. "You are stunned. If you are already stunned, X" is always `statusOr`.
  **Two hero forms** (Ant-Man, Wasp): `otherForms()` = the sides an identity can change to (any to any, FFG); `Player.hero` is the hero side showing now or last, flip intent and step `flip` have `to` (a side's code,
  'giant' / 'tiny' / 'other' / 'hero' / 'alter'), `Moment.now` = "after you change to Giant hero form", "if you are in Tiny hero form" = `ifTrait`. `Player.stuck` = can't change form until that many turns ended. `split` = divide damage / threat one by one,
  then each target takes its share at once (`divides()`: Wasp's Giant basic powers ask first). `search.upTo`. "This attack deals N additional damage and gains overkill" under an `ifTrait` is added to the attack up front in `resolve()`.
  **Daredevil**: his Sense deck is a `Player.special` with `bottom` (its upgrades go under the deck when they leave play, `moveTo()`); the top card is in `asIfInHand()` while he is in hero form (step `playTop`), step `sense` = play one free / put any number into play / move them. `Num.plus` + `onIt()` = "for each upgrade attached to that enemy",
  counted per target. `cheapNext` ("the next Avenger ally played this phase costs 1 less", `g.cheapNext`; every card that says it) is used up by `notePlay()`: call it wherever a card is played. `gainedRound` = traits until the end of the round, cost act `remove` = from the game, `Moment.lastThreat` = the main scheme's last threat counts too.
  A minion's name in "X attacks you" is `named:x`, never the villain. Options of a `choose` that can't be done (nothing to discard, nobody to attach to) are hidden. Whoever uses a Hero (defense) ability becomes the target (`use()`).
  Phoenix: `bringIn.ctr` = starts in play with counters; `off:amp` grant = loses a printed icon; permanent side schemes stay without threat (`falls()`). Card text MarvelCDB lacks goes in `data/missing-text.json` (read off the picture; build-data.mjs uses it).
  **Mass forms** (Vision, Shadowcat): one upgrade with two sides that stays in play (`massOf()`; `back` in the data, build-data.mjs makes Vision's Dense side `26002b` out of `back_text`). `turnMass()` turns it (steps `mass`, `flipSelf`) and announces `changed` / `changing`
  with `Ev.mass` (it counts as changing form for card effects, not as the form change of the turn). "in X mass form": `Cond` `mass`, `ifTrait` with "x mass form" (`massSteps()` makes it so in every choice or list), `PowerMoment.mass` = the form the attack was made in. A blank one stays Permanent and stays your form.
  Moment `ignored` = guard / patrol / crisis your hero got past (`passes()`; also events that say "ignoring …"); (thwart) events are stopped by patrol. `labelOff()`: who can't attack / thwart / defend can't use such abilities. Step `pry` = discard an attachment with a printed Hero Action / Response. Rule `afflict` + `Inst.held` = "while …, you are confused".
  A name on a player's own card means that player's identity (`getsIt()`), never a villain with the same name. `playedAbility()` picks the half of Solar Beam that does something now.
  **X-23**: `split` of `heal` = divide healing between her and Honey Badger; `roundKw` = a keyword until the end of the round while a card is in play; Cybermods is special code (`discard()` and the attachment reveal).
  **Falcon**: "each icon ([star] and [boost])" = `areaIcons()` (`milled:area`; `milled:printed` = as printed), always this and not `boostOf()`, which leaves stars out. `dmg.dare` / `thwart.dare` (`dares()`) = "you may discard the top encounter card for 1 additional … for each icon", asked once the target is known, part of the same hit.
  Moment `foeGiven` = a facedown boost card was just dealt during an attack (`ActivateJob.fresh` / `given`); `encMilled` = discarded from the top of the encounter deck; `Area.milled` = the cards discarded that way last. `encTopShown()` = the top card is faceup (Board `encPile`). `dealTo(g, p, uid)` deals a given card.
  `Ability.limit: 'card'` = once per card paid for (reset in `spend()`), `Player.tireless` = defends without exhausting. A resource "for an Aerial card" is not checked against what it pays for.
  **Ms. Marvel, She-Hulk**: `tuck` / `untuck` = attach a card from your hand facedown here / take some back (George Stacy and Plot Convenience too); `ifDid` = "…, then …" (the opposite of `otherwise`); search `then: 'bottom'`; `exhaustKind` = each X support in play,
  its cards in `ctx.milled` (`surgeIfNot` `by: 'milled'`); `hushSelf` / `Inst.hush: 'phase'` = own text blank until the end of the phase; `enemyAttacks.hero` = "attacks your hero" (not in alter-ego form). A printed X (-1 in the data) on a minion / ally: "X is equal to …" becomes a `Mod` with `per` (add the count to `COUNTS` + `tally()`).
  **Nick Fury**: his suit form is a mass form by another name (`massOf()`, `turnMass()`, "stealth suit form" in `ifTrait`); who `suit` = that upgrade, cost `drain.suit`, steps `ifSuit`, `skim` (Stealth: 1 threat of the scheme going on lands there), `divert` (Eyepatch Camera, from the `place` job).
  `Ctx.lifted` = threat the thwart just removed, `Ctx.fallen` = printed SCH of the enemy just defeated (`{expr: 'lifted' | 'fallen'}` in `threat`). Rule `toughs` = any number of tough status cards. "The villain and each minion engaged with you" is one step (`villainAndMine`), so extra damage reaches each.
  **Gambit, Rogue, Magneto, Nightcrawler**: `powerPlus.every` → `PowerJob.every` = Throw de Card's bonus on each hit of the event (not on "… additional damage"); `stepPower()` reads `byCharge` (keywords per counter removed) and `moreIf` before the attack starts. `encPick` = look at the top n, discard one.
  Touched: `touch`, `ownAside`, `touchedOn()`, `copyTraits`. `Inst.home` + `lend()` = a card that counts as another player's (or an encounter card as yours: Misled) while in their hand or deck; `moveTo()` gives it back. `ctx.cleared` / `ifCleared` = "If this removes the last threat from that scheme".
  Who `with:bamf!` = each enemy with that card attached; `dropOff` / `fetchOn`; `ActivateJob.via` = the Bamf! that defended (moment `madeDefender`). `findEnc` = FFG's "find" (in play too, never facedown dealt cards). `Player.pull` = what Magnetic Pull discarded. `bonus.round` → `Inst.roundBonus` ("this round" lasts through the villain phase). A prompt with `why: 'attach'` attaches its own `card`: use another word for anything else.
  **Ghost-Spider, Quicksilver**: `held()` = in hand or playable as if it were (George Stacy): use it instead of `zone === 'hand'` for events at their moment. `enemyAttacks.mute` → `muted()` = no events during that attack. "(Max 1 per basic power use.)" is checked by name in `stepEvent()`. `tuck.on` / `pile`, `multiverse` (Ticket), `Player.tired` = can't ready until that many turns ended.
  A printed X cost is 0 in `costOf()` plus a `res` cost with `max: 'X'` (`cap` = never more than there are …), written as `⟪cost {…}⟫ →` in `known1()`. `ifInPlay` also knows subtitles and alter-egos (Wanda Maximoff). "Shuffle N Quicksilver cards" = that hero's own cards (`cardFilter('Quicksilver card')`).
  **Nebula, War Machine, Valkyrie**: `techs` = resolve the "Special" of your upgrades with a trait one by one in the order you choose (each through `resolve()`, so "(attack)" / "(thwart)" count; `n: 'X'` may stop early, `drop` = then discard them, `that` = the one `deckUntil` found).
  `encPick.order` + `encOrder` = the rest goes back in any order. `friendAttacks` / `ActivateJob.friend` = a hero or ally attacks you. `playAside` = a set-aside card in `asIfInHand()`. `At` can be `{hosting}` ("the enemy with X attached"), `Whom` `onFriends` = attachments on friendly characters (`pinned()`).
  `giveCounters`, `surgeIfFew`, `ifCounters.hero`. Choice labels with ⟪do⟫ marks get their printed words back at the end of `parse()`.
  **Iceman**: `asideOn` = attach a set-aside copy of your own card (Frostbite; `asideCopy()` makes the copies when first needed, so old saves have them), `backPer`, `drawIf` = draw 1, and if it has a trait …; who `one:frostbite` = an enemy with that card attached (`with:` = each).
  `spread` = indirect damage divided one by one among the characters you control (nobody gets more than would defeat them); in an enemy attack (`dealsIndirect()`, or gains `indirect`) after DEF and before `hurting`. So far only for "'s attacks deal indirect damage" and Playing with Fire: plain "take N indirect damage" still all goes to your identity.
  **Colossus**: rule `toughs` has `n` (2 for him, none = any number); `clearStatus` with `all` + tough strips every card, sets `ctx.paid` / `did`, and with `anyFriendly` takes it from each friendly character without asking.
  Whole effects of a single card go in `known1()` in text.ts, after `Ability.text` is kept: rewriting `raw` would put the ⟪do …⟫ marks on screen.
  Obligations with only an Alter-Ego Action stay in front of you: their plain orders ("Search …", "Flip …") are a When Revealed, the rest is constant text.
  **Luke Cage**: `dealMe` = this card becomes your facedown encounter card (`damage()` ignores a card in `dealt`), `attacksAgain` = same target again, `ifBoostAbility`, `returnSelf`, `engageHost`, who `tired` = your exhausted characters.
  **Jessica Jones**: a card named in text ("evidence counters on Alias Investigations") is found by name: cost `counter.on`, option step `counter.must`. `solve` / `frame` / `attachScheme` are hers. `payPlay` = a card effect lets you play a card
  and pay for it (from the deck for `off` less, or from hand with a printed icon), choosing the paying cards one at a time. Toll `flip` = an extra cost to change form either way (the player's own flip only, not card effects).
  Table tools (`tool` intent) fix anything by hand; the card's box stays open after each change until Done / × (Kris's request).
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
- `src/net/` — PeerJS online play copied from Argaia (`champions-<code>` peer ids; `?net=local` for tabs).

## Hard rules

- **No Mac / Windows builds until Kris says so** (Dec 2026): release.yml only publishes the site; don't wait for or check desktop builds.
- **Engine determinism**: no `Math.random`, `Date.now` or `new Date` in `src/engine/**`; use `g.rng`.
- **The engine is DOM-free**: no imports from `src/ui`.
- **Rules source**: the Marvel Champions Rules Reference (+ Civil War rulebook for competitive mode). Card text overrides rules.
- Every rules change gets a test in `src/engine/*.test.ts`; run `npm test` before committing.

## Next steps

0. **Card automation: work down `CARD-TODO.md`** (Kris's request; "go down the card to-do list"). Run `npm run todo`
   for the next job with just its lines, fix, test, `npm run todo -- done [R…]` to cross it off, commit. Per go, do as many jobs as is cheapest in tokens: together when they share code, one when not. Don't read
   the card data or the whole list. Order: shared rules → heroes by popularity → aspect cards → villains → modular sets.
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
1. More card text read automatically (sim reports manual prompts): "for each …", "deal damage equal to",
   "it gets +N DEF for that defense", player-side "Search the encounter deck …", resource-colour conditions
   (track which resources paid), hero alt forms (Ironheart upgrades, SP//dr),
   hero special decks (Invocation, Weather, Labor/Gift, Sense, Ninja).
2. Scenario special rules: multi-villain scenarios (Wrecking Crew, Sinister Six, Mansion Attack, Horsemen,
   Tower Defense), Kang, Fear No Evil underlings (not listed yet), campaign modes.
3. Competitive mode: "the enemy team chooses" searches (now automatic/manual), leader basic cards from
   Choosing Sides / Now It's Personal, the equal-phases tie rule, 2v2 teams.
4. Tutorial / coach like Holodeck and Argaia; card motion like Earthborne's `motion.ts`.
