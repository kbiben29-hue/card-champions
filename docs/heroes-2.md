# Hero mechanics (2): X-23 onwards

Moved from CLAUDE.md.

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
  **Luke Cage**: `dealMe` = this card becomes your facedown encounter card (`damage()` ignores a card in `dealt`), `attacksAgain` = same target again, `ifBoostAbility`, `returnSelf`, `engageHost`, who `tired` = your exhausted characters.
  **Jessica Jones**: a card named in text ("evidence counters on Alias Investigations") is found by name: cost `counter.on`, option step `counter.must`. `solve` / `frame` / `attachScheme` are hers. `payPlay` = a card effect lets you play a card
  and pay for it (from the deck for `off` less, or from hand with a printed icon), choosing the paying cards one at a time. Toll `flip` = an extra cost to change form either way (the player's own flip only, not card effects).

**Nova**: `paidWith` / `payOr` steps (resource type), `novaForce` + `novaStrikes()` (hooked in `removeThreat()` and `falls()`), `activate.also` (War Delivery).

**Silk**: tucked cards are zone `removed` with `host` = her identity (`silkUnder()`, encounter cards only), shown faceup on her table. All her
tucking, spending and counting is the `silk` step (`silk()` in engine.ts). Silk Sense Overload takes player-card tucks (`silkTuck()`); Hunting the
Spider-Bride bites when a player card discards it (`silkDrop()`). Silk Sense is one Response with two moments (`orTreachery`).

**Ironheart**: step `version` swaps the identity to Version 2 / 3 (`Player.hero` and `alter`; counters, damage and statuses stay). `chooseDiff` = X different options one after another. `scan` / `Player.scan` = Sector Scan: `encTopShown()` for the rest of the round.
  **Domino**: `countedRes()` doubles her printed [wild] icons on cards discarded from her deck; `perRes` = steps per resource in `ctx.milled` (Luck Be a Lady); `tuckThat` = the discarded card goes facedown here (The Painted Lady).
  **Magik**: `deckTop` rules = top card faceup and played once per phase (`topShown()`, mark 99 on the identity); `playSelf` = Colossus; `tuckMilled` / `stashNamed` for Ruler of Limbo.

## Spectrum

Gamma / Photon / Pulsar are in play from setup (`bringIn` with `down`); `facedown` = switched off (Board shows the card greyed, `form-off`). Step `energy` (`to`, `off`) changes form and emits `flipped` for that card, which is what their "After you change to this form" answers; it is not a change of form for other cards. Loss of Control uses the `mass` ban. The cards that care whether you were "already in" a form branch with `ifTrait` "x energy form"; `Inst.shifted` keeps Photon Speed from ignoring crisis after a fresh change.

## Maria Hill

- Support counters are the card's `ctr`. `Who` values `shieldSupport`, `aSupport`, `ctrSupport`, … (`engine.ts`, `SUPPORT_PICK`) ask which support.
- `pickMany` with `max: 'budget'`: pick by printed cost, Skip ends picking (On the Double, Reinforcements).
- Controlled minions are facedown cards with `Inst.controlled` (trait `controlled`, not `drone`); `defeated()` adds the Controlled Innocents threat.

**Wonder Man**: events tucked under Ionic Physiology are zone `removed` with `host` = that upgrade (`ionicUnder()`; `shownUnder()` draws them on
his table). `ionic` step = tuck from discard (max 3) / take back / spend as a cost / clear; ATK bonus is in `stat()`.

**Echo**: `echo` step (`echo()` in engine.ts). Events under her are zone `removed` with `host` = her identity (`echoUnder()`; another player's is
`lend()`ed so it goes back to their discard pile). With a Photographic Reflexes in hand (hero form) they are in `asIfInHand()`, cost 2 less, and
`spend()` discards the Reflexes and sets `Inst.noLearn` so Watch and Learn skips it. "Place that threat here" reads `Ev.dealt` of the thwart.
  **Spider-Ham**: rule `spendCtr` = toon counters are [wild] resources, never taken unasked. Intent `counters` (n = how many in all) moves them from the hero to `Player.pool` / `Player.toons` (`setAside()`); `spend()` / `payRes()` / `spendRes` use other pool resources first (`toonsSpent()`),
  and what is left goes back after the card is paid, at the end of the action or of the phase. `toonGap()` = how many more would make something payable: named in window and choice labels ("spends 1 toon counter", picking it is the yes), in `playProblem()`'s hint, and set aside by autoplay (`toonsToPlay()`).
  Hero form only. A When Revealed cost and additional costs to attack / flip count only counters already set aside. Board `Counters`: tap to spend, tap again to put back (dock, card viewer, questions).

## SP//dr (`spdr`)

Two two-sided cards: identity 31001a (Suit) / 31002a (Peni Parker, set in `heroes()`), plus a second Inst, 31001b (inactive Suit, beside Peni) / 31002b (SP//dr upgrade). `flipSuit()` swaps its side and swaps ready / exhausted with the identity; `mendSuit()` repairs older saves. Peni's "Exhaust SP//dr Suit" cost names the second card (`costs.ts`). Aunt May & Uncle Ben, Ejection Protocol and SP//dr Command are in `known1()`.

Left for the next job (H-spdr), all about paying: Sync Ratio (31001a: exhaust an Interface upgrade, its resources go in the pool, remembered as Sync Ratio's so VEN#m 31003 counts them and Rapid Deployment / Web-Trap stop asking), M.O.R.B.I.U.S. (31027: damage for every resource generated) and Giant Monster Attack (31026: spend [energy] to thwart it).
