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

export type Kind = 'minion' | 'enemy' | 'character' | 'friendly' | 'ally' | 'hero' | 'heroOrAlly' | 'identity' | 'villain'
export interface Each { kind: Kind; trait?: string; /** controlled by the player this card belongs to */ mine?: true; tough?: true; /** exactly this many hit points left */ left?: number }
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
	| { k: 'makes'; r: string; per: string; max: number }
	/** "As an additional cost to …" */
	| { k: 'toll'; on: 'attack' | 'basicAttack' | 'toHero'; cost: Cost }
	| { k: 'confuseToPlay'; unless: string }
	/** an encounter card that finds nothing to attach to gains surge */
	| { k: 'surgeIfLoose' }
	/** "The first minion revealed each round gains surge"; mine: revealed by the player this card is engaged with */
	| { k: 'firstSurge'; what: string; per: 'round' | 'phase'; mine?: true }
	/** "The first player gains control of …" */
	| { k: 'firstPlayers' }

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
	if ((m = t.match(/^you are in (giant|tiny) hero form$/))) return { k: 'trait', any: [m[1]], hero: true }
	if ((m = t.match(/^(?:your (?:identity|hero) has|you have) the (.+?)(?: trait)?$/))) return { k: 'trait', any: traitList(m[1]), ...(/^your hero/.test(t) ? { hero: true as const } : {}) }
	if ((m = t.match(/^your identity has at least (\d+) printed hit points$/))) return { k: 'printedHp', n: Number(m[1]) }
	if ((m = t.match(/^each of your (characters|allies) has the (.+) trait$/))) return { k: 'all', trait: plainTrait(m[2]), ...(m[1] === 'allies' ? { allies: true as const } : {}) }
	if (/^you do not control any allies$/.test(t)) return { k: 'noAllies' }
	if ((m = t.match(/^you control at least (\d+) (characters) with the (.+) trait$/))) return { k: 'control', what: `${plainTrait(m[3])} character`, n: Number(m[1]) }
	if ((m = t.match(/^(you control|any player controls) an? (.+)$/))) return { k: 'control', what: m[2].replace(/\./g, ''), n: 1, ...(m[1] === 'you control' ? {} : { anyone: true as const }) }
	if (/^there is a side scheme in the victory display$/.test(t)) return { k: 'schemeWon' }
	if (/^this card is in the victory display$/.test(t)) return { k: 'selfWon' }
	if ((m = t.match(/^(?:vision is|you are) in (dense|intangible) mass form$/))) return { k: 'inPlay', name: m[1] }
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
	// somebody by name
	if (/^(?:an?|any|another|each|every|no|one|the|there|that|this|your?) /.test(t)) return null
	if ((m = t.match(/^[a-z][\w' .-]+? is in (hero|alter-ego) form$/))) return { k: 'form', is: m[1] === 'hero' ? 'hero' : 'alter' }
	if ((m = t.match(/^([a-z][\w' .-]+?) is (not )?in play$/))) return { k: 'inPlay', name: m[1], ...(m[2] ? { not: true as const } : {}) }
	if ((m = t.match(/^([a-z][\w' .-]+?) is in the victory display$/))) return { k: 'wonCard', name: m[1] }
	return null
}

/** What can be counted ("for each …", "X is equal to …"); see tally() in engine.ts. */
const NAMED = "(?:him|her|it|here|this card|this scheme|your identity|[a-z][\\w' -]+)"
const COUNTS = [
	/^damage tokens? here$/,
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
	let w: RegExpMatchArray | null
	if ((w = s.match(/^attacks against (attached \w+) (?:deal (\d+) additional damage)?(?: and )?(?:gain (overkill|piercing)|lose (piercing))?$/i)) && (w[2] || w[3] || w[4]))
		return [{ who: 'attached', kw: [...(w[2] ? [['against:plus', Number(w[2])]] : []), ...(w[3] ? [[`against:${w[3]}`, 1]] : []), ...(w[4] ? [['against:blunt', 1]] : [])] as [string, number][], ...under }]
	if ((w = s.match(/^each of your (\S+) attacks gains? (piercing|overkill|ranged)$/i))) return [{ who: 'hero', kw: [[`${plainTrait(w[1])}:${w[2]}`, 1]], ...under }]
	if ((w = s.match(/^(.+?)['’]s attacks lose (piercing|overkill|ranged) and (gain .+)$/i))) {
		const q = readGrant(`${w[1]}'s attacks ${w[3]}`, c, known, traits)
		return q && [{ ...q[0], kw: [...q[0].kw!, [`lose:${w[2]}`, 1]], ...under }]
	}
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
	s = s.replace(/ also gains /i, ' gains ')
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
	if (/^(?:while this card is not attached to the main scheme, (?:he|she|it) gains: ["“])?the first player gains control of (?:this card|him|her|it)$/.test(t)) return [{ k: 'firstPlayers' }]
	if ((m = t.match(/^(?:max|limit) (\d+) per (player|ally|minion|enemy|character|identity|scheme|side scheme|encounter card|round|phase)$/))) return [{ k: 'max', n: Number(m[1]), per: m[2] === 'player' || m[2] === 'round' || m[2] === 'phase' ? m[2] : 'host' }]
	if ((m = t.match(/^max (\d+) (\S+) card per player$/))) return [{ k: 'max', n: Number(m[1]), per: 'player', trait: plainTrait(m[2]) }]
	if ((m = t.match(/^requirement \(((?:\[(?:energy|mental|physical|wild)\]\s*)+)\)/))) return [{ k: 'need', r: [...m[1].matchAll(/\[(\w)/g)].map((x) => x[1]).join('') }]
	if ((m = t.match(/^spend this card only in (hero|alter-ego) form$/))) return [{ k: 'spendIn', form: m[1] === 'hero' ? 'hero' : 'alter' }]
	if (/^this card does not count toward your hand size$/.test(t)) return [{ k: 'light' }]
	if (/^(?:(?:this card|he|she|it) )?does not count against (?:your |the )?ally limit$/.test(t)) return [{ k: 'free' }]
	// costs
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
	if (/^double the number of \[wild\] resources generated while paying for this card$/.test(t)) return [{ k: 'wilds' }]
	if (/^double the number of resources this card generates if your identity has sustained less than 5 damage \(triple the resources instead if you have sustained no damage\)$/.test(t)) return [{ k: 'confident' }]
	if ((m = t.match(/^this card generates (?:a |1 additional )?\[(\w+)\](?: resource)? for each (.+?) \(to a maximum of (\d+)(?: additional resources)?\)$/))) {
		const per = readCount(m[2])
		return per ? [{ k: 'makes', r: m[1][0], per, max: Number(m[3]) }] : null
	}
	// additional costs
	if (/^as an additional cost for this card to attack, you must discard 1 card from your hand$/.test(t)) return [{ k: 'toll', on: 'attack', cost: DISCARD_1 }]
	if (/^as an additional cost for each hero to make a basic attack, that hero must spend 1 of any resource$/.test(t)) return [{ k: 'toll', on: 'basicAttack', cost: { k: 'res', n: 1 } }]
	if (/^as an additional cost to change to hero form during your turn, you must spend 2 resources of the same type$/.test(t)) return [{ k: 'toll', on: 'toHero', cost: { k: 'res', n: 2, how: 'same' } }]
	if ((m = t.match(/^as an additional cost to play this card, if you do not have the (\S+) trait, confuse your identity$/))) return [{ k: 'confuseToPlay', unless: plainTrait(m[1]) }]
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
	s = s.replace(/^[A-Z][\w' !-]{1,30} — (?=[A-Z])/, '')
	const out: Constant = { mods: [], rules: [], rest: [] }
	const whole = readRule(s)
	if (whole) return { ...out, rules: whole }
	// "… for each Defender character you control (to a maximum of 4) and can be spent for another player …"
	const spent = s.match(/^(This card generates .+\)) and (can be spent .+)$/i)
	const gen = spent && readRule(spent[1])
	if (spent && gen) return { ...out, rules: gen, rest: [`This card ${spent[2]}`] }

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
	s = s.replace(/\.$/, '').replace(/\+1 to each of (?:its|your) basic powers/, '+1 THW, +1 ATK, +1 DEF, +1 REC')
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
