import type { Act, Moment, Step } from './text'

export type Zone =
	| 'deck'
	| 'hand'
	| 'discard'
	| 'play' // player's allies / supports / upgrades (and attachments: host set)
	| 'identity'
	| 'engaged' // minions engaged with a player
	| 'dealt' // facedown encounter cards waiting to be revealed
	| 'encDeck'
	| 'encDiscard'
	| 'villain'
	| 'main'
	| 'side' // side schemes (and player side schemes)
	| 'env' // environments
	| 'attached' // encounter attachments (host set)
	| 'boost' // facedown boost cards on the active enemy
	| 'setAside'
	| 'removed'
	| 'victory'
	| 'spDeck' // a hero's special deck (Invocation) and its discard pile
	| 'spDiscard'

export interface Inst {
	/** Target Spotter: can't activate until the end of the phase */
	held?: true
	/** a facedown boost card waiting on its host, an identity (Elektra) */
	waiting?: true
	uid: number
	code: string
	/** player index, or -1 for encounter cards */
	owner: number
	/** lent to `owner`'s hand or deck; it goes back to this player (-1: the encounter deck's side) when it leaves them (Misled, Superpower Adaptation) */
	home?: number
	/** who controls it now (player index), -1 for encounter-side cards */
	ctrl: number
	/** game area (0 in cooperative games; 0 or 1 in competitive) */
	area: number
	zone: Zone
	dmg: number
	thr: number
	/** all-purpose / "uses" counters */
	ctr: number
	/** the counters it had when it was discarded to pay for its own ability */
	ctrWas?: number
	ex: boolean
	stun: number
	conf: number
	tough: number
	/** boost icons it counts as, for the count going on (Chaos Control, Scarlet Witch's Crest) */
	icons?: number
	/** facedown boost cards waiting for this enemy's next activation */
	fdBoost?: number
	/** acceleration tokens on a card other than the main scheme */
	acc?: number
	/** counters named on the main scheme (knock counters…), apart from its acceleration tokens in ctr */
	mctr?: number
	host?: number
	/** Echo: this event was last played from under her, so Watch and Learn leaves it alone */
	noLearn?: boolean
	/** treated as another kind of card for now (Beguiled, Mind Control): blank text, and SCH / THW trade places */
	as?: { t: 'ally' | 'minion'; tr?: string }
	/** stunned / confused only for as long as a card says so (White Queen) */
	held?: ('stun' | 'conf')[]
	/** its text box is treated as if it were blank */
	blank?: true
	/** … by an effect that lasts until the end of the round (Blizzard) or the phase */
	hush?: true | 'phase'
	/** temporary stat bonuses until the end of the phase */
	/** an event that has just changed energy form (Photon Speed) */
	shifted?: true
	bonus?: { /** until the end of the phase (Pulsar Shield) */ retaliate?: number; /** ATK only while it attacks this player */ vs?: { p: number; n: number }[]; atk?: number; thw?: number; def?: number; sch?: number; shield?: number; /** these characters get +n ATK for basic attacks against it */ prey?: { by: string[]; n: number }[] }
	/** stat bonuses until the end of the round */
	roundBonus?: Partial<Record<'atk' | 'thw' | 'def' | 'sch', number>>
	/** keywords until the end of the round, while the named card is in play */
	roundKw?: { kw: string; while: string }[]
	/** abilities already used this round / phase (index) */
	used?: number[]
	/** for the main scheme: which side shows */
	flipped?: boolean
	/** being defeated: 1 = "would be defeated" was announced, 2 = "when … is defeated" was */
	fall?: 1 | 2
	/** defeated by an effect, or a side scheme that lost its last threat */
	doomed?: boolean
	/** its "When Defeated" is ignored (Coup de Grâce) */
	mute?: true
	/** names of the cards attached when it was defeated */
	had?: string[]
	/** what last hurt it (or removed its last threat) */
	hit?: Hit
	/** a player card put into play facedown as a Drone minion */
	facedown?: boolean
	/** a facedown minion of Controller's (else it is a Drone) */
	controlled?: boolean
}

export interface Hit {
	/** it was indirect damage */
	indirect?: true
	/** the card that did it, and the player it was done for */
	src: number
	player: number
	how?: Ctx['how']
	basic?: boolean
	excess: number
	exact: boolean
}

export interface Player {
	id: number
	/** what "discard cards from the top of your deck until …" discarded last (Magnetic Pull) */
	pull?: number[]
	/** Schadenfreude: heals this much whenever they damage an enemy, until the end of their turn */
	leech?: number
	/** defends without exhausting until the end of the phase (Draw Their Fire) */
	tireless?: true
	/** readies and draws after defeating an enemy or emptying a scheme, until the end of the round */
	novaForce?: true
	/** the card being played costs this much less (only while it is paid for) */
	cheap?: number
	/** traits gained until the end of the phase (Rocket Boots: Aerial) */
	gained?: string[]
	/** … those that last until the end of the round (Daredevil's Billy Club) */
	gainedRound?: string[]
	name: string
	area: number
	hero: string
	alter: string
	set: string
	form: 'hero' | 'alter'
	flippedThisRound: boolean
	/** their identity can't ready until this many of their turns have ended (Need for Speed) */
	tired?: number
	/** can't change form until this many of their turns have ended (Care for Cassie) */
	stuck?: number
	/** may look at the top encounter card during this round (Sector Scan) */
	scan?: number
	ident: number
	deck: number[]
	hand: number[]
	discard: number[]
	/** Doctor Strange's Invocation deck: the top card is faceup; an empty one is refilled from its discard pile (moveTo()) */
	special?: { name: string; set: string; /** Storm's Weather deck: any card may be chosen, one is always in play */ open?: true; /** Daredevil's Sense deck: its cards go to the bottom when they leave play */ bottom?: true; /** Elektra's Ninja deck: encounter cards, facedown */ hidden?: true; deck: number[]; discard: number[] }
	out: boolean
	/** resources generated by Resource abilities, waiting to be spent */
	pool: string
	/** those of the pool that SP//dr's Sync Ratio generated */
	sync?: string
	/** resources that only count as paid beyond a card's cost */
	over?: string
	/** this many [wild] in the pool count twice for an identity-specific card (Alien Physiology) */
	kin?: number
	/** this many [wild] in the pool are counters set aside from the hero (Spider-Ham); what isn't spent goes back */
	toons?: number
	/** player has passed the turn this phase */
	done: boolean
	/** leader basic cards (competitive) */
	leaderCards: number[]
	/** set-aside nemesis cards */
	nemesis: number[]
}

export interface Area {
	id: number
	players: number[]
	first: number
	villainSeq: string[]
	/** multi-villain scenarios: the shuffled villain deck (card codes), top first */
	villainDeck?: string[]
	/** villains defeated so far in a villain-deck scenario ("under Routed") */
	routed?: string[]
	/** how the main scheme last advanced ("if the previous stage was advanced by knock counters") */
	advancedBy?: 'threat' | 'counters' | 'effect'
	vStage: number
	/** the villain who holds the active counter: "the villain" */
	villain: number
	/** several villains in play at once, in their row order (not in older saves) */
	villains?: number[]
	schemeSeq: string[]
	mStage: number
	main: number
	encDeck: number[]
	encDiscard: number[]
	/** the encounter cards an effect discarded last (Talon Line counts their icons) */
	milled?: number[]
	expert: boolean
	result?: 'win' | 'lose'
	/** competitive: 'registration' | 'resistance' */
	side?: string
	/** the scenario this area plays against */
	scenario: string
}

/** Things waiting for an answer. `who` is the player who answers (hot-seat: whoever is on the device). */
export type Prompt = { who: number; text: string; card?: number } & (
	| { kind: 'mulligan' }
	| /** skip: false = a cost that must be paid, true = "up to" (you may stop) */ { kind: 'target'; options: number[]; skip?: boolean; why: string }
	| { kind: 'choose'; options: string[] }
	| /** must: somebody has to defend */ { kind: 'defend'; attacker: number; options: number[]; must?: true }
	| /** took: cards you took out of each deck by hand (it is shuffled when you are done) */ { kind: 'manual'; lines: string[]; took?: { deck?: number; encDeck?: number } }
	| { kind: 'discardDown'; n: number }
	| { kind: 'window'; options: { uid: number; ab: number; label: string }[] }
	| /** down: the cards stay facedown, each shown with this label */ { kind: 'searchPick'; options: number[]; skip?: boolean; down?: string[] }
	| /** over a limit: discard one of these (allies unless options says otherwise) */ { kind: 'allyLimit'; options?: number[] }
)

export interface Ctx {
	area: number
	player: number
	src: number
	that?: number
	/** excess damage of the last single-target hit */
	spilled?: number
	/** the damage being dealt is indirect */
	indirect?: true
	/** links the paying of a cost to the ability it is for; what was paid: how many ("X"), and which cards */
	bill?: number
	paid?: { n: number; cards: number[] }
	/** cards discarded by the last step (from a deck or a hand) */
	milled?: number[]
	/** the last thwart step removed the last threat from its scheme */
	cleared?: boolean
	/** "Choose up to 3 different enemies" */
	picks?: number[]
	/** the last step of a sequence (Wakanda Forever!) */
	final?: boolean
	/** threat the last step (or the thwart that is over) removed; printed SCH of the enemy the attack defeated */
	lifted?: number
	/** side schemes the last thwart step emptied */
	downed?: number
	fallen?: number
	/** players an enemy attacked because of this card (Hail Hydra!) */
	attacked?: number[]
	/** the card that let you play this event ("if you exhausted Wolverine's Claws to play this card") */
	via?: string
	/** this damage ignores tough status cards */
	thru?: true
	/** the last step did something (for "If no …, this card gains surge") */
	did?: boolean
	/** for the encounter card being revealed */
	surge?: boolean
	cancelled?: boolean
	/** this damage comes from an attack / this threat is removed by a thwart / an ally's consequential damage */
	how?: 'attack' | 'thwart' | 'cons'
	basic?: boolean
	/** the attack / thwart these steps are the body of (its job's id), and what triggered a response to one */
	own?: number
	foe?: number
	/** current attack (for prevent / attack riders) */
	attack?: number
}

/** Something that just happened (or is about to): cards that trigger on it are used now. */
export interface Ev {
	on: Moment['on']
	area: number
	/** whose turn / form / defense it is */
	player?: number
	/** changing form: the new form, and the side that was showing before */
	to?: 'hero' | 'alter'
	old?: string
	/** attacks, thwarts, defenses: the mass form it was done in */
	form?: string
	/** changing mass form: the mass form upgrade */
	mass?: number
	/** a keyword or icon that was ignored (on the minion or scheme `card`) */
	past?: 'guard' | 'patrol' | 'cri'
	/** the card it is about (the identity, the flipped card, the defender) */
	card?: number
	attacker?: number
	dealt?: number
	exact?: boolean
	/** defeats: how it happened */
	hit?: Hit
	/** attacks, thwarts and defenses by the players' side; events played */
	acts?: Act[]
	basic?: boolean
	targets?: number[]
	hurt?: boolean
	cleared?: boolean
	gains?: string[]
	/** an enemy's activation (attacker = the enemy, card = whom it hits): attack or scheme, undefended, threat placed, excess damage */
	foe?: 'attack' | 'scheme'
	undefended?: boolean
	placed?: number
	excess?: number
	killed?: boolean
	/** damage to a character that is defending */
	guarding?: boolean
	/** what a spent card paid for, what a card was attached to, the name (or timing) of the ability used */
	paidFor?: number
	host?: number
	label?: string
	fromDeck?: boolean
	resolved?: boolean
}

/** A hero or ally attacks or thwarts: with a basic power, or through the steps of an event or ability. */
export interface PowerJob {
	k: 'power'
	/** Psionic Illusion: the friendly character the attack hits instead */
	astray?: number
	id: number
	area: number
	player: number
	/** the character doing it */
	uid: number
	mode: 'attack' | 'thwart'
	basic?: true
	steps?: Step[]
	ctx: Ctx
	pick?: number
	label?: boolean
	/** the ability's own name ("optic blast") */
	name?: string
	step: number
	targets: number[]
	plus: number
	/** more damage each time it deals damage (Throw de Card with Royal Flush) */
	every?: number
	gains: string[]
	/** still standing after it, so it can retaliate */
	alive: number[]
	dealt: number
	/** a basic thwart against a scheme with assault: ATK, and an ally's consequential damage for attacking */
	assault?: true
	cleared?: boolean
	killed?: boolean
	/** printed SCH of the enemy it defeated last */
	fallen?: number
	cancelled?: boolean
	/** "Prevent all damage from this attack" (back: in expert mode the attacker takes it) */
	shut?: true | 'back'
	/** a Preparation ability was resolved during it */
	prepared?: true
	/** the enemy about to take damage, those already announced, less damage for them, and what they took */
	facing?: number
	told?: string[]
	less?: Record<number, number | 'all'>
	cap?: Record<number, number>
	hits?: Record<number, number>
	over?: Record<number, number>
	cons: number | 'none'
	/** Dust: every other minion takes the attack too */
	sweep?: true | 'engaged'
	/** a second enemy this attack also hits (Two-Gun Kid) */
	also?: number
	after: { if?: 'cleared' | 'hurt' | 'killed'; steps: Step[]; ctx: Ctx }[]
}

export type Job =
	| { k: 'event'; ev: Ev; step: number; left: number[]; used: string[]; fixed?: { uid: number; k: number; p: number }[] }
	| { k: 'turnEnd'; player: number; step: number; discard?: number[]; forced?: string[] }
	| PowerJob
	/** announce something once everything above it is done */
	| { k: 'say'; ev: Ev }
	/** facing / less / cap / told: damage these steps are about to deal, like in PowerJob */
	| { k: 'steps'; steps: Step[]; ctx: Ctx; i: number; /** paying a cost */ cost?: true; pick?: number; picks?: number[]; facing?: number; told?: string[]; less?: Record<number, number | 'all'>; cap?: Record<number, number> }
	/** an encounter card that some card may still stop from being dealt */
	| { k: 'dealOne'; player: number; step: number; off?: boolean; /** this card, not the top one */ uid?: number }
	/** threat that some card may still prevent */
	| { k: 'place'; uid: number; n: number; ctx: Ctx; step: number; less?: number | 'all'; /** of that, put somewhere else */ moved?: number }
	| { k: 'villainPhase'; area: number; step: number; who?: number; told?: string[] }
	| { k: 'activate'; area: number; enemy: number; target: number; mode: 'attack' | 'scheme'; step: number; boosts: number[]; extra: number; defender?: number; gains: string[]; prevent: number | 'all' | null; ctxSrc?: number; /** the card whose steps wait to know if it really attacked */ by?: number; plus?: number; dealt?: number; exact?: boolean; undo?: { uid: number; stat: 'atk' | 'thw' | 'def' | 'sch'; n: number }[]; after?: { steps: Step[]; ctx: Ctx }[]; /** villain phase: whoever holds the active counter when this starts */ counter?: true
			/** Protect Humanity: the ally the attack is turned on (others may still defend), and the card that did it */
			onAlly?: number
			labor?: number
			/** the attacked player can't play events until it is over (In Cold Blood) */
			mute?: true
			/** a hero or ally attacks you (Old Rivals) */
			friend?: true
			/** the card that made your hero the defender (Bamf!) */
			via?: number
			/** attacks a hero, schemes against an alter-ego: decided when it starts */
			auto?: boolean
			warned?: boolean
			said?: boolean
			opened?: boolean
			asked?: boolean
			prevented?: number | 'all'
			cap?: number
			removes?: boolean
			perBoost?: number
			/** its threat goes on this scheme instead of the main scheme */
			onto?: number
			/** 1 of its threat goes on this card instead (Stealth) */
			skim?: number
			/** its indirect damage has been divided */
			spread?: true
			/** boost cards just dealt, not announced yet (foeGiven), and the one announced now */
			fresh?: number[]
			given?: number
			/** the boost card being turned faceup (index), announced, and how it is cancelled */
			turn?: number
			peek?: boolean
			counted?: boolean
			/** what Ninja cards among the enemy's boost cards add to your DEF */
	heroDef?: number
	cancelBoost?: 'icons' | 'both' | 'card'
			/** for the whole attack: no boost icons or abilities / a player's hero has retaliate */
			noBoost?: true
			heroRetaliate?: { player: number; n: number }
			boostTotal?: number
			ends?: { if?: 'killed'; steps: Step[]; ctx: Ctx }[] }
	| { k: 'reveal'; area: number; player: number; uid: number; step: number; fromDeck: boolean; surge?: boolean; cancelled?: boolean }
	| { k: 'deal'; area: number }
	| { k: 'endRound'; step?: number }
	| { k: 'playerTurn'; area: number; player: number }
	| { k: 'discardDown'; player: number }
	| { k: 'checkState' }

export interface LogLine {
	t: string
	p?: number
}

export interface Game {
	mode: 'coop' | 'pvp'
	/** "At the end of the phase/round, …" effects waiting to happen */
	later?: { when: 'phase' | 'round' | 'turn'; steps: Step[]; ctx: Ctx }[]
	insts: Record<number, Inst>
	next: number
	players: Player[]
	areas: Area[]
	phase: 'setup' | 'player' | 'villain' | 'over'
	/** whose turn it is (player phase) */
	active: number
	/** competitive: which area's phase it is */
	phaseArea: number
	/** extra damage each Attack event deals this phase */
	eventDamage?: number
	round: number
	queue: Prompt[]
	jobs: Job[]
	log: LogLine[]
	rng: number
	/** cards just spent, waiting for "after you spend this card" */
	spent?: { card: number; player: number; paidFor?: number }[]
	/** cards played from hand this round; past: in an earlier phase ("Max 1 per phase", "the first ally played each round") */
	plays?: { player: number; code: string; area: number; past?: true }[]
	/** "Reduce the cost of the next Avenger ally you play this phase by 1" (no player: anybody's) */
	cheapNext?: { n: number; what: string; until: 'phase' | 'round' | 'turn'; area: number; player?: number; by: number }[]
	/** encounter cards revealed this round ("the first minion revealed each round"); past: in an earlier phase */
	shown?: { uid: number; player: number; area: number; past?: true }[]
	/** resources spent on the last card paid for */
	paid?: string
	/** how many of the last card's resources Sync Ratio generated */
	bySync?: number
	/** resources just generated (M.O.R.B.I.U.S.) */
	made?: { player: number; n: number }[]
	winner?: string
	/** last visible event for the UI (banner) */
	banner?: string
	/** a card the UI should show big for a moment (encounter reveals) */
	spotlight?: number
}

export type Intent =
	| { t: 'mulligan'; player: number; cards: number[] }
	/** cheaper: with Star-Lord's "What could go wrong?" */
	| { t: 'play'; player: number; uid: number; pay: number[]; target?: number; cheaper?: true }
	| { t: 'basic'; player: number; power: 'attack' | 'thwart' | 'recover'; target?: number }
	| { t: 'ally'; player: number; uid: number; power: 'attack' | 'thwart'; target?: number }
	| { t: 'ability'; player: number; uid: number; ab: number; pay?: number[]; target?: number }
	/** to: which side, for heroes with more than two (card code) */
	| { t: 'flip'; player: number; to?: string }
	| { t: 'endTurn'; player: number; discard?: number[] }
	| { t: 'answer'; player: number; value: number | number[] | null }
	| { t: 'tool'; player: number; uid: number; op: ToolOp }
	| { t: 'draw'; player: number }
	/** set exactly n of your hero's counters aside to spend as [wild] resources (Spider-Ham); 0 puts them all back */
	| { t: 'counters'; player: number; n: number }
	| { t: 'concede'; player: number }

export type ToolOp =
	| 'dmg+'
	| 'dmg-'
	| 'thr+'
	| 'thr-'
	| 'ctr+'
	| 'ctr-'
	| 'exhaust'
	| 'ready'
	| 'stun'
	| 'conf'
	| 'tough'
	| 'discard'
	| 'hand'
	| 'defeat'
	| /** put it into play, wherever it is */ 'enter'
	| /** shuffle it into your deck */ 'deck'
	| 'reveal'
