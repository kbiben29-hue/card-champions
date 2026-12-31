// Reads a card's printed text into keywords, constant modifiers and abilities with effect steps.
// Anything the reader doesn't understand becomes a `manual` step showing that sentence, so the
// player can resolve it with the table tools (the game never silently skips text).
import type { CardData } from '../data/data'
import { cutGrant, plainTrait, readConstant, readGrant, type Grant, type Mod, type Rule } from './constants'
import { matchOf, readCosts } from './costs'

export type Num = number | 'X' | { per: number } | { mul: number; count: string; per?: boolean; /** never more than this */ cap?: number; /** "3, and 1 for each …" */ plus?: number } | { expr: string; mul?: number } // per: n per player; mul: n for each <count>

export type Who =
	| 'enemy'
	| 'upgraded' // an enemy with an upgrade attached
	| 'minion'
	| 'villain'
	| 'eachEnemy'
	| 'eachMinion'
	| 'myMinions' // each minion engaged with you
	| 'villainAndMine' // the villain and each minion engaged with you: one step, so extra damage goes to each
	| 'suit' // your suit form upgrade (Nick Fury)
	| 'scheme'
	| 'main'
	| 'side'
	| 'eachScheme'
	| 'eachSide'
	| 'thisCard'
	| 'hero' // your hero / your identity / you
	| 'eachHero'
	| 'character' // a friendly character
	| 'ally'
	| 'eachAlly'
	| 'eachFriendly' // each character you control
	| 'attached' // the card this is attached to
	| 'that' // the card the trigger refers to
	| `named:${string}` // a card in play called this
	| `with:${string}` // each enemy with this card attached
	| `one:${string}` // one enemy of your choice with this card attached
	| 'picks' // the cards chosen by "Choose up to 3 different enemies"
	// supports and their counters (Maria Hill): one you choose, or all of them
	| 'shieldSupport' | 'shieldSupportFrom' | 'otherShieldSupport' | 'aSupport' | 'ctrSupport' | 'mySupports' | 'shieldSupports' | 'tiredShieldSupports'
	| 'leastScheme'
	| 'mostScheme'
	| 'eachUpgrade' // each upgrade you control
	| 'anyFriendly' // any player's identity or ally
	| 'anyone' // any character, friend or foe
	| 'statused' // a character with a status card
	| 'tired' // your exhausted characters

export type Step =
	/** sure: unpreventable */
	/** thru: ignores tough status cards (always, or only with this trait) */
	| { k: 'dmg'; n: Num; to: Who; /** you may discard the top encounter card for this much more per icon on it */ dare?: number; stun?: boolean; sure?: true; thru?: true | string }
	/** among: may be split between schemes, one threat at a time */
	| { k: 'thwart'; n: Num; from: Who; dare?: number; among?: true }
	| { k: 'threat'; n: Num; on: Who }
	| { k: 'draw'; n: Num; each?: boolean }
	| { k: 'heal'; n: Num | 'all'; who: Who }
	| { k: 'status'; s: 'stun' | 'conf' | 'tough'; who: Who }
	| { k: 'ready'; who: Who }
	/** your upgrades with this trait; other: not the one that just entered play */
	| { k: 'myKind'; act: 'discard' | 'ready' | 'exhaust' | 'readyOne'; trait: string; other?: true }
	/** Skrull Business: the card just discarded from a deck goes facedown under this scheme */
	| { k: 'hoard' }
	| { k: 'exhaust'; who: Who }
	| { k: 'surge'; that?: true }
	/** by: milled = when the step before discarded / exhausted no cards, whatever happened since */
	| { k: 'surgeIfNot'; by?: 'milled' }
	| { k: 'activate'; mode: 'attack' | 'scheme' | 'activate'; minions?: boolean; /** and this minion attacks too */ also?: string }
	/** what happens depends on whether a resource of this type paid for the ability */
	| { k: 'syncRatio' }
	/** r 'sync': paid with a Sync Ratio resource */
	| { k: 'paidWith'; r: string; yes: Step[]; no: Step[] }
	/** only if more was spent on this card than it costs */
	| { k: 'ifOverpaid'; steps: Step[] }
	/** you may spend that resource; if you don't (or can't), the steps happen */
	| { k: 'payOr'; r: string; steps: Step[] }
	/** Unleash Nova Force: until the end of the round, defeating an enemy or emptying a scheme readies you and draws 1 */
	| { k: 'novaForce' }
	/** on: plus whatever is printed on this card of yours (Storm's Crown) */
	| { k: 'resource'; r: string; on?: string; n?: Num; kin?: number; /** only counts as paid beyond the cost (Mr. Hollywood) */ over?: true; /** used from hand: the card is spent too (Energy Siphon) */ spendSelf?: true }
	| { k: 'discardRandom'; n: number; each?: boolean }
	| { k: 'discardControl'; kinds: string[] }
	| { k: 'nemesis' }
	/** The Green Gobbler: every counter on the cards you control is discarded */
	| { k: 'loseCounters' }
	| { k: 'dealEncounter'; each: boolean; first?: true }
	| { k: 'bonus'; stat: 'atk' | 'thw' | 'def' | 'sch'; n: number; who: Who; fight?: true; /** only while it attacks you */ vsMe?: true; /** until the end of the round */ round?: true }
	| { k: 'noDamage'; steps: Step[] }
	| { k: 'flipSelf' }
	/** Psylocke: flip one of your Psi-Energy upgrades / turn each to Psi-Katana and exhaust it */
	| { k: 'flipPsi'; each?: true }
	/** the steps once for each of these you control */
	| { k: 'eachOwn'; count: string; steps: Step[] }
	/** Psionic Illusion: was the resource you named on the card just discarded? If not, the attack turns on a friend */
	| { k: 'nameRes'; r: string }
	/** turn your mass form upgrade over (to: only to this side) */
	| { k: 'mass'; to?: string }
	/** Spectrum: turn another energy form upgrade faceup (to: that one), or all of them facedown */
	| { k: 'energy'; to?: string; off?: true }
	/** retaliate for your hero until the end of the phase (Pulsar Shield) */
	| { k: 'phaseRetaliate'; n: number }
	/** discard an attachment whose printed text has one of these abilities ("hero action") from that enemy, or from anything */
	| { k: 'pry'; on: 'that' | 'any'; has: string[]; may?: true }
	| { k: 'choose'; options: { label: string; steps: Step[] }[] }
	| { k: 'search'; what: string; zone: 'deck' | 'deckDiscard' | 'encounter' | 'discard'; then?: 'hand' | 'play' | 'top' | 'bottom' | 'shuffle' | 'under' | 'host'; top?: number; /** this many instead in alter-ego form */ alterTop?: number; may?: boolean; /** up to this many, one after the other */ upTo?: number }
	/** Get Over Here!: the minion just hit engages you */
	| { k: 'engageThat' }
	/** Dust: this attack also hits every other minion */
	| { k: 'sweep'; engaged?: true }
	/** this attack also hits a second enemy you choose */
	| { k: 'twin' }
	/** exhaust any number of ready allies with the trait, then share your hero's and their ATK among enemies */
	| { k: 'rally'; trait: string }
	| { k: 'rallyHit' }
	| { k: 'ifEngaged'; steps: Step[] }
	/** that minion cannot activate (until `unhold`) */
	| { k: 'hold'; off?: true }
	/** Firepower: once for each card exhausted as the cost */
	| { k: 'perPaid'; steps: Step[] }
	| { k: 'deckUntil'; what: string; then?: 'hand' | 'play' }
	| { k: 'branch'; mode: 'res' | 'aspect' | 'form' | 'ask' | 'name'; rows: { cond: string; steps: Step[] }[] }
	| { k: 'later'; when: 'phase' | 'round' | 'turn'; steps: Step[] }
	| { k: 'ifPvp'; steps: Step[] }
	/** change form; to: 'giant' / 'tiny' / 'other' (hero form), 'hero' / 'alter', or that side's card code */
	| { k: 'flip'; to?: string }
	/** this enemy attack only: boost cards do nothing / your hero has retaliate (Aerial Agility) */
	| { k: 'forAttack'; noBoost?: true; retaliate?: number }
	| { k: 'surgeIfThat'; trait: string }
	/** did = you are in the form of this name */
	| { k: 'ifForm'; name: string; steps: Step[] }
	/** you can't change form until your next turn ends */
	| /** phase: only until this turn ends */ { k: 'noFlip'; phase?: true }
	/** Jessica Jones: play a card, paying `off` less: an ally searched out of your deck, or a card in hand with this printed icon */
	| { k: 'payPlay'; off?: number; icon?: 'e' | 'm' | 'p'; what?: string; uid?: number }
	/** Queen Ramonda: an alter-ego with this trait heals its REC */
	| { k: 'healRec'; trait: string }
	/** M.U.S.I.C. and the scheme that holds her: discard the minion, or move the scheme's threat to the main scheme */
	| { k: 'discardNamed'; name: string }
	| { k: 'drainScheme'; name: string }
	/** The Scream: stun each character you control, 1 damage to those already stunned */
	| { k: 'scream' }
	/** remove counters from the named card to defeat the villain's stage / a non-Elite minion */
	| { k: 'solve' }
	| { k: 'frame'; on: string }
	/** attach this card to a side scheme that isn't permanent */
	| { k: 'attachScheme' }
	/** divide this much damage / threat removal among enemies / schemes as you choose (uids: chosen so far) */
	| { k: 'split'; of: 'dmg' | 'thwart' | 'heal'; n: number; uids?: number[]; /** as evenly as possible */ even?: true; /** [trait, n]: that much instead with the trait */ more?: [string, number] }
	/** deal ns[0] damage to an enemy; while each is defeated, the next amount goes to another one */
	| { k: 'chain'; ns: number[]; seen?: number[]; last?: { uid: number; code: string } }
	/** a minion from the top of the encounter deck engages you (none there: this card is discarded) */
	| { k: 'digFoe'; top: number }
	/** your hero's attacks have this keyword until the end of the round, while that card is in play (Claw Mastery) */
	| { k: 'roundKw'; kw: 'overkill'; while: string }
	/** "that enemy" / "that scheme" is this card from now on */
	| { k: 'aimAt'; uid: number }
	| { k: 'returnHand' }
	| { k: 'discardSelf' }
	| { k: 'prevent'; n: Num | 'all' }
	/** this attack can't deal more than n damage */
	| { k: 'capDamage'; n: number }
	/** during an enemy's activation: it schemes / attacks instead; its threat is removed, not placed; +n icons on each boost card */
	| { k: 'switchTo'; mode: 'attack' | 'scheme' }
	| { k: 'schemeRemoves' }
	| { k: 'boostEach'; n: number }
	/** the boost card being turned faceup loses its icons (and ability), or is discarded */
	| { k: 'cancelBoost'; what: 'icons' | 'both' | 'card' }
	/** declare this card (or your hero) the defender without exhausting */
	| { k: 'defendWith'; who: 'thisCard' | 'hero' }
	/** once the enemy's attack / activation is over (if it defeated its target) */
	| { k: 'atEnd'; if?: 'killed'; steps: Step[] }
	/** the card being revealed has no effect (discard: and goes to the discard pile) */
	| { k: 'cancel'; discard?: true }
	/** the card being played has no effect and is discarded; the encounter card isn't dealt */
	| { k: 'cancelPlay' }
	| { k: 'cancelDeal' }
	| { k: 'mill'; n: Num }
	/** for each resource on the cards just discarded: that type's steps; a [wild] picks one of them */
	| { k: 'perRes'; rows: { r: 'e' | 'm' | 'p'; label: string; steps: Step[] }[] }
	/** attach the card just discarded from your deck facedown here */
	| { k: 'tuckThat'; max: number }
	| { k: 'attackGains'; kw: 'ranged' | 'overkill' | 'piercing' | 'stunOnDamage' | 'indirect' }
	| { k: 'extraBoost'; n: number }
	| { k: 'revealThis' }
	| { k: 'resolveRevealed' }
	| { k: 'removeSelf' }
	| { k: 'exhaustHeroCost' }
	/** max: never more than this many on it (then "if you cannot" is true) */
	| { k: 'counter'; n: Num; who?: Who; max?: number; /** an option that needs the counter to be there */ must?: true }
	| { k: 'encSearch'; what: string; then: 'reveal' | 'play' | 'engage' | 'hand'; discard: boolean; host?: Who }
	| { k: 'fdBoost'; who: Who | 'thisEnemy'; n: number; discardSelf?: boolean }
	| { k: 'pick'; who: Who }
	| { k: 'putThat' }
	| { k: 'addMilled'; res?: 'energy' | 'mental' | 'physical' | 'wild'; only?: 'resource'; /** identity-specific cards only */ own?: true }
	| { k: 'clearStatus'; who: Who; s?: 'stun' | 'conf' | 'tough'; all?: true }
	| { k: 'discardEnvTrait'; trait: string }
	| { k: 'encMill'; n: Num; until?: string }
	/** its boost icons are about to be counted / count the top card's instead / count n more or fewer */
	| { k: 'countThat' }
	| { k: 'recount' }
	/** look at the facedown boost card just dealt and the top encounter card, and choose which one is the boost card (Up, Up, and Away) */
	| { k: 'peekBoost' }
	/** once for each icon (boost and star) on the encounter card discarded last (Talon Line) */
	| { k: 'perIcon'; steps: Step[] }
	/** that minion, from the encounter discard pile, is dealt facedown to the first player */
	| { k: 'dealThat' }
	/** your hero defends without exhausting until the end of the phase */
	| { k: 'tireless' }
	| { k: 'icons'; n: number }
	/** if n or more boost icons were discarded; for each card discarded, the row with its number of boost icons (the last row: or more) */
	| { k: 'ifBoosts'; n: number; steps: Step[] }
	| { k: 'byBoosts'; rows: { n: number; more?: true; steps: Step[] }[] }
	/** play a card from your hand for free; "that card" is the one played */
	| { k: 'playFree' }
	/** this enemy (not the villain) activates against you */
	| { k: 'foeActivates'; name: string; /** "that enemy", villain or minion */ that?: true }
	| { k: 'deckMill'; n: Num; each: boolean }
	| { k: 'discardHand'; n: number | 'half'; random: boolean; each: boolean; /** every resource card, or one with the most printed icons */ only?: 'resource' | 'most' }
	| { k: 'shield' }
	| { k: 'otherwise'; steps: Step[] }
	/** only if the step before did something ("…, then …") */
	| { k: 'ifDid'; steps: Step[] }
	/** attach a card from your hand facedown here (never more than max); add up to n of the cards attached here to your hand */
	/** on: a named card in play instead of this one; pile: from your discard pile too */
	| { k: 'tuck'; what: string; max?: number; on?: string; pile?: true }
	| { k: 'untuck'; n: number; may?: true }
	/** Wonder Man: events (res: resource cards too) with a printed [energy] tucked under Ionic Physiology (ionic() in engine.ts) */
	/** Echo: what she tucks under herself (echo() in engine.ts); 'boost': reveal this card if `name` is in play */
	| { k: 'echo'; do: 'tuck' | 'take' | 'study' | 'rez' | 'here' | 'boost'; n?: number; name?: string }
	| { k: 'ionic'; do: 'tuck' | 'take' | 'drop' | 'clear'; res?: true; fill?: true; n?: number }
	/** Silk: encounter cards tucked under her identity (silk() in engine.ts) */
	| { k: 'silk'; do: SilkDo; stat?: 'atk' | 'thw' | 'def'; then?: Step[] }
	/** exhaust each ready card like this in play */
	| { k: 'exhaustKind'; trait: string; kind: string }
	/** this card's own text box is blank until the end of the phase */
	| { k: 'hushSelf' }
	/** 1 threat of the scheme going on lands on this card if it has 5 or less (Stealth); up to n of the threat about to be placed goes on your suit form upgrade */
	| { k: 'skim' }
	| { k: 'divert'; n: number }
	/** is there threat on your suit form upgrade? */
	| { k: 'ifSuit'; yes: Step[]; no: Step[] }
	| { k: 'shuffleIn' }
	/** choose a non-Elite minion engaged with a hero with this trait; it goes back into the encounter deck */
	| { k: 'shuffleMinion'; trait: string }
	/** run these with their number set to the excess damage just dealt to "that" enemy */
	| { k: 'spill'; steps: Step[] }
	/** cards of this aspect discarded from your deck just now go to your hand */
	| { k: 'takeMilled'; aspect: string }
	/** every Attack event deals this much more until the end of the phase */
	| { k: 'eventDamage'; n: number }
	| { k: 'attachSelf'; who: Who; /** where it goes when `who` isn't there */ or?: Who }
	/** Hunted: a minion from the encounter deck or discard pile comes to you, stunned, with this card on it */
	| { k: 'hunted' }
	/** this card goes on an ally, who then changes sides (Beguiled); that: the ally just discarded from the deck */
	| { k: 'attachAlly'; by: 'cost' | 'thw' | 'that'; low?: true; mine?: true; fresh?: true }
	/** already done by turnSides() */
	| { k: 'done' }
	| { k: 'noop' }
	| { k: 'drone'; n: number; each: boolean; first?: boolean; /** Controller's minions, not Ultron's Drones */ controlled?: true }
	| { k: 'ifInPlay'; name: string; not: boolean; steps: Step[] }
	| { k: 'ifStatus'; s: 'stun' | 'conf' | 'tough'; who: Who; steps: Step[] }
	| { k: 'forEachPlayer'; steps: Step[] }
	| { k: 'revealTop' }
	/** hero: "attacks your hero", so not in alter-ego form; mute: you can't play events during it */
	| { k: 'enemyAttacks'; mute?: true; who: Who; plus?: number; scheme?: true; hero?: true }
	| { k: 'thatCard'; then: 'reveal' | 'play' | 'engage' | 'engageFirst' | 'hand'; /** only a card of one of these types */ only?: string[] }
	| { k: 'discardAfterAttack' }
	/** rest: the others are discarded, or go to the bottom; 'top': discard one of them and the last stays on top */
	| { k: 'lookTop'; n: number; rest?: 'bottom' | 'top' }
	/** this ally is played from your hand at that moment (useOnEvent() in engine.ts pays for it first) */
	| { k: 'playSelf' }
	/** the cards just discarded from your deck go facedown under that scheme, if it is in play */
	| { k: 'tuckMilled'; under: string }
	| { k: 'manualLook'; n: number }
	/** me: they all attack you, in any form; acts: each activates against the player it is engaged with */
	| { k: 'traitAttack'; trait: string; mine: boolean; me?: true; acts?: true; /** attacks even a player in alter-ego form */ attack?: true }
	| { k: 'choosePlayer'; ready?: true }
	| { k: 'win' }
	| { k: 'setAside'; what: string[] }
	| { k: 'villainDeck' }
	/** several villains at once, in a row (Four Horsemen): set them up, then pass the active counter along */
	| { k: 'villainRow' }
	| { k: 'nextVillain' }
	| { k: 'randomSides' }
	| { k: 'resTopDiscard' }
	| { k: 'gainTrait'; trait: string; round?: true }
	| { k: 'ifTrait'; trait: string; yes: Step[]; no: Step[] }
	| { k: 'ifFinal'; yes: Step[]; no: Step[] }
	| { k: 'pickMany'; who: Who; max: number | 'X' | 'types' | 'mental' /* different resource types paid */ | 'tough' /* tough status cards on your hero */ | 'budget'; /** with max 'budget': the printed costs add up to this at most */ budget?: number; /** that many or fewer: may stop after the first */ upTo?: true }
	/** the steps once for each S.H.I.E.L.D. support you control */
	| { k: 'perSupport'; steps: Step[] }
	/** discard every Controlled minion; then the steps once for each */
	| { k: 'dropControlled' }
	| { k: 'perDropped'; steps: Step[] }
	| { k: 'perType'; steps: Step[] } // once for each different resource type paid
	| { k: 'returnNamed'; name: string }
	/** discard this card of yours from your hand or from play */
	| { k: 'dropNamed'; name: string }
	/** each player puts a random card from their hand facedown here; those cards go back to their owners' hands */
	| { k: 'stash' }
	| { k: 'unstash' }
	/** find that card of yours wherever it is and put it faceup under this one (Marked for Death) */
	| { k: 'stashNamed'; name: string }
	/** 1 set-aside copy of it enters play engaged with the first player */
	| { k: 'setAsideIn'; name: string }
	/** move 1 counter from this card to another one of yours with this trait */
	| { k: 'moveCounter'; trait: string }
	/** until the end of the turn: heal that much each time you damage an enemy */
	| { k: 'leech'; n: number }
	/** a boost ability during an undefended attack (villain: by the villain) */
	| { k: 'ifUndefended'; villain?: true; steps: Step[] }
	/** each player no minion attacked with the step before / who has no minion */
	| { k: 'eachSpared'; but: 'attacked' | 'engaged'; steps: Step[] }
	/** the enemy with the highest ATK attacks the hero or ally with the highest ATK */
	| { k: 'topAttack' }
	| { k: 'moveDmg'; n: number }
	| { k: 'cancelAttack' }
	| { k: 'readyKind'; trait: string; kind: string }
	| { k: 'drawTopIf'; what: string }
	| { k: 'lookEnc' }
	/** see the top encounter card until the round ends (Sector Scan) */
	| { k: 'scan' }
	/** take n different options, one after another */
	| { k: 'chooseDiff'; n: number | string; options: { label: string; steps: Step[] }[] }
	/** swap your identity for another version of it (Ironheart) */
	| { k: 'version'; n: number }
	/** look at the top card of any player or encounter deck, chosen by its facedown top card */
	| { k: 'peek' }
	/** remove n threat from each chosen scheme; over instead if more was spent than schemes chosen */
	| { k: 'thwartPicks'; n: number; over: number }
	/** your hero makes a basic thwart without exhausting, past patrol and crisis icons */
	| { k: 'freeThwart'; plus: number }
	/** spend 1 [energy] (2 against the villain) to confuse that enemy */
	| { k: 'energyConfuse' }
	| { k: 'drawUp' }
	| { k: 'boostPlus'; n: Num; /** not while a card with this name is in play */ unless?: string }
	| { k: 'ifControl'; what: string; steps: Step[] }
	| { k: 'ifSolo'; yes: Step[]; no: Step[] }
	| { k: 'advanceScheme' }
	| { k: 'fromSetAside'; what: string; n: number; solo?: number; each: boolean }
	| { k: 'encShuffleIn'; what: string; fromDiscard: boolean }
	| { k: 'ifAdvanced'; how: 'counters' | 'threat'; steps: Step[] }
	| { k: 'toughTrait'; trait: string; kind: string }
	| { k: 'dealThatUnlessSet'; set: string }
	| { k: 'special'; on: string; label?: string; mine: boolean; one: boolean }
	| { k: 'redirectAttack'; to?: string }
	/** Hercules: his gift deck and labor deck (hercules() in engine.ts) */
	| { k: 'hercules'; do: 'gift' | 'labor' | 'hydra' | 'pathos' | 'cho' | 'guard' | 'attach' | 'zeus' | 'gauntlet'; on?: number }
	/** this card takes the damage instead (only what is over `over`), and is discarded at `max` */
	| { k: 'absorb'; n: Num; max?: number; over?: number }
	/** lose a counter for each damage and prevent that much (all: one counter prevents everything) */
	| { k: 'soak'; n: Num; all?: true }
	/** prevent some of the threat about to be placed */
	| { k: 'lessThreat'; n: number | 'all' }
	| { k: 'allBut'; n: number; on: Who }
	/** Iron Fist: your identity keeps `keep` counters and heals 1 for each one removed */
	| { k: 'trimCounters'; keep: number }
	/** move all counters from your identity to this card */
	| { k: 'takeCounters' }
	/** put the top card of your discard pile into play if it has this trait */
	| { k: 'putTop'; trait: string }
	/** Davos: tuck every minion of this name under him; tuck this card under the named one; a tucked one takes the damage; "discard a tucked one or defeat one → +n ATK" */
	| { k: 'tuckFind'; name: string; n: number }
	| { k: 'tuckUnder'; name: string }
	| { k: 'shieldTucked' }
	| { k: 'tuckToll'; name: string; n: number; how?: 'tucked' | 'defeat' }
	| { k: 'ifHere'; what: 'thr' | 'dmg'; n: Num; expert?: number; steps: Step[] }
	| { k: 'lose' }
	| { k: 'statusOr'; s: 'stun' | 'conf'; alt: Step[] }
	| { k: 'spendRes'; r: string; n: number }
	| { k: 'attackPlus'; n: Num; stat: 'atk' | 'sch' }
	| { k: 'ifCounters'; n: number; hero?: true; steps: Step[] }
	| { k: 'ifHero'; steps: Step[] }
	| { k: 'minionsActivate'; trait?: string }
	| { k: 'engageSelf' }
	| { k: 'shuffleOwnDeck' }
	| { k: 'encReshuffle'; /** only these cards */ what?: string }
	| { k: 'accel'; n: number }
	| { k: 'defeat'; who: Who; /** a non-Elite minion with an upgrade, without its "When Defeated" */ upgraded?: true }
	/** the hit point dial is set to this ("instead of being defeated") */
	| { k: 'setHp'; who: Who; n: Num | 'printed' }
	| { k: 'toAlter'; who: Who }
	/** the card the trigger is about goes somewhere else than the discard pile */
	| { k: 'thatTo'; to: 'hand' | 'deckShuffle' | 'encShuffle' | 'victory' | 'discard' }
	/** a card of that type was discarded this way, or at least `min` printed resources of that kind */
	| { k: 'ifMilled'; t?: string; res?: string; min?: number; steps: Step[] }
	/** find your card of that name in hand, deck or discard pile and put it into play */
	| { k: 'findOwn'; name: string }
	| { k: 'flipVillain' }
	/** this card's "When Revealed" (after it turned over) */
	| { k: 'revealSelf' }
	| { k: 'ifHosting'; name: string; steps: Step[]; no: Step[] }
	| { k: 'dropAttachments'; who: Who }
	/** during an attack / thwart / defense: more damage, threat or DEF for this use only */
	/** every: each time the attack deals damage, not just the first */
	| { k: 'powerPlus'; /** n instead, for a basic attack */ basic?: number; n: Num; every?: true; max?: number }
	| { k: 'powerCons'; n: Num | 'none' }
	/** once the attack / thwart is over (if it removed all threat, dealt damage or defeated its target) */
	| { k: 'enterSelf' }
	| { k: 'prepare' }
	| { k: 'shut'; back?: true }
	| { k: 'attackMe' }
	| { k: 'powerEnd'; if?: 'cleared' | 'hurt' | 'killed'; steps: Step[] }
	/** a named card of yours starts in play (identity setup) */
	| { k: 'bringIn'; name: string; /** facedown */ down?: true; /** with this many counters */ ctr?: number; /** this many copies */ n?: number }
	/** play the event just chosen from your hand for free */
	| { k: 'playThat'; gains?: 'piercing'[] }
	/** take this much damage to resolve this attack again */
	| { k: 'again'; hurt: number }
	/** until the end of the phase these characters get +n ATK for basic attacks against that enemy */
	| { k: 'prey'; by: string[]; n: number }
	/** this enemy's threat goes on that scheme, if it is in play */
	| { k: 'schemeOn'; name: string }
	/** a basic recovery heals (the alter-ego's REC); or it heals nothing */
	| { k: 'recover' }
	| { k: 'noRecover' }
	/** put any aspect's upgrade with this trait facedown here; swap it with the upgrade just chosen */
	| { k: 'collect'; trait: string }
	| { k: 'swapStash' }
	/** paying for the ability, before its effect; or an effect that works like a cost ("discard a … upgrade you control") */
	| { k: 'cost'; c: Cost }
	/** a hero's special deck (Invocation): use / discard its top card, put that card back on top, lay it under this card, shuffle those back in */
	| { k: 'spell'; do: 'resolve' | 'discard' | 'back' | 'under' | 'return' }
	/** choose a card from your Weather deck: it takes the place of the one in play */
	| { k: 'weather' }
	/** Daredevil's Sense deck: choose one and play it for free / put any number into play / move any number in play */
	| { k: 'sense'; do: 'play' | 'lay' | 'move'; may?: true }
	/** Elektra: cards of her Ninja deck go into the encounter deck (per: one for each card of that name you control), or she is given a facedown boost card (self: this card) */
	| { k: 'ninja'; do: 'shuffle' | 'hold' | 'holdSelf'; per?: string }
	/** Elektra's Daredevil: a card from the encounter discard pile goes on top of the encounter deck */
	| { k: 'encTop' }
	/** Stealth Mastery: the attack going on, yours or the enemy's, deals n more damage */
	| { k: 'swing'; n: number }
	| { k: 'selfTop' }
	// Luke Cage and his nemesis set
	| { k: 'returnSelf' } // this event goes back to your hand
	| { k: 'engageHost' } // the minion this is attached to engages you
	| { k: 'attacksAgain'; n: number } // this enemy attacks "that character" again
	| { k: 'dealMe' } // this card becomes your facedown encounter card
	| { k: 'ifBoostAbility'; steps: Step[] } // "that card" has a Boost ability
	/** "Play the top card of the … deck as if it were in your hand": asIfInHand() in engine.ts offers the card itself */
	| { k: 'playTop' }
	/** "Reduce the cost of the next ally you play this phase by 2" (any: whoever plays it) */
	| { k: 'cheapNext'; n: Num; what: string; until: 'phase' | 'round' | 'turn'; any?: true }
	/** choose a non-Elite minion: its text box is blank until the end of the round */
	| { k: 'blankMinion' }
	/** choose an enemy with the highest ATK */
	| { k: 'topFoe' }
	/** replace a status card on that character with another kind */
	| { k: 'swapStatus' }
	/** discard each card with this printed resource from your hand; each of these cards you have in play */
	| { k: 'dropRes'; r: string }
	/** one: just one of them; ally: the ally with that name, whoever controls it */
	| { k: 'dropAll'; names: string[]; one?: true; ally?: true }
	/** acceleration tokens on this card */
	| { k: 'accelHere'; n: number }
	/** this minion attacks the player with the fewest hit points left; surge if that defeated somebody or it didn't attack */
	| { k: 'hunt'; name: string }
	| { k: 'surgeIfKill' }
	/** "When you play a card from your hand, … → reduce its cost by n": a second way to play a card (cheaper() in engine.ts) */
	| { k: 'cheaper'; n: number }
	/** swap a card in your hand with the top card of your deck / discard pile */
	| { k: 'swapTop'; of: 'deck' | 'discard' }
	/** "… Gamora": the player with that identity does this, whoever revealed the card */
	| { k: 'asPlayer'; name: string; steps: Step[] }
	/** only if the thwart before removed the last threat from that scheme */
	| { k: 'ifCleared'; steps: Step[] }
	/** read before the attack / thwart starts: keywords for each counter Throw de Card removed; n more with this trait */
	| { k: 'byCharge'; kws: string[] }
	| { k: 'moreIf'; trait: string; n: number }
	/** your identity has this keyword */
	| { k: 'ifKw'; kw: string; steps: Step[] }
	/** look at the top n encounter cards and discard one of them (then "that card") */
	/** 'won': X = the side schemes in the victory display; may: discarding one is your choice */
	| { k: 'encPick'; n: number | 'won'; may?: true; /** then put the others back in any order */ order?: true }
	/** Bodyslide: each other player may change to the form you are in */
	| { k: 'followForm' }
	/** Temporal Leap: a side scheme from the victory display comes back and takes n threat from the main scheme */
	| { k: 'leap'; n: number }
	/** Technovirus Resurgence: find that side scheme and attach this obligation to it */
	| { k: 'resurge'; name: string }
	/** the cards chosen so far go back on top of the encounter deck in that order */
	| { k: 'encOrder'; from: number[]; done: number[] }
	/** resolve the "Special" ability of up to n (all: each) of your upgrades with this trait, in the order you choose; that: just the card found before; drop: then discard them */
	| { k: 'techs'; trait: string; n: number | 'X' | 'all'; done?: number[]; that?: true; drop?: true }
	/** a card you set aside can be played as if it were in your hand: asIfInHand() in engine.ts offers the card itself */
	| { k: 'playAside'; name: string }
	/** every counter here moves to your identity */
	| { k: 'giveCounters' }
	/** surge if n or fewer counters were removed */
	| { k: 'surgeIfFew'; n: number }
	/** a hero or ally with this name attacks you, without exhausting */
	| { k: 'friendAttacks'; name: string }
	/** Rogue: attach Touched to any other character; you get the traits of whoever has it; is it on a friendly character? */
	| { k: 'touch' }
	| { k: 'copyTraits' }
	| { k: 'ifTouched'; yes: Step[]; no: Step[] }
	/** an event like the character with Touched (identity-specific, aspect or basic) from its owner's discard pile to your hand */
	| { k: 'adapt' }
	/** find that card of yours, wherever it is, and set it aside */
	| { k: 'ownAside'; name: string }
	/** an encounter card is shuffled into your deck (aside: it may also be set aside) */
	| { k: 'encToDeck'; name: string; aside?: true }
	/** find that encounter card and reveal it / deal it to you facedown */
	| { k: 'findEnc'; name: string; then: 'reveal' | 'deal' | 'engage' }
	/** a copy of this card on an enemy is discarded, or the minion it is on: "that enemy" is where it was */
	| { k: 'dropOff'; name: string; what: 'card' | 'host' }
	/** a copy of this card from your deck or discard pile is attached to an enemy */
	| { k: 'fetchOn'; name: string }
	/** draw 1 card; if it has this trait, … */
	| { k: 'drawIf'; trait: string; steps: Step[] }
	/** attach a set-aside copy of your card to each of these (Frostbite); one copy each, for as long as there are copies left */
	| { k: 'asideOn'; name: string; who: Who }
	/** shuffle one such card from your discard pile into your deck for each copy of a card in play */
	| { k: 'backPer'; name: string; what: string }
	/** indirect damage: divided one by one among the characters you control; hit = the enemy attack going on */
	| { k: 'spread'; n: Num; uids?: number[]; hit?: true; /** nothing to take: surge */ surge?: true }
	/** you may discard this card from your hand to remove n threat from another scheme */
	| { k: 'moreFrom'; card: string; n: number }
	/** discard from your hand: one card with this name / each event with one of these traits */
	| { k: 'dropHand'; name?: string; traits?: string[] }
	/** the card that made your hero the defender goes back to your hand */
	| { k: 'regain' }
	/** a row for each kind of resource icon among the cards Magnetic Pull discarded */
	| { k: 'byPull'; rows: { r: string; steps: Step[] }[] }
	/** the top n cards of your discard pile are shuffled into your deck */
	| { k: 'discardBack'; n: number; only?: 'resource' }
	/** Ticket to the Multiverse: a new hand from everything you have, and your identity-specific cards ready */
	| { k: 'multiverse' }
	/** your identity can't ready until your next turn ends */
	| { k: 'tired' }
	| { k: 'manual'; text: string }

export type Timing =
	| 'action'
	| 'resource'
	| 'response'
	| 'interrupt'
	| 'forcedResponse'
	| 'forcedInterrupt'
	| 'whenRevealed'
	| 'whenDefeated'
	| 'setup'
	| 'special'
	| 'boost'
	| 'preparation'

/** Which cards a cost may use; `traits` without dots ("shield") */
export interface Match {
	kind: string
	traits?: string[]
	name?: string
	aspect?: string
	/** a printed resource */
	res?: string
	/** identity-specific */
	own?: true
	other?: true
	/** shares a trait with your identity */
	shares?: true
	/** has an upgrade with this trait attached */
	hosting?: string
	/** the highest cost */
	top?: true
}
/** `hero`: the cost is paid by your identity, not by this card ("exhaust your hero") */
export type Cost =
	| { k: 'exhaust'; hero?: true }
	| { k: 'counter'; n: number; hero?: true; /** on the card of yours with this name */ on?: string }
	/** r: exact types ("pp"); printed: no wilds; max: you choose how many; per: as many as there are … */
	| { k: 'res'; n: number; r?: string; printed?: true; how?: 'same' | 'diff'; max?: number | 'X'; per?: string; /** X is never more than there are … */ cap?: string }
	| { k: 'discardThis' }
	| { k: 'cards'; act: 'exhaust' | 'discard' | 'choose' | 'remove'; from: 'play' | 'hand' | 'discard'; /** only cards you control; only events you could play now */ mine?: true; playable?: true; what: Match[]; n: number; upTo?: true; random?: true; text: string }
	/** discard up to `max` from your deck; take up to `max` damage; remove counters / threat from here */
	| { k: 'deck'; max: number }
	| { k: 'hurt'; max?: number }
	| { k: 'drain'; of: 'ctr' | 'thr'; max?: number; all?: true; hero?: true; /** from your suit form upgrade */ suit?: true }
	| { k: 'if'; text: string }
	| { k: 'or'; options: { label: string; cost: Cost[] }[] }
	/** paid by doing something an effect could also do ("take 1 damage", "choose an enemy") */
	| { k: 'do'; text: string; steps: Step[] }
	| { k: 'other'; text: string }

/** what has to be true for a gained ability */
export type Gain = { k: 'all'; allies?: true; trait: string } | { k: 'trait'; trait: string } | { k: 'exhausted' } | { k: 'inHand' }
export type SilkDo = 'sense' | 'smooth' | 'scoop' | 'top' | 'topDiscard' | 'spend' | 'kick' | 'crawl' | 'match' | 'limit' | 'swap' | 'heal' | 'hunt' | 'morlun' | 'stat'
export interface Ability {
	timing: Timing
	/** Hero / Alter-Ego restriction */
	form?: 'hero' | 'alter'
	/** "(attack)", "(thwart)", "(defense)" */
	tag?: string
	/** the When/After clause of a triggered ability */
	trigger?: string
	/** what the trigger window is, when we know it */
	window?: Window
	cost: Cost[]
	steps: Step[]
	text: string
	/** "Foul Play" in "<i>Foul Play</i> — <b>Special</b>: …" */
	label?: string
	/** card: once for each card you pay for */
	limit?: 'round' | 'phase' | 'card'
	/** "limit twice per round": uses the limit allows (none: once) */
	times?: number
	/** "limit once per round for each aspect" */
	perAspect?: true
	/** "Magnetic Pull" in "<i>Magnetic Pull</i> — <b>Action</b>: …" */
	name?: string
	/** for When Revealed (Hero) / (Alter-Ego) */
	revealForm?: 'hero' | 'alter'
	/** "When Revealed (Norman Osborn)": only while the villain shows that name */
	villain?: string
	/** a resource only for this ability: it pays for it by itself (aid() in engine.ts) */
	only?: string
	/** "Forced Action": the player phase can't end while it can still be used */
	must?: true
	/** "First Player Action / Interrupt" */
	first?: true
	/** "If / While …, this card gains: "…"": only then */
	when?: Gain[]
}

export type Window =
	| 'villainAttacksYou' // when the villain (or an enemy) initiates an attack against you
	| 'attackDamage' // when you would take damage from an attack
	| 'treachery' // when a treachery is revealed
	| 'endRound'

export interface Parsed {
	keywords: Record<string, number | true>
	/** stat bonuses, and rules about playing, paying and limits (constants.ts) */
	mods: Mod[]
	rules: Rule[]
	abilities: Ability[]
	/** "Attach to ..." */
	attach?: string
	/** Uses (N counters) */
	uses?: number
	/** "Enters play with N counters on it" (stays when they are gone) */
	starts?: number
	/** lines we kept as plain notes (rules that just apply, e.g. Hero form only) */
	notes: string[]
	grants: Grant[]
	/** Teamwork (this trait) */
	team?: string
	formOnly?: 'hero' | 'alter'
	/** "Prerequisite (Martial Artist)": your identity needs the trait to play it */
	needs?: string
	/** "Discount 1 (Martial Artist or Soldier)": that much cheaper with one of the traits */
	discount?: { n: number; traits: string[] }
	/** abilities it gives to each minion, or to each encounter card without a Preparation ability of its own */
	gives?: { to: 'minion' | 'unprepared'; ability: Ability }[]
}

const strip = (s: string) =>
	s
		.replace(/<i>\s*\(((?:attack|thwart|defense|defence|alliance)(?:,\s*\w+)*)\)\s*<\/i>/gi, '($1)') // ability tags stay
		.replace(/<(i|em)>\s*\([^)]*\)\s*<\/\1>/g, '') // reminder text
		.replace(/<\/?(b|i|em|strong|u)>|<b\/>/g, '')
		.replace(/<hr\s*\/?>/g, '\n')
		.replace(/\[\[([^\]]+)\]\]/g, '$1')
		.replace(/ /g, ' ')
		.trim()

const KEYWORDS = [
	'Guard',
	'Toughness',
	'Quickstrike',
	'Surge',
	'Piercing',
	'Overkill',
	'Ranged',
	'Steady',
	'Stalwart',
	'Villainous',
	'Peril',
	'Patrol',
	'Assault',
	'Permanent',
	'Starting',
	'Restricted',
	'Vulnerable',
	'Temporary',
	'Teamwork',
	'Alliance',
]
const NUM_KEYWORDS = ['Retaliate', 'Incite', 'Hinder', 'Victory', 'Acceleration']

function num(s: string): Num {
	const m = s.match(/(\d+)\s*\[per_hero\]/)
	if (m) return { per: Number(m[1]) }
	if (/^(a|an|one)$/i.test(s)) return 1
	if (/^X$/i.test(s)) return 'X'
	const n = Number(s)
	return Number.isFinite(n) ? n : 1
}

/** Every villain / leader name in the data and every hero's two names (set by the engine at load). */
export const NAMES = { villains: new Set<string>(), identities: new Set<string>(), minions: new Set<string>(), cards: new Set<string>(), traits: new Set<string>() }
const isVillain = (s: string) => /^(the villain|him|her|the enemy leader)$/i.test(s) || NAMES.villains.has(s.toLowerCase())

const N = String.raw`(\d+(?:\s*\[per_hero\])?|X|a|an)`

export function whoOf(s: string, names: string[]): Who | null {
	s = s
		.trim()
		.toLowerCase()
		.replace(/^(a|an|each) (confused|stunned|exhausted|damaged|ready|engaged|undamaged|friendly) (?=(enemy|minion|character|ally|hero))/, (_, a) => (a === 'an' ? 'a' : a) + ' ')
		.replace(/^a (enemy|ally)/, 'an $1')
	const nm = names.map((n) => n.toLowerCase())
	if (/^(an enemy|1 enemy|target enemy)$/.test(s)) return 'enemy'
	if (/^(a minion|1 minion)$/.test(s)) return 'minion'
	if (/^(the villain|each villain)$/.test(s)) return 'villain'
	if (/^each enemy$/.test(s)) return 'eachEnemy'
	const wm = s.match(/^each enemy with (?:an? copy of )?(.+) attached$/)
	if (wm && NAMES.cards.has(wm[1])) return `with:${wm[1]}`
	const om = s.match(/^an enemy with (?:an? copy of )?(.+) attached$/)
	if (om && NAMES.cards.has(om[1])) return `one:${om[1]}`
	if (/^each minion engaged with (you|that player)$/.test(s)) return 'myMinions'
	if (/^the villain and each minion engaged with (you|that player)$/.test(s)) return 'villainAndMine'
	if (/^your suit form upgrade$/.test(s)) return 'suit'
	if (/^the engaged player's identity$/.test(s)) return 'hero'
	if (/^each minion$/.test(s)) return 'eachMinion'
	if (/^(a scheme|1 scheme|any scheme)$/.test(s)) return 'scheme'
	if (/^the main scheme$/.test(s)) return 'main'
	if (/^(a side scheme)$/.test(s)) return 'side'
	if (/^a s\.h\.i\.e\.l\.d\. support$/.test(s)) return 'shieldSupport'
	if (s === 'a support') return 'aSupport'
	if (s === 'each support you control') return 'mySupports'
	if (/^each scheme$/.test(s)) return 'eachScheme'
	if (/^each side scheme$/.test(s)) return 'eachSide'
	if (/^(this scheme|here|this card|it)$/.test(s)) return 'thisCard'
	if (/^(your hero|your identity|you|yourself|your alter-ego|your character)$/.test(s)) return 'hero'
	if (/^each (hero|player|identity)$/.test(s)) return 'eachHero'
	if (/^(a character|a friendly character|a character you control|1 character|target character)$/.test(s)) return 'character'
	if (/^(an ally|an ally you control|a friendly ally|1 ally)$/.test(s)) return 'ally'
	if (/^each ally( you control)?$/.test(s)) return 'eachAlly'
	if (/^each (friendly )?character( you control)?$/.test(s)) return 'eachFriendly'
	if (/^(any character|a hero|any hero)$/.test(s)) return 'character'
	if (/^(the attacked enemy|the attacked character|the defending character)$/.test(s)) return 'that'
	if (/^attached (minion|villain|enemy|character|ally|scheme)$/.test(s)) return 'attached'
	if (/^(that enemy|that minion|that character|that scheme|the attacking enemy|that ally)$/.test(s)) return 'that'
	if (nm.includes(s)) return nm.indexOf(s) < 2 ? 'hero' : 'thisCard'
	if (/ or /.test(s) && s.split(/ or /).every((x) => nm.slice(0, 2).includes(x) || NAMES.identities.has(x))) return 'hero'
	if (NAMES.identities.has(s)) return 'hero'
	if (isVillain(s)) return 'villain'
	if (/^(the enemy leader|your leader)$/.test(s)) return 'villain'
	if (/^an? enemy with an upgrade attached$/.test(s)) return 'upgraded'
	if (/^(an|en|a) enemy with an? \w+ attached$/.test(s) || s === 'en enemy') return 'enemy'
	// looser references that mean the same thing at a one-player table
	if (/^(an identity|a hero|an alter-ego|the engaged player|the first player|that player|the active player|the player|your hero or alter-ego|that hero|the attacked hero)$/.test(s)) return 'hero'
	if (/^(each identity|each player in hero form|each other player|each hero in play|all heroes)$/.test(s)) return 'eachHero'
	if (/^(another|a different|a second|an?) (enemy|minion)( in play| engaged with you| engaged with that player)?$/.test(s)) return s.endsWith('minion') || /minion/.test(s) ? 'minion' : 'enemy'
	if (/^(each enemy in play|each other enemy|all enemies|each enemy engaged with you)$/.test(s)) return 'eachEnemy'
	if (/^each upgrade you control$/.test(s)) return 'eachUpgrade'
	if (/^(each minion in play|each other minion|all minions)$/.test(s)) return 'eachMinion'
	if (/^(each friendly character in play|each character in play you control|each of your characters)$/.test(s)) return 'eachFriendly'
	if (/^(another|a|an|1) (?:[\w.'-]+ )*?(?:or [\w.'-]+ )?(character|hero or ally)( you control| in play)?$/.test(s) && !/enemy|minion|villain/.test(s)) return 'character'
	if (/^(another|a|an|1) (?:[\w.'-]+ )*?ally( you control| in play)?$/.test(s)) return 'ally'
	if (/^(the attacking character|the attacking minion|the attacker|the defending enemy|the activating enemy|that villain|the chosen enemy|the chosen character|the chosen scheme|that side scheme|the attacked minion|the attacked villain)$/.test(s)) return 'that'
	if (/^(a scheme in play|another scheme|a different scheme|a scheme with threat on it)$/.test(s)) return 'scheme'
	if (/^(another side scheme|a different side scheme|a side scheme in play)$/.test(s)) return 'side'
	if (/^(each scheme in play|each other scheme|all schemes)$/.test(s)) return 'eachScheme'
	if (/^(?:each of )?(?:those|the chosen) (?:characters|enemies|minions|allies|heroes|supports)$|^each chosen enemy$/.test(s)) return 'picks'
	if (/^(him|her|them)$/.test(s)) return 'that'
	// a card named on the card: "Criminal Enterprise", "the Red House side scheme"
	const bare = s.replace(/^the /, '').replace(/ (side scheme|environment|main scheme|minion|attachment|support|upgrade|ally|villain)$/, '')
	if (NAMES.cards.has(bare) || NAMES.cards.has(`the ${bare}`)) return `named:${bare}`
	return null
}

/** "+1 DEF this round" also counts in the villain phase; other bonuses end with the phase. */
function lasting(raw: string, st: Step[] | null): Step[] | null {
	if (st && /\b(?:this|the) round\.?$/i.test(raw)) for (const x of st) if (x.k === 'bonus') x.round = true
	return st
}
/** One sentence → steps (null = not understood); the last tries (splits, tidying) when nothing matched. */
function sentence(raw: string, names: string[], villainNames: string[]): Step[] | null {
	const r = sentenceCore(raw, names, villainNames)
	if (r) return lasting(raw, r)
	const s = raw.trim().replace(/^then,?\s*/i, '').replace(/\.$/, '').trim()
	return s ? lasting(raw, fallback(s, names, villainNames)) : r
}

function sentenceCore(raw: string, names: string[], villainNames: string[]): Step[] | null {
	let s = raw
		.trim()
		.replace(/^then,?\s*/i, '')
		.replace(/\.$/, '')
		.trim()
	if (!s) return []
	let m: RegExpMatchArray | null
	if ((m = s.match(/^search your deck and discard pile for a copy of (.+?) and attach it to an enemy$/i)) && NAMES.cards.has(m[1].toLowerCase())) return [{ k: 'fetchOn', name: m[1].toLowerCase() }]
	if ((m = s.match(/^you may discard a copy of (.+?) from your hand to remove (\d+) threat from another scheme$/i))) return [{ k: 'moreFrom', card: m[1].toLowerCase(), n: Number(m[2]) }]
	if ((m = s.match(/^discard each (\w+)(?: and (\w+))? event from your hand$/i))) return [{ k: 'dropHand', traits: [m[1], m[2]].filter(Boolean).map((x) => x.toLowerCase()) }]
	if ((m = s.match(/^find (.+?) and reveal (?:him|her|it)$/i)) && NAMES.minions.has(m[1].toLowerCase())) return [{ k: 'findEnc', name: m[1].toLowerCase(), then: 'reveal' }]
	if ((m = s.match(/^find (.+?) and put (?:him|her) into play$/i))) return [{ k: 'findOwn', name: m[1].toLowerCase() }]
	if ((m = s.match(/^move (\d+) threat from a scheme to here$/i))) return [{ k: 'thwart', n: Number(m[1]), from: 'scheme' }, { k: 'ifDid', steps: [{ k: 'threat', n: Number(m[1]), on: 'thisCard' }] }]
	if (/^that character uses their thw instead of their atk$/i.test(s)) return [{ k: 'powerPlus', n: { expr: 'thw for atk' } }]
	if (/^if you paid for this card using a \[mental\] resource, this thwart ignores the crisis icon(?: \(\[crisis\]\))?$/i.test(s)) return [{ k: 'noop' }] // passes() in engine.ts
	if ((m = s.match(/^find (.+?) and put (?:him|her|it) into play engaged with you$/i)) && NAMES.minions.has(m[1].toLowerCase())) return [{ k: 'findEnc', name: m[1].toLowerCase(), then: 'engage' }]
	if ((m = s.match(/^(?:the player who defeated this scheme|the defeating player) finds (.+?) and deals (?:him|her|it) to themself as a facedown encounter card$/i))) return [{ k: 'findEnc', name: m[1].toLowerCase(), then: 'deal' }]
	if ((m = s.match(/^deal this card to the (.+?) player as a facedown encounter card$/i)) && NAMES.identities.has(m[1].toLowerCase())) return [{ k: 'asPlayer', name: m[1].toLowerCase(), steps: [{ k: 'dealMe' }] }]
	if ((m = s.match(/^deal (.+?) to the attacking player as a facedown encounter card$/i)) && names.some((n) => n.toLowerCase() === m![1].toLowerCase())) return [{ k: 'dealMe' }]
	if ((m = s.match(/^if the discarded card has a ["“]boost["”] ability, (.+)$/i))) {
		const st = sentence(m[1], names, villainNames)
		return st && [{ k: 'ifBoostAbility', steps: st }]
	}
	if ((m = s.match(/^the defeating player discards cards from the top of the encounter deck until an? (.+? minion) is discarded and reveals that minion$/i))) return [{ k: 'encMill', n: 99, until: m[1].replace(/\[|\]/g, '') }, { k: 'thatCard', then: 'reveal' }]
	if ((m = s.match(/^take (\d+) unpreventable damage$/i))) return [{ k: 'dmg', n: Number(m[1]), to: 'hero', sure: true }]
	if (/^engage attached minion$/i.test(s)) return [{ k: 'engageHost' }]
	if ((m = s.match(/^(?:he|she|it) attacks the same character (\d+) additional times$/i))) return [{ k: 'attacksAgain', n: Number(m[1]) }]
	const own = (w: string) => /^your hero$/i.test(w) || NAMES.identities.has(w.toLowerCase())
	if ((m = s.match(/^for each tough status card on (.+?), choose a character you control and ready it$/i)) && own(m[1])) return [{ k: 'pickMany', who: 'tired', max: 'tough' }, { k: 'ready', who: 'picks' }]
	if ((m = s.match(/^you may discard a tough status card from (.+?) to return this event to your hand$/i)) && own(m[1]))
		return [{ k: 'ifStatus', s: 'tough', who: 'hero', steps: [{ k: 'choose', options: [{ label: 'Discard a tough status card to return this event to your hand', steps: [{ k: 'clearStatus', who: 'hero', s: 'tough' }, { k: 'returnSelf' }] }, { label: 'No', steps: [] }] }] }]
	if ((m = s.match(/^deal (.+?) to the (.+?) player as a facedown encounter card$/i)) && NAMES.identities.has(m[2].toLowerCase())) return [{ k: 'asPlayer', name: m[2].toLowerCase(), steps: [{ k: 'findEnc', name: m[1].toLowerCase(), then: 'deal' }] }]
	if ((m = s.match(/^search the encounter deck(, | and )discard pile(, and set-aside area)? for a copy of the (.+?) treachery and shuffle it into your deck$/i))) return [{ k: 'encToDeck', name: m[3].toLowerCase(), ...(m[2] ? { aside: true as const } : {}) }]
	if ((m = s.match(/^the defeating player (discard|draw)s (.+?)(?: of their (deck))?$/i)) && (m[3] || m[1].toLowerCase() === 'draw')) return sentence(`${m[1]} ${m[2]}${m[3] ? ' of your deck' : ''}`, names, villainNames)
	if ((m = s.match(/^search your deck, hand, discard pile, and play area for (.+?) and attach (?:him|her|it) facedown to this card$/i))) return [{ k: 'stashNamed', name: m[1].toLowerCase() }]
	if (/^you cannot ready your identity until your next turn ends$/i.test(s)) return [{ k: 'tired' }]
	if (/^gain a tough status card$/i.test(s)) return [{ k: 'status', s: 'tough', who: 'hero' }]
	if ((m = s.match(/^shuffle the top (\d+) cards of your discard pile into your deck$/i))) return [{ k: 'discardBack', n: Number(m[1]) }]
	if ((m = s.match(/^shuffle the topmost (.+? card) in your discard pile into your deck(?: and (heal \d+ damage from your identity))?$/i))) return [{ k: 'search', what: m[1], zone: 'discard', then: 'shuffle', top: -1 }, ...(m[2] ? (sentence(m[2], names, villainNames) ?? []) : [])]
	if ((m = s.match(/^you may discard an attachment with the text ["“](hero action)["”] or ["“](hero response)\.?["”]$/i))) return [{ k: 'pry', on: 'any', has: ['hero action', 'hero response'], may: true }]
	if ((m = s.match(/^search the top (\d+) cards of your deck for (?:an? |1 )?(.+?) and attach it (?:faceup )?to this card$/i))) return [{ k: 'search', what: m[2], zone: 'deck', top: Number(m[1]), then: 'under' }]
	if ((m = s.match(/^the .+? player searches their hand, deck, discard pile, and play area for (.+?) and places (?:him|her|it|them) faceup beneath this card$/i))) return [{ k: 'stashNamed', name: m[1].toLowerCase() }]
	if (/^when this scheme is defeated, return .+? to (?:her|his|its|their) owner's hand$/i.test(s)) return [{ k: 'noop' }] // discard() does it
	if ((m = s.match(/^put 1 set-aside copy of (.+?) into play engaged with the first player$/i))) return [{ k: 'setAsideIn', name: m[1].toLowerCase() }]
	if ((m = s.match(/^move (?:a|1) [\w-]+ counter from this card to another \[*(\w+)\]* upgrade you control$/i))) return [{ k: 'moveCounter', trait: m[1].toLowerCase() }]
	if ((m = s.match(/^until the end of the turn, heal (\d+) damage from (.+?) each time you deal any amount of damage to an enemy$/i))) return [{ k: 'leech', n: Number(m[1]) }]
	if (/^shuffle your deck\.$/i.test(s)) return [{ k: 'noop' }]
	if ((m = s.match(/^choose that many friendly characters$/i))) return [{ k: 'pickMany', who: 'anyFriendly', max: 'X' }]
	if ((m = s.match(/^(take|deal) (\d+) additional (indirect )?damage$/i))) s = `${m[1]} ${m[2]} ${m[3] ?? ''}damage`
	if ((m = s.match(/^discard the highest[- ]cost (upgrade|support|ally) you control$/i))) return [{ k: 'cost', c: { k: 'cards', act: 'discard', from: 'play', mine: true, what: [{ kind: m[1].toLowerCase() as 'upgrade', top: true }], n: 1, text: s } }]
	if ((m = s.match(/^if no (?:upgrade|support|ally|card) was discarded this way, this card gains surge$/i))) return [{ k: 'surgeIfNot' }]
	if ((m = s.match(/^(place (?:\d+|an?) [\w -]*counters? .+?) \(to a maximum of (\d+)\)$/i))) {
		const st = sentence(m[1], names, villainNames)
		if (st?.length === 1 && st[0].k === 'counter') return [{ ...st[0], max: Number(m[2]) }]
	}
	if ((m = s.match(/^reduce the cost to play that card by (\d+)$/i))) return [{ k: 'cheaper', n: Number(m[1]) }]
	if ((m = s.match(/^attach (?:1|an?) (card|event|aspect card) from your hand facedown here(?: \(to a maximum of (\d+)\))?$/i))) return [{ k: 'tuck', what: m[1].toLowerCase(), ...(m[2] ? { max: Number(m[2]) } : {}) }]
	if ((m = s.match(/^add (up to )?(\d+) cards? attached (?:facedown )?here to your hand$/i))) return [{ k: 'untuck', n: Number(m[2]), ...(m[1] ? { may: true as const } : {}) }]
	if ((m = s.match(/^place 1 card from your discard pile on the bottom of your deck, then (.+)$/i))) {
		const then = sentence(m[1], names, villainNames)
		if (then) return [{ k: 'search', what: 'card', zone: 'discard', then: 'bottom' }, { k: 'ifDid', steps: then }]
	}
	if ((m = s.match(/^exhaust each (\S+) (support|upgrade|ally) in play$/i))) return [{ k: 'exhaustKind', trait: m[1].toLowerCase(), kind: m[2].toLowerCase() }]
	if (/^until the end of the phase, treat this card's printed text box as if it were blank$/i.test(s)) return [{ k: 'hushSelf' }]
	if ((m = s.match(/^swap a card in your hand with the top card of your (deck|discard pile)$/i))) return [{ k: 'swapTop', of: /deck/i.test(m[1]) ? 'deck' : 'discard' }]
	if ((m = s.match(/^heal (\d+) damage from (?:him|her|them) for each [\w -]*counter removed this way$/i))) return [{ k: 'heal', n: { mul: Number(m[1]), count: 'things paid' }, who: 'hero' }]
	if ((m = s.match(/^deal 1 facedown encounter card to (.+)$/i)) && NAMES.identities.has(m[1].toLowerCase())) return [{ k: 'asPlayer', name: m[1].toLowerCase(), steps: [{ k: 'dealEncounter', each: false }] }]
	if ((m = s.match(/^choose and discard (\d+) (events|allies|upgrades|supports) from your hand$/i)))
		return [{ k: 'cost', c: { k: 'cards', act: 'discard', from: 'hand', what: [{ kind: m[2].toLowerCase().replace(/ies$/, 'y').replace(/s$/, '') }], n: Number(m[1]), text: s } }]
	if ((m = s.match(/^discard the (.+) ally from play$/i)) && NAMES.cards.has(m[1].toLowerCase())) return [{ k: 'dropAll', names: [m[1].toLowerCase()], ally: true }]
	if ((m = s.match(/^discard an? (.+) from play$/i)) && NAMES.cards.has(m[1].toLowerCase())) return [{ k: 'dropAll', names: [m[1].toLowerCase()], one: true }]
	if ((m = s.match(/^discard (.+) from play$/i)) && NAMES.cards.has(m[1].toLowerCase())) return [{ k: 'dropAll', names: [m[1].toLowerCase()] }]
	// what powerBody() already understood
	if ((m = s.match(/^⟪plus (-?\d+)(?:\|(.+))?⟫$/))) return [{ k: 'powerPlus', n: m[2] ? eachNum(m[2], Number(m[1]))! : Number(m[1]) }]
	if ((m = s.match(/^⟪cons (none|-?\d+)(?:\|(.+))?⟫$/))) return [{ k: 'powerCons', n: m[1] === 'none' ? 'none' : m[2] ? eachNum(m[2], Number(m[1]))! : Number(m[1]) }]
	if ((m = s.match(/^⟪hand⟫(.+)$/))) return [{ k: 'manual', text: m[1] }]
	if ((m = s.match(/^⟪end ?(cleared|hurt|killed)?⟫(.+)$/))) {
		const st = /^discard that ally$/i.test(m[2]) ? [{ k: 'thatTo', to: 'discard' } as Step] : sentence(m[2], names, villainNames)
		return st && st.length ? [{ k: 'powerEnd', ...(m[1] ? { if: m[1] as 'cleared' } : {}), steps: st }] : null
	}
	if ((m = s.match(/^⟪do (.+)⟫$/))) return [JSON.parse(m[1]) as Step]
	// "if there is at least 10 threat here, …": the game can see that
	if ((m = s.match(/^(?:then,? )?if there (?:is|are) (?:at least (\d+)|(\d+) or more|(no))(\s*\[per_hero\])? (threat|damage) here(?: \((\d+) or more in expert mode\))?, ([\s\S]+)$/i)) && !m[3]) {
		const n = Number(m[1] ?? m[2])
		return [{ k: 'ifHere', what: m[5].toLowerCase() === 'threat' ? 'thr' : 'dmg', n: m[4] ? { per: n } : n, ...(m[6] ? { expert: Number(m[6]) } : {}), steps: m[7].split('; ').flatMap((x) => effect(`${x.replace(/^./, (a) => a.toUpperCase()).replace(/\.$/, '')}.`, names, villainNames)) }]
	}
	if ((m = s.match(/^stun and confuse (a minion|an enemy|that minion|that enemy|the villain)$/i))) {
		const who = whoOf(m[1], names)!
		return [{ k: 'status', s: 'stun', who }, { k: 'status', s: 'conf', who: who === 'villain' ? who : 'that' }]
	}
	if ((m = s.match(/^remove all but (\d+) threat from (?:this scheme|here)$/i))) return [{ k: 'allBut', n: Number(m[1]), on: 'thisCard' }]
	if (/^the players lose the game$/i.test(s)) return [{ k: 'lose' }]
	// Doctor Strange's Invocation deck
	if (/^discard the top card of the invocation deck$/i.test(s)) return [{ k: 'spell', do: 'discard' }]
	if (/^place it back on top of the invocation deck(?: faceup)?$/i.test(s)) return [{ k: 'spell', do: 'back' }]
	if (/^place the top card of the invocation deck facedown under this scheme$/i.test(s)) return [{ k: 'spell', do: 'under' }]
	if (/^shuffle the invocation card under here into the invocation deck$/i.test(s)) return [{ k: 'spell', do: 'return' }]
	if (/^choose a status card in play$/i.test(s)) return [{ k: 'pick', who: 'statused' }]
	if (/^replace that status card with a different status card$/i.test(s)) return [{ k: 'swapStatus' }]
	// Daredevil's Sense deck
	if (/^play the top card of the sense deck as if it were in your hand$/i.test(s)) return [{ k: 'playTop' }]
	if (/^place it on the bottom of the sense deck instead$/i.test(s)) return [{ k: 'noop' }] // moveTo() does it
	if ((m = s.match(/^(you may )?choose any upgrade from the sense deck and play it, ignoring its resource cost$/i))) return [{ k: 'sense', do: 'play', ...(m[1] ? { may: true as const } : {}) }]
	if (/^you may move any number of sense upgrades in play to other cards they can attach to$/i.test(s)) return [{ k: 'sense', do: 'move' }]
	if (/^choose any number of upgrades from the sense deck and put them into play$/i.test(s)) return [{ k: 'sense', do: 'lay' }]
	// "reduce the cost of the next Avenger ally played this phase by 1"
	if ((m = s.match(/^(.+?),? and (reduce the (?:resource )?cost of the next .+)$/i))) {
		const a = sentence(m[1], names, villainNames)
		const b = sentence(m[2], names, villainNames)
		if (a && b) return [...a, ...b]
	}
	if ((m = s.match(/^reduce the (?:resource )?cost of the next (.+?) (?:(?:that player|you) plays?(?: from your hand)?|(played)) this (phase|round|turn) (by|to) (\d+)(?: for each (.+))?$/i)))
		if (m[4] === 'by' || m[5] === '0') return [{ k: 'cheapNext', n: m[4] === 'to' ? 99 : m[6] ? { mul: Number(m[5]), count: m[6] } : Number(m[5]), what: m[1].toLowerCase().replace(/[[\]]/g, ''), until: m[3].toLowerCase() as 'phase', ...(m[2] ? { any: true as const } : {}) }]
	if ((m = s.match(/^remove (an? .+? you control) from the game$/i))) {
		const st = sentence(`discard ${m[1]}`, names, villainNames)
		if (st?.length === 1 && st[0].k === 'cost' && st[0].c.k === 'cards') return [{ k: 'cost', c: { ...st[0].c, act: 'remove', text: s } }]
		const w = m[1].match(/^an? (ally|support|upgrade) you control$/i)
		if (w) return [{ k: 'cost', c: { k: 'cards', act: 'remove', from: 'play', mine: true, what: [{ kind: w[1].toLowerCase() as 'ally' }], n: 1, text: s } }]
	}
	if ((m = s.match(/^if (?:he|she|it) is not in play, find (?:him|her|it) and reveal (?:him|her|it)$/i))) return null // the loop in effect() knows who
	// Storm: the Weather deck and the card in play from it
	if (/^swap your weather support in play with a support of your choice from the weather deck$|^choose a support from the weather deck and put it into play$/i.test(s)) return [{ k: 'weather' }]
	if (/^resolve the ["“]special["”] ability (?:on|of) your weather support(?: in play)?$/i.test(s)) return [{ k: 'special', on: 'weather support', mine: true, one: true }]
	if ((m = s.match(/^if (hurricane|thunderstorm|blizzard) is in play, resolve its ["“]special["”] ability$/i))) return [{ k: 'ifInPlay', name: m[1].toLowerCase(), not: false, steps: [{ k: 'special', on: m[1].toLowerCase(), mine: false, one: true }] }]
	if ((m = s.match(/^generate the printed resource on your (\w+ support)$/i))) return [{ k: 'resource', r: '', on: m[1].toLowerCase() }]
	if ((m = s.match(/^the villain and each minion engaged with you get -(\d+) ATK while attacking you this phase$/i))) return (['villain', 'myMinions'] as const).map((who): Step => ({ k: 'bonus', stat: 'atk', n: -Number(m![1]), who, vsMe: true }))
	if (/^flip to alter-ego form$/i.test(s)) return [{ k: 'toAlter', who: 'hero' }]
	if ((m = s.match(/^((?:place|remove) .+?) and this card gains surge$/i)) && !/ for each | equal to /i.test(m[1])) {
		const st = sentence(m[1], names, villainNames)
		if (st) return [...st, { k: 'surge' }]
	}
	// Spectrum: energy forms
	if (/^change energy forms$/i.test(s)) return [{ k: 'energy' }]
	if (/^change energy forms and draw 1 card$/i.test(s)) return [{ k: 'energy' }, { k: 'draw', n: 1 }]
	if (/^generate the printed resource on your faceup energy form upgrade$/i.test(s)) return [{ k: 'resource', r: '', on: 'energy form' }]
	// Vision, Shadowcat: the mass form upgrade
	if (/^(?:change mass form by flipping|flip) your mass form upgrade(?: over)?$/i.test(s)) return [{ k: 'mass' }]
	if ((m = s.match(/^(?:change|flip your mass form upgrade) to (dense|intangible|solid|phased|assault|stealth)(?: (?:mass|suit) form)?$/i))) return [{ k: 'mass', to: m[1].toLowerCase() }]
	if ((m = s.match(/^(you may )?(?:choose|discard) an attachment((?: on| from) (?:that|the attacking) enemy)? with the text ["“](hero \w+)["”] or ["“](hero \w+)["”]( from that enemy)?(?: and discard (?:that attachment|it))?$/i)))
		return [{ k: 'pry', on: m[2] || m[5] ? 'that' : 'any', has: [m[3].toLowerCase(), m[4].toLowerCase()], ...(m[1] ? { may: true as const } : {}) }]
	if (/^stun the attacking enemy after that attack resolves$/i.test(s)) return [{ k: 'atEnd', steps: [{ k: 'status', s: 'stun', who: 'that' }] }]
	if ((m = s.match(/^the player who defeated this scheme searches the encounter deck, discard pile, and set-aside area for a copy of the (.+?) minion and puts it into play engaged with them$/i))) return [{ k: 'encSearch', what: `${m[1]} minion`, then: 'engage', discard: true }]
	if ((m = s.match(/^search the encounter deck, discard pile, and set-aside area for (.+?) and put it into play$/i)) && NAMES.cards.has(m[1].toLowerCase())) return [{ k: 'encSearch', what: m[1], then: 'play', discard: true }]
	// Angel: two hero forms too, told apart by name
	if ((m = s.match(/^change to (angel|archangel) form$/i))) return [{ k: 'flip', to: m[1].toLowerCase() }]
	if ((m = s.match(/^if you are in (angel|archangel) form, (.+)$/i))) {
		const st = sentence(m[2], names, villainNames)
		if (st) return [{ k: 'ifForm', name: m[1].toLowerCase(), steps: st }]
	}
	if (/^if you are angel, this thwart ignores the crisis icon(?: \(\[crisis\]\))? and the patrol keyword$/i.test(s)) return [{ k: 'noop' }] // passes() in engine.ts
	if (/^ignore each boost icon(?: \(\[boost\]\))? and each "Boost" ability for this attack$/i.test(s)) return [{ k: 'forAttack', noBoost: true }]
	if ((m = s.match(/^gain retaliate (\d+) for this attack$/i))) return [{ k: 'forAttack', retaliate: Number(m[1]) }]
	if (/^take indirect damage equal to that event's printed cost$/i.test(s)) return [{ k: 'spread', n: { expr: "that card's printed cost" } }]
	if ((m = s.match(/^if that event has the (\w+) trait, this card gains surge$/i))) return [{ k: 'surgeIfThat', trait: m[1].toLowerCase() }]
	// Ant-Man, Wasp: two hero forms
	if ((m = s.match(/^change to your (giant|tiny|other) hero form$/i))) return [{ k: 'flip', to: m[1].toLowerCase() }]
	if (/^you cannot change form until your next turn ends$/i.test(s)) return [{ k: 'noFlip' }]
	if ((m = s.match(/^if you are in (giant|tiny) hero form, (.+)$/i))) {
		const st = sentence(m[2], names, villainNames)
		if (st) return [{ k: 'ifTrait', trait: m[1], yes: st, no: [] }]
	}
	if ((m = s.match(/^(.+?) if you are in (giant|tiny) hero form or (.+?) if you are in (giant|tiny) hero form$/i))) {
		const a = sentence(m[1], names, villainNames)
		const b = sentence(m[3], names, villainNames)
		if (a && b) return [{ k: 'ifTrait', trait: m[2], yes: a, no: [] }, { k: 'ifTrait', trait: m[4], yes: b, no: [] }]
	}
	if ((m = s.match(/^(remove \d+ threat from a scheme) \((remove a total of \d+ threat divided among schemes as you choose) instead if you are in (giant|tiny) hero form\)$/i))) {
		const a = sentence(m[2], names, villainNames)
		const b = sentence(m[1], names, villainNames)
		if (a && b) return [{ k: 'ifTrait', trait: m[3], yes: a, no: b }]
	}
	if ((m = s.match(/^deal a total of (\d+) damage divided among enemies(?: as)? you choose$/i))) return [{ k: 'split', of: 'dmg', n: Number(m[1]) }]
	if ((m = s.match(/^remove a total of (?:up to )?(\d+) threat (?:divided among|from among) schemes \(?as you choose\)?$/i))) return [{ k: 'split', of: 'thwart', n: Number(m[1]) }]
	if ((m = s.match(/^shuffle up to (\d+) cards? (with a printed \[\w+\] resource) from your discard pile into your deck$/i))) return [{ k: 'search', what: `card ${m[2]}`, zone: 'discard', then: 'shuffle', may: true, upTo: Number(m[1]) }]
	if ((m = s.match(/^discard cards from the encounter deck until a card from the (.+? set) is discarded this way$/i))) return [{ k: 'encMill', n: 99, until: m[1].toLowerCase() }]
	if ((m = s.match(/^search the encounter deck, discard pile, and set-aside area for (?:1 copy of )?(.+?) and reveal (?:it|him|her)$/i))) return [{ k: 'encSearch', what: m[1], then: 'reveal', discard: true }]
	if ((m = s.match(/^if (.+?) is in play, (?:he|she|it) activates against you$/i)) && NAMES.cards.has(m[1].toLowerCase())) return [{ k: 'ifInPlay', name: m[1].toLowerCase(), not: false, steps: [{ k: 'foeActivates', name: m[1].toLowerCase() }] }]
	if (/^take damage equal to its ATK$/i.test(s)) return [{ k: 'dmg', n: { expr: "that enemy's ATK" }, to: 'hero' }]
	if ((m = s.match(/^if (.+?) is in play, (?:he|she|it) (schemes|attacks you)$/i)) && NAMES.cards.has(m[1].toLowerCase())) return [{ k: 'ifInPlay', name: m[1].toLowerCase(), not: false, steps: [{ k: 'enemyAttacks', who: `named:${m[1].toLowerCase()}`, ...(/^s/i.test(m[2]) ? { scheme: true as const } : {}) }] }]
	if ((m = s.match(/^search your hand, deck, discard pile, and play area for (.+?) and place it facedown under this card$/i))) return [{ k: 'stashNamed', name: m[1].toLowerCase() }]
	if ((m = s.match(/^the player who defeated this scheme searches the encounter deck(?:, discard pile, and set-aside area| and discard pile) for (?:an? )?(.+?) and reveals it$/i))) return [{ k: 'encSearch', what: m[1], then: 'reveal', discard: true }]
	// "a Cyclops card": one of that hero's own
	if ((m = s.match(/^choose an? (.+?) card in your discard pile and add it to your hand$/i)) && NAMES.identities.has(m[1].toLowerCase())) return [{ k: 'search', what: `${m[1]} card`, zone: 'discard', then: 'hand' }]
	if (/^discard a card from your hand with the highest cost$/i.test(s)) return [{ k: 'cost', c: { k: 'cards', act: 'discard', from: 'hand', what: [{ kind: 'card', top: true }], n: 1, text: 'discard a card with the highest cost' } }]
	// an obligation that waits for your next event: parse() adds the tax and what discards it
	if (/^the next event you play costs \d+ additional resources$/i.test(s) || /^discard this obligation after you play an event$/i.test(s)) return [{ k: 'noop' }]
	if ((m = s.match(/^discard each (?:card with a printed )?\[(\w+)\] resource from your hand$/i))) return [{ k: 'dropRes', r: m[1][0].toLowerCase() }]
	if ((m = s.match(/^discard (.+) and (.+) from play$/i)) && [m[1], m[2]].every((x) => NAMES.cards.has(x.toLowerCase()))) return [{ k: 'dropAll', names: [m[1], m[2]].map((x) => x.toLowerCase()) }]
	if (/^if (?:you discarded no cards|neither was discarded) this way, this card gains surge$/i.test(s)) return [{ k: 'surgeIfNot' }]
	if ((m = s.match(/^place (\d+) acceleration tokens? here$/i))) return [{ k: 'accelHere', n: Number(m[1]) }]
	if ((m = s.match(/^(.+?) attacks the player with the fewest remaining hit points(?: \([^)]*\))?\s*$/i)) && NAMES.cards.has(m[1].toLowerCase())) return [{ k: 'hunt', name: m[1].toLowerCase() }]
	if (/^if that attack defeats a character or not? attack was made this way, this card gains surge$/i.test(s)) return [{ k: 'surgeIfKill' }]
	if ((m = s.match(/^if you are in alter-ego form, (.+)$/i))) {
		const st = sentence(m[1], names, villainNames)
		if (st?.length) return [{ k: 'branch', mode: 'form', rows: [{ cond: 'alter-ego form', steps: st }] }]
	}
	if (names[0] !== '\u0000' && (m = s.match(/^heal (\d+) damage$/i))) return [{ k: 'heal', n: Number(m[1]), who: 'hero' }]
	if (/^play that event, ignoring its resource cost$/i.test(s)) return [{ k: 'playThat' }]
	if (/^play a card from your hand, ignoring its resource cost$/i.test(s)) return [{ k: 'playFree' }]
	if ((m = s.match(/^discard cards from the top of the encounter deck equal to (that card's printed resource cost|the number of boost icons on that card)$/i)))
		return /boost/i.test(m[1]) ? [{ k: 'countThat' }, { k: 'encMill', n: { expr: m[1] } }] : [{ k: 'encMill', n: { expr: m[1] } }]
	if ((m = s.match(/^for each star icon ?(?:\(\[star\]\) )?in the boost area discarded this way, place (\d+) threat on the main scheme$/i))) return [{ k: 'threat', n: { expr: 'milled:star', mul: Number(m[1]) }, on: 'main' }]
	if (/^deal that minion to the first player as a facedown encounter card$/i.test(s)) return [{ k: 'dealThat' }]
	if (/^that enemy activates against you$/i.test(s)) return [{ k: 'foeActivates', name: '', that: true }]
	if (/^(?:you|your hero|[\w. -]+) does not exhaust to defend until the end of the phase$/i.test(s)) return [{ k: 'tireless' }]
	if (/^if that character is a hero, they also change to alter-ego form$/i.test(s)) return [{ k: 'toAlter', who: 'that' }]
	if ((m = s.match(/^shuffle each (.+?) from the encounter discard pile into the encounter deck$/i))) return [{ k: 'encReshuffle', what: m[1].toLowerCase() }]
	if (/^discard the highest printed cost card from your hand and take indirect damage equal to its cost$/i.test(s))
		return [...sentence('discard a card from your hand with the highest cost', names, villainNames)!, { k: 'dmg', n: { expr: 'the printed cost of the discarded card' }, to: 'hero' }]
	if ((m = s.match(/^if (\d+) or more boost icons were discarded this way, (.+)$/i))) {
		const st = sentence(m[2], names, villainNames)
		if (st) return [{ k: 'ifBoosts', n: Number(m[1]), steps: st }]
	}
	// Hex Bolt: its list is put on one line by parse()
	if ((m = s.match(/^for each card discarded this way that has boost icons equal to: (.+)$/i))) {
		const rows = m[1].split(/\s*;\s*/).map((r) => r.match(/^(\d+)(\+?), (.+)$/)).map((r) => r && { n: Number(r[1]), ...(r[2] ? { more: true as const } : {}), steps: sentence(r[3], names, villainNames) })
		if (rows.every((r) => r?.steps)) return [{ k: 'byBoosts', rows: rows as { n: number; more?: true; steps: Step[] }[] }]
	}
	if (/^place a status card on a character$/i.test(s))
		return [{ k: 'choose', options: ([['Stun a character', 'stun'], ['Confuse a character', 'conf'], ['Give a character a tough status card', 'tough']] as const).map(([label, st]) => ({ label, steps: [{ k: 'status', s: st, who: 'anyone' }] })) }]
	if ((m = s.match(/^if this attack defeats an enemy, you may take (\d+) damage to repeat this ability$/i))) return [{ k: 'powerEnd', if: 'killed', steps: [{ k: 'again', hurt: Number(m[1]) }] }]
	if ((m = s.match(/^until the end of the phase, while (.+?) or (.+?) is making a basic attack against that enemy, they get \+(\d+) ATK for that attack$/i))) return [{ k: 'prey', by: [m[1], m[2]].map((x) => x.toLowerCase()), n: Number(m[3]) }]
	if ((m = s.match(/^place (\d+) threat here for each (?:tough status card discarded this way|thing paid)$/i))) return [{ k: 'threat', n: { mul: Number(m[1]), count: 'thing paid' }, on: 'thisCard' }]
	if ((m = s.match(/^discard each stunned and confused status card from (.+)$/i)) && whoOf(m[1], names)) return (['stun', 'conf'] as const).map((k) => ({ k: 'clearStatus', who: whoOf(m![1], names)!, s: k, all: true }))
	if ((m = s.match(/^for this activation, the villain gets \+(\d+) SCH and \+\1 ATK for each (upgrade you control)$/i))) return [{ k: 'attackPlus', n: { mul: Number(m[1]), count: m[2] }, stat: 'atk' }]
	if ((m = s.match(/^search your collection for 1 (\w+) upgrade from any aspect and attach it facedown here$/i))) return [{ k: 'collect', trait: m[1].toLowerCase() }]
	// "Deal 1 damage to the attacker for each boost icon discarded this way"
	if ((m = s.match(/^(?:take|deal) (\d+) (?:indirect )?damage(?: to (.+?))? for each (.+)$/i))) {
		const n = eachNum(m[3].replace(/^printed (?=resource)/i, ''), Number(m[1]))
		const to = m[2] ? whoOf(m[2], names) : 'hero'
		if (n && to) return [{ k: 'dmg', n, to }]
	}
	// "Place 1 threat on the main scheme for each different card type discarded this way"
	if ((m = s.match(/^place (\d+) (?:additional )?threat (?:on )?(.+?) for each (.+ discarded this way)$/i))) {
		const n = eachNum(m[3], Number(m[1]))
		const on = whoOf(m[2], names)
		if (n && on) return [{ k: 'threat', n, on }]
	}
	if (/^(?:in player order, )?each player places a random card from their hand facedown here$/i.test(s)) return [{ k: 'stash' }]
	if (/^return each facedown card here to its owner's hand$/i.test(s)) return [{ k: 'unstash' }]
	if (/^discard half of the cards in your hand, rounded down$/i.test(s)) return [{ k: 'discardHand', n: 'half', random: false, each: false }]
	if ((m = s.match(/^discard (.+?) from your hand or (?:from )?play$/i)) && NAMES.cards.has(m[1].toLowerCase())) return [{ k: 'dropNamed', name: m[1] }]
	if ((m = s.match(/^if (?:(the villain is making)|this (?:card )?resolves during) an undefended attack, (.+)$/i))) {
		const st = sentence(m[2], names, villainNames)
		if (st && st.length) return [{ k: 'ifUndefended', ...(m[1] ? { villain: true as const } : {}), steps: st }]
	}
	if ((m = s.match(/^each player who (?:was not attacked this way|is not (engaged) with a minion) (searches .+)$/i))) {
		const st = sentence(`each player ${m[2]}`, names, villainNames)
		if (st?.length === 1 && st[0].k === 'forEachPlayer') return [{ k: 'eachSpared', but: m[1] ? 'engaged' : 'attacked', steps: st[0].steps }]
	}
	if (/^the enemy with the highest ATK attacks the hero or ally with the highest ATK$/i.test(s)) return [{ k: 'topAttack' }]
	// (X = what was paid before the "→")
	if ((m = s.match(/^deal (\d+) damage to X enemies$/i))) return [{ k: 'pickMany', who: 'enemy', max: 'X' }, { k: 'dmg', n: Number(m[1]), to: 'picks' }]
	if ((m = s.match(/^discard (?:(?:the top )?X cards from(?: the top of)? your deck, where X is|cards from the top of your deck equal to) (.+)$/i)) && knownExpr(m[1])) return [{ k: 'mill', n: { expr: m[1] } }]
	if (/^place X [\w ]*counters? here$/i.test(s)) return [{ k: 'counter', n: 'X' }]
	if (/^prevent X of that damage$/i.test(s)) return [{ k: 'prevent', n: 'X' }]
	if (/^return that (?:event|card) to your hand$/i.test(s)) return [{ k: 'thatTo', to: 'hand' }]
	// setup: "Put The Champion environment card and The Challengers environment card into play, each with its … side faceup"
	if ((m = s.match(/^put the (.+?) environment(?: card)?(?: and the (.+?) environment(?: card)?)? into play(, (?:each with its )?\[?\[?[\w ]+\]?\]? side faceup)?$/i)) && (m[2] || m[3]))
		return [m[1], m[2]].filter(Boolean).map((what): Step => ({ k: 'encSearch', what, then: 'play', discard: false }))
	if (/^set (.+)'s hit point dial to (his|her|its) printed hit points?( value)?$/i.test(s)) return [{ k: 'setHp', who: 'villain', n: 'printed' }]
	if ((m = s.match(/^(.+?) if you are in hero form$/i))) {
		const st = sentence(m[1], names, villainNames)
		if (st && st.length) return [{ k: 'ifHero', steps: st }]
	}
	// "If you take no damage from that attack, …": waits until the attack is over
	if ((m = s.match(/^if (?:you|your hero|it|he|she) takes? no damage from (?:that|this|the) attack, (.+)$/i))) {
		const st = sentence(m[1], names, villainNames)
		if (st && st.length) return [{ k: 'noDamage', steps: st }]
	}
	// a two-sided card that turns itself over (an identity's "flip" is changing form)
	if (names[0] === '\u0000') {
		if (/^flip this card( over)?$/i.test(s)) return [{ k: 'flipSelf' }]
		if (/^flip this card, then set .+? hit point dial to (?:his|her|its|their) printed hit points$/i.test(s)) return [{ k: 'flipSelf' }, { k: 'heal', n: 'all', who: 'thisCard' }]
		if (/^flip this card\b/i.test(s)) return null
	}
	const W = String.raw`(.+?)`
	// "(8 damage instead if you have the Aerial trait)": ask whether the condition holds
	if ((m = s.match(/^(.*?)\s*\((\d+)\s*([^)]*?) instead if ([^)]*)\)(.*)$/i))) {
		const base = sentence(m[1] + m[5], names, villainNames)
		const alt = sentence((m[1] + m[5]).replace(/\d+/, m[2]), names, villainNames)
		// the game knows how many players there are
		if (base && alt && /^this is a single-player game$|^there is only one player$/i.test(m[4].trim())) return [{ k: 'ifSolo', yes: alt, no: base }]
		const tr = m[4].trim().match(/^(you have|.+? has) the \[?\[?(\w[\w.'-]*)\]?\]? trait$/i)
		if (base && alt && tr && (/^you /i.test(tr[1]) || NAMES.identities.has(tr[1].slice(0, -4).toLowerCase()))) return [{ k: 'ifTrait', trait: tr[2], yes: alt, no: base }]
		if (base && alt && /^this is the final step of this sequence$/i.test(m[4].trim())) return [{ k: 'ifFinal', yes: alt, no: base }]
		if (base && alt) return [{ k: 'choose', options: [{ label: `Yes: ${m[4]} (${m[2]} ${m[3]})`.trim(), steps: alt }, { label: 'No', steps: base }] }]
	}
	if ((m = s.match(/^(.*?)\s*\((?:draw|deal|remove|heal) (\d+) [^)]*? instead if ([^)]*)\)(.*)$/i))) {
		const base = sentence(m[1] + m[4], names, villainNames)
		const alt = sentence((m[1] + m[4]).replace(/\d+/, m[2]), names, villainNames)
		if (base && alt) return [{ k: 'choose', options: [{ label: `Yes: ${m[3]} (${m[2]})`, steps: alt }, { label: 'No', steps: base }] }]
	}
	// "… for each Drone minion engaged with you": the number is counted when it happens
	if ((m = s.match(/^(.*?\b)(\d+)(\s*\[per_hero\])?( .*?) for each (.+?)(?: (?:discarded|placed|dealt) this way)?$/i)) && !/this way$/i.test(s) && !/for this (?:attack|activation|scheme)$|acceleration tokens? here/i.test(s)) {
		const st = sentence(m[1] + m[2] + m[4], names, villainNames)
		if (st && st.length === 1 && 'n' in st[0] && typeof (st[0] as { n: unknown }).n === 'number') {
			;(st[0] as { n: Num }).n = { mul: Number(m[2]), count: m[5], ...(m[3] ? { per: true } : {}) } as Num
			return st
		}
	}
	// "Choose one: remove 2 threat from a scheme, draw 3 cards, or deal 4 damage to an enemy."
	if ((m = s.match(/^choose one:\s*(.+)$/i)) && !/•/.test(s)) {
		const opts = m[1].split(/,\s*(?:or\s+)?|\s+or\s+/).map((o) => o.trim()).filter(Boolean)
		const steps = opts.map((o) => ({ label: o, steps: sentence(o, names, villainNames) }))
		if (steps.every((o) => o.steps)) return [{ k: 'choose', options: steps.map((o) => ({ label: o.label, steps: o.steps! })) }]
	}
	if ((m = s.match(/^choose a player to draw (\d+|a) cards?$/i))) return [{ k: 'choosePlayer' }, { k: 'draw', n: /^\d+$/.test(m[1]) ? Number(m[1]) : 1 }]
	if ((m = s.match(/^look at the top (\d+) cards of your deck\. add (\d+|one) (?:of them )?to your hand and discard the (?:others?|rest)$/i)))
		return [{ k: 'lookTop', n: Number(m[1]) }]
	if ((m = s.match(/^deal damage to (.+?) equal to your hero's (ATK|THW)$/i))) {
		const w = whoOf(m[1], names)
		return w ? [{ k: 'dmg', n: 'X', to: w }] : null
	}
	if ((m = s.match(/^(each|every) (.+?) minion (engaged with (?:you|your hero)|in play) attacks(?: you| your hero| the hero it is engaged with)?$/i)))
		return [{ k: 'traitAttack', trait: m[2], mine: /engaged/i.test(m[3]) }]
	if ((m = s.match(/^each character (?:that player|you) controls? gets \+(\d+) (THW|ATK|DEF) and \+(\d+) (THW|ATK|DEF) until the end of the phase$/i)))
		return [{ k: 'bonus', stat: m[2].toLowerCase() as 'atk', n: Number(m[1]), who: 'eachFriendly' }, { k: 'bonus', stat: m[4].toLowerCase() as 'atk', n: Number(m[3]), who: 'eachFriendly' }]
	if (/^the players win the game$/i.test(s)) return [{ k: 'win' }]
	// ── hero kits, most popular heroes first (tools/popular.ts)
	if ((m = s.match(/^(.*?)\s*\((?:from|to|on) each (\w+(?: \w+)?) instead if you have the \[?\[?(\w+)\]?\]? trait\)$/i))) {
		const base = sentence(m[1], names, villainNames)
		const alt = sentence(m[1].replace(/\b(a|an) (\w+)$/i, `each $2`), names, villainNames)
		if (base && alt) return [{ k: 'ifTrait', trait: m[3], yes: alt, no: base }]
	}
	if (/^cancel all of its effects and discard it$/i.test(s)) return [{ k: 'cancel' }]
	if ((m = s.match(/^(?:this|that) attack deals (\d+) additional damage(?: to that enemy)?(?: and gains (overkill|piercing|ranged))?$/i)))
		return [{ k: 'dmg', n: Number(m[1]), to: 'that' }, ...(m[2] ? [{ k: 'attackGains', kw: m[2].toLowerCase() } as Step] : [])]
	if ((m = s.match(/^(?:you|your hero) gets? \+(\d+) (ATK|THW|DEF) until the end of (?:this|the) (?:turn|phase|round)$/i))) return [{ k: 'bonus', stat: m[2].toLowerCase() as 'atk', n: Number(m[1]), who: 'hero' }]
	if ((m = s.match(/^if you have the \[?\[?([\w.'-]+)\]?\]? trait, (.+)$/i))) {
		// "; " = "Then, …" (Burning Hunger)
		const st = m[2].split('; ').map((x) => sentence(x, names, villainNames))
		if (st.every(Boolean)) return [{ k: 'ifTrait', trait: m[1], yes: st.flat() as Step[], no: [] }]
	}
	if (/^engage that (?:enemy|minion)$/i.test(s)) return [{ k: 'engageThat' }]
	if (/^(?:he|she) attacks each minion in play$/i.test(s)) return [{ k: 'sweep' }]
	if ((m = s.match(/^for each thing paid, (.+)$/i)) && /^choose an enemy and deal \d+ damage to it$/i.test(m[1])) return [{ k: 'perPaid', steps: [{ k: 'dmg', n: Number(m[1].match(/\d+/)![0]), to: 'enemy' }] }]
	if (/^draw up to your (?:printed )?hand size$/i.test(s)) return [{ k: 'drawUp' }]
	if ((m = s.match(/^put (?:a|an|1) (.+?) from your discard pile on top of your deck$/i))) return [{ k: 'search', what: m[1], zone: 'discard', then: 'top' }]
	if (/^look at the top card of the encounter deck$/i.test(s)) return [{ k: 'lookEnc' }]
	if (/^deal this card to yourself as a facedown encounter card$/i.test(s)) return [{ k: 'dealMe' }]
	if (/^(?:: )?look at the top card of any deck$/i.test(s)) return [{ k: 'peek' }]
	if ((m = s.match(/^(?:you|he|she) gains? \[?\[?(aerial)\]?\]? until the end of the (phase|round)$/i))) return [{ k: 'gainTrait', trait: m[1], ...(m[2] === 'round' ? { round: true as const } : {}) }]
	if ((m = s.match(/^for each boost icon on that card, (remove|deal) (\d+) additional (threat from|damage to) (?:the chosen|that) (scheme|enemy)$/i)))
		return [m[1].toLowerCase() === 'remove' ? { k: 'thwart', n: { expr: 'milled:boost', mul: Number(m[2]) }, from: 'that' } : { k: 'dmg', n: { expr: 'milled:boost', mul: Number(m[2]) }, to: 'that' }]
	if (/^cancel (?:that|this) attack$/i.test(s)) return [{ k: 'cancelAttack' }]
	if (/^prevent all damage from (?:this|that) attack$/i.test(s)) return [{ k: 'prevent', n: 'all' }]
	if (/^ready that identity$/i.test(s)) return [{ k: 'ready', who: 'hero' }]
	if ((m = s.match(/^ready (?:(.+?) and )?each (\w+) (upgrade|support|ally) you control$/i))) {
		const out: Step[] = []
		if (m[1]) {
			const w = whoOf(m[1], names)
			if (!w) return null
			out.push({ k: 'ready', who: w })
		}
		out.push({ k: 'readyKind', trait: m[2], kind: m[3].toLowerCase() })
		return out
	}
	if ((m = s.match(/^(remove|deal|place) (\d+) threat (?:from|on) the scheme with the (least|most) threat$/i)) || (m = s.match(/^(remove) (\d+) threat from the scheme with the (least|most) threat$/i)))
		return [m[1].toLowerCase() === 'place' ? { k: 'threat', n: Number(m[2]), on: m[3].toLowerCase() === 'least' ? 'leastScheme' : 'mostScheme' } : { k: 'thwart', n: Number(m[2]), from: m[3].toLowerCase() === 'least' ? 'leastScheme' : 'mostScheme' }]
	if ((m = s.match(/^if that (enemy|character|minion|villain) has a (stun|confuse|tough) status card, (.+)$/i))) {
		const st = sentence(m[3].replace(/\bit\b/g, `that ${m[1]}`), names, villainNames)
		if (st) return [{ k: 'ifStatus', s: m[2].toLowerCase() === 'confuse' ? 'conf' : (m[2].toLowerCase() as 'stun'), who: 'that', steps: st }]
	}
	if ((m = s.match(/^look at the top card of your deck\. if (?:that card|it) is an? (.+?), draw it$/i))) return [{ k: 'drawTopIf', what: m[1] }]
	if ((m = s.match(/^return the bottommost (.+?) from your discard pile to your hand$/i)) || (m = s.match(/^return the topmost (.+?) from your discard pile to your hand$/i)))
		return [{ k: 'search', what: m[1], zone: 'discard', then: 'hand', top: /bottommost/i.test(s) ? -2 : -1 }]
	if ((m = s.match(/^(.+?) gets? \+(\d+) (ATK|THW|DEF) for (?:that|this) (?:attack|thwart|defense|use)$/i)) && (whoOf(m[1], names) === 'hero' || names.slice(0, 2).includes(m[1])))
		return [{ k: 'bonus', stat: m[3].toLowerCase() as 'atk', n: Number(m[2]), who: 'hero' }]
	if ((m = s.match(/^give each of those (?:characters|enemies|minions) a tough status card$/i))) return [{ k: 'status', s: 'tough', who: 'picks' as Who }]
	if ((m = s.match(/^for each (printed \[(energy|mental|physical|wild)\] resource|card|boost icon|resource icon|printed resource)s?(?: \(\[boost\]\))? discarded this way, (deal|remove|draw|heal) (\d+) (?:additional )?(damage to|threat from|cards?|damage from) ?(.*)$/i))) {
		const kind = m[2] ? m[2].toLowerCase() : /boost/i.test(m[1]) ? 'boost' : /resource/i.test(m[1]) ? 'resource' : 'card'
		const n: Num = { expr: `milled:${kind}`, mul: Number(m[4]) }
		const verb = m[3].toLowerCase()
		const tgt = m[6] ? (whoOf(m[6], names) ?? (/^that (enemy|scheme|character)$/i.test(m[6]) ? 'that' : null)) : null
		if (verb === 'deal' && tgt) return [{ k: 'dmg', n, to: tgt }]
		if (verb === 'remove' && tgt) return [{ k: 'thwart', n, from: tgt }]
		if (verb === 'heal' && tgt) return [{ k: 'heal', n, who: tgt }]
		if (verb === 'draw') return [{ k: 'draw', n }]
	}
	if ((m = s.match(/^discard (.+?) instead$/i)) && (names.includes(m[1]) || /^this card$/i.test(m[1]))) return [{ k: 'discardSelf' }]
	if (/^generate the resources of the top card (?:in|of) your discard pile$/i.test(s)) return [{ k: 'resTopDiscard' }]
	if ((m = s.match(/^return the topmost (.+?) in your discard pile to your hand$/i))) return [{ k: 'search', what: m[1], zone: 'discard', then: 'hand', top: -1 }]
	if ((m = s.match(/^(?:(you|he|she|[^,]+?) )?gains? the \[?\[?(\w+)\]?\]? trait(?: until the end of the (phase|round|turn))?$/i)) && (!m[1] || /^(you|he|she)$/i.test(m[1]) || (m[3] && NAMES.identities.has(m[1].toLowerCase()))))
		return [{ k: 'gainTrait', trait: m[2], ...(m[3] === 'round' ? { round: true as const } : {}) }]
	if ((m = s.match(/^choose up to (\d+) (?:different )?(enemies|minions|characters|schemes)$/i))) {
		const w = ({ enemies: 'enemy', minions: 'minion', characters: 'character', schemes: 'scheme' } as Record<string, Who>)[m[2].toLowerCase()]
		return [{ k: 'pickMany', who: w, max: Number(m[1]) }]
	}
	if ((m = s.match(/^deal (\d+) damage to each of them$/i))) return [{ k: 'dmg', n: Number(m[1]), to: 'picks' as Who }]
	if ((m = s.match(/^remove (\d+) threat from each of them$/i))) return [{ k: 'thwart', n: Number(m[1]), from: 'picks' as Who }]
	if ((m = s.match(/^return (.+?)(?: from play)? to your hand$/i)) && NAMES.cards.has(m[1].toLowerCase()) && !names.includes(m[1])) return [{ k: 'returnNamed', name: m[1] }]
	if ((m = s.match(/^shuffle (\d+|a|an|one) (.+?) (?:cards? )?from you[r]? discard pile into your deck$/i)))
		return Array.from({ length: /^\d+$/.test(m[1]) ? Number(m[1]) : 1 }, () => ({ k: 'search', what: NAMES.identities.has(m![2].toLowerCase()) ? `${m![2]} card` : m![2], zone: 'discard', then: 'shuffle' }) as Step)
	if ((m = s.match(/^choose up to (\d+) (?:different )?cards in your discard pile and shuffle them into your deck$/i)))
		return Array.from({ length: Number(m[1]) }, () => ({ k: 'search', what: 'card', zone: 'discard', then: 'shuffle', may: true }) as Step)
	if (/^cancel (?:the effects of|all of the effects of|the "?when revealed"? (?:effects|ability) of) that (?:treachery|card)(?: and discard it)?$/i.test(s)) return [{ k: 'cancel' }]
	if ((m = s.match(/^move (\d+) damage from your (?:hero|identity) to an enemy$/i))) return [{ k: 'moveDmg', n: Number(m[1]) }]
	if ((m = s.match(/^deal (\d+) damage to the villain and to each enemy engaged with (?:you|that player)$/i))) return [{ k: 'dmg', n: Number(m[1]), to: 'villain' }, { k: 'dmg', n: Number(m[1]), to: 'myMinions' }]
	// scenario setup: "Set the Hide! treachery and each Morlock ally aside." / the villain deck
	if ((m = s.match(/^set (?:the |each )?(.+?) aside(?:,? out of play)?$/i)) && !/modular|encounter set/i.test(m[1]))
		return [{ k: 'setAside', what: m[1].split(/,\s*(?:and\s+)?|\s+and\s+/).map((x) => x.replace(/^(the|each|every|all) /i, '').trim()).filter(Boolean) }]
	if (/^shuffle the villains together\s*(?:\(without looking\))?\s*to create the villain deck$/i.test(s)) return [{ k: 'villainDeck' }]
	if (/^shuffle the (?:four )?(?:\[\[)?horsemen(?:\]\])? villains, then reveal them in a row from left to right$/i.test(s)) return [{ k: 'villainRow' }]
	// villainRow puts the counter on the leftmost villain itself
	if (/^place the active counter on the leftmost villain(?: \(see rulebook\))?$/i.test(s)) return []
	if (/^each player reveals a random side scheme from the .+ encounter set$/i.test(s)) return [{ k: 'randomSides' }]
	if (/^move the active counter to the next villain$/i.test(s)) return [{ k: 'nextVillain' }]
	if (/^advance to stage \d+A$/i.test(s)) return [{ k: 'advanceScheme' }]
	if ((m = s.match(/^this card gets \+(\d+|X) boost icons?(?: \(\[boost\]\))?(?:,? where X is (?:equal to )?(.+?))?(?: for this activation)?$/i)))
		return [{ k: 'boostPlus', n: m[1] === 'X' ? (m[2] ? { expr: m[2] } : 0) : Number(m[1]) }]
	if ((m = s.match(/^if you control (?:a|an) (.+?), (.+)$/i))) {
		const st = sentence(m[2].replace(/\bit\b/g, 'that ally'), names, villainNames)
		if (st) return [{ k: 'ifControl', what: m[1], steps: st }]
	}
	if ((m = s.match(/^spend (\d+|a|an) resources? of any type$/i))) return [{ k: 'spendRes', r: 'any', n: /^\d+$/.test(m[1]) ? Number(m[1]) : 1 }]
	if ((m = s.match(/^each player puts (\d+|a|an) set-aside (.+?) into play under their control(?: \((\d+) set-aside .+? instead if this is a single-player game\))?$/i)))
		return [{ k: 'fromSetAside', what: m[2].replace(/s$/, ''), n: /^\d+$/.test(m[1]) ? Number(m[1]) : 1, solo: m[3] ? Number(m[3]) : undefined, each: true }]
	if ((m = s.match(/^shuffle (?:the )?(.+?) (?:from the encounter discard pile )?into the encounter deck$/i)) && NAMES.cards.has(m[1].toLowerCase().replace(/ (treachery|minion|attachment|side scheme|environment)$/, '')))
		return [{ k: 'encShuffleIn', what: m[1], fromDiscard: /discard pile/i.test(s) }]
	if ((m = s.match(/^if the previous stage was advanced by (\w+) counters, (.+)$/i))) {
		const st = sentence(m[2], names, villainNames)
		if (st) return [{ k: 'ifAdvanced', how: 'counters', steps: st }]
	}
	if ((m = s.match(/^give each (.+?) (ally|minion|character) a tough status card$/i)) && !/^(friendly|other)$/i.test(m[1])) return [{ k: 'toughTrait', trait: m[1], kind: m[2].toLowerCase() === 'character' ? 'ally' : m[2].toLowerCase() }]
	if (/put it under here$/i.test(s) || /^discard each minion that shares a title with the top villain of the villain deck$/i.test(s)) return [{ k: 'noop' }] // Routed: the engine routes defeated villains
	if (/^the villain activates against each player in player order$/i.test(s)) return [{ k: 'activate', mode: 'activate' }]
	if (/^the top card of (?:this|the villain) deck is in play$/i.test(s)) return [{ k: 'noop' }]
	// Bishop
	if (/^add each resource card discarded this way to your hand$/i.test(s)) return [{ k: 'addMilled', only: 'resource' }]
	if (/^discard an equal number of cards from the top of your deck$/i.test(s)) return [{ k: 'mill', n: { expr: 'the damage dealt' } }]
	if (/^shuffle each resource card in your discard pile into your deck$/i.test(s)) return [{ k: 'discardBack', n: 99, only: 'resource' }]
	if (/^discard this card and each resource card from your hand$/i.test(s)) return [{ k: 'discardHand', n: 99, random: false, each: false, only: 'resource' }]
	if (/^discard a card in your hand with the most printed resource icons$/i.test(s)) return [{ k: 'discardHand', n: 1, random: false, each: false, only: 'most' }]
	if ((m = s.match(/^heal (\d+) damage from [\w' -]+ for each (resource card in your hand)$/i))) return [{ k: 'heal', n: { mul: Number(m[1]), count: m[2].toLowerCase() }, to: 'hero' }]
	if ((m = s.match(/^add each (?:card|one) (?:with a printed \[(energy|mental|physical|wild)\] resource )?discarded this way to your hand$/i))) return [{ k: 'addMilled', res: m[1]?.toLowerCase() as 'mental' }]
	if ((m = s.match(/^discard each other (.+?) environment(?: in play)?$/i))) return [{ k: 'discardEnvTrait', trait: m[1] }]
	if (/^discard your hand$/i.test(s)) return [{ k: 'discardHand', n: 99, random: true, each: false }]
	if ((m = s.match(/^that (?:attack|event) deals (\d+) additional damage(?: to that enemy)?$/i))) return [{ k: 'dmg', n: Number(m[1]), to: 'that' }]
	if ((m = s.match(/^that (?:thwart|event) removes (\d+) additional threat(?: from that scheme)?$/i))) return [{ k: 'thwart', n: Number(m[1]), from: 'that' }]
	if ((m = s.match(/^(?:that|the attacking) enemy gets -(\d+) ATK for (?:that|this|the) attack$/i))) return [{ k: 'attackPlus', n: -Number(m[1]), stat: 'atk' }]
	if ((m = s.match(/^(?:that|the|this) attack gains (\w+)(?:,? and (\w+))?(?:,? and (\w+))?$/i)) || (m = s.match(/^(?:that|the|this) attack gains (\w+), (\w+),? and (\w+)$/i))) {
		const kws = [m[1], m[2], m[3]].filter(Boolean).map((x) => x.toLowerCase())
		if (kws.every((x) => ['overkill', 'piercing', 'ranged'].includes(x))) return kws.map((kw) => ({ k: 'attackGains', kw }) as Step)
	}
	if (/^you are stunned and confused$/i.test(s)) return [{ k: 'status', s: 'stun', who: 'hero' }, { k: 'status', s: 'conf', who: 'hero' }]
	if (/^(?:that|the chosen) (?:enemy|minion|villain) attacks you$/i.test(s)) return [{ k: 'enemyAttacks', who: 'that' }]
	if (/^put (?:that|the chosen) (?:ally|card|upgrade|support) into play(?: under your control)?$/i.test(s)) return [{ k: 'putThat' }]
	if (/^place this card in the [\w -]+ discard pile$/i.test(s)) return [{ k: 'discardSelf' }]
	if ((m = s.match(/^(?:discard|remove) (?:a|an|1|one) (stun|confused?|tough|stun or confuse)?\s*status cards? from (your hero|your identity|.+)$/i))) {
		const w = whoOf(m[2], names)
		if (w) return [{ k: 'clearStatus', who: w, s: !m[1] || /or/i.test(m[1]) ? undefined : (m[1].toLowerCase().startsWith('conf') ? 'conf' : (m[1].toLowerCase() as 'stun')) }]
	}
	if (/^shuffle the top card of the ninja deck into the encounter deck$/i.test(s)) return [{ k: 'ninja', do: 'shuffle' }]
	if ((m = s.match(/^for each (.+?) you control, shuffle the top card of the ninja deck into the encounter deck$/i))) return [{ k: 'ninja', do: 'shuffle', per: m[1] }]
	if (/^give this card to elektra as a facedown boost card$/i.test(s)) return [{ k: 'ninja', do: 'holdSelf' }]
	if (/^give elektra (?:1|a) facedown boost card$/i.test(s)) return [{ k: 'ninja', do: 'hold' }]
	if (/^place a card from the encounter discard pile on top of the encounter deck$/i.test(s)) return [{ k: 'encTop' }]
	// facedown boost cards wait for that enemy's next activation
	if ((m = s.match(/^give (.+?) (\d+|a|an|one) facedown boost cards?$/i))) {
		const t = m[1].toLowerCase()
		const w = t === 'that enemy' ? 'that' : /^(him|her|the villain|the active villain|attached villain|the enemy leader)$/.test(t) || villainNames.some((v) => v.toLowerCase() === t) ? 'villain' : /^(this enemy|this minion|it)$/.test(t) ? 'thisEnemy' : whoOf(m[1], names)
		if (w) return [{ k: 'fdBoost', who: w, n: /^\d+$/.test(m[2]) ? Number(m[2]) : 1 }]
	}
	if ((m = s.match(/^give this card to (.+?) as a facedown boost card$/i))) {
		const t = m[1].toLowerCase()
		const w = /^(the villain|the enemy leader|him|her)$/.test(t) || villainNames.some((v) => v.toLowerCase() === t) ? 'villain' : whoOf(m[1], names)
		if (w) return [{ k: 'fdBoost', who: w, n: 1, discardSelf: true }]
	}
	if ((m = s.match(/^give (?:this enemy|him|her|it|the villain|name|.+?) (\d+|an?|another|one) (?:more|additional|extra)? ?boost cards?(?: (?:for this|this) activation)?$/i)) && !/facedown/i.test(s))
		return [{ k: 'extraBoost', n: /^\d+$/.test(m[1]) ? Number(m[1]) : 1 }]
	if ((m = s.match(/^choose (an enemy|a minion|a hero|a character|a scheme|a side scheme|an ally|a friendly character|an identity)$/i))) {
		const w = whoOf(m[1], names)
		if (w) return [{ k: 'pick', who: w }]
	}
	if ((m = s.match(/^give (.+?) and (.+?) (?:each )?a tough status card$/i))) {
		const a = whoOf(m[1], names) ?? (villainNames.some((v) => v.toLowerCase() === m![1].toLowerCase()) ? 'villain' : null)
		const b = whoOf(m[2], names) ?? (villainNames.some((v) => v.toLowerCase() === m![2].toLowerCase()) ? 'villain' : null)
		if (a && b) return [{ k: 'status', s: 'tough', who: a }, { k: 'status', s: 'tough', who: b }]
	}
	if ((m = s.match(/^give up to (\d+) (?:friendly |different )?characters (?:each )?a tough status card$/i))) return [{ k: 'pickMany', who: 'anyFriendly', max: Number(m[1]) }, { k: 'status', s: 'tough', who: 'picks' }]
	if ((m = s.match(/^(?:otherwise, )?find (?:the )?(.+?) (?:and|then) (reveal it|put it into play(?: engaged with you)?)$/i)))
		if (!/^it$/i.test(m[1])) return [{ k: 'encSearch', what: m[1], then: /reveal/i.test(m[2]) ? 'reveal' : /engaged/i.test(m[2]) ? 'engage' : 'play', discard: true }]
	if ((m = s.match(/^attach (?:the )?(.+?) to (.+)$/i)) && NAMES.cards.has(m[1].toLowerCase()) && !/^(this card|it)$/i.test(m[1])) {
		const t = m[2].toLowerCase()
		const host = /^(the villain|him|her|it)$/.test(t) || villainNames.some((v) => v.toLowerCase() === t) ? 'villain' : whoOf(m[2], names)
		if (host) return [{ k: 'encSearch', what: m[1], then: 'play', discard: true, host }]
	}
	if ((m = s.match(/^give (?:him|her|it|the villain|this enemy|that enemy) (\d+|an) additional boost cards? for (?:that|this) (?:activation|attack)$/i))) return [{ k: 'extraBoost', n: /^\d+$/.test(m[1]) ? Number(m[1]) : 1 }]
	if ((m = s.match(/^the villain and each minion engaged with you get -(\d+) (ATK|SCH) while (?:attacking|scheming against) you this (?:phase|round)$/i)))
		return [{ k: 'bonus', stat: m[2].toLowerCase() as 'atk', n: -Number(m[1]), who: 'villain' }, { k: 'bonus', stat: m[2].toLowerCase() as 'atk', n: -Number(m[1]), who: 'myMinions' }]
	if (/^\(?shuffle\.?\)?$/i.test(s)) return [{ k: 'noop' }]
	// "Resolve the "Special" ability on the Setting environment", "Resolve The Hood's "Foul Play" ability"
	if ((m = s.match(/^(?:then, )?resolve (?:the|its|their) ["“]special["”] abilit(?:y|ies)(?: on (.+?))?(?: in any order)?$/i)))
		return [{ k: 'special', on: m[1] ?? 'this card', mine: /you control/i.test(m[1] ?? ''), one: /^1 /.test(m[1] ?? '') }]
	if ((m = s.match(/^(?:each player must )?resolve (.+?)['’]s? ["“](.+?)["”] ability(?: in player order)?$/i)))
		return [{ k: 'special', on: m[1], label: m[2], mine: false, one: true }]
	if (/^(?:it|that enemy|the enemy) attacks (?:this card|.+?) instead$/i.test(s) && /this card|instead$/i.test(s)) return [{ k: 'redirectAttack' }]
	if ((m = s.match(/^(.+?) \((shuffle the encounter deck|without looking)\)$/i))) {
		const st = sentence(m[1], names, villainNames)
		if (st) return st
	}
	if ((m = s.match(/^each (.+?) minions? attacks? the hero (?:it is|they are) engaged with$/i)) || (m = s.match(/^each (.+?) minion engaged with a hero attacks that hero$/i)))
		return [{ k: 'traitAttack', trait: m[1], mine: false }]
	if ((m = s.match(/^put an? (.+?) minion into play engaged with each player$/i)))
		return [{ k: 'forEachPlayer', steps: [{ k: 'encSearch', what: m[1] + ' minion', then: 'engage', discard: true }] }]
	if ((m = s.match(/^each player searches the encounter deck(?: and discard pile)? for (?:a copy of |an? )?(.+?) and puts it into play engaged with them$/i)))
		return [{ k: 'forEachPlayer', steps: [{ k: 'encSearch', what: m[1], then: 'engage', discard: /discard pile/i.test(s) }] }]
	if (/^change your form$/i.test(s)) return [{ k: 'flip' }]
	{
		const sp = spendOf(s)
		if (sp) return [sp]
	}
	// ── during an enemy's attack or scheme: "he gets +2 ATK for this attack"
	if ((m = s.match(/^(?!(?:choose to )?either )(?:he|she|it|they|the villain|this enemy|that enemy|the attacking enemy|.+?) gets \+(\d+|X) (ATK|SCH) (for each .+? )?for this (?:attack|activation|scheme)$/i))) {
		const n: Num = m[3] ? eachNum(m[3].replace(/^for each /i, ''), m[1] === 'X' ? 1 : Number(m[1])) ?? { mul: m[1] === 'X' ? 1 : Number(m[1]), count: m[3].replace(/^for each /i, '').trim() } : m[1] === 'X' ? 'X' : Number(m[1])
		return [{ k: 'attackPlus', n, stat: m[2].toLowerCase() as 'atk' }]
	}
	if ((m = s.match(/^(?!(?:choose to )?either )(?:he|she|it|.+?) gets \+(\d+) (ATK|SCH) for each (.+?) for this (?:attack|activation|scheme)$/i)))
		return [{ k: 'attackPlus', n: eachNum(m[3], Number(m[1])) ?? { mul: Number(m[1]), count: m[3] }, stat: m[2].toLowerCase() as 'atk' }]
	if (/^(?:discard this card after this attack|after this attack, discard this card)$/i.test(s)) return [{ k: 'discardAfterAttack' }]
	if (/^discard this card after this activation$/i.test(s)) return [{ k: 'discardAfterAttack' }]
	if ((m = s.match(/^if (?:this|that|the) attack defeats (?:an ally|a character|a friendly character), (.+)$/i))) {
		const st = sentence(m[1], names, villainNames)
		if (st && st.length) return [{ k: 'atEnd', if: 'killed', steps: st }]
	}
	if (!/discard /i.test(s) && (m = s.match(/^(?:at the end of|after) (?:this|that) (?:attack|activation), (.+)$/i))) {
		const st = sentence(m[1], names, villainNames)
		if (st && st.length) return [{ k: 'atEnd', steps: st }]
	}
	if (/^do not deal any boost cards for (?:that|this) (?:attack|activation)$/i.test(s)) return [{ k: 'extraBoost', n: -9 }]
	if ((m = s.match(/^(?:choose to )?either (.+?),? or (.+)$/i)) && !/^each player/i.test(s)) {
		const a = sentence(m[1], names, villainNames)
		const b = sentence(m[2], names, villainNames)
		if (a && b) return [{ k: 'choose', options: [{ label: m[1], steps: a }, { label: m[2], steps: b }] }]
	}
	if ((m = s.match(/^remove (\d+) threat from each scheme(?: in play)?$/i))) return [{ k: 'thwart', n: Number(m[1]), from: 'eachScheme' }]
	if ((m = s.match(/^remove (?:each|all) (?:\w+ )?counters? from (.+)$/i))) {
		const w = whoOf(m[1], names)
		if (w) return [{ k: 'counter', n: -99, who: w }]
	}
	if ((m = s.match(/^if there are (?:at least )?(\d+)(?: or more)? (?:\w+ )?counters here, (.+)$/i))) {
		const rest = m[2].replace(/^discard this card to (.+)$/i, 'discard this card. $1').replace(/ and (remove|discard|place|deal) /i, '. $1 ')
		const st = rest.split(/\.\s+/).map((x) => sentence(x, names, villainNames))
		if (st.every(Boolean)) return [{ k: 'ifCounters', n: Number(m[1]), steps: st.flat() as Step[] }]
	}
	if ((m = s.match(/^if that card does not belong to (?:the )?(.+?) encounter set, deal it to yourself as a facedown encounter card$/i))) return [{ k: 'dealThatUnlessSet', set: m[1] }]
	if ((m = s.match(/^if you are in hero form, (.+)$/i))) {
		const st = sentence(m[1].replace(/ after this activation$/i, ''), names, villainNames)
		if (st) return [{ k: 'ifHero', steps: st }]
	}
	if (/^each minion activates against the player it is engaged with$/i.test(s)) return [{ k: 'minionsActivate' }]
	if ((m = s.match(/^each (?:\[\[)?([\w'-]+)(?:\]\])? minion in play activates against the player it is engaged with$/i))) return [{ k: 'minionsActivate', trait: m[1].toLowerCase() }]
	if ((m = s.match(/^choose an? (.+? card) in your discard pile (not named .+?) and put it on top of your deck$/i))) return [{ k: 'search', what: `${m[1]} ${m[2]}`, zone: 'discard', then: 'top' }]
	if ((m = s.match(/^if (.+?) is in play, attach those cards to it facedown$/i))) return [{ k: 'tuckMilled', under: m[1].toLowerCase() }]
	if ((m = s.match(/^the .+? player finds (.+?) and attaches it facedown here$/i))) return [{ k: 'stashNamed', name: m[1].toLowerCase() }]
	// discard() in engine.ts puts it back into play
	if (/^when this scheme is defeated, put .+? into play under its owner's control$/i.test(s)) return [{ k: 'noop' }]
	if (/^put this (?:minion|card) into play engaged with you$/i.test(s)) return [{ k: 'engageSelf' }]
	if (/^shuffle this card into your deck$/i.test(s)) return [{ k: 'shuffleOwnDeck' }]
	if ((m = s.match(/^(?:after this activation ends, )?shuffle (.+?) into the encounter deck$/i)) && (/^this card$/i.test(m[1]) || names.includes(m[1]))) return [{ k: 'shuffleIn' }]
	if ((m = s.match(/^make the following \d+ attacks in order:\s*(.+)$/i))) {
		const parts = m[1].split(/\s*•\s*/).filter(Boolean).map((x) => sentence(x.replace(/\.$/, ''), names, villainNames))
		if (parts.length && parts.every(Boolean)) return parts.flat() as Step[]
	}
	if ((m = s.match(/^choose one:\s*•\s*(.+)$/i))) {
		const opts = m[1].split(/\s*•\s*/).map((o) => o.trim().replace(/\.$/, '')).filter(Boolean)
		const st = opts.map((o) => sentence(o, names, villainNames))
		if (st.every(Boolean)) return [{ k: 'choose', options: opts.map((o, i) => ({ label: o, steps: st[i]! })) }]
	}
	if ((m = s.match(/^(.+?), where X is equal to (double )?the villain's stage number$/i))) {
		const st = sentence(m[1].replace(/\s*\(to a maximum of \w+\)/i, ''), names, villainNames)
		if (st && st.length === 1 && 'n' in st[0]) {
			;(st[0] as { n: Num }).n = { mul: m[2] ? 2 : 1, count: 'villain stage' }
			return st
		}
	}
	if ((m = s.match(/^(.+?) gets \+(\d+) (ATK|THW|DEF) until the end of the phase$/i))) {
		const w = whoOf(m[1], names)
		if (w) return [{ k: 'bonus', stat: m[3].toLowerCase() as 'atk', n: Number(m[2]), who: w }]
	}
	if (/^shuffle the encounter discard pile into the encounter deck$/i.test(s)) return [{ k: 'encReshuffle' }]
	if ((m = s.match(/^(?:place (\d+) acceleration tokens? on the main scheme|give the main scheme (\d+) acceleration tokens?)$/i))) return [{ k: 'accel', n: Number(m[1] ?? m[2]) }]
	if ((m = s.match(/^defeat (a|an|that|target) (non-elite )?minion$/i))) return [{ k: 'defeat', who: m[1] === 'that' ? 'that' : 'minion' }]
	if ((m = s.match(/^give (that villain|this enemy|that enemy|the villain|him|her|this minion) (?:a|another) tough status card$/i)))
		return [{ k: 'status', s: 'tough', who: /villain/i.test(m[1]) ? 'villain' : /that/i.test(m[1]) ? 'that' : 'thisCard' }]
	if ((m = s.match(/^deal (\d+) damage to that (hero|character|enemy|minion|ally)$/i))) return [{ k: 'dmg', n: Number(m[1]), to: 'that' }]
	// only a question while you are in hero form
	if (/^you may flip to (?:your )?alter-ego(?: form)?$/i.test(s)) return [{ k: 'branch', mode: 'form', rows: [{ cond: 'hero form', steps: [{ k: 'choose', options: [{ label: 'Flip to alter-ego', steps: [{ k: 'flip', to: 'alter' }] }, { label: 'No', steps: [] }] }] }] }]
	if (/^(?:that attack does not get a boost card|do not give it a boost card for this activation)$/i.test(s)) return [{ k: 'extraBoost', n: -1 }]
	if (/^give (?:this enemy|him|her|it) another boost card$/i.test(s)) return [{ k: 'extraBoost', n: 1 }]
	if ((m = s.match(/^deal yourself (\d+|an?) (?:facedown )?encounter cards?$/i)))
		return Array.from({ length: /^\d+$/.test(m[1]) ? Number(m[1]) : 1 }, () => ({ k: 'dealEncounter', each: false }) as Step)
	if ((m = s.match(/^deal damage to an enemy equal to your (ATK|THW)$/i))) return [{ k: 'dmg', n: 'X', to: 'enemy' }]
	if ((m = s.match(/^remove (?:a total of )?(\d+) threat from among schemes in play$/i))) return [{ k: 'thwart', n: Number(m[1]), from: 'scheme', among: true }]
	if ((m = s.match(/^choose and discard (\d+|a) cards? from your hand$/i))) return [{ k: 'discardHand', n: /^\d+$/.test(m[1]) ? Number(m[1]) : 1, random: false, each: false }]
	if (/^(?:put this card into play|any player can do this|\(limit once per round per player\.?\))$/i.test(s)) return [{ k: 'noop' }]
	// ── Ultron's drones: the top card of a deck, facedown, as a 1/1/1 minion
	if ((m = s.match(/^(each player|the first player|you|the engaged player|that player) puts? the top (\d+ )?cards? of (?:their|your|the) deck into play facedown, engaged with (?:them|you) as (?:a )?drone minions?$/i)))
		return [{ k: 'drone', n: m[2] ? Number(m[2]) : 1, each: /each/i.test(m[1]), first: /first/i.test(m[1]) }]
	if ((m = s.match(/^put the top (\d+ )?cards? of (?:your|the) deck into play facedown, engaged with you as (?:a )?(drone|controlled) minions?$/i))) return [{ k: 'drone', n: Number(m[1] ?? 1), each: false, ...(/controlled/i.test(m[2]) ? { controlled: true as const } : {}) }]
	if (/^discard each controlled minion$/i.test(s)) return [{ k: 'dropControlled' }]
	if ((m = s.match(/^(place .+) for each minion discarded this way$/i))) {
		const st = sentence(m[1], names, villainNames)
		if (st) return [{ k: 'perDropped', steps: st }]
	}
	if (/^move 1 all-purpose counter from a s\.h\.i\.e\.l\.d\. support to another s\.h\.i\.e\.l\.d\. support$/i.test(s)) return [{ k: 'counter', n: -1, who: 'shieldSupportFrom' }, { k: 'counter', n: 1, who: 'otherShieldSupport' }]
	if ((m = s.match(/^(ready|choose) any number of s\.h\.i\.e\.l\.d\. supports with a combined printed cost of (\d+) or less$/i))) {
		const ready = m[1].toLowerCase() === 'ready'
		const pick: Step = { k: 'pickMany', who: ready ? 'tiredShieldSupports' : 'shieldSupports', max: 'budget', budget: Number(m[2]) }
		return ready ? [pick, { k: 'ready', who: 'picks' }] : [pick]
	}
	// ── searches continue in the next sentence: "Put that minion into play engaged with you."
	if ((m = s.match(/^(put|reveal) (?:that|the chosen) (minion|side scheme|card|attachment|environment)(?: into play)?(?: engaged with (you|the first player))?$/i)))
		return [{ k: 'thatCard', then: m[1].toLowerCase() === 'reveal' ? 'reveal' : m[3]?.toLowerCase() === 'the first player' ? 'engageFirst' : m[2].toLowerCase() === 'minion' ? 'engage' : 'play' }]
	if ((m = s.match(/^search the encounter deck(?: and discard pile)? for (?:an? |the |1 )?(.+?)$/i)) && !/ and | then /i.test(m[1]))
		return [{ k: 'encSearch', what: m[1], then: 'reveal', discard: /discard pile/i.test(s) }]
	if (/^reveal the top card of the encounter deck$/i.test(s) || /^reveal another card from the encounter deck$/i.test(s)) return [{ k: 'revealTop' }]
	if ((m = s.match(/^look at the top (\d+) cards of your deck$/i))) return [{ k: 'manualLook', n: Number(m[1]) }]
	if (/^look at the top card of your deck$/i.test(s)) return [{ k: 'manualLook', n: 1 }]
	if ((m = s.match(/^if (.+?) is (not )?in play, (.+)$/i)) && NAMES.cards.has(m[1].toLowerCase().replace(/^the /, ''))) {
		const st = sentence(m[3], names, villainNames)
		if (st) return [{ k: 'ifInPlay', name: m[1].toLowerCase().replace(/^the /, ''), not: !!m[2], steps: st }]
	}
	if ((m = s.match(/^if (you are|your hero is|(.+?) is) already (stunned|confused)(?:, (.+))?$/i)) && m[4]) {
		const st = sentence(m[4], names, villainNames)
		if (st) return [{ k: 'ifStatus', s: m[3].toLowerCase() === 'stunned' ? 'stun' : 'conf', who: m[2] ? (whoOf(m[2], names) ?? 'hero') : 'hero', steps: st }]
	}
	if ((m = s.match(/^if (.+?) already has a tough status card, (.+)$/i))) {
		const st = sentence(m[2], names, villainNames)
		const w = whoOf(m[1], names)
		if (st && w) return [{ k: 'ifStatus', s: 'tough', who: w, steps: st }]
	}
	if ((m = s.match(/^each player (?:chooses to either|must (?:choose to )?either) (.+?) or (.+)$/i))) {
		const a = sentence(m[1].replace(/\btheir\b/g, 'your'), names, villainNames)
		const b = sentence(m[2].replace(/\btheir\b/g, 'your'), names, villainNames)
		if (a && b) return [{ k: 'forEachPlayer', steps: [{ k: 'choose', options: [{ label: m[1], steps: a }, { label: m[2], steps: b }] }] }]
	}
	if ((m = s.match(/^(.+?) attacks (?:your hero|you)$/i))) {
		const w = whoOf(m[1], names)
		if (w && w.startsWith('named:')) return [{ k: 'enemyAttacks', who: w, ...(/your hero$/i.test(s) ? { hero: true as const } : {}) }]
	}
	if ((m = s.match(/^(.+?) attacks (?:your hero|you) with \+(\d+) ATK$/i))) {
		const w = whoOf(m[1], names)
		if (w && (w === 'villain' || w.startsWith('named:'))) return [{ k: 'enemyAttacks', who: w, plus: Number(m[2]), ...(/ your hero with /i.test(s) ? { hero: true as const } : {}) }]
	}
	if (/^exhaust your identity( card)?$/i.test(s)) return [{ k: 'exhaust', who: 'hero' }]
	if ((m = s.match(/^give (the villain|.+?) and each minion engaged with you a tough status card$/i))) return [{ k: 'status', s: 'tough', who: 'villain' }, { k: 'status', s: 'tough', who: 'myMinions' }]
	if ((m = s.match(/^(?:then, )?at the end of this attack, discard (.+)$/i))) return [{ k: 'discardAfterAttack' }]
	if (/^(?:place it here instead|then, if there is at least \d+ damage here, discard .+)$/i.test(s)) return [{ k: 'noop' }] // armour: handled by the damage rules
	// ── things that need no action from the game
	if (/^(this effect cannot be canceled|any player may trigger this ability|any player whose .* may trigger this ability|advanced? to stage \d+b|shuffle the encounter deck( if it was searched)?|\(?without looking\)?|support)$/i.test(s)) return [{ k: 'noop' }]
	if (/^remove this (?:card|obligation) from the game( and the campaign pool)?$/i.test(s)) return [{ k: 'removeSelf' }]
	if ((m = s.match(/^otherwise,?\s+(.+)$/i))) {
		const st = sentence(m[1], names, villainNames)
		return st ? [{ k: 'otherwise', steps: st }] : null
	}
	if ((m = s.match(/^search the encounter deck(?: and discard pile)? for (?:an? |the |1 )?(.+?)(?:,| and)\s*(reveal (?:it|him|her)|put (?:it|him|her) into play(?: engaged with you)?|add (?:it|him|her) to your hand)(?:,? then shuffle the encounter deck)?$/i)))
		return [{ k: 'encSearch', what: m[1].replace(/\s+(side scheme|minion|environment|attachment|card|treachery)$/i, (x) => x), then: /reveal/i.test(m[2]) ? 'reveal' : /engaged/i.test(m[2]) ? 'engage' : /hand/i.test(m[2]) ? 'hand' : 'play', discard: /discard pile/i.test(s) }]
	if ((m = s.match(/^(?:put|reveal) (?:the |your set-aside |each )?(.+?) (?:into play|side scheme)(?: engaged with you)?$/i)) && NAMES.cards.has(m[1].toLowerCase()))
		return [{ k: 'encSearch', what: m[1], then: /engaged/i.test(s) ? 'engage' : /^reveal/i.test(s) ? 'reveal' : 'play', discard: true }]
	if ((m = s.match(/^(?:put|reveal) (?:the )?(.+?) (side scheme|environment|minion)(?: into play)?(?: engaged with you)?$/i)) && NAMES.cards.has(m[1].toLowerCase()))
		return [{ k: 'encSearch', what: m[1], then: /engaged/i.test(s) || m[2] === 'minion' ? 'engage' : /^reveal/i.test(s) ? 'reveal' : 'play', discard: true }]
	if ((m = s.match(/^discard the top (\d+|) ?cards? (?:of|from) the encounter deck$/i)) || (m = s.match(/^discard (\d+) cards? from the encounter deck$/i)))
		return [{ k: 'encMill', n: m[1] ? Number(m[1]) : 1 }]
	if ((m = s.match(/^discard cards from the (?:top of the )?encounter deck until an? (.+?) is discarded$/i))) return [{ k: 'encMill', n: 99, until: m[1] }]
	if ((m = s.match(/^discard the top card of each player's deck for each (.+)$/i))) return [{ k: 'deckMill', n: { mul: 1, count: m[1].toLowerCase() }, each: true }]
	if ((m = s.match(/^each player discards the top (\d+|) ?cards? of their deck$/i))) return [{ k: 'deckMill', n: m[1] ? Number(m[1]) : 1, each: true }]
	if ((m = s.match(/^(each player )?discards? (\d+|a|an) (random )?cards? (?:at random )?from (?:your|their) hand$/i)))
		return [{ k: 'discardHand', n: /^\d+$/.test(m[2]) ? Number(m[2]) : 1, random: !!m[3] || /at random/i.test(s), each: !!m[1] }]
	if ((m = s.match(/^deal (\d+) indirect damage to (each player|you|each hero)$/i))) return /you/i.test(m[2]) ? [{ k: 'spread', n: Number(m[1]) }] : [{ k: 'forEachPlayer', steps: [{ k: 'spread', n: Number(m[1]) }] }]
	if ((m = s.match(/^deal (\d+|X) damage to the villain and each minion engaged with (?:you|that player)$/i))) return [{ k: 'dmg', n: num(m[1]), to: 'villainAndMine' }]
	if ((m = s.match(/^(.+?) (?:cannot|can't) take (?:any )?damage (?:this phase|until the end of the phase)$/i))) {
		const w = whoOf(m[1], names)
		return w ? [{ k: 'shield' }] : null
	}
	if ((m = s.match(/^(?:it|your hero|that character|you) gets? \+(\d+) (ATK|THW|DEF) for (?:that|this) (?:attack|defense|thwart)$/i))) return [{ k: 'bonus', stat: m[2].toLowerCase() as 'atk', n: Number(m[1]), who: 'hero', fight: true }]
	if ((m = s.match(/^place (\d+|a|an) [\w'-]+ counters? on (.+)$/i))) {
		const w = whoOf(m[2], names)
		if (w) return [{ k: 'counter', n: /^\d+$/.test(m[1]) ? Number(m[1]) : 1, who: w }]
	}
	if ((m = s.match(/^remove (\d+|a|an|all) [\w'-]+ counters? from (.+)$/i))) {
		const w = whoOf(m[2], names)
		if (w) return [{ k: 'counter', n: m[1] === 'all' ? -99 : -(/^\d+$/.test(m[1]) ? Number(m[1]) : 1), who: w === 'aSupport' ? 'ctrSupport' : w }]
	}
	if ((m = s.match(/^place (\d+(?:\s*\[per_hero\])?) (?:additional )?threat on each scheme(?: in play)?$/i))) return [{ k: 'threat', n: num(m[1]), on: 'eachScheme' }]
	if (/^deal each player a facedown encounter card$/i.test(s)) return [{ k: 'dealEncounter', each: true }]
	if (/^deal (?:the engaged player|that player) an encounter card$/i.test(s)) return [{ k: 'dealEncounter', each: false }]
	if (/^shuffle (this card|.+) into the encounter deck$/i.test(s) && /^shuffle (this card|it)/i.test(s)) return [{ k: 'shuffleIn' }]
	if ((m = s.match(/^attach to the ally (you control )?with the (highest|lowest) (cost|thw)( without .+ attached)?$/i))) return [{ k: 'attachAlly', by: m[3].toLowerCase() as 'cost', ...(/low/i.test(m[2]) ? { low: true as const } : {}), ...(m[1] ? { mine: true as const } : {}), ...(m[4] ? { fresh: true as const } : {}) }]
	if (/^attach to the highest-cost ally you control and engage it$/i.test(s)) return [{ k: 'attachAlly', by: 'cost', mine: true }]
	if (/^put that ally into play engaged with you with .+ attached to it$/i.test(s)) return [{ k: 'attachAlly', by: 'that' }]
	if (/^attached ally engages its controller$/i.test(s)) return [{ k: 'done' }]
	if ((m = s.match(/^attach this card to (your hero|your identity|the villain|.+)$/i))) {
		const w = whoOf(m[1], names)
		// somebody named on a card of the encounter deck is a character in play (Stolen Sai: Elektra), not "you"
		const nm = m[1].toLowerCase()
		if (w === 'hero' && !/^your /.test(nm) && !names.some((n) => n.toLowerCase() === nm)) return [{ k: 'attachSelf', who: `named:${nm}` }]
		return w ? [{ k: 'attachSelf', who: w }] : null
	}
	if ((m = s.match(/^(?:he|she|it|they|the villain|the enemy leader) (attacks|schemes) (?:you )?instead$/i))) return [{ k: 'activate', mode: m[1].toLowerCase() === 'attacks' ? 'attack' : 'scheme' }]
	if ((m = s.match(/^if this activation is an attack, it gains (piercing|overkill|ranged)$/i)) || (m = s.match(/^the attack gains (piercing|overkill|ranged)$/i)))
		return [{ k: 'attackGains', kw: m[1].toLowerCase() as 'piercing' }]
	if (/^give (?:the activating enemy|that enemy) a tough status card$/i.test(s)) return [{ k: 'status', s: 'tough', who: 'that' }]
	if ((m = s.match(/^give (?:the enemy leader) a tough status card$/i))) return [{ k: 'status', s: 'tough', who: 'villain' }]
	if ((m = s.match(/^choose to either (.+?) or (.+)$/i))) {
		const a = sentence(m[1].replace(/^take/i, 'take'), names, villainNames)
		const b = sentence(m[2], names, villainNames)
		if (a && b) return [{ k: 'choose', options: [{ label: m[1], steps: a }, { label: m[2], steps: b }] }]
	}
	if (/^this card gains surge$/i.test(s) || /^surge$/i.test(s)) return [{ k: 'surge' }]
	if ((m = s.match(/^if (no|you cannot|there (?:is|are) no)\b.*(?:this card gains surge)$/i))) return [{ k: 'surgeIfNot' }]
	if (/^otherwise,? this card gains surge$/i.test(s)) return [{ k: 'surgeIfNot' }]
	if ((m = s.match(new RegExp(String.raw`^deal ${N} damage to ${W}(?: and ${N} damage to ${W})?$`, 'i')))) {
		const a = whoOf(m[2], names)
		if (!a) return null
		const out: Step[] = [{ k: 'dmg', n: num(m[1]), to: a }]
		if (m[3]) {
			const b = whoOf(m[4], names)
			if (!b) return null
			out.push({ k: 'dmg', n: num(m[3]), to: b })
		}
		return out
	}
	if ((m = s.match(new RegExp(String.raw`^remove ${N} threat from ${W}$`, 'i')))) {
		const w = whoOf(m[2], names)
		return w ? [{ k: 'thwart', n: num(m[1]), from: w }] : null
	}
	if ((m = s.match(new RegExp(String.raw`^place (?:an additional )?${N} (?:additional )?threat (?:on|here)(?: ${W})?$`, 'i')))) {
		const w = m[2] ? whoOf(m[2], names) : 'thisCard'
		return w ? [{ k: 'threat', n: num(m[1]), on: w }] : null
	}
	if ((m = s.match(new RegExp(String.raw`^place an additional ${N} threat here$`, 'i')))) return [{ k: 'threat', n: num(m[1]), on: 'thisCard' }]
	if ((m = s.match(new RegExp(String.raw`^(each player )?draws? ${N} cards?$`, 'i')))) return [{ k: 'draw', n: num(m[2]), each: !!m[1] }]
	if ((m = s.match(/^draw a card$/i))) return [{ k: 'draw', n: 1 }]
	if ((m = s.match(new RegExp(String.raw`^heal (${N}|all) damage from ${W}$`, 'i')))) {
		const w = whoOf(m[3], names)
		return w ? [{ k: 'heal', n: m[1].toLowerCase() === 'all' ? 'all' : num(m[1]), who: w }] : null
	}
	if ((m = s.match(new RegExp(String.raw`^${W} heals ${N} damage$`, 'i')))) {
		const t = m[1].toLowerCase()
		if (t === 'the villain' || villainNames.some((v) => v.toLowerCase() === t)) return [{ k: 'heal', n: num(m[2]), who: 'villain' }]
		const w = whoOf(m[1], names)
		return w ? [{ k: 'heal', n: num(m[2]), who: w }] : null
	}
	if ((m = s.match(/^(stun|confuse) (.+)$/i))) {
		const t = m[2].toLowerCase()
		const w = villainNames.some((v) => v.toLowerCase() === t) ? 'villain' : whoOf(m[2], names)
		return w ? [{ k: 'status', s: m[1].toLowerCase() === 'stun' ? 'stun' : 'conf', who: w }] : null
	}
	if ((m = s.match(/^you are (stunned|confused)$/i))) return [{ k: 'status', s: m[1].toLowerCase() === 'stunned' ? 'stun' : 'conf', who: 'hero' }]
	if ((m = s.match(/^give your hero (\d+) tough status cards$/i))) return Array.from({ length: Number(m[1]) }, (): Step => ({ k: 'status', s: 'tough', who: 'hero' }))
	// Colossus: spending tough status cards
	if (/^you may discard a tough status card from your hero to stun and confuse that enemy$/i.test(s))
		return [{ k: 'ifStatus', s: 'tough', who: 'hero', steps: [{ k: 'choose', options: [{ label: 'Discard a tough status card to stun and confuse that enemy', steps: [{ k: 'clearStatus', who: 'hero', s: 'tough' }, { k: 'status', s: 'stun', who: 'that' }, { k: 'status', s: 'conf', who: 'that' }] }, { label: 'No', steps: [] }] }] }]
	if (/^discard this card and each tough status card from your identity$/i.test(s)) return [{ k: 'discardSelf' }, { k: 'clearStatus', who: 'hero', s: 'tough', all: true }]
	if (/^if you discarded no tough status cards this way, this card gains surge$/i.test(s)) return [{ k: 'surgeIfNot' }]
	if (/^discard each tough status card from each friendly character$/i.test(s)) return [{ k: 'clearStatus', who: 'anyFriendly', s: 'tough', all: true }]
	if ((m = s.match(/^give (.+?) a tough status card$/i))) {
		const t = m[1].toLowerCase()
		const w = villainNames.some((v) => v.toLowerCase() === t) || t === 'the villain' || t === 'him' || t === 'her' ? 'villain' : whoOf(m[1], names)
		return w ? [{ k: 'status', s: 'tough', who: w }] : null
	}
	if ((m = s.match(/^discard each (other )?(\w+) upgrades? you control$/i))) return [{ k: 'myKind', act: 'discard', trait: m[2].toLowerCase(), ...(m[1] ? { other: true as const } : {}) }]
	if ((m = s.match(/^ready your (shapeshift) upgrade$/i))) return [{ k: 'myKind', act: 'ready', trait: m[1].toLowerCase() }]
	if ((m = s.match(/^(ready|exhaust) (.+)$/i))) {
		const w = whoOf(m[2], names)
		return w ? [{ k: m[1].toLowerCase() === 'ready' ? 'ready' : 'exhaust', who: w } as Step] : null
	}
	if ((m = s.match(/^generate (a|an|\d+) \[(\w+)\] resources?$/i)) || (m = s.match(/^generate (a|an|\d+) resources? of any type$/i))) {
		const n = /^\d+$/.test(m[1]) ? Number(m[1]) : 1
		const r = (m[2] ?? 'wild').toLowerCase()
		const ch = { mental: 'm', energy: 'e', physical: 'p', wild: 'w' }[r] ?? 'w'
		return [{ k: 'resource', r: ch.repeat(n) }]
	}
	if ((m = s.match(/^(.+?) attacks you$/i)) && NAMES.minions.has(m[1].toLowerCase())) return [{ k: 'enemyAttacks', who: `named:${m[1].toLowerCase()}` }]
	const vn = ['the villain', 'the enemy leader', 'your leader', ...villainNames.map((v) => v.toLowerCase())]
	if ((m = s.match(/^(.+?) (attacks|schemes|activates)(?: against)?(?: you)?$/i)) && vn.includes(m[1].toLowerCase()))
		return [{ k: 'activate', mode: m[2].toLowerCase() === 'attacks' ? 'attack' : m[2].toLowerCase() === 'schemes' ? 'scheme' : 'activate' }]
	if ((m = s.match(/^(.+?) activates against you$/i)) && NAMES.cards.has(m[1].toLowerCase())) return [{ k: 'foeActivates', name: m[1].toLowerCase() }]
	if (/^the villain and each minion engaged with you attacks? you$/i.test(s)) return [{ k: 'activate', mode: 'attack', minions: true }]
	if ((m = s.match(/^discard (\d+|a) cards? at random from (your|each player's) hand$/i)))
		return [{ k: 'discardRandom', n: /^\d+$/.test(m[1]) ? Number(m[1]) : 1, each: m[2].toLowerCase() !== 'your' }]
	if ((m = s.match(/^(?:choose and )?discard an? (upgrade|support|ally)(?: or (upgrade|support|ally))? you control$/i)))
		return [{ k: 'discardControl', kinds: [m[1], m[2]].filter(Boolean).map((x) => x.toLowerCase()) }]
	if (/^deal each player an encounter card$/i.test(s)) return [{ k: 'dealEncounter', each: true }]
	if (/^deal (yourself|you) an encounter card$/i.test(s)) return [{ k: 'dealEncounter', each: false }]
	if (/^reveal your set-aside nemesis minion/i.test(s)) return [{ k: 'nemesis' }]
	if (/^(reveal your set-aside nemesis side scheme|shuffle the rest of your set-aside nemesis)/i.test(s)) return []
	if (/^if your nemesis minion does not enter/i.test(s)) return [{ k: 'surgeIfNot' }]
	if ((m = s.match(/^(?:your hero|you|attached character|your identity) gets? \+(\d+) (ATK|THW|DEF)(?: (?:until the end of the phase|for this attack|this phase))?$/i)))
		return [{ k: 'bonus', stat: m[2].toLowerCase() as 'atk', n: Number(m[1]), who: 'hero' }]
	if ((m = s.match(/^search (?:your|their) deck(?:,? (?:and|or) (?:your |their )?discard pile)?(?:,? and hand)? for (.+?)(?:,| and)\s*(add (?:it|that card|them) to (?:your|their) hand|put (?:it|that card|them) into play(?: under (?:your|their) control)?)(?:,? (?:and|then) shuffle (?:your|their) deck)?$/i)))
		return [{ k: 'search', what: m[1].replace(/^(a|an|1|one)\s+/i, ''), zone: /discard pile/i.test(s) ? 'deckDiscard' : 'deck', then: /play/i.test(m[2]) ? 'play' : 'hand' }]
	if ((m = s.match(/^search the top (\d+) cards of your deck for (.+?)(?:,| and)\s*(add (?:it|that card) to your hand|put (?:it|that card) into play)(?:\.? shuffle .*|,? then (?:shuffle|discard) .*)?$/i)))
		return [{ k: 'search', what: m[2].replace(/^(a|an|1|one)\s+/i, ''), zone: 'deck', top: Number(m[1]), then: /play/i.test(m[3]) ? 'play' : 'hand' }]
	if ((m = s.match(/^(?:the player who defeated this scheme|the defeating player) searches their deck( and discard pile)? for (?:an? )?(.+?) and (puts it into play|adds it to their hand)$/i))) return [{ k: 'search', what: m[2], zone: m[1] ? 'deckDiscard' : 'deck', then: /play/i.test(m[3]) ? 'play' : 'hand' }]
	if ((m = s.match(/^(?:add|return) (?:a|an|1|one) (.+?) (?:from|in) your discard pile to your hand$/i))) return [{ k: 'search', what: m[1], zone: 'discard', then: 'hand' }]
	if ((m = s.match(/^choose (?:a|an|1|one) (.+?) (?:card )?in your discard pile(?:,| and)\s*(add it to your hand|put it on top of your deck|shuffle it into your deck|put it into play)$/i)))
		return [{ k: 'search', what: m[1], zone: 'discard', then: /hand/i.test(m[2]) ? 'hand' : /top/i.test(m[2]) ? 'top' : /shuffle/i.test(m[2]) ? 'shuffle' : 'play' }]
	if ((m = s.match(/^put (?:a|an|1) (.+?) from your discard pile into play$/i))) return [{ k: 'search', what: m[1], zone: 'discard', then: 'play' }]
	if ((m = s.match(/^discard cards from (?:(?:the )?top of )?your deck until you discard (?:a|an) (.+?)(?:,? (?:then|and) (add (?:that card|it|that \w+) to your hand|put (?:that card|it|that \w+) into play))?$/i)))
		return [{ k: 'deckUntil', what: m[1], then: !m[2] ? undefined : /hand/i.test(m[2]) ? 'hand' : 'play' }]
	if ((m = s.match(/^discard cards from the top of the encounter deck until (?:you discard )?an? (.+?)(?: is discarded)?$/i))) return [{ k: 'encMill', n: 99, until: m[1] }]
	if ((m = s.match(/^at the end of (?:the|this) (phase|round|turn|your turn),? (.+)$/i))) {
		const st = sentence(m[2], names, villainNames)
		if (st) return [{ k: 'later', when: m[1].toLowerCase().includes('turn') ? 'turn' : (m[1].toLowerCase() as 'phase'), steps: st }]
	}
	if ((m = s.match(/^in competitive mode,? (.+)$/i))) {
		const st = sentence(m[1], names, villainNames)
		return [{ k: 'ifPvp', steps: st ?? [{ k: 'manual', text: m[1] }] }]
	}
	if (/^in cooperative mode,? /i.test(s)) {
		const st = sentence(s.replace(/^in cooperative mode,? /i, ''), names, villainNames)
		if (st) return [{ k: 'ifPvp', steps: [] }, ...st]
	}
	if ((m = s.match(/^prevent (all|\d+) of (?:that|the) damage$/i))) return [{ k: 'prevent', n: m[1].toLowerCase() === 'all' ? 'all' : Number(m[1]) }]
	if (/^cancel (its|that card's|the) "?when revealed"? (effects?|ability)/i.test(s) || /^cancel the effects of that card/i.test(s)) return [{ k: 'cancel' }]
	if ((m = s.match(/^(?:you )?take (\d+) indirect damage$/i))) return [{ k: 'spread', n: Number(m[1]) }]
	if ((m = s.match(/^(?:you )?take (\d+) damage$/i))) return [{ k: 'dmg', n: Number(m[1]), to: 'hero' }]
	if (/^take damage equal to the printed cost of that card$/i.test(s)) return [{ k: 'dmg', n: { expr: 'the printed cost of that card' }, to: 'hero' }]
	if ((m = s.match(/^discard the top (\d+|) ?cards? of your deck(?: instead)?$/i))) return [{ k: 'mill', n: m[1] ? Number(m[1]) : 1 }]
	if (/^(?:this|that) attack deals indirect damage$/i.test(s)) return [{ k: 'attackGains', kw: 'indirect' }]
	if ((m = s.match(/^(?:this|that) attack gains (ranged|overkill|piercing)$/i))) return [{ k: 'attackGains', kw: m[1].toLowerCase() as 'ranged' }]
	if (/^if a character is damaged by this attack, (that character is stunned|stun that character)$/i.test(s)) return [{ k: 'attackGains', kw: 'stunOnDamage' }]
	if ((m = s.match(/^give (?:the villain|the activating enemy|him|her|that enemy) (\d+|an|a) additional boost cards?(?: for this activation)?$/i)))
		return [{ k: 'extraBoost', n: /^\d+$/.test(m[1]) ? Number(m[1]) : 1 }]
	if (/^reveal this card$/i.test(s)) return [{ k: 'revealThis' }]
	if (/^resolve this card's "?when revealed"? ability$/i.test(s)) return [{ k: 'resolveRevealed' }]
	if (/^discard this (obligation|card|upgrade|support|attachment)$/i.test(s)) return [{ k: 'discardSelf' }]
	if ((m = s.match(/^remove (.+?) from the game$/i)) && (/^this card$/i.test(m[1]) || whoOf(m[1], names) === 'thisCard')) return [{ k: 'removeSelf' }]
	if (/^shuffle your deck$/i.test(s) || /^shuffle the encounter deck$/i.test(s)) return []
	if ((m = s.match(/^return (.+?) to your hand$/i)) && whoOf(m[1], names) === 'thisCard') return [{ k: 'returnHand' }]
	if ((m = s.match(/^discard (.+)$/i)) && (whoOf(m[1], names) === 'thisCard' || /^(this card|this upgrade|this support)$/i.test(m[1]))) return [{ k: 'discardSelf' }]
	if (/^flip (this card|your identity)/i.test(s) || /^change forms?$/i.test(s)) return [{ k: 'flip' }]
	if ((m = s.match(/^change to (hero|alter-ego) form$/i))) return [{ k: 'flip', to: m[1].toLowerCase() === 'hero' ? 'hero' : 'alter' }]
	if ((m = s.match(/^change forms? and ready (?:your identity|your hero)$/i))) return [{ k: 'flip' }, { k: 'ready', who: 'hero' }]
	if ((m = s.match(/^place (\d+|a|an) [\w-]+ counters? (?:here|on this card|on (.+))$/i)) && (!m[2] || whoOf(m[2], names) === 'thisCard' || whoOf(m[2], names) === 'hero'))
		return [{ k: 'counter', n: /^\d+$/.test(m[1]) ? Number(m[1]) : 1 }]
	if ((m = s.match(/^remove (\d+|a|an) [\w-]+ counters? from (?:here|this card|(.+))$/i)) && (!m[2] || whoOf(m[2], names) === 'thisCard'))
		return [{ k: 'counter', n: -(/^\d+$/.test(m[1]) ? Number(m[1]) : 1) }]
	if (/^choose a player$/i.test(s)) return [{ k: 'choosePlayer' }]
	if ((m = s.match(/^that player draws (\d+|a) cards?$/i))) return [{ k: 'draw', n: /^\d+$/.test(m[1]) ? Number(m[1]) : 1, each: false }]
	if ((m = s.match(/^until the end of the (?:phase|round),? (your hero|you|attached character) gets? \+(\d+) (ATK|THW|DEF)$/i)))
		return [{ k: 'bonus', stat: m[3].toLowerCase() as 'atk', n: Number(m[2]), who: 'hero' }]
	// "(5 damage instead if …)": ask whether the condition holds
	if ((m = s.match(/^(.*?)\s*\((\d+)\s*([^)]*?) instead if ([^)]*)\)(.*)$/i))) {
		const base = sentence(m[1] + m[5], names, villainNames)
		const alt = sentence((m[1] + m[5]).replace(/\d+/, m[2]), names, villainNames)
		if (base && alt) return [{ k: 'choose', options: [{ label: `Yes: ${m[4]} (${m[2]} ${m[3]})`.trim(), steps: alt }, { label: 'No', steps: base }] }]
	}
	// "If X, Y" / "You may X": a quick yes/no question when the rest is understood
	if ((m = s.match(/^if (.+?), (.+)$/i)) && !/surge/i.test(m[2])) {
		const y = sentence(m[2], names, villainNames)
		if (y && y.length) return [{ k: 'choose', options: [{ label: `Yes — ${m[1]}`, steps: y }, { label: 'No', steps: [] }] }]
	}
	if ((m = s.match(/^you may (.+)$/i))) {
		const y = sentence(m[1], names, villainNames)
		if (y && y.length) return [{ k: 'choose', options: [{ label: `Yes — ${m[1]}`, steps: y }, { label: 'No', steps: [] }] }]
	}
	return null
}

const VERBS = 'deal|draw|heal|place|remove|discard|ready|exhaust|stun|confuse|give|take|search|shuffle|return|put|reveal|gain|generate|attach|flip|change|resolve|move|play|add|look|choose|spend|defeat|cancel|prevent|reduce|swap|set'
const third = (v: string) => (v === 'ready' ? 'readies' : /(sh|ch|ss|x)$/.test(v) ? v + 'es' : v + 's')
const VERB3 = VERBS.split('|').map(third).join('|')

/** Last tries: tidy the sentence up, split "A and B", "each player does X". */
function fallback(s: string, names: string[], villainNames: string[]): Step[] | null {
	const again = (t: string) => (t !== s && t.trim() ? sentence(t, names, villainNames) : null)
	let m: RegExpMatchArray | null
	// qualifiers the table takes care of (or that only cap a number)
	const tidy = s
		.replace(/\s*\((?:to a maximum of [^)]*|max \d+[^)]*|without looking|if able|in any order|in player order|in turn order|if any)\)/gi, '')
		.replace(/,?\s*ignoring (?:any |the )?(?:crisis|patrol)[^,.]*/gi, '')
		.replace(/\s+\(\[(?:crisis|boost|acceleration|amplify|hazard)\]\)/gi, '')
		.replace(/\s+in play$/i, '')
		.replace(/\s+if able$/i, '')
		.replace(/^(deal|remove|place|draw|heal) (\d+) additional /i, '$1 $2 ')
		.replace(/ while in (?:hero|alter-ego) form/i, '')
		.trim()
	if (tidy !== s) {
		const t = again(tidy)
		if (t) return t
	}
	if ((m = s.match(/^(generate (?:a|an|\d+) (?:\[\w+\] )?resources?(?: of any type)?) (?:for|that can only be (?:used|spent) (?:to pay )?for) .+$/i))) {
		const t = again(m[1])
		if (t) return t
	}
	if ((m = s.match(/^the player who (?:defeated|controls|completed) (?:(?:this|that) [\w -]+?|it) (may )?(.+)$/i))) {
		const t = again(`${m[1] ? 'you may ' : 'that player '}${m[2]}`)
		if (t) return t
	}
	if ((m = s.match(/^each player may (.+)$/i))) {
		const st = sentence(`you may ${m[1].replace(/\btheir\b/gi, 'your').replace(/\bthem\b/gi, 'you')}`, names, villainNames)
		if (st) return [{ k: 'forEachPlayer', steps: st }]
	}
	if ((m = s.match(/^you may discard this card to (.+)$/i))) {
		const y = sentence(m[1], names, villainNames)
		if (y) return [{ k: 'choose', options: [{ label: `Discard this card: ${m[1]}`, steps: [{ k: 'discardSelf' }, ...y] }, { label: 'No', steps: [] }] }]
	}
	// "Give a hero +1 THW, …": in a team game, you pick whose
	if ((m = s.match(/^give a hero (\+\d+ (?:ATK|THW|DEF).*)$/i))) {
		const y = again(`your hero gets ${m[1]}`)
		if (y) return [{ k: 'choosePlayer' }, ...y]
	}
	// Universal Church of Truth
	if (/^exhaust that player identity and stun it$/i.test(s)) return [{ k: 'exhaust', who: 'hero' }, { k: 'status', s: 'stun', who: 'hero' }]
	if ((m = s.match(/^until the end of the (?:phase|round|turn),? (.+)$/i))) {
		const t = again(m[1] + ' until the end of the phase')
		if (t) return t
	}
	if ((m = s.match(/^(.+?) gets? \+(\d+) (ATK|THW|DEF|SCH)(?:,? (?:and )?\+(\d+) (ATK|THW|DEF|SCH))?(?:,? and \+(\d+) (ATK|THW|DEF|SCH))?(?: until the end of the (?:phase|round|turn)| this phase| this round)?$/i))) {
		const w = /^each .*character/i.test(m[1]) ? 'eachFriendly' : whoOf(m[1], names)
		if (w) {
			const out: Step[] = []
			for (const [n, st] of [[m[2], m[3]], [m[4], m[5]], [m[6], m[7]]]) if (n) out.push({ k: 'bonus', stat: st.toLowerCase() as 'atk', n: Number(n), who: w })
			return out
		}
	}
	// "deal damage to an enemy equal to your ATK", "…, where X is the amount of threat on Bomb Scare"
	const withX = (base: string, expr: string): Step[] | null => {
		const st = sentence(base, names, villainNames)
		if (!st) return null
		const fix = (x: Step[]): Step[] => x.map((y) => ('n' in y && (y as { n: unknown }).n === 'X' ? ({ ...y, n: { expr } } as Step) : y))
		const out = fix(st)
		return JSON.stringify(out).includes('"expr"') ? out : null
	}
	if ((m = s.match(/^(.+?),? where X is (?:equal to )?(.+)$/i))) {
		const t = withX(m[1].replace(/\s*\(to a maximum of [^)]*\)/i, ''), m[2])
		if (t) return t
	}
	if ((m = s.match(/^(deal|remove|heal|place|take|draw|discard) (damage|threat|cards?|indirect damage)\s*(.*?) equal to (.+)$/i))) {
		const rest = m[3].trim()
		const base = `${m[1]} X ${m[2]}${rest ? ' ' + rest : ''}`
		const t = withX(base, m[4])
		if (t) return t
	}
	// "A, then B" / "A and B" / "A; B"
	const splits = [/,? then,? /i, /; /, new RegExp(`,? and (?=(?:${VERBS}) )`, 'i'), new RegExp(`, (?=(?:${VERBS}) )`, 'i')]
	for (const re of splits) {
		const parts = s.split(re)
		if (parts.length > 1) {
			// "Stun an enemy and deal 7 damage to it": it = that enemy, not this card
			if (/\b(?:an?|the) (?:enemy|minion|ally|character|villain)$/i.test(parts[0])) for (let k = 1; k < parts.length; k++) parts[k] = parts[k].replace(/\b(to|from) it$/i, '$1 that character')
			const st = parts.map((x) => sentence(x, names, villainNames))
			if (st.every(Boolean)) return st.flat() as Step[]
		}
	}
	if ((m = s.match(/^(?:choose and )?discard (?:an?|the|1) (.+? (?:card|upgrade|support|ally)) you control( with the highest cost)?$/i))) {
		const what = matchOf(m[1])
		if (what?.some((q) => q.traits)) return [{ k: 'cost', c: { k: 'cards', act: 'discard', from: 'play', mine: true, what: what.map((q) => (m![2] ? { ...q, top: true as const } : q)), n: 1, text: s.replace(/^choose and /i, '') } }]
	}
	if (/^in player order, each player /i.test(s)) return again(s.replace(/^in player order, /i, ''))
	// "Each player draws 1 card." → each player, "draw 1 card"
	if ((m = s.match(new RegExp(`^each (?:player|hero) (${VERB3}) (.+)$`, 'i')))) {
		const v = m[1].toLowerCase().replace(/ies$/, 'y').replace(/(sh|ch|ss|x)es$/, '$1').replace(/s$/, '')
		const st = sentence(`${v} ${m[2]}`.replace(/ and (take|discard)s /gi, ' and $1 ').replace(/\btheir\b/gi, 'your').replace(/\bthemselves\b/gi, 'yourself').replace(/\bthem\b/gi, 'you'), names, villainNames)
		if (st) return [{ k: 'forEachPlayer', steps: st }]
	}
	// "That player / the first player / you take(s) …"
	if ((m = s.match(new RegExp(`^(?:that player|the first player|the engaged player|the active player|you|your hero|the player) (${VERB3}|${VERBS}) (.+)$`, 'i')))) {
		const v = m[1].toLowerCase().replace(/ies$/, 'y').replace(/(sh|ch|ss|x)es$/, '$1').replace(/(?<!s)s$/, '')
		const st = again(`${v} ${m[2]}`.replace(/\btheir\b/gi, 'your').replace(/\bthemselves\b/gi, 'yourself'))
		if (st) return st
	}
	return null
}

/** Effect text (several sentences, "Choose:" bullets) → steps. Unread sentences become manual steps. */
const RES: Record<string, string> = { energy: 'e', mental: 'm', physical: 'p', wild: 'w' }
/** "Spend a [energy] resource", "Spend [physical][physical] resources" */
function spendOf(cost: string): Step | null {
	const m = cost.match(/^spend (?:an? |\d+ )?((?:\[(?:energy|mental|physical|wild)\]\s*)+)(?: ?resources?)?\.?$/i)
	if (!m) return null
	const rs = [...m[1].matchAll(/\[(\w+)\]/g)].map((x) => RES[x[1].toLowerCase()])
	return { k: 'spendRes', r: rs[0], n: rs.length }
}

export function effect(text: string, names: string[], villainNames: string[] = []): Step[] {
	// "- Exhaust the Milano." lines are bullets too; a text that starts with bullets is a choice
	let t = text.trim().replace(/^\s*-\s?(?=[A-Z])/gm, '• ').replace(/ \(first player decides ties\.?\)\.?/gi, '.')
	t = t.replace(/choose a card in your hand\. swap that card with/i, 'Swap a card in your hand with')
	t = t.replace(/(damage to (?:an enemy|that enemy|that minion)) and (stun|confuse) it\b/gi, '$1 and $2 that enemy')
	const seq = t.match(/^make the following \d+ attacks in order:\s*([\s\S]*)$/i)
	if (seq) t = seq[1].replace(/•\s*/g, '')
	// "If that card's printed resource has:\n[physical] - Stun that enemy.\n…" / "If you are in:\n• hero form, …"
	// "• If you are Bruce Banner, discard 2 cards… • If you are Hulk, exhaust your hero."
	const ifRows = t.match(/^([\s\S]*?)\n((?:•\s*if you are [^\n]+\n?)+)$/i)
	if (ifRows) {
		const before = ifRows[1].trim() ? effect(ifRows[1], names, villainNames) : []
		const rows = ifRows[2]
			.split('\n')
			.map((l) => l.replace(/^•\s*/, '').trim())
			.filter(Boolean)
			.map((l) => {
				const c = l.match(/^if you are (?:in )?(.+?), (.+)$/i)
				return c ? { cond: c[1], steps: effect(c[2], names, villainNames) } : { cond: l, steps: [{ k: 'manual', text: l } as Step] }
			})
		const mode = rows.every((r) => /(hero|alter-ego) form$/i.test(r.cond)) ? 'form' : 'name'
		return [...before, { k: 'branch', mode, rows }]
	}
	const br = t.match(/^([\s\S]*?)\b(?:if|depending on whether) ([^:\n]{0,90}?):\s*\n((?:\s*(?:•|\[(?:physical|energy|mental|wild)\])[\s\S]*))$/i)
	if (br) {
		const before = br[1].trim() ? effect(br[1], names, villainNames) : []
		const head = br[2].toLowerCase()
		const rows = br[3]
			.split(/\n/)
			.map((l) => l.replace(/^\s*•\s*/, '').trim())
			.filter(Boolean)
			.map((l) => {
				const r = l.match(/^\[(physical|energy|mental|wild)\]\s*[-–—]\s*(.+)$/i)
				if (r) return { cond: r[1].toLowerCase(), text: r[2] }
				const c = l.match(/^(.+?)(?:\s+[-–—]\s+|,\s*)(.+)$/)
				return c ? { cond: c[1].replace(/^if you are /i, ''), text: c[2] } : { cond: l, text: '' }
			})
		const mode = /resource/.test(head) ? 'res' : rows.every((r) => /(hero|alter-ego) form$/i.test(r.cond)) ? 'form' : rows.every((r) => NAMES.identities.has(r.cond.toLowerCase()) || names.slice(0, 2).includes(r.cond) || /^(angel|archangel)$/i.test(r.cond)) ? 'name' : /that card is/.test(head) && rows.every((r) => /^(aggression|justice|leadership|protection)$/i.test(r.cond)) ? 'aspect' : 'ask'
		const out = rows.map((r) => ({ cond: r.cond, steps: /^all of the above\.?$/i.test(r.text) ? [{ k: 'noop' } as Step] : effect(r.text, names, villainNames) }))
		return [...before, { k: 'branch', mode, rows: out }]
	}
	if (/^•/.test(t)) t = 'Choose one:\n' + t
	const choose = t.match(/^([\s\S]*?)choose(?: one)?:\s*\n?([\s\S]*)$/i)
	if (choose && /•/.test(choose[2])) {
		const each = /^for each s\.h\.i\.e\.l\.d\. support you control,\s*$/i.test(choose[1].replace(/\[\[|\]\]/g, ''))
		const before = each ? [] : effect(choose[1], names, villainNames)
		const options = choose[2]
			.split('•')
			.map((o) => o.trim())
			.filter(Boolean)
			.map((o) => {
				const ar = o.split('→')
				if (ar.length > 1) {
					const cost = ar[0].trim()
					const sp = spendOf(cost)
					const pre: Step[] = cost.toLowerCase() === `exhaust ${names[2]?.toLowerCase()}` && names[0] === '\u0000' ? [{ k: 'exhaust', who: 'thisCard' }] : /^exhaust a player's identity$/i.test(cost) ? [{ k: 'choosePlayer', ready: true }, { k: 'exhaustHeroCost' }] : /^exhaust .+ and take \d+ damage$/i.test(cost) ? [{ k: 'exhaustHeroCost' }, { k: 'dmg', n: Number(cost.match(/(\d+) damage$/i)![1]), to: 'hero' }] : /^exhaust /i.test(cost) ? [{ k: 'exhaustHeroCost' }] : /^place \d+ acceleration tokens? on the main scheme$/i.test(cost) ? effect(cost, names, villainNames) : /^remove \d+ [\w ]*counters? from /i.test(cost) ? effect(`${cost}.`, names, villainNames) : sp ? [sp] : [{ k: 'manual', text: cost }]
					return { label: o.replace(/\.$/, ''), steps: [...pre, ...effect(ar.slice(1).join('→'), names, villainNames)] }
				}
				return { label: o.replace(/\.$/, ''), steps: effect(o, names, villainNames) }
			})
		return [...before, each ? { k: 'perSupport', steps: [{ k: 'choose', options }] } : { k: 'choose', options }]
	}
	const out: Step[] = []
	// split into sentences (keep "e.g." safe enough) and also on " and " joins handled per sentence
	const parts = t
		.split(/(?<=\.)(?<!\b(?:Ms|Mr|Mrs|Dr)\.)(?<!S\.H\.I\.E\.L\.D\.(?=\s+[a-z]))\s+|(?<=!)\s+(?=[A-Z])|\n+/)
		.map((p) => p.trim())
		.filter(Boolean)
	let m2: RegExpMatchArray | null
	for (const p of parts) {
		const last = out[out.length - 1]
		// the game knows whether it worked
		m2 = last?.k === 'dropAll' || (last?.k === 'counter' && last.max !== undefined) ? p.match(/^if you cannot, (.+)$/i) : last?.k === 'enemyAttacks' ? p.match(/^if no attack was made this way, (.+)$/i) : null
		if (m2 && !/this card gains surge/i.test(m2[1])) {
			const st = sentence(m2[1], names, villainNames)
			if (st?.length) {
				out.push({ k: 'otherwise', steps: st })
				continue
			}
		}
		// "Titania attacks your hero. If Titania did not attack, heal all damage from Titania and this card gains surge."
		if (last?.k === 'enemyAttacks' && (m2 = p.match(/^if (.+?) did not attack, (.+?) and this card gains surge\.?$/i)) && last.who === `named:${m2[1].toLowerCase()}`) {
			const st = sentence(m2[2], names, villainNames)
			if (st) {
				out.push({ k: 'otherwise', steps: [...st, { k: 'surge' }] })
				continue
			}
		}
		// "Exhaust each Persona support in play. For each support exhausted this way, …. If no Persona support was exhausted this way, …"
		if (out.some((x) => x.k === 'exhaustKind')) {
			if ((m2 = p.match(/^for each \w+ exhaust(?:ed)? this way, the villain heals (\d+) damage\.?$/i))) {
				out.push({ k: 'heal', who: 'villain', n: { expr: 'milled:card', mul: Number(m2[1]) } })
				continue
			}
			if (/^if no .+ was exhausted this way, this card gains surge\.?$/i.test(p)) {
				out.push({ k: 'surgeIfNot', by: 'milled' })
				continue
			}
		}
		// "Remove 3 threat from a scheme. If this removes the last threat from that scheme, …"
		if (last?.k === 'thwart' && (m2 = p.match(/^if this removes the last threat (?:from|on) that scheme, ([\s\S]+)$/i))) {
			const may = /^you may (?!discard an attachment)/i.test(m2[1])
			const st = sentence(may ? m2[1].slice(8) : m2[1], names, villainNames)
			if (st?.length) {
				out.push({ k: 'ifCleared', steps: may ? [{ k: 'choose', options: [{ label: `${m2[1][8].toUpperCase()}${m2[1].slice(9).replace(/\.$/, '')}`, steps: st }, { label: 'No', steps: [] }] }] : st })
				continue
			}
		}
		// "Deal 7 damage to an enemy. If this attack defeats that enemy, …": the attack knows
		if (last?.k === 'dmg' && (m2 = p.match(/^if this attack defeats that enemy, ([\s\S]+)$/i))) {
			const st = sentence(m2[1], names, villainNames)
			if (st?.length && st.every((x) => ['status', 'heal', 'counter', 'ready', 'draw', 'ninja'].includes(x.k)) && !JSON.stringify(st).includes('"that"')) {
				out.push({ k: 'powerEnd', if: 'killed', steps: st })
				continue
			}
		}
		// "Stun and confuse Gamora. If Gamora is already stunned or confused, …": looked at before the status cards are given
		if ((m2 = p.match(/^stun and confuse (.+?)\.?$/i)) && NAMES.identities.has(m2[1].toLowerCase())) {
			out.push({ k: 'asPlayer', name: m2[1].toLowerCase(), steps: [{ k: 'status', s: 'stun', who: 'hero' }, { k: 'status', s: 'conf', who: 'hero' }] })
			continue
		}
		if (last?.k === 'asPlayer' && (m2 = p.match(/^if (.+?) is already stunned or confused, this card gains surge\.?$/i)) && m2[1].toLowerCase() === last.name) {
			last.steps.unshift(...(['stun', 'conf'] as const).map((x): Step => ({ k: 'ifStatus', s: x, who: 'hero', steps: [{ k: 'surge' }] })))
			continue
		}
		// "Discard cards from your deck until you discard a Colossus card. Add that card to your hand."
		if (last?.k === 'deckUntil' && !last.then && /^(?:add|return) that card to your hand\.?$/i.test(p)) {
			last.then = 'hand'
			continue
		}
		const st = sentence(p, names, villainNames)
		// "If X, Y. Otherwise, Z." → Z is the "No" answer of the question about X
		const prev = out[out.length - 1]
		// with or without "instead": the status card just given doesn't count
		const already = p.match(/^if you (?:(?:were|are) )?already (stunned|confused), (.+?)(?: instead)?\.?$/i)
		if (already && prev?.k === 'status' && prev.who === 'hero') {
			const alt = sentence(already[2], names, villainNames)
			if (alt) {
				out[out.length - 1] = { k: 'statusOr', s: already[1].toLowerCase() === 'stunned' ? 'stun' : 'conf', alt }
				continue
			}
		}
		// "Give Rhino a tough status card. If Rhino already has a tough status card, …": looked at before it is given
		if (st?.length === 1 && st[0].k === 'ifStatus' && prev?.k === 'status' && prev.s === st[0].s && prev.who === st[0].who && /^if .+? already has /i.test(p)) {
			out.splice(out.length - 1, 0, st[0])
			continue
		}
		if (st && st.length === 1 && st[0].k === 'otherwise' && prev?.k === 'choose' && prev.options.length === 2 && prev.options[1].label === 'No' && !prev.options[1].steps.length) {
			prev.options[1] = { label: 'No', steps: st[0].steps }
			continue
		}
		// "Each player discards the top 5 cards of their deck. For each … a player discards this way, that player …"
		if (prev?.k === 'deckMill' && prev.each && (m2 = p.match(/^for each (.+?) a player discards this way, that player takes (\d+) damage\.?$/i))) {
			const own = eachNum(`${m2[1]} discarded this way`, Number(m2[2]))
			if (own) {
				out[out.length - 1] = { k: 'forEachPlayer', steps: [{ k: 'mill', n: prev.n }, { k: 'dmg', n: own, to: 'hero' }] }
				continue
			}
		}
		if (prev?.k === 'dmg' && (m2 = p.match(/^this damage ignores tough status cards?(?: if you have the (\w+) trait)?\.?$/i))) {
			for (let k = out.length - 1; k >= 0 && out[k].k === 'dmg'; k--) out[k] = { ...out[k], thru: m2[1] ?? true } as Step
			continue
		}
		if ((m2 = p.match(/^X is (?:equal to )?(.+?)\.?$/i)) && prev && 'n' in prev && (prev as { n: unknown }).n === 'X') {
			out[out.length - 1] = { ...prev, n: { expr: m2[1] } } as Step
			continue
		}
		// "Choose to either deal X damage … or place X threat …. X is …"
		if (m2 && prev?.k === 'choose' && JSON.stringify(prev).includes('"n":"X"')) {
			out[out.length - 1] = JSON.parse(JSON.stringify(prev).replaceAll('"n":"X"', `"n":${JSON.stringify({ expr: m2[1] })}`)) as Step
			continue
		}
		// "For each Psi-Katana you control, prevent 2 additional damage": part of the same thwart / prevention
		if ((prev?.k === 'thwart' || prev?.k === 'prevent') && typeof prev.n === 'number' && (m2 = p.match(/^for each (psi-\w+) you control, (remove|prevent) (\d+) additional (?:threat from that scheme|damage)\.?$/i)) && (m2[2].toLowerCase() === 'remove') === (prev.k === 'thwart')) {
			out[out.length - 1] = { ...prev, n: { mul: Number(m2[3]), count: `${m2[1]} you control`, plus: prev.n } } as Step
			continue
		}
		if ((m2 = p.match(/^for each (psi-\w+) you control, (.+?)\.?$/i))) {
			// "choose an enemy and deal 2 damage to it": it = the one chosen
			const each = sentence(m2[2].replace(/^(choose an? (enemy|scheme)\b.*) it$/i, (_w, a: string, t: string) => `${a} that ${t}`), names, villainNames)
			if (each) {
				out.push({ k: 'eachOwn', count: `${m2[1]} you control`, steps: each })
				continue
			}
		}
		// "For each upgrade attached to that enemy, you may deal 1 additional damage to it."
		if ((prev?.k === 'dmg' || prev?.k === 'thwart') && typeof prev.n === 'number' && (m2 = p.match(/^for each (upgrade attached to that (?:enemy|scheme)), you may (?:deal|remove) (\d+) additional (damage to|threat from) it\.?$/i)) && /^d/i.test(m2[3]) === (prev.k === 'dmg')) {
			out[out.length - 1] = { ...prev, n: { mul: Number(m2[2]), count: m2[1].toLowerCase(), plus: prev.n } } as Step
			continue
		}
		// "Bullseye attacks you. If he is not in play, find him and reveal him."
		if (prev?.k === 'enemyAttacks' && prev.who.startsWith('named:') && /^if (?:he|she|it) is not in play, find (?:him|her|it) and reveal (?:him|her|it)\.?$/i.test(p)) {
			const name = prev.who.slice(6)
			out[out.length - 1] = { k: 'ifInPlay', name, not: false, steps: [prev] }
			out.push({ k: 'otherwise', steps: [{ k: 'encSearch', what: name, then: 'reveal', discard: true }] })
			continue
		}
		// "Grim Reaper activates against you. If Grim Reaper is not in play, find him and reveal him."
		if (prev?.k === 'foeActivates' && prev.name && p.toLowerCase().startsWith(`if ${prev.name} is not in play, find `) && /find (?:him|her|it) and reveal (?:him|her|it)\.?$/i.test(p)) {
			out[out.length - 1] = { k: 'ifInPlay', name: prev.name, not: false, steps: [prev] }
			out.push({ k: 'otherwise', steps: [{ k: 'encSearch', what: prev.name, then: 'reveal', discard: true }] })
			continue
		}
		if (prev?.k === 'playThat' && /^that attack gains piercing\.?$/i.test(p)) {
			prev.gains = ['piercing']
			continue
		}
		if (prev?.k === 'manualLook' && (prev as { n: number }).n === 1 && (m2 = p.match(/^if (?:that card|it) is an? (.+?), draw it\.?$/i))) {
			out[out.length - 1] = { k: 'drawTopIf', what: m2[1] }
			continue
		}
		if (!st && /^draw (?:one|1), discard (?:one|1), and put (?:one|1) back on top of your deck/i.test(p) && prev?.k === 'manualLook') {
			out[out.length - 1] = { k: 'lookTop', n: (prev as { n: number }).n, rest: 'top' }
			continue
		}
		if (!st && /^add (?:one|1) of (?:those|them) to your hand and place the rest on the bottom of your deck in any order/i.test(p) && prev?.k === 'manualLook') {
			out[out.length - 1] = { k: 'lookTop', n: (prev as { n: number }).n, rest: 'bottom' }
			continue
		}
		if (!st && /^add (\d+|one|1) (?:of them )?to your hand and discard the (?:others?|rest)/i.test(p) && prev?.k === 'manualLook') {
			out[out.length - 1] = { k: 'lookTop', n: (prev as { n: number }).n }
			continue
		}
		if (st && st.length === 1 && st[0].k === 'thatCard' && prev?.k === 'encSearch') {
			const t = st[0].then
			prev.then = t === 'engageFirst' ? 'engage' : t === 'hand' ? 'hand' : t
			continue
		}
		if (st) out.push(...st.filter((x) => x.k !== 'noop'))
		else {
			// "X and Y" with two simple halves: try each
			const halves = p.replace(/\.$/, '').split(/,? and (?=(?:deal|draw|heal|remove|place|stun|confuse|ready|exhaust|give|discard)\b)/i)
			if (halves.length > 1) {
				const hs = halves.map((h) => sentence(h, names, villainNames))
				if (hs.every(Boolean)) {
					for (const h of hs) out.push(...h!)
					continue
				}
			}
			out.push({ k: 'manual', text: p })
		}
	}
	return out
}

const TIMING: [RegExp, Timing, ('hero' | 'alter')?][] = [
	[/^hero action$/i, 'action', 'hero'],
	[/^alter-ego action$/i, 'action', 'alter'],
	[/^((first player|forced) )?action$/i, 'action'],
	[/^hero resource$/i, 'resource', 'hero'],
	[/^alter-ego resource$/i, 'resource', 'alter'],
	[/^resource$/i, 'resource'],
	[/^hero re[s]?ponse$/i, 'response', 'hero'],
	[/^alter-ego response$/i, 'response', 'alter'],
	[/^response$/i, 'response'],
	[/^hero interrupt$/i, 'interrupt', 'hero'],
	[/^alter-ego interrupt$/i, 'interrupt', 'alter'],
	[/^(first player )?interrupt$/i, 'interrupt'],
	[/^forced response( \((hero|alter-ego)\))?$/i, 'forcedResponse'],
	[/^forced interrupt( \((hero|alter-ego)\))?$/i, 'forcedInterrupt'],
	[/^when revealed( \([^)]+\))?$/i, 'whenRevealed'],
	[/^preparation$/i, 'preparation'],
	[/^when defeated$/i, 'whenDefeated'],
	[/^setup$/i, 'setup'],
	[/^special$/i, 'special'],
	[/^boost$/i, 'boost'],
]

function windowOf(trigger: string): Window | undefined {
	const t = trigger.toLowerCase()
	if (/when (the villain|an enemy|a villain) (initiates an attack|attacks) (against )?you/.test(t)) return 'villainAttacksYou'
	// without "from an attack" it is any damage: damageMoment()
	if (/when (your hero|you) would take (any amount of )?damage from an (enemy )?attack/.test(t)) return 'attackDamage'
	if (/when a treachery( card)? is revealed/.test(t)) return 'treachery'
	if (/at the end of the round/.test(t)) return 'endRound'
	return undefined
}

/** what happens to a card: played, entering play, engaging, revealed, spent, dealt, discarded from a deck, counters, attached, readied… */
export type CardMoment = 'encMilled' | 'enters' | 'played' | 'playingAny' | 'engages' | 'revealing' | 'revealed' | 'inHand' | 'spent' | 'dealing' | 'dealtTo' | 'milled' | 'countUp' | 'countOut' | 'accel' | 'attachedTo' | 'readying' | 'readied' | 'encReset' | 'deckReset' | 'abUsed' | 'surging' | 'counting' | 'toVictory'
/** A moment in the game that triggers an ability; the engine's emit() announces the same ones. */
export interface Moment {
	/** damage: only indirect damage counts */
	indirect?: true
	/** a defeat, or the main scheme losing its last threat */
	lastThreat?: true
	on: 'madeDefender' | 'villainPhaseBegins' | 'recovering' | 'stepOneDone' | 'stepThree' | 'villainPhaseEnds' | 'playerPhaseBegins' | 'playerPhaseEnds' | 'roundEnds' | 'turnBegins' | 'turnEnds' | 'changing' | 'changed' | 'flipped' | 'recovered' | 'defending' | 'defended' | 'falling' | 'defeat' | 'fell' | 'leaves' | 'cleared' | 'using' | 'used' | 'playing' | 'playedEvent' | 'foeWould' | 'foeActs' | 'foeActed' | 'foeGiven' | 'boosting' | 'boosted' | 'hurting' | 'hurt' | 'statusing' | 'statusOn' | 'toughOff' | 'threatening' | 'threatened' | 'lifted' | 'completing' | 'ignored' | CardMoment
	/** changing mass form: any change, or to this very side */
	mass?: 'any' | 'this'
	/** what was ignored on the minion or scheme */
	past?: ('guard' | 'patrol' | 'cri')[]
	/** whose moment: yours, this card's own, or any player's (default) */
	who?: 'you' | 'self' | 'hero' | 'ally'
	/** changing form: to which one ("this" = the side with the text) */
	to?: 'hero' | 'alter'
	/** … and the side showing now has this trait (Giant, Tiny) */
	now?: string
	trait?: string
	/** defending: against whom, and how it went */
	from?: string
	result?: 'noDamage' | 'alive' | 'exact'
	/** defeats and leaving play: what it happens to, who does it and how */
	about?: Noun
	by?: Noun
	how?: 'attack' | 'thwart' | 'basic' | 'enemyAttack' | 'cons' | 'notCons'
	exact?: true
	/** your side attacks, thwarts or defends (using / used), or plays such an event (playing / playedEvent) */
	power?: PowerMoment
	/** an enemy would attack / attacks / attacked (or schemes), or one of its boost cards is turned faceup */
	foe?: FoeMoment
	/** about to take (hurting) or having taken (hurt) at least this much damage from an attack */
	min?: number
	/** only damage to a defender, excess damage, or exactly what it has left */
	guarding?: true
	excess?: true
	lethal?: true
	/** CardMoments: which card ("aerial event", "minion"), this card itself, any but this one, the card it is attached to… */
	what?: string
	/** not a minion already kept from activating */ unheld?: true; self?: true
	other?: true
	host?: Noun
	label?: string
	fromDeck?: true
	resolved?: true
	kit?: true
	/** "after X engages you or activates against you": both */
	orEngages?: true
	/** Silk Sense: "… or resolve a treachery card" */
	orTreachery?: true
	/** Eidetic Memory: the revealed card shares a set with a tucked one */
	tucked?: true
}
export interface FoeMoment {
	modes: ('attack' | 'scheme')[]
	actor?: Noun
	nonElite?: true
	/** the player ("you") or character it is against */
	at?: Noun
	undefended?: true
	/** it damaged this kind of character (or, for a scheme, placed threat) */
	hurt?: Noun | true
}
export type Act = 'attack' | 'thwart' | 'defend' | 'recover'
export interface PowerMoment {
	acts: Act[]
	actor?: Noun
	target?: Noun
	/** only basic powers */
	basic?: true
	/** the target is unique, confused, not Elite, or has an upgrade */
	cond?: 'unique' | 'confused' | 'upgrade' | 'nonelite'
	result?: 'hurt' | 'cleared'
	/** "when you use your "Optic Blast" ability" */
	ability?: string
	/** an attack with this keyword (any: some keyword) */
	kw?: 'ranged' | 'any'
	/** "when you would attack … instead": the attack doesn't happen */
	instead?: true
	/** events of this aspect */
	aspect?: string
	/** "in Solid mass form": the form it was done in, whatever it is by now */
	mass?: string
}

/** A card described in a trigger: "you", "an ally you control", "attached minion", "a Sentinel minion", "Ronan the Accuser". */
export interface Noun {
	is?: 'you' | 'self' | 'host' | 'identity'
	kinds?: ('minion' | 'enemy' | 'ally' | 'side' | 'character' | 'friendly' | 'villain' | 'support' | 'main')[]
	trait?: string
	name?: string
	/** it has this card attached */
	has?: string
	mine?: true
	other?: true
	/** stunned or confused; sharing a trait with your hero */
	afflicted?: true
	shares?: true
}
function nounOf(c: CardData, s: string): Noun | null {
	const t = s.trim().replace(/^the player who /, '')
	const me = c.n.toLowerCase()
	const ident = c.t === 'hero' || c.t === 'alter_ego'
	let m: RegExpMatchArray | null
	if (/^(you|your hero|your identity)$/.test(t) || (ident && t === me)) return { is: 'you' }
	if (/^(this (card|scheme|side scheme|villain|ally|minion)|here)$/.test(t) || t === me) return { is: 'self' }
	if (/^(the )?attached (enemy|minion|villain|scheme|side scheme|ally|character|card)$/.test(t)) return { is: 'host' }
	if (/^(a player|an identity)$/.test(t)) return { is: 'identity' }
	if ((m = t.match(/^(?:the|an) enemy (?:that has (.+) attached|with (.+?)(?: attached)?)$/))) return { has: m[1] ?? m[2] }
	if (t === 'the villain') return { kinds: ['villain'] }
	if (t === 'one of your allies') return { kinds: ['ally'], mine: true }
	if (['hero', 'alter_ego', 'ally', 'event', 'upgrade', 'support', 'resource'].includes(c.t) && NAMES.identities.has(t)) return { is: 'you' }
	if ((m = t.match(/^(an?|another) (.+?)( you control)?$/))) {
		const KINDS: Record<string, NonNullable<Noun['kinds']>[number]> = { minion: 'minion', enemy: 'enemy', ally: 'ally', 'side scheme': 'side', character: 'character', support: 'support' }
		const out: Noun = { kinds: [] }
		const parts = m[2].split(/ or (?:an? )?/)
		for (const [i, p] of parts.entries()) {
			const q = p.match(/^(?:(.+) )?(side scheme|minion|enemy|ally|character|support)$/)
			if (!q) return null
			if (q[1] === 'friendly') out.kinds!.push('friendly')
			else {
				if (q[1] && (i > 0 || /facedown|play area/.test(q[1]))) return null
				if (q[1]) out.trait = q[1]
				out.kinds!.push(KINDS[q[2]])
			}
		}
		if (m[1] === 'another') out.other = true
		if (m[3]) out.mine = true
		return out
	}
	if (NAMES.villains.has(t) || NAMES.cards.has(t)) return { name: t }
	return null
}
/** "When an enemy would attack you", "After Rhino attacks and damages a character", "When a boost card is turned faceup during an attack"… */
function foeMoment(c: CardData, ab: Ability, t0: string): Moment | null {
	// the player's own "when you are attacked / would take damage" cards are offered by openWindow()
	if (c.f !== 'encounter' && (ab.window === 'villainAttacksYou' || ab.window === 'attackDamage')) return null
	const me = c.n.toLowerCase()
	const t = t0.replace('samarai', 'samurai').replace(/ you , /, ' you ').replace(/ a non-villain character$/, ' a character')
	const ident = c.t === 'hero' || c.t === 'alter_ego'
	let m: RegExpMatchArray | null
	const who = (s: string): Noun | null => {
		if (me.startsWith(`${s} (`)) return { is: 'self' }
		if (s === 'attached leader' || s === 'attached enemy' || s === 'the attached villain') return { is: 'host' }
		if (s === 'a villain' || s === 'the enemy leader') return { kinds: ['villain'] }
		const on = s.match(/^(?:an|the) enemy with (.+?) attached(?: to it)?$/)
		if (on) return { has: on[1] }
		const n = nounOf(c, s)
		// "Kang" is "Kang (The Conqueror)"
		return n ?? ([...NAMES.villains].some((v) => v.startsWith(`${s} (`)) ? { name: s } : null)
	}
	const victim = (s: string): Noun | null =>
		/^(you|you or an ally you control|your identity)$/.test(s) ? { is: 'you' } : s === 'a hero' || s === 'a player' ? { is: 'identity' } : s === 'a character' ? { kinds: ['character'] } : s === 'a character you control' ? { kinds: ['friendly'], mine: true } : s === 'the attached identity' ? { is: 'host' } : ident && s === me ? { is: 'you' } : who(s)
	// boost cards
	if (/^after an attacking enemy is given a facedown boost card$/.test(t)) return { on: 'foeGiven', foe: { modes: ['attack'] } }
	if ((m = t.match(/^(when|after) a boost card (?:is|on an enemy attacking (you) would be) turned face ?up(?: (while the villain attacks|during a scheme activation|during an? (undefended )?attack( against you)?))?$/)))
		return { on: m[1] === 'when' ? 'boosting' : 'boosted', foe: { modes: m[3] === 'during a scheme activation' ? ['scheme'] : m[2] || m[3] ? ['attack'] : ['attack', 'scheme'], ...(/the villain/.test(m[3] ?? '') ? { actor: { kinds: ['villain' as const] } } : {}), ...(m[4] ? { undefended: true as const } : {}), ...(m[2] || m[5] ? { at: { is: 'you' as const } } : {}) } }
	// damage from attacks
	if ((m = t.match(/^(when|after) (.+?) (?:would (?:take|be dealt)|takes?|is dealt) (?:any amount of |at least (\d+) |more than (\d+) )?damage from an (enemy )?attack$/))) {
		const about = victim(m[2])
		return about && { on: m[1] === 'when' ? 'hurting' : 'hurt', about, how: m[5] ? 'enemyAttack' : 'attack', ...(m[3] ? { min: Number(m[3]) } : m[4] ? { min: Number(m[4]) + 1 } : {}) }
	}
	if ((m = t.match(/^(when|after) (.+?) is attacked$/)) && !/play area/.test(m[2])) {
		const about = victim(m[2])
		return about && { on: m[1] === 'when' ? 'hurting' : 'hurt', about, how: 'attack', min: 0 }
	}
	// "After X engages you or activates against you", "When X activates or is defeated": the other half has its own job
	const s = t.replace(/ engages you or (?=activates)/, ' ').replace(/ activates or (?:is defeated|leaves play)$/, ' activates')
	const ACT = '(?:(?:makes|initiates) an? (?:undefended )?(?:attack|activation|scheme)|(?:attack|scheme|activate)s?)'
	if (!(m = s.match(new RegExp(`^(when|after) (.+?) (would )?(${ACT}(?: or ${ACT})*)(?: (and places threat on the main scheme)| and damages (.+)| (against )?(.+))?$`)))) return null
	let actor = m[2] === 'a non-elite minion' ? null : who(m[2])
	const foe: FoeMoment = { modes: /activat/.test(m[4]) ? ['attack', 'scheme'] : (['attack', 'scheme'] as const).filter((x) => m![4].includes(x)) }
	if (!actor && m[2] === 'a non-elite minion') {
		actor = { kinds: ['minion'] }
		foe.nonElite = true
	}
	// only enemies: your own side has powerMoment()
	if (!actor || actor.is === 'you' || actor.is === 'identity' || actor.kinds?.some((k) => !['enemy', 'minion', 'villain'].includes(k)) || (actor.is === 'self' && !['villain', 'leader', 'minion'].includes(c.t)) || (actor.is === 'host' && c.f !== 'encounter' && !/attached (enemy|minion|villain|leader)/.test(m[2]))) return null
	foe.actor = actor
	if (/undefended/.test(m[4])) foe.undefended = true
	if (m[5]) foe.hurt = true
	if (m[6]) {
		const v = victim(m[6])
		if (!v) return null
		foe.hurt = v
	}
	if (m[8]) {
		const at = victim(m[8].replace(/^the .+ player$/, 'you').replace(/^an identity with the (.+) trait$/, 'a $1 character'))
		if (!at) return null
		foe.at = at.kinds?.includes('character') && !at.trait ? undefined : at
		if (/^the .+ player$|^a player$/.test(m[8])) foe.at = undefined
		if (!foe.at) delete foe.at
	}
	return { on: m[1] === 'after' ? 'foeActed' : m[3] ? 'foeWould' : 'foeActs', foe, ...(/ engages you or activates/.test(t) ? { orEngages: true as const } : {}) }
}

/** What such a card does to the activation, as steps the engine knows; anything else is read the usual way. */
function foeBody(c: CardData, m: Moment, body: string): string {
	const D = (s: Step) => `⟪do ${JSON.stringify(s)}⟫`
	const n = (x: string) => (/^\d+$/.test(x) ? Number(x) : 1)
	const A = '(?:this|that|the)(?: enemy\'s)?'
	const T = String.raw`(?=[.,]|$| and )`
	const re = (x: string) => new RegExp(x, 'gi')
	const victim = /\b(?:that|the attacked) (character|ally|hero|identity)\b/i.test(body)
	let b = body
		.replace(/\[\[|\]\]/g, '')
		.replace(/(\S) +/g, '$1 ')
		.replace(/ \./g, '.')
		.replace(/the attacked (character|hero|ally)/gi, 'that $1')
		.replace(/boost icons? boost\b/g, 'boost icon')
		.replace(/ ?\(\[boost\]\)/g, '')
		// the card just discarded is "discarded this way"
		.replace(/\b(boost|resource) (icons?) on (?:that|the discarded) card\b/gi, '$1 $2 discarded this way')
		.replace(/\b(take|deal) ((?:indirect )?damage)( to [^.,]+?)? equal to the number of boost icons discarded this way/gi, '$1 1 $2$3 for each boost icon discarded this way')
		.replace(/that character is stunned/gi, 'stun that character')
		.replace(/avenger's tower/gi, 'Avengers Tower')
		.replace(/\s*\(max [^)]*\)\.?/gi, '')
		.replace(/if it is already stunned/gi, 'if that character was already stunned')
		.replace(/\s*continue that activation\./gi, '')
	if (m.about?.is === 'self') b = b.replace(/give (?:him|her|it) a facedown/gi, 'give this minion a facedown')
	if (m.foe?.actor?.is === 'self') b = b.replace(/\b(counters?) on (?:him|her|it)\b/gi, '$1 on this card')
	if (m.foe) b = b.replace(/\b(give|from|stun|confuse|damage to|counters? on|on) (it|him|her)\b/gi, victim ? '$1 that character' : '$1 that enemy')
	b = b.replace(/(?:at the end of|after) (?:this|that) attack, discard ([^.]+)/gi, (w, x) => (/^this card$/i.test(x) || x.toLowerCase() === c.n.toLowerCase() ? D({ k: 'discardAfterAttack' }) : w))
	if (m.on === 'foeWould') {
		b = b
			.replace(/(^\s*|, |\. )(?:the villain|that enemy|he|she|it) schemes instead\b/gi, (_w, x) => x + D({ k: 'switchTo', mode: 'scheme' }))
			.replace(/(^\s*|, |\. )(?:the villain|that enemy|he|she|it) attacks you instead\b/gi, (_w, x) => x + D({ k: 'switchTo', mode: 'attack' }))
		// "discard this card instead": the activation doesn't happen
		const first = b.match(/^([^.]+?) instead\./i)
		if (first && !/\battacks?\b|^if /i.test(first[1])) b = `${D({ k: 'cancelAttack' })}. ${first[1]}.${b.slice(first[0].length)}`
	}
	b = b
		.replace(/cancel that activation(?: and )?/gi, (w) => D({ k: 'cancelAttack' }) + (/and /i.test(w) ? '. ' : ''))
		.replace(re(`(?:this|that) activation removes threat instead of placing it`), D({ k: 'schemeRemoves' }))
		.replace(/each of (?:his|her|its) boost cards gains \[boost\]/gi, D({ k: 'boostEach', n: 1 }))
		.replace(/reduce the amount of threat placed on the scheme by (\d+)/gi, (_w, x) => D({ k: 'attackPlus', n: -n(x), stat: 'sch' }))
		.replace(/(?:do not give .+? a boost card for (?:this|that) activation)/gi, D({ k: 'extraBoost', n: -9 }))
		.replace(/declare (.+?)(?: as)?(?: the defender)? without exhausting (?:him|her|them)/gi, (_w, x) => D({ k: 'defendWith', who: x.toLowerCase().startsWith(c.n.toLowerCase()) && c.t === 'ally' ? 'thisCard' : 'hero' }))
		.replace(/(?:she|he|you) gets? \+(\d+) DEF for (?:this|that) attack/gi, (_w, x) => D({ k: 'powerPlus', n: n(x) }))
		.replace(/prevent all of that attack's damage/gi, D({ k: 'prevent', n: 'all' }))
		.replace(re(`prevent (\\d+|all) damage from ${A} attack`), (_w, x) => D({ k: 'prevent', n: /all/i.test(x) ? 'all' : n(x) }))
		.replace(/(prevent 3 damage[^.]*|⟪do [^⟫]*⟫) and (?=(?:deal|gain|give|stun) )/gi, '$1. ')
		.replace(/\. deal (\d+) damage to that enemy/g, '. Deal $1 damage to that enemy')
		.replace(/gain a tough status card/gi, 'give your hero a tough status card')
		.replace(/reduce the amount of damage (?:this attack deals) by (\d+)/gi, (_w, x) => D({ k: 'prevent', n: n(x) }))
		.replace(/reduce damage from that attack by the number of boost icons discarded this way/gi, D({ k: 'prevent', n: { expr: 'milled:boost' } }))
		.replace(/reduce the amount of damage (?:she|he|it) takes by 1 for each skill counter on Finesse/gi, D({ k: 'prevent', n: { mul: 1, count: 'skill counter on finesse' } }))
		.replace(/(?:you|she|he) cannot take more than (\d+) damage from (?:this|that) attack/gi, (_w, x) => D({ k: 'capDamage', n: n(x) }))
		.replace(/reduce that amount to (\d+)/gi, (_w, x) => D({ k: 'capDamage', n: n(x) }))
		.replace(/prevent that damage and discard this card instead/gi, `${D({ k: 'prevent', n: 'all' })}. Discard this card`)
		.replace(/deal that damage to the attack(?:er|ing character) instead/gi, `${D({ k: 'prevent', n: 'all' })}. ${D({ k: 'dmg', n: { expr: 'the damage dealt' }, to: 'that' })}`)
		.replace(/deal that much damage to the attacking enemy/gi, D({ k: 'dmg', n: { expr: 'the damage dealt' }, to: 'that' }))
		.replace(/deal an equal amount of damage to that enemy/gi, D({ k: 'dmg', n: { expr: 'the damage dealt' }, to: 'that' }))
		.replace(/remove an equal amount of threat from here/gi, D({ k: 'thwart', n: { expr: 'the damage dealt' }, from: 'thisCard' }))
		.replace(/if (?:this|that) attack damages a (?:hero|character), (?:that (?:hero|character) is stunned|stun that (?:hero|character))/gi, D({ k: 'attackGains', kw: 'stunOnDamage' }))
		.replace(/discard each tough status card from that character/gi, D({ k: 'clearStatus', who: 'that', s: 'tough' }))
	b = b
		.replace(/place that damage here instead\. then, if there is at least (\d+) damage here, discard ([^.]+)/gi, (w, x, y) => (y.toLowerCase() === c.n.toLowerCase() || /^this card$/i.test(y) ? D({ k: 'absorb', n: { expr: 'the damage dealt' }, max: n(x) }) : w))
		// the attack hits somebody else
		.replace(/\b(?:it|he|she) attacks (?:an? )?((?:your )?[A-Z][^.]*?) instead/g, (w, x) => (c.t === 'ally' ? w : /^your |leader/.test(x) ? `⟪hand⟫${w}` : D({ k: 'redirectAttack', to: x.toLowerCase() })))
		.replace(/\bit attacks the villain instead/gi, (w) => `⟪hand⟫${w}`)
	if (m.on === 'boosting') b = b.replace(/cancel (?:all|its|the|that card's) boost icons(?: on that card| discarded this way)?( and "boost" ability)?/gi, (_w, x) => D({ k: 'cancelBoost', what: x ? 'both' : 'icons' })).replace(/discard it instead/gi, D({ k: 'cancelBoost', what: 'card' })).replace(/deal 1 damage to the villain for each boost icon cancell?ed this way/gi, D({ k: 'dmg', n: { expr: 'milled:boost' }, to: 'villain' }))
	if (m.on === 'foeActs' || m.on === 'boosting') {
		// more boost cards, dealt before the attack goes on
		b = b.replace(/give (?:(?!\bgive\b)[^.⟪•])+? (an|a|another|\d+) (?:additional )?(?:facedown )?(?:additional )?boost cards?(?: for (?:this|that) (?:attack|activation))?(?= if | and |[.,]|\s*$)/gi, (_w, x) => D({ k: 'extraBoost', n: n(x) }))
		b = b.replace(/For each (treachery discarded this way), [^.,]+ gets \+(\d+) ATK for this attack/gi, (_w, what, k) => D({ k: 'attackPlus', n: eachNum(what, n(k))!, stat: 'atk' }))
		// "he gets +1 ATK for this attack for each …", "+X SCH and +X ATK for this activation, where X is …"
		b = b
			.replace(/until the end of (?:his|her|its) attack, ((?:(?! gets).)+ gets \+\d+ ATK)/gi, '$1')
			.replace(/(^|\. )((?:(?! gets )[^.⟪])+) gets \+(\d+) (ATK|SCH)(?: for (?:this|that) attack)? for each ([^.]+?)(?: for (?:this|that) attack)?(?=\.|$)/gi, (w, x, _a, k, st, what) => {
				const q = eachNum(what, n(k)) ?? (/^(?:[\w-]+ )?(?:minions? engaged with you|side schemes? in play)$|counters? (?:on|here)\b/i.test(what) || /^cards? with a printed \[\w+\] resource in your hand$/i.test(what) ? { mul: n(k), count: what.toLowerCase() } : null)
				return x + (q ? D({ k: 'attackPlus', n: q as Num, stat: st.toLowerCase() as 'atk' }) : `⟪hand⟫${w.slice(x.length)}`)
			})
			.replace(/(?:(?! gets )[^.⟪])+ gets \+X SCH and \+X ATK for (?:this|that) activation(?:, where|\.) X is ([^.]+)/gi, (w, x) => (knownExpr(x) ? D({ k: 'attackPlus', n: { expr: x }, stat: 'atk' }) : w))
			.replace(/(?:(?! gets )[^.⟪])+ gets \+1 SCH and \+1 ATK for this activation/gi, (w) => (/^ ?if /i.test(w) ? w : D({ k: 'attackPlus', n: 1, stat: 'atk' })))
			.replace(/, (?:(?! gets )[^.,⟪])+ gets \+1 SCH and \+1 ATK for this activation/gi, `, ${D({ k: 'attackPlus', n: 1, stat: 'atk' })}`)
	}
	if (m.on === 'foeActs') b = b.replace(/place that threat on ([^.,]+), if able/i, (_w, x) => D({ k: 'schemeOn', name: x.toLowerCase() }))
	b = b.replace(/gets \+(\d+) ATK for the attack/gi, 'gets +$1 ATK for this attack')
	b = b.replace(/(⟪do [^⟫]*⟫) and (⟪do)/g, '$1. $2').replace(/(⟪do [^⟫]*⟫) if ([^.]+)/g, 'If $2, $1')
	return b.replace(/resolve (?:his|her) (?=["“])/i, "resolve the villain's ")
}
const knownExpr = (x: string) => /^(?:twice )?the number of (?:cards|\[(?:energy|mental|physical)\] resources) in your hand\.?$|^the number of \[(?:energy|mental|physical)\] resources on cards you control\.?$|^(?:his|her|its) total ATK\.?$/i.test(x.trim())

const actOf = (w: string): Act => (/^attack/.test(w) ? 'attack' : /^thwart/.test(w) ? 'thwart' : 'defend')
/** "After you attack or thwart", "When Groot makes a basic attack", "After Nova uses a basic power", "After you play an Attack event"… */
function powerMoment(c: CardData, t0: string): Moment | null {
	const form = t0.match(/ in (solid|phased) mass form$/)
	const q = form && powerMoment(c, t0.slice(0, form.index))
	if (q?.power) return { ...q, power: { ...q.power, mass: form![1] } }
	const t = t0.replace('sp/dr', 'sp//dr').replace(/ (?:to make|performs?) /, ' makes ').replace(/ makes a basic (thwart|attack) or (?:a )?basic (thwart|attack)(?: action)?$/, ' makes a basic $1 or $2')
	let m: RegExpMatchArray | null
	const when = /^when/.test(t) || /^after you exhaust your hero to /.test(t0)
	if ((m = t.match(/^when you use your ["“](optic blast)["”] ability$/))) return { on: 'using', power: { acts: ['attack'], actor: { is: 'you' }, ability: m[1] } }
	if ((m = t.match(/^(?:when|after) you play an? (?:(aggression|justice|leadership|protection) )?((?:attack|thwart|defense)(?: or (?:attack|thwart|defense))*) event$/)))
		return { on: when ? 'playing' : 'playedEvent', power: { acts: m[2].split(' or ').map(actOf), actor: { is: 'you' }, ...(m[1] ? { aspect: m[1] } : {}) } }
	const on = when ? 'using' : 'used'
	const out: PowerMoment = { acts: [] }
	let who: string
	let target = ''
	if ((m = t.match(/^(?:when|after) you use one of (.+?)['’]s? basic powers$/)) || (m = t.match(/^(?:when|after) (.+?) uses? a basic (?:hero )?power$/))) {
		who = m[1]
		out.acts = ['attack', 'thwart', 'defend', 'recover']
		out.basic = true
	} else if ((m = t.match(/^(?:when|after) (.+?) (?:exhausts? your hero )?makes? an? basic ((?:attack|thwart|defense)(?: or (?:attack|thwart|defense))*)(?: against (.+?))?(?: and damages (.+))?$/))) {
		who = m[1].replace(/ exhausts? your hero$/, '')
		out.acts = m[2].split(' or ').map(actOf)
		out.basic = true
		target = m[4] ?? m[3] ?? ''
		if (m[4]) out.result = 'hurt'
	} else if ((m = t.match(/^(?:when|after) (.+?) makes? an? (ranged )?attack(?: that has a (keyword))?$/))) {
		who = m[1]
		out.acts = ['attack']
		if (m[2] || m[3]) out.kw = m[2] ? 'ranged' : 'any'
	} else if ((m = t.match(/^(?:when|after) (.+?) (would )?((?:attack|thwart|defend)s?(?: or (?:attack|thwart|defend)s?)*)(?: and (damages?|removes all threat from|removes threat from))?(?: (.+))?$/))) {
		who = m[1]
		out.acts = m[3].split(' or ').map(actOf)
		if (m[2]) out.instead = true
		if (m[4]) out.result = m[4] === 'removes all threat from' ? 'cleared' : 'hurt'
		target = m[5] ?? ''
	} else return null
	// who does it: always somebody on the players' side
	if (/attached (enemy|minion|villain)/.test(who) || (c.f === 'encounter' && /attached character/.test(who))) return null
	if (who === 'a hero') out.actor = { is: 'identity' }
	else if (who === 'you or an ally you control') out.actor = { kinds: ['friendly'], mine: true }
	else if (who === 'attached hero') out.actor = { is: 'host' }
	else out.actor = nounOf(c, who.replace(/^an? friendly (.+) character$/, 'a $1 character')) ?? undefined
	const a = out.actor
	if (!a || a.has || a.kinds?.some((k) => ['enemy', 'minion', 'villain', 'side', 'support'].includes(k)) || (a.is === 'self' && c.t !== 'ally') || (a.name && (c.f === 'encounter' || NAMES.villains.has(a.name)))) return null
	if (target) {
		let w = target
		const cut = (re: RegExp, k: PowerMoment['cond'], by = ' ') => {
			if (re.test(w)) {
				w = w.replace(re, by).trim()
				out.cond = k
			}
		}
		cut(/ unique (?=enemy)/, 'unique')
		cut(/ confused (?=enemy)/, 'confused')
		cut(/ non-elite (?=minion)/, 'nonelite')
		cut(/ with an upgrade attached$/, 'upgrade', '')
		w = w.replace(/^a enemy$/, 'an enemy').replace(/ engaged with a player$/, '')
		if (w !== 'a scheme') {
			const n = nounOf(c, w)
			if (!n || n.is === 'you') return null
			out.target = n
		}
	}
	return { on, power: out }
}

/** "for each boost icon discarded this way", "for each Gift card you control": only counts the engine really knows */
function eachNum(what: string, mul: number): Num | null {
	const w = what.toLowerCase().replace(/\s*\(?\[boost\]\)?/g, '').replace(/\s+/g, ' ').trim()
	const m = w.match(/^(boost|resource|area) icons? discarded this way$/) ?? w.match(/^(card)s? discarded this way$/)
	if (m) return { expr: `milled:${m[1]}`, mul }
	const res = w.match(/^(?:printed )?\[(energy|mental|physical|wild)\] resources? discarded this way$/)
	if (res) return { expr: `milled:${res[1]}`, mul }
	if (/^different aspect cards? discarded this way$/.test(w)) return { expr: 'milled:aspects', mul }
	const diff = w.match(/^different (resource|card) types? discarded this way$/)
	if (diff) return { expr: diff[1] === 'card' ? 'milled:types' : 'milled:kinds', mul }
	if (/^treachery discarded this way$/.test(w)) return { expr: 'milled:treachery', mul }
	if (w === "that card's printed cost" || w === 'your atk') return { expr: w, mul }
	if (/^(?:[\w.-]+ )?(card|upgrade|support|ally)s? you control$/.test(w)) return { mul, count: w }
	return null
}

/** Rewrites what a card does to the attack / thwart that triggered it ("+2 ATK for that attack", "that attack deals 1 additional damage"). */
function powerBody(m: Moment, body: string): string {
	let b = body
		// Rapid Growth, Havok, Leading Blow, Rictor: the same things, said another way
		.replace(/ and get (\+\d+) to that power for this use/gi, '. You get $1 to that power for this use')
		.replace(/(For each [^,.]+, )(\S[^,.]*? gets \+\d+ ATK for this attack) and takes (\+\d+ consequential damage)(?: \(\[cost\]\))?/gi, '$1$2. $1it takes $3 from this attack')
		.replace(/reduce your hero's ATK for that attack by the number of printed boost icons on that card/gi, '⟪plus -1|boost icon discarded this way⟫')
		.replace(/(Deal \d+ damage to each minion engaged with you) for each resource on the discarded card/g, (_w, x) => `For each resource icon discarded this way, ${x.toLowerCase()}`)
	if (m.power!.actor?.is === 'self') b = b.replace(/(counters?) (on|from) (?:him|her)\b/gi, '$1 $2 this card')
	if (m.power!.acts.includes('attack') && !m.power!.acts.includes('defend')) b = b.replace(/\b(stun|confuse) it\b/gi, '$1 that enemy').replace(/(\d+ damage) to it\b/gi, '$1 to that enemy').replace(/(counters?) on it\b/gi, '$1 on that enemy')
	// one sentence at a time, keeping the line breaks of lists
	return b
		.split(/((?<=\.)\s+|\n+)/)
		.map((x, i) => (i % 2 ? x : powerSentence(x)))
		.join('')
}
function powerSentence(s: string): string {
	const A = String.raw`(?:(?! and )[^\s.,•→⟫—\]])(?:(?! and )[^.,•→⟫—\]\n]){0,44}?`
	const USE = '(?:that|this) (?:attack|thwart|defense|use|action)'
	const N = String.raw`([+–−-]\d+)`
	const COST = String.raw`consequential damage(?: \(\[cost\]\))? (?:after|for|from) (?:this|that) (?:attack|thwart|use)`
	const num = (n: string) => Number(n.replace(/[–−]/, '-'))
	const tok = (whole: string, n: string, each?: string, k = 'plus') => (each && !eachNum(each, 1) ? whole : `⟪${k} ${num(n)}${each ? `|${each.trim()}` : ''}⟫`)
	const re = (x: string) => new RegExp(x, 'gi')
	const byHand = (x: string) => `⟪hand⟫${x.trim()}`
	if (/^for each /i.test(s)) {
		const t = s
			.replace(re(`^For each ([^,.]+), ${A} gets? ${N} (?:(?:ATK|THW) for ${USE}|to that power for this use)`), (w, e, n) => tok(w, n, e))
			.replace(re(`^For each ([^,.]+), ${A} takes ${N} ${COST}`), (w, e, n) => tok(w, n, e, 'cons'))
		return t !== s || !/\bgets? [+–−-]/i.test(s) ? t : byHand(s)
	}
	const t = s
		.replace(re(String.raw`(?:this|that) (?:attack|thwart) (?:deals|removes) (\d+) additional (?:damage|threat)(?: to that enemy)?(?: for each ([^.,]+))?`), (w, n, e) => tok(w, n, e))
		.replace(/increase the amount of (?:damage|threat) (?:that|this) (?:event|attack|thwart) (?:deals|removes)(?: to that enemy)? by (\d+)(?= and|[.,]|$)/gi, '⟪plus $1⟫')
		.replace(/increase the amount of damage that event deals by its printed cost/gi, "⟪plus 1|that card's printed cost⟫")
		.replace(re(String.raw`${A} gets? \+X (?:THW|ATK) for (?:that|this) (?:attack|thwart), where X is equal to (?:her|his|your) ATK`), '⟪plus 1|your ATK⟫')
		.replace(re(String.raw`${A} gets? ${N} (?:THW and \+\d+ ATK|ATK|THW|DEF) for ${USE}(?: for each ([^.,(]+))?(?=[.,]| and|$)`), (w, n, e) => tok(w, n, e))
		.replace(re(`${A} gets? ${N} to that (?:basic )?power for this use(?: for each ([^.,(]+))?(?=[.,]| and|$)`), (w, n, e) => tok(w, n, e))
		.replace(/you get \+(\d+) DEF(?=[.,]|$)/gi, '⟪plus $1⟫')
		.replace(/that ally does not take consequential damage for (?:this|that) (?:use|attack|thwart)/gi, '⟪cons none⟫')
		.replace(re(`${A} takes? ${N} ${COST}`), (w, n) => tok(w, n, undefined, 'cons'))
		.replace(/^After (?:that|this) (?:attack|thwart|use) resolves, /i, '⟪end⟫')
		.replace(/^After that thwart ends, if your hero removed all threat from a scheme that way, /i, '⟪end cleared⟫')
		.replace(/^If (?:this|that) (?:attack|thwart) (?:defeats|defeated) (?:that enemy|attached scheme), /i, '⟪end killed⟫')
		.replace(/^If that attack still deals damage, /i, '⟪end hurt⟫')
		.replace(/(⟪(?:plus|cons)[^⟫]*⟫) and (?:this attack |that attack )?gains? /g, '$1. This attack gains ')
	// whatever else it does to this attack is done by hand, never guessed
	return /\bgets? [+–−-](?:\d|X)/.test(t) && /(?:that|this) (?:attack|thwart|use|action)/i.test(t) ? byHand(s) : t
}

/** Villains whose "would be defeated" only makes sense with the rest of their scenario (their own jobs on the to-do list). */
const LATER = new Set(['21165b', '32130', '39052', '40168a', '45103b', '50165a', '50166a', '55029a', '55030a', '55031a', '55032a', '60110a', '60110b', '60111a', '60111b'])

/** "When X would be defeated", "After X attacks and defeats Y", "When X leaves play", "When the last threat is removed from here" */
function defeatMoment(c: CardData, t: string): Moment | null {
	if (LATER.has(c.c) || /^routed$/i.test(c.n)) return null
	let m: RegExpMatchArray | null
	if (/^(when|after) the last threat is removed from (this scheme|here)$/.test(t)) return { on: 'cleared', about: { is: 'self' } }
	const HOW: Record<string, Moment['how']> = { 'by an enemy attack': 'enemyAttack', 'by consequential damage': 'cons', 'by anything other than consequential damage': 'notCons', 'except by consequential damage': 'notCons' }
	if ((m = t.match(/^when (.+?) would (?:be defeated|leave play)(?: (by .+))?$/))) {
		const about = nounOf(c, m[1])
		if (!about || (m[2] && !HOW[m[2]]) || /upgrade/.test(m[1])) return null
		return { on: 'falling', about, ...(m[2] ? { how: HOW[m[2]] } : {}) }
	}
	if ((m = t.match(/^(when|after) (.+?) is defeated(?: ((?:by|except) .+))?$/))) {
		const about = nounOf(c, m[2])
		if (!about || (m[3] && !HOW[m[3]])) return null
		return { on: m[1] === 'when' ? 'defeat' : 'fell', about, ...(m[3] ? { how: HOW[m[3]] } : {}) }
	}
	if ((m = t.match(/^(when|after) (.+?) leaves? play$/)) && !/ activates or$/.test(m[2])) {
		const about = nounOf(c, m[2])
		return about && { on: 'leaves', about }
	}
	if (/^when you defeat attached enemy or remove the last threat from attached scheme$/.test(t)) return { on: 'defeat', about: { is: 'host' }, by: { is: 'you' }, lastThreat: true }
	if ((m = t.match(/^(when|after) (.+?) (?:(attack|thwart)s? and )?(?:(exactly )?defeats?|remove the last threat from) (.+?)( with a basic attack)?$/))) {
		const by = nounOf(c, m[2])
		// "remove the last threat from a scheme" also means the main scheme
		const about: Noun | null = m[5] === 'a scheme' ? { kinds: ['side'] } : nounOf(c, m[5])
		if (!by || !about) return null
		const out: Moment = { on: m[1] === 'when' ? 'defeat' : 'fell', about, by }
		if (m[3]) out.how = m[3] as 'attack'
		if (m[6]) out.how = 'basic'
		if (m[4]) out.exact = true
		return out
	}
	return null
}

/** Effects of "would be defeated … instead", and of cards that are defeated or leave play; null = read it the usual way. */
function defeatSteps(c: CardData, m: Moment, body: string, names: string[], villainNames: string[]): Step[] | null {
	const own = c.n.toLowerCase()
	const a = m.about!
	const who: Who = a.is === 'you' ? 'hero' : a.is === 'self' ? 'thisCard' : a.is === 'host' ? 'attached' : 'that'
	const text = body.replace(/\s*\([^)]*\)/g, '').trim()
	let q: RegExpMatchArray | null
	if (m.on === 'falling') {
		if (/holding cell is in play/i.test(text)) {
			const n = Number(text.match(/hit points to (\d+)/i)?.[1] ?? 10)
			return [{ k: 'ifInPlay', name: 'holding cell', not: false, steps: [{ k: 'counter', n: -2, who: 'named:holding cell' }, { k: 'setHp', who, n }] }, { k: 'otherwise', steps: [{ k: 'win' }] }]
		}
		if (/if odin is attached to this scheme/i.test(text)) return [{ k: 'ifHosting', name: 'odin', steps: [{ k: 'dropAttachments', who: 'villain' }, { k: 'flipVillain' }], no: [] }]
	}
	if (/put 1 set-aside Rescued Captive ally into play/i.test(text))
		return [
			{ k: 'manual', text: "Put 1 set-aside Rescued Captive ally into play exhausted under any player's control." },
			{ k: 'choose', options: [{ label: 'Advance to the next stage', steps: [{ k: 'advanceScheme' }] }, { label: 'Stay here: place 3 threat per player here', steps: [{ k: 'threat', n: { per: 3 }, on: 'thisCard' }] }] },
		]
	const one = (raw: string): Step[] | null => {
		const s = raw.trim().replace(/^then,?\s*/i, '').replace(/\.$/, '').replace(/^instead,? |,? instead(?= of|$)/i, '').trim()
		if (!s) return []
		if (m.on === 'falling') {
			if ((q = s.match(/^(?:they )?(?:re)?set .*?hit (?:point dial|points) to (?:(\d+)(\[per_hero\])?|(?:its|his|her) printed hit point value)$/i))) return [{ k: 'setHp', who, n: q[1] ? (q[2] ? { per: Number(q[1]) } : Number(q[1])) : 'printed' }]
			if (/^restore it to its printed hit point value$/i.test(s)) return [{ k: 'setHp', who, n: 'printed' }]
			if (/^change (?:(?:him|her|that identity's form) )?to alter-ego(?: form)?$/i.test(s)) return [{ k: 'toAlter', who }]
			if (/^heal all damage from (it|him|her|them|that minion)$/i.test(s) || s.toLowerCase() === `heal all damage from ${own}`) return [{ k: 'heal', n: 'all', who }]
			if ((q = s.match(/^heal (\d+) damage from (?:it|him|her)$/i))) return [{ k: 'heal', n: Number(q[1]), who }]
			if (/^heal that ally until they have 1 hit point remaining$/i.test(s)) return [{ k: 'setHp', who, n: 1 }]
			if (/^if that card is a treachery, heal all damage from /i.test(s)) return [{ k: 'ifMilled', t: 'treachery', steps: [{ k: 'heal', n: 'all', who }] }]
			if (/^remove this card from the game$/i.test(s)) return [{ k: 'removeSelf' }]
			if (/^discard this (card|attachment)$/i.test(s)) return [{ k: 'discardSelf' }]
			if (/^add (an|1) acceleration token to the main scheme$/i.test(s)) return [{ k: 'accel', n: 1 }]
			if (/^flip this card$/i.test(s)) return c.t === 'villain' ? [{ k: 'flipVillain' }] : [{ k: 'flipSelf' }]
			if (/^flip this card and reveal it$/i.test(s)) return [{ k: 'flipSelf' }, { k: 'revealSelf' }]
		}
		if (/^return it to its owner's hand( of discarding it| instead of discarding it)?$/i.test(s)) return [{ k: 'thatTo', to: 'hand' }]
		if (/^put that ally into play from your discard pile$/i.test(s)) return [{ k: 'putThat' }]
		if (/^deal 1 damage to it$/i.test(s) && /that ally into play/i.test(text)) return [{ k: 'dmg', n: 1, to: 'that' }]
		if (/^shuffle .+ into (her|his|its) owner's deck$/i.test(s) && a.is === 'self') return [{ k: 'thatTo', to: 'deckShuffle' }]
		if (/^shuffle it into the encounter deck(?: instead)?(?: of discarding it)?$/i.test(s) && a.is === 'self') return [{ k: 'thatTo', to: 'encShuffle' }]
		if (/^remove (him|her|it) from the game$/i.test(s) && a.is === 'self') return [{ k: 'removeSelf' }]
		if (/^add .+ and that side scheme to the victory display$/i.test(s)) return [{ k: 'thatTo', to: 'victory' }, { k: 'removeSelf' }]
		if (/^deal (?:the first player|each player 1) (?:an |1 |facedown )?encounter card$/i.test(s)) return [/each/i.test(s) ? { k: 'dealEncounter', each: true } : { k: 'dealEncounter', each: false, first: true }]
		if (/^deal that ally's controller a facedown encounter card$/i.test(s)) return [{ k: 'dealEncounter', each: false }]
		if (/^advance to stage \d+A$/i.test(s)) return [{ k: 'advanceScheme' }]
		if (/^flip .+ to (?:her|his) (?:mystic|wounded) side$/i.test(s)) return [{ k: 'flipVillain' }]
		if ((q = s.match(/^place (\d+) threat on the main scheme in your play area$/i))) return [{ k: 'threat', n: Number(q[1]), on: 'main' }]
		if (/^resolve the "Special" ability on the Setting environment twice$/i.test(s)) return [1, 2].flatMap(() => effect(s.replace(/ twice$/i, '.'), names, villainNames))
		if (/^if Portal Through Time is in play, place 2 threat on it$/i.test(s)) return [{ k: 'ifInPlay', name: 'portal through time', not: false, steps: [{ k: 'threat', n: 2, on: 'named:portal through time' }] }]
		if (/^otherwise, find it and reveal it$/i.test(s)) return [{ k: 'otherwise', steps: [{ k: 'encSearch', what: 'Portal Through Time', then: 'reveal', discard: true }] }]
		if (/^the players escape and win the game$/i.test(s)) return [{ k: 'win' }]
		if ((q = s.match(/^place (\d+)(\[per_hero\])? (?!damage|threat|acceleration)\w+ (?:counters?|tokens?) (here|on ((?:(?! and ).)+))$/i)) && (q[2] || !q[4])) return [{ k: 'counter', n: q[2] ? { per: Number(q[1]) } : Number(q[1]), ...(q[4] ? { who: `named:${q[4].toLowerCase().replace(/^the /, '')}` as Who } : {}) }]
		if ((q = s.match(/^places? (\d+)\[per_hero\] threat here$/i))) return [{ k: 'threat', n: { per: Number(q[1]) }, on: 'thisCard' }]
		return null
	}
	const out: Step[] = []
	let known = false
	for (const sent of text.split(/(?<=\.)\s+/)) {
		const whole = one(sent)
		if (whole) {
			known = true
			out.push(...whole)
			continue
		}
		const bits = sent.split(/, and |, (?!if )| and (?=(?:deal|ready|restore|change|place|places|flip|reveal|discard|remove|add|set|reset|heal)\b)/i)
		if (bits.length > 1 && !/^(if|choose)\b/i.test(sent)) {
			const got = bits.map((b) => one(b))
			if (got.some((x) => x)) {
				known = true
				bits.forEach((b, i) => out.push(...(got[i] ?? effect(`${b.trim().replace(/\.$/, '').replace(/,? instead$/i, '')}.`, names, villainNames))))
				continue
			}
		}
		out.push(...effect(sent, names, villainNames))
	}
	return known ? out : null
}


/** Which moment a Response / Interrupt waits for, when the engine announces it (phases, changing form, recovering, defending). */
export function momentOf(c: CardData, ab: Ability): Moment | null {
	let m = moments.get(ab)
	if (m === undefined) moments.set(ab, (m = readMoment(c, ab)))
	return m
}
const moments = new WeakMap<Ability, Moment | null>()
function readMoment(c: CardData, ab: Ability): Moment | null {
	if (!/^(response|interrupt|forced)/i.test(ab.timing) || !ab.trigger) return null
	if (c.t === 'event' && /^forced/.test(ab.timing) && !ab.when) return null
	const t = ab.trigger.toLowerCase().replace(/\[\[|\]\]/g, '').replace(/\s*\([^)]*\)/g, '').replace(/\s+/g, ' ').trim()
	let m: RegExpMatchArray | null
	if (/ activates or (is defeated|leaves play)$/.test(t)) return foeMoment(c, ab, t)
	if (c.c === '52001a' && /defeat/.test(t)) {
		const d = defeatMoment(c, t)
		return d && { ...d, orTreachery: true }
	}
	if (/^when you reveal a card from the same encounter set as a card tucked under your identity$/.test(t)) return { on: 'revealing', who: 'you', tucked: true }
	if (/defeat|leaves? play|last threat/.test(t) && !/is not defeated/.test(t)) return defeatMoment(c, t)
	if (/^(when|after) the villain phase begins$/.test(t)) return { on: 'villainPhaseBegins' }
	if (/^after (resolving )?step (one|1) of the villain phase$/.test(t)) return { on: 'stepOneDone' }
	if (c.t === 'main_scheme' && /^after placing threat here during step one of the villain phase$/.test(t)) return { on: 'stepOneDone' }
	if (/^at the start of step three of the villain phase$/.test(t)) return { on: 'stepThree' }
	if (/^((when|after) the villain phase ends|at the end of the villain phase)$/.test(t)) return { on: 'villainPhaseEnds' }
	if (/^(when|after) the player phase begins$/.test(t)) return { on: 'playerPhaseBegins' }
	if (/^((when|after) the player phase ends|at the end of the player phase)$/.test(t)) return { on: 'playerPhaseEnds' }
	if (/^((when|after) the round ends|at the end of the round)$/.test(t)) return { on: 'roundEnds' }
	if (/^((when|after) your turn begins|at the start of your turn)$/.test(t)) return { on: 'turnBegins', who: 'you' }
	if (/^((when|after) your turn ends|at the end of your turn)$/.test(t)) return { on: 'turnEnds', who: 'you' }
	// changing form
	const ident = c.t === 'hero' || c.t === 'alter_ego'
	if (/^energy form\./i.test(c.x ?? '') && /^after you change to this form$/.test(t)) return { on: 'flipped', who: 'self' }
	if (ident && /^after you change to this form$/.test(t)) return { on: 'changed', who: 'you', to: c.t === 'hero' ? 'hero' : 'alter' }
	if ((m = t.match(/^(when|after) you (?:change|flip)(?: to)? (form|hero form|alter-ego form)$/)))
		return { on: m[1] === 'when' ? 'changing' : 'changed', who: 'you', ...(m[2] === 'form' ? {} : { to: m[2] === 'hero form' ? ('hero' as const) : ('alter' as const) }) }
	if ((m = t.match(/^after an? (?:([\w-]+) )?(player|identity|alter-ego|hero) changes (?:in)?to (hero|alter-ego) form$/))) return { on: 'changed', to: m[3] === 'hero' ? 'hero' : 'alter', ...(m[1] ? { trait: m[1] } : {}) }
	if ((m = t.match(/^after you change to (giant|tiny) hero form$/))) return { on: 'changed', who: 'you', to: 'hero', now: m[1] }
	if (/^after you change (?:to this )?mass form$/.test(t)) return { on: 'changed', who: 'you', mass: /this/.test(t) ? 'this' : 'any' }
	if ((m = t.match(/^after you ignore the (guard or patrol keyword on a minion|crisis icon on a scheme)$/))) return { on: 'ignored', who: 'you', past: /^c/.test(m[1]) ? ['cri'] : ['guard', 'patrol'] }
	if (/^after bamf! makes nightcrawler the defender of an attack$/.test(t)) return { on: 'madeDefender', who: 'you' }
	const me = c.n.toLowerCase()
	if (!ident && (m = t.match(/^after (?:(you) flip|(.+?) flips) to this side$/)) && (m[1] || m[2] === me)) return { on: 'flipped', who: 'self' }
	// recovering
	if (/^when you (recover|make a basic recovery)$/.test(t)) return { on: 'recovering', who: 'you' }
	if (/^after you (recover|make a basic recovery)$/.test(t)) return { on: 'recovered', who: 'you' }
	if (/^after an identity makes a basic recovery$/.test(t)) return { on: 'recovered' }
	// defending
	if ((m = t.match(/^(when|after) (.+?) (exactly )?defends?( (?:against )?(?:an|an enemy|attached minion's) attack)?(?: from (.+?))?(?: and (takes? no damage|is not defeated))?$/))) {
		const own = c.t === 'ally' && m[2] === me
		const who = own ? ('self' as const) : /^(you|your hero)$/.test(m[2]) || NAMES.identities.has(m[2]) ? ('you' as const) : m[2] === 'a hero' ? ('hero' as const) : m[2] === 'an ally' ? ('ally' as const) : undefined
		const tr = m[2].match(/^an? ([\w.-]+) character$/)
		if (!who && !tr) return powerMoment(c, t)
		const out: Moment = { on: m[1] === 'when' ? 'defending' : 'defended' }
		if (who) out.who = who
		if (tr && tr[1] !== 'friendly') out.trait = tr[1]
		if (m[5] || /attached minion's/.test(m[4] ?? '')) out.from = m[5] && !/^attached/.test(m[5]) ? m[5] : 'attached'
		if (m[6]) out.result = /damage/.test(m[6]) ? 'noDamage' : 'alive'
		if (m[3]) out.result = 'exact'
		return out
	}
	return powerMoment(c, t) ?? foeMoment(c, ab, t) ?? damageMoment(c, ab, t) ?? threatMoment(c, t) ?? cardMoment(c, ab, t)
}

/** "a", "another"… off; null when it isn't a kind of card cardFits() knows */
function whatOf(s: string): { what: string; other?: true } | null {
	const other = /^another /.test(s)
	const w = s.replace(/^(an?|another|the|any) /, '').replace(/ from your hand$/, '').replace(/^(treachery|event) card$/, '$1').trim()
	if (w === 'character') return { what: 'ally or minion', ...(other ? { other } : {}) }
	if (!/(^|\b)(card|event|ally|upgrade|support|minion|treachery|attachment|environment|side scheme|obligation)$|^event with a printed /.test(w) || /same encounter set|would|effect/.test(w)) return null
	return { what: w, ...(other ? { other } : {}) }
}
function cardMoment(c: CardData, ab: Ability, t0: string): Moment | null {
	const t = t0.replace(/[“”]/g, '"').replace(/ ,/g, ',')
	const me = c.n.toLowerCase()
	const mine = (s: string) => s === me || /^(this (card|minion|resource|scheme)|here)$/.test(s)
	const player = c.f !== 'encounter'
	const you = { who: 'you' as const }
	let m: RegExpMatchArray | null
	const kind = (on: CardMoment, s: string, more: Partial<Moment> = {}): Moment | null => {
		const w = whatOf(s)
		return w && { on, ...w, ...more }
	}
	if ((m = t.match(/^after (.+?) is added to the victory display$/))) return kind('toVictory', m[1])
	if (/^when this minion would enter play$/.test(t)) return { on: 'enters', self: true }
	if ((m = t.match(/^(?:after|when) (.+?) enters? play( under your control)?(?: in this play area)?$/))) return mine(m[1]) ? { on: 'enters', self: true } : kind('enters', m[1], m[2] ? you : {})
	if ((m = t.match(/^after (you play|a player plays) (.+?)(?: from your hand)?$/))) return mine(m[2]) ? { on: 'played', self: true } : kind('played', m[2], m[1] === 'you play' ? you : {})
	if ((m = t.match(/^when (you play|a player plays) (.+)$/)) && !/from your hand/.test(m[2])) return kind('playingAny', m[2], m[1] === 'you play' ? you : {})
	if (/^after you resolve an "interrupt" or "response" ability on an event$/.test(t)) return { on: 'played', what: 'event', label: 'react', ...you }
	// engaging
	if ((m = t.match(/^(?:after|when) (.+?) engages (you|your hero|a player)$/))) return mine(m[1]) ? { on: 'engages', self: true } : kind('engages', m[1], m[2] === 'a player' ? {} : you)
	if (t === 'when a minion would engage a player') return { on: 'engages', what: 'minion', unheld: true }
	if (/^(?:after|when) you engage a minion$/.test(t)) return { on: 'engages', what: 'minion', ...you }
	// encounter cards being revealed
	if (ab.window !== 'treachery' || !player) {
		const deck = / from the encounter deck$/.test(t) ? { fromDeck: true as const } : {}
		const u = t.replace(/ from the encounter deck$/, '').replace(/ card$/, ' card')
		// Spider-Tingle only does something to treacheries, so it is only offered for those
		const only = /→ if that card is a treachery, cancel/i.test(ab.text)
		if ((m = u.match(/^when (you|a player) (?:would )?reveals? (.+)$/))) return kind('revealing', only ? 'a treachery' : m[2], { ...deck, ...(m[1] === 'you' ? you : {}) })
		if ((m = u.match(/^when (.+?) is revealed$/))) return kind('revealing', m[1], deck)
		if ((m = u.match(/^after (you|a player) reveals? (.+)$/))) return kind('revealed', m[2], { ...deck, ...(m[1] === 'you' ? you : {}) })
		if (/^after you resolve (a treachery|the "when revealed" effects of a treachery card)$/.test(t)) return { on: 'revealed', what: 'treachery', resolved: true, ...you }
	}
	if (/^when the surge keyword on an encounter card would be resolved$/.test(t)) return { on: 'surging', ...you }
	if (/^after a player is dealt an? (facedown )?encounter card$/.test(t)) return { on: 'dealtTo' }
	if (/^when boost icons on an encounter card (?:would be|are) counted$/.test(t)) return { on: 'counting' }
	if (/^when a player would be dealt an encounter card$/.test(t)) return { on: 'dealing' }
	// your hand and deck
	if ((m = t.match(/^after (.+) enters your hand$/)) && mine(m[1])) return { on: 'inHand', self: true }
	if ((m = t.match(/^(?:after|when) you spend this (?:card|resource)(?: to (?:pay for|play) an? (.+))?$/)) && !/\bgenerates?\b/i.test(ab.text)) return m[1] ? kind('spent', m[1], { self: true }) : { on: 'spent', self: true }
	if ((m = t.match(/^after (.+) is discarded from the top of your deck$/)) && mine(m[1])) return { on: 'milled', self: true }
	if ((m = t.match(/^after an? (.+ minion) is discarded from the top of the encounter deck$/))) return { on: 'encMilled', what: m[1] }
	if (/^after you discard a card from the top of the deck$/.test(t)) return { on: 'milled', ...you }
	if (/^after any number of cards are discarded from the top of a player's deck$/.test(t)) return { on: 'milled' }
	if (/^after (your deck runs out of cards|a player resets their deck)$/.test(t)) return { on: 'deckReset', ...(/your/.test(t) ? you : {}) }
	if (/^after the encounter deck resets$/.test(t)) return { on: 'encReset' }
	// counters
	if ((m = t.match(/^(?:after|when) the last \w+ counter is removed from (.+)$/)) && mine(m[1])) return { on: 'countOut', self: true }
	if ((m = t.match(/^after (?:you place an? [\w-]+ counter|an? [\w-]+ counter is placed) (?:on )?(.+)$/))) {
		if (mine(m[1])) return { on: 'countUp', self: true }
		const about = nounOf(c, m[1])
		return about && { on: 'countUp', about }
	}
	if (/^after an acceleration token is placed on this scheme$/.test(t)) return { on: 'accel', self: true }
	// attaching and readying
	if (/^after this card attaches to a character$/.test(t)) return { on: 'attachedTo', self: true }
	if ((m = t.match(/^after you attach (.+?) to an enemy$/))) return mine(m[1]) ? { on: 'attachedTo', self: true } : kind('attachedTo', m[1], { host: { kinds: ['enemy'] }, ...you })
	if ((m = t.match(/^after (.+) is attached to (.+)$/)) && mine(m[2]) && NAMES.cards.has(m[1])) return { on: 'attachedTo', about: { name: m[1] }, host: { is: 'self' } }
	if (/^when attached character would ready$/.test(t)) return { on: 'readying', about: { is: 'host' } }
	if ((m = t.match(/^after you ready (.+)$/))) {
		const about = nounOf(c, m[1])
		return about && { on: 'readied', about }
	}
	// abilities
	if ((m = t.match(/^after you (?:resolve|trigger|use) (?:your |[\w .-]+'s? )?"(.+?)" ability$/))) return { on: 'abUsed', label: m[1], ...you }
	if ((m = t.match(/^after you resolve the +["“]special["”] ability on your (\w+) support$/))) return { on: 'abUsed', label: 'special', what: `${m[1]} support`, ...you }
	if (/^after you (?:resolve|trigger) the ability of a preparation card you control$/.test(t)) return { on: 'abUsed', what: 'preparation card', ...you }
	if (/^after you resolve an ability on your identity or an identity-specific card$/.test(t)) return { on: 'abUsed', kit: true, ...you }
	return null
}
const CARD_MOMENTS = new Set(['encMilled', 'enters', 'played', 'playingAny', 'engages', 'revealing', 'revealed', 'inHand', 'spent', 'dealing', 'dealtTo', 'milled', 'countUp', 'countOut', 'accel', 'attachedTo', 'readying', 'readied', 'counting', 'encReset', 'deckReset', 'abUsed', 'surging', 'toVictory'])
export const isCardMoment = (on: string): on is CardMoment => CARD_MOMENTS.has(on)
function cardBody(c: CardData, m: Moment, body: string): string {
	const D = (...s: Step[]) => s.map((x) => `⟪do ${JSON.stringify(x)}⟫`).join('. ')
	let b = body.replace(/\[\[|\]\]/g, '').replace(/ \./g, '.')
	const it = m.on === 'attachedTo' ? (m.self ? 'that character' : '') : !m.self && ['enters', 'engages'].includes(m.on) ? (/\bally\b/.test(m.what ?? '') && !/minion/.test(m.what ?? '') ? 'that ally' : 'that minion') : ''
	if (it) b = b.replace(/\b(stun|confuse|exhaust|ready|damage to|damage from) it\b/gi, `$1 ${it}`).replace(/\bgive it\b/gi, `give ${it}`).replace(/attach .+? to it(?=\.|$)/i, D({ k: 'attachSelf', who: 'that' }))
	if (c.t === 'ally' && m.self) b = b.replace(/(counters?) on (?:him|her)\b/gi, '$1 on this card')
	if (m.on === 'revealing')
		b = b
			.replace(/cancel (?:all of its effects|(?:all of )?the effects of that (?:card|treachery|minion)|its "When Revealed" effects) and discard it/i, D({ k: 'cancel', discard: true }))
			.replace(/\bit gains surge/i, D({ k: 'surge', that: true }))
			.replace(/that player reveals another encounter card/i, D({ k: 'revealTop' }))
	b = b
		.replace(/take 1 damage for each icon \([^)]*\) in that card's boost area/i, D({ k: 'dmg', n: { expr: "the number of icons in that card's boost area" }, to: 'hero' }))
		.replace(/^take 1 damage for each card discarded by it/i, (w) => D({ k: 'manual', text: `${w}.` }))
	if (m.on === 'counting')
		b = b
			.replace(/discard the top card of the encounter deck and count the number of boost icons on that card instead/i, D({ k: 'recount' }))
			.replace(/increase or decrease the number of boost icons on that card by 1 for this count/i, D({ k: 'choose', options: [{ label: '1 boost icon fewer', steps: [{ k: 'icons', n: -1 }] }, { label: '1 boost icon more', steps: [{ k: 'icons', n: 1 }] }] }))
	if (m.on === 'playingAny') b = b.replace(/cancel (?:its effects|the effects of that event)(?: and discard it)?/i, D({ k: 'cancelPlay' })).replace(/⟫ and d/i, '⟫. D')
	if (m.on === 'milled' && m.self) b = b.replace(/shuffle it back into your deck/i, D({ k: 'thatTo', to: 'deckShuffle' })).replace(/put (?:him|her|it) into play under your control/i, D({ k: 'putThat' })).replace(/add it to your hand/i, D({ k: 'thatTo', to: 'hand' }))
	if (m.on === 'milled' && !m.self) b = b.replace(/place those cards facedown under this scheme/i, D({ k: 'hoard' }))
	if (m.on === 'played' || m.on === 'spent') b = b.replace(/return that event to your hand(?: from your discard pile| after resolving its effects)?/i, D({ k: 'thatTo', to: 'hand' }))
	if (m.on === 'spent') b = b.replace(/that event (?:deals|removes) (\d+) additional (?:damage|threat)/i, (_w, n) => D({ k: 'powerPlus', n: Number(n) })).replace(/place (\d+) all-purpose counters? on that support after it enters play/i, (_w, n) => D({ k: 'counter', n: Number(n), who: 'that' }))
	if (m.on === 'dealing') b = b.replace(/remove 1 [\w ]*counter from here instead/i, D({ k: 'counter', n: -1, who: 'thisCard' }, { k: 'cancelDeal' }))
	return b
}

/** "When … would take damage, place it here instead. Then, if there is at least N damage here, discard": handled in damage(). [1] or [2] = N, [3] = N in expert mode */
export const ARMOUR = /damage would be (?:dealt to|taken by) [^,]+, place it here instead\.\s*(?:Then, )?if there (?:is|are) (?:at least (\d+)|(\d+) or more) damage here(?: \((\d+) or more in expert mode\))?, (?:discard|(attached enemy attacks the player))|would take any amount of damage, place it here instead\.\s*(?:Then, )?if there (?:is|are) (?:at least (\d+)|(\d+) or more) damage here(?: \((\d+) or more in expert mode\))?, discard/i

/** Damage from any source, and status cards: "When Groot would take any amount of damage", "After a status card is placed on X"… */
function damageMoment(c: CardData, ab: Ability, t0: string): Moment | null {
	if (c.f !== 'encounter' && ab.window === 'attackDamage') return null
	if (ARMOUR.test(ab.text)) return null
	const t = t0.replace('minister sinister', 'mister sinister')
	const victim = (s: string): Noun | null => {
		const n = whom(s)
		// the leader Vision on an encounter card, not a hero or ally Vision
		return n?.name && c.f === 'encounter' && NAMES.villains.has(n.name) ? { ...n, kinds: ['enemy'] } : n
	}
	const whom = (s: string): Noun | null =>
		/^(a hero|an identity|a player)$/.test(s) ? { is: 'identity' } : s === 'a character' ? { kinds: ['character'] } : s === 'the enemy leader' ? { kinds: ['villain'] } : s === 'a character other than your hero' ? { kinds: ['friendly'], other: true, shares: true } : s === 'a stunned or confused friendly character' ? { kinds: ['friendly'], afflicted: true } : (nounOf(c, s) ?? (NAMES.identities.has(s) ? { name: s } : null))
	let m: RegExpMatchArray | null
	const of = (on: Moment['on'], s: string, more: Partial<Moment> = {}): Moment | null => {
		const about = victim(s)
		return about && { on, about, ...more }
	}
	if (/^when you would take any amount of damage from the villain's attack$/.test(t)) return { on: 'hurting', about: { is: 'you' }, by: { kinds: ['villain'] }, how: 'attack' }
	if (/^after damage is placed here$/.test(t)) return { on: 'hurt', about: { is: 'self' } }
	if ((m = t.match(/^after (.+?) takes any amount of indirect damage$/))) return of('hurt', m[1], { indirect: true })
	if ((m = t.match(/^(when|after) (.+?) (?:would (?:take|be dealt)|takes?|is dealt) (?:any amount of |at least (\d+) |more than (\d+) |(\d+) or more )?(consequential )?damage( while defending)?( exactly equal to his remaining hit points)?$/))) {
		const min = m[3] || m[5] ? Number(m[3] ?? m[5]) : m[4] ? Number(m[4]) + 1 : 0
		return of(m[1] === 'when' ? 'hurting' : 'hurt', m[2], { ...(min ? { min } : {}), ...(m[6] ? { how: 'cons' as const } : {}), ...(m[7] ? { guarding: true as const } : {}), ...(m[8] ? { lethal: true as const } : {}) })
	}
	if ((m = t.match(/^when any amount of damage would be dealt to (.+?)( by an attack)?$/))) return of('hurting', m[1], m[2] ? { how: 'attack' } : {})
	if ((m = t.match(/^when you would deal any amount of damage to (.+)$/))) return of('hurting', m[1], { by: { is: 'you' } })
	if ((m = t.match(/^after (?:you|a player) deals? (?:any amount of )?(excess )?damage to (.+)$/))) return of('hurt', m[2], { by: { is: 'you' }, ...(m[1] ? { excess: true as const } : {}) })
	if ((m = t.match(/^after (.+?) deals (\d+) or more damage to (attached .+?) with a single attack$/))) {
		const by = whom(m[1])
		return by && of('hurt', m[3], { by, how: 'attack', min: Number(m[2]) })
	}
	if ((m = t.match(/^when (.+?)'s attack would deal any amount of damage to (.+)$/))) {
		const by = victim(m[1])
		return by && by.is !== 'you' ? of('hurting', m[2], { by, how: 'attack' }) : null
	}
	if ((m = t.match(/^after a status card is placed on (.+)$/))) return of('statusOn', m[1])
	if ((m = t.match(/^after a tough status card is discarded from (.+)$/))) return of('toughOff', m[1])
	if ((m = t.match(/^when (.+?) would (?:gain a (?:confused or stunned|stunned or confused) status card|be stunned or confused)$/))) return of('statusing', m[1])
	return null
}
/** Threat placed on or removed from a scheme, and the main scheme being completed. */
function threatMoment(c: CardData, t: string): Moment | null {
	let m: RegExpMatchArray | null
	if ((m = t.match(/^when (?:any amount of )?threat would be placed on (a|the main) scheme$/))) return { on: 'threatening', about: { kinds: m[1] === 'a' ? ['side', 'main'] : ['main'] } }
	if (/^after (?:any amount of )?threat is placed here$/.test(t)) return { on: 'threatened', about: { is: 'self' } }
	if ((m = t.match(/^after (?:any amount of )?threat is removed from (.+)$/)) && nounOf(c, m[1])?.is === 'self') return { on: 'lifted', about: { is: 'self' } }
	if (/^when any amount of threat is removed from attached scheme by a thwart$/.test(t)) return { on: 'lifted', about: { is: 'host' }, how: 'thwart' }
	if (/^when (the main|this) scheme (is|would be) completed$/.test(t)) return { on: 'completing', about: { kinds: ['main'] } }
	return null
}
const ABOUT_DAMAGE = ['hurting', 'hurt', 'statusing', 'statusOn', 'toughOff', 'threatening', 'threatened', 'lifted', 'completing']
/** What those cards do, as steps the engine knows ("that damage" is filled in by howItWent()). */
function damageBody(c: CardData, m: Moment, body: string): string {
	const D = (...s: Step[]) => s.map((x) => `⟪do ${JSON.stringify(x)}⟫`).join('. ')
	const all: Step = { k: 'prevent', n: 'all' }
	const n: Num = { expr: 'the damage dealt' }
	const placed: Num = { expr: 'the threat placed by it' }
	let b = body.replace(/\[\[|\]\]/g, '').replace(/ \./g, '.')
	const ident = c.t === 'hero' || c.t === 'alter_ego'
	if (m.on === 'hurting') {
		b = b
			.replace(/^return (?:him|her) to your hand/i, D(all, { k: 'returnHand' }))
			.replace(/remove that many [\w ]+ counters? from (?:him|her|it|here)\. For each [\w ]+ counter removed this way, prevent 1 of that damage/i, D({ k: 'soak', n }))
			.replace(/remove 1 [\w ]+ counter from (?:him|her|it|here) instead/i, D({ k: 'soak', n, all: true }))
			.replace(/remove that many [\w ]+ counters? from ((?!here|him|her)[^.]+?) instead/i, (_w, x) => D(all, { k: 'counter', n: { expr: 'the damage dealt', mul: -1 }, who: `named:${x.toLowerCase()}` }))
			.replace(/\(you may\) place that many [\w ]+ counters here instead/i, D({ k: 'choose', options: [{ label: 'Place that damage here as counters', steps: [all, { k: 'counter', n }] }, { label: 'No', steps: [] }] }))
			.replace(/remove (?:that much|an equal amount of) threat from (?:this scheme|here) instead/i, D(all, { k: 'thwart', n, from: 'thisCard' }))
			.replace(/remove that amount of threat from the main scheme instead(?: \(ignoring.*?icons\))?/i, D(all, { k: 'thwart', n, from: 'main' }))
			.replace(/(?:reduce|(increase)) that (?:amount|damage) by (\d+)/i, (_w, up, x) => D({ k: 'prevent', n: up ? -Number(x) : Number(x) }))
			.replace(/increase that amount by that character's ATK/i, D({ k: 'prevent', n: { expr: "that character's ATK", mul: -1 } }))
			.replace(/(?:if that character shares a Trait with your hero, )?reduce that damage by your DEF/i, D({ k: 'prevent', n: { expr: 'your DEF' } }))
			.replace(/prevent X of that damage, where X is equal to double your ATK/i, D({ k: 'prevent', n: { expr: 'double your ATK' } }))
			.replace(/prevent all but (\d+) of that damage\. Place the prevented damage here/i, (_w, x) => D({ k: 'absorb', n, over: Number(x) }))
			.replace(/(?:wiggle your body and )?prevent all but (\d+) of that damage/i, (_w, x) => D({ k: 'capDamage', n: Number(x) }))
			.replace(/prevent that damage(?=\.)/i, D(all))
			.replace(/place it here\. Then, if there is at least (\d+) damage here, discard [^.]+/i, (_w, x) => D({ k: 'absorb', n, max: Number(x) }))
			.replace(/([A-Z][\w -]+?) takes that damage instead/, (w, x) => (x.toLowerCase() !== c.n.toLowerCase() && !NAMES.identities.has(x.toLowerCase()) ? w : D(all, { k: 'dmg', n, to: x.toLowerCase() === c.n.toLowerCase() ? 'thisCard' : 'hero' })))
	} else if (m.on === 'hurt') {
		b = b
			.replace(/attached character takes an equal amount of damage/i, D({ k: 'dmg', n, to: 'attached' }))
			.replace(/place an equal amount of threat here/i, D({ k: 'threat', n, on: 'thisCard' }))
		if (m.about?.is !== 'self') b = b.replace(/^give (?:it|him|her) a tough status card/i, D({ k: 'status', s: 'tough', who: m.about?.kinds?.includes('villain') ? 'villain' : 'attached' }))
		if (b.toLowerCase().startsWith(`${c.n.toLowerCase()} attacks that player`)) b = D({ k: 'enemyAttacks', who: 'thisCard' }) + b.slice(c.n.length + 20)
	} else if (m.on === 'statusing') b = b.replace(/discard this card instead\. Give (?:him|her|it) a tough status card/i, D({ k: 'status', s: 'tough', who: 'attached' }, { k: 'discardSelf' }))
	else if (m.on === 'toughOff') b = b.replace(/(?:he|she) takes (\d+) unpreventable damage/i, (_w, x) => D({ k: 'dmg', n: Number(x), to: 'hero', sure: true }))
	else if (m.on === 'threatening')
		b = b
			.replace(/(?:say "[^"]*" and )?prevent (\d+) of that threat/i, (_w, x) => D({ k: 'lessThreat', n: Number(x) }))
			.replace(/prevent that threat and /i, `${D({ k: 'lessThreat', n: 'all' })}. `)
			.replace(/you (or your ally )?takes? it as damage instead/i, (_w, x) => D({ k: 'lessThreat', n: 'all' }, { k: 'dmg', n: placed, to: x ? 'character' : 'hero' }))
	else if (m.on === 'lifted')
		b = b.replace(/place an equal amount of threat on the main scheme/i, D({ k: 'threat', n: placed, on: 'main' })).replace(/remove an equal amount of threat from a different scheme/i, D({ k: 'thwart', n: placed, from: 'scheme' }))
	else if (m.on === 'completing')
		b = b
			.replace(/place ([^.]+?) and remove all threat from here instead/i, (_w, x) => `${D({ k: 'allBut', n: 0, on: 'main' })}. Place ${x}`)
			.replace(/remove all threat from (?:here|it)(?: \(ignoring[^.]*\))?/i, D({ k: 'allBut', n: 0, on: 'main' }))
			.replace(/(⟫ and place [^.]+?) instead/i, '$1')
			.replace(/⟫ and place/i, '⟫. Place')
	if (ident) b = b.replace(/(counters? on) (?:him|her)\b/gi, '$1 this card')
	// your own hero by name ("ready X-23", "give Colossus a tough status card")
	if (c.f !== 'encounter' && !ident) b = b.replace(/\b(ready|give) ([A-Z][\w. -]*?)(?=\.|$| a tough)/g, (w, v, x) => (NAMES.identities.has(x.toLowerCase()) ? `${v} your hero` : w))
	return b
}

/** The effect of an ability says how it was paid for: "an equal amount of damage", "for each card exhausted this way". */
function paidBody(b: string): string {
	return b
		.replace(/\ban equal amount of (damage|threat)\b/i, 'X $1')
		.replace(/\b(each|number of) (?:[\w-]+ )*?(?:card|ally|upgrade|counter|threat|damage|resource)s? (?:discarded|exhausted|removed|spent|taken)(?: this way)?(?=\s*(?:[.,]|$))/gi, '$1 thing paid')
		.replace(/\bput (X [\w ]*counters? here)/i, 'place $1')
		.replace(/\badd that card to your hand(?=\.?$)/i, 'return that card to your hand')
		.replace(/(equal to that ally's printed hit points) and give/i, '$1. Give')
		.replace(/\b(ready that (\w+) and heal \d+ damage from) it\b/i, '$1 that $2')
		.replace(/\s+\./g, '.')
}

/** "Preparation" abilities answer an attack on Black Widow, the villain: they change that attack, or wait for its end. */
function prepBody(b: string): string {
	const D = (s: Step) => `⟪do ${JSON.stringify(s)}⟫`
	return b
		.replace(/attach this card to Black Widow/i, 'attach this card to the villain')
		.replace(/Prevent all damage from this attack\. In expert mode, deal that much damage to the attacking character/i, D({ k: 'shut', back: true }))
		.replace(/Prevent all damage from this attack/i, D({ k: 'shut' }))
		.replace(/Then, resolve this attack against .+ instead/i, D({ k: 'attackMe' }))
		.replace(/Discard 1 event card from your hand/i, D({ k: 'cost', c: { k: 'cards', act: 'discard', from: 'hand', what: [{ kind: 'event' }], n: 1, text: 'Discard 1 event card from your hand' } }))
		.replace(/After this attack, attach this card to the attacking character/i, D({ k: 'powerEnd', steps: [{ k: 'attachSelf', who: 'that' }] }))
		.replace(/After this attack, put this minion into play engaged with you/i, D({ k: 'powerEnd', steps: [{ k: 'engageSelf' }] }))
		.replace(/After this attack, stun the attacking character/i, D({ k: 'powerEnd', steps: [{ k: 'status', s: 'stun', who: 'that' }] }))
}

const cache = new Map<string, Parsed>()

/** A choice shows the words printed on the card, never the ⟪do …⟫ marks. */
function printedLabels(abilities: Ability[]) {
	for (const ab of abilities) {
		const said = ab.text.split('\n').filter((l) => /^\s*[•-]/.test(l)).map((l) => l.replace(/^\s*[•-]\s*|\.\s*$/g, ''))
		for (const s of ab.steps) if (s.k === 'choose' && s.options.length === said.length) s.options.forEach((o, k) => (/⟪|⟫|^\W*$/.test(o.label) ? (o.label = said[k]) : 0))
	}
}

export function parse(c: CardData, alterName?: string): Parsed {
	const hit = cache.get(c.c)
	if (hit) return hit
	// identities answer to their own names as "you"; any other card's own name means this card
	const ident = c.t === 'hero' || c.t === 'alter_ego'
	const names = ident ? [c.n, alterName ?? c.n, c.s ?? '\u0000'] : ['\u0000', '\u0000', c.n]
	const villainNames = [...NAMES.villains]
	const out: Parsed = { keywords: {}, mods: [], rules: [], abilities: [], notes: [], grants: [] }
	const known = (n: string) => NAMES.cards.has(n) || NAMES.identities.has(n) || NAMES.villains.has(n)
	/** text that is always true: stat bonuses, who may play it, costs… (constants.ts); what isn't read stays a note */
	const constant = (line: string): void => {
		// "If the number of … is at least: • 3 — This minion gains toughness. • 6 — …"
		const rows = line.match(/^(If the (?:amount|number) of .+ is at least):((?:\n• \d+ [—–-] .+)+)$/)
		if (rows) return [...rows[2].matchAll(/• (\d+) [—–-] (.+)/g)].forEach((q) => constant(`${rows[1]} ${q[1]}, ${q[2].replace(/ also /i, ' ')}`))
		// a roll table ("• 9 — …") isn't always true; "S.H.I.E.L.D. trait" is no end of a sentence
		if (/(^|\n)\s*•/.test(line)) return void out.notes.push(line)
		for (const sent of line.split(/(?<=\.)\s+(?![a-z])/)) {
			const had = out.grants.length
			const given = (s: string) => {
				const q = readGrant(s, c, known, (t) => NAMES.traits.has(t))
				if (q) out.grants.push(...q)
				return !!q
			}
			// an obligation that stays in front of you may do something first
			if (c.t === 'obligation' && /^(search|flip|exhaust|place|put|discard|attach|shuffle) /i.test(sent)) {
				out.abilities.push({ timing: 'whenRevealed', cost: [], steps: effect(sent, names, villainNames), text: sent })
				continue
			}
			// a keyword that shares its line with other text
			const lone = sent.trim().replace(/\.$/, '')
			if (/^(victory\s+-?\d+|retaliate \d+|hinder \d+(\s*\[per_hero\])?)$/i.test(lone) || KEYWORDS.some((k) => k.toLowerCase() === lone.toLowerCase())) {
				keyword(lone)
				continue
			}
			if (given(sent)) continue
			// "… gains stalwart and his attacks gain overkill": one at a time, if that helps
			const parts = cutGrant(sent)
			if (parts?.some((q) => given(q) || readConstant(q, c, known) || cutGrant(q)?.some(given))) {
				out.grants.length = had
				parts.forEach(constant)
				continue
			}
			const r = readConstant(sent, c, known)
			if (!r) {
				out.notes.push(sent)
				continue
			}
			out.mods.push(...r.mods)
			out.rules.push(...r.rules)
			for (const s of r.rest.filter((s) => !given(s))) {
				const q = /\bcannot\b|\bignores?\b|is considered/i.test(s) ? readConstant(s, c, known) : null
				if (q && !q.rest.length) out.rules.push(...q.rules)
				else out.notes.push(s)
			}
		}
	}
	/** one printed keyword: "Guard", "Retaliate 1", "Uses (3 web counters)" */
	const keyword = (w: string) => {
		const ww = w.trim()
		const k = KEYWORDS.find((k) => k.toLowerCase() === ww.toLowerCase())
		if (k) out.keywords[k.toLowerCase()] = true
		// Victory 0 and -1 still go to the victory display
		if (/^victory\s+-?\d+$/i.test(ww)) out.keywords.victory = true
		const nk = ww.match(/^(?!victory)(\w+) (\d+)(\s*\[per_hero\])?$/i)
		if (nk && NUM_KEYWORDS.some((q) => q.toLowerCase() === nk[1].toLowerCase())) out.keywords[nk[1].toLowerCase()] = nk[3] ? -Number(nk[2]) : Number(nk[2]) // negative = per hero
		const u = ww.match(/^uses \((\d+)/i)
		if (u) out.uses = Number(u[1])
	}
	const lines: string[] = []
	const D = (s: Step) => `⟪do ${JSON.stringify(s)}⟫`
	/** whole effects of single cards, as steps (the printed words stay in Ability.text) */
	const known1 = (b: string) =>
		b
			// justice D-H: Eros, De-escalation, Husk
			.replace(/confuse a minion for each \[mental\] resource you used to pay for him\./, () => `${D({ k: 'pickMany', who: 'minion', max: 'mental' })}. ${D({ k: 'status', s: 'conf', who: 'picks' })}.`)
			.replace(/Remove an acceleration token from play\./, () => `${D({ k: 'accel', n: -1 })}.`)
			.replace(/Ready Husk after this use\./, () => `${D({ k: 'powerEnd', steps: [{ k: 'ready', who: 'thisCard' }] })}.`)
			.replace(/if you overpaid for [^,]+, put (\d+) [\w ]+? counters? on (?:this card|her|him|it)\./, (_w, k: string) => `${D({ k: 'ifOverpaid', steps: [{ k: 'counter', n: Number(k) }] })}.`)
			// justice D-H: Even the Odds, Everywhere All at Once, Grapnel Launcher, Ghost Rider
			.replace(/Deal 1 damage to the villain for each side scheme defeated this way\./, () => `${D({ k: 'dmg', n: { expr: 'downed' }, to: 'villain' })}.`)
			.replace(/Choose X schemes\. Remove 2 threat from each chosen scheme \(3 threat instead if you overpaid for this card\)\./, () => `⟪cost ${JSON.stringify({ k: 'res', n: 1, max: 'X' })}⟫ → ${D({ k: 'pickMany', who: 'scheme', max: 'X', upTo: true })}. ${D({ k: 'thwartPicks', n: 2, over: 3 })}.`)
			.replace(/make a basic thwart without exhausting[^.]*\. For this thwart, your hero gets \+1 THW and ignores the patrol keyword and any crisis icons[^.]*\./, () => `${D({ k: 'freeThwart', plus: 1 })}.`)
			.replace(/spend a \[energy\] resource \(\[energy\] \[energy\] resources instead if that enemy is the villain\) → confuse that enemy\./, () => `${D({ k: 'energyConfuse' })}.`)
			// aggression A-C
			.replace(/Deal (\d+) damage to the villain\. Deal X additional damage to the villain \(to a maximum of (\d+)\), where X is equal to the villain's stage number\./, (_w, n, max) => `${D({ k: 'dmg', n: { mul: 1, count: 'villain stage', plus: Number(n), cap: Number(n) + Number(max) }, to: 'villain' })}.`)
			.replace(/search the top (\d+) cards of the encounter deck for a minion and put it into play engaged with you\. Shuffle the encounter deck\. If a minion was not put into play this way, discard Angela\./, (_w, n) => `${D({ k: 'digFoe', top: Number(n) })}.`)
			.replace(/use its ATK instead of its DEF for this attack\./, () => `${D({ k: 'powerPlus', n: { expr: 'atk for def' } })}.`)
			.replace(/add 1 boom counter to her\. Then, you may discard Boom Boom to deal 1 damage to each enemy for each boom counter on her\./, () => `${D({ k: 'counter', n: 1 })}. ${D({ k: 'choose', options: [{ label: 'Discard Boom Boom: 1 damage to each enemy for each boom counter', steps: [{ k: 'dmg', n: { mul: 1, count: 'counter here' }, to: 'eachEnemy' }, { k: 'discardSelf' }] }, { label: 'No', steps: [] }] })}.`)
			.replace(/deal 3 damage to the villain and each minion engaged with that player, discarding all tough status cards from those enemies first\./, () => `${D({ k: 'clearStatus', who: 'villainAndMine', s: 'tough', all: true })}. ${D({ k: 'dmg', n: 3, to: 'villainAndMine' })}.`)
			.replace(/Defeat a non-\[*Elite\]* minion with an upgrade attached\. Ignore any [^.]*When Defeated[^.]*abilities on that minion\./, () => `${D({ k: 'defeat', who: 'minion', upgraded: true })}.`)
			.replace(/Deal 2 damage among enemies in play \(3 damage instead if your identity has the \[*Martial Artist\]* trait\)\./, () => `${D({ k: 'split', of: 'dmg', n: 2, more: ['martial artist', 3] })}.`)
			.replace(/Deal 2 damage to an enemy\. If that enemy is defeated, deal 2 damage to a second enemy\. If that enemy is defeated, deal 3 damage to a third enemy\./, () => `${D({ k: 'chain', ns: [2, 2, 3] })}.`)
			// aggression T-Z
			.replace(/resolve this attack against each minion engaged with that player \(in the order of your choice\)\./, () => `${D({ k: 'sweep', engaged: true })}.`)
			.replace(/give him a tough status card if you are engaged with a minion\./, () => `${D({ k: 'ifEngaged', steps: [{ k: 'status', s: 'tough', who: 'thisCard' }] })}.`)
			.replace(/Exhaust your hero and any number of \[*X-MEN\]* allies → deal X damage among enemies in play, where X is the total ATK of the characters you exhausted this way\./, () => `Exhaust your hero → ${D({ k: 'rally', trait: 'x-men' })}. ${D({ k: 'rallyHit' })}.`)
			.replace(/that minion cannot activate until the end of the phase\./, () => `${D({ k: 'hold' })}. ${D({ k: 'later', when: 'phase', steps: [{ k: 'hold', off: true }] })}.`)
			.replace(/choose 2 enemies instead of 1 and resolve this attack against each of them\./, () => `${D({ k: 'twin' })}.`)
			// aggression I-P
			.replace(/For each point of excess damage dealt by this attack, remove 1 threat from the main scheme\./, () => `${D({ k: 'spill', steps: [{ k: 'thwart', n: 0, from: 'main' }] })}.`)
			.replace(/Search the top 4 cards of your deck \(top 7 cards instead if you are in alter-ego form\) for an \[*attack\]* event and add that card to your hand\./i, () => `${D({ k: 'search', what: 'attack event', zone: 'deck', top: 4, alterTop: 7, then: 'hand' })}.`)
			.replace(/For each point of excess damage dealt to that enemy by this attack, discard the top card of your deck and add each Aggression \(red\) card discarded this way to your hand\./, () => `${D({ k: 'spill', steps: [{ k: 'mill', n: 0 }, { k: 'takeMilled', aspect: 'aggression' }] })}.`)
			.replace(/choose a non-\[*Elite\]* minion engaged with an \[*X-MEN\]* hero\. Shuffle that minion into the encounter deck\./i, () => `${D({ k: 'shuffleMinion', trait: 'x-men' })}.`)
			.replace(/Until the end of the phase, each \[*Attack\]* event deals 1 additional damage\./i, () => `${D({ k: 'eventDamage', n: 1 })}.`)
			.replace(/Stun or confuse that enemy\./, () => `${D({ k: 'choose', options: [{ label: 'Stun that enemy', steps: [{ k: 'status', s: 'stun', who: 'that' }] }, { label: 'Confuse that enemy', steps: [{ k: 'status', s: 'conf', who: 'that' }] }] })}.`)
			.replace(/choose a facedown energy form upgrade → flip that card faceup to change to that energy form\./, () => `${D({ k: 'energy' })}.`)
			.replace(/turn all your energy form upgrades facedown\./, () => `${D({ k: 'energy', off: true })}.`)
			.replace(/Change to Gamma energy form and deal 7 damage to an enemy\. If you were already in Gamma energy form, this attack gains overkill\./, () => {
				const go: Step[] = [{ k: 'energy', to: 'gamma' }, ...effect('Deal 7 damage to an enemy.', names, villainNames)]
				return `${D({ k: 'ifTrait', trait: 'gamma energy form', yes: [{ k: 'attackGains', kw: 'overkill' }, ...go], no: go })}.`
			})
			.replace(/Change to Photon energy form and remove 4 threat from a scheme\. If you were already in Photon energy form, ignore crisis icon for this thwart\./, () => {
				const go: Step[] = [{ k: 'energy', to: 'photon' }, ...effect('Remove 4 threat from a scheme.', names, villainNames)]
				return `${D({ k: 'ifTrait', trait: 'photon energy form', yes: go, no: go })}.`
			})
			.replace(/change to Pulsar energy form and ready Spectrum\. If you were already in Pulsar energy form, she gains retaliate 1 until the end of the phase\./i, () => {
				const go: Step[] = [{ k: 'energy', to: 'pulsar' }, ...effect('Ready your hero.', names, villainNames)]
				return `${D({ k: 'ifTrait', trait: 'pulsar energy form', yes: [{ k: 'phaseRetaliate', n: 1 }, ...go], no: go })}.`
			})
			// Tigra and her nemesis set
			.replace(/remove 1 threat from a scheme\. Remove 1 additional threat for each minion engaged with you\./, () => `${D({ k: 'thwart', n: { mul: 1, count: 'minion engaged with you', plus: 1 }, from: 'scheme' })}.`)
			.replace(/Each minion engage3d with you activates against you\. If no minions activate this way, In Too Deep gains surge\./, () => `${D({ k: 'traitAttack', trait: '', mine: true, acts: true })}. ${D({ k: 'otherwise', steps: [{ k: 'surge' }] })}.`)
			.replace(/^Attach to The Hood\. Otherwise, attach to the villain\./, () => `${D({ k: 'attachSelf', who: 'named:the hood', or: 'villain' })}.`)
			// Captain Marvel (ally): counts the printed [energy] among the four
			.replace(/If you discard a printed \[energy\] resource, remove 2 threat from a scheme\. If you discard more than one printed \[energy\] resource, also confuse an enemy\./, () => `${D({ k: 'ifMilled', res: 'energy', min: 1, steps: [{ k: 'thwart', n: 2, from: 'scheme' }] })}. ${D({ k: 'ifMilled', res: 'energy', min: 2, steps: [{ k: 'status', s: 'conf', who: 'enemy' }] })}.`)
			// Backstab's boost: it only resolves while an enemy activates, so the "Otherwise" never comes up
			.replace(/If an enemy is activating, deal 2 damage to it\. Otherwise, this card gains \[boost\]\[boost\]\./, () => `${D({ k: 'dmg', n: 2, to: 'that' })}.`)
			// Madame Masque: When Revealed finds the scheme, her boost counts two more icons
			.replace(/^Place 2 threat on the Criminal Under(?:wold|world) side scheme\. Otherwise, (find Criminal Underworld and reveal it\.|this card gains \[boost\]\[boost\]\.)/, (_w, or: string) => {
				const here = D({ k: 'ifInPlay', name: 'criminal underworld', not: false, steps: [{ k: 'threat', n: 2, on: 'named:criminal underworld' }] })
				return /^find/.test(or) ? `${here}. ${D({ k: 'otherwise', steps: [{ k: 'encSearch', what: 'Criminal Underworld', then: 'reveal', discard: true }] })}.` : `${D({ k: 'boostPlus', n: 2, unless: 'criminal underworld' })}. ${here}.`
			})
			// Hercules: gifts and labors
			.replace(/[Pp]ut the top card of the \[*gift\]* deck into play\./, () => `${D({ k: 'hercules', do: 'gift' })}.`)
			.replace(/If there is no \[*labor\]* card in play, reveal the top card of the \[*labor\]* deck\./, () => `${D({ k: 'hercules', do: 'labor' })}.`)
			.replace(/Find a non-\[*Elite\]* minion with at least 6 printed hit points\. Reveal it, heal all damage from it, and attach this card to it\./, () => `${D({ k: 'hercules', do: 'hydra' })}.`)
			.replace(/Find an encounter side scheme that is not in play and reveal it, .*attach this card to it\. Place 6 additional threat (?:on it|here)\./, () => `${D({ k: 'hercules', do: 'pathos' })}.`)
			.replace(/Find Amadeus Cho and put him into play\./, () => `${D({ k: 'hercules', do: 'cho' })}.`)
			.replace(/choose 1 of your allies\. The villain attacks that ally instead\. After that attack resolves, if Hercules defended, remove 1 labor counter from here\./, () => `${D({ k: 'hercules', do: 'guard' })}.`)
			.replace(/^Ready Hercules\. If you control at least:[\s\S]*draw 1 card\./, () => `${D({ k: 'ready', who: 'hero' })}. ${D({ k: 'hercules', do: 'zeus' })}.`)
			.replace(/Hercules gains retaliate 1 for that attack for each (?:\[\[)?Gift(?:\]\])? card you control\./, () => `${D({ k: 'hercules', do: 'gauntlet' })}.`)
			.replace(/generate a \[wild\] resource for each (?:\[\[)?Gift(?:\]\])? card you control\./, () => `${D({ k: 'resource', r: 'w', n: { mul: 1, count: 'gift card you control' } })}.`)
			.replace(/Exhaust Hercules or spend/, 'Exhaust your identity or spend')
			.replace(/(Each minion attacks the player it is engaged with)[^.]*\.\s*If no minion activates this way, .+$/, () => `${D({ k: 'traitAttack', trait: '', mine: false, acts: true, attack: true })}. ${D({ k: 'otherwise', steps: [{ k: 'encMill', n: 99, until: 'minion' }, { k: 'thatCard', then: 'reveal' }] })}.`)
			// Iron Fist: chi counters on his identity
			.replace(/remove all but (\d+) chi counters from here and heal 1 damage for each chi counter removed this way\./, (_w, n) => `${D({ k: 'trimCounters', keep: Number(n) })}.`)
			.replace(/search your deck and discard pile for a copy of S\.H\.I\.E\.L\.D\. Sidearm and attach it to him\./i, () => `${D({ k: 'search', what: 's.h.i.e.l.d. sidearm', zone: 'deckDiscard', then: 'host' }).replace(/\./g, '\\u002e')}.`)
			.replace(/Search your deck and discard pile for a (?:\[\[)?Technique(?:\]\])? card\. Put that card into play\./, () => `${D({ k: 'search', what: 'technique card', zone: 'deckDiscard', then: 'play' })}.`)
			.replace(/^(Deal (\d+) damage to an enemy)\. You may remove up to (\d+) chi counters from your identity to deal (\d+) additional damage for each chi counter removed this way\. If you removed at least (\d+) counters, also stun that enemy\./, (_w, _hit, hit: string, max: string, more: string, stun: string) => {
				const spend = Array.from({ length: Number(max) }, (_, k) => k + 1).map((k) => ({ label: `Remove ${k} chi: ${Number(hit) + k * Number(more)} damage${k >= Number(stun) ? ' and stun' : ''}`, steps: [{ k: 'counter', n: -k, who: 'hero', must: true }, { k: 'dmg', n: Number(hit) + k * Number(more), to: 'enemy' }, ...(k >= Number(stun) ? [{ k: 'status', s: 'stun', who: 'that' }] : [])] as Step[] }))
				return `${D({ k: 'choose', options: [...spend, { label: `Keep your chi: ${hit} damage`, steps: [{ k: 'dmg', n: Number(hit), to: 'enemy' }] }] })}.`
			})
			.replace(/You may remove (\d+) chi counters from Iron Fist to remove (\d+) threat from a scheme\./, (_w, c: string, n: string) => `${D({ k: 'choose', options: [{ label: `Remove ${c} chi: ${n} more threat from a scheme`, steps: [{ k: 'counter', n: -Number(c), who: 'hero', must: true }, { k: 'thwart', n: Number(n), from: 'scheme' }] }, { label: 'Keep your chi', steps: [] }] })}.`)
			.replace(/if the top card of your discard pile is a (?:\[\[)?Technique(?:\]\])?, put it into play\./, () => `${D({ k: 'putTop', trait: 'technique' })}.`)
			.replace(/increase the amount of damage that attack deals by (\d+) \(by (\d+) instead if it is a basic attack\)\./, (_w, a, b) => `${D({ k: 'powerPlus', n: Number(a), basic: Number(b) })}.`)
			.replace(/^Move 1 chi counter from Iron Fist to this card\./, () => `⟪cost ${JSON.stringify({ k: 'counter', n: 1, hero: true })}⟫ → ${D({ k: 'counter', n: 1 })}.`)
			.replace(/[Rr]emove (\d+) chi counters? from Iron Fist(?= →)/, (_w, n) => `⟪cost ${JSON.stringify({ k: 'counter', n: Number(n), hero: true })}⟫`)
			.replace(/→ ready him\./, '→ ready your hero.')
			.replace(/generate a \[wild\] resource \(\[wild\] \[wild\] resources instead if paying for a Hulkling card\)\./, () => `${D({ k: 'resource', r: 'w', kin: 1 })}.`)
			.replace(/Find Super Skrull\. Put him into play engaged with you and attach Fantastic Powers to him\./, () => `${D({ k: 'encSearch', what: 'Super Skrull', then: 'engage', discard: true })}. ${D({ k: 'attachSelf', who: 'named:super skrull' })}.`)
			.replace(/generate \[wild\]\[wild\] resources\./, () => `${D({ k: 'resource', r: 'ww' })}.`)
			.replace(/^Move all chi counters from your identity to this card\./, () => `${D({ k: 'takeCounters' })}.`)
			// … his nemesis, Davos, and the Crane Daughters tucked under him
			.replace(/Find and tuck the (\d+) Crane Daughter minions under here\./, (_w, n) => `${D({ k: 'tuckFind', name: 'crane daughter', n: Number(n) })}.`)
			.replace(/shuffle a tucked Crane Daughter from under Davos into the encounter deck instead\./, () => `${D({ k: 'shieldTucked' })}.`)
			.replace(/^After this activation, tuck this card under Davos\./, () => `${D({ k: 'atEnd', steps: [{ k: 'tuckUnder', name: 'davos' }] })}.`)
			.replace(/discard a Crane Daughter tucked under him or defeat a Crane Daughter in play → Davos gets \+(\d+) ATK for this attack\./, (_w, n) => `${D({ k: 'tuckToll', name: 'crane daughter', n: Number(n) })}.`)
			// Echo, and Kingpin
			.replace(/tuck that event under here from that player's discard pile\. Then, if there are more than 3 tucked cards here, discard all but 3 of those cards\./, () => `${D({ k: 'echo', do: 'tuck' })}.`)
			.replace(/add an event tucked under Echo to your hand\./, () => `${D({ k: 'echo', do: 'take' })}.`)
			.replace(/heal X damage from Maya Lopez, where X is the highest cost among cards tucked under her\./, () => `${D({ k: 'echo', do: 'rez' })}.`)
			.replace(/Search any player's discard pile for 1 aspect event, 1 basic event, or 1 copy of Photographic Reflexes and add that card to your hand\./, () => `${D({ k: 'echo', do: 'study' })}.`)
			.replace(/place that threat here\.(?= If there is \d+ or more threat here)/, () => `${D({ k: 'echo', do: 'here' })}.`)
			.replace(/^If Kingpin is in play, reveal this scheme\./, () => `${D({ k: 'echo', do: 'boost', name: 'kingpin' })}.`)
			// Wonder Man: what he tucks under Ionic Physiology
			.replace(/tuck that event from your discard pile under this card(?= →)/, () => `⟪cost ${JSON.stringify({ k: 'do', text: 'tuck that event under Ionic Physiology', steps: [{ k: 'tuckThat', max: 3 }] })}⟫`)
			.replace(/[Dd]iscard (a|\d+) cards? tucked under Ionic Physiology/g, (w, n: string) => `⟪cost ${JSON.stringify({ k: 'do', text: w, steps: [{ k: 'ionic', do: 'drop', n: Number(n) || 1 }] })}⟫`)
			.replace(/discard each card tucked under Ionic Physiology\./, () => `${D({ k: 'ionic', do: 'clear' })}.`)
			.replace(/You may tuck events with a printed \[energy\] resource from your discard pile under Ionic Physiology until there are 3 cards tucked there\./, () => `${D({ k: 'ionic', do: 'tuck', fill: true })}.`)
			.replace(/Tuck (?:1 event|an event( or resource card)?) with a printed \[energy\] resource from your discard pile under Ionic Physiology\./g, (_w, res?: string) => `${D({ k: 'ionic', do: 'tuck', ...(res ? { res: true as const } : {}) })}.`)
			.replace(/Add a card tucked under Ionic Physiology to your hand\./, () => `${D({ k: 'ionic', do: 'take' })}.`)
			.replace(/this card generates 1 additional \[energy\] resource for each (?:damage taken this way|thing paid)\./, () => `${D({ k: 'resource', r: 'e', n: { mul: 1, count: 'thing paid' }, spendSelf: true })}.`)
			.replace(/Generate a \[energy\] resource to overpay for a card\./, () => `${D({ k: 'resource', r: 'e', over: true })}.`)
			// Silk: what she tucks under herself
			.replace(/or resolve a treachery card, tuck that card under here from the encounter discard pile\./, () => `${D({ k: 'silk', do: 'sense' })}.`)
			.replace(/[Dd]iscard a card tucked (?:here|under Silk)(?= →)/, () => `⟪cost ${JSON.stringify({ k: 'do', text: 'discard a card tucked under Silk', steps: [{ k: 'silk', do: 'spend' }] })}⟫`)
			.replace(/^Choose an enemy or scheme in play → discard cards [\s\S]+Tuck that discarded card under Silk\./, () => `${D({ k: 'silk', do: 'smooth' })}.`)
			.replace(/^Deal 7 damage to an enemy\. You may discard a card tucked under Silk[\s\S]+$/, () => `${D({ k: 'silk', do: 'kick' })}.`)
			.replace(/Choose a scheme\. You may discard a card tucked under Silk [\s\S]+$/, () => `${D({ k: 'silk', do: 'crawl' })}.`)
			.replace(/The Cindy Moon player looks at the top 2 cards of the encounter deck and tucks 1 of those cards under their identity\./, () => `${D({ k: 'silk', do: 'scoop' })}.`)
			.replace(/choose:\s*[•-] Tuck the top card of the encounter deck under Cindy Moon\.\s*[•-] Heal 1 damage from Cindy Moon for each card tucked under her\./, () => `${D({ k: 'choose', options: [{ label: 'Tuck the top encounter card', steps: [{ k: 'silk', do: 'top' }] }, { label: 'Heal 1 damage for each tucked card', steps: [{ k: 'silk', do: 'heal' }] }] })}.`)
			.replace(/swap those cards\. Reveal the card that had been tucked under Silk instead\./, () => `${D({ k: 'silk', do: 'swap' })}.`)
			.replace(/→ ready Silk\./, () => `→ ${D({ k: 'ready', who: 'hero' })}.`)
			.replace(/for this (thwart|attack) she gets \+1 (THW|ATK|DEF) for each card tucked under her from the same encounter set as the \w+ (?:scheme|enemy)\./, (_w, _a, s: string) => `${D({ k: 'silk', do: 'stat', stat: s.toLowerCase() as 'atk' })}.`)
			.replace(/After this attack, tuck the top card of the encounter discard pile under Silk\./, () => `${D({ k: 'atEnd', steps: [{ k: 'silk', do: 'topDiscard' }] })}.`)
			.replace(/Discard each copy of Hunting the Spider-Bride tucked under each identity\./, () => `${D({ k: 'silk', do: 'morlun' })}.`)
			.replace(/^If you have 4 cards tucked under your identity, discard 1 of those cards at random\. Tuck this card under your identity\./, () => `${D({ k: 'silk', do: 'hunt' })}.`)
			// Black Panther (Shuri), Queen Ramonda, M.U.S.I.C. and The Scream
			.replace(/search your deck for a (?:\[\[)?Black Panther(?:\]\])? or (?:\[\[)?Tech(?:\]\])? upgrade and play it, reducing its resource cost by 2\./, () => `${D({ k: 'payPlay', off: 2, what: 'black panther upgrade or tech upgrade' })}.`)
			.replace(/heal damage from an alter-ego with the (?:\[\[)?Wakanda(?:\]\])? trait equal to that alter-ego's REC\./, () => `${D({ k: 'healRec', trait: 'wakanda' })}.`)
			.replace(/^Find M\.U\.S\.I\.C\. and put her into play engaged with you\./, () => `${D({ k: 'encSearch', what: 'M.U.S.I.C.', then: 'engage', discard: true })}.`)
			.replace(/^Find Manipulated M\.U\.S\.I\.C\. and put it into play\./, () => `${D({ k: 'encSearch', what: 'Manipulated M.U.S.I.C.', then: 'play', discard: true })}.`)
			.replace(/^Discard M\.U\.S\.I\.C\. from play\./, () => `${D({ k: 'discardNamed', name: 'm.u.s.i.c.' })}.`)
			.replace(/^Move all threat from Manipulated M\.U\.S\.I\.C\. to the main scheme\./, () => `${D({ k: 'drainScheme', name: 'manipulated m.u.s.i.c.' })}.`)
			.replace(/^Stun each character you control\. Deal 1 damage to each of those characters that was already stunned\./, () => `${D({ k: 'scream' })}.`)
			// Jessica Jones: evidence on Alias Investigations, pheromones on the Suggestions
			.replace(/You cannot change back to alter-ego form this phase\./, () => `${D({ k: 'noFlip', phase: true })}.`)
			.replace(/you may remove evidence counters from here equal to the villain's remaining hit points to defeat the villain's current stage\./, () => `${D({ k: 'solve' })}.`)
			.replace(/^(Deal 3 damage to an enemy)\. You may remove 1 evidence counter from Alias Investigations to deal 2 additional damage and for this attack to gain either overkill or piercing\./, (_w, hit: string) => {
				const spend = (kw: 'overkill' | 'piercing') => ({ label: `Remove 1 evidence counter: 2 more damage and ${kw}`, steps: [{ k: 'counter', n: -1, who: 'named:alias investigations', must: true }, { k: 'powerPlus', n: 2 }, { k: 'attackGains', kw }] as Step[] })
				return `${D({ k: 'choose', options: [spend('overkill'), spend('piercing'), { label: 'Keep the evidence', steps: [] }] })}. ${hit}.`
			})
			.replace(/Remove 4 threat from a scheme and place 2 evidence counters on Alias Investigations\./, 'Remove 4 threat from a scheme. Place 2 evidence counters on Alias Investigations.')
			.replace(/[Pp]lace 2 evidence counters on Alias Investigations\./g, () => `${D({ k: 'counter', n: 2, who: 'named:alias investigations' })}.`)
			.replace(/If that card is a minion or side scheme, reveal it\./, () => `${D({ k: 'thatCard', then: 'reveal', only: ['minion', 'side_scheme'] })}.`)
			.replace(/Remove 2 evidence counters from Alias Investigations(?= and exhaust)/, () => `⟪cost ${JSON.stringify({ k: 'counter', n: 2, on: 'alias investigations' })}⟫`)
			.replace(/search your deck for an ally and play it as if it were in your hand, reducing its resource cost by 2\.(?: <i>\(Shuffle\.\)<\/i>)?/, () => `${D({ k: 'payPlay', off: 2 })}.`)
			.replace(/ and choose a non-\S*Elite\S* minion\. Remove X evidence counters from Alias Investigations[\s\S]*?discard that minion\./, () => ` → ${D({ k: 'frame', on: 'alias investigations' })}.`)
			.replace(/If this card is in your play area, attach it to a non-permanent encounter side scheme\./, () => `${D({ k: 'attachScheme' })}.`)
			.replace(/Choose:\s*• Remove an ally you control from the game → remove this card from the game\.\s*• Confuse your identity → discard this card\./, () => `${D({ k: 'choose', options: [{ label: 'Remove an ally you control from the game, and this card with it', steps: [{ k: 'cost', c: { k: 'cards', act: 'remove', from: 'play', mine: true, what: [{ kind: 'ally' }], n: 1, text: 'remove an ally you control from the game' } }, { k: 'removeSelf' }] }, { label: 'Confuse your identity and discard this card', steps: [{ k: 'status', s: 'conf', who: 'hero' }, { k: 'discardSelf' }] }] })}.`)
			.replace(/Place 2 pheromone counters on each Suggestion obligation in play\./, () => ['energy', 'mental', 'physical'].map((r) => `${D({ k: 'counter', n: 2, who: `named:suggestion ([${r}])` })}.`).join(' '))
			.replace(/place 2\s+(?:(?:<i>)?\(additional\)(?:<\/i>)?\s*)?pheromone counters on it\./, () => `${D({ k: 'counter', n: 2, who: 'that' })}.`)
			.replace(/choose to either play a card that has a printed \[(energy|mental|physical)\] resource icon[\s\S]*?or add 2 threat to the main scheme\./, (_w, r: string) => `${D({ k: 'choose', options: [{ label: `Play a card with a printed ${r} icon`, steps: [{ k: 'payPlay', icon: r[0] as 'e' }] }, { label: 'Add 2 threat to the main scheme', steps: [{ k: 'threat', n: 2, on: 'main' }] }] })}.`)
			// Elektra: "up to" is always taken in full
			.replace(/^Deal up to (5) damage to an enemy\./, 'Deal $1 damage to an enemy.')
			.replace(/^Remove up to (4) threat from a scheme\./, 'Remove $1 threat from a scheme.')
			.replace(/^Ready Elektra and give her 1 facedown boost card\./, () => `${D({ k: 'ready', who: 'hero' })}. ${D({ k: 'ninja', do: 'hold' })}.`)
			.replace(/choose to either increase or reduce the damage that attack deals by 3\./, () => `${D({ k: 'choose', options: [{ label: 'That attack deals 3 more damage', steps: [{ k: 'swing', n: 3 }] }, { label: 'That attack deals 3 less damage', steps: [{ k: 'swing', n: -3 }] }] })}.`)
			.replace(/Put Stealth Mastery on top of your deck\./, () => `${D({ k: 'selfTop' })}.`)
			// SP//dr: Sync Ratio and the cards that care about it
			.replace(/Exhaust an Interface upgrade you control → generate that upgrade's resources\./, () => `${D({ k: 'syncRatio' })}.`)
			.replace(/If you paid for this card using a resource generated by SP\/\/dr Suit's (?:<i>)?"Sync Ratio"(?:<\/i>)? ability, remove 3 threat from a scheme\./, () => `${D({ k: 'paidWith', r: 'sync', yes: [{ k: 'thwart', n: 3, from: 'scheme' }], no: [] })}.`)
			.replace(/If you paid for this card using a resource generated by SP\/\/dr Suit's (?:<i>)?"Sync Ratio"(?:<\/i>)? ability, stun that enemy\./, () => `${D({ k: 'paidWith', r: 'sync', yes: [{ k: 'status', s: 'stun', who: 'that' }], no: [] })}.`)
			// SP//dr: Aunt May & Uncle Ben, Ejection Protocol, SP//dr Command
			.replace(/discard the top 2 cards of your deck \(top 3 cards instead if you are in alter-ego form\)(?= →)/, () => `⟪cost ${JSON.stringify({ k: 'do', text: 'discard the top 2 cards of your deck (3 in alter-ego form)', steps: [{ k: 'branch', mode: 'form', rows: [{ cond: 'alter-ego form', steps: [{ k: 'mill', n: 3 }] }, { cond: 'hero form', steps: [{ k: 'mill', n: 2 }] }] }] })}⟫`)
			.replace(/add each SP\/\/dr card discarded this way to your hand\./, () => `${D({ k: 'addMilled', own: true })}.`)
			.replace(/exhaust each Interface upgrade you control, set your hit point dial to 6, give your identity a tough status card, and flip to alter-ego form\./, () => [{ k: 'myKind', act: 'exhaust', trait: 'interface' }, { k: 'setHp', who: 'hero', n: 6 }, { k: 'status', s: 'tough', who: 'hero' }, { k: 'toAlter', who: 'hero' }].map((s) => D(s as Step)).join('. ') + '.')
			.replace(/→ ready an Interface upgrade\./, () => `→ ${D({ k: 'myKind', act: 'readyOne', trait: 'interface' })}.`)
			// Jubilee: the more kinds of resource paid, the more enemies
			.replace(/Choose X enemies, where X is the number of different resource types .*?used to pay for this event\. Stun and confuse each chosen enemy\./, () => `${D({ k: 'pickMany', who: 'enemy', max: 'types' })}. ${D({ k: 'status', s: 'stun', who: 'picks' })}. ${D({ k: 'status', s: 'conf', who: 'picks' })}.`)
			.replace(/For each different resource type .*?used to pay for this card, choose an enemy and deal (\d+) damage to it\./, (_w, n) => `${D({ k: 'perType', steps: [{ k: 'dmg', n: Number(n), to: 'enemy' }] })}.`)
			// Nick Fury: threat on his suit form upgrade
			.replace(/If this attack defeats an enemy, choose:\n• Place threat on your suit form upgrade equal to that enemy's printed SCH\.\n• Change to Stealth suit form\./, () => `${D({ k: 'powerEnd', if: 'killed', steps: [{ k: 'choose', options: [{ label: "Place threat on your suit form upgrade equal to that enemy's printed SCH", steps: [{ k: 'threat', n: { expr: 'fallen' }, on: 'suit' }] }, { label: 'Change to Stealth suit form', steps: [{ k: 'mass', to: 'stealth' }] }] }] })}.`)
			.replace(/If you are in Stealth suit form, you may place that threat on your suit form upgrade\. Otherwise, you may change to Stealth suit form\./, () => `${D({ k: 'ifTrait', trait: 'stealth suit form', yes: [{ k: 'ifDid', steps: [{ k: 'choose', options: [{ label: 'Place that threat on your suit form upgrade', steps: [{ k: 'threat', n: { expr: 'lifted' }, on: 'suit' }] }, { label: 'No', steps: [] }] }] }], no: [{ k: 'choose', options: [{ label: 'Change to Stealth suit form', steps: [{ k: 'mass', to: 'stealth' }] }, { label: 'No', steps: [] }] }] })}.`)
			.replace(/place the removed threat on your suit form upgrade\./, () => `${D({ k: 'powerEnd', steps: [{ k: 'threat', n: { expr: 'lifted' }, on: 'suit' }] })}.`)
			.replace(/this attack deals 1 additional damage for each threat removed this way\./, (w) => (c.st === 'nick_fury' ? `${D({ k: 'powerPlus', n: { mul: 1, count: 'thing paid' } })}.` : w))
			.replace(/generate a \[mental\] resource for each threat you removed this way\./, () => `${D({ k: 'resource', r: 'm', n: { mul: 1, count: 'thing paid' } })}.`)
			.replace(/Place 1 threat from that activation here instead of on the main scheme if there is 5 or less threat on this card\./, () => `${D({ k: 'skim' })}.`)
			.replace(/place up to (\d+) of that threat on your suit form upgrade instead\./, (_w, n) => `${D({ k: 'divert', n: Number(n) })}.`)
			.replace(/move 1 threat from a scheme to your suit form upgrade\./, () => `${D({ k: 'thwart', n: 1, from: 'scheme' })}. ${D({ k: 'ifDid', steps: [{ k: 'threat', n: 1, on: 'suit' }] })}.`)
			.replace(/If there is no threat on your suit form upgrade, this card gains surge\. Otherwise, choose to either take 1 damage for each .+? In either case, discard this card\./, () => `${D({ k: 'ifSuit', no: [{ k: 'surge' }], yes: [{ k: 'choose', options: [{ label: 'Take 1 damage for each threat on your suit form upgrade', steps: [{ k: 'dmg', n: { mul: 1, count: 'threat on your suit form upgrade' }, to: 'hero' }] }, { label: 'Remove each threat from your suit form upgrade', steps: [{ k: 'allBut', n: 0, on: 'suit' }] }] }] })}. ${D({ k: 'discardSelf' })}.`)
			.replace(/If ([A-Z][\w ]+) is not in play, find (?:him|her|it) and put (?:him|her|it) into play engaged with the ([A-Z][\w ]+) player\./, (_w, x: string, y: string) => `${D({ k: 'ifInPlay', name: x.toLowerCase(), not: true, steps: [{ k: 'asPlayer', name: y.toLowerCase(), steps: [{ k: 'encSearch', what: x, then: 'engage', discard: true }] }] })}.`)
			.replace(/The Green Gobbler attacks the player who defeated this scheme\./, () => `${D({ k: 'enemyAttacks', who: 'named:the green gobbler' })}.`)
			.replace(/If The Green Gobbler is not in play, search [^.]+ for him and put him into play [^.]+\./, () => `${D({ k: 'ifInPlay', name: 'the green gobbler', not: true, steps: [{ k: 'findEnc', name: 'the green gobbler', then: 'engage' }] })}.`)
			.replace(/discard all counters from each card you control\./, () => `${D({ k: 'loseCounters' })}.`)
			// X-23 and Honey Badger
			.replace(/Shuffle either the (Honey Badger) ally or the (Sisterly Bond) event from your discard pile into your deck/, (w, x: string, y: string) => `⟪cost ${JSON.stringify({ k: 'do', text: w, steps: [{ k: 'search', what: `${x} or ${y}`.toLowerCase(), zone: 'discard', then: 'shuffle' }] })}⟫`)
			.replace(/Until the end of the round, X-23 gets \+(\d+) ATK \(and her attacks gain overkill while Honey Badger is in play\)\./, (_w, n) => `${D({ k: 'bonus', stat: 'atk', n: Number(n), who: 'hero', round: true })}. ${D({ k: 'roundKw', kw: 'overkill', while: 'honey badger' })}.`)
			.replace(/Heal a total of (\d+) damage from your identity and Honey Badger\./, (_w, n) => `${D({ k: 'split', of: 'heal', n: Number(n) })}.`)
			.replace(/add X-23's matching power to Honey Badger's power for this use\./, () => `${D({ k: 'powerPlus', n: { expr: 'matching power' } })}.`)
			.replace(/search your deck and discard pile for (Honey Badger) and add her to your hand\./, (_w, x: string) => `${D({ k: 'search', what: x.toLowerCase(), zone: 'deckDiscard', then: 'hand' })}.`)
			.replace(/Search your hand, deck, discard pile, and play area for (Honey Badger) and place her facedown under this obligation\.\s*If you cannot, discard this card and deal yourself 1 facedown encounter card\./, (_w, x: string) => `${D({ k: 'stashNamed', name: x.toLowerCase() })}. ${D({ k: 'otherwise', steps: [{ k: 'discardSelf' }, { k: 'dealEncounter', each: false }] })}.`)
			.replace(/The player who defeated this minion discards the top card of the encounter deck and takes 1 indirect damage for each boost icon \(\[boost\]\) on that card\./, () => `${D({ k: 'encMill', n: 1 })}. ${D({ k: 'spread', n: { expr: 'milled:boost' } })}.`)
			.replace(/Discard 1 random card from your hand and take damage equal to the number of printed resources on it\./, () => `${D({ k: 'discardRandom', n: 1 })}. ${D({ k: 'dmg', n: { expr: 'milled:resource' }, to: 'hero' })}.`)
			// Cable
			.replace(/Each other player may change to the form you are in\./, () => `${D({ k: 'followForm' })}.`)
			.replace(/Look at the top X cards of the encounter deck, where X is the number of side schemes in the victory display\. You may discard 1 of those cards\. Put the rest back in any order\./, () => `${D({ k: 'encPick', n: 'won', may: true, order: true })}.`)
			.replace(/remove this card from the game and put a side scheme from the victory display into play → move (\d+) threat from the main scheme to that side scheme\./, (_w, n) => `⟪cost ${JSON.stringify({ k: 'do', text: 'remove Temporal Leap from the game', steps: [{ k: 'removeSelf' }, { k: 'leap', n: Number(n) }] })}⟫ → ${D({ k: 'done' })}.`)
			.replace(/Search your deck, discard pile, hand, and victory display for Technovirus Purge and put it into play\.[^]*deal yourself 1 facedown encounter card\./, () => `${D({ k: 'resurge', name: 'technovirus purge' })}.`)
			// Ironheart: her versions, New and Improved, Sector Scan, Political Retribution
			.replace(/ready her(?=,[^.]*swap her| and swap her)/, 'Ready your hero')
			.replace(/Give Ironheart a tough status card\./, 'Give your hero a tough status card.')
			.replace(/Ready Ironheart\./, 'Ready your hero.')
			.replace(/Heal 2 damage from Riri Williams\./, 'Heal 2 damage from your identity.')
			.replace(/Place 1 progress counter on Riri Williams\./, 'Place 1 progress counter on your identity.')
			.replace(/,? and swap her with (?:\[\[)?Version (\d)(?:\]\])? Ironheart/, (_w, n) => `. ${D({ k: 'version', n: Number(n) })}`)
			.replace(/Choose X different options, where X is equal to Ironheart's (?:\[\[)?version(?:\]\])? number:((?:\n• [^\n]+)+)/i, (_w, list: string) => `${D({ k: 'chooseDiff', n: "ironheart's version number", options: list.split('\n• ').slice(1).map((l) => ({ label: l.replace(/<i>.*?<\/i>|\[\[|\]\]/g, '').trim(), steps: effect(l.replace(/\s*<i>.*?<\/i>/g, ''), names, villainNames) })) })}.`)
			.replace(/Until the end of the round, you may look at the top card of the encounter deck at any time\./, () => `${D({ k: 'scan' })}.`)
			.replace(/If Lucia von Bardas is in play, she schemes\. If Rule by Force is in play, place 3 threat on it\./, () => `${D({ k: 'ifInPlay', name: 'lucia von bardas', not: false, steps: [{ k: 'enemyAttacks', who: 'named:lucia von bardas', scheme: true }] })}. ${D({ k: 'ifInPlay', name: 'rule by force', not: false, steps: [{ k: 'threat', n: 3, on: 'named:rule by force' }] })}.`)
			.replace(/If neither is in play, this card gains surge\./, () => `${D({ k: 'ifInPlay', name: 'lucia von bardas', not: true, steps: [{ k: 'ifInPlay', name: 'rule by force', not: true, steps: [{ k: 'surge' }] }] })}.`)
			// Gambit: his charge counters
			.replace(/that event deal \+1 damage for each counter removed\./, () => `${D({ k: 'powerPlus', n: { mul: 1, count: 'thing paid' }, every: true })}.`)
			.replace(/For this attack, If Gambit's "Throw de Card" ability removed at least:[\s\S]+$/i, () => `${D({ k: 'byCharge', kws: ['ranged', 'piercing', 'overkill'] })}.`)
			.replace(/look at the top (\d+) cards of the encounter deck\. Discard 1 of those cards(?: and put the rest back in the same order)?/, (_w, n) => D({ k: 'encPick', n: Number(n) }))
			.replace(/for each charge counter on Gambit, you get \+1 DEF for that attack\./, () => `${D({ k: 'powerPlus', n: { mul: 1, count: 'counter on your identity' } })}.`)
			// Bishop: Super-Charged
			.replace(/you get \+(\d+) ATK for this attack for each charge counter here \(to a maximum of \+(\d+) ATK\)\./, (_w, k, max) => `${D({ k: 'powerPlus', n: { mul: Number(k), count: 'charge counter here' }, max: Number(max) })}.`)
			.replace(/Each ASSASSIN minion attacks you\s*\. If there are no ASSASSIN minions in play, search .+$/, () => `${D({ k: 'traitAttack', trait: 'assassin', mine: false, me: true })}. ${D({ k: 'otherwise', steps: [{ k: 'encSearch', what: 'assassin minion', then: 'reveal', discard: true }] })}.`)
			// Rogue: Touched, and what it gives her
			.replace(/^(?:Set your Touched upgrade aside|(After .+?, )(?:find Touched and set it aside|set Touched aside))\.$/, (_w, q) => `${q ?? ''}${D({ k: 'ownAside', name: 'touched' })}.`)
			.replace(/Attach Touched to (?:another character|a character other than Rogue)/, () => D({ k: 'touch' }))
			.replace(/You gain each of the attached character's TRAITS until the end of the round\./, () => `${D({ k: 'copyTraits' })}.`)
			.replace(/(→ heal \d+ damage from) Rogue and ready her\./, '$1 your hero. Ready your hero.')
			.replace(/If Rogue has:\n• AERIAL, (?:remove (\d+) additional threat|this attack deals (\d+) additional damage)\.\n• Retaliate, (.+)\n• Stalwart, (.+)$/, (_w, a, b, x: string, y: string) => [{ k: 'moreIf', trait: 'aerial', n: Number(a ?? b) } as Step, { k: 'ifKw', kw: 'retaliate', steps: effect(x, names, villainNames) } as Step, { k: 'ifKw', kw: 'stalwart', steps: effect(y, names, villainNames) } as Step].map((s) => `${D(s)}.`).join(' '))
			.replace(/flip 1 PSI-ENERGY upgrade\./, () => `${D({ k: 'flipPsi' })}.`)
			.replace(/Flip each of your PSI-ENERGY upgrades to its Psi-Katana side and exhaust it\./, () => `${D({ k: 'flipPsi', each: true })}.`)
			.replace(/name a resource type, then discard the top card of your deck\. If that card does not have a resource of the named type, change the target of this attack to a friendly character of your choice and discard this card\./, () => `${D({ k: 'choose', options: ['energy', 'mental', 'physical', 'wild'].map((r) => ({ label: `Name [${r}]`, steps: [{ k: 'mill', n: 1 }, { k: 'nameRes', r: r[0] }] })) })}.`)
			.replace(/Take X indirect damage, where X is the number of (\[mental\] resources on cards you control)\. If X is 0, this card gains surge\./, (_w, x: string) => `${D({ k: 'spread', n: { mul: 1, count: x }, surge: true })}.`)
			.replace(/search its owner's discard pile for an event .+ → add that event to your hand\./, () => `${D({ k: 'adapt' })} → ${D({ k: 'done' })}.`)
			.replace(/• If Touched is attached to a friendly character, deal (\d+) damage to that character\. Discard this card\.\n• If Touched is not .+ place (\d+) threat .+$/, (_w, a, b) => `${D({ k: 'ifTouched', yes: [{ k: 'dmg', n: Number(a), to: 'that' }], no: [{ k: 'threat', n: Number(b), on: 'main' }] })}. ${D({ k: 'discardSelf' })}.`)
			// Nightcrawler
			.replace(/return that copy of Bamf! to your hand\./, () => `${D({ k: 'regain' })}.`)
			.replace(/(Find Azazel and reveal him\.) He schemes\./, (_w, x) => `${x} ${D({ k: 'enemyAttacks', who: 'named:azazel', scheme: true })}.`)
			// Magneto
			.replace(/(until a Magnetic card is discarded →) add that card to your hand\./, (_w, x) => `${x} ${D({ k: 'thatTo', to: 'hand' })}.`)
			.replace(/if you discarded at least 1 of the following resource icons:((?:\n\[\w+\] [—–-] .+)+)$/, (_w, l: string) => `${D({ k: 'byPull', rows: [...l.matchAll(/\[(\w)\w*\] [—–-] (.+)/g)].map((q) => ({ r: q[1], steps: effect(q[2], names, villainNames) })) })}.`)
			.replace(/take 1 damage for each card discarded by it\./, () => `${D({ k: 'dmg', n: { expr: 'cards pulled' }, to: 'hero' })}.`)
			.replace(/Each Acolyte minion engaged with a player activates against that player\. If no minion activates this way, .+$/, () => `${D({ k: 'traitAttack', trait: 'acolyte', mine: false, acts: true })}. ${D({ k: 'otherwise', steps: [{ k: 'encMill', n: 99, until: 'acolyte minion' }, { k: 'thatCard', then: 'reveal' }] })}.`)
			// Ghost-Spider: George Stacy and her Ticket
			.replace(/^Choose to either shuffle (Ticket to the Multiverse) from your discard pile into your deck or ready George Stacy\./, (_w, x) => `${D({ k: 'choose', options: [{ label: `Shuffle ${x} from your discard pile into your deck`, steps: [{ k: 'search', what: x, zone: 'discard', then: 'shuffle' }] }, { label: 'Ready George Stacy', steps: [{ k: 'ready', who: 'named:george stacy' }] }] })}.`)
			.replace(/^\s*[•-] If George Stacy is in play, attach 1 event [\s\S]+$/, () => `${D({ k: 'ifInPlay', name: 'george stacy', not: false, steps: [{ k: 'tuck', what: 'event', on: 'george stacy', pile: true }] })}. ${D({ k: 'ifInPlay', name: 'george stacy', not: true, steps: [{ k: 'search', what: 'George Stacy', zone: 'deckDiscard', then: 'hand' }] })}.`)
			.replace(/discard your hand, shuffle your discard pile into your deck, draw up to your hand size, and ready each Ghost-Spider card you control\./, () => `${D({ k: 'multiverse' })}.`)
			.replace(/^(Exhaust Gwen Stacy) and remove this obligation from the game → add George Stacy to your hand\./, (_w, x) => `${x} → ${D({ k: 'unstash' })}. ${D({ k: 'removeSelf' })}.`)
			.replace(/The Lizard attacks you\. You cannot play events until after that attack resolves\./, () => `${D({ k: 'enemyAttacks', who: 'named:lizard', mute: true })}.`)
			// Quicksilver
			.replace(/→ draw 2 cards \(draw 3 cards instead if (Wanda Maximoff) is in play\)\./, (_w, x: string) => `→ ${([false, true]).map((not) => D({ k: 'ifInPlay', name: x.toLowerCase(), not, steps: [{ k: 'draw', n: not ? 2 : 3, each: false }] })).join('. ')}.`)
			.replace(/^Choose two of the following \(you may choose the same option twice\):((?:\n[-•] .+)+)$/, (_w, l: string) => {
				const pick = D({ k: 'choose', options: l.trim().split('\n').map((x) => x.replace(/^[-•] |\.$/g, '')).map((x) => ({ label: x, steps: effect(`${x}.`, names, villainNames) })) })
				return `${pick}. ${pick}.`
			})
			.replace(/^Stun X Enemies\./i, () => `⟪cost ${JSON.stringify({ k: 'res', n: 1, max: 'X', cap: 'enemy in play' })}⟫ → ${D({ k: 'pickMany', who: 'enemy', max: 'X' })}. ${D({ k: 'status', s: 'stun', who: 'picks' })}.`)
			// Nebula: her Technique upgrades
			.replace(/resolve the "Special" ability on each (\w+) upgrade you control, then discard each \w+ upgrade resolved this way\./, (_w, t: string) => `${D({ k: 'techs', trait: t.toLowerCase(), n: 'all', drop: true })}.`)
			.replace(/choose an? (\w+) upgrade you control, then resolve its "Special" ability\./, (_w, t: string) => `${D({ k: 'techs', trait: t.toLowerCase(), n: 1 })}.`)
			.replace(/^Choose up to X (\w+) upgrades you control\. Resolve each of their "Special" abilities \(in the order of your choice\)\./, (_w, t: string) => `⟪cost ${JSON.stringify({ k: 'res', n: 1, max: 'X', cap: `${t.toLowerCase()} upgrade you control` })}⟫ → ${D({ k: 'techs', trait: t.toLowerCase(), n: 'X' })}.`)
			.replace(/(until you discard a (\w+) upgrade)\. Put that upgrade into play, then resolve its "Special" ability\./, (_w, _x, t: string) => `⟫⟫${t}`)
			.replace(/Discard cards from the top of your deck ⟫⟫(\w+)/, (_w, t: string) => `${D({ k: 'deckUntil', what: `${t.toLowerCase()} upgrade`, then: 'play' })}. ${D({ k: 'techs', trait: t.toLowerCase(), n: 1, that: true })}.`)
			.replace(/Choose to either stun or confuse an enemy\./, () => `${D({ k: 'choose', options: [{ label: 'Stun an enemy', steps: [{ k: 'status', s: 'stun', who: 'enemy' }] }, { label: 'Confuse an enemy', steps: [{ k: 'status', s: 'conf', who: 'enemy' }] }] })}.`)
			.replace(/Look at the top (\d+) cards of the encounter deck\. Discard 1 and put the others back in any order\./, (_w, n) => `${D({ k: 'encPick', n: Number(n), order: true })}.`)
			.replace(/Choose and discard (\d+) (\w+) upgrades you control\. If no upgrade was discarded this way, this card gains surge\./, (_w, n, t: string) => `${D({ k: 'cost', c: { k: 'cards', act: 'discard', from: 'play', mine: true, what: [{ kind: 'upgrade', traits: [t.toLowerCase()] }], n: Number(n), text: `discard a ${t} upgrade` } })}. ${D({ k: 'surgeIfNot', by: 'milled' })}.`)
			.replace(/If the (\w+) hero or ally is in play, she attacks you\s*(?:\([^)]*\))?\s*\./, (_w, x: string) => `${D({ k: 'friendAttacks', name: x.toLowerCase() })}.`)
			.replace(/Shuffle up to (\d+) (\w+) upgrades from your discard pile into your deck\./, (_w, n, t: string) => `${D({ k: 'search', what: `${t.toLowerCase()} upgrade`, zone: 'discard', then: 'shuffle', upTo: Number(n) })}.`)
			// War Machine: ammo counters on his identity
			.replace(/discard each ammo counter from your identity\./, () => `${D({ k: 'counter', n: -99, who: 'hero' })}.`)
			.replace(/move each ammo counter here to War Machine\./, () => `${D({ k: 'giveCounters' })}.`)
			.replace(/( resource) for a War Machine event and place (\d+) ammo counter on War Machine\./, (_w, x, n) => `${x}. ${D({ k: 'counter', n: Number(n), who: 'hero' })}.`)
			.replace(/You may remove 1 ammo from War Machine to ready shoulder cannon\./i, () => `${D({ k: 'powerEnd', steps: [{ k: 'ifCounters', n: 1, hero: true, steps: [{ k: 'choose', options: [{ label: 'Remove 1 ammo counter → ready Shoulder Cannon', steps: [{ k: 'counter', n: -1, who: 'hero' }, { k: 'ready', who: 'thisCard' }] }, { label: 'No', steps: [] }] }] }] })}.`)
			.replace(/If (\d+) or fewer ammo counters were removed this way, this card gains surge\./, (_w, n) => `${D({ k: 'surgeIfFew', n: Number(n) })}.`)
			// Iceman: Frostbite
			.replace(/place that damage here instead\. Then, if there is at least (\d+) damage here, discard this card and attach a set-aside copy of (\w+) to the enemy that just attacked\./, (_w, n, x: string) => `${D({ k: 'absorb', n: { expr: 'the damage dealt' } })}. ${D({ k: 'ifHere', what: 'dmg', n: Number(n), steps: [{ k: 'asideOn', name: x.toLowerCase(), who: 'that' }, { k: 'discardSelf' }] })}.`)
			.replace(/Deal (\d+) damage to an enemy and attach a set-aside copy of (\w+) to it\.?/, (_w, n, x: string) => `Deal ${n} damage to an enemy. ${D({ k: 'asideOn', name: x.toLowerCase(), who: 'that' })}.`)
			.replace(/(?:Then, )?attach a set-aside copy of (\w+) to (that enemy|an enemy|the villain and each minion engaged with that player)\./gi, (_w, x: string, to: string) => `${D({ k: 'asideOn', name: x.toLowerCase(), who: /^that/i.test(to) ? 'that' : /^an/i.test(to) ? 'enemy' : 'villainAndMine' })}.`)
			.replace(/draw 1 card\. If that card has an? (\w+) trait, ready Iceman\./, (_w, t: string) => `${D({ k: 'drawIf', trait: t, steps: [{ k: 'ready', who: 'hero' }] })}.`)
			.replace(/shuffle 1 (\w+) card from your discard pile into your deck for each copy of (\w+) in play\./, (_w, t: string, x: string) => `${D({ k: 'backPer', name: x.toLowerCase(), what: `${t} card` })}.`)
			.replace(/The player who defeated this scheme discards the top (\d+) cards of their deck and takes 1 indirect damage for each resource icon discarded this way\./, (_w, n) => `${D({ k: 'mill', n: Number(n) })}. ${D({ k: 'spread', n: { expr: 'milled:resource' } })}.`)
			// Domino: Luck Be a Lady
			.replace(/Discard the top card of your deck and count the resources on it\. For each resource counted this way, if it is a:[\s\S]*?Choose 1 of the above\./, () => `${D({ k: 'mill', n: 1 })}. ${D({ k: 'perRes', rows: ([['e', 'Heal 2 damage from a character'], ['m', 'Remove 2 threat from a scheme'], ['p', 'Deal 3 damage to an enemy']] as const).map(([r, label]) => ({ r, label, steps: effect(`${label}.`, names, villainNames) })) })}.`)
			.replace(/\bAttach that card facedown here \(to a maximum of (\d+)\)\./i, (_w, n) => `${D({ k: 'tuckThat', max: Number(n) })}.`)
			.replace(/Place luck counters on Prototype equal to the amount of damage your identity has sustained\./, () => `${D({ k: 'counter', n: { expr: 'the amount of damage you have sustained' } })}.`)
			// Valkyrie: Death-Glow
			.replace(/^Set the Death Glow upgrade aside, out of play\./, () => `${D({ k: 'ownAside', name: 'death-glow' })}.`)
			// Colossus: "play Colossus from your hand (paying his resource cost) and declare him the defender without exhausting him"
			.replace(/play (.+?) from your hand \(paying (?:his|her|its) resource cost\) and declare (?:him|her|it) the defender without exhausting (?:him|her|it)/gi, (w, x: string) => (c.t === 'ally' && c.n.toLowerCase() === x.toLowerCase() ? `${D({ k: 'playSelf' })}. ${D({ k: 'defendWith', who: 'thisCard' })}` : w))
			.replace(/^Play the set-aside Death-Glow upgrade as if it were in your hand\./, () => `${D({ k: 'playAside', name: 'death-glow' })}.`)
			.replace(/^Detach Death-Glow and set it aside, out of play\./, () => `⟪cost ${JSON.stringify({ k: 'do', text: 'Detach Death-Glow', steps: [{ k: 'ownAside', name: 'death-glow' }] })}⟫ → ${D({ k: 'done' })}.`)
			.replace(/ Shuffle the rest back into your deck\./, '')
			.replace(/Search the encounter deck, discard pile, and set[- ]aside area for (?:a|1) copy of (\w+(?: \w+)*?) and attach it to your identity\./, (_w, x: string) => `${D({ k: 'encSearch', what: x, then: 'play', discard: true, host: 'hero' })}.`)
			// Unyielding Persistence: a villain has her name too
			.replace(/\bGive ([A-Z]\w+) a tough status card\./, (w, x: string) => (c.f === 'hero' && NAMES.identities.has(x.toLowerCase()) ? 'Give your hero a tough status card.' : w))
			// Blizzard
			.replace(/Choose a non-ELITE minion → until the end of the round, treat that minion's text box as if it were blank .*$/m, `${D({ k: 'blankMinion' })}.`)
			// Nova
			.replace(/search your deck and discard pile for Supernova Helmet\. Add it to your hand \(put it into play instead[^)]*\)\./, () => `${D({ k: 'paidWith', r: 'w', yes: [{ k: 'search', what: 'supernova helmet', zone: 'deckDiscard', then: 'play' }], no: [{ k: 'search', what: 'supernova helmet', zone: 'deckDiscard', then: 'hand' }] })}.`)
			.replace(/Until the end of the round, each time Nova defeats an enemy or removes the last threat from a scheme, ready Nova and draw 1 card\./, () => `${D({ k: 'novaForce' })}.`)
			.replace(/You may spend a \[wild\] resource\. If you do not, the villain and Warbringer each attack you[^.]*\./, () => `${D({ k: 'payOr', r: 'w', steps: [{ k: 'activate', mode: 'attack', also: 'warbringer' }] })}.`)
			.replace(/Discard X cards from the top of the encounter deck, where X is equal to the total number of printed \[wild\] resources on[^.]*\./, () => `${D({ k: 'encMill', n: { mul: 1, count: 'printed [wild] resources on all your cards' } })}.`)
			// Lost Visor
			.replace(/→ add [^.]+? to your hand and remove ([^.]+?) from the game\./, (_w, x: string) => `→ ${D({ k: 'unstash' })}. Remove ${x} from the game.`)
	// "Surge.<b>When Revealed</b>: …" — a new ability starts at a bold timing word, even on the same line
	// God of War: the card data lost its "When Revealed" label
	const raw = ((c.c === '59040' ? '<b>When Revealed</b>: ' : '') + (c.x ?? ''))
		.replace(/^([^<\n—]{2,40}?)\s*—\s*(<b>Special<\/b>)\s*:/gm, '<i>$1</i> — $2:')
		.replace(/Alter_Ego/g, 'Alter-Ego')
		// "<b>Hero Action</b> Deal yourself…": the colon is missing
		.replace(/^(<b>(?:Hero |Alter-Ego )?(?:Action|Interrupt|Response|Resource)<\/b>) (?=[A-Z])/gm, '$1: ')
		.replace(/(has boost icons equal to:)((?:\n- \d+\+?, .+)+)/i, (_w, q: string, l: string) => `${q} ${l.trim().split('\n').map((x) => x.replace(/^- |\.$/g, '')).join('; ')}.`)
		// choices printed as plain lines
		.replace(/(choose one)(?: of the following)?:\n(?!\s*[-–\[])([^•]+)$/i, (_w, q: string, l: string) => `${q}:\n${l.split('\n').filter((x) => x.trim()).map((x) => `• ${x.trim()}`).join('\n')}`)
		.replace(/<b>(Forced (?:Interrupt|Response))<\/b> ?(?=When|After)/g, '<b>$1</b>: ')
		// Radioactive Man: "Boost" printed twice
		.replace(/(<b>Boost<\/b>: )\1/g, '$1')
		.replace(/^Restricted\.? (?:<i>)?\(Max 2[^)]*\)\.?(?:<\/i>)?/gm, 'Restricted.')
		.replace(/When Reveled/g, 'When Revealed')
		// Dark Phoenix: always true, but it happens when she schemes
		.replace(/^(?:\[star\] )?(When [^,.:\n]+ schemes, place that threat on [^,.\n]+, if able\.)/gm, '<b>Forced Interrupt</b>: $1')
		// Burning Hunger: "Then, …" belongs to the condition before it
		.replace(/(If you have the \S+ trait, [^.\n]+)\. Then, (?=[a-z])/g, '$1; ')
		.replace("Hydra's Hunter's", "Hydra Hunter's")
		.replace(/\bWolfbane\b/g, 'Wolfsbane')
		.replace(/\.<i>(?!\()[^<(]*\)<\/i>/g, '.') // a reminder that lost its first bracket
		.replace(/^(If .+ is attached to a):\n((?:\w+ − .+(?:\n|$))+)/m, (_w, q: string, l: string) => l.replace(/^(\w+) − /gm, (_v, k: string) => `${q} ${k.toLowerCase()}, `))
		.replace(/^Attack to (?=[A-Z])/gm, 'Attach to ') // typos in the card data
		.replace(/\bspend\[/g, 'spend [')
		.replace(/<i>([^<]{2,40})<\/i>\s*[—–-]\s*(<b>Special<\/b>)\s*:/g, '$2: ⟦$1⟧ ').replace(/([.)])\s*(?=(?:\[star\]\s*)?<b>[^<]*?(?:When Revealed|When Defeated|When Completed|Forced|Response|Interrupt|Action|Resource|Setup|Special|Boost)[^<]*<\/b>)/g, '$1\n')
	for (const l of strip(raw)
		.split('\n')
		.map((l) => l.trim())
		// Stealth Mastery: one trigger for your attacks, another for attacks on you
		.flatMap((l) => (/^(<b>)?Forced Interrupt(<\/b>)?: When you attack or are attacked, /i.test(l) ? ['When you attack', 'When an enemy attacks you'].map((w) => l.replace(/When you attack or are attacked/i, w)) : [l]))
		.filter(Boolean)) {
		// bullet options belong to the line that says "Choose:"
		if ((/^(•|-\s?[A-Z])/.test(l) || /^\[(physical|energy|mental|wild)\]\s*[-–—]/i.test(l)) && lines.length) lines[lines.length - 1] += '\n' + l
		else lines.push(l)
	}
	if (c.t === 'obligation' && !lines.some((l) => /^(when revealed|forced|action|hero action|alter-ego action)/i.test(l))) {
		// choices were joined to the "Give to the … player" line before them
		let body = lines.map((l) => (/^give to /i.test(l) ? l.split('\n').slice(1).join('\n') : l)).filter(Boolean).join('\n')
		// Self-Isolation: it stays until you recover; what lies under it goes to the discard pile with it
		const out_ = body.match(/\n?Response: (After you make a basic recovery), (discard this obligation and Honey Badger\.)/)
		if (out_) {
			body = body.replace(out_[0], '')
			out.abilities.push({ timing: 'response', trigger: out_[1], cost: [], steps: [{ k: 'discardSelf' }], text: out_[2] })
		}
		out.abilities.push({ timing: 'whenRevealed', cost: [], steps: effect(known1(body), names, villainNames), text: body })
		// "The next event you play costs 3 additional resources. Discard this obligation after you play an event.": it stays until then
		const next = body.match(/the next event you play costs (\d+) additional resources\. (discard this obligation after you play an event)/i)
		if (next) {
			out.rules.push({ k: 'tax', n: Number(next[1]), types: ['event'], you: true })
			out.abilities.push({ timing: 'forcedResponse', trigger: 'After you play an event', cost: [], steps: [{ k: 'discardSelf' }], text: next[2] })
		}
		printedLabels(out.abilities)
		cache.set(c.c, out)
		return out
	}
	for (let line of lines) {
		// Firebird: asked as she is played, while what paid for her is still known
		line = line.replace(/^If you overpaid for (.+?), put (\d+ [\w ]+? counters? on (?:her|him|it)\.)$/, 'Forced Response: After you play $1 from your hand, if you overpaid for $1, put $2')
		let star = false
		if (line.startsWith('[star]')) {
			star = true
			line = line.replace(/^\[star\]\s*/, '')
		}
		line = line.replace(/\bTeamwork \((.+?)\)\.?\s*/i, (_w, t: string) => {
			out.team = plainTrait(t)
			return ''
		})
		if (!line) continue
		// "Spider-Sense — Interrupt: ..." (identity ability names)
		let abName = ''
		line = line.replace(/^([^—–−:•]{1,40}?)\s*[—–−-]\s*(\[star\]\s*)?(?=(Hero |Alter-Ego |Forced |First Player )?(Action|Interrupt|Response|Resource|Setup)\b)/i, (_w, x, st) => {
			abName = x.replace(/["“”]/g, '').trim().toLowerCase()
			if (st) star = true
			return ''
		})
		// "If / While …, this card gains: "Response: …"", "Each minion gains: "When Defeated: …""
		let when: Gain[] | undefined
		let gives: 'minion' | 'unprepared' | undefined
		const gq = line.match(/^(.+?) gains?(?: the text)?:?\s*["“]((?:(?:Hero |Alter-Ego )?(?:Action|Interrupt|Response|Resource)|When Defeated|Preparation)\b[\s\S]+?)["”]?\s*$/)
		if (gq) {
			const t = gq[1].replace(/\[\[|\]\]/g, '')
			if (/^each minion$/i.test(t)) gives = 'minion'
			else if (/^each encounter card without a printed "Preparation" ability$/i.test(t)) gives = 'unprepared'
			else {
				const q = t.match(/^(?:if|while) (.+?), (?:(.+?) and )?(?:this card(?: (can [^"]+?) and)?|he|she|it)$/i)
				const tr = q?.[1].match(/^each of your (characters|allies) has the (.+) trait$/i)
				const id = q?.[1].match(/^your (?:identity|hero) has the (.+) trait$/i)
				if (tr) when = [{ k: 'all', trait: tr[2].toLowerCase(), ...(/allies/i.test(tr[1]) ? { allies: true as const } : {}) }]
				else if (id) when = [{ k: 'trait', trait: id[1].toLowerCase() }]
				else if (q && q[1] === `${c.n} is exhausted`) when = [{ k: 'exhausted' }]
				else if (q && q[1] === `${c.n} is in your hand`) when = [{ k: 'inHand' }]
				// "Action: Put Hellcat into play from your hand"
				if (when && /^Action: Put .+ into play from your hand\b/.test(gq[2])) when.push({ k: 'inHand' })
				// the rest of the sentence is a constant ability of its own
				const rest = q && (q[2] ?? (q[3] && `this card ${q[3]}`))
				if (when && q && rest) constant(`${/^if/i.test(t) ? 'If' : 'While'} ${q[1]}, ${rest}.`)
			}
			if (when || gives)
				line = gq[2]
					.replace(/\bput (.+?) into play (?:from your hand|under that player's control)/i, (w, x) => (x === c.n ? '⟪do {"k":"enterSelf"}⟫' : w))
					.replace(/\bdiscard (?:her|him)(?=\.)/i, 'discard this card')
					.replace(/ for a player(?=,)/, '').replace(/that player's identity/, 'your identity')
		}
		// "Hero Action: (attack): …" → "Hero Action (attack): …"
		line = line.replace(/^([A-Za-z-]+(?: [A-Za-z-]+){0,2})\s*:\s*\(([a-z ,]+)\)\s*:/, '$1 ($2):')
		const head = line.match(/^([A-Za-z-]+(?: [A-Za-z-]+){0,2}(?: \((?:Hero|Alter-Ego|(?<=When Revealed \()[A-Z][^)]*)\))?)\s*(?:\(([a-z ,]+)\))?\s*:\s*([\s\S]*)$/)
		const tm = head && TIMING.find(([re]) => re.test(head[1].trim()))
		if (head && tm) {
			const [, label, tag, rest] = head
			let body = known1(rest.trim())
			const timing = tm[1]
			const ab: Ability = { timing, form: tm[2], tag: tag?.trim(), cost: [], steps: [], text: (star ? '★ ' : '') + line.replace(/⟦(.+?)⟧\s*/, '') }
			if (abName) ab.name = abName
			const lb = body.match(/^⟦(.+?)⟧\s*/)
			if (lb) {
				ab.label = lb[1]
				body = body.slice(lb[0].length)
			}
			const rf = label.match(/\((hero|alter-ego)\)/i)
			const rform = rf && (rf[1].toLowerCase() === 'hero' ? ('hero' as const) : ('alter' as const))
			if (rform && timing === 'whenRevealed') ab.revealForm = rform
			else if (rform) ab.form = rform // "Forced Response (Hero)"
			else if (timing === 'whenRevealed' && /\(/.test(label)) ab.villain = label.match(/\(([^)]+)\)/)![1]
			if (/^forced action$/i.test(label)) ab.must = true
			if (/^first player /i.test(label)) ab.first = true
			if (when) ab.when = when
			const lim = body.match(/\(limit (once|twice) per (round|phase|card)(?: per player)?\.?\)/i) ?? body.match(/(?<=^|\. )limit (once|twice) per (round|phase)\.(?=\s|$)/i)
			if (lim) {
				ab.limit = lim[2].toLowerCase() as 'round'
				if (lim[1].toLowerCase() === 'twice') ab.times = 2
				body = body.replace(lim[0], '').trim().replace(/\.\s*\.$/, '.')
			}
			body = body.replace(/\(max \d+ per [^)]*\)/i, '').trim()
			if (/\(limit once per round for each aspect\.?\)/i.test(body)) {
				ab.perAspect = true
				body = body.replace(/\(limit once per round for each aspect\.?\)/i, '').trim()
			}
			if (/^(response|interrupt|forcedResponse|forcedInterrupt)$/.test(timing)) {
				// "After Bob, Agent of Hydra enters play, …"
				if (c.n.includes(',')) body = body.split(c.n).join('this card')
				// commas inside the trigger would cut it short
				body = body
					.replace(/^([^→]*?basic powers?)\s*\((?:THW|ATK|DEF)[^)]*\)/, '$1')
					.replace(/^((?:when|after) you )thwart, attack, or defend,/i, '$1thwart or attack or defend,')
					.replace(/^(when attached character would )scheme, thwart, or attack,/i, '$1attack or scheme,')
					.replace(/^(after you play an )attack, thwart, or defense event,/i, '$1attack or thwart or defense event,')
				const tr = (body.match(/^((?:when|after|at the (?:start|end) of)[^,]+),\s*([\s\S]*)$/i) ?? body.match(/^((?:when|after)[^,→]+and takes? no damage)\s*(→[\s\S]*)$/i))
				if (tr) {
					ab.trigger = tr[1]
					ab.window = windowOf(tr[1])
					body = tr[2]
				}
			}
			if (timing === 'preparation') body = prepBody(body)
			// Falcon counts stars too: "each icon ([star] and [boost]) in the discarded card's boost area"
			body = body
				.replace(/\bicons?(?: ?\(\[star\] and \[boost\]\))? in the discarded card's boost area/gi, 'area icon discarded this way')
				.replace(/look at that card and the top card of the encounter deck\. You may swap those cards\. Draw 1 card for each printed icon.*? boost area/i, `⟪do ${JSON.stringify({ k: 'peekBoost' })}⟫. ⟪do ${JSON.stringify({ k: 'draw', n: { expr: 'milled:printed' }, each: false })}⟫`)
			// "Deal 4 damage to an enemy. You may discard the top card … to deal 1 additional damage to that enemy for each …": one attack, asked before the damage
			const dare = /\. You may discard the top card of the encounter deck to (?:deal|remove) (\d+) additional (?:damage to that enemy|threat from that scheme) for each area icon discarded this way\.?$/i
			const dared = body.match(dare)
			if (dared) body = body.replace(dare, '.')
			const perIcon = /for each area icon discarded this way, (?=choose 1:)/i
			const byIcon = perIcon.test(body)
			if (byIcon) body = body.replace(perIcon, '').replace(/choose 1:/i, 'Choose:')
			// "Put Wolverine's Claws into play": it starts there
			if (timing === 'setup' && ident)
				// Phoenix Force: "…, RESTRAINED side faceup. Place 4 power counters on it."
				body = body.replace(/^put your (.+?) upgrade into play, \S+ side faceup\. place (\d+) [\w ]*?counters on it\.?$/i, (_w, x: string, n: string) => `⟪do ${JSON.stringify({ k: 'bringIn', name: x.toLowerCase(), ctr: Number(n) })}⟫`)
			if (timing === 'setup' && ident) body = body.replace(/^put all 3 energy form upgrades into play, facedown\.?$/i, () => ['gamma', 'photon', 'pulsar'].map((name) => `⟪do ${JSON.stringify({ k: 'bringIn', name, down: true })}⟫`).join('. '))
			// "Put your mass form upgrade into play, Intangible side faceup."
			if (timing === 'setup' && ident) body = body.replace(/^put your (?:mass|suit) form upgrade into play, (\w+) side faceup\.?$/i, (_w, x: string) => `⟪do ${JSON.stringify({ k: 'bringIn', name: x.toLowerCase() })}⟫`)
			if (timing === 'setup' && ident) body = body.replace(/^put your (\d+) psi-energy upgrades into play, psi-knife side faceup\.?$/i, (_w, n: string) => `⟪do ${JSON.stringify({ k: 'bringIn', name: 'psi-knife', n: Number(n) })}⟫`)
			if (timing === 'setup' && ident) body = body.replace(/^put (?:your |the )?([^,.]+?)(?: (?:upgrade|support))? into play\.?$/i, (_w, x: string) => `⟪do ${JSON.stringify({ k: 'bringIn', name: x.toLowerCase() })}⟫`)
			// "Forced Response: After your turn ends, if this card is in your hand, …"
			if (ab.trigger && /^if this card is in your hand, /i.test(body)) {
				ab.when = [{ k: 'inHand' }]
				body = body.replace(/^if this card is in your hand, /i, '')
			}
			if (ab.trigger && /^discard this card instead of healing damage\.?$/i.test(body)) body = '⟪do {"k":"noRecover"}⟫. Discard this card.'
			body = body.replace(/discard the top card of the encounter deck and resolve each "Preparation" ability on that card/i, '⟪do {"k":"prepare"}⟫')
			// Ruby Quartz Visor: a resource (and keywords) for one ability
			const aid = timing === 'resource' && body.match(/^(.+ resource) for your ["“](.+?)["”] ability\.\s*([\s\S]*)$/i)
			if (aid) {
				ab.only = aid[2].toLowerCase()
				body = `${aid[1]}. ${aid[3]}`
			}
			let printed = ''
			const arrow = body.split('→')
			// an arrow inside a bullet is that option's cost, not the ability's
			if (arrow.length > 1 && !/•|\n\s*-\s?[A-Z]/.test(arrow[0])) {
				ab.cost = readCosts(arrow[0], names, ['ally', 'support', 'minion'].includes(c.t) ? 'this card' : 'your hero')
				body = arrow.slice(1).join('→')
				if (/top card of the invocation deck/i.test(arrow[0])) body = body.replace(/resolve (?:the|its) ["“]special["”] ability(?: on that card)?/i, '⟪do {"k":"spell","do":"resolve"}⟫')
				// what the effect says about the card you choose: it has to exist before you can pay
				if (/^\s*play that event\b/i.test(body)) for (const q of ab.cost) if (q.k === 'cards') q.playable = true
				const swap = body.match(/^\s*swap the card attached here with (an? .+? you control)\.?$/i)
				if (swap) {
					for (const q of readCosts(`choose ${swap[1]}`, names, 'your hero')) ab.cost.push(q.k === 'cards' ? { ...q, mine: true } : q)
					body = '⟪do {"k":"swapStash"}⟫'
				}
				if (ab.cost.some((q) => ['cards', 'deck', 'hurt', 'drain', 'res'].includes(q.k))) {
					printed = body
					body = paidBody(body)
				}
			}
			// "After Tigra attacks and defeats a minion, heal 1 damage from her": her = Tigra
			if (ab.trigger && ['ally', 'hero', 'alter_ego', 'upgrade'].includes(c.t)) {
				const tr = ab.trigger.toLowerCase()
				const self = c.t === 'upgrade' ? ([...NAMES.identities].some((n) => new RegExp(`\\b${n.replace(/[^\w ]/g, '.')}\\b`).test(`${tr} ${body.toLowerCase()}`)) ? 'your hero' : '') : ident ? 'your hero' : tr.includes(c.n.toLowerCase()) ? c.n : ''
				if (self && !/villain|minion engaged/i.test(body)) body = body.replace(/\b(ready|damage from|exhaust) (him|her)(?=[.,;]|$)/gi, `$1 ${self}`)
			}
			let plain = ''
			const mo = ab.trigger ? momentOf(c, ab) : null
			if (mo?.power) body = powerBody(mo, body)
			const hurts = !!mo && ABOUT_DAMAGE.includes(mo.on)
			if (mo && isCardMoment(mo.on)) body = cardBody(c, mo, (plain = body))
			else if (mo && (mo.foe || hurts)) {
				plain = body
				if (hurts) body = damageBody(c, mo, body)
				if (mo.foe || mo.on === 'hurting' || mo.on === 'hurt') body = foeBody(c, mo, body)
				// "if there is 10 or more threat here, … . Remove all but 3": everything after it is part of it
				if (mo.on === 'threatened' || (mo.on === 'hurt' && mo.about?.is === 'self' && c.t === 'environment')) body = body.replace(/ must discard /g, ' discards ').replace(/\s+(?=\S)/g, ' ').replace(/^(if there is [^,]+ here, )([\s\S]+)$/i, (_w, q, rest) => q + rest.replace(/\.\s+(?:Then,? )?(\w)/g, '; $1'))
			}
			const dm = mo?.about && !hurts && !isCardMoment(mo.on) ? mo : null
			ab.steps = (dm && defeatSteps(c, dm, body, names, villainNames)) || effect(body, names, villainNames)
			if (dared) ab.steps = ab.steps.map((st) => (st.k === 'dmg' || st.k === 'thwart' ? { ...st, dare: Number(dared[1]) } : st))
			if (byIcon) ab.steps = [{ k: 'perIcon', steps: ab.steps }]
			// "if there are at least 3 magnet counters here, … . …": all of it
			if (mo?.on === 'countUp' && ab.steps[0]?.k === 'ifCounters') ab.steps = [{ ...ab.steps[0], steps: [...ab.steps[0].steps, ...ab.steps.slice(1)] }]
			// "discard Sand Form instead → …": the damage doesn't happen
			if (mo?.on === 'hurting' && ((arrow.length > 1 && / instead$/i.test(arrow[0].trim())) || /^discard the top \d+ cards of your deck instead\b/i.test((plain || body).trim()))) ab.steps.unshift({ k: 'prevent', n: 'all' })
			// a half-understood rewrite is never shown: the printed words are
			if (plain && JSON.stringify(ab.steps).includes('⟪')) ab.steps = effect(plain, names, villainNames)
			if (printed && /"text":"[^"]*(?:thing paid|place X|return that card)/.test(JSON.stringify(ab.steps))) ab.steps = effect(printed, names, villainNames)
			for (const st of ab.steps) if (st.k === 'choose') for (const o of st.options) o.label = o.label.replace(/⟪plus (-?\d+)[^⟫]*⟫/g, (_w, n) => `${Number(n) > 0 ? '+' : ''}${n} for this use`).replace(/⟪[^⟫]*⟫/g, '')
			// Energy Siphon: used from your hand, before you pay
			if (ab.steps.some((st) => st.k === 'resource' && st.spendSelf)) Object.assign(ab, { timing: 'resource', when: [{ k: 'inHand' }], trigger: undefined })
			if (gives) (out.gives ??= []).push({ to: gives, ability: ab })
			else out.abilities.push(ab)
			continue
		}
		line = line.replace(/(^|\. )(?:[A-Z][^.]*? )?enters play with (\d+) [\w-]+ counters on (?:it|him|her|this card)\.?/i, (_w, q, n) => ((out.starts = Number(n)), q)).trim()
		line = line.replace(/^((?:Incite|Hinder) \d+\.) \(When this card is revealed[^)]*\)$/i, '$1') // a reminder printed without italics
		if (!line) continue
		// keyword line(s): "Guard. Toughness." "Retaliate 1." "Uses (3 web counters)."
		const words = line.split(/\.\s*/).filter(Boolean)
		let allKw = words.length > 0
		for (const w of words) {
			const ww = w.trim()
			if (KEYWORDS.some((k) => k.toLowerCase() === ww.toLowerCase())) continue
			if (NUM_KEYWORDS.some((k) => new RegExp(`^${k} -?\\d+(\\s*\\[per_hero\\])?$`, 'i').test(ww))) continue
			if (/^uses \(\d+ [^)]*\)$/i.test(ww)) continue
			allKw = false
		}
		if (allKw) {
			words.forEach(keyword)
			continue
		}
		let m: RegExpMatchArray | null
		if ((m = line.match(/^(?:uses \((\d+) [^)]*\)\.?\s*)/i))) {
			out.uses = Number(m[1])
			line = line.slice(m[0].length).trim()
			if (!line) continue
		}
		if ((m = line.match(/^attach to (an? .+?|your identity|the villain|.+?)(?:\.(?<!S\.H\.I\.E\.L\.D\.(?= [a-z]))(?=\s|$)|$)/i))) {
			out.attach = m[1]
			// attachHost() already falls back to the villain
			const rest = line.slice(m[0].length).trim().replace(/^otherwise, attach to the villain\.?\s*/i, '')
			if (/^hero form only/i.test(line)) out.formOnly = 'hero'
			if (/^if you cannot, attach to a minion\.?$/i.test(rest)) {
				out.attach = `${m[1]} or else a minion` // attachHost()
				continue
			}
			if (!rest) continue
			line = rest
		}
		if (/^prerequisite \(hero form\)\.?$/i.test(line)) {
			out.formOnly = 'hero'
			continue
		}
		if (/^hero form only/i.test(line)) {
			out.formOnly = 'hero'
			const am = line.match(/attach to ([^.]+)\./i)
			if (am) out.attach = am[1]
			out.notes.push(line)
			continue
		}
		if (/^alter-ego form only/i.test(line)) {
			out.formOnly = 'alter'
			out.notes.push(line)
			continue
		}
		const pre = line.match(/^prerequisite \(\[*([\w .'-]+?)\]*\)\.?$/i)
		if (pre) {
			out.needs = pre[1].toLowerCase()
			continue
		}
		const off = line.match(/^(?:\[star\] )?discount (\d+) \((.+)\)\.?$/i)
		if (off) {
			out.discount = { n: Number(off[1]), traits: off[2].replace(/[[\]]/g, '').toLowerCase().split(' or ') }
			continue
		}
		constant(line)
	}
	// "… Limit 1 per character. Uses (3 ammo counters)." printed on one line (S.H.I.E.L.D. Sidearm)
	const late = out.uses === undefined ? (c.x ?? '').match(/\. Uses \((\d+) [^)]*\)/) : null
	if (late) out.uses = Number(late[1])
	// Hunted: the minion it asks for is chosen as it enters play
	const hunt = out.notes.findIndex((n) => /^as an additional cost to play this upgrade, search the encounter deck and discard pile for a minion/i.test(n))
	if (hunt >= 0) {
		const text = out.notes.splice(hunt).join(' ')
		out.abilities.push({ timing: 'forcedResponse', trigger: `After ${c.n} enters play`, window: windowOf(`After ${c.n} enters play`), cost: [], steps: [{ k: 'hunted' }], text })
	}
	for (const ab of out.abilities) ab.steps = massSteps(ab.steps)
	// Wasp Sting: one action for each size, so it is one event that asks what size you are
	const [x, y] = out.abilities
	if (c.t === 'event' && out.abilities.length === 2 && x.timing === 'action' && y.timing === 'action' && x.tag === y.tag && !x.cost.length && !y.cost.length && [x, y].every((q) => q.steps.length === 1 && q.steps[0].k === 'ifTrait' && !q.steps[0].no.length)) {
		x.steps.push(...y.steps)
		x.text += `\n${y.text}`
		out.abilities.pop()
	}
	printedLabels(out.abilities)
	cache.set(c.c, out)
	return out
}

/** "If you are in Phased mass form …" and "if you are in: • Solid mass form, …" are never a question: the game knows. */
function massSteps(steps: Step[]): Step[] {
	return steps.map((s): Step => {
		if (s.k === 'choose') {
			const m = s.options.length === 2 && s.options[0].label.match(/(?:you are|vision is|shadowcat is) in (\w+ mass form)/i)
			if (m) return { k: 'ifTrait', trait: m[1].toLowerCase(), yes: massSteps(s.options[0].steps), no: massSteps(s.options[1].steps) }
		}
		if (s.k === 'branch' && s.rows.every((r) => /^\w+ mass form$/i.test(r.cond)))
			// one or the other: "Solid: change to Phased" doesn't go on to the Phased line
			return s.rows.reduceRight<Step>((no, r) => ({ k: 'ifTrait', trait: r.cond.toLowerCase(), yes: massSteps(r.steps), no: no.k === 'noop' ? [] : [no] }), { k: 'noop' })
		return s
	})
}

/** How many steps of a card would be resolved by hand. */
export function manualCount(p: Parsed): number {
	let n = 0
	const walk = (s: Step[]) => {
		for (const x of s) {
			if (x.k === 'manual') n++
			if (x.k === 'choose') x.options.forEach((o) => walk(o.steps))
		}
	}
	p.abilities.forEach((a) => walk(a.steps))
	return n + p.notes.length
}
