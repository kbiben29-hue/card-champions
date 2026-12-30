// Reads text that is simply always true (no "Action:" / "When …:" in front): who may play a card and how many, what it
// costs, what it generates, and stat bonuses. engine.ts follows it: standing() for conditions, tally() for "for each …",
// bonusOf() for stats, rulesProblem() for who may play it, costOf() / resourcesOf() for paying.
// A sentence that isn't understood completely comes back as null (or its unread half as `rest`) and stays a note.
import type { CardData } from '../data/data'
import type { Cost } from './text'

export type Stat = 'atk' | 'thw' | 'def' | 'hp' | 'sch' | 'hand' | 'rec' | 'ally'

/** Something that has to be true. "self" is the card with the text. */
export type Cond =
	| { k: 'form'; is: 'hero' | 'alter' }
	| { k: 'trait'; any: string[]; hero?: true }
	| { k: 'all'; trait: string; allies?: true }
	| { k: 'control'; what: string; n: number; anyone?: true }
	| { k: 'noAllies' }
	| { k: 'printedHp'; n: number }
	| { k: 'schemeWon' }
	| { k: 'selfWon' }
	| { k: 'inPlay'; name: string; not?: true }
	/** at least n of what tally() counts */
	| { k: 'count'; what: string; n: number }
	| { k: 'players'; n: number }
	| { k: 'healthy' }
	| { k: 'wonCard'; name: string }
	/** a two-sided card shows the side with this trait */
	| { k: 'shows'; name: string; trait: string }
	| { k: 'routed'; n: number }
	/** what this card is attached to */
	| { k: 'hostIs'; is: 'minion' | 'villain' | 'ally' | 'hero' | 'identity' }
	| { k: 'traitEnv'; trait: string }
	| { k: 'player'; names: string[] }
	| { k: 'left'; n: number }
	| { k: 'upgraded' }
	| { k: 'tough' }
	| { k: 'belowHalf' }
	| { k: 'engaged' }
	| { k: 'attacking'; trait?: string; not?: true; hosting?: string }
	| { k: 'defending'; hosting: string }
	| { k: 'thwartingThis' }
	| { k: 'undefended' }
	| { k: 'another'; trait: string }
	| { k: 'topCard'; res: string }
	| { k: 'on'; name: string; side: 'friendly' | 'enemy' }
	| { k: 'shares' }
	| { k: 'foeTrait'; trait: string }
	| { k: 'expert' }
	/** a minion / enemy / side scheme (with this trait) is in play; mine: engaged with you; other: not this card */
	| { k: 'present'; kind: 'minion' | 'enemy' | 'side scheme'; trait?: string; mine?: true; other?: true }
	| { k: 'alive'; name: string }
	| { k: 'isOn'; name: string; host: string }
	/** you: about your hero, on another card (Phased) */
	| { k: 'nowDefending'; you?: true }
	/** "you are in Dense mass form" (Vision, Shadowcat): massForm() in engine.ts */
	| { k: 'mass'; is: string }
	| { k: 'named'; name: string; trait: string }
	| { k: 'firstControls'; name: string }
	| { k: 'wonMinions'; trait: string; n: number }
	/** no threat on the main scheme */
	| { k: 'mainClear' }
	/** "unless …" */
	| { k: 'not'; c: Cond }

/** What a card can be kept from: things that happen to it … and things it does. `threat`: threat removed from it. */
export type Act = 'damage' | 'defeat' | 'ready' | 'leave' | 'discard' | 'stun' | 'conf' | 'cancel' | 'heal' | 'threat' | 'attacked' | 'upgrades' | 'playerCards' | 'attack' | 'thwart' | 'defend' | 'recover' | 'activate' | 'basicAttack' | 'attackEvent' | 'flip' | 'mass' | 'toAlter' | 'toHero'
/** Only when it comes from here. not: anybody but these identities; res: from cards without this printed icon */
export interface By { how?: 'thwart' | 'attack'; friendly?: true; playerCard?: true; upgradesOf?: string; not?: string[]; res?: string; you?: true; /** player cards of one of these identities / of any other player */ of?: string[]; other?: string[] }
export type Whom = Subject | { scheme: 'main' | 'side' | 'other' | 'otherSide' } | { support: string; mine?: true } | { playerCards: string } | { mass: true } | /** attachments on a hero or ally */ { onFriends: true } | /** enemies engaged with one of these identities, or (not) all the other enemies */ { engagedWith: string[]; not?: true }
/** what the attack / thwart / defense is aimed at */
export type At = 'self' | 'attached' | 'villain' | 'minion' | 'side' | { hosting: string }

export type Kind = 'minion' | 'enemy' | 'character' | 'friendly' | 'ally' | 'hero' | 'heroOrAlly' | 'identity' | 'villain'
export interface Each { kind: Kind; trait?: string; /** controlled by the player this card belongs to */ mine?: true; tough?: true; /** has a card with this name attached */ holds?: string; /** exactly this many hit points left */ left?: number }
/** hero: the player's identity; attached: what this card is attached to; self: this card; or everyone who fits; or a name */
export type Subject = 'hero' | 'attached' | 'villain' | 'self' | { each: Each } | { name: string } | { card: Some }
/** encounter cards wherever they are (also while they are being revealed) */
export interface Some { type?: string; trait?: string; name?: string; other?: true }

export interface Mod {
	stat: Stat
	n: number
	who: Subject
	perHero?: true
	/** × how many of these there are ("side scheme in play"), or × this number */
	per?: string
	/** the bonus can't be more than this */
	cap?: number
	/** the total can't be raised above this ("to a maximum hand size of 7") */
	total?: number
	if?: Cond[]
	/** "(+2 DEF instead if …)" */
	instead?: { n: number; if: Cond[] }
}

export type Rule =
	/** Play only if …; Max N per player / card it is on / round / phase; Requirement ([mental]) */
	| { k: 'only'; if: Cond }
	| { k: 'max'; n: number; per: 'player' | 'host' | 'round' | 'phase'; trait?: string }
	| { k: 'need'; r: string }
	/** "You cannot have more than 1 Shapeshift upgrade in play": on your identity, checked by rulesProblem() */
	| { k: 'cap'; n: number; trait: string }
	| { k: 'spendIn'; form: 'hero' | 'alter' }
	/** doesn't count against the ally limit / toward the hand size */
	| { k: 'free'; if?: Cond[] }
	| { k: 'light' }
	/** this card costs n more (or less) */
	| { k: 'price'; n: number; per?: string; if?: Cond[] }
	/** other cards cost n more (or less); `you`: only for the player this card belongs to */
	| { k: 'tax'; n: number; types?: string[]; trait?: string; from?: number; first?: true; you?: true; if?: Cond[] }
	| { k: 'double'; f?: string; trait?: string }
	| { k: 'confident' }
	| { k: 'wilds' }
	| { k: 'milledWildTwice' }
	/** counters on this card can be spent as [wild] resources */
	| { k: 'spendCtr' }
	/** only these resources can pay for it */
	| { k: 'onlyRes'; r: string }
	| { k: 'makes'; r: string; per: string; max: number }
	/** "As an additional cost to …" */
	| { k: 'toll'; on: 'attack' | 'basicAttack' | 'toHero' | 'flip' | 'target' | 'thwart'; who?: string; cost: Cost }
	| { k: 'confuseToPlay'; unless: string }
	/** an encounter card that finds nothing to attach to gains surge */
	| { k: 'surgeIfLoose' }
	/** "The first minion revealed each round gains surge"; mine: revealed by the player this card is engaged with */
	| { k: 'firstSurge'; what: string; per: 'round' | 'phase'; mine?: true }
	/** "Kang cannot take damage", "You cannot thwart while …": see banned() in engine.ts */
	| { k: 'no'; act: Act; who: Whom; by?: By; at?: At; if?: Cond[] }
	/** "cannot take more than 5 damage from a single attack" / "cannot have more than 6[per_hero] sustained damage" */
	| { k: 'most'; n: number; of: 'attack' | 'total'; perHero?: true; who: Whom; if?: Cond[] }
	| { k: 'allyMustDefend' }
	/** the scheme it is attached to needs n more threat for each acceleration token on it */
	| { k: 'raise'; n: number }
	/** other players can't use player card abilities during your turn */
	| { k: 'quiet' }
	/** each encounter card has n more boost icons */
	| { k: 'moreBoost'; n: number }
	/** "Your hero's basic thwart power can only remove threat from the scheme with the most threat" */
	| { k: 'thwartMost' }
	/** "Reduce the damage X takes from each attack by 1": n, or your hero's DEF. foe / card / ranged: not when the attacker (or the attack card) has this trait, or the attack is ranged */
	| { k: 'less'; n: number | 'def'; who: Whom; from: 'attack' | 'enemyAttack' | 'cons'; if?: Cond[]; foe?: string; card?: true; ranged?: true }
	/** "ignores the guard and patrol keywords and the crisis icon"; basic: only with basic powers */
	| { k: 'ignore'; what: Ignored[]; who: Whom; basic?: true; if?: Cond[] }
	/** "Treat X's printed text box as if it were blank" */
	| { k: 'blank'; who: Whom; if?: Cond[] }
	| { k: 'neverBlank' }
	/** "Treat attached ally as an Undead minion with a blank text box", "Take control of attached minion and treat it as a … ally" */
	| { k: 'turn'; into: 'ally' | 'minion'; trait?: string }
	/** each card in your hand has this printed resource / attached card has one more */
	| { k: 'allRes'; r: string }
	| { k: 'extraRes'; r: string }
	/** Restricted: counts as n cards / you may control n more (with this trait) */
	| { k: 'weighs'; n: number }
	| { k: 'moreRestricted'; n: number; trait?: string }
	/** doesn't count against the player side scheme limit */
	| { k: 'freeScheme' }
	/** says something the game does anyway */
	| { k: 'fine' }
	/** Magik: the top card of your deck lies faceup, and once per phase it is played as if from your hand (topShown() / asIfInHand() in engine.ts) */
	| { k: 'deckTop'; less?: number }
	/** any number of tough status cards, or at most n */
	| { k: 'toughs'; n?: number }
	/** "You take the first turn during the player phase" (Field Commander) */
	| { k: 'firstTurn' }
	/** this hero's own upgrades stay on minions at the end of the round */
	| { k: 'keepTemp'; trait?: string }
	/** "While X is engaged with you, you are confused": holdStatus() in engine.ts */
	| { k: 'afflict'; s: 'stun' | 'conf'; if?: Cond[] }
	/** "The first player gains control of …" */
	| { k: 'firstPlayers' }

export type Ignored = 'guard' | 'patrol' | 'cri' | 'retaliate'

/**
 * Keywords and traits handed out while a condition holds. "basic:piercing": on basic attacks only; "arrow:ranged": on attacks from
 * Arrow cards; "against:overkill" / "against:plus" / "against:blunt" (no piercing): attacks aimed at it; "lose:ranged"; "icon:acc" (haz, cri, amp).
 * per: × how many of these there are ("retaliate X"). copy: the printed keywords of the others who fit, or somebody's traits.
 */
export interface Grant { who: Subject; kw?: [string, number, boolean?][]; traits?: string[]; if?: Cond[]; per?: string; copy?: 'keywords' | 'envTraits' | 'yourTraits' }

export interface Constant { mods: Mod[]; rules: Rule[]; rest: string[] }

const low = (s: string) => s.toLowerCase().replace(/\[\[|\]\]/g, '')
/** "Guardian", "S.H.I.E.L.D." → like traitWords() in engine.ts */
export const plainTrait = (s: string) => low(s).replace(/[.’']/g, '').trim()
const traitList = (s: string) => s.split(/,\s*(?:or\s+)?|\s+or\s+/).map(plainTrait).filter(Boolean)
const PRONOUN = '(?:this card|this minion|this ally|he|she|it|they)'

/** A condition, with the card's own name already written as "this card". */
export function readCond(text: string): Cond | null {
	const t = low(text).replace(/\s+/g, ' ').replace(/\.$/, '').trim()
	let m: RegExpMatchArray | null
	if (/^(?:you are )?in hero form$/.test(t)) return { k: 'form', is: 'hero' }
	if (/^(?:you are )?in alter-ego form$/.test(t)) return { k: 'form', is: 'alter' }
	if (/^there is no threat here$/.test(t)) return { k: 'not', c: { k: 'count', what: 'threat on here', n: 1 } }
	if ((m = t.match(/^you are in (giant|tiny) hero form$/))) return { k: 'trait', any: [m[1]], hero: true }
	if ((m = t.match(/^(?:(?:your|attached) (?:identity|hero) has|you have) the (.+?)(?: trait)?$/))) return { k: 'trait', any: traitList(m[1]), ...(/^your hero/.test(t) ? { hero: true as const } : {}) }
	if ((m = t.match(/^your identity has at least (\d+) printed hit points$/))) return { k: 'printedHp', n: Number(m[1]) }
	if ((m = t.match(/^each of your (characters|allies) has the (.+) trait$/))) return { k: 'all', trait: plainTrait(m[2]), ...(m[1] === 'allies' ? { allies: true as const } : {}) }
	if (/^you do not control any allies$/.test(t)) return { k: 'noAllies' }
	if ((m = t.match(/^you control at least (\d+) (characters) with the (.+) trait$/))) return { k: 'control', what: `${plainTrait(m[3])} character`, n: Number(m[1]) }
	if ((m = t.match(/^(you control|any player controls) an? (.+)$/))) return { k: 'control', what: m[2].replace(/\./g, ''), n: 1, ...(m[1] === 'you control' ? {} : { anyone: true as const }) }
	if (/^there is a side scheme in the victory display$/.test(t)) return { k: 'schemeWon' }
	if (/^this card is in the victory display$/.test(t)) return { k: 'selfWon' }
	if ((m = t.match(/^(?:vision is|you are) in (dense|intangible|phased|solid|assault|stealth) (?:mass|suit) form$/))) return { k: 'mass', is: m[1] }
	if ((m = t.match(/^an? (\w+) environment is in play$/))) return { k: 'traitEnv', trait: m[1] }
	if ((m = t.match(/^you are the (.+) player$/))) return { k: 'player', names: m[1].split(/ or /) }
	if ((m = t.match(new RegExp(`^${PRONOUN} has (\\d+) or more remaining hit points$`)))) return { k: 'left', n: Number(m[1]) }
	if (/^an upgrade is attached to (?:them|him|her|it|this card)$/.test(t)) return { k: 'upgraded' }
	if (new RegExp(`^${PRONOUN} has (?:a )?tough status card$`).test(t)) return { k: 'tough' }
	if (/^your hero's remaining hit points are less than half your hero's starting hit points$/.test(t)) return { k: 'belowHalf' }
	if (new RegExp(`^${PRONOUN} is engaged with you$`).test(t)) return { k: 'engaged' }
	if (/^the attack is undefended$/.test(t)) return { k: 'undefended' }
	if ((m = t.match(/^(?:(?:this card|this minion|this villain|the enemy leader|he|she|it) is )?attacking(?: (.+))?$/))) {
		const what = m[1]
		if (!what || /^(you|an enemy)$/.test(what)) return { k: 'attacking' }
		let q = what.match(/^a character with the (.+) trait$/)
		if (q) return { k: 'attacking', trait: plainTrait(q[1]) }
		if ((q = what.match(/^a non-(\S+) character$/))) return { k: 'attacking', trait: plainTrait(q[1]), not: true }
		if ((q = what.match(/^the enemy with (.+) attached$/))) return { k: 'attacking', hosting: q[1].replace(/-/g, ' ') }
		return null
	}
	if ((m = t.match(/^defending against the enemy with (.+) attached$/))) return { k: 'defending', hosting: m[1].replace(/-/g, ' ') }
	if (/^making a basic thwart against this scheme$/.test(t)) return { k: 'thwartingThis' }
	if ((m = t.match(/^there is another (\w+) minion in play$/))) return { k: 'another', trait: m[1] }
	if ((m = t.match(/^the top card of your deck has an? \[(\w+)\] or \[(\w+)\] resource icon$/))) return { k: 'topCard', res: m[1][0] + m[2][0] }
	if ((m = t.match(/^(\w+) is attached to an? (friendly|enemy) character$/))) return { k: 'on', name: m[1], side: m[2] as 'enemy' }
	if (/^your hero shares a trait with this card$/.test(t)) return { k: 'shares' }
	if ((m = t.match(/^this (?:minion|card) is engaged with a player whose identity has the (.+) trait$/))) return { k: 'foeTrait', trait: plainTrait(m[1]) }
	if (/^there is more than 1 player on your team$/.test(t)) return { k: 'players', n: 2 }
	if (/^your hero's remaining hit points are equal to or greater than your hero's starting hit points$/.test(t)) return { k: 'healthy' }
	if ((m = t.match(new RegExp(`^${PRONOUN} has an? ([\\w-]+) attachment$`)))) return { k: 'count', what: `${m[1]} attachment on this card`, n: 1 }
	if ((m = t.match(/^the (?:amount|number) of (.+) is at least (\d+)$/))) {
		const what = readCount(m[1])
		return what ? { k: 'count', what, n: Number(m[2]) } : null
	}
	if ((m = t.match(/^there (?:is|are) exactly (\d+) villains? under routed$/))) return { k: 'routed', n: Number(m[1]) }
	if ((m = t.match(/^(?:this card is )?attached to an? (minion|villain|ally|hero|identity)$/))) return { k: 'hostIs', is: m[1] as 'minion' }
	if ((m = t.match(/^([a-z][\w' -]+) is on its (\w+) side$/))) return { k: 'shows', name: m[1], trait: m[2] }
	if (/^this card is in play$/.test(t)) return { k: 'players', n: 1 } // it is, while its text counts
	if (t === 'shadowcat is defending') return { k: 'nowDefending', you: true }
	if (new RegExp(`^${PRONOUN} is defending$`).test(t)) return { k: 'nowDefending' }
	if ((m = t.match(/^an? (?:([\w!.' -]+) )?(minion|enemy|side scheme) is in play$/))) return { k: 'present', kind: m[2] as 'minion', ...(m[1] ? { trait: plainTrait(m[1]) } : {}) }
	if ((m = t.match(/^you are engaged with (another|an?) (?:([\w-]+) )?minion$/))) return { k: 'present', kind: 'minion', mine: true, ...(m[1] === 'another' ? { other: true as const } : {}), ...(m[2] ? { trait: plainTrait(m[2]) } : {}) }
	if ((m = t.match(/^(.+) has any hit points remaining$/))) return { k: 'alive', name: m[1] }
	if ((m = t.match(/^the (power stone) is attached to (.+)$/))) return { k: 'isOn', name: m[1], host: m[2] }
	if ((m = t.match(/^the first player controls (.+)$/))) return { k: 'firstControls', name: m[1] }
	if ((m = t.match(/^there are at least (\d+)\s?\[per_hero\] (\w+) minions in the victory display$/))) return { k: 'wonMinions', n: Number(m[1]), trait: m[2] }
	if ((m = t.match(/^(hela) has the (\w+) trait$/))) return { k: 'named', name: m[1], trait: m[2] }
	if ((m = t.match(/^the (.+?)(?: side scheme)? is in play$/))) return { k: 'inPlay', name: m[1] }
	if (/^there is no threat on the main scheme$/.test(t)) return { k: 'mainClear' }
	// somebody by name
	if (/^(?:an?|any|another|each|every|no|one|the|there|that|this|your?) /.test(t)) return null
	if ((m = t.match(/^[a-z][\w' .-]+? is in (hero|alter-ego) form$/))) return { k: 'form', is: m[1] === 'hero' ? 'hero' : 'alter' }
	if ((m = t.match(/^([a-z][\w' .-]+?) is (not )?in play$/))) return { k: 'inPlay', name: m[1], ...(m[2] ? { not: true as const } : {}) }
	if ((m = t.match(/^([a-z][\w' .-]+?) is attached to (?!an? )(.+)$/))) return { k: 'isOn', name: m[1], host: m[2] }
	if ((m = t.match(/^([a-z][\w' .-]+?) is in the victory display$/))) return { k: 'wonCard', name: m[1] }
	return null
}

/** What can be counted ("for each …", "X is equal to …"); see tally() in engine.ts. */
const NAMED = "(?:him|her|it|here|this card|this scheme|your identity|[a-z][\\w' -]+)"
const COUNTS = [
	/^damage tokens? here$/,
	/^this card's remaining hit points$/,
	new RegExp(`^(?:[\\w-]+ )?counters? (?:here|on ${NAMED})$`),
	/^acceleration tokens? on the main scheme$/,
	/^obligations? in (?:play|your play area)$/,
	/^(?:[\w-]+ )?attachments? on (?:him|her|it|[a-z][\w' -]+)$/,
	/^side schemes? in (?:the )?(?:play|victory display)$/,
	/^\[\w+\] resources? attached to (?:him|her|it)$/,
	/^upgrades? attached to that enemy$/,
	/^other [\w-]+ attachments? it has$/,
	/^other ally you control$/,
	/^(?:[\w-]+ )?(?:card|character|ally|upgrade|support) you control$/,
	/^minion engaged with you$/,
	/^(?:confused|stunned) (?:enemy|characters) in play$/,
	/^threat on [a-z][\w' -]+$/,
	/^tough status cards? on [a-z][\w' -]+$/,
	/^facedown encounter cards? in front of you$/,
	/^\[crisis\], \[acceleration\], \[amplify\], and \[hazard\] in play$/,
	/^the main scheme's current stage number$/,
	/^the number of identity-specific cards in the engaged player's hand$/,
	/^the number of cards of the most common type in your hand$/,
	/^the total number of \[\w+\] resources on cards the engaged player controls$/,
	/^the highest thw value among characters in play$/,
	/^the printed cost of the highest-cost card you control$/,
	/^ironheart's version number$/,
	/^the highest (?:sch or thw|atk) among characters in play$/,
]
function readCount(text: string): string | null {
	const t = low(text).replace(/\s+/g, ' ').replace(/^equal to /, '').replace(/\.$/, '').trim()
	return !/\btucked\b|\bfacedown card/.test(t) && COUNTS.some((r) => r.test(t)) ? t : null
}

const STATS: Record<string, Stat> = { ATK: 'atk', THW: 'thw', DEF: 'def', SCH: 'sch', REC: 'rec' }
const ITEM = String.raw`[+−–-]\s?(?:\d+|X)(?:\s?\[per_hero\])? (?:ATK|THW|DEF|SCH|REC|hit points?|hand size)(?: points?)?`
const LIST = new RegExp(`^(${ITEM}(?:(?:, and |, | and )${ITEM})*)`)

/** Who gets it; `names`: names that are in the game. */
function readSubject(text: string, known: (name: string) => boolean, ident: boolean): Subject | null {
	const t = low(text).replace(/\s*\(including [^)]*\)/, '').trim()
	if (/^(?:you|your (?:hero|identity|alter-ego))$/.test(t)) return 'hero'
	if (/^attach(?:ed)? (?:character|ally|minion|villain|enemy|scheme|side scheme)$/.test(t)) return 'attached'
	if (/^the (?:villain|enemy leader)$/.test(t)) return 'villain'
	if (/^(?:this (?:card|minion|character|villain|ally|scheme|stage)|he|she|it)$/.test(t)) return ident ? 'hero' : 'self'
	let m = t.match(/^the (.+) villain$/)
	if (m) return { each: { kind: 'villain', trait: plainTrait(m[1]) } }
	if (/^each adaptoid$/.test(t)) return { each: { kind: 'minion', trait: 'adaptoid' } }
	if (/^each hero and ally in play$/.test(t)) return { each: { kind: 'heroOrAlly' } }
	if ((m = t.match(/^each (of your )?(?:facedown )?(?:([\w.'-]+(?: [\w.'-]+){0,2}) )??(friendly character|minion|enemy|character|ally|allies|hero|identity|player)( you control)?( in play)?( that engages you)?( with a tough status card)?( that has exactly (\d+) hit points? remaining)?$/))) {
		if (/ and$/.test(m[2] ?? '')) return null // "each ally and minion": two subjects
		const kind: Kind = m[3] === 'friendly character' ? 'friendly' : m[3] === 'allies' ? 'ally' : m[3] === 'player' ? 'identity' : (m[3] as Kind)
		return { each: { kind, ...(m[2] ? { trait: plainTrait(m[2]) } : {}), ...(m[1] || m[4] || m[6] ? { mine: true as const } : {}), ...(m[7] ? { tough: true as const } : {}), ...(m[9] ? { left: Number(m[9]) } : {}) } }
	}
	if (/^each other encounter card$/.test(t)) return { card: { other: true } }
	if ((m = t.match(/^each (?:(\S+) )?(attachment|obligation)$/))) return { card: { type: m[2], ...(m[1] ? { trait: plainTrait(m[1]) } : {}) } }
	if ((m = t.match(/^each copy of (.+)$/))) return known(m[1]) ? { card: { name: m[1] } } : null
	return known(t) ? { name: t } : null
}

const ASPECT = /^(aggression|justice|leadership|protection|basic)\b/
const TYPE: Record<string, string[]> = { card: [], 'player card': [], ally: ['ally'], allies: ['ally'], event: ['event'], upgrade: ['upgrade'], support: ['support'], 'ally and support': ['ally', 'support'] }
const DISCARD_1: Cost = { k: 'cards', act: 'discard', from: 'hand', what: [{ kind: 'card' }], n: 1, text: 'Discard 1 card from your hand' }

/** "each Guardian ally", "each event with a printed cost of 3 or more", "the first ally" */
function readWhat(text: string): Pick<Extract<Rule, { k: 'tax' }>, 'types' | 'trait' | 'from' | 'first'> | null {
	const m = low(text).match(/^(?:each|(the first)) (?:(\S+) )??(player card|ally and support|card|ally|event|upgrade|support)( with a printed cost of (\d+) or more)?$/)
	if (!m) return null
	return { ...(TYPE[m[3]].length ? { types: TYPE[m[3]] } : {}), ...(m[2] ? { trait: plainTrait(m[2]) } : {}), ...(m[5] ? { from: Number(m[5]) } : {}), ...(m[1] ? { first: true as const } : {}) }
}

const GRANTABLE = /^(guard|patrol|stalwart|steady|toughness|quickstrike|villainous|piercing|overkill|ranged|surge|vulnerable|assault|permanent|restricted|peril|(?:retaliate|incite|hinder) (?:\d+(?: ?\[per_hero\])?|x))$/
const ICON: Record<string, string> = { acceleration: 'acc', hazard: 'haz', crisis: 'cri', amplify: 'amp' }
const ATTACKS = /^(piercing|overkill|ranged)$/

/** Cuts "A gains x and his attacks gain y", "A and B gain x", "A gains x and cannot …" into sentences of their own. */
export function cutGrant(sentence: string): string[] | null {
	const s = sentence.replace(/\[star\]\s*/g, '').replace(/\s*\([^()]*\)\s*\.?$/, '').replace(/\s+/g, ' ').trim().replace(/\.$/, '')
	const cut = s.match(/^((?:(?:if|while) .+?|in expert mode), )?(.+)$/i)
	if (!cut) return null
	const [, lead = '', b] = cut
	const all = (...x: string[]) => x.map((y) => `${lead}${lead ? y : y[0].toUpperCase() + y.slice(1)}.`)
	let m: RegExpMatchArray | null
	if ((m = b.match(/^(.+ cannot be discarded) and (the first player gains control of .+)$/i))) return all(m[1], m[2])
	if ((m = b.match(/^(.+?) (gains? .+?) and (?:his|her|its) ((?:basic )?attacks? gains? .+)$/i))) return all(`${m[1]} ${m[2]}`, `${m[1]}'s ${m[3]}`)
	if ((m = b.match(/^(.+?) (gains? .+?) and attacks against them (.+)$/i))) return all(`${m[1]} ${m[2]}`, `attacks against ${m[1].toLowerCase()} ${m[3]}`)
	if ((m = b.match(/^(.+?) (gains? .+?),? and ((?:cannot|is considered|deals?|gets?) .+)$/i))) return all(`${m[1]} ${m[2]}`, `${m[1]} ${m[3]}`)
	if ((m = b.match(/^(.+? gains? .+?) and ([A-Z][\w' -]+ gets? .+)$/))) return all(m[1], m[2])
	// several subjects
	if ((m = b.match(/^each ([\w.-]+(?:, [\w.-]+)*),? and ([\w.-]+) ((?:character|minion|ally|enemy)(?: you control)?) (gains .+)$/i))) return all(...[...m[1].split(', '), m[2]].map((t) => `each ${t} ${m![3]} ${m![4]}`))
	if ((m = b.match(/^each (ally|minion|hero|enemy) and (ally|minion|hero|enemy) (gains .+)$/i))) return all(`each ${m[1]} ${m[3]}`, `each ${m[2]} ${m[3]}`)
	if ((m = b.match(/^([^,]+?) and ([^,]+?) gain (.+)$/)) && !/attacks/i.test(m[2])) return all(`${m[1]} gains ${m[3]}`, `${m[2]} gains ${m[3]}`)
	return null
}


/** "gains retaliate 1 and steady", "gains the Aerial trait", "'s attacks gain overkill and piercing"; `traits`: every trait in the game. */
export function readGrant(sentence: string, c: CardData, known: (name: string) => boolean, traits: (t: string) => boolean): Grant[] | null {
	const ident = c.t === 'hero' || c.t === 'alter_ego'
	let s = sentence.replace(/\[star\]\s*/g, '').replace(/\s*\([^()]*\)\s*\.?$/, '').replace(/\s+/g, ' ').trim().replace(/\.$/, '')
	s = s.replace(/^When (attached enemy) attacks, the attack gains /i, "$1's attacks gain ").replace(/^each enemy attack gains /i, "Each enemy's attacks gain ")
	if (!ident) {
		if (c.n.startsWith('The ')) s = s.replace(`the ${c.n.slice(4)}`, c.n)
		s = s.replace(new RegExp(`(?<![\\w'-])${c.n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'g'), 'this card')
	}
	const counts = s.match(/^counts as an? (\S+) attachment$/i)
	if (counts) return [{ who: 'self', traits: [plainTrait(counts[1])] }]
	const conds: Cond[] = []
	const expert = s.match(/^in expert mode, (.+)$/i)
	if (expert) {
		conds.push({ k: 'expert' })
		s = expert[1]
	}
	const pre = s.match(/^(?:if|while) (.+?), (.+)$/i)
	if (pre) {
		const q = readCond(pre[1].replace(/^(?:this card|he|she) is in (hero|alter-ego) form$/i, 'in $1 form'))
		if (!q) return null
		conds.push(q)
		s = pre[2]
		if (q.k === 'form' && c.f !== 'encounter') s = s.replace(/^(?:his|her) attacks/i, 'your attacks')
	}
	const under = conds.length ? { if: conds } : {}
	const off = s.match(/^this (?:card|scheme) loses the \[(\w+)\] icon$/i)
	if (off && ICON[off[1].toLowerCase()]) return [{ who: 'self', kw: [[`off:${ICON[off[1].toLowerCase()]}`, 1]], ...under }]
	let w: RegExpMatchArray | null
	if ((w = s.match(/^attacks against (attached \w+) (?:deal (\d+) additional damage)?(?: and )?(?:gain (overkill|piercing)|lose (piercing))?$/i)) && (w[2] || w[3] || w[4]))
		return [{ who: 'attached', kw: [...(w[2] ? [['against:plus', Number(w[2])]] : []), ...(w[3] ? [[`against:${w[3]}`, 1]] : []), ...(w[4] ? [['against:blunt', 1]] : [])] as [string, number][], ...under }]
	if (ident && (w = s.match(/^attacks against (.+?) lose piercing$/i)) && w[1] === c.n) return [{ who: 'self', kw: [['against:blunt', 1]], ...under }]
	if ((w = s.match(/^each of your (\S+) attacks gains? (piercing|overkill|ranged)$/i))) return [{ who: 'hero', kw: [[`${plainTrait(w[1])}:${w[2]}`, 1]], ...under }]
	if ((w = s.match(/^(.+?)['’]s attacks lose (piercing|overkill|ranged) and (gain .+)$/i))) {
		const q = readGrant(`${w[1]}'s attacks ${w[3]}`, c, known, traits)
		return q && [{ ...q[0], kw: [...q[0].kw!, [`lose:${w[2]}`, 1]], ...under }]
	}
	// Tigra: "Each minion with a copy of Hunted attached loses guard."
	if ((w = s.match(/^each minion with a copy of (.+?) attached loses (guard)$/i))) return [{ who: { each: { kind: 'minion', holds: w[1].toLowerCase() } }, kw: [[`lose:${w[2].toLowerCase()}`, 1]], ...under }]
	// somebody else's keywords or traits
	if ((w = s.match(/^(.+?) gains (the printed keywords of each other .+ minion|the trait of each environment in play|each trait on your identity)$/i))) {
		const who = readSubject(w[1], known, ident)
		return who && [{ who, copy: /^the printed/i.test(w[2]) ? 'keywords' : /^each/i.test(w[2]) ? 'yourTraits' : 'envTraits', ...under }]
	}
	let per: string | undefined
	if ((w = s.match(/^(.+ X), where X is (?:equal to )?(?:the number of )?(.+)$/))) {
		per = readCount(w[2]) ?? undefined
		if (!per) return null
		s = w[1]
	}
	s = s.replace(/ also gains /i, ' gains ').replace(/ gets (?=retaliate \d)/i, ' gains ')
	const m = s.match(/^(.+?)(?:('s|’s)? (basic )?attacks?)? (gains?) (.+)$/i)
	if (!m) return null
	const [, head, poss, basic, , list] = m
	const attacks = / attacks? gains? /i.test(s)
	const bare = head.toLowerCase()
	const who: Subject | null = attacks && /^(?:his|her|its)$/.test(bare) ? (ident ? 'hero' : 'self') : attacks && bare === 'your' ? 'hero' : attacks && !poss && !/^your hero$/.test(bare) ? null : readSubject(head.replace(/^your identity$/i, 'you'), known, ident)
	if (!who) return null
	const grant: Grant = { who, ...under, ...(per ? { per } : {}) }
	// "the Ice, Metal, Stone, and Wood traits" is one item
	const rest = list.replace(/\[\[|\]\]/g, '').replace(/\bthe (.+?) traits?\b/i, (_w, t: string) => {
		grant.traits = t.split(/,\s*(?:and\s+)?|\s+and\s+/).map(plainTrait).filter(Boolean)
		return ''
	})
	for (const item of rest.split(/,\s*(?:and\s+)?|\s*\band\b\s*/).map((w) => w.replace(/^gains\b/i, '').trim()).filter(Boolean)) {
		const w = item.toLowerCase()
		const icon = !attacks && w.match(/^(an?|the|\d+) \[?(acceleration|hazard|crisis|amplify)\]? icons?$/)
		if (icon) {
			;(grant.kw ??= []).push([`icon:${ICON[icon[2]]}`, Number(icon[1]) || 1])
		} else if (GRANTABLE.test(w)) {
			const [name, n] = w.split(/ (.*)/)
			if (attacks && !ATTACKS.test(name)) return null
			if ((n === 'x') !== !!per) return null
			;(grant.kw ??= []).push([(basic ? 'basic:' : '') + name, n && n !== 'x' ? parseInt(n) : 1, ...(n?.includes('per_hero') ? [true] : [])] as [string, number, boolean?])
		} else if (!attacks && traits(plainTrait(item))) (grant.traits ??= []).push(plainTrait(item))
		else return null
	}
	return grant.kw || grant.traits ? [grant] : null
}

/** Who may play it, costs and resources. */
function readRule(s: string): Rule[] | null {
	const t = low(s).replace(/\.$/, '').trim()
	let m: RegExpMatchArray | null
	if ((m = t.match(/^play only if (.+)$/))) {
		const c = readCond(m[1])
		return c && [{ k: 'only', if: c }]
	}
	if (/^(?:otherwise|if you cannot|if there are no minions in play|if no minion activated this way),? this card gains surge$/.test(t)) return [{ k: 'surgeIfLoose' }]
	if ((m = t.match(/^the first (.+?) (?:revealed each (round|phase)|the engaged player reveals each villain phase) gains surge$/))) return [{ k: 'firstSurge', what: m[1], per: m[2] === 'round' ? 'round' : 'phase', ...(m[2] ? {} : { mine: true as const }) }]
	// (only once it is free: checkState() skips it while it is attached to something)
	if (/^you take the first turn during the player phase$/.test(t)) return [{ k: 'firstTurn' }]
	if (/^each cyclops upgrade attached to a minion loses the temporary keyword$/.test(t)) return [{ k: 'keepTemp' }]
	if ((m = t.match(/^your (\S+) cards lose temporary$/))) return [{ k: 'keepTemp', trait: plainTrait(m[1]) }]
	if (/^(?:while this card is not attached to the main scheme, (?:he|she|it) gains: ["“])?the first player gains control of (?:this card|him|her|it)$/.test(t)) return [{ k: 'firstPlayers' }]
	if ((m = t.match(/^(?:max|limit) (\d+) per (player|ally|minion|enemy|character|identity|scheme|side scheme|encounter card|round|phase)$/))) return [{ k: 'max', n: Number(m[1]), per: m[2] === 'player' || m[2] === 'round' || m[2] === 'phase' ? m[2] : 'host' }]
	if ((m = t.match(/^you cannot have more than (\d+) (\S+) upgrades? in play$/))) return [{ k: 'cap', n: Number(m[1]), trait: plainTrait(m[2]) }]
	if ((m = t.match(/^max (\d+) (\S+) upgrades? per (?:ally|character)$/))) return [{ k: 'max', n: Number(m[1]), per: 'host', trait: plainTrait(m[2]) }]
	if ((m = t.match(/^max (\d+) (\S+) card per player$/))) return [{ k: 'max', n: Number(m[1]), per: 'player', trait: plainTrait(m[2]) }]
	if ((m = t.match(/^requirement \(((?:\[(?:energy|mental|physical|wild)\]\s*)+)\)/))) return [{ k: 'need', r: [...m[1].matchAll(/\[(\w)/g)].map((x) => x[1]).join('') }]
	if ((m = t.match(/^spend this card only in (hero|alter-ego) form$/))) return [{ k: 'spendIn', form: m[1] === 'hero' ? 'hero' : 'alter' }]
	if (/^this card does not count toward your hand size$/.test(t)) return [{ k: 'light' }]
	if ((m = t.match(/^increase the target threat value of attached scheme by (\d+) for each acceleration token on it$/))) return [{ k: 'raise', n: Number(m[1]) }]
	if ((m = t.match(/^increase the number of boost icons on each encounter card by (\d+)$/))) return [{ k: 'moreBoost', n: Number(m[1]) }]
	if (/^other players cannot resolve player card abilities during your turn$/.test(t)) return [{ k: 'quiet' }]
	if (/^(?:(?:this card|he|she|it) )?does not count against (?:your |the )?ally limit$/.test(t)) return [{ k: 'free' }]
	if (/^this scheme does not count against the player side scheme limit$/.test(t)) return [{ k: 'freeScheme' }]
	if ((m = t.match(/^counts as (\d+) restricted cards$/))) return [{ k: 'weighs', n: Number(m[1]) }]
	if ((m = t.match(/^you can control (\d+) additional (?:(\S+) )?upgrade that has the restricted keyword$/))) return [{ k: 'moreRestricted', n: Number(m[1]), ...(m[2] ? { trait: plainTrait(m[2]) } : {}) }]
	if (/^if there are \d+ or more secret counters here \(\d+ or more instead in expert mode\), flip this card$/.test(t)) return [{ k: 'fine' }] // envCounters()
	// costs
	if ((m = t.match(/^ignore this card['’]s resource cost if (.+)$/))) {
		const c = readCond(m[1])
		return c && [{ k: 'price', n: -99, if: [c] }]
	}
	if ((m = t.match(/^reduce the cost to play this (?:card|event|ally|upgrade|support) by (\d+|x)(?: (if|for each) (.+)|, where x is (.+))?$/))) {
		const c = m[2] === 'if' ? readCond(m[3]) : undefined
		const per = m[2] === 'for each' ? readCount(m[3]) : m[4] ? readCount(m[4]) : undefined
		if (c === null || per === null || (m[1] === 'x' && !per)) return null
		return [{ k: 'price', n: m[1] === 'x' ? -1 : -Number(m[1]), ...(per ? { per } : {}), ...(c ? { if: [c] } : {}) }]
	}
	if ((m = t.match(/^increase the cost to play this card by (\d+) for each (.+)$/))) {
		const per = readCount(m[2])
		return per ? [{ k: 'price', n: Number(m[1]), per }] : null
	}
	if (/^each card you play costs 1 additional resource$/.test(t)) return [{ k: 'tax', n: 1, you: true }]
	if ((m = t.match(/^(reduce|increase) the (?:resource )?cost (?:to play|of) (.+?)( you play| played)?( each round)? by (\d+)$/))) {
		const w = readWhat(m[2])
		if (!w || !!w.first !== !!m[4]) return null
		return [{ k: 'tax', n: (m[1] === 'reduce' ? -1 : 1) * Number(m[5]), ...w, ...(m[3] ? { you: true as const } : {}) }]
	}
	if ((m = t.match(/^each of your (\S+) allies costs (\d+) fewer resources? to play$/))) return [{ k: 'tax', n: -Number(m[2]), types: ['ally'], trait: plainTrait(m[1]), you: true }]
	// resources
	if ((m = t.match(/^double the number of resources this card generates (?:while|when) paying for an? (\S+)(?: \(gray\))? card$/))) return [ASPECT.test(m[1]) ? { k: 'double', f: m[1] } : { k: 'double', trait: plainTrait(m[1]) }]
	if ((m = t.match(/^you can only spend \[(\w)\w+\] resources to pay for this card$/))) return [{ k: 'onlyRes', r: m[1] }]
	if (/^double the number of \[wild\] resources generated while paying for this card$/.test(t)) return [{ k: 'wilds' }]
	if (/^each \S+ counter on .+ can be spent as if it were a \[wild\] resource$/.test(t)) return [{ k: 'spendCtr' }]
	if (/^when counting resources on cards discarded from the top of the deck, count each printed \[wild\] icon twice$/.test(t)) return [{ k: 'milledWildTwice' }]
	if (/^double the number of resources this card generates if your identity has sustained less than 5 damage \(triple the resources instead if you have sustained no damage\)$/.test(t)) return [{ k: 'confident' }]
	if ((m = t.match(/^this card generates (?:a |1 additional )?\[(\w+)\](?: resource)? for each (.+?) \(to a maximum of (\d+)(?: additional resources)?\)$/))) {
		const per = readCount(m[2])
		return per ? [{ k: 'makes', r: m[1][0], per, max: Number(m[3]) }] : null
	}
	// additional costs
	if ((m = t.match(/^as an additional cost to thwart this scheme, you must spend an? \[(energy|mental|physical)\] resource$/))) return [{ k: 'toll', on: 'thwart', cost: { k: 'res', n: 1, r: m[1][0] } }]
	if ((m = t.match(/^as an additional cost to attack (.+?), you must discard 1 card from your hand$/))) return [{ k: 'toll', on: 'target', who: m[1], cost: DISCARD_1 }]
	if (/^as an additional cost to change forms, discard 1 card from your hand$/.test(t)) return [{ k: 'toll', on: 'flip', cost: DISCARD_1 }]
	if (/^as an additional cost for this card to attack, you must discard 1 card from your hand$/.test(t)) return [{ k: 'toll', on: 'attack', cost: DISCARD_1 }]
	if (/^as an additional cost for each hero to make a basic attack, that hero must spend 1 of any resource$/.test(t)) return [{ k: 'toll', on: 'basicAttack', cost: { k: 'res', n: 1 } }]
	if (/^as an additional cost to change to hero form during your turn, you must spend 2 resources of the same type$/.test(t)) return [{ k: 'toll', on: 'toHero', cost: { k: 'res', n: 2, how: 'same' } }]
	if ((m = t.match(/^as an additional cost to play this card, if you do not have the (\S+) trait, confuse your identity$/))) return [{ k: 'confuseToPlay', unless: plainTrait(m[1]) }]
	return null
}

/** Who "cannot": like readSubject(), and the players. */
function readWhom(text: string, known: (name: string) => boolean, ident: boolean): { who: Whom; by?: By } | null {
	const t = low(text).trim()
	if (/^(?:you|the engaged player|attached identity)$/.test(t)) return { who: t === 'attached identity' ? 'attached' : 'hero' }
	if (/^(?:players|heroes and allies|characters|each character)$/.test(t)) return { who: { each: { kind: 'friendly' } } }
	if (t === 'kang') return { who: 'villain' } // every Kang
	if (/^allies$/.test(t)) return { who: { each: { kind: 'ally' } } }
	if (/^allies you control$/.test(t)) return { who: { each: { kind: 'ally', mine: true } } }
	if (/^treacheries$/.test(t)) return { who: { card: { type: 'treachery' } } }
	if (/^supports you control$/.test(t)) return { who: { support: '', mine: true } }
	const m = t.match(/^(daily bugle) supports$/)
	if (m) return { who: { support: m[1] } }
	const named = t.match(/^each (serpent society) minion$/)
	if (named) return { who: { each: { kind: 'minion', trait: named[1] } } }
	const who = readSubject(text, known, ident)
	return who && { who }
}
/** Which scheme "threat cannot be removed from". */
function readScheme(text: string, known: (name: string) => boolean): Whom | null {
	const t = low(text).trim()
	if (/^this (?:card|scheme|side scheme)$/.test(t)) return 'self'
	if (/^atta(?:ch|ck)ed scheme$/.test(t)) return 'attached'
	if (t === 'the main scheme') return { scheme: 'main' }
	if (t === 'other schemes') return { scheme: 'other' }
	if (t === 'other side schemes') return { scheme: 'otherSide' }
	const n = t.replace(/^the (.+) side scheme$/, '$1')
	return known(n) ? { name: n } : null
}
const people = (s: string) => low(s).split(/ or /).map((x) => x.trim())
type Ban = Pick<Extract<Rule, { k: 'no' }>, 'act' | 'by' | 'at'>
function readAct(text: string): Ban[] | null {
	const t = low(text).trim()
	const PLAIN: Record<string, Act[]> = {
		'take damage': ['damage'], 'take any damage': ['damage'], 'be dealt damage': ['damage'], 'be defeated': ['defeat'], ready: ['ready'], 'leave play': ['leave'], 'be discarded': ['discard'],
		'be stunned': ['stun'], 'be confused': ['conf'], 'be canceled': ['cancel'], 'have upgrades attached': ['upgrades'], 'have player cards attached': ['playerCards'], 'be attacked': ['attacked'],
		attack: ['attack'], thwart: ['thwart'], defend: ['defend'], recover: ['recover'], activate: ['activate'], 'make basic attacks': ['basicAttack'], 'play attack events': ['attackEvent'],
		'change form': ['flip'], 'change mass form': ['mass'], 'change energy forms': ['mass'], 'change to alter-ego form': ['toAlter'], 'change to hero form': ['toHero'], 'change from hero form to alter-ego form': ['toAlter'],
	}
	if (PLAIN[t]) return PLAIN[t].map((act) => ({ act }))
	let m: RegExpMatchArray | null
	if ((m = t.match(/^take damage from (.+) upgrades$/))) return [{ act: 'damage', by: { upgradesOf: plainTrait(m[1]) } }]
	if (/^take damage from player cards$/.test(t)) return [{ act: 'damage', by: { playerCard: true } }]
	if ((m = t.match(/^take damage except from (\w+)['’]s attacks$/))) return [{ act: 'damage', by: { not: [m[1]], how: 'attack' } }]
	if ((m = t.match(/^attack the enemy with (.+) attached$/))) return [{ act: 'attack', at: { hosting: m[1].replace(/-/g, ' ') } }]
	if (/^be healed by player card effects$/.test(t)) return [{ act: 'heal', by: { playerCard: true } }]
	if (/^be readied by player card effects$/.test(t)) return [{ act: 'ready', by: { playerCard: true } }]
	if ((m = t.match(/^(attack|thwart) (this card|this scheme|side schemes|minions|the villain)$/))) return [{ act: m[1] as Act, at: /^this/.test(m[2]) ? 'self' : m[2] === 'minions' ? 'minion' : m[2] === 'the villain' ? 'villain' : 'side' }]
	if ((m = t.match(/^defend against (his|her|its|this card['’]s|the villain['’]s|attached villain['’]s) attacks$/))) return [{ act: 'defend', at: /^the/.test(m[1]) ? 'villain' : /^attached/.test(m[1]) ? 'attached' : 'self' }]
	return null
}
/** "X cannot …", "Threat cannot be removed from …", "… can only …", "… must …". */
function readBan(sentence: string, known: (name: string) => boolean, ident: boolean, conds: Cond[]): Rule[] | null {
	let s = sentence.replace(/\s*\([^()]*\)\s*\.?$/, '').replace(/\[\[|\]\]/g, '').replace(/\.$/, '').trim()
	if (/^If you cannot, attach to the villain$/i.test(s) || /^this card['’]s printed text box cannot be treated as if it were blank$/i.test(s)) return [{ k: /blank$/i.test(s) ? 'neverBlank' : 'fine' }] // attachHost()
	if (/^the engaged player must defend against this card['’]s attacks with an ally they control, if able$/i.test(s)) return [{ k: 'allyMustDefend' }]
	if (/^players cannot discard attachments that are attached to friendly characters$/i.test(s)) return [{ k: 'no', act: 'discard', who: { onFriends: true } }]
	if (/^your hero['’]s basic thwart power can only remove threat from the scheme with the most threat$/i.test(s)) return [{ k: 'thwartMost' }]
	const all = [...conds]
	let m = s.match(/^in expert mode, (.+)$/i)
	if (m) {
		all.push({ k: 'expert' })
		s = m[1]
	}
	if ((m = s.match(/^(.+? (?:cannot|can only) .+?) (while|unless) (.+)$/i))) {
		const c = readCond(m[3])
		if (!c) return null
		all.push(m[2].toLowerCase() === 'while' ? c : { k: 'not', c })
		s = m[1]
	}
	const under = all.length ? { if: all } : {}
	const no = (b: Ban, who: Whom): Rule => ({ k: 'no', ...b, who, ...under })
	if ((m = s.match(/^this card can only take damage from cards with a printed \[(\w)\w+\] resource$/i) ?? s.match(/^this minion can only take damage from cards with a printed \[(\w)\w+\] resource$/i))) return [no({ act: 'damage', by: { res: m[1] } }, 'self')]
	if ((m = s.match(/^threat cannot be removed from (.+?)(?: (by thwarting|by heroes or allies)| except by (\w+)['’]s thwarts| except by (.+))?$/i))) {
		const who = readScheme(m[1], known)
		return who && [no({ act: 'threat', ...(m[2] ? { by: /thwart/.test(m[2]) ? { how: 'thwart' as const } : { friendly: true as const } } : m[3] ? { by: { not: [m[3].toLowerCase()], how: 'thwart' as const } } : m[4] ? { by: { not: people(m[4]) } } : {}) }, who)]
	}
	// Back to the Future: the Cable player and everybody else are kept apart
	const cable = ['cable', 'nathan summers']
	if (/^the cable player cannot remove threat from schemes other than (?:back to the future|this (?:card|side scheme|scheme))$/i.test(s)) return [no({ act: 'threat', by: { of: cable } }, { scheme: 'other' })]
	if (/^other players cannot remove threat from (?:back to the future|this (?:card|side scheme|scheme))$/i.test(s)) return [no({ act: 'threat', by: { other: cable } }, 'self')]
	if (/^the cable player cannot damage enemies not engaged with them$/i.test(s)) return [no({ act: 'damage', by: { of: cable } }, { engagedWith: cable, not: true })]
	if (/^other players cannot damage minions engaged with the cable player$/i.test(s)) return [no({ act: 'damage', by: { other: cable } }, { engagedWith: cable })]
	if ((m = s.match(/^(?:players|characters) other than (\w+) cannot remove threat from (.+)$/i))) {
		const who = readScheme(m[2], known)
		return who && [no({ act: 'threat', by: { not: people(m[1]) } }, who)]
	}
	if ((m = s.match(/^you cannot deal damage to (.+)$/i)) && known(low(m[1]))) return [no({ act: 'damage', by: { you: true } }, { name: low(m[1]) })]
	if ((m = s.match(/^(.+?) cannot (?:take more than (\d+) damage from (?:a single|each) attack|have more than (\d+)(\[per_hero\])? sustained damage)$/i))) {
		const w = readWhom(m[1], known, ident)
		return w && [{ k: 'most', n: Number(m[2] ?? m[3]), of: m[2] ? 'attack' : 'total', ...(m[4] ? { perHero: true as const } : {}), who: w.who, ...under }]
	}
	if (!(m = s.match(/^(.+?) cannot (.+)$/i))) return null
	const w = readWhom(m[1], known, ident)
	if (!w) return null
	if (w.who === 'self' && all.some((q) => q.k === 'nowDefending' && q.you)) w.who = 'hero'
	const out: Rule[] = []
	for (const part of m[2].split(/ and cannot | or (?=[a-z])|, (?:or )?/i).map((x) => x.replace(/^or /, '').trim()).filter(Boolean)) {
		const a = readAct(part)
		if (!a) return null
		out.push(...a.map((b) => no(b, w.who)))
	}
	return out
}

/** Damage reduction, "ignores …", "treat … as …": the text behind any "While …, ". */
function readTreat(sentence: string, c: CardData, known: (name: string) => boolean, conds: Cond[]): Constant | null {
	const ident = c.t === 'hero' || c.t === 'alter_ego'
	const t = low(sentence).replace(/’/g, "'").replace(/\s*\((?:except for traits|\[crisis\]|\[wild\]|thw)\)/g, '').replace(/\s+\)?\s*\.?$|\.$/, '').replace(/\s+/g, ' ').trim()
	const under = conds.length ? { if: conds } : {}
	const one = (...rules: Rule[]): Constant => ({ mods: [], rules, rest: [] })
	const named = conds.find((q): q is Extract<Cond, { k: 'isOn' }> => q.k === 'isOn')
	const whom = (w: string): Whom | null => {
		if (/^(?:he|she|his|her)$/.test(w) && named) return { name: named.name }
		if (/^(?:he|she)$/.test(w) && /^(upgrade|support|event)$/.test(c.t)) return 'hero' // "While Nebula is in hero form, … she takes"
		return readSubject(w, known, ident) ?? readSubject(w.replace(/^the /, ''), known, ident)
	}
	let m: RegExpMatchArray | null
	if ((m = t.match(/^reduce (?:the amount of |the |all )(consequential )?damage (.+?) takes?( from each (enemy )?attack)? by (\d+|your hero's def)(?: unless (.+))?$/)) && !!m[1] !== !!m[3]) {
		const who = whom(m[2])
		const no = m[6]?.match(/^the attacker( or attack)? has the (\S+) trait(, or the attack has ranged)?$/)
		if (!who || (m[6] && !no)) return null
		return one({ k: 'less', n: /^\d/.test(m[5]) ? Number(m[5]) : 'def', who, from: m[1] ? 'cons' : m[4] ? 'enemyAttack' : 'attack', ...under, ...(no ? { foe: plainTrait(no[2]) } : {}), ...(no?.[1] ? { card: true as const } : {}), ...(no?.[3] ? { ranged: true as const } : {}) })
	}
	if ((m = t.match(/^increase the amount of damage attached enemy takes from each attack by (\d+)$/))) return one({ k: 'less', n: -Number(m[1]), who: 'attached', from: 'attack', ...under })
	if ((m = t.match(/^when (.+?) uses (?:his|her|its) basic thw, ignore (.+)$/) ?? t.match(/^(.+?)('s basic thwarts)? ignores? (.+)$/))) {
		const basic = /^when /.test(t) || !!m[2]
		let list = m[m.length - 1]
		const w = list.match(/^(.+?) while (.+)$/)
		const q = w && readCond(w[2])
		if (w && !q) return null
		if (w) list = w[1]
		const what = (['guard', 'patrol', 'crisis', 'retaliate'] as const).filter((k) => new RegExp(`\\b${k}\\b`).test(list)).map((k): Ignored => (k === 'crisis' ? 'cri' : k))
		const who = whom(m[1])
		if (!who || !what.length || list.replace(/\b(the|any|and|keywords?|icons?|in play|guard|patrol|crisis|retaliate)\b|[,()\s]/g, '')) return null
		const all = [...conds, ...(q ? [q] : [])]
		return one({ k: 'ignore', what, who, ...(basic ? { basic: true as const } : {}), ...(all.length ? { if: all } : {}) })
	}
	if ((m = t.match(/^treat attached ally as an? (?:(.+) )?minion with a blank text box$/))) return one({ k: 'turn', into: 'minion', ...(m[1] ? { trait: m[1] } : {}) })
	if ((m = t.match(/^take control of attached minion and treat it as an? (?:(.+) )?ally with a blank text box$/))) return one({ k: 'turn', into: 'ally', ...(m[1] ? { trait: m[1] } : {}) })
	// face() in engine.ts does this for cards that are treated as something else
	if (/^attach(?:ed)? minion'?s sch is equal to its (?:printed|base) thw and it does not take consequential damage$/.test(t) || /^its thw is equal to its printed sch and it takes 1 consequential damage after it thwarts or attacks$/.test(t)) return one({ k: 'fine' })
	if ((m = t.match(/^treat (?:the printed text box of (.+?)|(.+?)(?:'s)? (?:printed )?text box) as (?:if it were )?blank(?:, except for keywords)?$/))) {
		const w = m[1] ?? m[2]
		let q: RegExpMatchArray | null
		if (w === 'your mass form upgrade') return one({ k: 'blank', who: { mass: true }, ...under })
		if ((q = w.match(/^each (\S+) player card$/))) return one({ k: 'blank', who: { playerCards: q[1] }, ...under })
		if (/^each \S+ support( and each \S+ support)*$/.test(w)) return one(...[...w.matchAll(/each (\S+) support/g)].map((x): Rule => ({ k: 'blank', who: { support: x[1] }, ...under })))
		const who = w === 'its' ? 'attached' : whom(w)
		return who && one({ k: 'blank', who, ...under })
	}
	if ((m = t.match(/^treat the printed resource of each card in your hand as if it were \[(\w)\w+\]$/))) return one({ k: 'allRes', r: m[1] })
	if ((m = t.match(/^attached ally is considered to have an? \w+(?: \[(\w)\w+\])? resource icon in addition to its printed resource icon$/))) return one({ k: 'extraRes', r: m[1] ?? 'w' })
	if ((m = t.match(/^this attachment gives \+(\d+) (atk|sch) instead$/))) return { mods: [{ stat: m[2] as Stat, n: Number(m[1]) - (c[m[2] as 'atk'] ?? 0), who: 'attached', ...under }], rules: [], rest: [] }
	return null
}

/** One sentence. null: not understood at all. */
export function readConstant(sentence: string, c: CardData, known: (name: string) => boolean): Constant | null {
	const ident = c.t === 'hero' || c.t === 'alter_ego'
	let s = sentence.replace(/^\[star\]\s*/, '').replace(/^["“]|["”]$/g, '').replace(/\s+/g, ' ').replace(/ \./g, '.').trim()
	if (!ident) {
		if (c.n.startsWith('The ')) s = s.replace(`the ${c.n.slice(4)}`, c.n)
		const esc = c.n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
		s = s.replace(new RegExp(`(?<![\\w'-])${esc}(?![\\w-])`, 'g'), 'this card').replace(/^Attach minion/, 'Attached minion')
	}
	// "Living Legend — Reduce …"
	s = s.replace(/^[A-Z][\w' !-]{1,30} [—-] (?=[A-Z])/, '')
	const out: Constant = { mods: [], rules: [], rest: [] }
	// Photographic Reflexes: asIfInHand(), costOf() and spend() in engine.ts
	if (/you can discard this card from your hand to play an event tucked under Echo|^Reduce the cost to play that event by 2\.?$|^You cannot trigger Echo's "Watch and Learn" ability for that event\.?$/i.test(s)) return { ...out, rules: [{ k: 'fine' }] }
	// printed "X" (-1 in the data) in the stat box: "X is equal to Titania's remaining hit points."
	const px = (c.t === 'minion' || c.t === 'ally') && s.match(/^X is equal to (?:the number of )?(.+)$/)
	const count = px && readCount(px[1])
	if (count) return { ...out, mods: (['atk', 'thw', 'sch', 'def'] as const).filter((q) => c[q] === -1).map((stat) => ({ stat, n: 1, who: 'self', per: count })) }
	// Purple Man borrows the best numbers on the table
	const borrow = s.match(/^(?:\[star\] )?(?:.+'s|His) (SCH|ATK) is equal to (the highest (?:SCH or THW|ATK) among characters in play)\.?$/i)
	const best = borrow && readCount(borrow[2])
	if (borrow && best) return { ...out, mods: [{ stat: STATS[borrow[1].toUpperCase()], n: 1, who: 'self', per: best }] }
	const whole = readRule(s)
	if (whole) return { ...out, rules: whole }
	// "… for each Defender character you control (to a maximum of 4) and can be spent for another player …"
	const spent = s.match(/^(This card generates .+\)) and (can be spent .+)$/i)
	const gen = spent && readRule(spent[1])
	if (spent && gen) return { ...out, rules: gen, rest: [`This card ${spent[2]}`] }

	if (/\bcannot\b|\bcan only\b|\bmust defend\b/i.test(s) && !/^(?:if|while) (?!you cannot)/i.test(s)) {
		const bans = readBan(s.replace(/^Cannot have upgrades/, 'This card cannot have upgrades'), known, ident, [])
		// "He cannot take damage …" on a main scheme is about the villain
		if (c.t === 'main_scheme') for (const r of bans ?? []) if (r.k === 'no' && r.act === 'damage' && r.who === 'self') r.who = 'villain'
		if (bans) return { ...out, rules: bans }
	}
	if (/^play with the top card of your deck faceup\.?$/i.test(s)) return { ...out, rules: [{ k: 'deckTop' }] }
	const top = s.match(/^once per phase, you may play the top card of your deck as if it (?:was|were) in your hand, reducing its resource cost by (\d+)\.?$/i)
	if (top) return { ...out, rules: [{ k: 'deckTop', less: Number(top[1]) }] }
	if (/^events attached to this card may be played as if they were in your hand\.?$/i.test(s)) return { ...out, rules: [{ k: 'fine' }] } // asIfInHand() in engine.ts
	if (/ can have any number of tough status cards\.?$/i.test(s)) return { ...out, rules: [{ k: 'toughs' }] } // setStatus() in engine.ts
	const extra = s.match(/ can have (\d+) additional tough status cards?\.?$/i)
	if (extra) return { ...out, rules: [{ k: 'toughs', n: 1 + Number(extra[1]) }] }
	if (/^(?:mass|suit) form\.?$/i.test(s)) return { ...out, rules: [{ k: 'fine' }] } // massOf() in engine.ts
	const sick = s.match(/^while (.+?) is (engaged with you|attached to your identity), you are (confused|stunned)\.?$/i)
	if (sick && (known(low(sick[1])) || low(sick[1]) === 'this card')) return { ...out, rules: [{ k: 'afflict', s: /^c/i.test(sick[3]) ? 'conf' : 'stun', ...(/^e/i.test(sick[2]) ? { if: [{ k: 'engaged' as const }] } : {}) }] }
	// "While …, " / "If …, " in front
	const conds: Cond[] = []
	let lead = ''
	const pre = s.match(/^(?:if|while) (.+?), (.+)$/i)
	if (pre) {
		const q = readCond(pre[1])
		if (!q) return null
		conds.push(q)
		lead = `${s.slice(0, s.length - pre[2].length)}`
		s = pre[2]
	}
	const treat = readTreat(s, c, known, conds)
	if (treat) return treat
	s = s.replace(/\.$/, '').replace(/\+1 to each of (?:its|your) basic powers/, '+1 THW, +1 ATK, +1 DEF, +1 REC')
	const bans = /\bcannot\b/i.test(s) && !/does not count/i.test(s) ? readBan(s, known, ident, conds) : null
	if (bans) return { ...out, rules: bans }
	const under = conds.length ? { if: conds } : {}
	const free = s.match(/^((?:this card|he|she|it) does not count against (?:your|the) ally limit) and (cannot .+)$/i)
	if (free) return { ...out, rules: [{ k: 'free', ...under }], rest: [`${lead}This card ${free[2]}.`] }
	const limited = s.match(/^(.+?) and (does not count against (?:your|the) ally limit)$/i)
	if (limited) {
		out.rules.push({ k: 'free', ...under })
		s = limited[1]
	}
	const tax = readRule(s)
	if (tax) return tax.every((r) => r.k === 'tax' || r.k === 'free') ? { ...out, rules: [...out.rules, ...tax.map((r) => ({ ...r, ...under }) as Rule)] } : null
	let m: RegExpMatchArray | null
	if ((m = s.match(/^(increase|reduce) your ally limit by (\d+)$/i))) return { ...out, mods: [{ stat: 'ally', n: (/^i/i.test(m[1]) ? 1 : -1) * Number(m[2]), who: 'hero', ...under }] }
	if ((m = s.match(/^your hand size is reduced by (\d+)$/i))) return { ...out, mods: [{ stat: 'hand', n: -Number(m[1]), who: 'hero', ...under }] }

	let subject = ''
	// "You get +3 hit points and your hero gets +1 DEF"
	for (const part of s.split(/ and (?=(?:your hero|[A-Z][\w'-]+) gets [+−–-])/)) {
		const v = part.match(/^(.+?) (gets?|gains) (?=[+−–-]\s?(?:\d|X))/)
		if (!v) {
			out.rest.push(`${lead}${part}.`)
			continue
		}
		let head = v[1]
		// "gains the Tiny trait and gets +1 ATK", "gains piercing, and gets …"
		const both = head.match(/^(.+?) (gains? .+?),? and$/)
		if (both) {
			out.rest.push(`${lead}${both[1]} ${both[2]}.`)
			head = both[1]
		}
		// "the top card … , Magik": only real subjects
		subject = head
		const who = readSubject(head, known, ident)
		if (!who) return null
		let tail = part.slice(v[0].length)
		const l = tail.match(LIST)
		if (!l) return null
		tail = tail.slice(l[1].length).trim()
		const here = [...conds]
		let instead: Mod['instead']
		let per: string | undefined
		let cap: number | undefined
		let total: number | undefined
		let x = false
		let guard = 0
		while (tail && guard++ < 6) {
			let q: RegExpMatchArray | null
			if ((q = tail.match(/^\(to a maximum hand size of (\d+)\)/))) total = Number(q[1])
			else if ((q = tail.match(/^\(to a maximum of \+(\d+) [^)]*\)/))) cap = Number(q[1])
			else if ((q = tail.match(/^\(([+-]\d+) \w+ instead (?:if|while) ([^)]+)\)/))) {
				const i = readCond(q[2])
				if (!i) return null
				instead = { n: Number(q[1]), if: [i] }
			} else if ((q = tail.match(/^for each (.+?)(?= \(to a maximum|$)/))) {
				const n = readCount(q[1])
				if (!n) return null
				per = n
			} else if ((q = tail.match(/^,? ?where X is (?:equal to )?(.+)$/))) {
				const n = readCount(q[1])
				if (!n) return null
				per = n
				x = true
			} else if ((q = tail.match(/^(?:while|if) (.+?)(?= \([+-]|$)|^(?:while )(attacking)(?= |$)/)) && readCond(q[1] ?? q[2])) here.push(readCond(q[1] ?? q[2])!)
			else if ((q = tail.match(/^(?:,? ?and |, (?=gains ))(.+)$/))) {
				// "… and ignores the retaliate keyword while attacking a non-AERIAL character": both halves wait for that
				const w = q[1].match(/^ignores .+ while (.+)$/)
				const both = w && readCond(w[1])
				if (w && !both) return null
				if (both) here.push(both)
				// the other half: keywords and traits, "takes +1 consequential damage"…
				out.rest.push(`${lead}${/^(?:gains?|takes|is|ignores|engages|does|cannot) /.test(q[1]) ? `${subject} ` : ''}${q[1].replace(/^(?:his|her|its|their) (?=(?:basic )?attacks? )/, `${subject}'s `)}.`)
			} else return null
			tail = tail.slice(q[0].length).trim()
		}
		if (tail) return null
		for (const it of l[1].matchAll(/([+−–-])\s?(\d+|X)(\s?\[per_hero\])? (ATK|THW|DEF|SCH|REC|hit point|hand size)/g)) {
			if ((it[2] === 'X') !== x) return null
			const stat: Stat = it[4] === 'hit point' ? 'hp' : it[4] === 'hand size' ? 'hand' : STATS[it[4]]
			out.mods.push({ stat, n: (it[1] === '+' ? 1 : -1) * (x ? 1 : Number(it[2])), who, ...(it[3] ? { perHero: true as const } : {}), ...(per ? { per } : {}), ...(cap !== undefined ? { cap } : {}), ...(total !== undefined ? { total } : {}), ...(here.length ? { if: here } : {}), ...(instead ? { instead } : {}) })
		}
	}
	return out.mods.length || out.rules.length ? out : null
}
