// The rules of Marvel Champions: The Card Game (Rules Reference), as a pure state machine.
//   newGame(setup) → Game;  apply(game, intent) → new Game (never mutates the input).
// Effects run as jobs in g.jobs (a stack); a job that needs a decision pushes a Prompt to g.queue
// and stops. Answering the prompt (intent 'answer') resumes the job.
import { card, CARDS, has, heroes, scenarioById, setCards, setInfo, type CardData } from '../data/data'
import { plainTrait, type Act, type By, type Cond, type Each, type Grant, type Ignored, type Mod, type Rule, type Stat, type Whom } from './constants'
import { ARMOUR, effect, isCardMoment, momentOf, NAMES, parse, type Ability, type Cost, type Match, type Moment, type Noun, type Parsed, type PowerMoment, type Step, type Who, type Window } from './text'
import type { Area, Ctx, Ev, Game, Inst, Intent, Job, Player, PowerJob, Prompt, Zone } from './types'

export * from './types'

// ───────── names for the text reader ─────────
/** traits in lower case without dots: "shield", "web-warrior", "black panther" */
function traitWords(c: CardData): string[] {
	return (c.tr ?? '').split(/\.\s+|\.$/).map((t) => t.toLowerCase().replace(/[.’']/g, '').trim()).filter(Boolean)
}
for (const c of CARDS) {
	if (c.t === 'villain' || c.t === 'leader') NAMES.villains.add(c.n.toLowerCase())
	if (c.t === 'hero' || c.t === 'alter_ego') NAMES.identities.add(c.n.toLowerCase())
	if (c.t === 'minion') NAMES.minions.add(c.n.toLowerCase())
	if (c.n.length > 3) NAMES.cards.add(c.n.toLowerCase())
	for (const t of traitWords(c)) NAMES.traits.add(t)
}

// ───────── random numbers (deterministic) ─────────
function rand(g: Game): number {
	let t = (g.rng = (g.rng + 0x6d2b79f5) | 0)
	t = Math.imul(t ^ (t >>> 15), t | 1)
	t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
function shuffle<T>(g: Game, a: T[]): T[] {
	for (let i = a.length - 1; i > 0; i--) {
		const j = Math.floor(rand(g) * (i + 1))
		;[a[i], a[j]] = [a[j], a[i]]
	}
	return a
}

// ───────── helpers ─────────
export const I = (g: Game, uid: number): Inst => {
	const i = g.insts[uid]
	if (!i) throw new Error(`no card ${uid}`)
	return i
}
/** The card as it counts now: an ally treated as a minion (or the other way round) trades THW and SCH; no text while it is blank. */
export function face(x: { code: string; as?: Inst['as']; blank?: true }): CardData {
	const c = card(x.code)
	if (!x.as) return x.blank ? { ...c, x: '' } : c
	const tr = x.as.tr ? `${c.tr ?? ''} ${x.as.tr}.`.trim() : c.tr
	return x.as.t === 'minion' ? { ...c, t: 'minion', tr, x: '', sch: c.thw } : { ...c, t: 'ally', tr, x: '', thw: c.sch, ac: 1, tc: 1 }
}
const NO_TEXT: Parsed = { keywords: {}, mods: [], rules: [], abilities: [], notes: [], grants: [] }
/** "… as if it were blank, except for keywords": a mass form upgrade stays Permanent, and stays your mass form */
const ONLY_PERMANENT: Parsed = { ...NO_TEXT, keywords: { permanent: true } }
const isMass = (c: CardData) => c.t === 'upgrade' && c.f === 'hero' && /^(?:mass|suit) form\./i.test(c.x ?? '')
const noText = (x: { code: string }) => (isMass(card(x.code)) ? ONLY_PERMANENT : NO_TEXT)
/** What its text says now (nothing while it is treated as blank). */
const textOf = (x: { code: string; as?: Inst['as']; blank?: true }): Parsed => (x.as || x.blank ? noText(x) : parse(card(x.code)))
export const C = (g: Game, uid: number): CardData => face(I(g, uid))
export const P = (g: Game, uid: number) => (I(g, uid).blank || I(g, uid).as ? noText(I(g, uid)) : parse(C(g, uid), altName(g, uid)))
const altName = (g: Game, uid: number) => {
	const i = g.insts[uid]
	if (!i || i.owner < 0) return undefined
	const p = g.players[i.owner]
	return p ? card(p.alter).n : undefined
}
export const nameOf = (g: Game, uid: number) => C(g, uid).n
const log = (g: Game, t: string, p?: number) => {
	g.log.push({ t, p })
	if (g.log.length > 300) g.log.splice(0, g.log.length - 300)
}
const perHero = (g: Game, area: number) => g.areas[area].players.filter((p) => !g.players[p].out).length || 1
type NumV = number | 'X' | { per: number } | { mul: number; count: string; per?: boolean; plus?: number } | { expr: string; mul?: number }
/** counted on each target by itself */
const ON_IT = /^upgrades? attached to that (enemy|scheme)$/i
const onIt = (n: unknown) => typeof n === 'object' && n !== null && 'count' in n && ON_IT.test((n as { count: string }).count)
const nval = (g: Game, n: NumV, area: number, x = 0, p = -1, src = -1, that?: number, milled?: number[], paid?: Ctx['paid']): number =>
	typeof n === 'number'
		? n
		: n === 'X'
			? (paid?.n ?? x)
			: 'per' in n && typeof n.per === 'number'
				? n.per * perHero(g, area)
				: 'expr' in n
					? (n.mul ?? 1) * evalExpr(g, area, p, src, that, n.expr, milled, paid)
					: ON_IT.test((n as { count: string }).count)
						? ((n as { plus?: number }).plus ?? 0) + (n as { mul: number }).mul * (that === undefined ? 0 : attachments(g, that).filter((a) => face(a).t === 'upgrade').length)
						: Math.min((n as { cap?: number }).cap ?? Infinity, ((n as { plus?: number }).plus ?? 0) + (n as { mul: number }).mul * countOf(g, area, p, (n as { count: string }).count, src, paid) * ((n as { per?: boolean }).per ? perHero(g, area) : 1))

/** How many boost icons a card has, for the count going on. */
const boostOf = (g: Game, u: number): number => g.insts[u].icons ?? (C(g, u).boost ?? 0) + table(g, g.insts[u].area).reduce((a, x) => a + rulesOn(g, x, 'moreBoost').reduce((b, r) => b + r.n, 0), 0)
/** Announce that the boost icons on these cards are about to be counted, first card first. */
function counting(g: Game, us: number[]): boolean {
	for (const u of us) I(g, u).icons = undefined
	return [...us].reverse().map((u) => tell(g, 'counting', u)).some(Boolean)
}
/** … and the star icon beside them */
const areaIcons = (g: Game, u: number): number => boostOf(g, u) + (has(C(g, u), 'boostS') ? 1 : 0)
const COUNTS_BOOSTS = /milled:(boost|area)|area icons? discarded|perIcon|boosts"|number of boost icons|boost icons on/i

/** "your hero's ATK", "that card's printed cost", "the number of boost icons on that card", "the amount of threat on Bomb Scare" */
export function evalExpr(g: Game, area: number, p: number, src: number, that: number | undefined, expr: string, milled: number[] = [], paid?: Ctx['paid']): number {
	// "for each printed [energy] resource / card / boost icon discarded this way"
	const ml = expr.match(/^milled:(.+)$/)
	if (ml) {
		const k = ml[1]
		const RES: Record<string, string> = { energy: 'e', mental: 'm', physical: 'p', wild: 'w' }
		if (k === 'card') return milled.length
		// different resource types / card types
		if (k === 'kinds') return new Set(milled.flatMap((u) => [...printedRes(g, u)])).size
		if (k === 'types') return new Set(milled.map((u) => C(g, u).t)).size
		if (k === 'aspects') return new Set(milled.map((u) => C(g, u).f).filter((f) => ['aggression', 'justice', 'leadership', 'protection', 'pool'].includes(f!))).size
		if (k === 'treachery') return milled.filter((u) => C(g, u).t === 'treachery').length
		if (k === 'boost') return milled.reduce((a, u) => a + boostOf(g, u), 0)
		if (k === 'area') return milled.reduce((a, u) => a + areaIcons(g, u), 0)
		if (k === 'printed') return milled.reduce((a, u) => a + (C(g, u).boost ?? 0) + (has(C(g, u), 'boostS') ? 1 : 0), 0)
		if (k === 'star') return milled.filter((u) => has(C(g, u), 'boostS')).length
		if (k === 'resource') return milled.reduce((a, u) => a + countedRes(g, u).length, 0)
		return milled.reduce((a, u) => a + [...countedRes(g, u)].filter((r) => r === RES[k]).length, 0)
	}
	let e = expr.toLowerCase().replace(/\s*\((?:\[\w+\](?: and )?)+\)/g, '').replace(/\s+/g, ' ').replace(/\.$/, '').trim()
	let mul = 1
	if (/^(double|twice) /.test(e)) {
		mul = 2
		e = e.slice(e.indexOf(' ') + 1)
	}
	if (e.startsWith('half ')) e = e.slice(5)
	const pl = p >= 0 ? g.players[p] : undefined
	const ident = pl?.ident
	const statOf = (u: number | undefined, st: string) => (u !== undefined && g.insts[u] ? stat(g, u, st as 'atk') : 0)
	let m: RegExpMatchArray | null
	const r = ((): number => {
		if (e === 'cards pulled') return pl?.pull?.length ?? 0
		// "the total ATK of those characters and your hero"
		if (paid?.cards.length && /^the printed cost of the discarded \w+$/.test(e)) return C(g, paid.cards[0]).cost ?? 0
		if (paid?.cards.length && /^that ally's printed hit points$/.test(e)) return C(g, paid.cards[0]).hp ?? 0
		if (paid && (m = e.match(/^the (?:total|combined) (atk|thw|def) of (?:those|these|the) (.+)$/))) return [...paid.cards, ...(/\band your hero\b/.test(m[2]) && ident !== undefined ? [ident] : [])].reduce((a, u) => a + statOf(u, m![1]), 0)
		if ((m = e.match(/^(?:your|your hero's|your identity's|your alter-ego's) (atk|thw|def|rec)(?: for that attack)?$/))) return statOf(ident, m[1])
		if ((m = e.match(/^(?:that|the attacking|the defending|the chosen|the attacked) (?:enemy|minion|character|ally|villain)'s (?:base |printed )?(atk|thw|def|sch|rec)$/))) return statOf(that, m[1])
		if ((m = e.match(/^(?:the )?(?:printed )?(?:resource )?cost of (?:that|the discarded|this) card$/)) || (m = e.match(/^(?:that|its|the discarded|this) (?:card|event|ally|upgrade|support|minion)?'?s? ?(?:printed )?(?:resource )?cost$/)))
			return that !== undefined && g.insts[that] ? (C(g, that).cost ?? 0) : 0
		if (/^the number of boost icons\s+discarded this way$/.test(e) && milled.length) return milled.reduce((a, u) => a + boostOf(g, u), 0)
		if (/^the number of boost icons (?:on (?:that|the discarded|this) card|discarded this way)$/.test(e)) return that !== undefined && g.insts[that] ? boostOf(g, that) : 0
		if (/^the number of (?:printed )?resources on (?:it|that card|the discarded card)$/.test(e)) return that !== undefined && g.insts[that] ? (e.endsWith('discarded card') ? countedRes : printedRes)(g, that).length : 0
		if ((m = e.match(/^the number of \[(energy|mental|physical)\] resources in your hand$/))) return (pl?.hand ?? []).reduce((a, u) => a + [...printedRes(g, u)].filter((r) => r === m![1][0]).length, 0)
		if ((m = e.match(/^(\d+) more than the (?:number of )?boost icons on that card$/))) return Number(m[1]) + (that !== undefined && g.insts[that] ? boostOf(g, that) : 0)
		if ((m = e.match(/^(\d+) more than the number of boost icons on the discarded encounter card$/))) return Number(m[1]) + milled.reduce((a, u) => a + boostOf(g, u), 0)
		if (/^the number of area icons? discarded this way$/.test(e)) return milled.reduce((a, u) => a + areaIcons(g, u), 0)
		if (/^the number of icons in that card's boost area$/.test(e)) return that !== undefined && g.insts[that] ? boostOf(g, that) + (has(C(g, that), 'boostS') ? 1 : 0) : 0
		if (/^(his|her|its) total atk$/.test(e)) return statOf(src, 'atk')
		if (/^the number of cards in your hand$/.test(e)) return pl?.hand.length ?? 0
		if (/^the (?:amount|number) of damage (?:on|dealt to) your (?:hero|identity)$/.test(e) || /^the amount of damage you have sustained$/.test(e)) return ident !== undefined ? g.insts[ident].dmg : 0
		if ((m = e.match(/^the (?:amount|number) of threat on (.+)$/))) {
			const t = m[1].replace(/^the /, '')
			const us = /^(this scheme|this card|here|it)$/.test(t) ? [src] : t === 'main scheme' ? [g.areas[area].main] : named(g, area, t)
			return us.reduce((a, u) => a + (g.insts[u]?.thr ?? 0), 0)
		}
		if ((m = e.match(/^(.+?)'s? (atk|thw|def|sch)$/))) {
			const t = m[1].replace(/^the /, '')
			const us = t === 'villain' ? [g.areas[area].villain] : named(g, area, t)
			return statOf(us[0], m[2])
		}
		if ((m = e.match(/^the number of (.+)$/))) return countOf(g, area, p, m[1].replace(/ in play$/, ''), src)
		if (e === "the villain's stage number") return countOf(g, area, p, 'villain stage', src)
		return 0
	})()
	return r * mul
}

/** "for each Drone minion engaged with you", "for each upgrade you control", "for each Hydra enemy in play"… */
export function countOf(g: Game, area: number, p: number, what: string, src = -1, paid?: Ctx['paid']): number {
	const max = what.match(/\(to a maximum of (\d+)\)/i)
	if (max) return Math.min(Number(max[1]), countOf(g, area, p, what.replace(max[0], '').replace(/\s+/g, ' ').trim(), src))
	if (what === 'cost of the top invocation card') {
		const u = topSpell(g, p)
		return u === undefined ? 0 : (C(g, u).cost ?? 0)
	}
	const w = what.toLowerCase().replace(/^(a|an) /, '').replace(/\s*\(including [^)]*\)/, '')
	// Appeal to Athena: you are considered to control no Gift cards
	if (/^gift cards? you control$/.test(w) && Object.values(g.insts).some((x) => x.code === '59035' && x.zone === 'play' && x.ctrl === p)) return 0
	// "for each card exhausted / counter removed / resource spent this way" (paidBody() in text.ts)
	if (/^things? paid$/.test(w)) return paid?.n ?? 0
	if (paid && /^different aspect discarded this way\b/.test(w)) return new Set(paid.cards.map((u) => C(g, u).f).filter((f) => ['aggression', 'justice', 'leadership', 'protection'].includes(f))).size
	if (paid?.cards.length && /^resource(?: icon)?s? on that card$/.test(w)) return printedRes(g, paid.cards[paid.cards.length - 1]).length
	const held = w.match(/^cards? with a printed \[(\w)\w*\] resource in your hand$/)
	if (held) return p >= 0 ? g.players[p].hand.filter((u) => printedRes(g, u).includes(held[1])).length : 0
	if (w === 'printed [wild] resources on all your cards') {
		if (p < 0) return 0
		const pl = g.players[p]
		const inPlay = Object.values(g.insts).filter((x) => (x.zone === 'play' || x.zone === 'attached') && x.ctrl === p && !x.facedown).map((x) => x.uid)
		return [...pl.hand, ...pl.discard, ...inPlay].reduce((n, u) => n + [...printedRes(g, u)].filter((r) => r === 'w').length, 0)
	}
	const inHand = w.match(/^(?:(.+) )?cards? in your hand$/)
	if (inHand && p >= 0) return g.players[p].hand.filter((u) => !inHand[1] || cardFilter(`${inHand[1]} card`)(C(g, u))).length
	if (/^resources? generated by sp\/\/dr suit's .*sync ratio/i.test(w)) return g.bySync ?? 0
	// "for each [mental] resource used to pay for her", "for each resource you overpaid for Ant-Man's cost"
	const pays = w.match(/^(?:\[(energy|mental|physical|wild)\] )?resources? (?:(?:you )?used to pay for |(you overpaid) for )/)
	if (pays) {
		const n = [...(g.paid ?? '')].filter((r) => !pays[1] || r === pays[1][0]).length
		return pays[2] ? Math.max(0, Math.min(n, (g.paid ?? '').length - (g.insts[src] ? (C(g, src).cost ?? 0) : 0))) : n
	}
	const onTable = () => Object.values(g.insts).filter((x) => x.zone === 'play' && x.ctrl === p && !x.facedown)
	const psi = w.match(/^(psi-\w+) you control$/)
	if (psi) return onTable().filter((x) => face(x).n.toLowerCase() === psi[1]).length
	const printed = w.match(/^\[(energy|mental|physical)\] resources on cards you control$/)
	if (printed) return onTable().reduce((n, x) => n + [...printedRes(g, x.uid)].filter((r) => r === printed[1][0]).length, 0)
	if (w === 'counter on your identity') return p >= 0 ? heroOf(g, p).ctr : 0
	if (w === 'threat on your suit form upgrade') return massOf(g, p)?.thr ?? 0
	if (/^acceleration tokens? on the main scheme$/.test(w)) return I(g, g.areas[area].main).ctr
	if (/^villains? under routed$/.test(w)) return g.areas[area].routed?.length ?? 0
	if (/^facedown encounter cards? in front of you$/.test(w)) return Object.values(g.insts).filter((x) => x.zone === 'dealt' && x.ctrl === p).length
	if (w === 'villain stage') return ({ I: 1, II: 2, III: 3, IV: 4 } as Record<string, number>)[String(card(I(g, g.areas[area].villain).code).stage ?? 'I').replace(/[AB]$/, '')] ?? (Number.parseInt(String(card(I(g, g.areas[area].villain).code).stage)) || 1)
	const cm = w.match(/^(?:\w+ )?counters? (?:on|here)\s*(.*)$/)
	if (cm) {
		const t = cm[1].replace(/^the /, '')
		const host = !t || /^(him|her|it|this card|here)$/.test(t) ? [src] : named(g, area, t)
		return host.reduce((a, u) => a + (g.insts[u] ? (IN_PLAY.includes(g.insts[u].zone) ? g.insts[u].ctr : (g.insts[u].ctrWas ?? g.insts[u].ctr)) : 0), 0)
	}
	if (/^boost icons? on (?:the discarded card|that card)$/.test(w)) return 0
	if (/^different resource types? used to pay for that event$/.test(w)) return new Set(g.paid ?? '').size
	// "for each ally and Persona support in play"
	const both = w.match(/^(\w+) and (\w+ (?:support|upgrade|ally)) in play$/)
	if (both) return countOf(g, area, p, both[1], src) + countOf(g, area, p, both[2], src)
	const mine = /engaged with you|you control|in your/i.test(w)
	const m = w.match(/^(?:(.+?) )?(minion|enemy|enemies|villain|ally|allies|upgrade|support|character|side scheme|scheme|player|hero|card)s?\b/)
	if (!m) return 0
	const trait = m[1]?.replace(/^(different|other|facedown)\s*/, '')
	const kind = m[2]
	let list = Object.values(g.insts).filter((x) => x.area === area && IN_PLAY.includes(x.zone))
	if (kind === 'player' || kind === 'hero') return g.areas[area].players.filter((q) => !g.players[q].out).length
	if (kind === 'minion') list = list.filter((x) => x.zone === 'engaged')
	if (kind === 'enemy' || kind === 'enemies') list = list.filter((x) => x.zone === 'engaged' || x.zone === 'villain')
	if (kind === 'ally' || kind === 'allies') list = list.filter((x) => x.zone === 'play' && face(x).t === 'ally')
	if (kind === 'upgrade' || kind === 'support') list = list.filter((x) => x.zone === 'play' && face(x).t === kind)
	if (kind === 'side scheme') list = list.filter((x) => x.zone === 'side')
	if (kind === 'scheme') list = list.filter((x) => x.zone === 'side' || x.zone === 'main')
	if (mine) list = list.filter((x) => x.ctrl === p)
	if (trait) list = list.filter((x) => faceDownAs(x, trait) || (face(x).tr ?? '').toLowerCase().includes(trait) || face(x).n.toLowerCase() === trait)
	return list.length
}

/** The player whose Invocation deck is meant: this one, or whoever has one at this table. */
const mage = (g: Game, area: number, p: number) => [g.players[p], ...g.areas[area].players.map((q) => g.players[q])].find((q) => q?.special && !q.special.open && !q.special.bottom && !q.special.hidden)
export const topSpell = (g: Game, p: number) => g.players[p]?.special?.deck[0]

function make(g: Game, code: string, owner: number, area: number, zone: Zone): number {
	const uid = g.next++
	g.insts[uid] = { uid, code, owner, ctrl: owner, area, zone, dmg: 0, thr: 0, ctr: 0, ex: false, stun: 0, conf: 0, tough: 0 }
	return uid
}

export const inZone = (g: Game, area: number, zone: Zone) => Object.values(g.insts).filter((i) => i.area === area && i.zone === zone)
export const attachments = (g: Game, host: number) => Object.values(g.insts).filter((i) => i.host === host && (i.zone === 'attached' || i.zone === 'play'))
export const engaged = (g: Game, p: number) => Object.values(g.insts).filter((i) => i.zone === 'engaged' && i.ctrl === p)
export const minions = (g: Game, area: number) => inZone(g, area, 'engaged')
export const sides = (g: Game, area: number) => inZone(g, area, 'side')
export const playArea = (g: Game, p: number) => Object.values(g.insts).filter((i) => i.zone === 'play' && i.ctrl === p && i.host === undefined)
export const allies = (g: Game, p: number) => playArea(g, p).filter((i) => face(i).t === 'ally')
export const kw = (g: Game, uid: number, k: string): number => {
	const v = P(g, uid).keywords[k]
	let n = v === undefined ? 0 : v === true ? 1 : v < 0 ? -v * perHero(g, I(g, uid).area) : v
	if (I(g, uid).roundKw?.some((q) => q.kw === k && Object.values(g.insts).some((y) => y.zone === 'play' && face(y).n.toLowerCase() === q.while))) n = Math.max(n, 1)
	if (k === 'retaliate') n += I(g, uid).bonus?.retaliate ?? 0
	for (const a of attachments(g, uid)) {
		if (textOf(a).grants.some((q) => q.kw?.some((w) => w[0].replace('basic:', '') === k))) continue
		const t = (face(a).x ?? '').toLowerCase()
		const m = t.match(new RegExp(`(?:gains|has) ${k}(?: (\\d+))?`))
		if (m) n = Math.max(n, m[1] ? Number(m[1]) : 1)
	}
	for (const { x, q } of grantsTo(g, uid, (q) => q.copy === 'keywords' || !!q.kw?.some((w) => w[0] === k || w[0] === `lose:${k}`))) {
		if (q.kw?.some((w) => w[0] === `lose:${k}`)) return 0
		if (q.copy) {
			// the printed keywords of every other card that fits
			for (const y of minions(g, x.area)) {
				const v = y.uid !== uid && !y.facedown && getsIt(g, x, y, q.who, youOf(g, x)) ? P(g, y.uid).keywords[k] : undefined
				if (v !== undefined && k !== 'victory') n += v === true ? 1 : v < 0 ? -v * perHero(g, x.area) : v
			}
			continue
		}
		const times = q.per ? tally(g, x, youOf(g, x), q.per, uid) : 1
		for (const [name, v, per] of q.kw!) if (name === k) n += times * (per ? v * perHero(g, x.area) : v)
	}
	return n
}
/** Acceleration, hazard, crisis or amplify icons in play: printed ones and gained ones. */
export function icons(g: Game, area: number, k: 'acc' | 'haz' | 'cri' | 'amp'): number {
	const all = table(g, area)
	const gained = all.some((x) => textOf(x).grants.some((q) => q.kw?.some((w) => w[0] === `icon:${k}`)))
	// "Cloak loses each [acceleration] icon." (Dagger)
	const taken = (x: Inst) => k === 'acc' && all.some((o) => face(o).x?.includes(`${face(x).n} loses each [acceleration] icon`))
	const lost = (x: Inst) => textOf(x).grants.some((q) => q.kw?.some((w) => w[0] === `off:${k}`)) && kw(g, x.uid, `off:${k}`) > 0
	return all.reduce((n, x) => n + (lost(x) || taken(x) ? 0 : (face(x).ic?.[k] ?? 0)) + (k === 'acc' ? (x.acc ?? 0) : 0) + (gained ? kw(g, x.uid, `icon:${k}`) : 0), 0)
}
/** What the cards in play (and the card itself) hand to this one right now. */
function grantsTo(g: Game, uid: number, wanted: (q: Grant) => boolean): { x: Inst; q: Grant }[] {
	const t = I(g, uid)
	const out: { x: Inst; q: Grant }[] = []
	for (const x of Object.values(g.insts)) {
		const own = x.uid === uid
		if (x.facedown || (!own && (x.area !== t.area || !(IN_PLAY.includes(x.zone) || x.zone === 'victory')))) continue
		for (const q of textOf(x).grants) {
			const there = IN_PLAY.includes(x.zone) || (x.zone === 'victory' && !!q.if?.some((c) => c.k === 'selfWon'))
			// a card's own "this card gains …" counts wherever it is (surge is read while it is being revealed)
			if (!wanted(q) || !(own && q.who === 'self' ? true : there && getsIt(g, x, t, q.who, youOf(g, x)))) continue
			if (!q.if || q.if.every((c) => standing(g, x, c, youOf(g, x), uid))) out.push({ x, q })
		}
	}
	return out
}
/** Traits gained from text. A condition that asks about traits sees printed ones only, so nothing can chase its own tail. */
let reading = false
function grantedTraits(g: Game, uid: number): string[] {
	if (reading) return []
	reading = true
	try {
		return grantsTo(g, uid, (q) => !!q.traits || q.copy === 'envTraits' || q.copy === 'yourTraits').flatMap(({ x, q }) => {
			if (q.copy === 'envTraits') return table(g, x.area).filter((y) => y.zone === 'env').flatMap((y) => traitWords(face(y)))
			if (q.copy !== 'yourTraits') return q.traits!
			const p = youOf(g, x)
			if (p < 0) return []
			// the identity's own gained traits count too (one level only)
			reading = false
			const its = traitsOf(g, g.players[p].ident)
			reading = true
			return its
		})
	} finally {
		reading = false
	}
}

/** Printed stat plus everything that changes it right now: text that is always true, attached cards, phase bonuses. */
export function stat(g: Game, uid: number, s: 'atk' | 'thw' | 'def' | 'sch' | 'rec' | 'hp' | 'hand'): number {
	const i = I(g, uid)
	const c = face(i)
	let base = (c as unknown as Record<string, number | undefined>)[s] ?? 0
	// a printed X: its text says how much (Mod with who: 'self')
	if (base < 0 && (c.t === 'minion' || c.t === 'ally')) base = 0
	if (s === 'hp' && has(c, 'hpH')) base *= perHero(g, i.area)
	// hit points are shared by both sides: use the hero side's printed value
	if (s === 'hp' && i.zone === 'identity') base = card(g.players[i.owner].hero).hp ?? base
	// a facedown Drone minion: 1 ATK, 1 SCH, 1 hit point (Ultron and his cards add to it)
	if (i.facedown) base = s === 'atk' || s === 'sch' || s === 'hp' ? 1 : 0
	let n = base + (i.bonus?.[s as 'atk'] ?? 0) + (i.roundBonus?.[s as 'atk'] ?? 0) + bonusOf(g, uid, s, base)
	// Morlun grows with every encounter card tucked under an identity
	if (i.code === '52029' && (s === 'atk' || s === 'sch')) n += g.players.reduce((a, q) => a + silkUnder(g, q.id).length, 0)
	// Wonder Man: Power Recycling
	if (s === 'atk' && c.c === '58001a') n += ionicUnder(g, i.owner).length
	// encounter attachments print their modifier in the stat box: Charge "+3 ATK", Enhanced Ivory Horn "+1 ATK"
	if (s === 'atk' || s === 'sch' || s === 'thw' || s === 'def')
		for (const a of attachments(g, uid)) {
			const ac = face(a)
			if (ac.t === 'attachment') n += ac[s] ?? 0
		}
	// Flash Freeze: only while it attacks that player
	if (s === 'atk' && i.bonus?.vs) {
		const aj = attackJob(g)
		for (const v of i.bonus.vs) if (aj?.enemy !== uid || aj.target === v.p) n += v.n
	}
	return Math.max(0, n)
}

// ───────── text that is always true (constants.ts) ─────────

/** Traits of a card in play, without dots and in lower case; for identities with what they gained this phase. */
function traitsOf(g: Game, uid: number): string[] {
	const x = I(g, uid)
	if (x.facedown) return [x.controlled ? 'controlled' : 'drone']
	return [...traitWords(face(x)), ...(x.zone === 'identity' ? (g.players[x.owner].gained ?? []).map(plainTrait) : []), ...grantedTraits(g, uid)]
}
const hasAny = (g: Game, uid: number, any: string[]) => traitsOf(g, uid).some((t) => any.includes(t))
const charactersOf = (g: Game, p: number) => [g.players[p].ident, ...Object.values(g.insts).filter((x) => x.zone === 'play' && x.ctrl === p && face(x).t === 'ally').map((x) => x.uid)]
const sameName = (c: CardData, name: string) => c.n.toLowerCase().replace(/-/g, ' ') === name.replace(/-/g, ' ')
const won = (g: Game, area: number) => Object.values(g.insts).filter((x) => x.area === area && x.zone === 'victory' && /side_scheme$/.test(face(x).t)).length
/** The attack or thwart this character is making right now, and whom it is aimed at. */
function aim(g: Game, uid: number): { mode: 'attack' | 'thwart'; at?: number; basic?: boolean; undefended?: boolean } | undefined {
	const j = current(g)
	if (j?.k === 'power' && j.uid === uid) return { mode: j.mode, at: j.facing ?? j.pick ?? j.targets[0], basic: j.basic }
	if (j?.k === 'activate' && j.enemy === uid && j.mode === 'attack') return { mode: 'attack', at: j.defender ?? g.players[j.target].ident, undefended: j.defender === undefined }
	return undefined
}

/** Is it true right now? `x` has the text, `p` is "you" (-1: nobody), `who` is the card that gets the bonus. */
function standing(g: Game, x: Inst, c: Cond, p: number, who = x.uid): boolean {
	const pl = g.players[p]
	const left = (u: number) => stat(g, u, 'hp') - I(g, u).dmg
	const table = () => Object.values(g.insts).filter((y) => y.area === x.area && IN_PLAY.includes(y.zone))
	const hosts = (u: number | undefined, name: string) => u !== undefined && !!g.insts[u] && attachments(g, u).some((a) => sameName(face(a), name))
	switch (c.k) {
		case 'form':
			return pl?.form === c.is
		case 'mass':
			return !!pl && inMass(g, p, c.is)
		case 'trait':
			return !!pl && !(c.hero && pl.form !== 'hero') && hasAny(g, pl.ident, c.any)
		case 'all':
			return !!pl && charactersOf(g, p).slice(c.allies ? 1 : 0).every((u) => hasAny(g, u, [c.trait]))
		case 'control':
			return g.areas[x.area].players.some((q) => (c.anyone || q === p) && !g.players[q].out && controls(g, q, c.what) >= c.n)
		case 'noAllies':
			return !!pl && charactersOf(g, p).length === 1
		case 'printedHp':
			return !!pl && (card(pl.hero).hp ?? 0) >= c.n
		case 'schemeWon':
			return won(g, x.area) > 0
		case 'selfWon':
			return x.zone === 'victory'
		case 'inPlay':
			return named(g, x.area, c.name).length > 0 !== !!c.not
		case 'count':
			return tally(g, x, p, c.what, who) >= c.n
		case 'players':
			return g.areas[x.area].players.length >= c.n
		case 'healthy':
			return !!pl && left(pl.ident) >= (card(pl.hero).hp ?? 0)
		case 'wonCard':
			return Object.values(g.insts).some((y) => y.area === x.area && y.zone === 'victory' && sameName(face(y), c.name))
		case 'shows':
			return named(g, x.area, c.name).some((u) => traitWords(C(g, u)).includes(c.trait))
		case 'routed':
			return (g.areas[x.area].routed ?? []).length === c.n
		case 'hostIs': {
			const h = x.host !== undefined ? g.insts[x.host] : undefined
			if (!h) return false
			return { minion: h.zone === 'engaged', villain: h.zone === 'villain', ally: face(h).t === 'ally', identity: h.zone === 'identity', hero: h.zone === 'identity' && g.players[h.owner].form === 'hero' }[c.is]
		}
		case 'expert':
			return g.areas[x.area].expert
		case 'traitEnv':
			return table().some((y) => y.zone === 'env' && traitWords(face(y)).includes(c.trait))
		case 'player':
			return !!pl && c.names.some((n) => [pl.hero, pl.alter].some((k) => card(k).n.toLowerCase() === n))
		case 'left':
			return left(x.uid) >= c.n
		case 'upgraded':
			return attachments(g, x.uid).some((a) => face(a).t === 'upgrade')
		case 'tough':
			return x.tough > 0
		case 'belowHalf':
			return !!pl && left(pl.ident) * 2 < (card(pl.hero).hp ?? 0)
		case 'engaged':
			return x.zone === 'engaged'
		case 'attacking': {
			const a = aim(g, who)
			if (a?.mode !== 'attack') return false
			if (c.hosting) return hosts(a.at, c.hosting)
			return !c.trait || (a.at !== undefined && !!g.insts[a.at] && hasAny(g, a.at, [c.trait]) !== !!c.not)
		}
		case 'undefended':
			return !!aim(g, who)?.undefended
		case 'defending': {
			const j = current(g)
			return j?.k === 'activate' && j.mode === 'attack' && j.defender === who && hosts(j.enemy, c.hosting)
		}
		case 'thwartingThis': {
			const a = aim(g, who)
			return a?.mode === 'thwart' && !!a.basic && a.at === x.uid
		}
		case 'another':
			return minions(g, x.area).some((m) => m.uid !== x.uid && hasAny(g, m.uid, [c.trait]))
		case 'topCard':
			return !!pl?.deck.length && [...printedRes(g, pl.deck[0])].some((r) => c.res.includes(r))
		case 'on':
			return named(g, x.area, c.name).some((u) => {
				const h = I(g, u).host
				const z = h !== undefined ? g.insts[h]?.zone : undefined
				return c.side === 'enemy' ? z === 'villain' || z === 'engaged' : z === 'play' || z === 'identity'
			})
		case 'shares':
			return !!pl && pl.form === 'hero' && hasAny(g, pl.ident, traitsOf(g, x.uid))
		case 'foeTrait':
			return x.zone === 'engaged' && hasAny(g, g.players[x.ctrl].ident, [c.trait])
		case 'present': {
			const all = c.kind === 'side scheme' ? sides(g, x.area) : c.kind === 'minion' ? minions(g, x.area) : enemies(g, x.area).map((u) => I(g, u))
			return all.some((y) => !(c.other && y.uid === x.uid) && (!c.mine || y.ctrl === p) && (!c.trait || (y.facedown ? faceDownAs(y, c.trait) : hasAny(g, y.uid, [c.trait]) || plainTrait(face(y).n) === c.trait)))
		}
		case 'alive':
			return named(g, x.area, c.name).some((u) => left(u) > 0)
		case 'mainClear':
			return (g.insts[g.areas[x.area].main]?.thr ?? 0) <= 0
		case 'isOn':
			return named(g, x.area, c.name).some((u) => I(g, u).host !== undefined && sameName(C(g, I(g, u).host!), c.host))
		case 'nowDefending': {
			const j = current(g)
			return j?.k === 'activate' && j.mode === 'attack' && j.defender === (x.zone === 'identity' ? x.uid : who)
		}
		case 'named':
			return named(g, x.area, c.name).some((u) => hasAny(g, u, [c.trait]))
		case 'firstControls':
			return named(g, x.area, c.name).some((u) => I(g, u).ctrl === firstPlayer(g, x.area))
		case 'wonMinions':
			return Object.values(g.insts).filter((y) => y.area === x.area && y.zone === 'victory' && face(y).t === 'minion' && traitWords(face(y)).includes(c.trait)).length >= c.n * perHero(g, x.area)
		case 'not':
			return !standing(g, x, c.c, p, who)
	}
}

/** "Tech upgrade", "Web-Warrior card", "Posse character", "Element Gun": how many of them does this player control? */
function controls(g: Game, p: number, what: string): number {
	const m = what.replace(/[.’']/g, '').match(/^(?:(.+) )?(card|character|ally|upgrade|support)$/)
	const mine = Object.values(g.insts).filter((x) => (x.zone === 'play' && x.ctrl === p && !x.facedown) || x.uid === g.players[p].ident)
	if (!m) return mine.filter((x) => plainTrait(face(x).n) === plainTrait(what) || hasAny(g, x.uid, [what])).length
	const kind = (x: Inst) => m[2] === 'card' || (m[2] === 'character' ? x.zone === 'identity' || face(x).t === 'ally' : face(x).t === m[2])
	return mine.filter((x) => kind(x) && (!m[1] || hasAny(g, x.uid, [m[1]]))).length
}

/** How many there are ("for each …", "X is …"; what can be asked is in COUNTS, constants.ts). `who` gets the bonus. */
function tally(g: Game, x: Inst, p: number, what: string, who = x.uid): number {
	const pl = g.players[p]
	const ar = g.areas[x.area]
	const named1 = (t: string) => (/^(him|her|it|here|this card|this scheme)$/.test(t) ? x.uid : t === 'your identity' ? pl?.ident : (named(g, x.area, t)[0] as number | undefined))
	const res = (u: number, r: string) => [...printedRes(g, u)].filter((q) => q === r[0]).length
	let m: RegExpMatchArray | null
	if (/^damage tokens? here$/.test(what)) return x.dmg
	if (what === "this card's remaining hit points") return Math.max(0, stat(g, x.uid, 'hp') - x.dmg)
	if (/^acceleration tokens? on the main scheme$/.test(what)) return I(g, ar.main).ctr
	if (/^(?:[\w-]+ )?counters? on the main scheme$/.test(what)) return I(g, ar.main).mctr ?? 0
	if ((m = what.match(/^threat on (.+)$/))) return I(g, m[1] === 'the main scheme' ? ar.main : (named1(m[1]) ?? ar.main)).thr * (m[1] === 'the main scheme' || named1(m[1]) !== undefined ? 1 : 0)
	if ((m = what.match(/^(?:[\w-]+ )?counters? (?:on )?(.+)$/))) {
		const u = named1(m[1])
		return u === undefined ? 0 : I(g, u).ctr
	}
	if ((m = what.match(/^obligations? in (play|your play area)$/))) return Object.values(g.insts).filter((y) => y.area === x.area && face(y).t === 'obligation' && IN_PLAY.includes(y.zone) && (m![1] === 'play' || holder(g, y) === p)).length
	if ((m = what.match(/^(?:([\w-]+) )?attachments? on (.+)$/))) {
		const u = named1(m[2])
		return u === undefined ? 0 : attachments(g, u).filter((a) => face(a).t === 'attachment' && (!m![1] || hasAny(g, a.uid, [m![1]]))).length
	}
	if ((m = what.match(/^other ([\w-]+) attachments? it has$/))) return attachments(g, who).filter((a) => a.uid !== x.uid && face(a).t === 'attachment' && hasAny(g, a.uid, [m![1]])).length
	if (what === 'card tucked under each identity') return g.players.reduce((a, q) => a + silkUnder(g, q.id).length, 0)
	if (/^side schemes? in (the )?victory display$/.test(what)) return won(g, x.area)
	if (/^side schemes? in (the )?play$/.test(what)) return sides(g, x.area).length
	if ((m = what.match(/^\[(\w+)\] resources? attached to/))) return attachments(g, x.uid).reduce((a, y) => a + res(y.uid, m![1]), 0)
	if (/^upgrades? attached to that enemy$/.test(what)) {
		const at = aim(g, who)?.at
		return at === undefined ? 0 : attachments(g, at).filter((a) => face(a).t === 'upgrade').length
	}
	if (what === 'minion engaged with you') return engaged(g, p).length
	if ((m = what.match(/^(confused|stunned) enemy in play$/))) return enemies(g, x.area).filter((u) => (m![1] === 'confused' ? I(g, u).conf : I(g, u).stun) > 0).length
	if ((m = what.match(/^(confused|stunned) characters in play$/))) return [...enemies(g, x.area), ...ar.players.filter((q) => !g.players[q].out).flatMap((q) => charactersOf(g, q))].filter((u) => (m![1] === 'confused' ? I(g, u).conf : I(g, u).stun) > 0).length
	if ((m = what.match(/^tough status cards? on (.+)$/))) return I(g, named1(m[1]) ?? x.uid).tough
	if (what.startsWith('[crisis]')) return (['acc', 'haz', 'cri', 'amp'] as const).reduce((a, k) => a + icons(g, x.area, k), 0)
	if (what === "the main scheme's current stage number") return Number.parseInt(String(card(I(g, ar.main).code).stage)) || 1
	if (what === 'the highest thw value among characters in play') return Math.max(0, ...ar.players.filter((q) => !g.players[q].out).flatMap((q) => charactersOf(g, q)).map((u) => stat(g, u, 'thw')))
	if ((m = what.match(/^the highest (sch or thw|atk) among characters in play$/))) {
		const all = [...enemies(g, x.area), ...ar.players.filter((q) => !g.players[q].out).flatMap((q) => charactersOf(g, q))].filter((u) => u !== x.uid)
		return Math.max(0, ...all.map((u) => (m![1] === 'atk' ? stat(g, u, 'atk') : Math.max(stat(g, u, 'sch'), stat(g, u, 'thw')))))
	}
	if (!pl) return 0
	if ((m = what.match(/^(.+) you control$/))) return m[1] === 'other ally' ? charactersOf(g, p).slice(1).filter((u) => u !== x.uid).length : controls(g, p, m[1])
	if (/^facedown encounter cards? in front of you$/.test(what)) return Object.values(g.insts).filter((y) => y.zone === 'dealt' && y.ctrl === p).length
	if (what === "the number of identity-specific cards in the engaged player's hand") return pl.hand.filter((u) => C(g, u).f === 'hero').length
	if (what === 'the number of cards of the most common type in your hand') return Math.max(0, ...pl.hand.map((u) => pl.hand.filter((v) => C(g, v).t === C(g, u).t).length))
	const mine = () => Object.values(g.insts).filter((y) => y.zone === 'play' && y.ctrl === p && !y.facedown)
	if ((m = what.match(/^the total number of \[(\w+)\] resources on cards/))) return mine().reduce((a, y) => a + res(y.uid, m![1]), 0)
	if (what === 'the printed cost of the highest-cost card you control') return Math.max(0, ...mine().map((y) => face(y).cost ?? 0))
	if (what === "ironheart's version number") return Number(traitsOf(g, pl.ident).find((t) => /^version \d/.test(t))?.slice(8) ?? 0)
	return 0
}
/** a facedown card counts as a Drone minion, or as one of Controller's */
const faceDownAs = (x: Inst, trait: string) => !!x.facedown && trait === (x.controlled ? 'controlled' : 'drone')
const table = (g: Game, area: number) => Object.values(g.insts).filter((x) => x.area === area && IN_PLAY.includes(x.zone) && !x.facedown)

/** "you" for a card: who controls it (or is engaged with it), else the player its enemy is attacking. */
function youOf(g: Game, x: Inst): number {
	const h = holder(g, x)
	if (h >= 0) return h
	const j = current(g)
	return j?.k === 'activate' && (j.enemy === x.uid || j.enemy === x.host) ? j.target : x.owner >= 0 && x.zone === 'victory' ? x.owner : -1
}
function fitsEach(g: Game, x: Inst, t: Inst, e: Each, p: number): boolean {
	const ident = t.zone === 'identity'
	const ally = t.zone === 'play' && face(t).t === 'ally'
	const enemy = t.zone === 'engaged' || t.zone === 'villain'
	const hero = ident && g.players[t.owner].form === 'hero'
	const kind = { minion: t.zone === 'engaged', enemy, villain: t.zone === 'villain', ally, hero, identity: ident, heroOrAlly: hero || ally, friendly: ident || ally, character: ident || ally || enemy }[e.kind]
	if (!kind || (e.mine && (ident ? t.owner : t.ctrl) !== p)) return false
	if (e.trait && !hasAny(g, t.uid, [e.trait]) && plainTrait(face(t).n) !== e.trait) return false
	if (e.holds && !holding(g, t.uid, e.holds)) return false
	return !(e.tough && !t.tough) && !(e.left !== undefined && stat(g, t.uid, 'hp') - t.dmg !== e.left) && x.area === t.area
}
/** Does this card's bonus go to `t`? */
function getsIt(g: Game, x: Inst, t: Inst, w: Mod['who'], p: number): boolean {
	if (w === 'self') return x.uid === t.uid
	if (w === 'attached') return x.host === t.uid
	if (w === 'villain') return t.zone === 'villain'
	if (w === 'hero') return t.zone === 'identity' && t.owner === p
	if ('each' in w) return fitsEach(g, x, t, w.each, p)
	if ('card' in w) {
		const q = w.card
		const c = face(t)
		return t.owner < 0 && !t.facedown && !(q.other && x.uid === t.uid) && (!q.type || c.t === q.type) && (!q.name || sameName(c, q.name)) && (!q.trait || traitWords(c).includes(q.trait))
	}
	// "Thor gets +1 ATK" on a player's own card is about that player's identity, not about a villain or ally with the same name
	if (x.owner >= 0 && p >= 0 && [g.players[p].hero, g.players[p].alter].some((k) => sameName(card(k), w.name))) return t.zone === 'identity' && t.owner === p && sameName(face(t), w.name)
	return !t.facedown && sameName(face(t), w.name) && (x.owner < 0 || x.zone === 'identity' || t.zone !== 'identity' || t.owner === (x.owner >= 0 ? x.owner : p))
}
/** What all text in play adds to (or takes from) this stat. */
function bonusOf(g: Game, uid: number, s: Stat, base: number): number {
	const t = I(g, uid)
	let sum = 0
	for (const x of Object.values(g.insts)) {
		if (x.area !== t.area || x.facedown || !(IN_PLAY.includes(x.zone) || x.zone === 'victory')) continue
		const mods = textOf(x).mods
		if (!mods.length) continue
		const p = youOf(g, x)
		for (const m of mods) {
			if (m.stat !== s || (x.zone === 'victory' && !m.if?.some((q) => q.k === 'selfWon')) || !getsIt(g, x, t, m.who, p)) continue
			if (m.if && !m.if.every((q) => standing(g, x, q, p, uid))) continue
			let n = m.instead?.if.every((q) => standing(g, x, q, p, uid)) ? m.instead.n : m.n
			if (m.per) n *= tally(g, x, p, m.per, uid)
			if (m.cap !== undefined) n = Math.min(n, m.cap)
			if (m.perHero) n *= perHero(g, x.area)
			if (m.total !== undefined) n = Math.min(n, Math.max(0, m.total - base))
			sum += n
		}
	}
	return sum
}
/** Is `t` one of the cards a "cannot" is about? */
function isWhom(g: Game, x: Inst, t: Inst, w: Whom, p: number): boolean {
	if (typeof w === 'object' && 'engagedWith' in w) {
		if (t.area !== x.area || (t.zone !== 'engaged' && t.zone !== 'villain')) return false
		const pl = t.zone === 'engaged' ? g.players[t.ctrl] : undefined
		const theirs = !!pl && [pl.hero, pl.alter].some((k) => w.engagedWith.includes(card(k).n.toLowerCase()))
		return theirs !== !!w.not
	}
	if (typeof w === 'object' && 'scheme' in w) return t.area === x.area && (w.scheme === 'main' ? t.zone === 'main' : (t.zone === 'side' || (w.scheme === 'other' && t.zone === 'main')) && !(w.scheme !== 'side' && t.uid === x.uid))
	if (typeof w === 'object' && 'support' in w) return t.zone === 'play' && face(t).t === 'support' && (!w.mine || t.ctrl === p) && (!w.support || hasAny(g, t.uid, [w.support]))
	if (typeof w === 'object' && 'onFriends' in w) return face(t).t === 'attachment' && t.host !== undefined && (g.insts[t.host]?.zone === 'identity' || (g.insts[t.host]?.zone === 'play' && face(g.insts[t.host]).t === 'ally'))
	if (typeof w === 'object' && 'mass' in w) return t.zone === 'play' && t.ctrl === p && isMass(card(t.code))
	if (typeof w === 'object' && 'playerCards' in w) return t.owner >= 0 && !t.facedown && hasAny(g, t.uid, [w.playerCards])
	// "you" on a scheme or environment: every player
	if (w === 'hero' && p < 0) return t.zone === 'identity'
	return getsIt(g, x, t, w, p)
}
/** Does this damage, threat removal, ready… come from where the rule says? */
function comesFrom(g: Game, by: By, p: number, ctx?: Partial<Ctx>): boolean {
	const src = ctx?.src !== undefined ? g.insts[ctx.src] : undefined
	const c = src && face(src)
	const names = by.of ?? by.other
	if (names) {
		if (ctx?.player === undefined || !src || src.owner < 0) return false
		const pl = g.players[ctx.player]
		return [pl.hero, pl.alter].some((k) => names.includes(card(k).n.toLowerCase())) === !!by.of
	}
	if (by.you) return ctx?.player === p && !!src && src.owner >= 0
	if (by.not) {
		const pl = ctx?.player !== undefined && src && src.owner >= 0 ? g.players[ctx.player] : undefined
		return !(pl && [pl.hero, pl.alter].some((k) => by.not!.includes(card(k).n.toLowerCase())) && (!by.how || ctx?.how === by.how))
	}
	if (by.how) return ctx?.how === by.how
	if (by.friendly) return !!src && (src.zone === 'identity' || c!.t === 'ally')
	if (by.playerCard) return !!src && src.owner >= 0
	if (by.upgradesOf) return c?.t === 'upgrade' && traitWords(c).includes(by.upgradesOf)
	if (by.res) return !(c?.res ?? '').includes(by.res)
	return true
}
/** "… cannot …": the card that says this can't happen to (or be done by) `uid` right now. at: what the attack, thwart or defense is aimed at. */
export function banned(g: Game, act: Act, uid: number, ctx?: Partial<Ctx>, at?: number): Inst | undefined {
	const t = g.insts[uid]
	if (!t) return undefined
	for (const x of Object.values(g.insts)) {
		if (x.area !== t.area || x.facedown || !(IN_PLAY.includes(x.zone) || (act === 'cancel' && x.uid === uid))) continue
		const rules = textOf(x).rules
		if (!rules.some((r) => r.k === 'no' && r.act === act)) continue
		const p = youOf(g, x)
		for (const r of rules) {
			if (r.k !== 'no' || r.act !== act || !isWhom(g, x, t, r.who, p) || (r.by && !comesFrom(g, r.by, p, ctx))) continue
			if (r.at) {
				const o = at !== undefined ? g.insts[at] : undefined
				if (typeof r.at === 'object') {
					const name = r.at.hosting
					if (!o || !attachments(g, o.uid).some((a) => sameName(face(a), name))) continue
				} else if (!o || !{ self: o.uid === x.uid, attached: o.uid === x.host, villain: o.zone === 'villain', minion: o.zone === 'engaged', side: o.zone === 'side' }[r.at]) continue
			}
			if (!r.if || r.if.every((q) => standing(g, x, q, p, uid))) return x
		}
	}
	return undefined
}
/** Says so in the log when it is banned. */
function stopped(g: Game, act: Act, uid: number, what: string, ctx?: Partial<Ctx>): boolean {
	const x = banned(g, act, uid, ctx)
	if (x) log(g, `${nameOf(g, uid)} ${what}${x.uid === uid ? '' : ` (${face(x).n})`}.`)
	return !!x
}
/** "cannot take more than N damage from a single attack", "cannot have more than N sustained damage" */
function mostDamage(g: Game, uid: number, n: number, ctx: Ctx): number {
	const t = I(g, uid)
	for (const x of table(g, t.area))
		for (const r of rulesOn(g, x, 'most')) {
			if (!isWhom(g, x, t, r.who, youOf(g, x))) continue
			const max = r.n * (r.perHero ? perHero(g, x.area) : 1)
			const j = current(g)
			if (r.of === 'total') n = Math.min(n, max - t.dmg)
			else if (ctx.how === 'attack') n = Math.min(n, max - (j?.k === 'power' ? (j.hits?.[uid] ?? 0) : 0))
		}
	return Math.max(0, n)
}
/** Rules of one kind, on any card in play, that are about this card right now. */
function rulesAbout<K extends 'less' | 'ignore' | 'blank'>(g: Game, uid: number, k: K): { x: Inst; r: Extract<Rule, { k: K }>; p: number }[] {
	const t = g.insts[uid]
	return !t ? [] : table(g, t.area).flatMap((x) =>
		textOf(x).rules.flatMap((r) => {
			if (r.k !== k) return []
			const q = r as Extract<Rule, { k: K }>
			const { who, if: when } = r as Extract<Rule, { k: 'less' | 'ignore' | 'blank' }>
			const p = youOf(g, x)
			return isWhom(g, x, t, who, p) && (!when || when.every((c) => standing(g, x, c, p, uid))) ? [{ x, r: q, p }] : []
		}),
	)
}
/** "Wasp ignores the guard keyword, patrol keyword, and crisis icon" */
const ignores = (g: Game, uid: number, what: Ignored, basic = false) => rulesAbout(g, uid, 'ignore').some(({ r }) => r.what.includes(what) && (basic || !r.basic))
/** … or the card itself does: "remove 3 threat from a scheme, ignoring the patrol keyword and the crisis icon" */
const passes = (g: Game, uid: number | undefined, what: Ignored, src: number, basic = false) =>
	(!basic && asForm(g, what, src)) ||
	(uid !== undefined && ignores(g, uid, what, basic)) || (!basic && !!g.insts[src] && new RegExp(`ignoring [^.]*\\b${what === 'cri' ? 'crisis' : what}\\b`, 'i').test(C(g, src).x ?? ''))
/** "If you are Angel, this thwart ignores the crisis icon and the patrol keyword" */
function asForm(g: Game, what: Ignored, src: number) {
	const x = g.insts[src]
	// Crisis Averted: a wild counts as the mental
	if (x && what === 'cri' && /using a \[mental\] resource, this thwart ignores the crisis/i.test(C(g, src).x ?? '')) return /[mw]/.test(g.paid ?? '')
	const already = x && what === 'cri' && /already in (\w+ energy form), ignore crisis/i.exec(C(g, src).x ?? '')
	if (already) return !x.shifted && hasTrait(g, x.ctrl >= 0 ? x.ctrl : x.owner, already[1])
	const m = x && /If you are (\w+), this thwart ignores ([^.]*)/i.exec(C(g, src).x ?? '')
	return !!m && formCard(g, x.ctrl >= 0 ? x.ctrl : x.owner).n.toLowerCase() === m[1].toLowerCase() && m[2].toLowerCase().includes(what === 'cri' ? 'crisis' : what)
}
/** "takes -1 consequential damage after it attacks an enemy with Frostbite attached / a confused enemy / a minion, or thwarts a side scheme" */
function eased(g: Game, j: PowerJob): number {
	// Dagger: eased on any basic power while Cloak is in play
	const pair = (C(g, j.uid).x ?? '').match(/If (.+?) is in play, .+? takes -(\d+) consequential damage after (?:it|he|she) uses a basic power/i)
	if (pair) return table(g, I(g, j.uid).area).some((x) => face(x).n === pair[1]) ? Number(pair[2]) : 0
	const m = (C(g, j.uid).x ?? '').match(/takes -(\d+) consequential damage(?: \(\[cost\]\))? after (?:it|he|she) ([^.]+)/i)
	const t = j.pick!
	if (!m || !g.insts[t]) return 0
	const met = m[2].split(' or ').some((w) => {
		const held = w.match(/^attacks an enemy with (.+?) attached$/i)
		if (held) return j.mode === 'attack' && holding(g, t, held[1].toLowerCase())
		if (/^attacks a confused enemy$/i.test(w)) return j.mode === 'attack' && g.insts[t].conf > 0
		if (/^attacks a minion$/i.test(w)) return j.mode === 'attack' && C(g, t).t === 'minion'
		return /^thwarts a side scheme$/i.test(w) && j.mode === 'thwart' && /side_scheme$/.test(C(g, t).t)
	})
	return met ? Number(m[1]) : 0
}
/** "Reduce the damage X takes from each attack by 1" (once per attack, however many times it hits) */
function reduced(g: Game, uid: number, n: number, ctx: Ctx): number {
	if (ctx.how !== 'attack' && ctx.how !== 'cons') return n
	const j = current(g)
	const mine = j?.k === 'power' ? j : undefined
	if (ctx.how === 'attack' && mine?.hits?.[uid] !== undefined) return n
	const src = g.insts[ctx.src]
	const by = mine?.uid ?? ctx.src
	const was = n
	for (const { x, r, p } of rulesAbout(g, uid, 'less')) {
		if ((r.from === 'cons') !== (ctx.how === 'cons') || (r.from === 'enemyAttack' && !['villain', 'engaged'].includes(src?.zone ?? ''))) continue
		if (r.foe && ((g.insts[by] && hasAny(g, by, [r.foe])) || (r.card && src && hasAny(g, ctx.src, [r.foe])))) continue
		if (r.ranged && ((j && 'gains' in j && j.gains.includes('ranged')) || (g.insts[by] && kw(g, by, 'ranged')))) continue
		n -= r.n === 'def' ? (p >= 0 ? stat(g, g.players[p].ident, 'def') : 0) : r.n
		if (n < was) log(g, `${face(x).n} reduces the damage to ${nameOf(g, uid)}.`)
	}
	return Math.max(0, n)
}
/** Allies who fight for the villain and minions who fight for you, for as long as the card that says so is on them; and blank text boxes. */
function turnSides(g: Game) {
	const all = Object.values(g.insts)
	for (const x of all) {
		if (x.facedown || (x.zone !== 'play' && x.zone !== 'engaged')) continue
		const t = card(x.code).t
		if (t !== 'ally' && t !== 'minion') continue
		const into = t === 'ally' ? 'minion' : 'ally'
		let by: Inst | undefined
		let rule: Extract<Rule, { k: 'turn' }> | undefined
		for (const a of attachments(g, x.uid)) if (!by && (rule = textOf(a).rules.find((r): r is Extract<Rule, { k: 'turn' }> => r.k === 'turn' && r.into === into))) by = a
		if (!!by === !!x.as) continue
		const p = by && by.ctrl >= 0 ? by.ctrl : x.ctrl
		x.as = rule && by ? { t: into, ...(rule.trait ? { tr: rule.trait } : {}) } : undefined
		x.zone = face(x).t === 'minion' ? 'engaged' : 'play'
		x.ctrl = p
		x.ex = false
		log(g, by ? `${nameOf(g, by.uid)}: ${nameOf(g, x.uid)} is now ${into === 'minion' ? 'a minion engaged with' : 'an ally of'} ${g.players[p]?.name}.` : `${nameOf(g, x.uid)} is ${t === 'ally' ? 'an ally' : 'a minion'} again.`, p)
		if (x.zone === 'engaged') tell(g, 'engages', x.uid)
	}
	const any = all.some((x) => IN_PLAY.includes(x.zone) && (x.hush || textOf(x).rules.some((r) => r.k === 'blank')))
	for (const x of all) {
		if (!any && !x.blank) continue
		const by = any && IN_PLAY.includes(x.zone) && !parse(card(x.code)).rules.some((r) => r.k === 'neverBlank') ? rulesAbout(g, x.uid, 'blank')[0] : undefined
		const mute = !!by || (!!x.hush && IN_PLAY.includes(x.zone))
		if (mute === !!x.blank) continue
		x.blank = mute ? true : undefined
		if (by) log(g, `${nameOf(g, x.uid)}'s text box is blank (${nameOf(g, by.x.uid)}).`)
	}
}
/** "While White Queen is engaged with you, you are confused": it comes back however often it is spent, and ends with her. */
function holdStatus(g: Game) {
	for (const pl of g.players) {
		const h = heroOf(g, pl.id)
		for (const s of ['stun', 'conf'] as const) {
			const held = !!h.held?.includes(s)
			const by = pl.out || kw(g, h.uid, 'stalwart') || banned(g, s, h.uid) ? undefined : table(g, pl.area).find((x) => rulesOn(g, x, 'afflict').some((r) => r.s === s) && holder(g, x) === pl.id)
			if (by && !h[s]) {
				h[s] = 1
				if (!held) log(g, `${heroName(g, pl.id)} is ${s === 'stun' ? 'stunned' : 'confused'} while ${nameOf(g, by.uid)} is there.`, pl.id)
				h.held = [...new Set([...(h.held ?? []), s])]
			} else if (!by && held) {
				h[s] = 0
				h.held = h.held!.filter((q) => q !== s)
			}
		}
	}
}
/** Restricted cards beyond what this player may control (two, unless a card says more): they choose from these. */
function tooRestricted(g: Game, p: number): number[] {
	const mine = Object.values(g.insts).filter((x) => x.zone === 'play' && x.ctrl === p && !x.facedown)
	const weight = (x: Inst) => textOf(x).rules.find((r): r is Extract<Rule, { k: 'weighs' }> => r.k === 'weighs')?.n ?? (kw(g, x.uid, 'restricted') ? 1 : 0)
	const held = mine.filter((x) => weight(x))
	const sum = (l: Inst[]) => l.reduce((n, x) => n + weight(x), 0)
	if (sum(held) <= 2) return []
	const extra = [...textOf(heroOf(g, p)).rules, ...mine.flatMap((x) => textOf(x).rules)].filter((r): r is Extract<Rule, { k: 'moreRestricted' }> => r.k === 'moreRestricted')
	const room = 2 + extra.reduce((n, r) => n + (r.trait ? Math.min(r.n, sum(held.filter((x) => hasAny(g, x.uid, [r.trait!])))) : r.n), 0)
	return sum(held) > room ? held.filter((x) => !kw(g, x.uid, 'permanent')).map((x) => x.uid) : []
}
/** Player side schemes beyond the limit: 1 in play, 2 when three or four players started. */
function tooManySchemes(g: Game, ar: Area): number[] {
	const l = sides(g, ar.id).filter((x) => !x.doomed && face(x).t === 'player_side_scheme' && !textOf(x).rules.some((r) => r.k === 'freeScheme'))
	return l.length > (ar.players.length > 2 ? 2 : 1) ? l.map((x) => x.uid) : []
}
/** The rules of one kind on a card that count right now. */
function rulesOn<K extends Rule['k']>(g: Game, x: Inst, k: K, p = youOf(g, x)): Extract<Rule, { k: K }>[] {
	return textOf(x).rules.filter((r): r is Extract<Rule, { k: K }> => r.k === k && (!('if' in r) || !Array.isArray(r.if) || r.if.every((q) => standing(g, x, q, p))))
}

const heroOf = (g: Game, p: number) => I(g, g.players[p].ident)
export const formCard = (g: Game, p: number) => card(g.players[p].form === 'hero' ? g.players[p].hero : g.players[p].alter)
export const handSize = (g: Game, p: number) => Math.max(0, (formCard(g, p).hand ?? 5) + bonusOf(g, g.players[p].ident, 'hand', formCard(g, p).hand ?? 5))
/** draw up to the hand size; cards that "do not count toward your hand size" don't */
const drawUp = (g: Game, p: number) => draw(g, p, Math.max(0, handSize(g, p) - g.players[p].hand.filter((u) => !parse(C(g, u)).rules.some((r) => r.k === 'light')).length))
export const allyLimit = (g: Game, p: number) => Math.max(0, 3 + bonusOf(g, g.players[p].ident, 'ally', 3))
/** allies that count against the limit */
export const limited = (g: Game, p: number) => charactersOf(g, p).slice(1).filter((u) => !rulesOn(g, I(g, u), 'free', p).length)
export const threshold = (g: Game, area: number) => {
	const m = I(g, g.areas[area].main)
	const c = face(m)
	const more = c.thr ? attachments(g, m.uid).flatMap((a) => rulesOn(g, a, 'raise')).reduce((a, r) => a + r.n * m.ctr, 0) : 0
	return (c.thr ?? 0) * (has(c, 'thrF') ? 1 : perHero(g, area)) + more
}
export const enemies = (g: Game, area: number) => [...(g.areas[area].villains ?? [g.areas[area].villain]), ...minions(g, area).map((m) => m.uid)].filter((u) => g.insts[u])
export const schemes = (g: Game, area: number) => [g.areas[area].main, ...sides(g, area).map((s) => s.uid)]

function draw(g: Game, p: number, n: number) {
	const pl = g.players[p]
	for (let k = 0; k < n; k++) {
		if (!pl.deck.length) {
			// empty deck: shuffle the discard pile in and take an encounter card
			if (!pl.discard.length) break
			pl.deck = shuffle(g, pl.discard.splice(0))
			for (const u of pl.deck) I(g, u).zone = 'deck'
			log(g, `${pl.name} shuffles their discard pile into a new deck and is dealt an encounter card.`, p)
			dealTo(g, p)
			tell(g, 'deckReset', undefined, { area: pl.area, player: p })
		}
		const u = pl.deck.shift()!
		I(g, u).zone = 'hand'
		pl.hand.push(u)
		tell(g, 'inHand', u)
	}
}
/** announce something about a card (never while setting up) */
function tell(g: Game, on: Ev['on'], uid?: number, more: Partial<Ev> = {}): boolean {
	if (g.phase === 'setup') return false
	const x = uid !== undefined ? I(g, uid) : undefined
	let player = x ? (x.ctrl >= 0 ? x.ctrl : x.owner >= 0 ? x.owner : undefined) : undefined
	// an encounter card is attached by whoever reveals it
	if (on === 'attachedTo' && player === undefined) player = [...g.jobs].reverse().find((q) => q.k === 'reveal')?.player
	return emit(g, { on, area: x?.area ?? 0, player, card: uid, ...more })
}
/** A card is in play now: it entered play, engaged somebody, or was attached. The last one pushed resolves first. */
function entered(g: Game, uid: number) {
	const x = I(g, uid)
	if (x.owner < 0 && !x.ctr && !x.facedown) x.ctr = P(g, uid).starts ?? 0
	// a revealed obligation gets its Uses counters too (the Suggestions)
	if (face(x).t === 'obligation' && !x.ctr && !x.facedown) x.ctr = countersOn(face(x))
	// Teamwork: if another minion with that trait is in play, the new one activates (FFG's 2024 wording: only the new one)
	const team = x.zone === 'engaged' && !x.facedown && g.phase !== 'setup' ? P(g, uid).team : undefined
	if (team && minions(g, x.area).some((m) => m.uid !== uid && hasAny(g, m.uid, [team]))) {
		log(g, `Teamwork: ${nameOf(g, uid)} activates.`, x.ctrl)
		g.jobs.push({ ...activation(g, x.area, uid, x.ctrl, 'attack'), auto: true })
	}
	if (x.host !== undefined) tell(g, 'attachedTo', uid, { host: x.host })
	if (x.zone === 'engaged') tell(g, 'engages', uid)
	tell(g, 'enters', uid)
}
/** Ready a card, unless "when it would ready …, instead" says no. */
/** ctx: the effect that readies it (none: the end of the player phase). */
function readyCard(g: Game, uid: number, ctx?: Ctx) {
	const x = I(g, uid)
	if (x.ex && x.zone === 'identity' && g.players[x.owner].tired) return log(g, `${nameOf(g, uid)} can't ready until your next turn ends.`, x.owner)
	if (!x.ex || stopped(g, 'ready', uid, "can't ready", ctx)) return
	if (tell(g, 'readying', uid)) return
	x.ex = false
	tell(g, 'readied', uid)
}
/** Put counters on a card (or take them off) and let cards react. */
function bump(g: Game, uid: number, n: number) {
	const x = I(g, uid)
	// on the main scheme, card counters (knock counters…) are kept apart from acceleration tokens
	const key = x.zone === 'main' ? 'mctr' : 'ctr'
	// Lack of Chi: chi headed for Iron Fist lands on the obligation instead
	const trap = n > 0 && x.code.startsWith('64001') ? Object.values(g.insts).find((y) => y.code === '64026' && y.zone === 'play') : undefined
	if (trap) {
		log(g, `The chi goes to ${face(trap).n} instead.`)
		bump(g, trap.uid, n)
		if ((trap.ctr ?? 0) >= 4) discard(g, trap.uid)
		return
	}
	const was = x[key] ?? 0
	x[key] = Math.max(0, was + n)
	if (x[key] > was) tell(g, 'countUp', uid)
	else if (was > 0 && !x[key]) tell(g, 'countOut', uid)
}

function moveTo(g: Game, uid: number, zone: Zone, opts: { owner?: number; host?: number; quiet?: boolean } = {}) {
	const i = I(g, uid)
	// Photon Speed coming back to hand starts fresh
	if (zone === 'hand') i.shifted = undefined
	const gone = !opts.quiet && IN_GAME.has(i.zone) && !IN_GAME.has(zone) ? witnesses(g, { on: 'leaves', area: i.area, player: i.ctrl >= 0 ? i.ctrl : undefined, card: uid }) : null
	// "When … is defeated, return it to your hand": it was still defeated
	const fell = i.fall === 2 && !['play', 'engaged', 'side'].includes(zone) ? witnesses(g, { on: 'fell', area: i.area, player: i.zone === 'play' ? i.ctrl : (i.hit?.player ?? (i.ctrl >= 0 ? i.ctrl : undefined)), card: uid, hit: i.hit }) : null
	let pl = i.owner >= 0 ? g.players[i.owner] : null
	if (pl) {
		pl.hand = pl.hand.filter((u) => u !== uid)
		pl.deck = pl.deck.filter((u) => u !== uid)
		pl.discard = pl.discard.filter((u) => u !== uid)
		if (pl.special) {
			pl.special.deck = pl.special.deck.filter((u) => u !== uid)
			pl.special.discard = pl.special.discard.filter((u) => u !== uid)
		}
	}
	// a borrowed card goes back where it came from
	if (i.home !== undefined && zone !== 'hand' && zone !== 'deck') {
		i.owner = i.home
		i.home = undefined
		pl = i.owner >= 0 ? g.players[i.owner] : null
		if (!pl && zone === 'discard') zone = 'encDiscard'
	}
	// an Invocation card has a discard pile of its own
	// … and a Sense upgrade that leaves play goes to the bottom of its deck, wherever it was headed
	const under = !!pl?.special?.bottom && card(i.code).st === pl.special.set && !['play', 'spDeck'].includes(zone)
	if (under) zone = 'spDeck'
	if (zone === 'discard' && pl?.special && card(i.code).st === pl.special.set) zone = pl.special.open ? 'spDeck' : 'spDiscard'
	const ar = g.areas[i.area]
	ar.encDeck = ar.encDeck.filter((u) => u !== uid)
	ar.encDiscard = ar.encDiscard.filter((u) => u !== uid)
	for (const a of g.areas) {
		a.encDeck = a.encDeck.filter((u) => u !== uid)
		a.encDiscard = a.encDiscard.filter((u) => u !== uid)
	}
	i.zone = zone
	i.host = opts.host
	i.fall = undefined
	if (zone === 'discard' || zone === 'encDiscard' || zone === 'hand' || zone === 'deck' || zone === 'removed' || zone === 'victory' || under) {
		i.dmg = i.thr = i.ctr = i.stun = i.conf = i.tough = 0
		i.acc = undefined
		i.ex = false
		i.bonus = i.roundBonus = i.roundKw = undefined
		i.used = undefined
		i.as = i.blank = i.hush = undefined
		i.fall = i.doomed = i.hit = i.mute = undefined
		i.ctrl = i.owner
	}
	if (zone === 'victory') tell(g, 'toVictory', uid)
	if (zone === 'discard' && pl) pl.discard.push(uid)
	if (zone === 'hand' && pl) {
		pl.hand.push(uid)
		tell(g, 'inHand', uid)
	}
	if (zone === 'deck' && pl) pl.deck.unshift(uid)
	if (zone === 'spDeck') pl?.special?.deck[under ? 'push' : 'unshift'](uid)
	if (zone === 'spDiscard') pl?.special?.discard.push(uid)
	if (pl?.special && !pl.special.deck.length && pl.special.discard.length) {
		pl.special.deck = shuffle(g, pl.special.discard)
		pl.special.discard = []
		for (const u of pl.special.deck) I(g, u).zone = 'spDeck'
		log(g, `The ${pl.special.name} deck is reshuffled.`, pl.id)
	}
	if (zone === 'encDiscard') g.areas[i.area].encDiscard.push(uid)
	if (zone === 'encDeck') g.areas[i.area].encDeck.unshift(uid)
	if (fell) announce(g, fell)
	if (gone) announce(g, gone)
}
/** This card counts as that player's while it is in their hand or deck (moveTo() gives it back). */
function lend(g: Game, uid: number, p: number) {
	const x = I(g, uid)
	if (x.owner === p) return
	const from = x.owner >= 0 ? g.players[x.owner] : undefined
	if (from) for (const z of ['hand', 'deck', 'discard'] as const) from[z] = from[z].filter((u) => u !== uid)
	x.home ??= x.owner
	x.owner = x.ctrl = p
}
const IN_GAME = new Set<Zone>(['play', 'engaged'])

/** Silk: the encounter cards tucked under her identity */
export const silkUnder = (g: Game, p: number) => stashed(g, g.players[p].ident).filter((x) => x.owner < 0)
/** … those from the same encounter set as this card */
const silkMatch = (g: Game, p: number, u: number) => silkUnder(g, p).filter((x) => !!face(x).st && face(x).st === C(g, u).st).map((x) => x.uid)
/** Player cards tuck here; Silk Sense Overload takes what they would tuck under her. */
function silkTuck(g: Game, p: number, uid: number, ctx: Ctx) {
	const over = Object.values(g.insts).find((x) => x.code === '52028' && x.zone === 'play')
	const host = over?.uid ?? g.players[p].ident
	moveTo(g, uid, 'removed', { host })
	log(g, `${nameOf(g, uid)} is tucked under ${nameOf(g, host)}.`, p)
	pushSteps(g, [{ k: 'silk', do: 'limit' }], { ...ctx, player: p })
}
/** A player card effect takes a tucked card away (Hunting the Spider-Bride bites back). */
function silkDrop(g: Game, p: number, uid: number, ctx: Ctx) {
	const bites = I(g, uid).code === '52031'
	log(g, `${nameOf(g, uid)} is discarded from under ${nameOf(g, g.players[p].ident)}.`, p)
	moveTo(g, uid, 'encDiscard')
	if (bites) pushSteps(g, [{ k: 'dmg', n: 2, to: 'hero' }], { ...ctx, player: p })
}
function silk(g: Game, j: Extract<Job, { k: 'steps' }>, s: Extract<Step, { k: 'silk' }>, next: () => boolean): boolean {
	const ctx = j.ctx
	const p = ctx.player
	const ar = g.areas[ctx.area]
	const srcName = nameOf(g, ctx.src)
	const her = g.players.find((q) => q.set === 'silk')?.id ?? p
	/** true: answered (or only one to choose) */
	const choose = (opts: number[], kind: 'target' | 'searchPick', text: string, skip = false): number | undefined => {
		if (j.pick !== undefined && opts.includes(j.pick)) {
			const u = j.pick
			j.pick = undefined
			return u
		}
		if (opts.length === 1 && !skip) return opts[0]
		const base = { who: p, options: opts, text: `${srcName}: ${text}`, card: ctx.src, ...(skip ? { skip: true } : {}) }
		ask(g, kind === 'target' ? { ...base, kind, why: 'choose' } : { ...base, kind })
		return undefined
	}
	/** done with this step, then tuck it */
	const tuck = (q: number, uid: number) => {
		j.i++
		silkTuck(g, q, uid, ctx)
		return false
	}
	switch (s.do) {
		case 'sense':
			return ctx.that !== undefined && g.insts[ctx.that]?.owner < 0 && ['boost', 'encDiscard'].includes(g.insts[ctx.that].zone) ? tuck(p, ctx.that) : next()
		case 'top': {
			const u = drawEncounter(g, ctx.area)
			return u === null ? next() : tuck(p, u)
		}
		case 'topDiscard': {
			const u = ar.encDiscard[ar.encDiscard.length - 1]
			return u === undefined ? next() : tuck(p, u)
		}
		case 'scoop': {
			const top = g.areas[g.players[her].area].encDeck.slice(0, 2)
			if (!top.length) return next()
			if (j.pick === undefined && top.length > 1) {
				ask(g, { who: her, kind: 'searchPick', options: top, text: `${srcName}: the top 2 encounter cards. Choose one to tuck.`, card: ctx.src })
				return false
			}
			const u = j.pick ?? top[0]
			j.pick = undefined
			return tuck(her, u)
		}
		case 'smooth': {
			const at = choose([...enemies(g, ctx.area), ...schemes(g, ctx.area)], 'target', 'choose an enemy or scheme.')
			if (at === undefined) return false
			for (let n = ar.encDeck.length + ar.encDiscard.length; n > 0; n--) {
				const u = drawEncounter(g, ctx.area)
				if (u === null) break
				if (C(g, u).st === C(g, at).st) return tuck(p, u)
				moveTo(g, u, 'encDiscard')
			}
			log(g, `${srcName}: no card from that encounter set turned up.`, p)
			return next()
		}
		case 'kick':
		case 'crawl': {
			const kick = s.do === 'kick'
			const opts = kick ? targetsFor(g, 'enemy', ctx, true) : targetsFor(g, 'scheme', ctx).filter((u) => I(g, u).thr > 0)
			if (!opts.length) return next()
			const at = choose(opts, 'target', kick ? 'choose an enemy.' : 'choose a scheme.')
			if (at === undefined) return false
			ctx.that = at
			j.i++
			pushSteps(g, kick ? [{ k: 'silk', do: 'match', then: [{ k: 'powerPlus', n: 2 }, { k: 'attackGains', kw: 'overkill' }] }, { k: 'dmg', n: 7, to: 'that' }] : [{ k: 'silk', do: 'match', then: [{ k: 'thwart', n: 3, from: 'that' }] }], ctx)
			return false
		}
		case 'match': {
			const opts = ctx.that === undefined ? [] : silkMatch(g, p, ctx.that)
			if (!opts.length) return next()
			const u = choose(opts, 'searchPick', 'you may discard a tucked card of the same encounter set.', true)
			if (u === undefined) return false
			j.i++
			pushSteps(g, s.then ?? [], ctx)
			silkDrop(g, p, u, ctx)
			return false
		}
		case 'spend': {
			const opts = silkUnder(g, p).map((x) => x.uid)
			if (!opts.length) return next()
			const u = choose(opts, 'searchPick', 'choose a tucked card to discard.')
			if (u === undefined) return false
			j.i++
			silkDrop(g, p, u, ctx)
			return false
		}
		case 'limit': {
			const over = Object.values(g.insts).find((x) => x.code === '52028' && x.zone === 'play')
			const held = over ? stashed(g, over.uid) : []
			if (over && held.length >= 3) {
				for (const x of held) moveTo(g, x.uid, 'encDiscard')
				moveTo(g, over.uid, 'removed')
				log(g, 'Silk Sense Overload is removed from the game.', p)
			} else if (over && held.length === 2) {
				const u = choose([over.uid], 'searchPick', 'you may discard Silk Sense Overload.', true)
				if (u === undefined) return false
				discard(g, u)
			}
			const mine = silkUnder(g, p).map((x) => x.uid)
			if (mine.length <= 4) return next()
			const u = choose(mine, 'searchPick', 'no more than 4 tucked cards. Choose one to discard.')
			if (u === undefined) return false
			silkDrop(g, p, u, ctx)
			return false
		}
		case 'swap': {
			const r = g.jobs.find((x): x is Extract<Job, { k: 'reveal' }> => x.k === 'reveal' && x.uid === ctx.that)
			const opts = r ? silkMatch(g, p, r.uid) : []
			if (!r || !opts.length) return next()
			const u = choose(opts, 'searchPick', 'choose the tucked card to reveal instead.')
			if (u === undefined) return false
			const old = r.uid
			moveTo(g, u, 'boost')
			I(g, u).area = r.area
			Object.assign(r, { uid: u, step: 0, asked: false, cancelled: false, toss: false, surge: false })
			return tuck(p, old)
		}
		case 'heal': {
			const n = silkUnder(g, p).length
			j.i++
			if (n) pushSteps(g, [{ k: 'heal', n, who: 'hero' }], ctx)
			return false
		}
		case 'hunt': {
			const mine = silkUnder(g, p)
			if (mine.length >= 4) moveTo(g, mine[Math.floor(rand(g) * mine.length)].uid, 'encDiscard')
			moveTo(g, ctx.src, 'removed', { host: g.players[p].ident })
			log(g, `${srcName} is tucked under ${nameOf(g, g.players[p].ident)}.`, p)
			return next()
		}
		case 'morlun':
			for (const q of g.players) for (const x of silkUnder(g, q.id)) if (x.code === '52031') moveTo(g, x.uid, 'encDiscard')
			return next()
		case 'stat': {
			const foe = s.stat === 'def' ? attackJob(g)?.enemy : (ctx.foe ?? ctx.that)
			const n = foe === undefined ? 0 : silkMatch(g, p, foe).length
			j.i++
			if (n) pushSteps(g, [{ k: 'powerPlus', n }], ctx)
			return false
		}
	}
}

/** Player cards lying facedown on this card (Highway Robbery): out of the game for now. */
const stashed = (g: Game, uid: number) => Object.values(g.insts).filter((x) => x.zone === 'removed' && x.host === uid)

/** Wonder Man's Ionic Physiology, and what is tucked under it */
const physiology = (g: Game, p: number) => Object.values(g.insts).find((x) => x.zone === 'play' && x.ctrl === p && card(x.code).n === 'Ionic Physiology')?.uid
export const ionicUnder = (g: Game, p: number) => {
	const u = physiology(g, p)
	return u === undefined ? [] : stashed(g, u)
}
/** Echo: the events tucked under her identity (another player's is lent to her, and goes back when discarded) */
export const echoUnder = (g: Game, p: number) => (I(g, g.players[p].ident).code.startsWith('60037') ? stashed(g, g.players[p].ident).filter((x) => x.owner === p) : [])
/** The Photographic Reflexes to discard so that this tucked event can be played (not one of those paying for it). */
function reflexes(g: Game, p: number, uid: number | undefined, not: number[]): number | undefined {
	if (uid === undefined || !echoUnder(g, p).some((x) => x.uid === uid)) return undefined
	return g.players[p].hand.filter((u) => !not.includes(u) && C(g, u).n === 'Photographic Reflexes').sort((a, b) => resourcesOf(g, a).length - resourcesOf(g, b).length)[0]
}
const keepReflexes = (g: Game, p: number, paidFor: number | undefined, exclude: number[]) => {
	const u = reflexes(g, p, paidFor, exclude)
	return u === undefined ? exclude : [...exclude, u]
}
function echo(g: Game, j: Extract<Job, { k: 'steps' }>, s: Extract<Step, { k: 'echo' }>, next: () => boolean): boolean {
	const ctx = j.ctx
	const p = ctx.player
	const pl = g.players[p]
	const srcName = nameOf(g, ctx.src)
	const under = echoUnder(g, p).map((x) => x.uid)
	const pick = (opts: number[], text: string) => {
		const u = j.pick
		if (u !== undefined && opts.includes(u)) {
			j.pick = undefined
			return u
		}
		ask(g, { who: p, kind: 'searchPick', options: opts, text: `${srcName}: ${text}`, card: ctx.src })
		return undefined
	}
	switch (s.do) {
		case 'tuck': {
			const u = ctx.that
			if (u !== undefined && g.players.some((q) => q.discard.includes(u))) {
				moveTo(g, u, 'removed', { host: pl.ident })
				lend(g, u, p)
				log(g, `${nameOf(g, u)} is tucked under ${nameOf(g, pl.ident)}.`, p)
			}
			const now = echoUnder(g, p).map((x) => x.uid)
			if (now.length <= 3) return next()
			const out = pick(now, 'no more than 3 tucked cards. Choose one to discard.')
			if (out === undefined) return false
			moveTo(g, out, 'discard')
			log(g, `${nameOf(g, out)} is discarded from under ${nameOf(g, pl.ident)}.`, p)
			return false
		}
		case 'take':
		case 'study': {
			const opts =
				s.do === 'take'
					? under
					: g.players.flatMap((q) => q.discard).filter((u) => (C(g, u).t === 'event' && (ASPECTS.includes(C(g, u).f) || C(g, u).f === 'basic')) || C(g, u).n === 'Photographic Reflexes')
			if (!opts.length) {
				log(g, `${srcName}: no card to take.`, p)
				return next()
			}
			const u = pick(opts, 'choose a card to add to your hand.')
			if (u === undefined) return false
			lend(g, u, p)
			moveTo(g, u, 'hand')
			log(g, `${pl.name} adds ${nameOf(g, u)} to their hand.`, p)
			return next()
		}
		case 'rez': {
			const n = Math.max(0, ...under.map((u) => C(g, u).cost ?? 0))
			next()
			if (n) pushSteps(g, [{ k: 'heal', n, who: 'hero' }], ctx)
			return false
		}
		case 'here':
			if (s.n && g.insts[ctx.src]) {
				I(g, ctx.src).thr += s.n
				log(g, `${s.n} threat is placed on ${srcName}.`, p)
			}
			return next()
		case 'boost': {
			const x = g.insts[ctx.src]
			next()
			if (!x || !Object.values(g.insts).some((y) => y.area === ctx.area && IN_PLAY.includes(y.zone) && face(y).n.toLowerCase() === s.name)) return false
			moveTo(g, x.uid, 'dealt')
			x.ctrl = p
			g.jobs.push({ k: 'reveal', area: ctx.area, player: p, uid: x.uid, step: 0, fromDeck: false })
			return false
		}
	}
}
/** tucked cards a player's table shows faceup */
export const shownUnder = (g: Game, p: number) => [...silkUnder(g, p), ...ionicUnder(g, p), ...echoUnder(g, p)]
function ionic(g: Game, j: Extract<Job, { k: 'steps' }>, s: Extract<Step, { k: 'ionic' }>, next: () => boolean): boolean {
	const ctx = j.ctx
	const p = ctx.player
	const host = physiology(g, p)
	const under = ionicUnder(g, p)
	const srcName = nameOf(g, ctx.src)
	if (host === undefined) return next()
	if (s.do === 'clear') {
		for (const x of under) moveTo(g, x.uid, 'discard')
		if (under.length) log(g, `${srcName}: ${under.length} tucked card${under.length === 1 ? '' : 's'} discarded.`, p)
		return next()
	}
	const opts =
		s.do !== 'tuck'
			? under.map((x) => x.uid)
			: under.length >= 3
				? []
				: g.players[p].discard.filter((u) => (C(g, u).t === 'event' || (s.res && C(g, u).t === 'resource')) && printedRes(g, u).includes('e'))
	j.picks ??= []
	if (j.pick !== undefined && opts.includes(j.pick)) {
		const u = j.pick
		j.pick = undefined
		j.picks.push(u)
		if (s.do === 'tuck') moveTo(g, u, 'removed', { host })
		else moveTo(g, u, s.do === 'take' ? 'hand' : 'discard')
		log(g, `${g.players[p].name} ${s.do === 'tuck' ? 'tucks' : s.do === 'take' ? 'takes back' : 'discards'} ${nameOf(g, u)}.`, p)
		const more = s.fill ? ionicUnder(g, p).length < 3 : j.picks.length < (s.n ?? 1)
		if (more) return false
	} else if (opts.length) {
		const what = s.do === 'tuck' ? 'tuck under Ionic Physiology' : s.do === 'take' ? 'add to your hand' : 'discard from Ionic Physiology'
		ask(g, { who: p, kind: 'searchPick', options: opts, ...(s.fill ? { skip: true } : {}), text: `${srcName}: choose a card to ${what}.`, card: ctx.src })
		return false
	} else if (!j.picks.length) log(g, `${srcName}: no card to ${s.do === 'tuck' ? 'tuck' : 'choose'}.`, p)
	ctx.did = j.picks.length > 0
	j.picks = undefined
	return next()
}

/** Discard a card from play (and everything attached to it). */
/** sure: the game itself takes it away (its host is gone, it is defeated). */
export function discard(g: Game, uid: number, sure = false) {
	const i = g.insts[uid]
	if (!i) return
	if (!sure && IN_PLAY.includes(i.zone) && (stopped(g, 'leave', uid, "can't leave play") || stopped(g, 'discard', uid, "can't be discarded"))) return
	// Frostbite: "After attached enemy … leaves play, set this card aside."
	if (sure && i.host !== undefined && /after attached enemy [^.]*leaves play, set this card aside/i.test(face(i).x ?? '')) return moveTo(g, uid, 'setAside')
	const gone = IN_GAME.has(i.zone) ? witnesses(g, { on: 'leaves', area: i.area, player: i.ctrl >= 0 ? i.ctrl : undefined, card: uid }) : null
	// Cybermods: "When attached minion would be discarded, shuffle it into the encounter deck instead."
	const reshuffled = i.zone === 'engaged' && attachments(g, uid).some((a) => /when attached minion would be discarded, shuffle it into the encounter deck/i.test((face(a).x ?? '').replace(/<[^>]+>|:/g, '')))
	for (const a of attachments(g, uid)) discard(g, a.uid, true)
	// Marked for Death: "When this scheme is defeated, return Mockingbird to her owner's hand."
	const back = /when this scheme is defeated, return .+? to (?:her|his|its|their) owner's hand/i.test(face(i).x ?? '') && i.thr <= 0
	// Ruler of Limbo: "When this scheme is defeated, put Limbo into play under its owner's control."
	const freed = i.thr <= 0 ? face(i).x?.match(/when this scheme is defeated, put (.+?) into play under its owner's control/i)?.[1] : undefined
	for (const x of stashed(g, uid)) {
		if (x.owner >= 0 && face(x).n === freed) putIntoPlay(g, x.uid, x.owner)
		else moveTo(g, x.uid, back ? 'hand' : x.owner >= 0 ? 'discard' : 'encDiscard')
	}
	if (reshuffled) {
		const ar = g.areas[i.area]
		moveTo(g, uid, 'encDeck', { quiet: true })
		ar.encDeck = shuffle(g, ar.encDeck)
		log(g, `${face(i).n} is shuffled into the encounter deck.`)
	} else moveTo(g, uid, i.owner >= 0 ? 'discard' : 'encDiscard', { quiet: true })
	if (gone) announce(g, gone)
}

// ───────── Elektra: her Ninja deck and the facedown boost cards she is given ─────────
const NINJA = 'elektra_ninja_deck'
const ninjaPlayer = (g: Game) => g.players.findIndex((q) => q.special?.set === NINJA)
function holdBoost(g: Game, p: number, uid: number) {
	const i = I(g, uid)
	for (const a of g.areas) {
		a.encDeck = a.encDeck.filter((u) => u !== uid)
		a.encDiscard = a.encDiscard.filter((u) => u !== uid)
	}
	Object.assign(i, { zone: 'removed', host: g.players[p].ident, waiting: true, area: g.players[p].area })
	log(g, `${g.players[p].name} is given a facedown boost card.`, p)
}
/** A Ninja boost card while she uses a basic power: what it does, and back into the Ninja deck. Returns what it adds to the power. */
function ninjaBoost(g: Game, p: number, uid: number): number {
	const sp = g.players[p].special!
	const name = C(g, uid).n
	let more = 0
	if (name === 'Ninja Stars') draw(g, p, 2)
	else if (name === 'Ninja Strike') more = 3
	else if (name === 'Ninja Vanish') setStatus(g, g.players[p].ident, 'tough')
	for (const a of g.areas) {
		a.encDeck = a.encDeck.filter((u) => u !== uid)
		a.encDiscard = a.encDiscard.filter((u) => u !== uid)
	}
	Object.assign(I(g, uid), { zone: 'spDeck', host: undefined, waiting: undefined })
	sp.deck = shuffle(g, [...sp.deck, uid])
	log(g, `${name}${more ? ': +3 to this power' : ''}. It goes back into the Ninja deck.`, p)
	return more
}
/** Villainous on your hero: a boost card for this basic power, plus those waiting. Killer Instinct is always used, except on her own Ninja cards. */
function heroBoost(g: Game, p: number): number {
	const h = heroOf(g, p)
	if (g.players[p].form !== 'hero' || !kw(g, h.uid, 'villainous')) return 0
	const area = g.players[p].area
	const cards = Object.values(g.insts).filter((i) => i.waiting && i.host === h.uid).map((i) => i.uid)
	const fresh = drawEncounter(g, area)
	if (fresh !== null) cards.push(fresh)
	let total = 0
	for (const u of cards) {
		Object.assign(I(g, u), { waiting: undefined, host: undefined })
		if (C(g, u).st === NINJA) total += ninjaBoost(g, p, u)
		else {
			const n = boostOf(g, u) + icons(g, area, 'amp') + 1
			log(g, `Boost card: ${nameOf(g, u)}. Killer Instinct: +${n}.`, p)
			total += n
			moveTo(g, u, 'encDiscard')
		}
	}
	return total
}

function drawEncounter(g: Game, area: number): number | null {
	const ar = g.areas[area]
	if (!ar.encDeck.length) {
		if (!ar.encDiscard.length) return null
		ar.encDeck = shuffle(g, ar.encDiscard.splice(0))
		for (const u of ar.encDeck) I(g, u).zone = 'encDeck'
		// an empty encounter deck adds acceleration (1 per reshuffle) to the main scheme
		I(g, ar.main).ctr += 1
		tell(g, 'accel', ar.main)
		tell(g, 'encReset', undefined, { area })
		log(g, 'The encounter deck is reshuffled: +1 acceleration on the main scheme.')
	}
	const top = ar.encDeck.shift()
	if (top === undefined) return null
	I(g, top).icons = undefined
	return top
}

function dealTo(g: Game, p: number, uid?: number) {
	const ev: Ev = { on: 'dealing', area: g.players[p].area, player: p }
	if (g.phase !== 'setup' && onEvent(g, ev).length) g.jobs.push({ k: 'dealOne', player: p, step: 0, uid })
	else dealNow(g, p, uid)
}
function dealNow(g: Game, p: number, uid?: number) {
	const area = g.players[p].area
	const u = uid ?? drawEncounter(g, area)
	if (u === null) return
	g.areas[area].encDiscard = g.areas[area].encDiscard.filter((x) => x !== u)
	const i = I(g, u)
	i.zone = 'dealt'
	i.ctrl = p
	tell(g, 'dealtTo', u)
}

// ───────── setup ─────────

export interface PlayerSetup {
	name: string
	hero: string // hero set code
	deck: string[] // card codes (not the identity, not the obligation / nemesis)
	area?: number
}
export interface AreaSetup {
	scenario: string
	modular: string[]
	expert: boolean
	standard?: string
}
export interface Setup {
	mode: 'coop' | 'pvp'
	seed: number
	players: PlayerSetup[]
	areas: AreaSetup[]
}

const LABORS = 'hercules_labor_deck'

/** heroes who begin the game with a deck of their own */
const SPECIAL_DECKS: Record<string, { set: string; name: string; open?: true; bottom?: true; hidden?: true }> = { elektra: { set: 'elektra_ninja_deck', name: 'Ninja', hidden: true }, daredevil: { set: 'daredevil_sense_deck', name: 'Sense', bottom: true }, doctor_strange: { set: 'doctor_strange_invocation_deck', name: 'Invocation' }, storm: { set: 'storm_weather_deck', name: 'Weather', open: true } }

export function newGame(s: Setup): Game {
	const g: Game = {
		mode: s.mode,
		insts: {},
		next: 1,
		players: [],
		areas: [],
		phase: 'setup',
		active: 0,
		phaseArea: 0,
		round: 1,
		queue: [],
		jobs: [],
		log: [],
		rng: s.seed | 0,
	}
	s.areas.forEach((a, ai) => {
		const sc = scenarioById(a.scenario)
		if (!sc) throw new Error(`Unknown scenario ${a.scenario}`)
		g.areas.push({
			id: ai,
			players: [],
			first: 0,
			villainSeq: a.expert ? sc.expert : sc.standard,
			vStage: 0,
			villain: 0,
			schemeSeq: sc.schemes,
			mStage: 0,
			main: 0,
			encDeck: [],
			encDiscard: [],
			expert: a.expert,
			side: sc.pvp,
			scenario: sc.id,
		})
	})
	s.players.forEach((ps, pi) => {
		const h = heroes().find((x) => x.set === ps.hero)
		if (!h) throw new Error(`Unknown hero ${ps.hero}`)
		const area = ps.area ?? 0
		const p: Player = {
			id: pi,
			name: ps.name,
			area,
			hero: h.code,
			alter: h.alter,
			set: h.set,
			form: 'alter',
			flippedThisRound: false,
			ident: 0,
			deck: [],
			hand: [],
			discard: [],
			out: false,
			pool: '',
			done: false,
			leaderCards: [],
			nemesis: [],
		}
		g.players.push(p)
		g.areas[area].players.push(pi)
		p.ident = make(g, h.alter, pi, area, 'identity')
		for (const code of ps.deck) {
			const u = make(g, code, pi, area, 'deck')
			p.deck.push(u)
		}
		shuffle(g, p.deck)
		const sp = SPECIAL_DECKS[h.set]
		if (sp) p.special = { ...sp, deck: shuffle(g, setCards(sp.set).flatMap((c) => Array.from({ length: c.q }, () => make(g, c.c, sp.hidden ? -1 : pi, area, 'spDeck')))), discard: [] }
		for (const c of setCards(h.nemesis)) for (let k = 0; k < c.q; k++) p.nemesis.push(make(g, c.c, -1, area, 'setAside'))
	})
	// encounter decks
	s.areas.forEach((a, ai) => {
		const sc = scenarioById(a.scenario)!
		const ar = g.areas[ai]
		const std = a.standard ?? (g.mode === 'pvp' ? 'standard_pvp' : 'standard')
		const setsUsed = [...sc.sets, ...a.modular, std, ...(a.expert ? ['expert'] : [])]
		for (const set of setsUsed)
			for (const c of setCards(set)) {
				if (['villain', 'leader', 'main_scheme'].includes(c.t)) continue
				if (has(c, 'hid')) continue
				if (/Expert Mode Only/i.test(c.x ?? '') && !a.expert) continue
				if (/Standard Mode Only/i.test(c.x ?? '') && a.expert) continue
				for (let k = 0; k < c.q; k++) ar.encDeck.push(make(g, c.c, -1, ai, 'encDeck'))
			}
		for (const pi of ar.players) {
			const h = heroes().find((x) => x.set === g.players[pi].set)!
			if (h.obligation) ar.encDeck.push(make(g, h.obligation, -1, ai, 'encDeck'))
		}
		shuffle(g, ar.encDeck)
		ar.villain = make(g, ar.villainSeq[0], -1, ai, 'villain')
		if (kw(g, ar.villain, 'toughness')) I(g, ar.villain).tough = 1
		const main1 = card(ar.schemeSeq[0])
		ar.main = make(g, main1.back ?? main1.c, -1, ai, 'main')
		const m = I(g, ar.main)
		const mc = face(m)
		m.thr = (mc.bt ?? 0) * (has(mc, 'btF') ? 1 : perHero(g, ai)) + kw(g, ar.main, 'hinder')
		log(g, `${sc.name}: ${card(ar.villainSeq[0]).n} (${card(ar.villainSeq[0]).stage ?? ''}) and ${mc.n}.`)
	})
	// identity setup: cards that start in play are there before the first hand is drawn, searches come after the mulligans
	for (const p of g.players) if (p.set === 'spdr') make(g, '31001b', p.id, p.area, 'play')
	for (const p of g.players)
		for (const ab of parse(card(p.alter), card(p.hero).n).abilities.filter((a) => a.timing === 'setup')) {
			const src = p.ident
			for (const s of ab.steps) {
				if (s.k === 'ownAside') {
					const u = p.deck.find((u) => C(g, u).n.toLowerCase() === s.name)
					const c = setCards(p.set).find((c) => c.n.toLowerCase() === s.name)
					if (u !== undefined) moveTo(g, u, 'setAside')
					else if (c) make(g, c.c, p.id, p.area, 'setAside')
				}
				if (s.k !== 'bringIn') continue
				for (let k = 0; k < (s.n ?? 1); k++) {
					let u = p.deck.find((u) => C(g, u).n.toLowerCase() === s.name)
					// a permanent card isn't part of the deck, and an imported list may leave it out
					const own = u === undefined ? setCards(p.set).find((c) => c.n.toLowerCase() === s.name && has(c, 'perm') && !has(c, 'hid')) : undefined
					if (own) p.deck.push((u = make(g, own.c, p.id, p.area, 'deck')))
					if (u === undefined) continue
					putIntoPlay(g, u, p.id)
					if (s.ctr) I(g, u).ctr = s.ctr
					if (s.down) I(g, u).facedown = true
					log(g, `Setup: ${C(g, u).n} starts in play.`, p.id)
				}
			}
			// the other setups wait for their hero's job on the to-do list
			if (ab.steps.every((s) => ['search', 'shuffleOwnDeck', 'deckUntil', 'weather'].includes(s.k))) pushSteps(g, ab.steps, { area: p.area, player: p.id, src })
		}
	// Starting: added to the hand first and counted in it (the mulligan can still put it back)
	for (const p of g.players) {
		const first = p.deck.filter((u) => P(g, u).keywords.starting).slice(0, handSize(g, p.id))
		for (const u of first) moveTo(g, u, 'hand')
		draw(g, p.id, handSize(g, p.id) - first.length)
	}
	// scenario setup text (stage 1A) and villain setup
	for (const ar of g.areas) {
		const setupText = (card(ar.schemeSeq[0]).x ?? '').split(/<b>\s*Setup\s*:?\s*<\/b>:?/i)[1]
		if (ar.side) {
			// Civil War leaders: competitive mode reveals Choosing Sides; cooperative mode the leader's own side scheme
			const sc = scenarioById(ar.scenario)!
			const want = (u: number) => (g.mode === 'pvp' ? card(I(g, u).code).n === 'Choosing Sides' : C(g, u).t === 'side_scheme' && C(g, u).st === sc.sets[0])
			const u = ar.encDeck.find(want)
			if (u !== undefined) {
				ar.encDeck = ar.encDeck.filter((x) => x !== u)
				const i = I(g, u)
				i.zone = 'side'
				i.thr = (C(g, u).bt ?? 0) * (has(C(g, u), 'btF') ? 1 : perHero(g, ar.id))
				log(g, `Setup: ${C(g, u).n} is revealed.`)
			}
		} else if (setupText) {
			const clean = setupText.replace(/<[^>]+>/g, '').replace(/Advance to stage \dB\.?/i, '').trim()
			if (clean) pushSteps(g, effect(clean, []), { area: ar.id, player: ar.players[0], src: ar.main })
		}
		const v = parse(card(ar.villainSeq[0])).abilities.filter((a) => a.timing === 'setup')
		for (const ab of v) pushSteps(g, ab.steps, { area: ar.id, player: ar.players[0], src: ar.villain })
	}
	for (const p of g.players) g.queue.push({ who: p.id, kind: 'mulligan', text: `${p.name}: choose any cards to put back (mulligan), then draw back up.` })
	run(g)
	return g
}

// ───────── jobs ─────────

function pushSteps(g: Game, steps: Step[], ctx: Ctx) {
	if (steps.length) g.jobs.push({ k: 'steps', steps, ctx, i: 0 })
}
const ask = (g: Game, p: Prompt) => g.queue.push(p)

/** Run jobs until one needs an answer or the stack is empty. */
function run(g: Game) {
	let guard = 0
	while (!g.queue.length && g.phase !== 'over') {
		if (guard++ > 5000) throw new Error('loop')
		// "After you spend this card": on top of what it paid for
		for (const x of g.spent?.splice(0) ?? []) emit(g, { on: 'spent', area: g.players[x.player].area, player: x.player, card: x.card, paidFor: x.paidFor })
		// M.O.R.B.I.U.S.: as much damage as the resources his engaged hero just generated
		for (const x of g.made?.splice(0) ?? []) {
			const m = g.players[x.player].form === 'hero' && engaged(g, x.player).find((y) => y.code === '31027' && !y.blank)
			if (m) g.jobs.push({ k: 'steps', steps: [{ k: 'dmg', n: x.n, to: 'hero' }], ctx: { area: g.players[x.player].area, player: x.player, src: m.uid }, i: 0 })
		}
		checkState(g)
		if ((g.phase as string) === 'over' || g.queue.length) break
		const j = g.jobs[g.jobs.length - 1]
		if (!j) {
			advance(g)
			if (!g.jobs.length) break
			continue
		}
		const done = step(g, j)
		if (done) {
			const k = g.jobs.lastIndexOf(j)
			if (k >= 0) g.jobs.splice(k, 1)
		}
	}
}

/** Nothing left to resolve: move the round on (only at the end of a villain phase / at setup). */
function advance(g: Game) {
	if (g.phase === 'setup') {
		g.phase = 'player'
		g.phaseArea = 0
		startTurn(g, opener(g, 0) ?? g.areas[0].players[g.areas[0].first], true)
	}
	// during the player phase, the player acts; nothing to do
}

/** Who takes the first turn of the player phase: the first player, unless a card says otherwise (Field Commander). */
function opener(g: Game, area: number): number | undefined {
	const live = rotate(g.areas[area].players, g.areas[area].first).filter((p) => !g.players[p].out)
	return live.find((p) => Object.values(g.insts).some((x) => x.zone === 'play' && x.ctrl === p && rulesOn(g, x, 'firstTurn').length)) ?? live[0]
}
function startTurn(g: Game, p: number, newPhase = false) {
	g.active = p
	g.players[p].done = false
	g.banner = `${g.players[p].name}'s turn`
	log(g, `— ${g.players[p].name}'s turn (round ${g.round}) —`, p)
	emit(g, { on: 'turnBegins', area: g.players[p].area, player: p })
	if (newPhase) emit(g, { on: 'playerPhaseBegins', area: g.players[p].area })
}

/** "an Avenger ally", "a support with a cost of 2 or less", "an identity-specific event", "a [[Tech]] upgrade" */
export function cardFilter(what: string): (c: CardData) => boolean {
	// "a card with a printed [mental] resource"
	const icon = what.match(/^(.+?) with a printed \[(\w)\w*\] resource$/i)
	if (icon) {
		const f = cardFilter(icon[1])
		return (c) => f(c) && (c.res ?? '').includes(icon[2].toLowerCase())
	}
	const w = what.toLowerCase().replace(/\[\[|\]\]/g, '').replace(/^(a|an|1|one|the|any) /, '').replace(/ card$/, '').trim()
	if (/^(card|cards|any card)$/.test(w)) return () => true
	const cost = w.match(/with a (?:printed )?(?:resource )?cost of (\d+) or (less|more|lower|higher)/)
	const body = w.replace(/\s*with a (?:printed )?(?:resource )?cost of \d+ or \w+/, '').replace(/\s*(?:named|not named) .*$/, '').trim()
	const notNamed = what.match(/not named (.+)$/i)?.[1]?.toLowerCase()
	const alts = body.split(/\s+or\s+|,\s*/).map((x) => x.trim().replace(/^(a|an) /, '')).filter(Boolean)
	const TYPES = ['ally', 'event', 'upgrade', 'support', 'resource', 'player side scheme', 'minion', 'treachery', 'attachment']
	const ASP = ['aggression', 'justice', 'leadership', 'protection', 'basic', 'pool']
	// "a Doctor Strange card", "a Vision event": one of that hero's own cards
	const kit = what.toLowerCase().replace(/\s*not named .*$/, '').match(/^(?:an? )?(.+) (card|event|upgrade|support|ally)$/)
	const own = kit ? heroes().filter((h) => h.name.toLowerCase() === kit[1]).map((h) => h.set) : []
	if (own.length) return (c) => c.f === 'hero' && c.n.toLowerCase() !== notNamed && own.includes(c.st ?? '') && (kit![2] === 'card' || c.t === kit![2])
	const one = (a: string) => (c: CardData) => {
		// "S.H.I.E.L.D." reads like the traits below: spaces for dots
		const words = a.split(/\s+/)
		const type = TYPES.find((t) => a.endsWith(t)) ?? (TYPES.includes(words[words.length - 1]) ? words[words.length - 1] : undefined)
		// "1 Domino or POSSE card": a hero's name there means that hero's own cards
		if (alts.length > 1 && / card$/i.test(what) && c.f === 'hero' && heroes().some((h) => h.name.toLowerCase() === a && h.set === c.st)) return true
		if (type && c.t !== type.replace(/ /g, '_') && !(type === 'player side scheme' && c.t === 'player_side_scheme')) return false
		let rest = type ? a.slice(0, a.length - type.length).trim() : a
		if (!rest) return true
		if (/^identity-specific|^hero-specific/.test(rest)) {
			if (c.f !== 'hero') return false
			rest = rest.replace(/^(identity|hero)-specific\s*/, '')
		}
		const asp = ASP.find((x) => rest.startsWith(x))
		if (asp) {
			if (c.f !== asp) return false
			rest = rest.slice(asp.length).trim()
		}
		if (!rest) return true
		const tr = (c.tr ?? '').toLowerCase().replace(/\./g, ' ')
		const nm = c.n.toLowerCase()
		if (nm === rest || nm.startsWith(rest + ' ') || nm === rest.replace(/^copy of /, '')) return true
		return rest.replace(/\./g, ' ').trim().split(/\s+and\s+/).every((t) => tr.split(/\s+/).includes(t) || tr.includes(t + ' ') || tr.endsWith(t))
	}
	const fs = alts.map(one)
	return (c) => {
		if (notNamed && c.n.toLowerCase() === notNamed) return false
		if (cost) {
			const v = c.cost ?? 0
			if (/less|lower/.test(cost[2]) ? v > Number(cost[1]) : v < Number(cost[1])) return false
		}
		return fs.some((f) => f(c))
	}
}

/** A player side scheme goes next to the main scheme, with its starting threat. */
function layScheme(g: Game, x: Inst) {
	const c = face(x)
	if (c.t !== 'player_side_scheme') return
	x.zone = 'side'
	x.thr = (c.bt ?? 0) * (has(c, 'btF') ? 1 : perHero(g, x.area))
}
/** A player card goes into play under this player's control. */
function putIntoPlay(g: Game, u: number, p: number) {
	const x = I(g, u)
	moveTo(g, u, 'play')
	x.ctrl = p
	x.ex = false
	layScheme(g, x)
	const c = face(x)
	if (!x.ctr) x.ctr = countersOn(c)
	if (c.t === 'upgrade' || c.t === 'support') {
		const at = parse(c).attach
		if (at) x.host = attachHost(g, x.area, at) ?? undefined
	}
	entered(g, u)
}

/** An encounter card (already out of its pile) is put into play: no "When Revealed". A treachery is revealed instead. */
function encIntoPlay(g: Game, u: number, p: number, host?: number) {
	const x = I(g, u)
	const area = x.area
	const c = face(x)
	if (c.t === 'minion') {
		x.zone = 'engaged'
		if (kw(g, u, 'toughness')) x.tough = 1
	} else if (c.t === 'side_scheme') {
		x.zone = 'side'
		x.thr = (c.bt ?? 0) * (has(c, 'btF') ? 1 : perHero(g, area))
	} else if (c.t === 'attachment') {
		x.zone = 'attached'
		x.host = host ?? attachHost(g, area, parse(c).attach) ?? g.areas[area].villain
	} else if (c.t === 'environment') x.zone = 'env'
	else {
		x.zone = 'dealt'
		g.jobs.push({ k: 'reveal', area, player: p, uid: u, step: 0, fromDeck: false })
	}
	if (IN_PLAY.includes(x.zone)) entered(g, u)
}

/** run the waiting "at the end of …" effects */
function runLater(g: Game, fits: (w: 'phase' | 'round' | 'turn', ctx: Ctx) => boolean) {
	g.cheapNext = g.cheapNext?.filter((c) => !fits(c.until, { area: c.area, player: c.by, src: -1 }))
	const now = (g.later ?? []).filter((l) => fits(l.when, l.ctx))
	if (!now.length) return
	g.later = (g.later ?? []).filter((l) => !now.includes(l))
	for (const l of now.reverse()) pushSteps(g, l.steps, l.ctx)
}

/** Forced Actions on this player's cards that can still be used: they happen before the player phase ends. */
export function forcedLeft(g: Game, p: number): { uid: number; k: number; ab: Ability }[] {
	const pl = g.players[p]
	if (pl.out) return []
	return Object.values(g.insts)
		.filter((x) => x.area === pl.area && !x.facedown && ['play', 'attached'].includes(x.zone) && holder(g, x) === p)
		.flatMap((x) => P(g, x.uid).abilities.map((ab, k) => ({ uid: x.uid, k, ab })))
		.filter(({ uid, k, ab }) => ab.must && (!ab.form || ab.form === pl.form) && !usedUp(g, uid, k, ab) && canPayCost(g, p, uid, ab))
}

/** The end of a turn, then the next player's turn or the end of the player phase and the villain phase. */
function stepTurnEnd(g: Game, j: Extract<Job, { k: 'turnEnd' }>): boolean {
	const pl = g.players[j.player]
	const ar = g.areas[pl.area]
	if (j.step === 0) {
		// "the player phase cannot end until all possible forced actions among all players have been performed"
		if (!ar.players.some((p) => p !== pl.id && !g.players[p].out && !g.players[p].done)) {
			const f = ar.players.flatMap((p) => forcedLeft(g, p).map((o) => ({ ...o, p }))).find((o) => !j.forced?.includes(`${o.uid}.${o.k}`))
			if (f) {
				j.forced = [...(j.forced ?? []), `${f.uid}.${f.k}`]
				log(g, `${nameOf(g, f.uid)} (Forced Action): ${f.ab.text.replace(/^[^:]*:\s*/, '')}`, f.p)
				use(g, f.p, f.uid, f.k, f.ab, f.ab.steps, { area: ar.id, player: f.p, src: f.uid })
				return false
			}
		}
		j.step = 1
		for (const u of j.discard ?? []) if (pl.hand.includes(u)) moveTo(g, u, 'discard')
		pl.done = true
		if (pl.stuck) pl.stuck--
		if (pl.tired) pl.tired--
		emit(g, { on: 'turnEnds', area: ar.id, player: pl.id })
		runLater(g, (w, c) => w === 'turn' && c.player === pl.id)
		return false
	}
	if (j.step === 1) {
		const order = rotate(ar.players, ar.first).filter((p) => !g.players[p].out)
		const nxt = order.find((p) => !g.players[p].done)
		if (nxt !== undefined) {
			startTurn(g, nxt)
			return true
		}
		j.step = 2
		runLater(g, (w, c) => w === 'phase' && c.area === ar.id)
		return false
	}
	if (j.step === 2) {
		// end of this area's player phase: draw / ready
		j.step = 3
		endPlayerPhase(g, ar.id)
		emit(g, { on: 'playerPhaseEnds', area: ar.id })
		return false
	}
	if (g.mode === 'pvp' && ar.id === 0 && g.phaseArea === 0) {
		g.phaseArea = 1
		const f = opener(g, 1)
		if (f !== undefined) {
			startTurn(g, f, true)
			return true
		}
	}
	g.phase = 'villain'
	g.phaseArea = 0
	g.banner = 'Villain phase'
	// villain phases (area 0 then area 1)
	for (let a = g.areas.length - 1; a >= 0; a--) g.jobs.push({ k: 'villainPhase', area: a, step: 0 })
	g.jobs.unshift({ k: 'endRound' })
	return true
}

const rotate = <T>(a: T[], k: number) => [...a.slice(k), ...a.slice(0, k)]

function endPlayerPhase(g: Game, area: number) {
	for (const p of g.areas[area].players) {
		const pl = g.players[p]
		if (pl.out) continue
		setAside(g, p, 0)
		pl.pool = ''
		pl.sync = undefined
		pl.over = undefined
		pl.kin = undefined
		pl.gained = pl.gainedRound
		pl.tireless = undefined
		for (const x of Object.values(g.insts)) if (x.area === area && x.hush === 'phase') x.hush = undefined
		// discard down happened through the 'discardDown' prompt answered at end of turn
		drawUp(g, p)
		for (const x of Object.values(g.insts)) if (x.uid === pl.ident || (x.ctrl === p && x.zone === 'play')) readyCard(g, x.uid)
		for (const x of Object.values(g.insts)) if (x.area === area) x.bonus = undefined
		for (const x of Object.values(g.insts)) if (x.ctrl === p) x.used = x.used?.filter((n) => n >= 100) // keep round limits
	}
	for (const q of [...(g.plays ?? []), ...(g.shown ?? [])]) if (q.area === area) q.past = true
}

/** Field Commander: Cyclops upgrades on minions aren't temporary. */
const keeps = (g: Game, x: Inst) => (x.host !== undefined && g.insts[x.host]?.zone === 'engaged' && face(x).t === 'upgrade' && table(g, x.area).some((y) => face(y).st === face(x).st && rulesOn(g, y, 'keepTemp').some((r) => !r.trait))) || (x.ctrl >= 0 && rulesOn(g, I(g, g.players[x.ctrl].ident), 'keepTemp').some((r) => !!r.trait && traitWords(face(x)).includes(r.trait)))

function endRound(g: Game) {
	for (const x of Object.values(g.insts)) {
		x.bonus = x.roundBonus = x.roundKw = undefined
		x.hush = undefined
	}
	g.plays = undefined
	g.shown = undefined
	g.cheapNext = undefined
	for (const pl of g.players) pl.gained = pl.gainedRound = pl.tireless = pl.novaForce = undefined
	for (const ar of g.areas) {
		// Temporary cards
		for (const x of Object.values(g.insts)) if (x.area === ar.id && (x.zone === 'play' || x.zone === 'attached') && kw(g, x.uid, 'temporary') && !keeps(g, x)) discard(g, x.uid)
		const live = ar.players.filter((p) => !g.players[p].out)
		if (live.length) ar.first = (ar.first + 1) % ar.players.length
		while (g.players[ar.players[ar.first]]?.out && live.length) ar.first = (ar.first + 1) % ar.players.length
	}
	for (const p of g.players) {
		p.flippedThisRound = false
		p.leech = undefined
		p.done = false
		for (const x of Object.values(g.insts)) if (x.ctrl === p.id) x.used = undefined
	}
	for (const x of Object.values(g.insts)) x.used = undefined
	g.round++
	g.phase = 'player'
	g.phaseArea = 0
	const f = opener(g, 0)
	if (f !== undefined) startTurn(g, f, true)
}

/** One job step. Returns true when the job is finished. */
function step(g: Game, j: Job): boolean {
	switch (j.k) {
		case 'steps': {
			const done = stepEffect(g, j)
			if (j.cost) shareBill(g, j.ctx)
			return done
		}
		case 'villainPhase':
			return stepVillainPhase(g, j)
		case 'activate':
			return stepActivate(g, j)
		case 'reveal':
			return stepReveal(g, j)
		case 'endRound':
			if (!j.step) {
				j.step = 1
				for (const ar of [...g.areas].reverse()) if (!ar.result) emit(g, { on: 'roundEnds', area: ar.id })
				runLater(g, (w) => w === 'round' || w === 'phase')
				return false
			}
			endRound(g)
			return true
		case 'turnEnd':
			return stepTurnEnd(g, j)
		case 'event':
			return stepEvent(g, j)
		case 'power':
			return stepPower(g, j)
		case 'say':
			emit(g, j.ev)
			return true
		case 'place':
			return stepPlace(g, j)
		case 'dealOne':
			if (!j.step) {
				j.step = 1
				emit(g, { on: 'dealing', area: g.players[j.player].area, player: j.player })
				return false
			}
			if (!j.off) dealNow(g, j.player, j.uid)
			return true
		case 'discardDown':
			return true
		default:
			return true
	}
}

// ───────── villain phase ─────────

function stepVillainPhase(g: Game, j: Extract<Job, { k: 'villainPhase' }>): boolean {
	const ar = g.areas[j.area]
	if (ar.result || !ar.players.some((p) => !g.players[p].out)) return true
	const order = rotate(ar.players, ar.first).filter((p) => !g.players[p].out)
	/** announce a moment once; true while its cards still have to resolve */
	const tell = (on: Ev['on']) => {
		if (j.told?.includes(on)) return false
		j.told = [...(j.told ?? []), on]
		g.phaseArea = ar.id
		return emit(g, { on, area: ar.id })
	}
	if (j.step === 0 && tell('villainPhaseBegins')) return false
	if (j.step === 2 && tell('stepThree')) return false
	if (j.step === 4 && tell('villainPhaseEnds')) return false
	if (j.step === 0) {
		// 1. place threat on the main scheme
		j.step = 1
		g.phaseArea = ar.id
		const m = I(g, ar.main)
		const mc = face(m)
		const n = (mc.esc ?? 0) * (has(mc, 'escF') ? 1 : perHero(g, ar.id)) + m.ctr + icons(g, ar.id, 'acc')
		placeThreat(g, ar.main, n, { area: ar.id, player: order[0], src: ar.main })
		log(g, `Villain phase: ${n} threat on ${mc.n} (${m.thr}/${threshold(g, ar.id)}).`)
		g.banner = `Villain phase: +${n} threat`
		tell('stepOneDone')
		return false
	}
	if (j.step === 1) {
		// 2. the villain activates against each player, then that player's minions
		j.step = 2
		for (const p of [...order].reverse()) {
			const mode = g.players[p].form === 'hero' ? 'attack' : 'scheme'
			for (const mi of [...engaged(g, p)].reverse()) g.jobs.push({ ...activation(g, ar.id, mi.uid, p, mode), auto: true })
			g.jobs.push({ ...activation(g, ar.id, ar.villain, p, mode), auto: true, ...(ar.villains ? { counter: true as const } : {}) })
		}
		return false
	}
	if (j.step === 2) {
		// 3. deal encounter cards: 1 per player + 1 per hazard icon
		j.step = 3
		for (const p of order) dealTo(g, p)
		const haz = icons(g, ar.id, 'haz')
		for (let k = 0; k < haz; k++) dealTo(g, order[k % order.length])
		return false
	}
	if (j.step === 3) {
		// 4. reveal them, player by player, in the order dealt
		j.step = 4
		for (const p of [...order].reverse()) {
			const dealt = Object.values(g.insts)
				.filter((x) => x.zone === 'dealt' && x.ctrl === p)
				.map((x) => x.uid)
			for (const u of [...dealt].reverse()) g.jobs.push({ k: 'reveal', area: ar.id, player: p, uid: u, step: 0, fromDeck: true })
		}
		return false
	}
	return true
}

/** "Rhino attacks you. … that character is stunned" / "That attack gains overkill": it says so after the attack, but it is part of it. Takes those steps along. */
function trailingGains(j: { steps: Step[]; i: number }): string[] {
	const gains: string[] = []
	for (let s = j.steps[j.i]; s?.k === 'attackGains'; s = j.steps[++j.i]) gains.push(s.kw)
	return gains
}
function activation(g: Game, area: number, enemy: number, target: number, mode: 'attack' | 'scheme'): Extract<Job, { k: 'activate' }> {
	return { k: 'activate', area, enemy, target, mode, step: 0, boosts: [], extra: 0, gains: [], prevent: null }
}

const defense = (j: Extract<Job, { k: 'activate' }>, on: 'using' | 'used'): Ev => ({ on, area: j.area, player: j.target, card: j.defender, acts: ['defend'], basic: true, targets: [j.enemy] })

const dealsIndirect = (g: Game, uid: number) => /'s attacks deal indirect damage/i.test(C(g, uid).x ?? '') || attachments(g, uid).some((a) => /attached minion's attacks deal indirect damage/i.test(face(a).x ?? '')) ||
	Object.values(g.insts).some((y) => IN_PLAY.includes(y.zone) && traitWords(C(g, uid)).includes(/each attack from an? \[*(\w+)\]* enemy deals indirect damage/i.exec(face(y).x ?? '')?.[1].toLowerCase() ?? ''))

function stepActivate(g: Game, j: Extract<Job, { k: 'activate' }>): boolean {
	if (j.counter && !j.step) j.enemy = g.areas[j.area].villain
	const e = g.insts[j.enemy]
	const pl = g.players[j.target]
	if (j.step >= 6 || pl.out || !e || !(['villain', 'engaged'].includes(e.zone) || (j.friend && IN_PLAY.includes(e.zone)))) {
		// "+2 DEF for that attack" ends with the attack
		for (const b of j.undo ?? []) {
			const x = g.insts[b.uid]
			if (x?.bonus) x.bonus[b.stat] = (x.bonus[b.stat] ?? 0) - b.n
		}
		// Protect Humanity: Hercules stepped in for his ally
		const labor = j.labor !== undefined ? g.insts[j.labor] : undefined
		if (labor?.zone === 'play' && j.defender === g.players[j.target].ident) {
			bump(g, labor.uid, -1)
			if (!labor.ctr) moveTo(g, labor.uid, 'victory')
		}
		return true
	}
	const ename = nameOf(g, j.enemy)
	const isVillain = e.zone === 'villain'
	/** what cards that trigger on this activation want to know */
	const foeEv = (on: Ev['on'], card?: number): Ev => ({ on, area: j.area, player: j.target, attacker: j.enemy, card, foe: j.mode, undefended: j.mode === 'attack' && (j.defender === undefined || !IN_PLAY.includes(g.insts[j.defender]?.zone)) })
	const dealBoosts = (n: number) => {
		for (let k = 0; k < n; k++) {
			const b = drawEncounter(g, j.area)
			if (b === null) break
			I(g, b).zone = 'boost'
			I(g, b).host = j.enemy
			j.boosts.push(b)
			j.fresh = [...(j.fresh ?? []), b]
		}
	}
	/** "After an attacking enemy is given a facedown boost card": one card at a time */
	const given = () => {
		while (j.fresh?.length) {
			j.given = j.fresh.shift()
			if (j.mode === 'attack' && emit(g, foeEv('foeGiven', j.given))) return true
		}
		return false
	}
	if (j.step === 0) {
		if (j.auto) j.mode = pl.form === 'hero' ? 'attack' : 'scheme'
		if (e.held) return true
		if (stopped(g, 'activate', j.enemy, "can't activate") || (j.mode === 'attack' && stopped(g, 'attack', j.enemy, "can't attack"))) return true
		if (j.mode === 'attack' && e.stun) {
			e.stun--
			log(g, `${ename} is stunned: instead of attacking, the stun is removed.`)
			return true
		}
		if (j.mode === 'scheme' && e.conf) {
			e.conf--
			log(g, `${ename} is confused: instead of scheming, the confusion is removed.`)
			return true
		}
		// "When … would attack": it may scheme instead, or not happen at all
		if (!j.warned) {
			j.warned = true
			if (emit(g, foeEv('foeWould', pl.ident))) return false
		}
		if (!j.said) {
			j.said = true
			if (j.mode === 'attack') log(g, `${ename} attacks ${j.onAlly !== undefined ? nameOf(g, j.onAlly) : heroName(g, j.target)}.`, j.target)
			else log(g, `${ename} schemes against ${pl.name}.`, j.target)
			g.banner = `${ename} ${j.mode === 'attack' ? 'attacks' : 'schemes'}!`
			if (j.by !== undefined && j.mode === 'attack') {
				const waits = [...g.jobs].reverse().find((x) => x.k === 'steps' && x.ctx.src === j.by)
				if (waits?.k === 'steps') Object.assign(waits.ctx, { did: true, attacked: [...(waits.ctx.attacked ?? []), j.target] })
			}
			if (emit(g, foeEv('foeActs', pl.ident))) return false
		}
		j.step = 1
		// boost cards: the villain always; minions only with Villainous
		dealBoosts((isVillain || kw(g, j.enemy, 'villainous') ? 1 : 0) + j.extra + (e.fdBoost ?? 0))
		j.extra = e.fdBoost = 0
		if (j.mode === 'attack') openWindow(g, j.target, 'villainAttacksYou', { area: j.area, player: j.target, src: j.enemy })
		return false
	}
	if (j.step === 1) {
		if (given()) return false
		j.step = 2
		if (j.mode === 'attack') {
			const opts: number[] = []
			const h = heroOf(g, j.target)
			if (j.defender !== undefined) return false // already decided ("it attacks Helpful Bystander instead")
			const may = (u: number) => u !== j.onAlly && !banned(g, 'defend', u, undefined, j.enemy)
			if (pl.form === 'hero' && !h.ex && may(h.uid)) opts.push(h.uid)
			for (const a of allies(g, j.target)) if (!a.ex && may(a.uid)) opts.push(a.uid)
			// "must defend … with an ally they control, if able"
			const must = opts.some((u) => u !== h.uid) && rulesOn(g, e, 'allyMustDefend').length > 0
			if (must && opts[0] === h.uid) opts.shift()
			const atk = Math.max(0, stat(g, j.enemy, 'atk') + (j.plus ?? 0))
			const nb = j.boosts.length
			const def = opts.includes(h.uid) ? stat(g, h.uid, 'def') : 0
			const hit = `${atk} damage${nb ? ` + ${nb} facedown boost card${nb > 1 ? 's' : ''}` : ''}`
			if (opts.length)
				ask(g, {
					who: j.target,
					kind: 'defend',
					attacker: j.enemy,
					options: opts,
					text: `${ename} attacks you: ${hit}.${def ? ` Defending blocks ${def} of it.` : ''} ${must ? 'An ally must defend.' : 'Defend?'}`,
					...(must ? { must: true as const } : {}),
				})
		}
		return false
	}
	if (j.step === 2 && !(j as { told?: boolean }).told) {
		;(j as { told?: boolean }).told = true
		// nobody stepped in: the ally it was turned on takes it
		if (j.defender === undefined && j.onAlly !== undefined && g.insts[j.onAlly]?.zone === 'play') j.defender = j.onAlly
		if (j.mode === 'attack' && j.defender !== undefined && g.insts[j.defender] && [emit(g, { on: 'defending', area: j.area, player: j.target, card: j.defender, attacker: j.enemy }), I(g, j.defender).zone === 'identity' && emit(g, defense(j, 'using'))].some(Boolean)) return false
	}
	if (j.step === 2) {
		// turn the boost cards faceup, one at a time
		if (j.extra > 0) dealBoosts(j.extra)
		j.extra = 0
		if (given()) return false
		const b = j.boosts[j.turn ?? 0]
		if (b === undefined) {
			j.step = 3
			if (j.boosts.length) log(g, `Boost: +${j.boostTotal ?? 0} (${j.boosts.map((b) => nameOf(g, b)).join(', ')}).`, j.target)
			return false
		}
		if (!j.peek) {
			j.peek = true
			j.cancelBoost = undefined
			if (emit(g, foeEv('boosting', b))) return false
		}
		const off = j.noBoost ? 'both' : j.cancelBoost
		if (!off && !j.counted) {
			j.counted = true
			if (counting(g, [b])) return false
		}
		j.peek = j.counted = false
		if (off === 'card') {
			log(g, `${nameOf(g, b)} is discarded.`, j.target)
			j.boosts = j.boosts.filter((x) => x !== b)
			moveTo(g, b, 'encDiscard')
			return false
		}
		const owner = C(g, b).st === NINJA ? ninjaPlayer(g) : -1
		if (owner >= 0) {
			// while she defends she is using a basic power; otherwise the card goes to her
			j.boosts = j.boosts.filter((x) => x !== b)
			if (off === 'both') moveTo(g, b, 'encDiscard')
			else if (j.defender === g.players[owner].ident) j.heroDef = (j.heroDef ?? 0) + ninjaBoost(g, owner, b)
			else holdBoost(g, owner, b)
			return false
		}
		j.turn = (j.turn ?? 0) + 1
		const bc = C(g, b)
		let boost = off ? 0 : boostOf(g, b) + (j.perBoost ?? 0) + icons(g, j.area, 'amp') // amplify: each boost card gets 1 more
		emit(g, foeEv('boosted', b))
		const ab = has(bc, 'boostS') && off !== 'both' ? P(g, b).abilities.find((a) => a.timing === 'boost') : undefined
		for (const st of ab?.steps ?? []) {
			if (st.k === 'attackGains') j.gains.push(st.kw)
			else if (st.k === 'boostPlus') boost += st.unless && named(g, j.area, st.unless).length ? 0 : nval(g, st.n, j.area, 0, j.target, b)
			else if (st.k === 'extraBoost') {
				for (let k = 0; k < st.n; k++) {
					const nb = drawEncounter(g, j.area)
					if (nb !== null) {
						boost += boostOf(g, nb)
						moveTo(g, nb, 'encDiscard')
					}
				}
			} else if (st.k === 'revealThis') {
				j.boosts = j.boosts.filter((x) => x !== b)
				j.turn--
				g.jobs.push({ k: 'reveal', area: j.area, player: j.target, uid: b, step: 0, fromDeck: false })
			} else pushSteps(g, [st], { area: j.area, player: j.target, src: b, that: j.enemy, attack: j.enemy })
		}
		j.boostTotal = (j.boostTotal ?? 0) + boost
		return false
	}
	if (j.step === 3) {
		j.step = 4
		const boost = j.boostTotal ?? 0
		if (j.mode === 'scheme') {
			let n = Math.max(0, stat(g, j.enemy, 'sch') + boost + (j.plus ?? 0))
			const at = { area: j.area, player: j.target, src: j.enemy }
			if (j.removes) log(g, `${removeThreat(g, g.areas[j.area].main, n, at)} threat is removed from the main scheme instead.`, j.target)
			else {
				const on = j.onto !== undefined && g.insts[j.onto]?.zone === 'side' ? j.onto : g.areas[j.area].main
				// Stealth: "Place 1 threat from that activation here instead of on the main scheme"
				const suit = j.skim !== undefined ? g.insts[j.skim] : undefined
				if (suit?.zone === 'play' && n > 0 && suit.thr <= 5) {
					n--
					addThreat(g, suit, 1, at)
					log(g, `1 threat goes on ${nameOf(g, suit.uid)} instead.`, j.target)
				}
				placeThreat(g, on, n, at)
				j.dealt = n
				log(g, `${ename} places ${n} threat on ${on === g.areas[j.area].main ? 'the main scheme' : nameOf(g, on)}.`, j.target)
			}
		} else {
			let dmg = Math.max(0, stat(g, j.enemy, 'atk') + boost + (j.plus ?? 0))
			// a defender that is gone (a boost card defeated it) leaves the attack undefended
			const d = j.defender !== undefined && IN_PLAY.includes(g.insts[j.defender]?.zone) ? j.defender : undefined
			if (d) {
				const di = I(g, d)
				if (di.zone === 'identity') {
					const more = heroBoost(g, di.owner) + (j.heroDef ?? 0)
					if (more) {
						di.bonus = { ...(di.bonus ?? {}), def: (di.bonus?.def ?? 0) + more }
						j.undo = [...(j.undo ?? []), { uid: d, stat: 'def', n: more }]
					}
					j.exact = dmg === stat(g, d, 'def')
					dmg = Math.max(0, dmg - stat(g, d, 'def'))
					log(g, `${heroName(g, j.target)} defends (DEF ${stat(g, d, 'def')}).`, j.target)
					j.ctxSrc = d
				}
			}
			const victim = d ?? g.players[j.target].ident
			if (I(g, victim).zone === 'identity' && dmg > 0) openWindow(g, j.target, 'attackDamage', { area: j.area, player: j.target, src: j.enemy, attack: j.enemy })
			;(j as { dmg?: number; victim?: number }).dmg = dmg
			;(j as { victim?: number }).victim = victim
		}
		return false
	}
	if (j.step === 4) {
		const victim = (j as { victim?: number }).victim!
		// "X's attacks deal indirect damage": what is left after DEF is divided among the characters of the player it hits
		if (j.mode === 'attack' && !j.spread && (j.gains.includes('indirect') || dealsIndirect(g, j.enemy))) {
			j.spread = true
			const n = Math.max(0, Math.min((j as { dmg?: number }).dmg ?? 0, j.cap ?? Infinity) - (j.prevented === 'all' ? Infinity : (j.prevented ?? 0)))
			if (n && allies(g, j.target).length) {
				;(j as { dmg?: number }).dmg = n
				j.cap = j.prevented = undefined
				pushSteps(g, [{ k: 'spread', n, hit: true }], { area: j.area, player: j.target, src: j.enemy, how: 'attack' })
				return false
			}
		}
		const left = () => Math.max(0, Math.min((j as { dmg?: number }).dmg ?? 0, j.cap ?? Infinity) - (j.prevented === 'all' ? Infinity : (j.prevented ?? 0)))
		if (j.mode === 'attack' && !j.asked) {
			j.asked = true
			const n = left()
			if (n && emit(g, { on: 'hurting', area: j.area, player: j.target, card: victim, attacker: j.enemy, dealt: n, guarding: j.defender === victim, gains: [...j.gains, ...(kw(g, j.enemy, 'piercing') ? ['piercing'] : [])], hit: { src: j.enemy, player: j.target, how: 'attack', excess: 0, exact: false } })) return false
		}
		j.step = 5
		const after: Ev[] = []
		let back = 0
		if (j.mode === 'scheme') after.push({ ...foeEv('foeActed'), placed: j.dealt ?? 0 })
		if (j.mode === 'attack') {
			const dmg = left()
			const open = foeEv('foeActed', victim)
			const overkill = j.gains.includes('overkill') || kw(g, j.enemy, 'overkill') > 0
			const piercing = (j.gains.includes('piercing') || kw(g, j.enemy, 'piercing') > 0) && !kw(g, victim, 'against:blunt')
			const vi = g.insts[victim]
			if (vi) {
				if (piercing) dropTough(g, victim)
				const isAlly = vi.zone === 'play'
				const hpLeft = stat(g, victim, 'hp') - vi.dmg
				const dealt = damage(g, victim, dmg, { area: j.area, player: j.target, src: j.enemy, how: 'attack', ...(j.spread ? { indirect: true as const } : {}) })
				j.dealt = dealt
				if (dealt > 0 && j.gains.includes('stunOnDamage') && g.insts[victim]) setStatus(g, victim, 'stun')
				const beaten = !!g.insts[victim] && vi.dmg >= stat(g, victim, 'hp')
				const over = Math.max(0, dealt - hpLeft)
				if (dealt) after.push({ on: 'hurt', area: j.area, player: j.target, card: victim, attacker: j.enemy, dealt, hit: { src: j.enemy, player: j.target, how: 'attack', excess: over, exact: false, ...(j.spread ? { indirect: true as const } : {}) } })
				after.push({ ...open, dealt, excess: over, killed: beaten, hurt: dealt > 0 })
				for (const x of j.ends ?? []) if (!x.if || beaten) pushSteps(g, x.steps, x.ctx)
				if (isAlly && overkill && dealt > hpLeft) strike(g, g.players[j.target].ident, dealt - hpLeft, { area: j.area, player: j.target, src: j.enemy, how: 'attack' })
				log(g, `${ename} deals ${dealt} damage to ${nameOf(g, victim)}.`, j.target)
				// retaliate
				if (g.insts[victim] && vi.zone !== 'discard') {
					back = (j.gains.includes('ranged') && !kw(g, j.enemy, 'lose:ranged')) || kw(g, j.enemy, 'ranged') || ignores(g, j.enemy, 'retaliate') ? 0 : kw(g, victim, 'retaliate') + (j.heroRetaliate && victim === g.players[j.heroRetaliate.player].ident ? j.heroRetaliate.n : 0)
				}
			}
		}
		for (const b of j.boosts) if (g.insts[b]?.zone === 'boost') moveTo(g, b, 'encDiscard')
		for (const u of (j as { discardAfter?: number[] }).discardAfter ?? []) if (g.insts[u]) discard(g, u)
		j.step = 6
		// "After … attacks / schemes" comes once the defenders are done: the last one pushed goes first
		for (const ev of after.reverse()) emit(g, ev)
		if (j.mode === 'attack') {
			const d = j.defender
			if (d !== undefined && g.insts[d]?.zone === 'identity') emit(g, { ...defense(j, 'used'), form: massName(g, j.target) })
			if (d !== undefined && g.insts[d]) emit(g, { on: 'defended', area: j.area, player: j.target, card: d, attacker: j.enemy, dealt: j.dealt ?? 0, exact: j.exact })
			if (!j.dealt) for (const a of j.after ?? []) pushSteps(g, a.steps, a.ctx)
			strike(g, j.enemy, back, { area: j.area, player: j.target, src: victim })
		}
		return false
	}
	return true
}

const heroName = (g: Game, p: number) => formCard(g, p).n

// ───────── reveal ─────────

function stepReveal(g: Game, j: Extract<Job, { k: 'reveal' }>): boolean {
	// a defeated player's waiting cards were discarded with them
	if (j.step === 0 && g.players[j.player]?.out && g.insts[j.uid]?.zone !== 'dealt') return true
	const i = g.insts[j.uid]
	if (!i) return true
	const c = face(i)
	const pl = g.players[j.player]
	const ctx: Ctx = { area: j.area, player: j.player, src: j.uid }
	const pr = P(g, j.uid)
	if (j.step === 0) {
		j.step = 1
		g.spotlight = j.uid
		log(g, `${pl.name} reveals ${c.n} (${c.t.replace('_', ' ')}).`, j.player)
		g.banner = `${c.n}`
		i.ctrl = j.player
		if (pr.keywords.surge) j.surge = true
		if (c.t === 'treachery') openWindow(g, j.player, 'treachery', ctx)
		return false
	}
	const rj = j as { cancelled?: boolean; toss?: boolean; asked?: boolean; surged?: boolean }
	if (j.step === 1 && !rj.asked) {
		rj.asked = true
		if (!rj.cancelled) emit(g, { on: 'revealing', area: j.area, player: j.player, card: j.uid, fromDeck: j.fromDeck })
		return false
	}
	if (j.step === 1 && rj.toss) {
		// "cancel the effects of that card and discard it"
		log(g, `${c.n} is cancelled and discarded.`, j.player)
		discard(g, j.uid)
		g.spotlight = undefined
		return true
	}
	if (j.step === 1) {
		j.step = 2
		if ((j as { cancelled?: boolean }).cancelled) {
			log(g, `${c.n}'s When Revealed effects are cancelled.`, j.player)
		}
		switch (c.t) {
			case 'minion':
				i.zone = 'engaged'
				i.ctrl = j.player
				if (kw(g, j.uid, 'toughness')) i.tough = 1
				break
			case 'side_scheme':
			case 'player_side_scheme':
				i.zone = 'side'
				i.thr = (c.bt ?? 0) * (has(c, 'btF') ? 1 : perHero(g, j.area))
				break
			case 'attachment': {
				if (!pr.attach && (pr.rules.some((r) => r.k === 'turn') || c.st === LABORS)) {
					i.zone = 'boost' // its When Revealed says which ally it goes on
					break
				}
				// "Attach to the minion with … . If you cannot, this card gains surge."
				const none = !!pr.attach && /^the minion with/i.test(pr.attach) && pr.rules.some((r) => r.k === 'surgeIfLoose') && !minions(g, j.area).length
				// Cybermods without its minion: dig out any minion and attach to that one
				const dig = /if you cannot, discard cards from the top of the encounter deck until a minion is discarded/i.test(c.x ?? '') && !named(g, j.area, (pr.attach ?? '').toLowerCase()).some((u) => I(g, u).zone === 'engaged')
				let found: number | null = null
				if (dig)
					for (let n = g.areas[j.area].encDeck.length + g.areas[j.area].encDiscard.length; n > 0 && found === null; n--) {
						const u = drawEncounter(g, j.area)
						if (u === null) break
						if (C(g, u).t === 'minion') found = u
						else moveTo(g, u, 'encDiscard')
					}
				if (found !== null) {
					moveTo(g, found, 'engaged')
					I(g, found).ctrl = j.player
					I(g, found).area = j.area
					log(g, `${nameOf(g, found)} enters play engaged with ${g.players[j.player].name}.`, j.player)
				}
				const host = dig ? found : none ? null : attachHost(g, j.area, pr.attach)
				if (host) {
					i.zone = 'attached'
					i.host = host
					if (/give (him|her|it|the villain|.+?) a tough status card/i.test(c.x ?? '') && /^attach to/i.test(c.x ?? '')) setStatus(g, host, 'tough')
				} else {
					i.zone = 'encDiscard'
					if (pr.rules.some((r) => r.k === 'surgeIfLoose')) j.surge = true
				}
				if (found !== null) entered(g, found)
				break
			}
			case 'environment':
				i.zone = 'env'
				break
			case 'obligation':
				// one with lasting text stays in front of you; the others resolve and are discarded
				i.zone = pr.abilities.some((a) => a.timing !== 'whenRevealed' && a.timing !== 'boost') ? 'play' : 'boost'
				break
			default:
				i.zone = 'boost' // treachery / obligation: resolve, then discard
		}
		if (kw(g, j.uid, 'surge')) j.surge = true
		// "The first minion revealed each round gains surge"
		for (const x of table(g, j.area))
			for (const r of x.uid === j.uid ? [] : rulesOn(g, x, 'firstSurge')) {
				const fits = (u: number) => (r.what.startsWith('copy of ') ? sameName(C(g, u), r.what.slice(8)) : isWhat(g, u, r.what))
				if ((r.mine && holder(g, x) !== j.player) || !fits(j.uid)) continue
				if (!(g.shown ?? []).some((q) => q.area === j.area && !(r.per === 'phase' && q.past) && (!r.mine || q.player === j.player) && g.insts[q.uid] && fits(q.uid))) j.surge = true
			}
		g.shown = [...(g.shown ?? []), { uid: j.uid, player: j.player, area: j.area }]
		const inc = kw(g, j.uid, 'incite')
		if (inc) placeThreat(g, g.areas[j.area].main, inc, ctx)
		const hind = kw(g, j.uid, 'hinder')
		if (hind && (c.t === 'side_scheme' || c.t === 'main_scheme')) I(g, j.uid).thr += hind
		if (!(j as { cancelled?: boolean }).cancelled) {
			const form = pl.form
			const abs = pr.abilities.filter((a) => a.timing === 'whenRevealed' && (!a.revealForm || a.revealForm === form) && (!a.villain || nameOf(g, g.areas[j.area].villain) === a.villain))
			const stepsAll: Step[] = []
			for (const a of abs) if (canPayCost(g, j.player, j.uid, a)) stepsAll.push(...charge(a.cost), ...a.steps)
			if (stepsAll.length) g.jobs.push({ k: 'steps', steps: stepsAll, ctx: { ...ctx, surge: false }, i: 0 })
		}
		return false
	}
	if (j.step === 2) {
		j.step = 3
		const ii = g.insts[j.uid]
		if (c.t === 'minion' && ii?.zone === 'engaged' && kw(g, j.uid, 'quickstrike') && pl.form === 'hero') g.jobs.push(activation(g, j.area, j.uid, j.player, 'attack'))
		emit(g, { on: 'revealed', area: j.area, player: j.player, card: j.uid, fromDeck: j.fromDeck, resolved: !rj.cancelled })
		if (ii && IN_PLAY.includes(ii.zone)) entered(g, j.uid)
		return false
	}
	if (ii(g, j.uid)?.zone === 'boost') moveTo(g, j.uid, 'encDiscard')
	if (j.surge || (j as { surged?: boolean }).surged) {
		const nx = drawEncounter(g, j.area)
		if (nx !== null) {
			log(g, `Surge: ${pl.name} reveals another encounter card.`, j.player)
			I(g, nx).zone = 'dealt'
			I(g, nx).ctrl = j.player
			g.jobs.push({ k: 'reveal', area: j.area, player: j.player, uid: nx, step: 0, fromDeck: true })
			emit(g, { on: 'surging', area: j.area, player: j.player, card: j.uid })
			const k = g.jobs.indexOf(j)
			if (k >= 0) g.jobs.splice(k, 1)
			return false
		}
	}
	g.spotlight = undefined
	return true
}
const ii = (g: Game, uid: number) => g.insts[uid]

function attachHost(g: Game, area: number, what?: string): number | null {
	const ar = g.areas[area]
	if (!what) return ar.villain
	const w = what.toLowerCase().replace(/,? if able$/, '')
	const it = named(g, area, w).find((u) => ['villain', 'engaged'].includes(I(g, u).zone))
	if (it !== undefined) return it
	if (/villain/.test(w) || NAMES.villains.has(w)) return ar.villain
	if (/main scheme/.test(w)) return ar.main
	const [first, other] = w.split(' or else ')
	if (other) {
		const u = named(g, area, first).find((u) => I(g, u).zone === 'engaged')
		return u ?? (minions(g, area).length ? attachHost(g, area, other) : null)
	}
	if (/minion/.test(w)) {
		// "Attach to a Mystic minion"
		const tr = w.replace(/\[\[|\]\]/g, '').match(/^an? ([\w-]+) minion$/)?.[1]
		const m = minions(g, area).filter((x) => !tr || !NAMES.traits.has(tr) || hasAny(g, x.uid, [tr]))
		const hp = (x: Inst) => stat(g, x.uid, 'hp') - (/remaining hit points/.test(w) ? x.dmg : 0)
		return m.length ? m.sort((a, b) => hp(b) - hp(a))[0].uid : ar.villain
	}
	return ar.villain
}

// ───────── threat, damage, statuses ─────────

export function placeThreat(g: Game, uid: number, n: number, ctx: Ctx) {
	if (n <= 0) return
	const i = g.insts[uid]
	if (!i || !IN_PLAY.includes(i.zone)) return
	// "When threat would be placed on a scheme": wait for those cards
	if (onEvent(g, threatEv('threatening', i, n, ctx)).length) g.jobs.push({ k: 'place', uid, n, ctx, step: 0 })
	else addThreat(g, i, n, ctx)
}
const threatEv = (on: Ev['on'], i: Inst, n: number, ctx: Ctx): Ev => ({ on, area: i.area, player: ctx.player, card: i.uid, placed: n, hit: { src: ctx.src, player: ctx.player, how: ctx.how, basic: ctx.basic, excess: 0, exact: false } })
function addThreat(g: Game, i: Inst, n: number, ctx: Ctx) {
	i.thr += n
	emit(g, threatEv('threatened', i, n, ctx))
}
function stepPlace(g: Game, j: Extract<Job, { k: 'place' }>): boolean {
	const i = g.insts[j.uid]
	if (!i || !IN_PLAY.includes(i.zone)) return true
	if (!j.step) {
		j.step = 1
		emit(g, threatEv('threatening', i, j.n, j.ctx))
		return false
	}
	const n = j.less === 'all' ? 0 : Math.max(0, j.n - (j.less ?? 0))
	if (n < j.n - (j.moved ?? 0)) log(g, `${j.n - n - (j.moved ?? 0)} threat is prevented.`)
	if (n) addThreat(g, i, n, j.ctx)
	return true
}

export function removeThreat(g: Game, uid: number, n: number, ctx: Ctx, sure = false): number {
	const i = g.insts[uid]
	if (!i || n <= 0) return 0
	if (!sure && i.thr > 0 && stopped(g, 'threat', uid, 'keeps its threat', ctx)) return 0
	const before = i.thr
	const k = Math.min(n, before)
	i.thr -= k
	if (k > 0) announce(g, witnesses(g, threatEv('lifted', i, k, ctx)))
	if (i.thr <= 0 && k > 0) {
		i.hit = { src: ctx.src, player: ctx.player, how: ctx.how, basic: ctx.basic, excess: 0, exact: n === before }
		novaStrikes(g, i.hit)
		if (i.zone === 'side') i.doomed = true // defeated by checkState()
		else if (i.zone === 'main') {
			if (/if there is no threat here, the players win the game/i.test(face(i).x ?? '')) g.areas[i.area].result = 'win'
			else emit(g, { on: 'cleared', area: i.area, player: ctx.player, card: uid, hit: i.hit })
		}
	}
	return k
}

/** Deal damage, with tough statuses and "place it here instead" armour. Returns damage actually dealt. */
export function damage(g: Game, uid: number, n: number, ctx: Ctx, sure = false): number {
	if (g.insts[uid]?.zone === 'dealt') return 0 // Sidewinder slipped away before the hit landed
	const i = g.insts[uid]
	if (!i || n <= 0) return 0
	if (i.bonus?.shield) {
		log(g, `${nameOf(g, uid)} can't take damage this phase.`)
		return 0
	}
	if (stopped(g, 'damage', uid, "can't take damage", ctx)) return 0
	n = reduced(g, uid, n, ctx)
	if (!n) return 0
	if (i.tough > 0 && !sure && !ctx.thru) {
		log(g, `${nameOf(g, uid)}'s tough status card prevents the damage.`)
		dropTough(g, uid)
		return 0
	}
	// armour: "When any amount of damage would be dealt to X, place it here instead. Then, if there is at least N damage here, discard"
	if (!sure) for (const a of attachments(g, uid)) {
		const m = (face(a).x ?? '').replace(/<[^>]+>/g, '').match(ARMOUR)
		if (m) {
			a.dmg += n
			log(g, `${face(a).n} takes the ${n} damage instead.`)
			const full = a.dmg >= Number((g.areas[i.area].expert && (m[3] ?? m[7])) || (m[1] ?? m[2] ?? m[5] ?? m[6]))
			// Hidden in the Clutter: the enemy strikes back, and the card goes either way
			if (m[4] && full) g.jobs.push(activation(g, i.area, uid, ctx.player, 'attack'))
			if (full || m[4]) {
				log(g, `${face(a).n} is discarded.`)
				discard(g, a.uid)
			}
			return 0
		}
	}
	n = mostDamage(g, uid, n, ctx)
	if (!n) return 0
	i.dmg += n
	// Schadenfreude
	const leech = i.owner < 0 && (i.zone === 'villain' || i.zone === 'engaged') && (g.insts[ctx.src]?.owner ?? -1) >= 0 ? g.players[ctx.player] : undefined
	if (leech?.leech) {
		const k = heal(g, leech.ident, leech.leech)
		if (k) log(g, `${leech.name} heals ${k}.`, leech.id)
	}
	const over = i.dmg - stat(g, uid, 'hp')
	i.hit = { src: ctx.src, player: ctx.player, how: ctx.how, basic: ctx.basic, excess: Math.max(0, over), exact: over === 0, ...(ctx.indirect ? { indirect: true as const } : {}) }
	return n
}

const hurtEv = (g: Game, on: 'hurting' | 'hurt', uid: number, n: number, ctx: Ctx): Ev => {
	const h = on === 'hurt' ? I(g, uid).hit : undefined
	return { on, area: I(g, uid).area, player: ctx.player, card: uid, ...(ctx.how === 'attack' ? { attacker: ctx.src } : {}), dealt: n, hit: { src: ctx.src, player: ctx.player, how: ctx.how, basic: ctx.basic, excess: h?.excess ?? 0, exact: h?.exact ?? false, ...(ctx.indirect ? { indirect: true as const } : {}) } }
}
/** Damage that isn't a step (retaliate, overkill, consequential): waits its turn when a card cares, otherwise dealt now. */
function strike(g: Game, uid: number, n: number, ctx: Ctx) {
	if (n <= 0 || !g.insts[uid]) return
	if (onEvent(g, hurtEv(g, 'hurting', uid, n, ctx)).length) return pushSteps(g, [{ k: 'dmg', n, to: 'picks' }], { ...ctx, own: undefined, foe: undefined, picks: [uid] })
	const dealt = damage(g, uid, n, ctx)
	if (dealt) emit(g, hurtEv(g, 'hurt', uid, dealt, ctx))
}
/** Less damage (or a limit) for whatever is about to be hurt: by your attack, an effect, or an enemy's attack. */
function soften(g: Game, by: { less?: number | 'all'; cap?: number }) {
	const j = [...g.jobs].reverse().find((x) => ((x.k === 'power' || x.k === 'steps') && x.facing !== undefined) || x.k === 'activate')
	const add = (a: number | 'all' | undefined, n: number | 'all') => (a === 'all' || n === 'all' ? 'all' : (a ?? 0) + n)
	if (j?.k === 'power' || j?.k === 'steps') {
		const t = j.facing!
		if (by.less !== undefined) j.less = { ...(j.less ?? {}), [t]: add(j.less?.[t], by.less) }
		if (by.cap !== undefined) j.cap = { ...(j.cap ?? {}), [t]: Math.min(j.cap?.[t] ?? Infinity, by.cap) }
	} else if (j?.k === 'activate') {
		if (by.less !== undefined) j.prevented = add(j.prevented, by.less)
		if (by.cap !== undefined) j.cap = Math.min(j.cap ?? Infinity, by.cap)
	}
}
/** what is left of the damage to this card after soften() */
function softened(j: { less?: Record<number, number | 'all'>; cap?: Record<number, number>; facing?: number }, t: number, n: number): number {
	const less = j.less?.[t]
	n = less === 'all' ? 0 : Math.max(0, Math.min(n, j.cap?.[t] ?? Infinity) - (less ?? 0))
	if (j.less) delete j.less[t]
	if (j.cap) delete j.cap[t]
	j.facing = undefined
	return n
}
const statusEv = (g: Game, on: Ev['on'], uid: number): Ev => {
	const i = I(g, uid)
	return { on, area: i.area, card: uid, ...(i.zone === 'identity' ? { player: i.owner } : i.ctrl >= 0 ? { player: i.ctrl } : {}) }
}
function dropTough(g: Game, uid: number) {
	const i = I(g, uid)
	if (i.tough <= 0) return
	i.tough--
	emit(g, statusEv(g, 'toughOff', uid))
}

function setStatus(g: Game, uid: number, s: 'stun' | 'conf' | 'tough') {
	const i = g.insts[uid]
	if (!i) return
	if (s !== 'tough' && (kw(g, uid, 'stalwart') || stopped(g, s, uid, s === 'stun' ? "can't be stunned" : "can't be confused"))) return
	const more = textOf(i).rules.find((r) => r.k === 'toughs')
	const max = s === 'tough' ? (more?.k === 'toughs' ? (more.n ?? Infinity) : 1) : kw(g, uid, 'steady') ? 2 : 1
	const k = s
	// "When … would be stunned or confused, discard this card instead"
	if (s !== 'tough' && i[k] < max && emit(g, statusEv(g, 'statusing', uid))) return
	if (i[k] < max) {
		i[k]++
		emit(g, statusEv(g, 'statusOn', uid))
	}
	// a real status card, on top of one that only counts for now
	if (s !== 'tough' && i.held?.includes(s)) i.held = i.held.filter((q) => q !== s)
	if (s !== 'tough' && kw(g, uid, 'vulnerable')) discard(g, uid)
}

/** Counters it enters play with. */
const countersOn = (c: CardData) => parse(c).uses ?? parse(c).starts ?? 0

function heal(g: Game, uid: number, n: number | 'all'): number {
	const i = g.insts[uid]
	if (!i) return 0
	const k = n === 'all' ? i.dmg : Math.min(n, i.dmg)
	i.dmg -= k
	if ((k > 0 || n === 'all') && (i.zone === 'engaged' || i.zone === 'play')) i.doomed = undefined
	return k
}

/** The identity has this trait (printed, or gained this phase like Rocket Boots' Aerial). */
export function hasTrait(g: Game, p: number, trait: string): boolean {
	const t = trait.toLowerCase()
	const pl = g.players[p]
	if (/ energy form$/.test(t)) return energyForms(g, p).some((x) => !x.facedown && card(x.code).n.toLowerCase() + ' energy form' === t)
	if (/ (?:mass|suit) form$/.test(t)) return inMass(g, p, t.replace(/ (?:mass|suit) form$/, ''))
	return (formCard(g, p).tr ?? '').toLowerCase().replace(/\./g, ' ').split(/\s+/).includes(t) || (pl.gained ?? []).includes(t) || grantedTraits(g, pl.ident).includes(plainTrait(t))
}

/** The main scheme moves to its next stage: the A side's "When Revealed", then its B side. */
function advanceMain(g: Game, ar: Area, how: 'threat' | 'counters' | 'effect') {
	const m = I(g, ar.main)
	ar.mStage++
	if (ar.mStage >= ar.schemeSeq.length) {
		ar.result = 'lose'
		return
	}
	ar.advancedBy = how
	const front = card(ar.schemeSeq[ar.mStage])
	m.code = front.back ?? front.c
	m.mctr = 0
	const mc = face(m)
	m.thr = (mc.bt ?? 0) * (has(mc, 'btF') ? 1 : perHero(g, ar.id))
	m.thr += kw(g, m.uid, 'hinder')
	log(g, `The main scheme advances to ${mc.n} (${mc.stage}).`)
	g.banner = `${mc.n}: stage ${mc.stage}`
	const ctx = { area: ar.id, player: ar.players[ar.first], src: m.uid }
	for (const a of parse(mc).abilities.filter((x) => x.timing === 'whenRevealed').reverse()) pushSteps(g, a.steps, ctx)
	if (front.back) for (const a of parse(front).abilities.filter((x) => x.timing === 'whenRevealed').reverse()) pushSteps(g, a.steps, ctx)
}

/** Defeats, stage changes and the end of the game. */
function checkState(g: Game) {
	turnSides(g)
	holdStatus(g)
	for (const ar of g.areas) {
		if (ar.result) continue
		// "The first player gains control of …"
		for (const x of table(g, ar.id)) if (x.zone === 'play' && x.host === undefined && x.ctrl !== ar.players[ar.first] && rulesOn(g, x, 'firstPlayers').length) x.ctrl = ar.players[ar.first]
		// several villains: none leaves alone, the players win when every one is out of hit points
		if (ar.villains?.every((u) => I(g, u).dmg >= stat(g, u, 'hp'))) {
			ar.result = 'win'
			for (const u of ar.villains) I(g, u).zone = 'victory'
			log(g, 'Every villain is defeated!')
		}
		// villain defeated
		const v = ar.villains ? undefined : g.insts[ar.villain]
		const beaten = !!v && falls(g, v, v.dmg >= stat(g, ar.villain, 'hp') && !unbeatable(face(v)))
		const after = beaten && v ? witnesses(g, { on: 'fell', area: ar.id, player: v.hit?.player, card: v.uid, hit: v.hit }) : null
		if (v && beaten && ar.villainDeck) {
			// villain-deck scenarios (Morlock Siege): the defeated villain goes under Routed and the next one steps up
			ar.routed = [...(ar.routed ?? []), v.code]
			const need = Number((/if there are (\d+) villains under routed, the players win/i.exec(card(I(g, ar.main).code).x ?? '') ?? [])[1] ?? 3)
			log(g, `${face(v).n} is routed (${ar.routed.length}/${need}).`)
			if (ar.routed.length >= need || !ar.villainDeck.length) {
				ar.result = 'win'
				v.zone = 'victory'
			} else {
				const code = ar.villainDeck.shift()!
				v.code = code
				v.dmg = 0
				v.stun = 0
				v.conf = 0
				v.tough = kw(g, v.uid, 'toughness') ? 1 : 0
				for (const a of parse(card(code)).abilities.filter((x) => x.timing === 'whenRevealed')) pushSteps(g, a.steps, { area: ar.id, player: ar.players[ar.first], src: v.uid })
				g.banner = `${card(code).n} steps up!`
				// Routed: discard each minion that shares a title with the new villain; then he activates against each player
				for (const x of Object.values(g.insts)) if (x.area === ar.id && x.zone === 'engaged' && face(x).n === card(code).n) discard(g, x.uid)
				const order = rotate(ar.players, ar.first).filter((p) => !g.players[p].out)
				for (const p of [...order].reverse()) g.jobs.push(activation(g, ar.id, v.uid, p, g.players[p].form === 'hero' ? 'attack' : 'scheme'))
			}
		} else if (v && beaten) {
			ar.vStage++
			// the other side of a two-sided villain who can't be defeated (Collector, Hela) is not a stage
			while (ar.villainSeq[ar.vStage] && unbeatable(card(ar.villainSeq[ar.vStage]))) ar.vStage++
			if (after) announce(g, after)
			if (ar.vStage >= ar.villainSeq.length) {
				ar.result = 'win'
				log(g, `${nameOf(g, ar.villain)} is defeated!`)
				v.zone = 'victory'
			} else {
				const code = ar.villainSeq[ar.vStage]
				log(g, `${face(v).n} is defeated — stage ${card(code).stage} begins.`)
				v.code = code
				v.dmg = 0
				if (kw(g, v.uid, 'toughness')) v.tough = Math.max(v.tough, 1)
				for (const a of parse(card(code)).abilities.filter((x) => x.timing === 'whenRevealed')) pushSteps(g, a.steps, { area: ar.id, player: ar.players[ar.first], src: v.uid })
				g.banner = `${card(code).n} ${card(code).stage}`
			}
		}
		// main scheme completed
		const m = g.insts[ar.main]
		const full = !!m && !ar.result && m.thr >= threshold(g, ar.id) && threshold(g, ar.id) > 0
		if (m && !full) m.fall = undefined
		const waiting = full && (g.jobs.some((x) => x.k === 'event' && x.ev.on === 'completing' && x.ev.area === ar.id) || (!m.fall && ((m.fall = 1), emit(g, { on: 'completing', area: ar.id, card: m.uid }))))
		if (full && !waiting) {
			m.fall = undefined
			if (ar.mStage + 1 >= ar.schemeSeq.length || /players lose the game/i.test(face(m).x ?? '')) {
				ar.mStage++
				ar.result = 'lose'
				log(g, `${face(m).n} is completed: the villain wins.`)
			} else advanceMain(g, ar, 'threat')
		}
		// "If this stage is completed or there are no Morlock allies in play, the players lose the game."
		const noAllies = /there are no (\w+) allies in play, the players lose/i.exec(card(m?.code ?? '').x ?? '')
		if (m && !ar.result && noAllies && !g.jobs.length) {
			const tr = noAllies[1].toLowerCase()
			if (!Object.values(g.insts).some((x) => x.area === ar.id && x.zone === 'play' && face(x).t === 'ally' && (face(x).tr ?? '').toLowerCase().includes(tr))) {
				ar.result = 'lose'
				log(g, `There are no ${noAllies[1]} allies left in play: the villain wins.`)
			}
		}
		// minions, allies, side schemes
		for (const x of Object.values(g.insts)) {
			if (x.area !== ar.id) continue
			if (x.zone === 'engaged') {
				if (falls(g, x, !!x.doomed || x.dmg >= stat(g, x.uid, 'hp'))) defeated(g, x)
			} else if (x.zone === 'side') {
				if (x.doomed && x.thr > 0) x.doomed = undefined
				if (falls(g, x, !!x.doomed)) defeated(g, x)
			} else if (x.zone === 'env') envCounters(g, ar, x)
			else if (x.zone === 'play' && face(x).t === 'ally') {
				if (falls(g, x, x.dmg >= stat(g, x.uid, 'hp'))) defeated(g, x)
			} else if (x.zone === 'play' && P(g, x.uid).uses !== undefined && x.ctr <= 0 && (x.used?.length ?? 0) > 0) {
				log(g, `${face(x).n} has no counters left and is discarded.`, x.ctrl)
				discard(g, x.uid)
			}
		}
		// heroes
		for (const p of ar.players) {
			const pl = g.players[p]
			if (pl.out) continue
			const h = heroOf(g, p)
			if (falls(g, h, h.dmg >= stat(g, h.uid, 'hp'))) {
				const after = witnesses(g, { on: 'fell', area: ar.id, player: p, card: h.uid, hit: h.hit })
				pl.out = true
				log(g, `${heroName(g, p)} is defeated.`, p)
				for (const x of Object.values(g.insts)) if (x.ctrl === p && ['engaged', 'dealt'].includes(x.zone)) moveTo(g, x.uid, 'encDiscard')
				g.jobs = g.jobs.filter((jb) => !(jb.k === 'activate' && jb.target === p))
				g.queue = g.queue.filter((q) => q.who !== p)
				announce(g, after)
			}
		}
		if (!ar.result && ar.players.every((p) => g.players[p].out)) ar.result = 'lose'
	}
	// over the ally limit (it can also go down): choose one to discard
	for (const pl of g.players) {
		const max = allyLimit(g, pl.id)
		if (!pl.out && !g.areas[pl.area].result && limited(g, pl.id).length > max && !g.queue.some((q) => q.kind === 'allyLimit' && q.who === pl.id)) ask(g, { who: pl.id, kind: 'allyLimit', text: `You can have ${max} ${max === 1 ? 'ally' : 'allies'}: choose one to discard.` })
	}
	for (const pl of g.players) {
		const options = pl.out || g.areas[pl.area].result ? [] : tooRestricted(g, pl.id)
		if (options.length && !g.queue.some((q) => q.kind === 'allyLimit' && q.who === pl.id)) ask(g, { who: pl.id, kind: 'allyLimit', options, text: 'You have too many Restricted cards: choose one to discard.' })
	}
	for (const ar of g.areas) {
		const options = ar.result ? [] : tooManySchemes(g, ar)
		const who = firstPlayer(g, ar.id)
		if (options.length && who !== undefined && !g.queue.some((q) => q.kind === 'allyLimit' && q.who === who)) ask(g, { who, kind: 'allyLimit', options, text: 'Too many player side schemes in play: choose one to discard.' })
	}
	const done = g.areas.filter((a) => a.result)
	if (done.length && g.phase !== 'over') {
		if (g.mode === 'coop') {
			g.phase = 'over'
			g.winner = g.areas[0].result === 'win' ? 'heroes' : 'villain'
			g.banner = g.winner === 'heroes' ? 'Victory!' : 'Defeat'
		} else {
			const w = g.areas.find((a) => a.result === 'win')
			const l = g.areas.find((a) => a.result === 'lose')
			g.phase = 'over'
			// area 0 is the Registration team (it faces the Resistance leader), area 1 the Resistance team
			const team = (a: Area) => (a.id === 0 ? 'Registration' : 'Resistance')
			if (w) g.winner = team(w)
			else if (l) g.winner = team(g.areas[1 - l.id])
			g.banner = `${g.winner} wins!`
		}
		g.queue = []
		g.jobs = []
		g.spotlight = undefined
	}
}

/** "Collector cannot be defeated." (not "… while / unless …") */
const unbeatable = (c: CardData) => /cannot be defeated\s*(\.|$|<)/i.test((c.x ?? '').split('\n')[0]) && c.t === 'villain'

/**
 * A card with no hit points (or a side scheme with no threat) left: announce "would be defeated", then "when defeated".
 * True once it really is defeated; false while cards are still being used, or when one of them saved it.
 */
function falls(g: Game, x: Inst, dead: boolean): boolean {
	if (!dead || banned(g, 'defeat', x.uid) || banned(g, 'leave', x.uid)) {
		if (x.fall) x.fall = undefined
		return false
	}
	if (g.jobs.some((j) => j.k === 'event' && j.ev.card === x.uid && ['falling', 'defeat', 'cleared'].includes(j.ev.on))) return false
	const ev = { area: x.area, player: x.zone === 'identity' ? x.owner : x.zone === 'play' ? x.ctrl : (x.hit?.player ?? (x.ctrl >= 0 ? x.ctrl : undefined)), card: x.uid, hit: x.hit }
	if (!x.fall) {
		x.fall = 1
		x.had = attachments(g, x.uid).map((a) => face(a).n.toLowerCase())
		if (emit(g, { on: x.zone === 'side' ? 'cleared' : 'falling', ...ev })) return false
	}
	if (x.fall === 1) {
		x.fall = 2
		if (emit(g, { on: 'defeat', ...ev })) return false
	}
	x.fall = undefined
	// a permanent scheme stays, without threat (Consume the World), unless it says what happens when it is defeated
	if (x.zone === 'side' && kw(g, x.uid, 'permanent') && !P(g, x.uid).abilities.some((a) => a.timing === 'whenDefeated')) {
		x.doomed = undefined
		return false
	}
	if (x.facedown || ['minion', 'villain', 'leader'].includes(face(x).t)) novaStrikes(g, x.hit)
	return true
}

/** Unleash Nova Force: your hero (not an ally) defeated an enemy or took the last threat off a scheme. */
function novaStrikes(g: Game, hit: Inst['hit']) {
	const pl = hit && g.players[hit.player]
	if (!pl?.novaForce || pl.form !== 'hero' || !nounFits(g, I(g, pl.ident), { is: 'you' }, hit!.src)) return
	log(g, `Unleash Nova Force: ${pl.name} readies and draws 1.`, pl.id)
	readyCard(g, pl.ident)
	draw(g, pl.id, 1)
}

/** A minion, ally or side scheme is defeated: "When Defeated", then everything that reacts to it. */
function defeated(g: Game, x: Inst) {
	const uid = x.uid
	const hit = x.hit
	const player = x.zone === 'play' ? x.ctrl : (hit?.player ?? (x.ctrl >= 0 ? x.ctrl : g.areas[x.area].players[g.areas[x.area].first]))
	const after = witnesses(g, { on: 'fell', area: x.area, player, card: uid, hit })
	if (x.facedown) {
		for (const s of givenSteps(g, x)) pushSteps(g, s, { area: x.area, player: x.ctrl, src: uid })
		log(g, `A ${x.controlled ? 'Controlled minion' : 'Drone'} is defeated (its card goes back to its owner's discard pile).`, x.ctrl)
		announce(g, after)
		// Controlled Innocents: losing one puts 1 threat on the main scheme
		if (x.controlled && named(g, x.area, 'controlled innocents').length) pushSteps(g, [{ k: 'threat', n: 1, on: 'main' }], { area: x.area, player: x.ctrl, src: uid })
		x.controlled = undefined
		x.facedown = false
		discard(g, uid, true)
		return
	}
	log(g, `${face(x).n} is defeated.`, player)
	announce(g, after)
	const own = x.mute ? [] : P(g, uid).abilities.filter((q) => q.timing === 'whenDefeated')
	const theirs = own.some((q) => /^the player who defeated this minion discards the top card of the encounter deck/i.test(q.text))
	const ctx: Ctx = { area: x.area, player: x.zone === 'side' ? player : theirs ? (hit?.player ?? x.ctrl) : x.ctrl, src: uid }
	if (x.zone === 'engaged') for (const s of givenSteps(g, x)) pushSteps(g, s, { area: x.area, player: x.ctrl, src: uid })
	// a labor attached to it is completed
	for (const a of attachments(g, uid)) if (face(a).st === LABORS) moveTo(g, a.uid, 'victory')
	if (kw(g, uid, 'victory')) {
		for (const a of attachments(g, uid)) discard(g, a.uid, true)
		moveTo(g, uid, 'victory')
	} else {
		// its "When Defeated" still has to return the cards lying on it
		const under = own.length ? stashed(g, uid) : []
		for (const c of under) c.host = undefined
		discard(g, uid, true)
		for (const c of under) c.host = uid
	}
	for (const a of own) pushSteps(g, a.steps, ctx)
}

/** "If there are at least 10 per player ratings counters here, … the players win the game / flip this environment" */
function envCounters(g: Game, ar: Area, x: Inst) {
	const secret = /if there are (\d+) or more secret counters here \((\d+) or more instead in expert mode\), flip this card/i.exec(face(x).x ?? '')
	if (secret && x.ctr >= Number(secret[ar.expert ? 2 : 1]) && /a$/.test(x.code)) return flipEnv(g, ar, x)
	const m = /if there are at least (\d+)(\[per_hero\])? \w+ counters here, ([^.(]+)/i.exec(face(x).x ?? '')
	if (!m || x.ctr < Number(m[1]) * (m[2] ? perHero(g, ar.id) : 1) || ar.result) return
	if (/players (win|lose) the game/i.test(m[3])) {
		ar.result = /players win the game/i.test(m[3]) ? 'win' : 'lose'
		log(g, `${face(x).n} has ${x.ctr} counters: the players ${ar.result}.`)
	} else if (/^flip this environment/i.test(m[3]) && /a$/.test(x.code)) {
		flipEnv(g, ar, x)
	}
}
/** To its b side; one that is an attachment there goes where it says. */
function flipEnv(g: Game, ar: Area, x: Inst) {
	x.code = x.code.replace(/a$/, 'b')
	log(g, `${face(x).n} flips to its other side.`)
	if (face(x).t === 'attachment') {
		x.ctr = 0
		x.host = attachHost(g, ar.id, textOf(x).attach) ?? undefined
		x.zone = x.host === undefined ? 'removed' : 'attached'
	}
	emit(g, { on: 'flipped', area: ar.id, card: x.uid })
	if (x.zone === 'attached') entered(g, x.uid)
}

/** Abilities that cards in play give to others ("Each minion gains: …"). */
const given = (g: Game, area: number, to: 'minion' | 'unprepared') =>
	Object.values(g.insts)
		.filter((x) => x.area === area && !x.facedown && ['main', 'side', 'env', 'villain', 'engaged', 'attached'].includes(x.zone))
		.flatMap((x) => (P(g, x.uid).gives ?? []).filter((q) => q.to === to).map((q) => ({ from: x.uid, ab: q.ability })))
/** "When Defeated" abilities this minion was given; "2 threat instead if this minion has the Elite trait" is known. */
const givenSteps = (g: Game, x: Inst): Step[][] =>
	given(g, x.area, 'minion').map(({ ab }) =>
		ab.steps.flatMap((s) => {
			const t = s.k === 'choose' && s.options[0]?.label.match(/this minion has the (.+?) trait/i)
			return t && s.k === 'choose' ? s.options[!x.facedown && traitWords(face(x)).includes(t[1].toLowerCase()) ? 0 : 1].steps : [s]
		}),
	)

/** Defeat a minion by an effect ("Defeat a minion"), whatever its hit points. */
function defeatMinion(g: Game, uid: number, ctx?: Ctx) {
	const x = I(g, uid)
	x.doomed = true
	x.hit = ctx && { src: ctx.src, player: ctx.player, how: ctx.how, excess: 0, exact: false }
}

// ───────── trigger windows ─────────

/** Offer the player's cards that fit a moment ("When the villain attacks you", "prevent damage"…). */
function openWindow(g: Game, p: number, w: Window, ctx: Ctx) {
	const pl = g.players[p]
	if (pl.out) return
	// "When the villain initiates an attack" is only the villain; "an enemy" is any enemy
	const fits = (ab: Ability) =>
		!(w === 'villainAttacksYou' && /the villain|a villain/i.test(ab.trigger ?? ab.text) && !/an enemy/i.test(ab.trigger ?? ab.text) && I(g, ctx.src).zone !== 'villain')
	const offers: { uid: number; ab: number; label: string }[] = []
	const sources = [pl.ident, ...playArea(g, p).map((x) => x.uid), ...Object.values(g.insts).filter((x) => x.ctrl === p && x.zone === 'play' && x.host !== undefined).map((x) => x.uid)]
	for (const u of sources) {
		const abs = abilitiesOf(g, u)
		abs.forEach((ab, k) => {
			if (ab.window !== w || momentOf(C(g, u), ab) || (ab.form && ab.form !== pl.form) || usedUp(g, u, k, ab) || !fits(ab) || labelOff(g, p, I(g, u), ab)) return
			if (ab.cost.length === 0 && ab.timing === 'interrupt' && I(g, u).zone === 'identity') {
				// free identity abilities (Spider-Sense) just happen
				markUsed(g, u, k, ab)
				log(g, `${nameOf(g, u)}: ${ab.text.replace(/^[^:]*:\s*/, '')}`, p)
				pushSteps(g, ab.steps, { ...ctx, src: u })
				return
			}
			if (/^forced/.test(ab.timing)) {
				pushSteps(g, ab.steps, { ...ctx, src: u })
				return
			}
			const n = toonGap(g, p, (h) => canPayCost(h, p, u, ab))
			if (n !== undefined) offers.push({ uid: u, ab: k, label: `${nameOf(g, u)}: ${ab.text.replace(/^[^:]*:\s*/, '')}${toonNote(n)}` })
		})
	}
	for (const u of muted(g, p) ? [] : [...pl.hand, ...asIfInHand(g, p)]) {
		const c = C(g, u)
		if (c.t !== 'event' && c.t !== 'ally') continue
		const abs = parse(c, card(pl.alter).n).abilities
		abs.forEach((ab, k) => {
			if (c.t === 'ally' && (!playsSelf(ab) || playProblem(g, p, u))) return
			if (ab.window !== w || momentOf(c, ab) || (ab.form && ab.form !== pl.form) || !fits(ab) || labelOff(g, p, I(g, u), ab)) return
			const n = rulesProblem(g, p, u) ? undefined : toonGap(g, p, (h) => !!payFor(h, p, u, ab))
			if (n !== undefined) offers.push({ uid: u, ab: k, label: `Play ${c.n} (cost ${costOf(g, p, u)}): ${ab.text.replace(/^[^:]*:\s*/, '')}${toonNote(n)}` })
		})
	}
	if (offers.length) {
		const text: Record<Window, string> = {
			villainAttacksYou: 'You are being attacked. Use a card?',
			attackDamage: 'You are about to take damage. Use a card?',
			treachery: 'A treachery is being revealed. Use a card?',
			endRound: 'Use a card?',
		}
		;(g as Game & { windowCtx?: Ctx }).windowCtx = ctx
		ask(g, { who: p, kind: 'window', options: offers, text: text[w] })
	}
}

// ───────── moments (phases, changing form, recovering, defending…) ─────────

/** Announce a moment. Cards that trigger on it are used before anything else goes on. False when no card cares. */
function emit(g: Game, ev: Ev): boolean {
	if (!onEvent(g, ev).length) return false
	g.jobs.push({ k: 'event', ev, step: 0, left: [], used: [] })
	return true
}

/** Cards that react to this, noted before the card it is about leaves the table; announce() lets them act afterwards. */
interface Seen { ev: Ev; fixed: { uid: number; k: number; p: number }[] }
const witnesses = (g: Game, ev: Ev): Seen => ({ ev, fixed: onEvent(g, ev).map(({ uid, k, p }) => ({ uid, k, p })) })
function announce(g: Game, s: Seen) {
	if (s.fixed.length) g.jobs.push({ k: 'event', ev: s.ev, step: 0, left: [], used: [], fixed: s.fixed })
}
/** in your hand, or playable as if it were (an event attached to George Stacy) */
const held = (g: Game, x: Inst) => x.zone === 'hand' || (x.zone === 'deck' && x.owner >= 0 && deckTopFree(g, x.owner) === x.uid) || (x.zone === 'removed' && x.host !== undefined && x.owner >= 0 && asIfInHand(g, x.owner).includes(x.uid))
/** an ally with an ability that plays it from your hand (Colossus) */
const playsSelf = (ab: Ability) => ab.steps.some((s) => s.k === 'playSelf')
/** "You cannot play events until after that attack resolves" */
const muted = (g: Game, p: number) => g.jobs.some((j) => j.k === 'activate' && j.mute && j.target === p)
const OFF_TABLE = ['deck', 'discard', 'encDeck', 'encDiscard', 'removed', 'victory', 'setAside']
/** the abilities of an event job that can still be used */
function pending(g: Game, j: Extract<Job, { k: 'event' }>): { uid: number; k: number; ab: Ability; p: number }[] {
	if (!j.fixed) return onEvent(g, j.ev)
	return j.fixed.flatMap((o) => {
		const x = g.insts[o.uid]
		if (!x || g.players[o.p].out) return []
		const { c, abs } = eventAbilities(g, o.uid, j.ev)
		const ab = abs[o.k]
		if (!ab) return []
		// a card that left play can only react to its own or its host's end
		const m = momentOf(c, ab)
		if (c.t === 'event' || playsSelf(ab) ? !held(g, x) : OFF_TABLE.includes(x.zone) && m?.about?.is !== 'self' && m?.about?.is !== 'host' && !m?.about?.name) return []
		return ready(g, o.p, x, o.k, ab, c) ? [{ ...o, ab }] : []
	})
}
/** "Other players cannot resolve player card abilities during your turn" */
const hushed = (g: Game, p: number) => g.phase === 'player' && g.active !== p && g.players[g.active]?.area === g.players[p].area && playArea(g, g.active).some((x) => rulesOn(g, x, 'quiet').length > 0)
/** "You cannot defend": no (defense) abilities of yours either; the same for (attack) and (thwart). Allies act for themselves. */
const labelOff = (g: Game, p: number, x: Inst, ab: Ability) => x.owner >= 0 && face(x).t !== 'ally' && !!ab.tag && (['attack', 'thwart', 'defend'] as const).some((a) => ab.tag!.includes(a === 'defend' ? 'defense' : a) && banned(g, a, g.players[p].ident))
const ready = (g: Game, p: number, x: Inst, k: number, ab: Ability, c: CardData) =>
	!(x.owner >= 0 && hushed(g, p)) && !labelOff(g, p, x, ab) && (!ab.form || ab.form === g.players[p].form) && !usedUp(g, x.uid, k, ab) && (playsSelf(ab) ? held(g, x) : held(g, x) && !ab.when ? !(c.t === 'event' && muted(g, p)) && !rulesProblem(g, p, x.uid) : true) && momentGap(g, p, x, ab) !== undefined
/** counters this player still has to spend to use it at its moment (undefined: can't be paid). Forced abilities never take them. */
const momentGap = (g: Game, p: number, x: Inst, ab: Ability) => {
	const ok = (h: Game) => (playsSelf(ab) ? !playProblem(h, p, x.uid) : held(g, x) && !ab.when ? !!payFor(h, p, x.uid, ab) : canPayCost(h, p, x.uid, ab))
	return /^forced/.test(ab.timing) ? (ok(g) ? 0 : undefined) : toonGap(g, p, ok)
}

/** Does this card fit "you", "an ally you control", "attached minion", "a Sentinel minion"…? `x` is the card with the text. */
function nounFits(g: Game, x: Inst, n: Noun, uid: number | undefined): boolean {
	const t = uid !== undefined ? g.insts[uid] : undefined
	if (!t) return false
	const h = holder(g, x)
	const c = face(t)
	const own = t.ctrl >= 0 && !t.facedown ? t.ctrl : t.owner
	// "you" do what your identity, events, upgrades and supports do; allies act for themselves
	if (n.is === 'you') return t.owner >= 0 && !t.facedown && c.t !== 'ally' && (h < 0 || own === h)
	if (n.is === 'self') return t.uid === x.uid
	if (n.is === 'host') return x.host === t.uid
	if (n.is === 'identity') return t.zone === 'identity'
	if (n.has) return !!t.had?.includes(n.has) || attachments(g, t.uid).some((a) => face(a).n.toLowerCase() === n.has)
	if (n.name && n.kinds?.includes('enemy') && t.owner >= 0) return false
	if (n.name && c.n.toLowerCase().startsWith(`${n.name} (`)) return true
	if (n.name) return !t.facedown && c.n.toLowerCase().replace(/^the /, '') === n.name.replace(/^the /, '')
	// "another friendly character" on your upgrade or event: not your hero (nor the ally it is on)
	if (n.other && (t.uid === x.uid || (x.owner >= 0 && face(x).t !== 'ally' && (x.host !== undefined ? x.host === t.uid : t.zone === 'identity' && t.owner === h)))) return false
	if (n.afflicted && !t.stun && !t.conf) return false
	if (n.shares && h >= 0) {
		const tr = (k: CardData) => (k.tr ?? '').toLowerCase().split('.').map((q) => q.trim()).filter(Boolean)
		const own = tr(formCard(g, h))
		if (!tr(t.zone === 'identity' ? formCard(g, t.owner) : c).some((q) => own.includes(q))) return false
	}
	if (n.mine && h >= 0 && own !== h) return false
	if (n.trait && (t.facedown || !((c.tr ?? '').toLowerCase().includes(n.trait) || grantedTraits(g, t.uid).includes(plainTrait(n.trait))))) return false
	const minion = !!t.facedown || c.t === 'minion'
	const enemy = minion || c.t === 'villain' || c.t === 'leader'
	const friend = !t.facedown && (c.t === 'ally' || t.zone === 'identity')
	return !n.kinds || n.kinds.some((k) => ({ minion, enemy, ally: friend && c.t === 'ally', side: /side_scheme$/.test(c.t), main: c.t === 'main_scheme', character: enemy || friend, friendly: friend, villain: enemy && !minion, support: !t.facedown && c.t === 'support' })[k])
}

/** Abilities during an event; "when you change to hero form" is printed on the side you just left. */
const eventAbilities = (g: Game, uid: number, ev: Ev): { c: CardData; abs: Ability[] } => {
	const i = I(g, uid)
	if (held(g, i)) return { c: face(i), abs: parse(face(i), card(g.players[i.owner].alter).n).abilities }
	if (i.zone !== 'identity') return { c: face(i), abs: P(g, uid).abilities }
	const pl = g.players[i.owner]
	if (i.blank) return { c: formCard(g, pl.id), abs: [] }
	const c = ev.on === 'changing' && ev.old && ev.player === pl.id ? card(ev.old) : formCard(g, pl.id)
	return { c, abs: parse(c, card(pl.alter).n).abilities }
}

/** The player a card belongs to: who controls it, or whose identity / character it is attached to (-1: nobody's). */
function holder(g: Game, x: Inst, depth = 0): number {
	if (x.zone === 'attached' || (x.host !== undefined && x.ctrl < 0)) {
		const host = x.host !== undefined && depth < 4 ? g.insts[x.host] : undefined
		return host ? holder(g, host, depth + 1) : -1
	}
	if (x.zone === 'identity' || x.zone === 'hand' || ((x.zone === 'removed' || x.zone === 'deck') && held(g, x))) return x.owner
	return x.zone === 'play' || x.zone === 'engaged' ? x.ctrl : -1
}

/** The attacked enemy (or scheme) this trigger is about. */
function targetOf(g: Game, x: Inst, w: PowerMoment, ev: Ev): number | undefined {
	return ev.targets?.find((u) => {
		const t = g.insts[u]
		if (!t || (w.target && !nounFits(g, x, w.target, u))) return false
		if (w.cond === 'unique') return !t.facedown && !!(face(t) as { u?: unknown }).u
		if (w.cond === 'confused') return t.conf > 0
		if (w.cond === 'nonelite') return !/elite/i.test(face(t).tr ?? '')
		if (w.cond === 'upgrade') return attachments(g, u).some((a) => face(a).t === 'upgrade')
		return true
	})
}

const ASPECTS = ['aggression', 'justice', 'leadership', 'protection', 'pool']
/** "aerial event", "aspect or basic event", "non-elite minion", "player card", "x-23 card" (of your identity)… */
function isWhat(g: Game, uid: number, what: string): boolean {
	const t = g.insts[uid]
	if (!t) return false
	const c = face(t)
	const w = what.replace(/^encounter card$/, 'card').replace(/^(side scheme)$/, 'side scheme')
	if (w === 'card') return true
	// the three Suggestions are told apart by their titles, not a trait
	if (w === 'suggestion obligation') return c.t === 'obligation' && c.n.startsWith('Suggestion')
	if (w === 'player card') return t.owner >= 0 && !t.facedown
	if (t.facedown) return /\bminion\b/.test(w) && !/ minion$/.test(w.replace(/^(non-elite|drone) /, ''))
	if (w.startsWith('non-')) return !hasWord(c, w.slice(4).split(' ')[0]) && isWhat(g, uid, w.split(' ').slice(1).join(' '))
	if (/ or (?=minion|ally|side scheme|upgrade|support)/.test(w)) return w.split(' or ').some((q) => isWhat(g, uid, q))
	if (w === 'upgrade on an ally') return c.t === 'upgrade' && t.host !== undefined && C(g, t.host).t === 'ally'
	if (w === 'aspect card') return ASPECTS.includes(c.f)
	if (w === 'aspect or basic event') return c.t === 'event' && (ASPECTS.includes(c.f) || c.f === 'basic')
	const res = w.match(/^event with a printed \[(energy|mental|physical|wild)\] resource$/)
	if (res) return c.t === 'event' && (c.res ?? '').includes(res[1][0])
	if (w === 'side scheme') return /side_scheme$/.test(c.t)
	const m = w.match(/^(?:(.+) )?(card|event|ally|upgrade|support|minion|treachery|attachment|environment|obligation)$/)
	if (!m) return false
	if (m[2] !== 'card' && c.t !== m[2]) return false
	if (!m[1]) return true
	return NAMES.identities.has(m[1]) ? c.f === 'hero' : hasWord(c, m[1])
}
/** this trait, or this name ("Knife Fight treachery", "Frostbite upgrade") */
const hasWord = (c: CardData, w: string) => (c.tr ?? '').toLowerCase().split(/\.\s+|\.$/).includes(w.replace(/\.$/, '')) || c.n.toLowerCase() === w
function cardFits(g: Game, x: Inst, m: Moment, ev: Ev, h: number): boolean {
	const own = h >= 0 ? h : x.owner
	if (m.who === 'you' && own >= 0 && own !== ev.player) return false
	if (m.self && ev.card !== x.uid) return false
	if (m.unheld && g.insts[ev.card!]?.held) return false
	if (m.other && ev.card === x.uid) return false
	if (m.what && !isWhat(g, (m.on === 'spent' ? ev.paidFor : ev.card) ?? -1, m.what)) return false
	if (m.about && !nounFits(g, x, m.about, ev.card)) return false
	if (m.about?.is === 'you' && g.insts[ev.card!]?.zone !== 'identity') return false
	if (m.host && !nounFits(g, x, m.host, ev.host)) return false
	if (m.label === 'react' ? !/response|interrupt/i.test(ev.label ?? '') : m.label && m.label !== ev.label) return false
	if ((m.fromDeck && !ev.fromDeck) || (m.resolved && !ev.resolved)) return false
	if (m.kit && ev.label === 'special') return false // told apart: only cards that name it react
	if (m.kit && !(g.insts[ev.card!]?.zone === 'identity' || C(g, ev.card!).f === 'hero')) return false
	return true
}
const aspectKey = (c: CardData) => 300 + ASPECTS.indexOf(c.f)

function momentFits(g: Game, x: Inst, m: Moment, ev: Ev): boolean {
	const h = holder(g, x)
	if (m.orTreachery && ev.on === 'revealed') return ev.player === h && !!ev.resolved && C(g, ev.card!).t === 'treachery' && ['boost', 'encDiscard'].includes(g.insts[ev.card!]?.zone ?? '')
	if (m.tucked && (ev.card === undefined || !silkMatch(g, ev.player ?? h, ev.card).length)) return false
	if (m.orEngages && ev.on === 'engages') return m.foe!.actor !== undefined && nounFits(g, x, m.foe!.actor, ev.card)
	// the main scheme isn't defeated when its last threat goes
	const emptied = m.lastThreat && ev.on === 'cleared' && g.insts[ev.card!]?.zone === 'main'
	if (m.on !== ev.on && !emptied) return false
	if (isCardMoment(m.on)) return cardFits(g, x, m, ev, h)
	if (m.power) {
		const w = m.power
		if (w.ability && w.ability !== ev.label) return false
		if (w.mass && w.mass !== ev.form) return false
		if (!ev.acts?.some((a) => w.acts.includes(a)) || (w.basic && !ev.basic) || (w.actor && !nounFits(g, x, w.actor, ev.card))) return false
		if (w.aspect && C(g, ev.card!).f !== w.aspect) return false
		if ((w.result === 'hurt' && !ev.hurt) || (w.result === 'cleared' && !ev.cleared)) return false
		if (w.kw && !(w.kw === 'any' ? ev.gains?.length : ev.gains?.includes(w.kw))) return false
		return (!w.target && !w.cond) || targetOf(g, x, w, ev) !== undefined
	}
	const about = ev.card !== undefined ? g.insts[ev.card] : undefined
	if (m.foe) {
		const w = m.foe
		if (!ev.foe || !w.modes.includes(ev.foe) || (w.actor && !nounFits(g, x, w.actor, ev.attacker))) return false
		if (w.nonElite && /elite/i.test(C(g, ev.attacker!).tr ?? '')) return false
		if (w.undefended && !ev.undefended) return false
		// an attack on your ally is still an attack against you; an encounter card's "you" is whoever is attacked
		const yours = x.owner < 0 && x.zone !== 'play' ? true : h === ev.player
		if (w.at && (w.at.is === 'you' ? !yours : !nounFits(g, x, w.at, ev.card))) return false
		if (w.hurt === true) return !!ev.placed
		if (!w.hurt) return true
		if (!ev.hurt) return false
		return w.hurt.is === 'you' ? yours && about?.zone === 'identity' : w.hurt.mine ? yours : nounFits(g, x, w.hurt, ev.card)
	}
	if (m.about) {
		if (!nounFits(g, x, m.about, ev.card)) return false
		// "you would be defeated" is about your identity only
		if (m.about.is === 'you' && about?.zone !== 'identity') return false
		const by = ev.hit
		if (m.indirect && !by?.indirect) return false
		if (m.by && !nounFits(g, x, m.by, by?.src)) return false
		if (m.exact && !by?.exact) return false
		if (m.min !== undefined && (ev.dealt ?? 0) < m.min) return false
		// a tough status card stops the damage first ("is attacked" is about the attack itself)
		if (m.on === 'hurting' && m.min !== 0 && about && ((about.tough > 0 && !ev.gains?.includes('piercing')) || about.bonus?.shield)) return false
		if (m.guarding && !ev.guarding) return false
		if (m.excess && !by?.excess) return false
		if (m.lethal && ev.dealt !== stat(g, ev.card!, 'hp') - (about?.dmg ?? 0)) return false
		const enemy = by !== undefined && (g.insts[by.src]?.owner ?? -1) < 0
		switch (m.how) {
			case 'attack':
			case 'thwart':
				return by?.how === m.how
			case 'basic':
				return by?.how === 'attack' && !!by.basic
			case 'enemyAttack':
				return by?.how === 'attack' && enemy
			case 'cons':
				return by?.how === 'cons'
			case 'notCons':
				return by?.how !== 'cons'
		}
		return true
	}
	if (m.who === 'you' && h >= 0 && h !== ev.player) return false
	if (m.mass && (ev.mass === undefined || (m.mass === 'this' && ev.mass !== x.uid))) return false
	if (m.past && !m.past.includes(ev.past!)) return false
	if (m.who === 'self' && ev.card !== x.uid) return false
	if (m.to && m.to !== ev.to) return false
	if (m.now && !traitWords(formCard(g, ev.player!)).includes(m.now)) return false
	const traits = (c: CardData) => (c.tr ?? '').toLowerCase()
	if (m.trait && !traits(ev.old ? card(ev.old) : about ? C(g, about.uid) : ({} as CardData)).includes(m.trait)) return false
	if (ev.on === 'defending' || ev.on === 'defended') {
		const byHero = about?.zone === 'identity'
		if ((m.who === 'you' || m.who === 'hero') && !byHero) return false
		if (m.who === 'ally' && byHero) return false
		if (m.from === 'attached' ? x.host !== ev.attacker : m.from && (ev.attacker === undefined || nameOf(g, ev.attacker).toLowerCase() !== m.from)) return false
		if (m.result === 'noDamage' && ev.dealt) return false
		if (m.result === 'alive' && about?.zone !== 'play') return false
		if (m.result === 'exact' && !ev.exact) return false
	}
	return true
}

/** Every ability (in play or in hand) that this moment triggers, with the player who uses it. */
function onEvent(g: Game, ev: Ev): { uid: number; k: number; ab: Ability; p: number }[] {
	const out: { uid: number; k: number; ab: Ability; p: number }[] = []
	const ar = g.areas[ev.area]
	const first = rotate(ar.players, ar.first).find((q) => !g.players[q].out) ?? ar.players[0]
	for (const x of Object.values(g.insts)) {
		// a spent or discarded card, or one just drawn, reacts to its own moment wherever it is
		const own = x.uid === ev.card && ['spent', 'milled', 'inHand'].includes(ev.on)
		if (x.area !== ev.area || x.facedown || !own && !['play', 'identity', 'main', 'side', 'env', 'villain', 'engaged', 'attached', 'hand'].includes(x.zone) && !held(g, x)) continue
		const h = holder(g, x)
		if (h >= 0 && g.players[h].out) continue
		const { c, abs } = eventAbilities(g, x.uid, ev)
		const gained = x.zone === 'hand' && abs.some((ab) => ab.when?.some((w) => w.k === 'inHand'))
		if (held(g, x) && c.t !== 'event' && !own && !gained && !abs.some(playsSelf)) continue
		abs.forEach((ab, k) => {
			if (gained && !own && !ab.when) return
			if (held(g, x) && c.t !== 'event' && !own && !gained && !playsSelf(ab)) return
			const m = momentOf(c, ab)
			if (!m || !momentFits(g, x, m, ev)) return
			if (x.zone === 'hand' && own !== (m.on === 'inHand')) return
			if (ab.perAspect && x.used?.includes(aspectKey(C(g, ev.card!)))) return
			if (ab.steps.some((s) => s.k === 'echo' && s.do === 'tuck') && (ev.card === undefined || g.insts[ev.card]?.noLearn || !g.players.some((q) => q.discard.includes(ev.card!)))) return
			const p = ab.first ? first : x.owner >= 0 && h >= 0 ? h : (ev.player ?? (h >= 0 ? h : first))
			if (!(own && x.zone === 'hand' ? !ab.form || ab.form === g.players[p].form : ready(g, p, x, k, ab, c))) return
			out.push({ uid: x.uid, k, ab, p })
		})
	}
	return out
}

/** Pay for and resolve one ability at its moment. */
function useOnEvent(g: Game, p: number, ev: Ev, uid: number, k: number) {
	const x = I(g, uid)
	const { c, abs } = eventAbilities(g, uid, ev)
	const ab = abs[k]
	if (ab.perAspect) x.used = [...(x.used ?? []), aspectKey(C(g, ev.card!))]
	const event = held(g, x) && ev.on !== 'inHand' && !ab.when
	setAside(g, p, (g.players[p].toons ?? 0) + (momentGap(g, p, x, ab) ?? 0))
	const payer = p
	if (event) {
		spend(g, p, costOf(g, p, uid), payFor(g, p, uid, ab) ?? [], uid)
		noteDeckTop(g, p, uid)
		log(g, `${g.players[p].name} plays ${c.n}.`, p)
		if (playsSelf(ab)) lay(g, p, uid)
		else moveTo(g, uid, 'discard')
	} else {
		log(g, `${c.n}: ${ab.text.replace(/^[^:]*:\s*/, '')}`, p)
		// "the player who defeated it draws 2 cards"
		if (isCardMoment(ev.on) && ev.player !== undefined && /\bthat player\b/i.test(ab.text)) p = ev.player
		if (ev.hit && /the player who defeated it|the attacking player/i.test(ab.text) && !g.players[ev.hit.player]?.out) p = ev.hit.player
	}
	// "that enemy" is the attacker, "ready that ally" the defender
	const about = ev.attacker === undefined || /\b(?:that|the attacked|the same) (ally|character|hero|identity)\b/i.test(ab.text.replace(/\bthat (ally|character|hero|identity) took\b/gi, '')) ? ev.card : ev.attacker
	const m = momentOf(c, ab)
	const foe = m?.power && ev.acts && ev.on !== 'playing' && ev.on !== 'playedEvent' ? (targetOf(g, x, m.power, ev) ?? ev.targets?.[0] ?? ev.card) : undefined
	const enemy = !!m?.foe || ev.on === 'hurting' || ev.on === 'hurt'
	const that = isCardMoment(ev.on) ? (/the attacking enemy/i.test(ab.text) ? attackJob(g)?.enemy : (ev.paidFor ?? (m?.self || ev.on === 'attachedTo' ? (ev.host ?? ev.card) : ev.card))) : foe === undefined || /\bthat (ally|character)\b/i.test(ab.text) ? about : foe
	if (m?.power?.instead) {
		const pj = powerJob(g)
		if (pj) pj.cancelled = true
	}
	use(g, payer, uid, k, ab, howItWent(g, x, ev, ab.steps), { area: ev.area, player: p, src: uid, that, attack: ev.attacker, ...(foe !== undefined || enemy ? { foe: that } : {}) }, undefined, event || (c.t === 'event' && !ab.when && ev.on !== 'milled' && ev.on !== 'inHand'))
}

const howOf = (ab: Ability): Ctx['how'] => (/attack/.test(ab.tag ?? '') ? 'attack' : /thwart/.test(ab.tag ?? '') ? 'thwart' : undefined)

// ───────── your side attacks and thwarts ─────────

const powerJob = (g: Game, id?: number) => [...g.jobs].reverse().find((x): x is PowerJob => x.k === 'power' && (id === undefined || x.id === id))
/** the attack, thwart or activation going on right now: the innermost one */
const current = (g: Game) => [...g.jobs].reverse().find((x): x is PowerJob | Extract<Job, { k: 'activate' }> => x.k === 'power' || x.k === 'activate')

function power(g: Game, j: Pick<PowerJob, 'area' | 'player' | 'uid' | 'mode' | 'ctx'> & Partial<PowerJob>): PowerJob {
	const steps = j.steps ?? []
	const gains = [...steps.flatMap((s) => (s.k === 'attackGains' ? [s.kw as string] : [])), ...(j.mode === 'attack' ? ['overkill', 'piercing', 'ranged'].filter((k) => kw(g, j.uid, k) || (j.basic && kw(g, j.uid, `basic:${k}`)) || (!!g.insts[j.ctx.src] && traitWords(C(g, j.ctx.src)).some((t) => kw(g, j.uid, `${t}:${k}`)))) : [])]
	const job: PowerJob = { k: 'power', id: g.next++, step: 0, targets: [], plus: 0, gains, alive: [], dealt: 0, cons: 0, after: [], ...j }
	// Keep Up the Pressure
	const src = g.insts[j.ctx.src]
	if (g.eventDamage && j.mode === 'attack' && src && C(g, src.uid).t === 'event' && traitWords(C(g, src.uid)).includes('attack')) job.every = (job.every ?? 0) + g.eventDamage
	g.jobs.push(job)
	return job
}

/** Resolve an ability or event. "(attack)" and "(thwart)" ones are your hero's (or that ally's) attack or thwart. */
function resolve(g: Game, ab: Ability, steps: Step[], ctx: Ctx, pick?: number, event = false) {
	const how = howOf(ab)
	const p = ctx.player
	const x = I(g, ctx.src)
	steps = steps.flatMap((s) => {
		const q = s.k === 'choose' ? s.options[0]?.label.match(/you exhausted (.+) to play this card$/i) : null
		return q && s.k === 'choose' ? (s.options[q[1] === ctx.via ? 0 : 1]?.steps ?? []) : [s]
	})
	// "If you are in Tiny hero form, this attack deals 1 additional damage and gains overkill": one attack, so it counts from the start
	if (how === 'attack' && /this attack deals \d+ additional damage/i.test(ab.text)) {
		const first = steps[0]
		const k = steps.findIndex((s) => s.k === 'ifTrait' && !s.no.length && s.yes.every((q) => q.k === 'attackGains' || (q.k === 'dmg' && q.to === 'that')))
		const more = steps[k]
		if (first?.k === 'dmg' && typeof first.n === 'number' && more?.k === 'ifTrait') {
			const yes = hasTrait(g, p, more.trait) ? more.yes : []
			const n = yes.reduce((a, q) => a + (q.k === 'dmg' && typeof q.n === 'number' ? q.n : 0), 0)
			steps = [{ ...first, n: first.n + n }, ...yes.filter((q) => q.k === 'attackGains'), ...steps.slice(1).filter((q) => q !== more)]
		}
	}
	const acts = (['attack', 'thwart', 'defend'] as const).filter((a) => (ab.tag ?? '').includes(a === 'defend' ? 'defense' : a))
	const ev = { area: ctx.area, player: p, card: ctx.src, acts }
	if (event) g.jobs.push({ k: 'say', ev: { on: 'played', area: ctx.area, player: p, card: ctx.src, label: ab.timing } })
	else if (x.owner >= 0 && !['deck', 'hand'].includes(x.zone)) g.jobs.push({ k: 'say', ev: { on: 'abUsed', area: ctx.area, player: p, card: ctx.src, label: ab.name } })
	if (event && acts.length) g.jobs.push({ k: 'say', ev: { on: 'playedEvent', ...ev } })
	// "Make the following 2 attacks in order": each is an attack of its own, with whatever the event gained
	const gained = steps.filter((s) => s.k === 'attackGains')
	const each = steps.filter((s) => s.k !== 'attackGains')
	if (!how && /^[^:]*: make the following \d+ attacks in order/i.test(ab.text)) for (const [k, s] of [...each.entries()].reverse()) power(g, { area: ctx.area, player: p, uid: g.players[p].ident, mode: 'attack', steps: [...gained, s], ctx: { ...ctx, how: 'attack' }, pick: k || gained.length ? undefined : pick, label: true })
	else if (how === 'attack' || how === 'thwart') power(g, { area: ctx.area, player: p, uid: x.zone === 'play' && face(x).t === 'ally' ? x.uid : g.players[p].ident, mode: how, steps, ctx: { ...ctx, how }, pick, label: ab.tag === 'attack', ...(!event && ab.name ? { name: ab.name } : {}) })
	else g.jobs.push({ k: 'steps', steps, ctx, i: 0, pick })
	if (event && acts.length) emit(g, { on: 'playing', ...ev })
	if (event) emit(g, { on: 'playingAny', area: ctx.area, player: p, card: ctx.src })
}

/** "When Loki would take damage from an attack", "When Kang is attacked": true while cards still have to resolve */
/** Overkill, piercing… of an attack on this enemy: some cards change the attacks aimed at it. */
const gainsOn = (g: Game, pj: PowerJob, t: number) => [...pj.gains, ...['overkill', 'piercing'].filter((k) => kw(g, t, `against:${k}`))].filter((k) => k !== 'piercing' || !kw(g, t, 'against:blunt'))
function aboutToHit(g: Game, pj: PowerJob, t: number, n: number): boolean {
	pj.facing = t
	if (n > 0) n += kw(g, t, 'against:plus')
	return emit(g, { on: 'hurting', area: pj.area, player: pj.player, card: t, attacker: pj.uid, dealt: Math.max(0, n), gains: gainsOn(g, pj, t), hit: { src: pj.uid, player: pj.player, how: 'attack', basic: pj.basic, excess: 0, exact: false } })
}
/** One enemy takes the damage of an attack: piercing, overkill, and what responses will want to know. */
function hitFoe(g: Game, pj: PowerJob, t: number, n: number, ctx: Ctx): number {
	if (pj.astray !== undefined && g.insts[pj.astray]) t = pj.astray
	const x = I(g, t)
	const gains = gainsOn(g, pj, t)
	if (n > 0) n += kw(g, t, 'against:plus')
	n = softened(pj, t, n)
	if (pj.shut) {
		if (pj.shut === 'back' && n) strike(g, pj.uid, n, { area: pj.area, player: pj.player, src: t })
		log(g, `All ${n} damage to ${nameOf(g, t)} is prevented.`, pj.player)
		n = 0
	}
	if (gains.includes('piercing')) while (x.tough > 0) dropTough(g, t)
	const left = Math.max(0, stat(g, t, 'hp') - x.dmg)
	const minion = x.zone === 'engaged'
	const dealt = damage(g, t, n, ctx)
	// Follow Through: your hero's excess damage is 1 higher
	const more = dealt > left && g.insts[pj.uid]?.zone === 'identity' ? table(g, pj.area).filter((u) => u.code === '16045' && u.zone === 'play' && youOf(g, u) === pj.player).length : 0
	if (more && x.hit) x.hit.excess += more
	const dead = !!g.insts[t] && x.dmg >= stat(g, t, 'hp')
	if (!pj.targets.includes(t)) pj.targets.push(t)
	pj.dealt += dealt
	pj.hits = { ...(pj.hits ?? {}), [t]: (pj.hits?.[t] ?? 0) + dealt }
	pj.over = { ...(pj.over ?? {}), [t]: dealt > left ? dealt - left + more : 0 }
	pj.alive = pj.alive.filter((u) => u !== t)
	if (dead) {
		pj.killed = true
		pj.fallen = Math.max(0, x.facedown ? 1 : (face(x).sch ?? 0))
	}
	else pj.alive.push(t)
	if (minion && dead && dealt > left && gains.includes('overkill')) {
		strike(g, g.areas[pj.area].villain, dealt - left + more, ctx)
		log(g, `Overkill: ${dealt - left + more} damage to ${nameOf(g, g.areas[pj.area].villain)}.`, pj.player)
	}
	return dealt
}
function liftThreat(g: Game, pj: PowerJob, t: number, n: number, ctx: Ctx): number {
	const k = removeThreat(g, t, n, ctx)
	if (!pj.targets.includes(t)) pj.targets.push(t)
	pj.dealt += k
	if (k && g.insts[t] && g.insts[t].thr <= 0) pj.cleared = pj.killed = true
	return k
}

/** Falcon: "You may discard the top card of the encounter deck to deal 1 additional damage for each icon": asked once the target is known, before the damage. */
function dares(g: Game, j: Extract<Job, { k: 'steps' }>, s: Extract<Step, { k: 'dmg' | 'thwart' }>, t: number[]): boolean {
	if (!s.dare || t.length !== 1) return false
	const what = s.k === 'dmg' ? 'damage' : 'threat'
	const now: Step = s.k === 'dmg' ? { ...s, dare: undefined, to: 'that' } : { ...s, dare: undefined, from: 'that' }
	const more: Step[] = [{ k: 'encMill', n: 1 }, { k: 'powerPlus', n: { expr: 'milled:area', mul: s.dare } }]
	j.steps = [...j.steps.slice(0, j.i), { k: 'choose', options: [{ label: `Discard the top encounter card: ${s.dare} more ${what} for each of its icons`, steps: more }, { label: `No, just ${typeof s.n === 'number' ? s.n : 'the'} ${what}`, steps: [] }] }, { k: 'aimAt', uid: t[0] }, now, ...j.steps.slice(j.i + 1)]
	j.pick = undefined
	return true
}

const divides = (g: Game, uid: number, mode: 'attack' | 'thwart') => (mode === 'attack' ? /basic attack power \(ATK\) can be divided among enemies/i : /basic thwart power \(THW\) can be divided among schemes/i).test(C(g, uid).x ?? '')
const upgradedMinions = (g: Game, area: number) => minions(g, area).map((m) => m.uid).filter((u) => !hasAny(g, u, ['elite']) && attachments(g, u).some((a) => face(a).t === 'upgrade'))
const splitTargets = (g: Game, of: 'dmg' | 'thwart' | 'heal', ctx: Ctx) => (of === 'heal' ? [g.players[ctx.player].ident, ...allies(g, ctx.player).filter((a) => face(a).n === 'Honey Badger').map((a) => a.uid)].filter((u) => I(g, u).dmg > 0) : of === 'dmg' ? targetsFor(g, 'enemy', ctx, ctx.how === 'attack') : ctx.basic ? thwartTargets(g, ctx.player) : targetsFor(g, 'scheme', ctx)).filter((u) => of !== 'thwart' || I(g, u).thr > 0)

/** Enraged: "Attached ally … takes +1 consequential damage after it attacks." */
const enraged = (g: Game, uid: number) => attachments(g, uid).reduce((n, a) => n + Number(C(g, a.uid).x?.match(/Attached ally .*takes \+(\d+) consequential damage after it attacks/i)?.[1] ?? 0), 0)

/** "When … attacks" → the attack → retaliate → "After … attacks" → consequential damage. */
function stepPower(g: Game, j: PowerJob): boolean {
	const a = g.insts[j.uid]
	const p = j.player
	if (g.players[p].out) return true
	const who = a?.zone === 'identity' ? heroName(g, p) : a ? nameOf(g, j.uid) : ''
	const ev = { area: j.area, player: p, card: j.uid, acts: [j.mode], basic: j.basic, gains: j.gains, label: j.name }
	const main = g.areas[j.area].main
	if (j.step === 0) {
		if (!a) return true
		const s = j.mode === 'attack' ? 'stun' : 'conf'
		if (a[s]) {
			a[s]--
			log(g, j.mode === 'attack' ? `${who} is stunned: the stun is removed instead of attacking.` : `${who} is confused: the confusion is removed instead of thwarting.`, p)
			return true
		}
		j.step = 1
		emit(g, { on: 'using', ...ev, targets: j.pick !== undefined ? [j.pick] : [] })
		return false
	}
	if (j.step === 1) {
		if (j.cancelled) {
			log(g, `${who}'s ${j.mode} doesn't happen.`, p)
			return true
		}
		// "Damage you deal using your basic attack power can be divided among enemies as you choose" (Wasp)
		if (!j.steps && a && j.pick !== undefined && IN_PLAY.includes(g.insts[j.pick]?.zone) && divides(g, j.uid, j.mode) && !(j.mode === 'thwart' && kw(g, j.pick, 'assault'))) {
			const of = j.mode === 'attack' ? ('dmg' as const) : ('thwart' as const)
			const n = Math.max(0, stat(g, j.uid, j.mode === 'attack' ? 'atk' : 'thw') + j.plus)
			if (n > 1 && splitTargets(g, of, j.ctx).length > 1) {
				j.plus = 0
				const all: Step = of === 'dmg' ? { k: 'dmg', n, to: 'that' } : { k: 'thwart', n, from: 'that' }
				j.steps = [{ k: 'choose', options: [{ label: `All ${n} ${of === 'dmg' ? 'damage to' : 'from'} ${nameOf(g, j.pick)}`, steps: [{ k: 'aimAt', uid: j.pick }, all] }, { label: `Divide it among ${of === 'dmg' ? 'enemies' : 'schemes'}`, steps: [{ k: 'split', of, n }] }] }]
				j.pick = undefined
			}
		}
		// Bombshell: her attack is shared among the enemies
		if (!j.steps && a && j.mode === 'attack' && /divide damage from .+'s attack among each enemy as evenly/i.test(C(g, j.uid).x ?? '')) {
			const n = Math.max(0, stat(g, j.uid, 'atk') + j.plus)
			if (n) {
				j.plus = 0
				j.steps = [{ k: 'split', of: 'dmg', n, even: true }]
				j.pick = undefined
			}
		}
		if (!j.steps && a && j.mode === 'attack' && j.facing === undefined && g.insts[j.pick!] && IN_PLAY.includes(a.zone) && aboutToHit(g, j, j.pick!, stat(g, j.uid, 'atk') + j.plus)) return false
		j.step = 2
		if (j.basic && a?.zone === 'identity') j.plus += heroBoost(g, p)
		if (j.basic && a && j.pick !== undefined && j.cons !== 'none') j.cons -= eased(g, j)
		for (const s of j.steps ?? []) {
			if (s.k === 'byCharge') j.gains.push(...s.kws.slice(0, j.every ?? 0))
			if (s.k === 'moreIf' && hasTrait(g, p, s.trait)) j.plus += s.n
		}
		if (j.steps) {
			const job: Job & { attack?: boolean } = { k: 'steps', steps: j.steps, ctx: { ...j.ctx, own: j.id }, i: 0, pick: j.pick }
			if (j.label) job.attack = true
			g.jobs.push(job)
			return false
		}
		const t = j.pick!
		if (!a || !IN_PLAY.includes(a.zone) || !IN_PLAY.includes(g.insts[t]?.zone)) return false
		if (j.mode === 'attack') {
			const n = Math.max(0, stat(g, j.uid, 'atk') + j.plus)
			log(g, `${who} attacks ${nameOf(g, t)} for ${n}.`, p)
			hitFoe(g, j, t, n, j.ctx)
			if (!j.targets.includes(t)) j.targets.push(t)
			const whose = j.sweep === 'engaged' ? g.insts[t]?.ctrl : undefined
			if (j.sweep) for (const m of minions(g, j.area)) if (m.uid !== t && !j.targets.includes(m.uid) && (whose === undefined || m.ctrl === whose)) {
				hitFoe(g, j, m.uid, n, j.ctx)
				if (j.sweep === 'engaged') j.targets.push(m.uid)
			}
			const two = j.also === undefined ? undefined : g.insts[j.also]
			if (two && IN_PLAY.includes(two.zone) && !j.targets.includes(two.uid)) {
				log(g, `${who} also attacks ${nameOf(g, two.uid)} for ${n}.`, p)
				hitFoe(g, j, two.uid, n, j.ctx)
				j.targets.push(two.uid)
			}
		} else {
			if (kw(g, t, 'assault')) j.assault = true
			const n = Math.max(0, stat(g, j.uid, j.assault ? 'atk' : 'thw') + j.plus)
			log(g, `${who} thwarts ${liftThreat(g, j, t, n, j.ctx)} threat.`, p)
		}
		return false
	}
	if (j.step === 2) {
		j.step = 3
		// "As an additional cost to attack Grim Reaper …": charged once the target is known
		if (j.mode === 'attack') payTolls(g, p, j.targets.flatMap((t) => (g.insts[t] ? tolls(g, p, 'target', t) : [])))
		if (j.mode === 'thwart') payTolls(g, p, schemeTolls(g, p, j.targets))
		if (j.mode === 'attack' && !j.gains.includes('ranged'))
			for (const t of j.alive) {
				const r = ['villain', 'engaged'].includes(g.insts[t]?.zone) ? kw(g, t, 'retaliate') : 0
				if (r && a && IN_PLAY.includes(a.zone)) {
					strike(g, j.uid, r, { area: j.area, player: p, src: t })
					log(g, `${nameOf(g, t)} retaliates for ${r}.`, p)
				}
			}
		return false
	}
	if (j.step === 3) {
		j.step = 4
		for (const [t, n] of Object.entries(j.hits ?? {})) if (n) emit(g, { on: 'hurt', area: j.area, player: p, card: Number(t), attacker: j.uid, dealt: n, hit: { src: j.uid, player: p, how: 'attack', basic: j.basic, excess: j.over?.[Number(t)] ?? 0, exact: false } })
		// what your hero got past: the guards of a villain, patrols and crisis icons of a main scheme
		if (a?.zone === 'identity') {
			const past = (what: Ignored) => passes(g, j.uid, what, j.ctx.src, j.basic)
			const told = (u: number, what: 'guard' | 'patrol' | 'cri') => emit(g, { on: 'ignored', area: j.area, player: p, card: u, past: what })
			const near = (what: 'guard' | 'patrol') => past(what) && engaged(g, p).filter((m) => kw(g, m.uid, what)).forEach((m) => told(m.uid, what))
			if (j.mode === 'attack' && j.targets.includes(g.areas[j.area].villain)) near('guard')
			if (j.mode === 'thwart' && j.targets.includes(main)) {
				near('patrol')
				if (past('cri')) for (const x of schemes(g, j.area).map((u) => I(g, u))) if ((face(x).ic?.cri ?? 0) + kw(g, x.uid, 'icon:cri') > 0) told(x.uid, 'cri')
			}
		}
		emit(g, { on: 'used', ...ev, ...(j.mode === 'thwart' ? { dealt: j.dealt } : {}), form: massName(g, p), targets: j.targets, hurt: j.dealt > 0, cleared: j.cleared })
		return false
	}
	if (j.step === 4) {
		j.step = 5
		for (const x of j.after) if (!x.if || (x.if === 'hurt' ? j.dealt > 0 : x.if === 'killed' ? j.killed : j.cleared)) pushSteps(g, x.steps, { ...x.ctx, lifted: j.mode === 'thwart' ? j.dealt : undefined, fallen: j.fallen })
		return false
	}
	if (j.basic && a?.zone === 'play' && j.cons !== 'none') {
		const c = face(a)
		const n = ((j.mode === 'attack' || j.assault ? c.ac : c.tc) ?? 0) + j.cons + (j.mode === 'attack' ? enraged(g, j.uid) : 0)
		if (n > 0) strike(g, j.uid, n, { area: j.area, player: p, src: j.uid, how: 'cons' })
	}
	return true
}

/** Fill in what the defeat already tells: excess damage, and "if Valkyrie defeated that enemy". */
function howItWent(g: Game, x: Inst, ev: Ev, steps: Step[]): Step[] {
	const hit = ev.hit
	if (isCardMoment(ev.on))
		return steps.flatMap((s) => {
			const q = s.k === 'choose' ? (s.options[0]?.label ?? '') : ''
			const yes = /that card is a treachery/.test(q) && ev.card !== undefined ? C(g, ev.card).t === 'treachery' : /there are no other minions engaged with you/.test(q) && ev.player !== undefined ? engaged(g, ev.player).length <= 1 : undefined
			return yes === undefined || s.k !== 'choose' ? [s] : (s.options[yes ? 0 : 1]?.steps ?? [])
		})
	if (ev.foe || ['hurting', 'hurt', 'threatening', 'threatened', 'lifted'].includes(ev.on)) {
		const t = ev.card !== undefined ? g.insts[ev.card] : undefined
		const known = (q: string): number | undefined => (/excess damage/.test(q) ? (ev.excess ?? hit?.excess) : /prevented this way/.test(q) ? ev.dealt : /threat placed by/.test(q) ? ev.placed : /^(?:the )?(?:amount of )?damage (?:dealt|you took)/.test(q) ? (/you took/.test(q) ? Math.min(5, t?.zone === 'identity' ? (ev.dealt ?? 0) : 0) : (ev.dealt ?? 0)) : undefined)
		const fill = (l: Step[]): Step[] =>
			l.flatMap((s): Step[] => {
				if (s.k === 'choose') {
					const q = s.options[0]?.label.toLowerCase() ?? ''
					const yes = /no friendly character took damage from this attack/.test(q) ? !ev.dealt : /attack defeated an ally/.test(q) ? !!ev.killed && t?.zone !== 'identity' : /(he|she) has at least 1 hit point/.test(q) ? true : /no villain is in play/.test(q) ? false : /a minion's activation was cancelled/.test(q) ? ev.attacker !== undefined && g.insts[ev.attacker]?.zone === 'engaged' : /dealt \d+ or more damage/.test(q) ? (ev.dealt ?? 0) >= Number(q.match(/dealt (\d+)/)![1]) : /that character was already stunned/.test(q) ? (t?.stun ?? 0) > 0 : /\d+ or more damage was prevented/.test(q) ? (ev.dealt ?? 0) >= Number(q.match(/(\d+) or more/)![1]) : undefined
					if (yes !== undefined) return fill(s.options[yes ? 0 : 1]?.steps ?? [])
					return [{ ...s, options: s.options.map((o) => ({ ...o, steps: fill(o.steps) })) }]
				}
				const n = 'n' in s && typeof s.n === 'object' ? (s.n as { expr?: string; count?: string; mul?: number }) : undefined
				const v = n && known((n.expr ?? n.count ?? '').toLowerCase())
				return [v === undefined ? s : ({ ...s, n: v * (n!.mul ?? 1) } as Step)]
			})
		return fill(steps)
	}
	if (ev.on === 'used') return steps.flatMap((s) => (s.k === 'echo' && s.do === 'here' ? [{ ...s, n: ev.dealt ?? 0 }] : s.k === 'choose' && /no "Preparation" ability was resolved/.test(s.options[0]?.label ?? '') ? (s.options[powerJob(g)?.prepared ? 1 : 0]?.steps ?? []) : s.k === 'choose' && /that thwart removed the last threat/.test(s.options[0]?.label ?? '') ? (s.options[ev.cleared ? 0 : 1]?.steps ?? []) : [s]))
	if (!hit) return steps
	return steps.flatMap((s): Step[] => {
		if (s.k === 'heal' && typeof s.n === 'object' && 'count' in s.n && /excess damage/.test(s.n.count)) return [{ ...s, n: hit.excess * s.n.mul }]
		if (s.k === 'choose' && /^Yes — .+ defeated that enemy$/.test(s.options[0]?.label ?? '')) return s.options[nounFits(g, x, { is: 'you' }, hit.src) ? 0 : 1]?.steps ?? []
		return [s]
	})
}

const MOMENT_TEXT: Partial<Record<Ev['on'], string>> = {
	recovering: 'You are about to recover.',
	villainPhaseBegins: 'The villain phase begins.',
	villainPhaseEnds: 'The villain phase ends.',
	playerPhaseBegins: 'The player phase begins.',
	playerPhaseEnds: 'The player phase ends.',
	roundEnds: 'The round ends.',
	turnBegins: 'Your turn begins.',
	turnEnds: 'Your turn ends.',
	changing: 'You are changing form.',
	changed: 'You changed form.',
	recovered: 'You recovered.',
	defending: 'You are defending.',
	madeDefender: 'Your hero teleports in to defend.',
	defended: 'You defended.',
	dealing: 'You are about to be dealt an encounter card.',
	surging: 'Surge: another encounter card will be revealed.',
}
function momentText(g: Game, ev: Ev): string {
	const n = ev.card !== undefined && g.insts[ev.card] ? (g.insts[ev.card].zone === 'identity' ? heroName(g, g.insts[ev.card].owner) : nameOf(g, ev.card)) : ''
	if (ev.on === 'playing' || ev.on === 'playedEvent') return `You ${ev.on === 'playing' ? 'are playing' : 'played'} ${n}.`
	if (ev.on === 'using' || ev.on === 'used') {
		const t = ev.targets?.[0] !== undefined && g.insts[ev.targets[0]] ? ` ${ev.acts?.[0] === 'defend' ? 'against ' : ''}${nameOf(g, ev.targets[0])}` : ''
		const W = { attack: ['is attacking', 'attacked'], thwart: ['is thwarting', 'thwarted'], defend: ['is defending', 'defended'], recover: ['is recovering', 'recovered'] }[ev.acts?.[0] ?? 'attack']
		return `${n} ${W[ev.on === 'using' ? 0 : 1]}${t}.`
	}
	const foe = ev.attacker !== undefined && g.insts[ev.attacker] ? (g.insts[ev.attacker].zone === 'identity' ? heroName(g, g.insts[ev.attacker].owner) : nameOf(g, ev.attacker)) : ''
	if (ev.on === 'foeWould') return `${foe} is about to ${ev.foe}.`
	if (ev.on === 'foeActs') return `${foe} ${ev.foe}s!`
	if (ev.on === 'foeActed') return `${foe} ${ev.foe === 'attack' ? 'attacked' : 'schemed'}.`
	if (ev.on === 'boosting' || ev.on === 'boosted') return `${foe}'s boost card: ${n} (+${g.insts[ev.card!] ? boostOf(g, ev.card!) : 0}).`
	if (ev.on === 'counting') return `Counting boost icons: ${n} has ${boostOf(g, ev.card!)}.`
	if (ev.on === 'hurting') return `${n} is about to take ${ev.dealt} damage${foe ? ` from ${foe}` : ''}.`
	if (ev.on === 'hurt') return `${n} took ${ev.dealt} damage${foe ? ` from ${foe}` : ''}.`
	if (ev.on === 'threatening') return `${ev.placed} threat is about to be placed on ${n}.`
	if (ev.on === 'threatened') return `${ev.placed} threat was placed on ${n}.`
	if (ev.on === 'lifted') return `${ev.placed} threat was removed from ${n}.`
	if (ev.on === 'completing') return `${n} is about to be completed!`
	if (ev.on === 'toughOff') return `${n} lost a tough status card.`
	if (ev.on === 'statusOn') return `${n} got a status card.`
	if (ev.on === 'revealing') return `${n} (${C(g, ev.card!).t.replace('_', ' ')}) is being revealed.`
	if (ev.on === 'revealed') return `${n} was revealed.`
	if (ev.on === 'enters') return `${n} entered play.`
	if (ev.on === 'played') return `You played ${n}.`
	if (ev.on === 'playingAny') return `You are playing ${n}.`
	if (ev.on === 'engages') return `${n} engaged you.`
	if (ev.on === 'spent') return `You spent ${n}.`
	if (ev.on === 'milled') return `${n} was discarded from the top of your deck.`
	if (ev.on === 'abUsed') {
		const m = ev.label === 'eagle-eyed' ? g.areas[ev.area].milled : undefined
		return `You used ${n}${m?.length ? ` and discarded ${m.map((u) => `${nameOf(g, u)} (${areaIcons(g, u)} icons)`).join(', ')}` : ''}.`
	}
	if (ev.on === 'foeGiven') return `${foe} is given a facedown boost card.`
	if (ev.on === 'falling') return `${n} would be defeated!`
	if (ev.on === 'defeat' || ev.on === 'fell') return `${n} is defeated.`
	if (ev.on === 'leaves') return `${n} leaves play.`
	if (ev.on === 'cleared') return `${n} has no threat left.`
	return MOMENT_TEXT[ev.on] ?? ''
}
/** Optional abilities that could hurt you, or that you do by hand, are always asked about. */
const ASK_FIRST = new Set(['flipPsi', 'manual', 'thatTo', 'flip', 'flipSelf', 'discardSelf', 'removeSelf', 'otherwise', 'shuffleOwnDeck', 'discardHand', 'mill', 'search', 'removeSelf', 'setHp', 'returnHand', 'cancelDeal', 'cancel', 'noRecover', 'recount', 'discardBack'])
const askFirst = (s: Step) => ASK_FIRST.has(s.k) || (s.k === 'dmg' && ['thisCard', 'hero', 'character'].includes(s.to))

/** Forced abilities first, then each player may use theirs, one at a time. */
function stepEvent(g: Game, j: Extract<Job, { k: 'event' }>): boolean {
	// "(Max 1 per basic power use.)": a second copy has to wait for the next one
	const again = (o: { uid: number }) => /max 1 per basic power use/i.test(C(g, o.uid).x ?? '') && j.used.some((k) => C(g, Number.parseInt(k)).n === C(g, o.uid).n)
	const all = pending(g, j).filter((o) => !j.used.includes(`${o.uid}:${o.k}`) && !again(o))
	if (j.step === 0) {
		const f = all.find((o) => /^forced/.test(o.ab.timing))
		if (f) {
			j.used.push(`${f.uid}:${f.k}`)
			useOnEvent(g, f.p, j.ev, f.uid, f.k)
			return false
		}
		j.step = 1
		const ar = g.areas[j.ev.area]
		j.left = rotate(ar.players, ar.first).filter((p) => !g.players[p].out)
		return false
	}
	const p = j.left[0]
	if (p === undefined) return true
	// a limited "ready your hero" isn't wasted on a ready hero
	const wasted = (ab: Ability) => !!ab.limit && ab.steps.length > 0 && ab.steps.every((s) => s.k === 'ready' && s.who === 'hero') && !heroOf(g, p).ex
	const mine = all.filter((o) => o.p === p && !/^forced/.test(o.ab.timing) && !wasted(o.ab))
	// free help from a card in play just happens
	const own = (o: { uid: number }) => o.uid === j.ev.card && isCardMoment(j.ev.on) && j.ev.on !== 'milled'
	const free = mine.find((o) => (own(o) || !held(g, I(g, o.uid))) && !o.ab.cost.length && (own(o) || !o.ab.steps.some(askFirst)))
	if (free) {
		j.used.push(`${free.uid}:${free.k}`)
		useOnEvent(g, p, j.ev, free.uid, free.k)
		return false
	}
	if (!mine.length) {
		j.left.shift()
		return false
	}
	ask(g, {
		who: p,
		kind: 'window',
		text: `${momentText(g, j.ev)} Use a card?`.trim(),
		options: mine.map((o) => {
			const c = C(g, o.uid)
			return { uid: o.uid, ab: o.k, label: `${held(g, I(g, o.uid)) && !o.ab.when ? `Play ${c.n} (cost ${costOf(g, o.p, o.uid)})` : c.n}: ${o.ab.text.replace(/^[^:]*:\s*/, '')}${toonNote(momentGap(g, o.p, I(g, o.uid), o.ab))}` }
		}),
	})
	return false
}

function abilitiesOf(g: Game, uid: number): Ability[] {
	const i = I(g, uid)
	if (i.zone === 'identity') {
		const pl = g.players[i.owner]
		if (i.blank) return []
		return parse(formCard(g, pl.id), card(pl.alter).n).abilities
	}
	return P(g, uid).abilities
}
const limKey = (k: number, ab: Ability) => (ab.limit === 'card' ? 200 + k : ab.limit === 'round' ? 100 + k : k)
/** "If / While …, this card gains: "…"": does it have the ability right now? */
function holds(g: Game, uid: number, ab: Ability): boolean {
	const x = I(g, uid)
	// Pip the Troll and Hellcat act from the hand, and only from there
	if ((x.zone === 'hand') !== !!ab.when?.some((w) => w.k === 'inHand') && (ab.when || x.zone !== 'hand')) return false
	const h = holder(g, x)
	const p = h >= 0 ? h : x.owner // a card just spent is already in the discard pile
	return !ab.when || ab.when.every((w) => {
		if (w.k === 'inHand') return true
		if (w.k === 'exhausted') return x.ex
		if (p < 0) return false
		const has = (u: number) => fitsMatch(g, p, u, { kind: 'card', traits: [w.trait] }, uid)
		return w.k === 'trait' ? has(g.players[p].ident) : [...(w.allies ? [] : [g.players[p].ident]), ...allies(g, p).map((a) => a.uid)].every(has)
	})
}
function usedUp(g: Game, uid: number, k: number, ab: Ability) {
	const i = I(g, uid)
	if (ab.when && !holds(g, uid, ab)) return true
	if (!ab.limit && !ab.cost.some((c) => c.k === 'exhaust')) return false
	if (ab.cost.some((c) => c.k === 'exhaust' && !c.hero) && i.ex) return true
	return !!ab.limit && (i.used?.filter((n) => n === limKey(k, ab)).length ?? 0) >= (ab.times ?? 1)
}
function markUsed(g: Game, uid: number, k: number, ab: Ability) {
	const i = I(g, uid)
	if (ab.limit) i.used = [...(i.used ?? []), limKey(k, ab)]
}
// ───────── costs (what stands before the "→") ─────────

/** Does this card fit "a Web-Warrior character", "an identity-specific card", "another Avenger ally"…? */
function fitsMatch(g: Game, p: number, uid: number, m: Match, src: number): boolean {
	const x = I(g, uid)
	const ident = x.zone === 'identity'
	const c = ident ? formCard(g, x.owner) : face(x)
	if (x.facedown || (m.other && uid === src)) return false
	const traits = [...traitWords(c), ...(ident ? (g.players[x.owner].gained ?? []) : []), ...grantedTraits(g, uid)]
	const kind = m.kind === 'card' || (m.kind === 'character' ? ident || c.t === 'ally' : m.kind === 'hero' ? ident && c.t === 'hero' : m.kind === 'identity' ? ident : c.t === m.kind)
	if (!kind || (m.traits && !m.traits.every((t) => traits.includes(t)))) return false
	if (m.name && c.n.toLowerCase() !== m.name) return false
	if (m.aspect && c.f !== m.aspect) return false
	if (m.res && !(c.res ?? '').includes(m.res)) return false
	if (m.own && c.f !== 'hero') return false
	if (m.shares) {
		const mine = [...traitWords(formCard(g, p)), ...(g.players[p].gained ?? [])]
		if (!traits.some((t) => mine.includes(t))) return false
	}
	return !m.hosting || attachments(g, uid).some((a) => traitWords(face(a)).includes(m.hosting!))
}
type CardCost = Extract<Cost, { k: 'cards' }>
/** The cards that may be used for this cost. */
function costCards(g: Game, p: number, src: number, c: CardCost, hand = g.players[p].hand): number[] {
	const pl = g.players[p]
	const all =
		c.from === 'hand'
			? hand
			: c.from === 'discard'
				? pl.discard
				: Object.values(g.insts)
						.filter((x) => x.area === pl.area && (x.zone === 'play' || x.zone === 'identity') && (x.ctrl === p || (x.zone === 'identity' && x.owner === p) || (c.act === 'choose' && x.owner >= 0)))
						.filter((x) => (c.act === 'exhaust' ? !x.ex : c.act === 'discard' || c.act === 'remove' ? x.zone === 'play' && !kw(g, x.uid, 'permanent') : true))
						.map((x) => x.uid)
	const ok = all.filter((u) => (c.from === 'play' || u !== src) && (!c.mine || I(g, u).ctrl === p) && (!c.playable || !playProblem(g, p, u, true)) && c.what.some((m) => fitsMatch(g, p, u, m, src)))
	if (!c.what.some((m) => m.top)) return ok
	const best = Math.max(...ok.map((u) => C(g, u).cost ?? 0))
	return ok.filter((u) => (C(g, u).cost ?? 0) === best)
}

type ResCost = Extract<Cost, { k: 'res' }>
/** Do these resources pay for it? A wild is any type. */
function pays(rs: string, c: ResCost, n: number): boolean {
	const of = (t: string) => [...rs].filter((r) => r === t).length
	const w = c.printed ? 0 : of('w')
	if (c.r) {
		const need = c.max ? c.r[0].repeat(n) : c.r
		return need.length <= rs.length && ['e', 'm', 'p', 'w'].reduce((a, t) => a + Math.max(0, [...need].filter((r) => r === t).length - of(t)), 0) <= ([...need].includes('w') ? 0 : w)
	}
	if (c.how === 'same') return Math.max(of('e'), of('m'), of('p')) + w >= n
	if (c.how === 'diff') return ['e', 'm', 'p'].filter((t) => of(t)).length + w >= n
	return rs.length >= n
}
const resN = (g: Game, p: number, c: ResCost, src: number) => (c.per ? countOf(g, g.players[p].area, p, c.per, src) : c.n)
/** The cheapest cards from `hand` (besides the pool) that pay for it: few cards that aren't resources, little waste. */
function findPay(g: Game, p: number, c: ResCost, n: number, hand: number[]): number[] | null {
	const pool = g.players[p].pool
	if (pays(pool, c, n)) return []
	const cards = hand.filter((u) => resourcesOf(g, u).length)
	if (!pays(pool + cards.map((u) => resourcesOf(g, u)).join(''), c, n)) return null
	let best: number[] | null = null
	let bestScore = Infinity
	const walk = (k: number, got: number[], rs: string, score: number) => {
		if (score >= bestScore) return
		if (pays(pool + rs, c, n)) {
			best = got
			bestScore = score
			return
		}
		if (k >= cards.length) return
		const r = resourcesOf(g, cards[k])
		walk(k + 1, [...got, cards[k]], rs + r, score + (C(g, cards[k]).t === 'resource' ? 1 : 10) + r.length)
		walk(k + 1, got, rs, score)
	}
	walk(0, [], '', 0)
	return best
}
/** Spend resources of the right types: `pay` if those cards do, else the cheapest way. */
function payRes(g: Game, p: number, c: ResCost, n: number, pay: number[] = []): boolean {
	const pl = g.players[p]
	const mine = pay.filter((u) => pl.hand.includes(u))
	const cards = mine.length && pays(pl.pool + mine.map((u) => resourcesOf(g, u)).join(''), c, n) ? mine : findPay(g, p, c, n, pl.hand)
	if (!cards) return false
	const rs = cards.map((u) => resourcesOf(g, u)).join('')
	// the pool first, but only what is needed
	let used = pl.pool
	for (let k = used.length - 1; k >= 0; k--) {
		const less = used.slice(0, k) + used.slice(k + 1)
		if (pays(less + rs, c, n)) used = less
	}
	for (const r of used) pl.pool = pl.pool.replace(r, '')
	toonsSpent(g, p)
	takeSync(pl, used)
	generated(g, p, rs.length)
	g.paid = used + rs
	for (const u of cards) {
		moveTo(g, u, 'discard')
		log(g, `${pl.name} spends ${nameOf(g, u)}.`, p)
		g.spent = [...(g.spent ?? []), { card: u, player: p }]
	}
	return true
}
/** The most that can be spent on "X [energy] resources" / "up to 3 resources" */
function mostRes(g: Game, p: number, c: ResCost, hand = g.players[p].hand): number {
	const rs = g.players[p].pool + hand.map((u) => resourcesOf(g, u)).join('')
	const n = c.r ? [...rs].filter((r) => r === c.r![0] || r === 'w').length : rs.length
	return c.max === 'X' ? n : Math.min(n, c.max ?? n)
}

/** Is "if …," before the arrow true? undefined: the game can't tell, so the player is asked. */
function costIf(g: Game, p: number, src: number, text: string): boolean | undefined {
	const t = text.toLowerCase()
	const pl = g.players[p]
	let m: RegExpMatchArray | null
	if (/^you are in alter-ego form$/.test(t)) return pl.form === 'alter'
	if (/^touched is attached to a friendly character$/.test(t)) return ['play', 'identity'].includes(touchedOn(g, pl.area)?.zone ?? '')
	if (/^there is an invocation card$/.test(t)) return topSpell(g, p) !== undefined
	if ((m = t.match(/^you are in (tiny|giant) hero form$/))) return pl.form === 'hero' && hasTrait(g, p, m[1])
	if ((m = t.match(/^there are no (\w+) minions in play$/))) return countOf(g, pl.area, p, `${m[1]} minion`, src) === 0
	if (/^you do not control any allies$/.test(t)) return allies(g, p).length === 0
	if (/^your remaining hit points are equal to or greater than your base hit points$/.test(t)) return stat(g, pl.ident, 'hp') - I(g, pl.ident).dmg >= (formCard(g, p).hp ?? 0)
	if (/^the number of counters here is at least 3 more than the number of players$/.test(t)) return I(g, src).ctr >= perHero(g, pl.area) + 3
	if ((m = t.match(/^(.+) is (in play|engaged with a player)$/))) return named(g, pl.area, m[1]).some((u) => m![2] === 'in play' || I(g, u).zone === 'engaged')
	return undefined
}

/** The character with Rogue's Touched upgrade. */
function touchedOn(g: Game, area: number): Inst | undefined {
	const h = named(g, area, 'touched').map((u) => I(g, u).host)[0]
	return h !== undefined ? g.insts[h] : undefined
}
/** Your card with this name, wherever it is. */
const ownCard = (g: Game, p: number, name: string) => Object.values(g.insts).find((x) => x.owner === p && x.zone !== 'identity' && face(x).n.toLowerCase() === name)
/** The characters Touched can go on: it has to be set aside or in play. */
function touchable(g: Game, p: number): number[] {
	const x = ownCard(g, p, 'touched')
	if (!x || !['setAside', 'play'].includes(x.zone)) return []
	return targetsFor(g, 'anyone', { area: g.players[p].area, player: p, src: x.uid }).filter((u) => u !== g.players[p].ident && !banned(g, 'upgrades', u) && !banned(g, 'playerCards', u))
}
/** Superpower Adaptation: events of the same classification in the discard pile of whoever owns the character with Touched. */
function adaptable(g: Game, p: number, src: number): number[] {
	const h = touchedOn(g, g.players[p].area)
	if (!h || h.owner < 0) return []
	const kind = (c: CardData) => (c.f === 'hero' || c.f === 'basic' ? c.f : 'aspect')
	const want = h.zone === 'identity' ? 'hero' : kind(face(h))
	return g.players[h.owner].discard.filter((u) => u !== src && C(g, u).t === 'event' && kind(C(g, u)) === want)
}
/** The enemies with this card of yours on them. Taking it off is how an attack picks its target, so guard counts. */
function dropHosts(g: Game, p: number, src: number, s: Extract<Step, { k: 'dropOff' }>): number[] {
	const area = g.players[p].area
	const all = s.what === 'host' ? minions(g, area).map((m) => m.uid) : targetsFor(g, 'enemy', { area, player: p, src, how: 'attack' }, true)
	return all.filter((u) => attachments(g, u).some((a) => face(a).n.toLowerCase() === s.name))
}
/** Can this step be done in full, as a cost has to be? */
/** non-Elite minions engaged with a player whose hero has this trait */
const shufflable = (g: Game, area: number, trait: string) =>
	Object.values(g.insts)
		.filter((x) => x.area === area && x.zone === 'engaged' && x.ctrl >= 0 && hasTrait(g, x.ctrl, trait) && !traitWords(C(g, x.uid)).includes('elite'))
		.map((x) => x.uid)

function canDo(g: Game, p: number, src: number, s: Step, text: string, hand: number[]): boolean {
	const ctx: Ctx = { area: g.players[p].area, player: p, src }
	const of = (who: Who) => (who === 'that' ? null : (fixedTargets(g, who, ctx) ?? targetsFor(g, who, ctx)).map((u) => g.insts[u]).filter(Boolean))
	const n = 'n' in s && typeof s.n === 'number' ? s.n : 1
	switch (s.k) {
		case 'leap':
			return won(g, ctx.area) > 0
		case 'exhaust':
			return of(s.who)?.some((x) => !x.ex) ?? true
		case 'dmg': {
			// a tough status card prevents it, so "take 1 damage" can't be paid ("deal 1 damage to …" can)
			const t = of(s.to)
			return !t || (t.length > 0 && !(/^take /i.test(text) && !/indirect/i.test(text) && t[0].tough))
		}
		case 'heal':
			return of(s.who)?.some((x) => x.dmg >= n) ?? true
		case 'thwart':
			return of(s.from)?.some((x) => x.thr >= n) ?? true
		case 'pick':
			return !!of(s.who)?.length
		case 'clearStatus':
			return of(s.who)?.some((x) => (s.s ? x[s.s] : x.stun || x.conf)) ?? true
		case 'counter':
			if (s.who && SUPPORT_PICK.has(s.who) && !of(s.who)?.length) return false
			return n >= 0 || (of(s.who ?? 'thisCard')?.some((x) => x.ctr >= -n) ?? true)
		case 'mill':
			return typeof s.n !== 'number' || g.players[p].deck.length >= s.n
		case 'tuckThat':
			return stashed(g, src).length < s.max
		case 'silk':
			return s.do !== 'spend' || silkUnder(g, p).length > 0
		case 'echo':
			return s.do !== 'take' || echoUnder(g, p).length > 0
		case 'ionic':
			return s.do !== 'drop' || ionicUnder(g, p).length >= (s.n ?? 1)
		case 'shuffleMinion':
			return shufflable(g, ctx.area, s.trait).length > 0
		case 'returnNamed':
			return Object.values(g.insts).some((x) => x.ctrl === p && x.zone === 'play' && face(x).n.toLowerCase() === s.name.toLowerCase())
		case 'touch':
			return touchable(g, p).length > 0
		case 'ownAside':
			return IN_PLAY.includes(ownCard(g, p, s.name)?.zone ?? 'setAside')
		case 'adapt':
			return adaptable(g, p, src).length > 0
		case 'dropOff':
			return dropHosts(g, p, src, s).length > 0
		case 'discardHand':
			return hand.length >= (s.n === 'half' ? 0 : s.n)
		default:
			return true
	}
}

/** Can all of it be paid from this hand? Cards and resources are only counted once. */
function canPay(g: Game, p: number, src: number, cost: Cost[], hand = g.players[p].hand.filter((u) => u !== src)): boolean {
	const taken: number[] = []
	const each: { opts: number[]; n: number }[] = []
	const x = I(g, src)
	const on = (c: { hero?: true; on?: string }) => (c.hero ? heroOf(g, p) : c.on ? (mine(g, p, c.on) ?? x) : x)
	const res: ResCost[] = []
	const suit = massOf(g, p)?.thr
	for (const c of cost) {
		if (c.k === 'exhaust') {
			if (on(c).ex) return false
			taken.push(on(c).uid)
		} else if (c.k === 'counter' && ((c.on && !mine(g, p, c.on)) || on(c).ctr < c.n)) return false
		else if (c.k === 'drain' && !(c.suit ? suit : on(c)[c.of])) return false
		else if (c.k === 'deck' && !g.players[p].deck.length) return false
		else if (c.k === 'hurt' && heroOf(g, p).tough) return false
		else if (c.k === 'if' && costIf(g, p, src, c.text) === false) return false
		else if (c.k === 'do' && !c.steps.every((s) => canDo(g, p, src, s, c.text, hand))) return false
		else if (c.k === 'res') res.push(c)
		else if (c.k === 'cards') {
			const opts = costCards(g, p, src, c, hand)
			const n = c.upTo ? 1 : c.n
			if (opts.length < n) return false
			if (c.from === 'hand' && c.act === 'discard') {
				// give up the cards worth least for paying
				const drop = [...opts].sort((a, b) => resourcesOf(g, a).length - resourcesOf(g, b).length).slice(0, n)
				hand = hand.filter((u) => !drop.includes(u))
			} else if (c.from === 'play') each.push({ opts, n })
		}
	}
	// one character can't be exhausted twice
	const assign = (k: number, used: number[]): boolean => {
		if (k >= each.length) return true
		const free = each[k].opts.filter((u) => !used.includes(u))
		if (each[k].n > 1) return free.length >= each[k].n && assign(k + 1, [...used, ...free.slice(0, each[k].n)])
		return free.some((u) => assign(k + 1, [...used, u]))
	}
	if (!assign(0, taken)) return false
	for (const c of res) {
		const n = c.max ? 1 : resN(g, p, c, src)
		const cards = findPay(g, p, c, n, hand)
		if (!cards) return false
		hand = hand.filter((u) => !cards.includes(u))
	}
	return cost.every((c) => c.k !== 'or' || c.options.some((o) => canPay(g, p, src, o.cost, hand)))
}
/** The card in play with this name that this player controls. */
const mine = (g: Game, p: number, name: string) => Object.values(g.insts).find((x) => x.zone === 'play' && x.ctrl === p && face(x).n.toLowerCase() === name)
/** Minions that can be discarded for the evidence on that card: 2 less than the hit points they have left. */
const framed = (g: Game, p: number, on: string) => {
	const have = mine(g, p, on)?.ctr
	if (have === undefined) return []
	return Object.values(g.insts)
		.filter((x) => x.area === g.players[p].area && x.zone === 'engaged' && !x.facedown && !hasAny(g, x.uid, ['elite']) && evidenceFor(g, x.uid) <= have)
		.map((x) => x.uid)
}
const evidenceFor = (g: Game, uid: number) => Math.max(0, stat(g, uid, 'hp') - I(g, uid).dmg - 2)
const openSchemes = (g: Game, area: number) => sides(g, area).filter((x) => face(x).t === 'side_scheme' && !kw(g, x.uid, 'permanent')).map((x) => x.uid)
/** Cards payPlay can play now: allies in the deck, or cards in hand with the printed icon. */
function payable(g: Game, p: number, s: Extract<Step, { k: 'payPlay' }>): number[] {
	const pl = g.players[p]
	const price = (u: number) => Math.max(0, costOf(g, p, u) - (s.off ?? 0))
	if (s.icon) return pl.hand.filter((u) => printedRes(g, u).includes(s.icon!) && !playProblem(g, p, u))
	const ok = s.what ? cardFilter(s.what) : (c: CardData) => c.t === 'ally'
	return pl.deck.filter((u) => {
		const c = C(g, u)
		const out = c.u && Object.values(g.insts).some((x) => x.ctrl === p && ['play', 'identity'].includes(x.zone) && face(x).n === c.n)
		if (!ok(c) || out || rulesProblem(g, p, u)) return false
		const at = parse(c).attach
		return (!at || attachTargets(g, p, at, u).length > 0) && !!autoPay(g, p, price(u), [u], u)
	})
}
/** The alter-egos Queen Ramonda can heal. */
const restable = (g: Game, area: number, trait: string) =>
	g.areas[area].players.map((q) => g.players[q]).filter((q) => !q.out && q.form === 'alter' && hasAny(g, q.ident, [trait]) && I(g, q.ident).dmg > 0).map((q) => q.ident)
const takesRes = (c: Cost) => c.k === 'res' || c.k === 'or'
const canPayCost = (g: Game, p: number, uid: number, ab: Ability) => {
	// counters set aside are still there for what doesn't take resources ("remove 1 toon counter →")
	if (g.players[p].toons && !ab.cost.some(takesRes)) g = withToons(g, p, -g.players[p].toons!)
	if (noTarget(g, p, uid, ab)) return false
	if (ab.steps.some((s) => s.k === 'syncRatio') && !syncable(g, p).length) return false
	if (ab.steps.some((s) => s.k === 'shuffleMinion' && !shufflable(g, g.players[p].area, s.trait).length)) return false
	const by = aid(g, p, ab)
	return canPay(by ? { ...g, players: g.players.map((q) => (q.id === p ? { ...q, pool: by.r + q.pool } : q)) } : g, p, uid, ab.cost)
}
/** All it does is discard this card, and something forbids that (Powerful Enchantments). */
const pinned = (g: Game, uid: number, ab: Ability) => ab.steps.length === 1 && ab.steps[0].k === 'discardSelf' && !!banned(g, 'discard', uid)
/** All it does is hurt "an enemy with an upgrade attached", and there is none. */
const noTarget = (g: Game, p: number, uid: number, ab: Ability) =>
	ab.steps.some((s) => (s.k === 'healRec' && !restable(g, g.players[p].area, s.trait).length) || (s.k === 'frame' && !framed(g, p, s.on).length) || (s.k === 'attachScheme' && (I(g, uid).zone !== 'play' || I(g, uid).host !== undefined || !openSchemes(g, g.players[p].area).length))) || ab.steps.length === 1 && ab.steps[0].k === 'dmg' && ab.steps[0].to === 'upgraded' && !targetsFor(g, 'upgraded', { area: g.players[p].area, player: p, src: uid, how: 'attack' }, true).length
/** A ready card that makes a resource for just this ability (Ruby Quartz Visor for Optic Blast). */
function aid(g: Game, p: number, ab: Ability): { x: Inst; r: string; gains: Step[] } | undefined {
	if (!ab.name) return undefined
	for (const x of Object.values(g.insts)) {
		if (x.zone !== 'play' || x.ctrl !== p || x.ex) continue
		const by = P(g, x.uid).abilities.find((a) => a.only === ab.name && (!a.form || a.form === g.players[p].form))
		if (by) return { x, r: by.steps.map((s) => (s.k === 'resource' ? s.r : '')).join(''), gains: by.steps.filter((s) => s.k === 'attackGains') }
	}
	return undefined
}

/** Cards to pay an event's printed cost with, so that what stands before its "→" can be paid too (null: it can't). */
export function payFor(g: Game, p: number, uid: number, ab?: Ability, cost = costOf(g, p, uid)): number[] | null {
	const pl = g.players[p]
	if (!ab?.cost.length) return autoPay(g, p, cost, [uid], uid)
	const hand = pl.hand.filter((u) => u !== uid)
	const keep: number[] = []
	for (const c of ab.cost) {
		const left = hand.filter((u) => !keep.includes(u))
		if (c.k === 'cards' && c.from === 'hand') keep.push(...costCards(g, p, uid, c, left).sort((a, b) => resourcesOf(g, a).length - resourcesOf(g, b).length).slice(0, c.upTo ? 1 : c.n))
		if (c.k === 'res') keep.push(...(findPay(g, p, c, c.max ? 1 : resN(g, p, c, uid), left) ?? []))
	}
	for (const ex of [[uid], [uid, ...keep]]) {
		const pay = autoPay(g, p, cost, ex, uid)
		if (pay && canPay(g, p, uid, ab.cost, hand.filter((u) => !pay.includes(u)))) return pay
	}
	return null
}

/** Steps that charge a cost. Choosing a player comes last: the others are paid by whoever uses the card. */
function charge(cost: Cost[]): Step[] {
	const last = (c: Cost) => c.k === 'do' && c.steps.some((s) => s.k === 'choosePlayer')
	return [...cost.filter((c) => !last(c)), ...cost.filter(last)].flatMap((c): Step[] => (c.k === 'do' ? c.steps : c.k === 'other' ? [{ k: 'manual', text: `First: ${c.text}.` }] : [{ k: 'cost', c }]))
}
/** Charge what needs no question right away. */
function payNow(g: Game, p: number, uid: number, c: Cost, pay: number[] = []): boolean {
	const x = I(g, uid)
	if (c.k === 'exhaust') (c.hero ? heroOf(g, p) : x).ex = true
	else if (c.k === 'counter') {
		bump(g, c.hero ? heroOf(g, p).uid : c.on ? mine(g, p, c.on)!.uid : uid, -c.n)
		x.used = [...(x.used ?? []), -1]
	} else if (c.k === 'res' && !c.max) payRes(g, p, c, resN(g, p, c, uid), pay)
	else if (c.k === 'discardThis') {
		// "+2 ATK for each charge counter here": remember them past the discard
		const had = x.ctr
		discard(g, uid)
		x.ctrWas = had
	}
	else return false
	return true
}
/** Start an ability or event: charge it, then (once everything is paid) its effect. */
function use(g: Game, p: number, uid: number, k: number, ab: Ability, steps: Step[], ctx: Ctx, pick?: number, event = false, pay: number[] = []) {
	// "If you are in Giant form, exhaust …": nothing is charged before that is answered
	const asks = ab.cost.some((c) => c.k === 'if' && costIf(g, p, uid, c.text) === undefined)
	const by = event ? undefined : aid(g, p, ab)
	if (by) {
		by.x.ex = true
		g.players[p].pool = by.r + g.players[p].pool
		generated(g, p, by.r.length)
		steps = [...steps, ...by.gains]
		pay = []
		log(g, `${face(by.x).n} pays for it.`, p)
	}
	const left = ab.cost.filter((c) => !(c.k === 'if' && !asks) && (asks || !payNow(g, p, uid, c, pay)))
	if (!event) markUsed(g, uid, k, ab)
	// a choice the player makes by hand can't be followed by the effect
	if (ab.cost.some((c) => c.k === 'other' && /^choose /i.test(c.text))) steps = [{ k: 'manual', text: ab.text.split('→').pop()!.trim() }]
	// "You become the target of that attack": whoever uses a (defense) ability is the one attacked
	const hit = attackJob(g)
	if (ab.tag === 'defense' && ab.form === 'hero' && hit?.mode === 'attack' && hit.target !== p && hit.defender === undefined && hit.step < 2) {
		hit.target = p
		log(g, `${heroName(g, p)} becomes the target of the attack.`, p)
	}
	if (left.length) ctx = { ...ctx, bill: g.next++ }
	resolve(g, ab, steps, ctx, pick, event)
	if (!left.length) return
	const todo = charge(left)
	g.jobs.push({ k: 'steps', cost: true, steps: todo, ctx: { ...ctx, player: p }, i: 0, pick: ['pick', 'touch', 'dropOff'].includes(todo[0]?.k) ? pick : undefined })
}
/** What was paid is known to the ability it was paid for ("that ally", "X", "for each card discarded this way"). */
function shareBill(g: Game, ctx: Ctx) {
	for (const j of g.jobs)
		if ('ctx' in j && j.ctx !== ctx && j.ctx.bill !== undefined && j.ctx.bill === ctx.bill) {
			const { that, picks, milled, paid, did } = ctx
			Object.assign(j.ctx, { that, picks, milled, paid, did })
			// "choose a player → that player …"
			const cost = g.jobs.find((x) => x.k === 'steps' && x.ctx === ctx)
			if (cost?.k === 'steps' && cost.steps.some((s) => s.k === 'choosePlayer')) j.ctx.player = ctx.player
		}
}

/** One part of a cost that needs a choice. */
function stepCost(g: Game, j: Extract<Job, { k: 'steps' }>, c: Cost, next: () => boolean): boolean {
	const { ctx } = j
	const p = ctx.player
	const pl = g.players[p]
	const src = ctx.src
	const name = nameOf(g, src)
	const askN = (max: number, what: string): number | null => {
		if (max <= 1) return max
		if (j.pick !== undefined) return j.pick + 1
		ask(g, { who: p, kind: 'choose', options: Array.from({ length: max }, (_, k) => String(k + 1)), text: `${name}: ${what}`, card: src })
		return null
	}
	const paid = (n: number, cards: number[] = []) => (ctx.paid = { n: (cards.length ? (ctx.paid?.cards.length ?? 0) : 0) + n, cards: [...(ctx.paid?.cards ?? []), ...cards] })
	const swap = (steps: Step[]) => {
		j.steps = [...j.steps.slice(0, j.i), ...steps, ...j.steps.slice(j.i + 1)]
		j.pick = undefined
		return j.i >= j.steps.length
	}
	if (payNow(g, p, src, c)) return next()
	switch (c.k) {
		case 'if': {
			let yes = costIf(g, p, src, c.text)
			if (yes === undefined) {
				if (j.pick === undefined) {
					ask(g, { who: p, kind: 'choose', options: ['Yes', 'No'], text: `${name}: is this true? “${c.text}”`, card: src })
					return false
				}
				yes = j.pick === 0
			}
			if (yes) return next()
			log(g, `${name}: nothing happens.`, p)
			j.i = j.steps.length
			if (ctx.bill !== undefined) g.jobs = g.jobs.filter((x) => x === j || !('ctx' in x) || x.ctx.bill !== ctx.bill)
			return true
		}
		case 'or': {
			const can = c.options.flatMap((o) => {
				const n = toonGap(g, p, (h) => canPay(h, p, src, o.cost))
				return n === undefined ? [] : [{ ...o, label: o.label + toonNote(n), n }]
			})
			if (!can.length) return next()
			if ((can.length > 1 || can[0].n) && j.pick === undefined) {
				ask(g, { who: p, kind: 'choose', options: can.map((o) => o.label), text: `${name}: how do you pay?`, card: src })
				return false
			}
			const o = can[j.pick ?? 0] ?? can[0]
			setAside(g, p, (pl.toons ?? 0) + o.n)
			return swap(charge(o.cost))
		}
		case 'res': {
			const n = askN(Math.min(mostRes(g, p, c), c.cap ? countOf(g, pl.area, p, c.cap, src) : Infinity), 'how many resources do you spend?')
			if (n === null) return false
			payRes(g, p, c, n)
			paid(n)
			return next()
		}
		case 'deck': {
			const n = askN(Math.min(c.max, pl.deck.length), 'how many cards do you discard from the top of your deck?')
			if (n === null) return false
			ctx.paid = { n, cards: pl.deck.slice(0, n) }
			return swap([{ k: 'mill', n }])
		}
		case 'hurt': {
			const left = Math.max(1, stat(g, pl.ident, 'hp') - heroOf(g, p).dmg)
			const n = askN(Math.min(c.max ?? left, left), 'how much damage do you take?')
			if (n === null) return false
			paid(n)
			return swap([{ k: 'dmg', n, to: 'hero' }])
		}
		case 'drain': {
			const x = c.hero ? heroOf(g, p) : ((c.suit && massOf(g, p)) || I(g, src))
			const max = Math.min(c.max ?? x[c.of], x[c.of])
			const n = c.all ? max : askN(max, c.of === 'thr' ? 'how much threat do you remove?' : 'how many counters do you remove?')
			if (n === null) return false
			paid(n)
			if (c.of === 'ctr') bump(g, x.uid, -n)
			else if (x.zone === 'main' || x.zone === 'side') removeThreat(g, x.uid, n, ctx)
			else x.thr -= n
			return next()
		}
		case 'cards': {
			j.picks ??= []
			const stop = j.pick === -1
			let opts = costCards(g, p, src, c).filter((u) => !j.picks!.includes(u))
			// leave a card for the rest of the cost ("an X-Force character and an X-Men character")
			const rest = j.steps.slice(j.i + 1).flatMap((s) => (s.k === 'cost' && s.c.k === 'cards' && s.c.from === c.from && c.act !== 'choose' ? [s.c] : []))
			if (rest.length && !c.upTo) {
				const ok = opts.filter((u) => rest.every((r) => costCards(g, p, src, r).some((v) => v !== u)))
				if (ok.length) opts = ok
			}
			const take = (u: number) => {
				j.picks!.push(u)
				opts = opts.filter((v) => v !== u)
				if (c.act === 'exhaust') I(g, u).ex = true
				else if (c.act === 'discard') {
					if (c.from === 'play') discard(g, u)
					else moveTo(g, u, 'discard')
				} else if (c.act === 'remove') {
					for (const a of attachments(g, u)) discard(g, a.uid, true)
					moveTo(g, u, 'removed')
				}
				log(g, `${pl.name} ${c.act === 'remove' ? 'removes from the game' : c.act === 'exhaust' ? 'exhausts' : c.act === 'discard' ? 'discards' : 'chooses'} ${nameOf(g, u)}.`, p)
			}
			if (j.pick !== undefined && opts.includes(j.pick)) take(j.pick)
			j.pick = undefined
			while (c.random && j.picks.length < c.n && opts.length) take(opts[Math.floor(rand(g) * opts.length)])
			if (!c.upTo && opts.length <= c.n - j.picks.length) [...opts].forEach(take)
			if (!stop && j.picks.length < c.n && opts.length) {
				const of = c.upTo ? (j.picks.length ? ` (${j.picks.length} so far)` : '') : c.n > 1 ? ` (${j.picks.length + 1} of ${c.n})` : ''
				const text = `${name}: ${c.text}${of}.`
				const skip = !!c.upTo && j.picks.length > 0
				if (c.from === 'play') ask(g, { who: p, kind: 'target', options: opts, text, why: 'cost', skip, card: src })
				else ask(g, { who: p, kind: 'searchPick', options: opts, text, skip, card: src })
				return false
			}
			paid(j.picks.length, j.picks)
			ctx.picks = [...(ctx.picks ?? []), ...j.picks]
			if (c.act === 'discard') ctx.milled = j.picks
			if (j.picks.length) ctx.that = j.picks[j.picks.length - 1]
			ctx.did = j.picks.length > 0
			j.picks = undefined
			return next()
		}
	}
	return next()
}

// ───────── paying ─────────

/** resources on a card discarded from the top of a deck: Domino counts each of her printed [wild] icons twice */
function countedRes(g: Game, uid: number): string {
	const rs = printedRes(g, uid)
	const p = I(g, uid).owner
	return p >= 0 && parse(C(g, g.players[p].ident)).rules.some((r) => r.k === 'milledWildTwice') ? rs.replace(/w/g, 'ww') : rs
}

/** the resource icons printed on a card */
const printedRes = (g: Game, uid: number): string => {
	const x = I(g, uid)
	const rs = C(g, uid).res ?? ''
	if (x.zone === 'hand') {
		const all = rs && table(g, x.area).find((y) => youOf(g, y) === x.owner && textOf(y).rules.some((r) => r.k === 'allRes'))
		return all ? textOf(all).rules.flatMap((r) => (r.k === 'allRes' ? [r.r.repeat(rs.length)] : []))[0] : rs
	}
	return IN_PLAY.includes(x.zone) ? rs + attachments(g, uid).flatMap((a) => textOf(a).rules.flatMap((r) => (r.k === 'extraRes' ? [r.r] : []))).join('') : rs
}
/** What a card in hand generates when it is spent (on `paidFor`, when that is a card): The Power of Justice, Band Together… */
export function resourcesOf(g: Game, uid: number, paidFor?: number): string {
	const x = I(g, uid)
	let rs = printedRes(g, uid)
	const p = x.owner
	if (p < 0) return rs
	for (const r of parse(C(g, uid)).rules) {
		if (r.k === 'spendIn' && g.players[p].form !== r.form) return ''
		if (r.k === 'makes') rs += r.r.repeat(Math.min(r.max, tally(g, x, p, r.per)))
		if (r.k === 'confident') {
			const hurt = heroOf(g, p).dmg
			rs = rs.repeat(hurt === 0 ? 3 : hurt < 5 ? 2 : 1)
		}
		if (r.k === 'double' && paidFor !== undefined && (r.f ? C(g, paidFor).f === r.f : traitWords(C(g, paidFor)).includes(r.trait!))) rs += rs
	}
	return worthFor(g, rs, paidFor)
}
/** what resources count for when they pay for this card: wilds may be doubled, or only one type is allowed */
function worthFor(g: Game, rs: string, paidFor?: number): string {
	if (paidFor === undefined) return rs
	const only = parse(C(g, paidFor)).rules.find((r) => r.k === 'onlyRes')
	if (only?.k === 'onlyRes') rs = [...rs].filter((r) => r === only.r || r === 'w').join('')
	return wilds(g, paidFor) ? rs.replace(/w/g, 'ww') : rs
}
/** "Double the number of [wild] resources generated while paying for this card" */
const wilds = (g: Game, uid: number) => parse(C(g, uid)).rules.some((r) => r.k === 'wilds')

/** What playing this card costs this player now. */
export function costOf(g: Game, p: number, uid: number): number {
	const x = I(g, uid)
	const c = face(x)
	const pr = parse(c, card(g.players[p].alter).n)
	const rules = pr.rules
	let n = Math.max(0, c.cost ?? 0) // X is part of the ability's own cost
	if (pr.discount?.traits.some((t) => hasTrait(g, p, t))) n -= pr.discount.n
	for (const r of rules) if (r.k === 'price' && (!r.if || r.if.every((q) => standing(g, x, q, p)))) n += r.n * (r.per ? tally(g, x, p, r.per) : 1)
	for (const y of table(g, g.players[p].area)) {
		const you = youOf(g, y)
		for (const r of rulesOn(g, y, 'tax', you)) {
			if (r.you && you !== p) continue
			if ((r.types && !r.types.includes(c.t)) || (r.trait && !traitWords(c).includes(r.trait)) || (r.from !== undefined && (c.cost ?? 0) < r.from)) continue
			if (r.first && g.plays?.some((q) => q.player === p && (!r.types || r.types.includes(face(q).t)))) continue
			n += r.n
		}
	}
	for (const c of g.cheapNext ?? []) if (isNext(g, c, p, uid)) n -= c.n
	if (echoUnder(g, p).some((y) => y.uid === uid)) n -= 2
	if (deckTopFree(g, p) === uid) n -= deckTopRules(g, p).reduce((a, r) => a + (r.less ?? 0), 0)
	return Math.max(0, n - (g.players[p].cheap ?? 0))
}
/** Falcon: "During the player phase, play with the top card of the encounter deck faceup." */
export const encTopShown = (g: Game, area: number): number | undefined =>
	g.areas[area].players.some((p) => !g.players[p].out && g.players[p].scan === g.round) || g.phase === 'player' && g.areas[area].players.some((p) => !g.players[p].out && /^During the player phase, play with the top card of the encounter deck faceup/im.test(formCard(g, p).x ?? '') && !heroOf(g, p).blank) ? g.areas[area].encDeck[0] : undefined
/** Is this the "next Avenger ally you play this phase"? */
function isNext(g: Game, c: NonNullable<Game['cheapNext']>[number], p: number, uid: number): boolean {
	if (c.area !== g.players[p].area || (c.player !== undefined && c.player !== p)) return false
	const parts = c.what.replace(/(event|ally|upgrade|support) card$/, '$1').split(' or ')
	const kind = parts[parts.length - 1].split(' ').pop()!
	return parts.some((q) => isWhat(g, uid, /\b(card|event|ally|upgrade|support)$/.test(q) ? q : `${q} ${kind}`))
}
/** This card is being played, and its cost is settled. */
function notePlay(g: Game, p: number, uid: number) {
	g.cheapNext = g.cheapNext?.filter((c) => !isNext(g, c, p, uid))
	g.plays = [...(g.plays ?? []), { player: p, code: C(g, uid).c, area: g.players[p].area }]
}
/** "When you play a card from your hand, … → reduce the cost" that this player's identity can still use (Star-Lord). */
function cheaper(g: Game, p: number): { uid: number; k: number; ab: Ability; n: number } | undefined {
	const uid = g.players[p].ident
	const abs = abilitiesOf(g, uid)
	for (let k = 0; k < abs.length; k++) {
		const s = abs[k].steps.find((s) => s.k === 'cheaper')
		if (s?.k === 'cheaper' && (!abs[k].form || abs[k].form === g.players[p].form) && !usedUp(g, uid, k, abs[k])) return { uid, k, ab: abs[k], n: s.n }
	}
}
/** the game as it is while a card is played for n less */
const discounted = (g: Game, p: number, n: number): Game => ({ ...g, players: g.players.map((q) => (q.id === p ? { ...q, cheap: n } : q)) })
/** Do these resources pay for this card: enough of them, and the types its Requirement asks for? */
function covers(g: Game, rs: string, cost: number, paidFor?: number): boolean {
	if (rs.length < cost) return false
	const need = paidFor === undefined ? undefined : parse(C(g, paidFor)).rules.find((r): r is Extract<Rule, { k: 'need' }> => r.k === 'need')
	return !need || pays(rs, { k: 'res', n: need.r.length, r: need.r }, need.r.length)
}
/** the pool, as it counts for this card */
const poolFor = (g: Game, p: number, paidFor?: number) => worthFor(g, g.players[p].pool + kinFor(g, p, paidFor), paidFor)
/** the extra [wild] that are there only while you pay for one of your identity's own cards */
function kinFor(g: Game, p: number, paidFor?: number): string {
	const pl = g.players[p]
	if (!pl.kin || paidFor === undefined || C(g, paidFor).f !== 'hero' || C(g, paidFor).st !== C(g, pl.ident).st) return ''
	return 'w'.repeat(Math.min(pl.kin, [...pl.pool].filter((r) => r === 'w').length))
}
/** Spider-Ham: counters on the hero that can still be spent as [wild] resources */
export const toonsLeft = (g: Game, p: number): number =>
	g.players[p]?.form === 'hero' && !heroOf(g, p).blank && parse(formCard(g, p)).rules.some((r) => r.k === 'spendCtr') ? heroOf(g, p).ctr : 0
/** the game with n more of them set aside */
const withToons = (g: Game, p: number, n: number): Game => {
	const h: Game = { ...g, insts: { ...g.insts, [g.players[p].ident]: { ...heroOf(g, p) } }, players: g.players.map((q) => (q.id === p ? { ...q } : q)) }
	setAside(h, p, (g.players[p].toons ?? 0) + n)
	return h
}
/** Set exactly n counters aside in the pool as [wild]; what isn't spent goes back on the hero. */
function setAside(g: Game, p: number, n: number) {
	const pl = g.players[p]
	for (let k = (pl.toons ?? 0) - n; k > 0; k--) pl.pool = pl.pool.replace(/w(?!.*w)/, '')
	pl.pool += 'w'.repeat(Math.max(0, n - (pl.toons ?? 0)))
	heroOf(g, p).ctr += (pl.toons ?? 0) - n
	pl.toons = n || undefined
}
/** Something was paid from the pool: other resources went first, the counters no longer in it are gone. */
function toonsSpent(g: Game, p: number) {
	const pl = g.players[p]
	const left = Math.min(pl.toons ?? 0, [...pl.pool].filter((r) => r === 'w').length)
	const n = (pl.toons ?? 0) - left
	if (n) log(g, `${pl.name} spends ${n} toon counter${n > 1 ? 's' : ''}.`, p)
	pl.toons = left || undefined
}
/** How many more counters would have to be spent to make this possible? 0: none, undefined: it can't be paid. */
function toonGap(g: Game, p: number, ok: (h: Game) => boolean): number | undefined {
	if (ok(g)) return 0
	for (let n = 1, max = toonsLeft(g, p); n <= max; n++) if (ok(withToons(g, p, n))) return n
	return undefined
}
const toonNote = (n: number | undefined) => (n ? ` (spends ${n} toon counter${n > 1 ? 's' : ''})` : '')
/** For the UI and autoplay: how many more counters make this card playable */
export const toonsToPlay = (g: Game, p: number, uid: number) => toonGap(g, p, (h) => !playProblem(h, p, uid)) || 0

/** Can the player pay `cost` from hand (without the `exclude` cards) and their resource pool? */
export function affordable(g: Game, p: number, cost: number, exclude: number[], paidFor?: number) {
	exclude = keepReflexes(g, p, paidFor, exclude)
	return covers(g, poolFor(g, p, paidFor) + g.players[p].hand.filter((u) => !exclude.includes(u)).map((u) => resourcesOf(g, u, paidFor)).join(''), cost, paidFor)
}
/** A cheap way to pay: resource cards first, then the cards with the most resources. */
export function autoPay(g: Game, p: number, cost: number, exclude: number[], paidFor?: number): number[] | null {
	exclude = keepReflexes(g, p, paidFor, exclude)
	const pool = poolFor(g, p, paidFor)
	if (covers(g, pool, cost, paidFor)) return []
	const gives = new Map(g.players[p].hand.filter((u) => !exclude.includes(u)).map((u) => [u, resourcesOf(g, u, paidFor)]))
	const cands = [...gives.keys()].filter((u) => gives.get(u)!.length > 0)
	cands.sort((a, b) => {
		const ra = C(g, a).t === 'resource' ? 0 : 1
		const rb = C(g, b).t === 'resource' ? 0 : 1
		return ra - rb || gives.get(b)!.length - gives.get(a)!.length
	})
	const out: number[] = []
	let rs = pool
	for (const u of cands) {
		if (covers(g, rs, cost, paidFor)) break
		// enough resources but not the right types yet: only cards that help
		if (rs.length >= cost && covers(g, pool + [...gives.values()].join(''), cost, paidFor) && !helps(g, rs, gives.get(u)!, paidFor!)) continue
		out.push(u)
		rs += gives.get(u)!
	}
	if (!covers(g, rs, cost, paidFor)) return null
	// leave out what turned out not to be needed
	for (const u of [...out]) {
		const less = out.filter((v) => v !== u)
		if (covers(g, pool + less.map((v) => gives.get(v)!).join(''), cost, paidFor)) out.splice(out.indexOf(u), 1)
	}
	return out
}
/** does a card with these resources bring a Requirement closer? */
function helps(g: Game, rs: string, more: string, paidFor: number): boolean {
	const need = parse(C(g, paidFor)).rules.find((r): r is Extract<Rule, { k: 'need' }> => r.k === 'need')!.r
	const of = (s: string, t: string) => [...s].filter((q) => q === t).length
	return more.includes('w') || ['e', 'm', 'p'].some((t) => of(need, t) > of(rs, t) && more.includes(t))
}
/** M.O.R.B.I.U.S. notices every resource generated. */
function generated(g: Game, p: number, n: number) {
	if (n > 0) g.made = [...(g.made ?? []), { player: p, n }]
}
/** Take `used` out of the Sync Ratio part of the pool: how many that was. */
function takeSync(pl: Game['players'][number], used: string): number {
	let left = pl.sync ?? ''
	let n = 0
	for (const r of used)
		if (left.includes(r)) {
			left = left.replace(r, '')
			n++
		}
	pl.sync = left || undefined
	return n
}
/** SP//dr's ready Interface upgrades */
const syncable = (g: Game, p: number) => Object.values(g.insts).filter((x) => x.ctrl === p && x.zone === 'play' && !x.ex && face(x).t === 'upgrade' && traitWords(face(x)).includes('interface')).map((x) => x.uid)
/** Pay for a card that is being played, and remember that it was. */
function spend(g: Game, p: number, cost: number, pay: number[], paidFor: number): boolean {
	const pl = g.players[p]
	const cards = pay.filter((u) => pl.hand.includes(u) && u !== paidFor)
	const rs = cards.map((u) => resourcesOf(g, u, paidFor)).join('')
	const worth = (s: string) => worthFor(g, s, paidFor)
	const pool = pl.pool + kinFor(g, p, paidFor)
	// Echo: playing what is tucked under her takes a Photographic Reflexes too
	const tucked = echoUnder(g, p).some((x) => x.uid === paidFor)
	const mirror = reflexes(g, p, paidFor, pay)
	if ((tucked && mirror === undefined) || !covers(g, worth(pool) + rs, cost, paidFor)) return false
	// the pool first, but only what is needed
	let used = pool
	for (let k = used.length - 1; k >= 0; k--) {
		const less = used.slice(0, k) + used.slice(k + 1)
		if (covers(g, worth(less) + rs, cost, paidFor)) used = less
	}
	for (const r of used) pl.pool = pl.pool.replace(r, '')
	if (used) pl.kin = undefined
	g.bySync = takeSync(pl, used)
	generated(g, p, rs.length)
	toonsSpent(g, p)
	// counters that weren't needed are back before the card counts them, unless it asks for more resources itself
	if (!parse(C(g, paidFor)).abilities.some((a) => a.cost.some(takesRes))) setAside(g, p, 0)
	g.paid = worth(used) + rs + worth(pl.over ?? '')
	pl.over = undefined
	// "Limit once per card": the next card you pay for is another one
	for (const x of Object.values(g.insts)) if (x.ctrl === p && x.used) x.used = x.used.filter((n) => n < 200 || n >= 300)
	for (const u of cards) {
		moveTo(g, u, 'discard')
		g.spent = [...(g.spent ?? []), { card: u, player: p, paidFor }]
	}
	if (tucked) {
		I(g, paidFor).noLearn = true
		moveTo(g, mirror!, 'discard')
		log(g, `${pl.name} discards Photographic Reflexes to play ${nameOf(g, paidFor)} from under ${nameOf(g, pl.ident)}.`, p)
	} else if (pl.hand.includes(paidFor)) delete I(g, paidFor).noLearn
	notePlay(g, p, paidFor)
	return true
}

// ───────── targets for effect steps ─────────

/** is a card with this name (lower case) attached to it? */
const huntable = (g: Game, area: number) => [...g.areas[area].encDeck, ...g.areas[area].encDiscard].filter((u) => C(g, u).t === 'minion')
const holding = (g: Game, u: number, name: string) => attachments(g, u).some((a) => face(a).n.toLowerCase() === name)
/** a copy of your set-aside card that isn't in play (made when first needed, so older saved games have them too) */
function asideCopy(g: Game, p: number, name: string): number | undefined {
	const own = Object.values(g.insts).filter((x) => x.owner === p && card(x.code).n.toLowerCase() === name)
	const free = own.find((x) => !IN_PLAY.includes(x.zone))
	if (free) return free.uid
	const c = setCards(`${g.players[p].set}_${name}`)[0]
	return c && own.length < c.q ? make(g, c.c, p, g.players[p].area, 'setAside') : undefined
}
function targetsFor(g: Game, who: Who, ctx: Ctx, attackTag = false): number[] {
	const ar = g.areas[ctx.area]
	const p = ctx.player
	/** a crisis icon guards the main scheme, unless whoever thwarts ignores it */
	const blocked = () => {
		const by = g.insts[ctx.src]?.zone === 'play' && C(g, ctx.src).t === 'ally' ? ctx.src : g.players[p].ident
		const past = (what: Ignored) => passes(g, ctx.how === 'thwart' ? by : undefined, what, ctx.src)
		// (thwart) events and abilities can't get past a patrol either
		return (crisis(g, ctx.area) && !past('cri')) || (ctx.how === 'thwart' && engaged(g, p).some((m) => kw(g, m.uid, 'patrol')) && !past('patrol'))
	}
	if (who.startsWith('one:')) return targetsFor(g, 'enemy', ctx, attackTag).filter((u) => holding(g, u, who.slice(4)))
	switch (who) {
		case 'aSupport':
			return supports(g, ctx.area)
		case 'ctrSupport':
			return supports(g, ctx.area).filter((u) => I(g, u).ctr > 0)
		case 'shieldSupport':
		case 'shieldSupports':
			return shieldSupports(g, ctx.area)
		case 'tiredShieldSupports':
			return shieldSupports(g, ctx.area).filter((u) => I(g, u).ex)
		case 'shieldSupportFrom':
			return shieldSupports(g, ctx.area).length > 1 ? shieldSupports(g, ctx.area).filter((u) => I(g, u).ctr > 0) : []
		case 'otherShieldSupport':
			return shieldSupports(g, ctx.area).filter((u) => u !== ctx.that)
		case 'upgraded':
			return targetsFor(g, 'enemy', ctx, attackTag).filter((u) => attachments(g, u).some((a) => face(a).t === 'upgrade'))
		case 'enemy': {
			// whoever attacks: the ally whose attack this is, else your hero
			const by = g.insts[ctx.src]?.zone === 'play' && C(g, ctx.src).t === 'ally' ? ctx.src : g.players[p].ident
			const es = enemies(g, ctx.area).filter((u) => !attackTag || (!banned(g, 'attacked', u) && !banned(g, 'attack', by, ctx, u) && canToll(g, p, tolls(g, p, 'target', u))))
			if (attackTag && !ignores(g, by, 'guard') && engaged(g, p).some((m) => kw(g, m.uid, 'guard'))) return es.filter((u) => I(g, u).zone !== 'villain')
			return es
		}
		case 'minion':
			return minions(g, ctx.area).map((m) => m.uid)
		case 'villain':
			return [ar.villain]
		case 'scheme':
			return schemes(g, ctx.area).filter((u) => !(u === ar.main && blocked()))
		case 'main':
			return blocked() ? [] : [ar.main]
		case 'side':
			return sides(g, ctx.area).map((s) => s.uid)
		case 'anyone':
			return [...enemies(g, ctx.area), ...targetsFor(g, 'anyFriendly', ctx)]
		case 'character':
			return [g.players[p].ident, ...allies(g, p).map((a) => a.uid)]
		case 'ally':
			return allies(g, p).map((a) => a.uid)
		case 'anyFriendly':
			return friends(g, ctx.area)
		case 'tired':
			return [g.players[p].ident, ...allies(g, p).map((a) => a.uid)].filter((u) => g.insts[u]?.ex)
		case 'statused':
			return [...friends(g, ctx.area), ...enemies(g, ctx.area)].filter((u) => statusSwaps(g, u).length)
		default:
			return []
	}
}
/** every identity and ally on the players' side */
const friends = (g: Game, area: number) => g.areas[area].players.filter((q) => !g.players[q].out).flatMap((q) => [g.players[q].ident, ...allies(g, q).map((a) => a.uid)])
const STATUS = { stun: 'stunned', conf: 'confused', tough: 'tough' } as const
type Status = keyof typeof STATUS
/** the ways to replace a status card on this character with a different one */
function statusSwaps(g: Game, u: number): { from: Status; to: Status }[] {
	const x = I(g, u)
	const all = Object.keys(STATUS) as Status[]
	return all.filter((s) => x[s] > 0).flatMap((from) => all.filter((to) => to !== from && !x[to]).map((to) => ({ from, to })))
}
const crisis = (g: Game, area: number) => icons(g, area, 'cri') > 0

/** The cards a "each X" / fixed reference means. */
const IN_PLAY: Zone[] = ['villain', 'engaged', 'side', 'main', 'env', 'attached', 'play', 'identity']
/** Cards in play in this game area with this name (case-insensitive). */
export function named(g: Game, area: number, name: string): number[] {
	const n = name.toLowerCase().replace(/^the /, '')
	return Object.values(g.insts)
		.filter((x) => x.area === area && IN_PLAY.includes(x.zone) && !x.facedown && face(x).n.toLowerCase().replace(/^the /, '') === n)
		.map((x) => x.uid)
}

function fixedTargets(g: Game, who: Who, ctx: Ctx): number[] | null {
	const ar = g.areas[ctx.area]
	const p = ctx.player
	if (who.startsWith('named:')) return named(g, ctx.area, who.slice(6))
	if (who.startsWith('with:')) return enemies(g, ctx.area).filter((u) => holding(g, u, who.slice(5)))
	if (who === 'picks') return (ctx.picks ?? []).filter((u) => g.insts[u])
	if (who === 'leastScheme' || who === 'mostScheme') {
		const ss = schemes(g, ctx.area).filter((u) => g.insts[u])
		if (!ss.length) return []
		const best = ss.reduce((a, u) => ((who === 'leastScheme' ? g.insts[u].thr < g.insts[a].thr : g.insts[u].thr > g.insts[a].thr) ? u : a), ss[0])
		return [best]
	}
	switch (who) {
		case 'villain':
			return [ar.villain]
		case 'eachEnemy':
			return enemies(g, ctx.area)
		case 'myMinions':
			return engaged(g, p).map((m) => m.uid)
		case 'eachMinion':
			return minions(g, ctx.area).map((m) => m.uid)
		case 'main':
			return [ar.main]
		case 'eachScheme':
			return schemes(g, ctx.area)
		case 'eachSide':
			return sides(g, ctx.area).map((s) => s.uid)
		case 'mySupports':
			return supports(g, ctx.area).filter((u) => g.insts[u].ctrl === p)
		case 'thisCard':
			return [ctx.src]
		case 'hero':
			return [g.players[p].ident]
		case 'suit':
			return [massOf(g, p)?.uid].filter((u) => u !== undefined)
		case 'villainAndMine':
			return [ar.villain, ...engaged(g, p).map((m) => m.uid)]
		case 'eachUpgrade':
			return Object.values(g.insts).filter((x) => x.zone === 'play' && x.ctrl === p && face(x).t === 'upgrade').map((x) => x.uid)
		case 'eachHero':
			return ar.players.filter((q) => !g.players[q].out).map((q) => g.players[q].ident)
		case 'eachAlly':
			return allies(g, p).map((a) => a.uid)
		case 'eachFriendly':
			return [g.players[p].ident, ...allies(g, p).map((a) => a.uid)]
		case 'attached': {
			const h = g.insts[ctx.src]?.host
			return h ? [h] : []
		}
		case 'that':
			// a response to an attack: the enemy, unless a step has named another card in play since
			if (ctx.foe !== undefined) return [ctx.that, ctx.foe].filter((u): u is number => u !== undefined && IN_PLAY.includes(g.insts[u]?.zone)).slice(0, 1)
			return ctx.that ? [ctx.that] : ctx.attack ? [ctx.attack] : []
		default:
			return null
	}
}

const supports = (g: Game, area: number) => table(g, area).filter((x) => x.zone === 'play' && face(x).t === 'support').map((x) => x.uid)
const shieldSupports = (g: Game, area: number) => supports(g, area).filter((u) => hasAny(g, u, ['shield']))
/** supports the player picks one of */
const SUPPORT_PICK = new Set<Who>(['shieldSupport', 'shieldSupportFrom', 'otherShieldSupport', 'aSupport', 'ctrSupport'])

const WHO_TEXT: Partial<Record<Who, string>> = {
	shieldSupport: 'a S.H.I.E.L.D. support',
	shieldSupportFrom: 'the support to take the counter from',
	otherShieldSupport: 'the support to move it to',
	aSupport: 'a support',
	ctrSupport: 'a support to take a counter from',
	enemy: 'an enemy',
	upgraded: 'an enemy with an upgrade attached',
	minion: 'a minion',
	scheme: 'a scheme',
	side: 'a side scheme',
	character: 'a friendly character',
	ally: 'an ally',
	anyFriendly: 'a friendly character',
	anyone: 'any character',
	statused: 'a character with a status card',
}

function stepEffect(g: Game, j: Extract<Job, { k: 'steps' }>): boolean {
	if (j.i >= j.steps.length) return true
	const s = j.steps[j.i]
	const ctx = j.ctx
	const area = ctx.area
	const p = ctx.player
	const src = ctx.src
	const srcName = g.insts[src] ? nameOf(g, src) : ''
	const attackTag = !!(j as { attack?: boolean }).attack
	const next = () => {
		j.i++
		j.pick = undefined
		return j.i >= j.steps.length
	}
	/** resolve a reference to one or more cards, asking when it's "a/an …" */
	const refs = (who: Who): number[] | null => {
		const f = fixedTargets(g, who, ctx)
		if (f) return f.filter((u) => g.insts[u])
		const opts = targetsFor(g, who, ctx, attackTag)
		if (j.pick !== undefined && opts.includes(j.pick)) return [j.pick]
		if (opts.length === 0) return []
		if (opts.length === 1) return opts
		ask(g, { who: p, kind: 'target', options: opts, text: `${srcName}: choose ${WHO_TEXT[who] ?? (who.startsWith('one:') ? `an enemy with ${who.slice(4).replace(/\b[a-z]/g, (w) => w.toUpperCase())} attached` : who)}.`, why: describe(s), card: src })
		return null
	}
	switch (s.k) {
		case 'dmg': {
			const t = refs(s.to)
			if (!t) return false
			if (dares(g, j, s, t)) return false
			const n1 = typeof s.n === 'object' && 'expr' in s.n && s.n.expr === 'downed' ? (ctx.downed ?? 0) : nval(g, s.n, area, stat(g, g.players[p].ident, 'atk'), p, src, ctx.that, ctx.milled, ctx.paid)
			const nOf = (u: number) => (onIt(s.n) ? nval(g, s.n, area, 0, p, src, u) : n1)
			let any = 0
			const hard = s.thru && (s.thru === true || hasTrait(g, p, s.thru)) ? { ...ctx, thru: true as const } : ctx
			const pj = ctx.own !== undefined ? powerJob(g, ctx.own) : undefined
			const foes: number[] = pj?.mode === 'attack' ? t.filter((u) => ['villain', 'engaged'].includes(I(g, u).zone)) : []
			// Throw de Card: each hit of the event, but not again for "… 2 additional damage"
			const every = () => (s.to !== 'that' || !pj!.targets.length ? (pj!.every ?? 0) : 0)
			for (const u of foes) {
				const key = `${j.i}:${u}`
				if (pj!.told?.includes(key)) continue
				pj!.told = [...(pj!.told ?? []), key]
				if (aboutToHit(g, pj!, u, nOf(u) + pj!.plus + every())) return false
			}
			// damage that isn't your attack: cards may prevent it too
			const rest = t.filter((u) => !foes.includes(u))
			if (!s.sure)
				for (const u of rest) {
					const n = nOf(u)
					if (n <= 0) continue
					const key = `${j.i}:${u}`
					if (j.told?.includes(key)) continue
					j.told = [...(j.told ?? []), key]
					j.facing = u
					if (emit(g, hurtEv(g, 'hurting', u, n, ctx))) return false
				}
			j.facing = undefined
			const more = foes.length ? pj!.plus + every() : 0
			if (foes.length) pj!.plus = 0
			const each = t.map((u) => nOf(u) + more)
			for (const u of t) {
				const n = nOf(u)
				const got = foes.includes(u) ? hitFoe(g, pj!, u, Math.max(0, n + more), hard) : damage(g, u, softened(j, u, n), hard, s.sure)
				if (got && !foes.includes(u)) emit(g, hurtEv(g, 'hurt', u, got, ctx))
				any += got
				if (t.length === 1) ctx.spilled = got ? (g.insts[u]?.hit?.excess ?? 0) : 0 // kept here: leaving play forgets the hit
				if (s.stun) setStatus(g, u, 'stun')
			}
			if (t.length) log(g, `${srcName}: ${each.length ? [...new Set(each)].join(' / ') : n1 + more} damage to ${t.map((u) => nameOf(g, u)).join(', ')}.`, p)
			if (t.length === 1 && ['enemy', 'upgraded', 'minion', 'character', 'ally'].includes(s.to)) ctx.that = t[0] // "…that enemy" later on
			ctx.did = any > 0
			return next()
		}
		case 'thwart': {
			// "from among schemes in play": one at a time, if there is anything to divide
			if (s.among && typeof s.n === 'number' && s.n > 1 && targetsFor(g, s.from, ctx).filter((u) => I(g, u).thr > 0).length > 1) {
				j.steps = [...j.steps.slice(0, j.i), ...Array.from({ length: s.n }, (): Step => ({ k: 'thwart', n: 1, from: s.from })), ...j.steps.slice(j.i + 1)]
				return false
			}
			// a crisis icon (or patrol) also stops a player card that names the main scheme
			const mine = s.from === 'main' && !!g.insts[src] && ['hero', 'alter_ego', 'ally', 'event', 'support', 'upgrade', 'resource'].includes(C(g, src).t)
			const t = mine ? targetsFor(g, 'main', ctx) : refs(s.from)
			if (!t) return false
			if (dares(g, j, s, t)) return false
			const first = t.length === 1 && onIt(s.n) ? t[0] : ctx.that
			const n = nval(g, s.n, area, stat(g, g.players[p].ident, 'thw'), p, src, first, ctx.milled, ctx.paid)
			let any = 0
			const pj = ctx.own !== undefined ? powerJob(g, ctx.own) : undefined
			const lift = pj?.mode === 'thwart' ? pj : undefined
			const more = lift && t.length ? lift.plus : 0
			if (lift && t.length) lift.plus = 0
			const had = t.filter((u) => I(g, u).thr > 0)
			for (const u of t) any += lift ? liftThreat(g, lift, u, n + more, ctx) : removeThreat(g, u, n, ctx)
			// side schemes this emptied ("for each side scheme defeated this way")
			ctx.downed = had.filter((u) => I(g, u).zone === 'side' && I(g, u).thr <= 0).length
			if (t.length) log(g, `${srcName}: removes ${n + more} threat from ${t.map((u) => (g.insts[u] ? nameOf(g, u) : 'a scheme')).join(', ')}.`, p)
			if (t.length === 1 && ['scheme', 'side'].includes(s.from)) ctx.that = t[0]
			ctx.did = any > 0
			ctx.lifted = any
			ctx.cleared = had.some((u) => (g.insts[u]?.thr ?? 0) <= 0)
			return next()
		}
		case 'threat': {
			const t = refs(s.on)
			if (!t) return false
			const own = typeof s.n === 'object' && 'expr' in s.n ? ({ lifted: ctx.lifted ?? 0, fallen: ctx.fallen ?? 0 } as Record<string, number>)[s.n.expr] : undefined
			const n = own ?? nval(g, s.n, area, 0, p, src, ctx.that, ctx.milled, ctx.paid)
			if (s.on === 'suit' && t.length) log(g, `${srcName}: ${n} threat on ${nameOf(g, t[0])}.`, p)
			for (const u of t) placeThreat(g, u, n, ctx)
			ctx.did = t.length > 0
			return next()
		}
		case 'drawIf': {
			const had = g.players[p].hand.length
			draw(g, p, 1)
			const u = g.players[p].hand[g.players[p].hand.length - 1]
			const fits = g.players[p].hand.length > had && new RegExp(`\\b${s.trait}\\b`, 'i').test(card(I(g, u).code).tr ?? '')
			log(g, `${srcName}: draw 1${fits ? `, a card with the ${s.trait} trait` : ''}.`, p)
			j.i++
			if (fits) pushSteps(g, s.steps, ctx)
			return false
		}
		case 'draw': {
			const n = nval(g, s.n, area, 0, p, src, ctx.that, ctx.milled, ctx.paid)
			const who = s.each ? g.areas[area].players.filter((q) => !g.players[q].out) : [p]
			for (const q of who) draw(g, q, n)
			log(g, `${srcName}: draw ${n}.`, p)
			ctx.did = true
			return next()
		}
		case 'heal': {
			const t = refs(s.who)
			if (!t) return false
			let any = 0
			for (const u of t) any += stopped(g, 'heal', u, "can't be healed", ctx) ? 0 : heal(g, u, s.n === 'all' ? 'all' : nval(g, s.n, area, 0, p, src, ctx.that, ctx.milled, ctx.paid))
			if (t.length) log(g, `${srcName}: heals ${any} damage from ${t.map((u) => nameOf(g, u)).join(', ')}.`, p)
			ctx.did = any > 0
			return next()
		}
		case 'status': {
			const t = refs(s.who)
			if (!t) return false
			let any = false
			for (const u of t) {
				const before = I(g, u)[s.s]
				setStatus(g, u, s.s)
				if (g.insts[u] && I(g, u)[s.s] > before) any = true
			}
			const word = { stun: 'stunned', conf: 'confused', tough: 'gains a tough status' }[s.s]
			if (t.length) log(g, `${srcName}: ${t.map((u) => nameOf(g, u)).join(', ')} ${word}.`, p)
			if (t.length === 1 && ['enemy', 'minion', 'ally'].includes(s.who)) ctx.that = t[0]
			ctx.did = any
			return next()
		}
		case 'ready':
		case 'exhaust': {
			const t = refs(s.who)
			if (!t) return false
			let any = false
			for (const u of t) {
				const x = I(g, u)
				if (x.ex !== (s.k === 'exhaust')) any = true
				if (s.k === 'exhaust') x.ex = true
				else readyCard(g, u, ctx)
			}
			ctx.did = any
			return next()
		}
		case 'surge':
			markSurge(g, s.that && ctx.that !== undefined ? ctx.that : src)
			return next()
		case 'surgeIfNot':
			if (s.by ? !ctx.milled?.length : !ctx.did) markSurge(g, src)
			return next()
		case 'activate': {
			const mode = s.mode === 'activate' ? (g.players[p].form === 'hero' ? 'attack' : 'scheme') : s.mode
			const jobs: Job[] = [activation(g, area, g.areas[area].villain, p, mode)]
			if (s.minions) for (const m of engaged(g, p)) jobs.push(activation(g, area, m.uid, p, mode))
			if (s.also) for (const u of named(g, area, s.also)) if (I(g, u).zone === 'engaged') jobs.push(activation(g, area, u, p, mode))
			j.i++
			const gains = trailingGains(j)
			for (const jb of jobs) if (jb.k === 'activate') jb.gains.push(...gains)
			for (const jb of jobs.reverse()) g.jobs.push(jb)
			return false
		}
		case 'resource': {
			const from = s.on === 'energy form' ? energyForms(g, p).find((x) => !x.facedown) : s.on ? table(g, area).find((x) => x.ctrl === p && isWhat(g, x.uid, s.on!)) : undefined
			let r = s.r.repeat(s.n === undefined ? 1 : nval(g, s.n, area, 0, p, src, ctx.that, ctx.milled, ctx.paid)) + (from ? printedRes(g, from.uid) : '')
			if (s.spendSelf) {
				if (!g.players[p].hand.includes(src)) return next()
				r = printedRes(g, src) + r
				moveTo(g, src, 'discard')
				g.spent = [...(g.spent ?? []), { card: src, player: p }]
			}
			if (s.over) g.players[p].over = (g.players[p].over ?? '') + r
			else g.players[p].pool += r
			generated(g, p, r.length)
			if (s.kin) g.players[p].kin = (g.players[p].kin ?? 0) + s.kin
			log(g, `${srcName}: +${r.length} resource${s.kin ? ` (${r.length + s.kin} for a ${heroName(g, p)} card)` : ''}.`, p)
			return next()
		}
		case 'myKind': {
			const mine = Object.values(g.insts).filter((x) => x.ctrl === p && x.zone === 'play' && face(x).t === 'upgrade' && traitWords(face(x)).includes(s.trait) && !(s.other && x.uid === ctx.that))
			ctx.did = mine.length > 0
			if (s.act === 'readyOne') {
				const tired = mine.filter((x) => x.ex).map((x) => x.uid)
				if (tired.length > 1 && j.pick === undefined) {
					ask(g, { who: p, kind: 'target', options: tired, text: `${srcName}: ready which upgrade?`, card: src, why: 'pick' })
					return false
				}
				const u = j.pick ?? tired[0]
				j.pick = undefined
				if (u !== undefined) readyCard(g, u, ctx)
				return next()
			}
			for (const x of mine)
				if (s.act === 'ready') readyCard(g, x.uid, ctx)
				else if (s.act === 'exhaust') x.ex = true
				else {
					log(g, `${srcName}: ${nameOf(g, x.uid)} is discarded.`, p)
					discard(g, x.uid)
				}
			return next()
		}
		case 'hoard': {
			const u = ctx.that
			if (u !== undefined && g.insts[u]?.zone === 'discard') {
				log(g, `${nameOf(g, u)} goes facedown under ${srcName}.`, g.insts[u].owner)
				moveTo(g, u, 'removed', { host: src })
			}
			return next()
		}
		case 'phaseRetaliate': {
			const x = I(g, g.players[p].ident)
			x.bonus = { ...(x.bonus ?? {}), retaliate: (x.bonus?.retaliate ?? 0) + s.n }
			log(g, `${heroName(g, p)} has retaliate ${s.n} until the end of the phase.`, p)
			return next()
		}
		case 'energy': {
			const mine = energyForms(g, p)
			// so that Photon Speed knows whether the form was already Photon
			const by = g.insts[src]
			if (by && s.to) by.shifted = undefined
			ctx.did = false
			if (s.off) {
				for (const x of mine) x.facedown = true
				return next()
			}
			const can = mine.filter((x) => x.facedown && (!s.to || card(x.code).n.toLowerCase() === s.to))
			if (!can.length) return next()
			const no = banned(g, 'mass', g.players[p].ident)
			if (no) {
				log(g, `${g.players[p].name} can't change energy forms (${face(no).n}).`, p)
				return next()
			}
			const pick = can.length === 1 ? can[0].uid : j.pick
			if (pick === undefined || !can.some((x) => x.uid === pick)) {
				ask(g, { who: p, kind: 'target', options: can.map((x) => x.uid), text: `${srcName}: choose your energy form.`, card: src })
				return false
			}
			j.pick = undefined
			for (const x of mine) x.facedown = true
			const form = I(g, pick)
			form.facedown = false
			form.used = undefined
			if (by && s.to) by.shifted = true
			ctx.did = true
			log(g, `${heroName(g, p)} changes to ${card(form.code).n} energy form.`, p)
			emit(g, { on: 'flipped', area, player: p, card: pick })
			return next()
		}
		case 'discardRandom': {
			const who = s.each ? g.areas[area].players : [p]
			ctx.milled = []
			let any = false
			for (const q of who) {
				for (let k = 0; k < s.n; k++) {
					const h = g.players[q].hand
					if (!h.length) break
					const u = h[Math.floor(rand(g) * h.length)]
					moveTo(g, u, 'discard')
					ctx.milled.push(u)
					log(g, `${g.players[q].name} discards ${nameOf(g, u)} at random.`, q)
					any = true
				}
			}
			ctx.did = any
			return next()
		}
		case 'discardControl': {
			const opts = playArea(g, p)
				.concat(Object.values(g.insts).filter((x) => x.ctrl === p && x.zone === 'play' && x.host !== undefined))
				.filter((x) => s.kinds.includes(face(x).t) && !kw(g, x.uid, 'permanent'))
				.map((x) => x.uid)
			if (!opts.length) {
				ctx.did = false
				return next()
			}
			if (j.pick === undefined || !opts.includes(j.pick)) {
				if (opts.length === 1) j.pick = opts[0]
				else {
					ask(g, { who: p, kind: 'target', options: opts, text: `${srcName}: choose a card you control to discard.`, why: 'discard', card: src })
					return false
				}
			}
			log(g, `${g.players[p].name} discards ${nameOf(g, j.pick)}.`, p)
			discard(g, j.pick)
			ctx.did = true
			return next()
		}
		case 'loseCounters': {
			for (const x of Object.values(g.insts)) if (x.ctrl === p && IN_PLAY.includes(x.zone) && x.ctr > 0) bump(g, x.uid, -x.ctr)
			return next()
		}
		case 'nemesis': {
			const pl = g.players[p]
			const nem = pl.nemesis.filter((u) => g.insts[u]?.zone === 'setAside')
			const minion = nem.find((u) => C(g, u).t === 'minion')
			const side = nem.find((u) => C(g, u).t === 'side_scheme')
			ctx.did = minion !== undefined
			if (minion !== undefined) {
				log(g, `${pl.name}'s nemesis appears: ${nameOf(g, minion)}!`, p)
				I(g, minion).zone = 'dealt'
				I(g, minion).ctrl = p
			}
			const rest = nem.filter((u) => u !== minion && u !== side)
			for (const u of rest) {
				I(g, u).zone = 'encDeck'
				g.areas[area].encDeck.push(u)
			}
			shuffle(g, g.areas[area].encDeck)
			pl.nemesis = []
			j.i++
			if (side !== undefined) {
				I(g, side).zone = 'dealt'
				g.jobs.push({ k: 'reveal', area, player: p, uid: side, step: 0, fromDeck: false })
			}
			if (minion !== undefined) g.jobs.push({ k: 'reveal', area, player: p, uid: minion, step: 0, fromDeck: false })
			return false
		}
		case 'dealEncounter': {
			const who = s.each ? g.areas[area].players.filter((q) => !g.players[q].out) : [s.first ? g.areas[area].players[g.areas[area].first] : p]
			for (const q of who) dealTo(g, q)
			log(g, `${srcName}: ${s.each ? 'each player is' : 'you are'} dealt an encounter card.`, p)
			return next()
		}
		case 'noDamage': {
			const aj = attackJob(g)
			if (aj) aj.after = [...(aj.after ?? []), { steps: s.steps, ctx }]
			return next()
		}
		case 'mass':
			ctx.did = turnMass(g, p, s.to, src)
			return next()
		case 'pry': {
			const on = s.on === 'that' ? (fixedTargets(g, 'that', ctx) ?? []) : undefined
			const has = new RegExp(`\\b(?:${s.has.join('|')})\\b\\s*(?:\\([^)]*\\)\\s*)?:`, 'i')
			const opts = table(g, area).filter((x) => face(x).t === 'attachment' && x.host !== undefined && (!on || on.includes(x.host)) && !kw(g, x.uid, 'permanent') && has.test((card(x.code).x ?? '').replace(/<[^>]+>/g, ''))).map((x) => x.uid)
			ctx.did = false
			if (!opts.length) return next()
			if (j.pick === undefined) {
				ask(g, { who: p, kind: 'choose', options: [...opts.map((u) => `Discard ${nameOf(g, u)} (on ${nameOf(g, I(g, u).host!)})`), ...(s.may ? ['No'] : [])], text: `${srcName}: discard an attachment.`, card: src })
				return false
			}
			const u = opts[j.pick]
			if (u !== undefined) {
				discard(g, u)
				ctx.did = true
			}
			return next()
		}
		case 'flipSelf': {
			const x = g.insts[src]
			if (x && isPsi(x)) {
				flipPsi(g, x.uid)
				return next()
			}
			if (x && isMass(card(x.code))) {
				turnMass(g, x.ctrl)
				return next()
			}
			const m = x?.code.match(/^(\d+)([ab])$/)
			const other = m ? CARDS.find((c) => c.c === m[1] + (m[2] === 'a' ? 'b' : 'a')) : undefined
			if (x && other && other.t === face(x).t) {
				log(g, `${srcName} flips to its other side${other.n !== srcName ? ` (${other.n})` : ''}.`, p)
				x.code = other.c
				x.used = undefined
				if (x.zone === 'side' && x.doomed) {
					x.doomed = undefined
					x.thr = (other.bt ?? 0) * (has(other, 'btF') ? 1 : perHero(g, area))
					const h = kw(g, src, 'hinder')
					if (h) x.thr += h
				}
				j.i++
				emit(g, { on: 'flipped', area, player: p, card: src })
				return false
			}
			j.steps = [...j.steps.slice(0, j.i), { k: 'manual', text: 'Flip this card.' }, ...j.steps.slice(j.i + 1)]
			return false
		}
		case 'bonus': {
			const t = fixedTargets(g, s.who, ctx) ?? [g.players[p].ident]
			for (const u of t) {
				const x = I(g, u)
				if (s.vsMe) {
					x.bonus = { ...(x.bonus ?? {}), vs: [...(x.bonus?.vs ?? []), { p, n: s.n }] }
					continue
				}
				if (s.round) {
					x.roundBonus = { ...(x.roundBonus ?? {}), [s.stat]: (x.roundBonus?.[s.stat] ?? 0) + s.n }
					continue
				}
				x.bonus = { ...(x.bonus ?? {}), [s.stat]: (x.bonus?.[s.stat] ?? 0) + s.n }
				if (s.fight) {
					const aj = attackJob(g)
					if (aj) aj.undo = [...(aj.undo ?? []), { uid: u, stat: s.stat, n: s.n }]
				}
			}
			return next()
		}
		case 'choose': {
			// an exhausted identity can't be exhausted to pay for an option
			const able = s.options.filter((o) => (o.steps[0]?.k === 'exhaustHeroCost' ? !heroOf(g, p).ex : /→/.test(o.label) && o.steps[0]?.k === 'counter' ? canDo(g, p, src, o.steps[0], '', []) : o.steps[0]?.k === 'choosePlayer' && o.steps[0].ready ? g.areas[area].players.some((q) => !g.players[q].out && !heroOf(g, q).ex) : true))
			// nothing to discard or remove, nobody to attach it to: not an option
			const real = able.filter((o) => {
				const q = o.steps[0]
				if (q?.k === 'cost' && q.c.k === 'cards' && !q.c.upTo && !o.steps.some((r) => r.k === 'surgeIfNot')) return costCards(g, p, src, q.c).length > 0
				if (q?.k === 'search' && q.zone === 'discard') return g.players[p].discard.some((u) => cardFilter(q.what)(C(g, u)))
				if (q?.k === 'ready' && q.who.startsWith('named:')) return !!fixedTargets(g, q.who, ctx)?.some((u) => I(g, u).ex)
				if (q?.k === 'dmg' && q.to.startsWith('one:')) return targetsFor(g, q.to, ctx, attackTag).length > 0
				if (q?.k === 'counter' && q.must) return !!fixedTargets(g, q.who!, ctx)?.some((u) => I(g, u).ctr >= (typeof q.n === 'number' && q.n < 0 ? -q.n : 1))
				if (q?.k === 'payPlay') return payable(g, p, q).length > 0
				if (q?.k === 'spendRes') {
					const rs = g.players[p].pool + g.players[p].hand.map((u) => resourcesOf(g, u)).join('') + 'w'.repeat(toonsLeft(g, p))
					return [...rs].filter((r) => q.r === 'any' || r === q.r || r === 'w').length >= q.n
				}
				return !(q?.k === 'attachSelf' && q.who.startsWith('named:') && !fixedTargets(g, q.who, ctx)?.length)
			})
			const can = real.length ? real : able.length ? able : s.options
			// no evidence to spend: nothing to ask
			if (can.length === 1 && !can[0].steps.length && s.options.some((o) => o.steps[0]?.k === 'counter' && o.steps[0].must)) return next()
			if (j.pick === undefined || !can[j.pick]) {
				ask(g, { who: p, kind: 'choose', options: can.map((o) => o.label), text: `${srcName}: choose one.`, card: src })
				return false
			}
			const opt = can[j.pick]
			j.steps = [...j.steps.slice(0, j.i), ...(opt?.steps ?? []), ...j.steps.slice(j.i + 1)]
			j.pick = undefined
			return j.i >= j.steps.length
		}
		case 'counter': {
			const t = s.who ? (SUPPORT_PICK.has(s.who) ? refs(s.who) : (fixedTargets(g, s.who, ctx) ?? [])) : [src]
			if (!t) return false
			if (s.who && SUPPORT_PICK.has(s.who)) ctx.that = t[0]
			const cn = nval(g, s.n, area, 0, p, src, ctx.that, ctx.milled, ctx.paid)
			let moved = 0
			for (const u of t) {
				if (!g.insts[u]) continue
				const add = s.max === undefined ? cn : Math.min(cn, Math.max(0, s.max - I(g, u).ctr))
				if (cn < 0) moved += Math.min(-cn, I(g, u).ctr)
				if (add || !cn) bump(g, u, add)
				if (add > 0) moved += add
			}
			// "remove all … counters. … for each counter removed this way"
			if (s.n === -99) ctx.paid = { n: moved, cards: [] }
			ctx.did = s.max === undefined ? t.length > 0 : moved > 0
			return next()
		}
		case 'choosePlayer': {
			const ps = g.areas[area].players.filter((q) => !g.players[q].out && (!s.ready || !heroOf(g, q).ex))
			if (ps.length <= 1) {
				if (ps.length) j.ctx = { ...ctx, player: ps[0] }
				return next()
			}
			if (j.pick === undefined) {
				ask(g, { who: p, kind: 'choose', options: ps.map((q) => g.players[q].name), text: `${srcName}: choose a player.`, card: src })
				return false
			}
			// later steps ("that player …") act for the chosen player
			j.ctx = { ...ctx, player: ps[j.pick] ?? p }
			return next()
		}
		case 'noop':
			return next()
		case 'attackPlus': {
			// a (thwart) or (attack) card played during an enemy's activation means that activation, not itself
			const aj = (ctx.attack !== undefined && attackJob(g)) || current(g)
			const n = nval(g, s.n, area, 0, p, src, ctx.that, ctx.milled, ctx.paid)
			if (aj?.k === 'power') aj.plus += n
			else if (aj) {
				aj.plus = (aj.plus ?? 0) + n
				if (n) log(g, `${srcName}: ${nameOf(g, aj.enemy)} gets ${n > 0 ? '+' : ''}${n} ${s.stat.toUpperCase()} for this ${s.stat === 'atk' ? 'attack' : 'scheme'}.`, p)
			}
			return next()
		}
		case 'powerPlus': {
			const aj = current(g)
			// Sisterly Bond: your hero's ATK for an attack, THW for a thwart
			const match = typeof s.n === 'object' && 'expr' in s.n && s.n.expr === 'matching power'
			// The Best Defense…: the defender's ATK in place of its DEF
			const swap = typeof s.n === 'object' && 'expr' in s.n && s.n.expr === 'atk for def'
			const d = aj && aj.k !== 'power' ? aj.defender : undefined
			// Befuddle: the attacker's THW in place of its ATK
			const fuddled = typeof s.n === 'object' && 'expr' in s.n && s.n.expr === 'thw for atk'
			const n = fuddled ? (aj?.k === 'power' ? stat(g, aj.uid, 'thw') - stat(g, aj.uid, 'atk') : 0) : swap ? (d !== undefined ? stat(g, d, 'atk') - stat(g, d, 'def') : 0) : Math.min(s.max ?? Infinity, match ? (aj?.k === 'power' ? stat(g, g.players[p].ident, aj.mode === 'attack' ? 'atk' : 'thw') : 0) : nval(g, s.n, area, 0, p, src, ctx.that, ctx.milled, ctx.paid))
			const extra = s.basic !== undefined && aj?.k === 'power' && aj.basic ? s.basic - n : 0
			if (extra && aj?.k === 'power') aj.plus += extra
			if (aj?.k === 'power' && s.every) aj.every = (aj.every ?? 0) + n
			else if (aj?.k === 'power') aj.plus += n
			else if (aj?.defender !== undefined) {
				const x = I(g, aj.defender)
				x.bonus = { ...(x.bonus ?? {}), def: (x.bonus?.def ?? 0) + n }
				aj.undo = [...(aj.undo ?? []), { uid: x.uid, stat: 'def', n }]
			}
			if (aj && n) log(g, `${srcName}: ${n > 0 ? '+' : ''}${n} for this ${aj.k === 'power' ? aj.mode : 'defense'}.`, p)
			return next()
		}
		case 'powerCons': {
			const pj = powerJob(g)
			if (pj) pj.cons = s.n === 'none' || pj.cons === 'none' ? 'none' : pj.cons + nval(g, s.n, area, 0, p, src, ctx.that, ctx.milled, ctx.paid)
			return next()
		}
		case 'enterSelf':
			if (g.insts[src]?.zone === 'hand') {
				const to = ctx.that !== undefined && g.insts[ctx.that]?.zone === 'identity' ? g.insts[ctx.that].owner : p
				putIntoPlay(g, src, to)
				if (kw(g, src, 'toughness')) I(g, src).tough = 1
				log(g, `${srcName} enters play.`, p)
			}
			return next()
		case 'prepare': {
			const pj = powerJob(g)
			const u = drawEncounter(g, area)
			j.i++
			if (u === null) return false
			moveTo(g, u, 'encDiscard')
			const own = P(g, u).abilities.filter((a) => a.timing === 'preparation')
			const abs = own.length ? own.map((ab) => ({ from: u, ab })) : given(g, area, 'unprepared')
			log(g, `${srcName} discards ${nameOf(g, u)}${abs.length ? ` — ${abs.map((a) => a.ab.text).join(' ')}` : ': no Preparation ability.'}`, p)
			if (pj && abs.length) pj.prepared = true
			for (const a of abs.reverse()) pushSteps(g, a.ab.steps.filter((s) => s.k !== 'cost' || canPay(g, p, a.from, [s.c])), { area, player: p, src: a.from, that: pj?.uid })
			return false
		}
		case 'shut': {
			const pj = powerJob(g)
			if (pj) pj.shut = s.back && g.areas[area].expert ? 'back' : (pj.shut ?? true)
			return next()
		}
		case 'attackMe': {
			const pj = powerJob(g)
			if (pj && g.insts[src]?.zone === 'engaged') {
				pj.pick = src
				log(g, `The attack hits ${srcName} instead.`, p)
			}
			return next()
		}
		case 'powerEnd': {
			const pj = powerJob(g)
			if (pj) pj.after.push({ if: s.if, steps: s.steps, ctx: { area, player: p, src, that: pj.uid } })
			return next()
		}
		case 'ifCounters': {
			j.i++
			const have = s.hero ? heroOf(g, p).ctr : src === g.areas[area].main ? (g.insts[src]?.mctr ?? 0) : (g.insts[src]?.ctr ?? 0)
			if (have >= s.n) pushSteps(g, s.steps, ctx)
			return false
		}
		case 'ifHero': {
			j.i++
			if (g.players[p].form === 'hero') pushSteps(g, s.steps, ctx)
			return false
		}
		case 'minionsActivate': {
			j.i++
			const ms = Object.values(g.insts).filter((x) => x.area === area && x.zone === 'engaged' && !g.players[x.ctrl]?.out && (!s.trait || (!x.facedown && (face(x).tr ?? '').toLowerCase().split(/\.\s*/).includes(s.trait))))
			if (s.trait) ctx.did = ms.length > 0
			for (const m of ms.reverse()) g.jobs.push(activation(g, area, m.uid, m.ctrl, g.players[m.ctrl].form === 'hero' ? 'attack' : 'scheme'))
			return false
		}
		case 'engageSelf': {
			const x = g.insts[src]
			if (x) {
				g.areas[area].encDiscard = g.areas[area].encDiscard.filter((u) => u !== src)
				x.zone = 'engaged'
				x.ctrl = p
				if (kw(g, src, 'toughness')) x.tough = 1
				entered(g, src)
			}
			return next()
		}
		case 'shuffleOwnDeck': {
			const x = g.insts[src]
			if (x) {
				if (x.owner < 0) lend(g, src, p) // Misled hides in your deck
				moveTo(g, src, 'deck')
				shuffle(g, g.players[x.owner].deck)
			}
			return next()
		}
		case 'spendRes': {
			const pl = g.players[p]
			let need = s.n
			const fits = (r: string) => s.r === 'any' || r === s.r || r === 'w'
			const short = need - [...pl.pool, ...pl.hand.flatMap((u) => [...resourcesOf(g, u)])].filter(fits).length
			if (short > 0 && short <= toonsLeft(g, p)) {
				if (j.pick === undefined) {
					ask(g, { who: p, kind: 'choose', options: [`Spend ${short} toon counter${short > 1 ? 's' : ''}`, 'Keep them'], text: `${srcName}: spend toon counters to pay for it?`, card: src })
					return false
				}
				if (j.pick === 0) setAside(g, p, (pl.toons ?? 0) + short)
			}
			const paid: string[] = []
			for (let k = 0; k < pl.pool.length && need > 0; ) {
				if (fits(pl.pool[k])) {
					paid.push(pl.pool[k])
					pl.pool = pl.pool.slice(0, k) + pl.pool.slice(k + 1)
					need--
				} else k++
			}
			toonsSpent(g, p)
			takeSync(pl, paid.join(''))
			const cands = pl.hand
				.filter((u) => [...resourcesOf(g, u)].some(fits))
				.sort((a, b) => (C(g, a).t === 'resource' ? 0 : 1) - (C(g, b).t === 'resource' ? 0 : 1) || resourcesOf(g, a).length - resourcesOf(g, b).length)
			for (const u of cands) {
				if (need <= 0) break
				need -= [...resourcesOf(g, u)].filter(fits).length
				generated(g, p, resourcesOf(g, u).length)
				moveTo(g, u, 'discard')
				log(g, `${pl.name} spends ${nameOf(g, u)}.`, p)
				g.spent = [...(g.spent ?? []), { card: u, player: p }]
			}
			ctx.did = need <= 0
			if (need > 0) {
				log(g, `${srcName}: not enough [${s.r}] resources, so the rest doesn't happen.`, p)
				j.i = j.steps.length
				return false
			}
			return next()
		}
		case 'paidWith': {
			const then = (s.r === 'sync' ? g.bySync : (g.paid ?? '').includes(s.r)) ? s.yes : s.no
			j.i++
			pushSteps(g, then, ctx)
			return false
		}
		case 'ifOverpaid': {
			j.i++
			if ((g.paid ?? '').length > (C(g, src).cost ?? 0)) pushSteps(g, s.steps, ctx)
			return false
		}
		case 'payOr': {
			const pl = g.players[p]
			const can = pl.pool.includes(s.r) || pl.hand.some((u) => resourcesOf(g, u).includes(s.r)) || (s.r === 'w' && toonsLeft(g, p) > 0)
			const word = ({ e: 'energy', m: 'mental', p: 'physical', w: 'wild' } as Record<string, string>)[s.r]
			j.i++
			pushSteps(g, can ? [{ k: 'choose', options: [{ label: `Spend a [${word}] resource`, steps: [{ k: 'spendRes', r: s.r, n: 1 }] }, { label: 'Do not spend it', steps: s.steps }] }] : s.steps, ctx)
			return false
		}
		case 'novaForce':
			g.players[p].novaForce = true
			return next()
		case 'hercules': {
			const pl = g.players[p]
			/** a card of one of his two decks that hasn't come out yet, at random (the same as a shuffled deck) */
			const top = (set: string): number | undefined => {
				const made = Object.values(g.insts).filter((x) => face(x).st === set)
				const left = [...setCards(set).filter((c) => !made.some((x) => x.code === c.c)).map((c) => c.c), ...made.filter((x) => x.zone === 'removed').map((x) => x.uid)]
				if (!left.length) return undefined
				const it = left[Math.floor(rand(g) * left.length)]
				return typeof it === 'number' ? it : make(g, it, set === LABORS ? -1 : p, area, 'setAside')
			}
			const reveal = (u: number) => {
				moveTo(g, u, 'dealt')
				Object.assign(I(g, u), { area, ctrl: p })
				g.jobs.push({ k: 'reveal', area, player: p, uid: u, step: 0, fromDeck: false })
			}
			const gifts = () => countOf(g, area, p, 'gift card you control')
			if (s.do === 'gauntlet') {
				const aj = attackJob(g)
				const n = gifts()
				if (aj && n) aj.heroRetaliate = { player: p, n: (aj.heroRetaliate?.n ?? 0) + n }
				return next()
			}
			if (s.do === 'zeus') {
				// "if you control at least 1 / 2 / 3": every row you reach
				const n = gifts()
				const tired = n ? table(g, area).filter((x) => x.ctrl === p && x.ex && face(x).t === 'upgrade' && face(x).f === 'hero').map((x) => x.uid) : []
				if (tired.length > 1 && j.pick === undefined) {
					ask(g, { who: p, kind: 'target', options: tired, text: `${srcName}: ready which upgrade?`, card: src, why: 'pick' })
					return false
				}
				const u = j.pick ?? tired[0]
				j.pick = undefined
				if (u !== undefined) readyCard(g, u, ctx)
				j.i++
				pushSteps(g, [...(n >= 2 ? [{ k: 'status', s: 'tough', who: 'hero' } as Step] : []), ...(n >= 3 ? [{ k: 'draw', n: 1, each: false } as Step] : [])], ctx)
				return false
			}
			if (s.do === 'gift') {
				const u = top('hercules_gift_deck')
				j.i++
				if (u !== undefined) {
					log(g, `${pl.name} puts ${nameOf(g, u)} into play.`, p)
					putIntoPlay(g, u, p)
				}
				return false
			}
			if (s.do === 'labor') {
				j.i++
				if (Object.values(g.insts).some((x) => face(x).st === LABORS && IN_PLAY.includes(x.zone))) return false
				const u = top(LABORS)
				if (u !== undefined) reveal(u)
				return false
			}
			if (s.do === 'cho') {
				const cho = Object.values(g.insts).find((x) => x.owner === p && face(x).n === 'Amadeus Cho' && face(x).t === 'ally')
				if (cho && !IN_PLAY.includes(cho.zone)) {
					const fromDeck = cho.zone === 'deck'
					putIntoPlay(g, cho.uid, p)
					if (fromDeck) pl.deck = shuffle(g, pl.deck)
				}
				return next()
			}
			if (s.do === 'guard') {
				const aj = attackJob(g)
				if (!aj || g.insts[aj.enemy]?.zone !== 'villain' || pl.form !== 'hero') return next()
				const opts = allies(g, p).map((a) => a.uid)
				if (!opts.length) return next()
				const u = opts.length === 1 ? opts[0] : j.pick
				if (u === undefined || !opts.includes(u)) {
					ask(g, { who: p, kind: 'target', options: opts, why: 'choose', text: `${srcName}: choose the ally the villain attacks instead.`, card: src })
					return false
				}
				j.pick = undefined
				aj.onAlly = u
				aj.labor = src
				log(g, `${nameOf(g, aj.enemy)} attacks ${nameOf(g, u)} instead.`, p)
				return next()
			}
			if (s.do === 'attach') {
				const u = s.on!
				const x = g.insts[u]
				const labor = g.insts[src]
				if (x && labor && IN_PLAY.includes(x.zone)) {
					Object.assign(labor, { zone: 'attached', host: u, ctrl: p })
					if (x.zone === 'side') {
						// "treating each [per_hero] on it as 1", then 6 more
						const c = face(x)
						if (!has(c, 'btF')) x.thr = Math.max(0, x.thr - (c.bt ?? 0) * (perHero(g, area) - 1))
						x.thr += 6
					} else x.dmg = 0
					log(g, `${nameOf(g, src)} is attached to ${nameOf(g, u)}.`, p)
					entered(g, src)
				}
				return next()
			}
			const ar = g.areas[area]
			const scheme = s.do === 'pathos'
			const fits = (u: number) => (scheme ? C(g, u).t === 'side_scheme' : C(g, u).t === 'minion' && (C(g, u).hp ?? 0) >= 6 && !traitWords(C(g, u)).includes('elite'))
			const opts = [...ar.encDeck, ...ar.encDiscard, ...(scheme ? [] : minions(g, area).map((m) => m.uid))].filter(fits)
			if (!opts.length) {
				log(g, `${srcName}: nothing to attach to, so it goes back to the labor deck.`, p)
				moveTo(g, src, 'removed')
				return next()
			}
			const u = opts.length === 1 ? opts[0] : j.pick
			if (u === undefined || !opts.includes(u)) {
				ask(g, { who: p, kind: 'searchPick', options: opts, text: `${srcName}: ${scheme ? 'choose a side scheme to reveal.' : 'choose a minion.'}`, card: src })
				return false
			}
			j.pick = undefined
			j.i++
			const out = I(g, u).zone !== 'engaged'
			g.jobs.push({ k: 'steps', steps: [{ k: 'hercules', do: 'attach', on: u }], ctx: { ...ctx }, i: 0 })
			if (out) {
				reveal(u)
				ar.encDeck = shuffle(g, ar.encDeck)
			}
			return false
		}
		case 'hunted': {
			const ar = g.areas[area]
			const opts = huntable(g, area)
			if (!opts.length) return next()
			const u = opts.length === 1 ? opts[0] : j.pick
			if (u === undefined || !opts.includes(u)) {
				ask(g, { who: p, kind: 'searchPick', options: opts, text: `${srcName}: choose a minion. It comes to you stunned.`, card: src })
				return false
			}
			j.pick = undefined
			j.i++
			ar.encDeck = ar.encDeck.filter((x) => x !== u)
			ar.encDiscard = ar.encDiscard.filter((x) => x !== u)
			shuffle(g, ar.encDeck)
			I(g, u).ctrl = p
			encIntoPlay(g, u, p)
			const x = g.insts[src]
			if (x) {
				x.host = u
				tell(g, 'attachedTo', src, { host: u })
			}
			setStatus(g, u, 'stun')
			entered(g, u)
			return false
		}
		case 'redirectAttack': {
			const aj = [...g.jobs].reverse().find((x) => x.k === 'activate') as Extract<Job, { k: 'activate' }> | undefined
			// "it attacks a Rescued Captive instead": that ally, if there is one
			const to = s.to ? named(g, area, s.to).find((u) => I(g, u).zone === 'play' && C(g, u).t === 'ally') : src
			if (aj && to !== undefined && g.insts[to]?.zone === 'play' && C(g, to).t === 'ally') {
				aj.defender = to
				log(g, `${nameOf(g, aj.enemy)} attacks ${nameOf(g, to)} instead.`, p)
			}
			return next()
		}
		case 'statusOr': {
			const h = g.players[p].ident
			j.i++
			if ((g.insts[h]?.[s.s] ?? 0) > 0) pushSteps(g, s.alt, ctx)
			else setStatus(g, h, s.s)
			return false
		}
		case 'special': {
			const on = s.on.toLowerCase().replace(/^(the|each|1|a|an) /, '').replace(/ (?:you control|in play)$/, '')
			let cards: number[]
			if (/^(this card|it|its)$/.test(on)) cards = [src]
			else {
				const byName = named(g, area, on)
				if (byName.length) cards = byName
				else {
					// "Setting environment", "Black Panther upgrade"
					const m = on.match(/^(.+?) (environment|upgrade|support|attachment|side scheme|minion|card)s?$/)
					const trait = (m?.[1] ?? on).toLowerCase()
					const kind = m?.[2]?.replace(' ', '_')
					cards = Object.values(g.insts)
						.filter((x) => x.area === area && IN_PLAY.includes(x.zone) && (!s.mine || x.ctrl === (g.insts[src]?.owner >= 0 ? g.insts[src].owner : p)) && (!kind || kind === 'card' || face(x).t === kind) && ((face(x).tr ?? '').toLowerCase().includes(trait) || face(x).n.toLowerCase() === trait))
						.map((x) => x.uid)
				}
			}
			if (s.one) cards = cards.slice(0, 1)
			j.i++
			const label = s.label?.toLowerCase()
			// "Resolving each ability is a step in a sequence": the last one is the final step
			cards.forEach((u, idx) => void idx)
			const rev = [...cards].reverse()
			rev.forEach((u, ri) => {
				const ab = P(g, u).abilities.filter((a) => a.timing === 'special' && (!label || a.label?.toLowerCase() === label))
				// Storm's weather belongs to Storm, whoever was chosen for the rest of the event, and is no part of its attack
				const sky = hasWord(card(I(g, u).code), 'weather')
				const q = sky ? I(g, u).ctrl : p
				if (sky) g.jobs.push({ k: 'say', ev: { on: 'abUsed', area, player: q, card: u, label: 'special' } })
				for (const a of [...ab].reverse()) if (canPay(g, q, u, a.cost)) pushSteps(g, [...charge(a.cost), ...a.steps], { ...ctx, src: u, final: ri === 0, ...(sky ? { player: q, how: undefined, own: undefined } : {}) })
			})
			if (!cards.length) log(g, `${srcName}: nothing to resolve.`, p)
			return false
		}
		case 'dealThatUnlessSet': {
			const u = ctx.that
			const want = s.set.toLowerCase().replace(/^the /, '')
			if (u !== undefined && g.insts[u]) {
				const set = (C(g, u).st ?? '').toLowerCase().replace(/^the /, '').replace(/_/g, ' ')
				if (!set.includes(want.replace(/^the /, ''))) {
					const x = I(g, u)
					moveTo(g, u, 'encDiscard')
					g.areas[area].encDiscard = g.areas[area].encDiscard.filter((v) => v !== u)
					x.zone = 'dealt'
					x.ctrl = p
					log(g, `${srcName}: ${nameOf(g, u)} is dealt to ${g.players[p].name} facedown.`, p)
				}
			}
			return next()
		}
		case 'branch': {
			j.i++
			let rows: number[] = []
			if (s.mode === 'res') {
				const u = ctx.milled?.length ? ctx.milled[ctx.milled.length - 1] : ctx.that
				const res = u !== undefined && g.insts[u] ? printedRes(g, u) : ''
				const names: Record<string, string> = { physical: 'p', energy: 'e', mental: 'm', wild: 'w' }
				if (res.includes('w')) rows = s.rows.map((_, k) => k)
				else rows = s.rows.map((r, k) => (res.includes(names[r.cond] ?? '?') ? k : -1)).filter((k) => k >= 0)
			} else if (s.mode === 'aspect') {
				const u = ctx.milled?.[ctx.milled.length - 1]
				rows = s.rows.map((r, k) => (u !== undefined && g.insts[u] && C(g, u).f === r.cond.toLowerCase() ? k : -1)).filter((k) => k >= 0)
			} else if (s.mode === 'name') {
				const nm = formCard(g, p).n.toLowerCase()
				rows = s.rows.map((r, k) => (r.cond.toLowerCase() === nm ? k : -1)).filter((k) => k >= 0)
			} else if (s.mode === 'form') {
				const f = g.players[p].form === 'hero' ? 'hero' : 'alter-ego'
				rows = s.rows.map((r, k) => (r.cond.toLowerCase().startsWith(f) ? k : -1)).filter((k) => k >= 0)
			} else {
				// the player says which line applies
				pushSteps(g, [{ k: 'choose', options: [...s.rows.map((r) => ({ label: r.cond, steps: r.steps })), { label: 'None of these', steps: [] }] }], ctx)
				return false
			}
			for (const k of rows.reverse()) pushSteps(g, s.rows[k].steps, ctx)
			return false
		}
		case 'fdBoost': {
			const t = s.who === 'thisEnemy' ? [src] : (refs(s.who) ?? [])
			for (const u of t) if (g.insts[u]) g.insts[u].fdBoost = (g.insts[u].fdBoost ?? 0) + s.n
			if (s.discardSelf && g.insts[src]) discard(g, src)
			if (t.length) log(g, `${srcName}: ${t.map((u) => nameOf(g, u)).join(', ')} get${t.length > 1 ? '' : 's'} ${s.n} facedown boost card${s.n > 1 ? 's' : ''} for the next activation.`, p)
			return next()
		}
		case 'pick': {
			const t = refs(s.who)
			if (!t) return false
			ctx.that = t[0]
			return next()
		}
		case 'putThat': {
			const u = ctx.that
			if (u !== undefined && g.insts[u] && g.insts[u].owner >= 0) putIntoPlay(g, u, p)
			return next()
		}
		case 'clearStatus': {
			// "each tough status card from each friendly character": everybody, no choice
			const t = s.all && s.who === 'anyFriendly' ? friends(g, ctx.area) : refs(s.who)
			if (!t) return false
			let toughs = 0
			for (const u of t) {
				const x = g.insts[u]
				if (!x) continue
				if (s.all && s.s === 'tough') {
					for (; x.tough > 0; toughs++) dropTough(g, u)
					continue
				}
				if (s.all && s.s) {
					x[s.s] = 0
					continue
				}
				const which = s.s ?? (x.stun ? 'stun' : x.conf ? 'conf' : 'tough')
				if (which === 'tough') dropTough(g, u)
				else if (x[which] > 0) x[which]--
			}
			// "… for each tough status card discarded this way" / "If you discarded no tough status cards this way …"
			if (s.all && s.s === 'tough') {
				ctx.paid = { n: toughs, cards: [] }
				ctx.did = toughs > 0
			}
			return next()
		}
		case 'discardEnvTrait': {
			const tr = s.trait.toLowerCase()
			for (const x of inZone(g, area, 'env')) if (x.uid !== src && (face(x).tr ?? '').toLowerCase().includes(tr)) discard(g, x.uid)
			return next()
		}
		case 'addMilled': {
			const pl = g.players[p]
			const want = s.res ? { energy: 'e', mental: 'm', physical: 'p', wild: 'w' }[s.res] : undefined
			for (const u of ctx.milled ?? []) {
				if (!pl.discard.includes(u)) continue
				if (want && !resourcesOf(g, u).includes(want)) continue
				if (s.only && C(g, u).t !== s.only) continue
				if (s.own && C(g, u).f !== 'hero') continue
				moveTo(g, u, 'hand')
				log(g, `${srcName}: ${nameOf(g, u)} goes to ${pl.name}'s hand.`, p)
			}
			return next()
		}
		case 'later':
			g.later = [...(g.later ?? []), { when: s.when === 'phase' && g.phase !== 'player' ? 'round' : s.when, steps: s.steps, ctx: { ...ctx } }]
			return next()
		case 'ifPvp':
			j.i++
			if (g.mode === 'pvp') pushSteps(g, s.steps, ctx)
			return false
		case 'deckUntil': {
			const pl = g.players[p]
			const ok = cardFilter(s.what)
			let found: number | undefined
			const out: number[] = []
			while (pl.deck.length) {
				const u = pl.deck[0]
				moveTo(g, u, 'discard')
				out.push(u)
				tell(g, 'milled', u)
				if (ok(C(g, u))) {
					found = u
					break
				}
			}
			ctx.milled = pl.pull = out
			ctx.that = found
			ctx.did = found !== undefined
			if (found !== undefined) {
				log(g, `${srcName}: ${pl.name} discards down to ${nameOf(g, found)}.`, p)
				if (s.then === 'hand') moveTo(g, found, 'hand')
				if (s.then === 'play') putIntoPlay(g, found, p)
			}
			return next()
		}
		case 'setAside': {
			if (s.what.includes('this card') && g.insts[src]) {
				moveTo(g, src, 'setAside')
				return next()
			}
			const ar = g.areas[area]
			const fits = s.what.map((w) => cardFilter(w))
			const out = ar.encDeck.filter((u) => fits.some((f) => f(C(g, u))))
			ar.encDeck = ar.encDeck.filter((u) => !out.includes(u))
			for (const u of out) I(g, u).zone = 'setAside'
			if (out.length) log(g, `Setup: ${[...new Set(out.map((u) => nameOf(g, u)))].join(', ')} set aside.`)
			return next()
		}
		case 'villainRow': {
			const ar = g.areas[area]
			const sc = scenarioById(ar.scenario)
			const cur = I(g, ar.villain)
			const side = cur.code.slice(-1)
			const codes = shuffle(g, CARDS.filter((c) => c.t === 'villain' && sc?.sets.includes(c.st ?? '') && c.c.endsWith(side)).map((c) => c.c))
			ar.villains = codes.map((code, k) => {
				const u = k ? make(g, code, -1, area, 'villain') : cur.uid
				I(g, u).code = code
				I(g, u).tough = kw(g, u, 'toughness') ? 1 : 0
				return u
			})
			ar.villainSeq = [codes[0]]
			log(g, `Setup: ${codes.map((c) => card(c).n).join(', ')} stand in a row; ${card(codes[0]).n} has the active counter.`)
			return next()
		}
		case 'nextVillain': {
			const ar = g.areas[area]
			if (ar.villains) {
				ar.villain = ar.villains[(ar.villains.indexOf(ar.villain) + 1) % ar.villains.length]
				log(g, `The active counter moves to ${nameOf(g, ar.villain)}.`)
			}
			return next()
		}
		case 'randomSides': {
			const ar = g.areas[area]
			const set = scenarioById(ar.scenario)?.sets[0]
			const picked: number[] = []
			for (const p of rotate(ar.players, ar.first)) {
				const left = ar.encDeck.filter((u) => C(g, u).t === 'side_scheme' && C(g, u).st === set)
				if (!left.length) break
				const u = shuffle(g, left)[0]
				ar.encDeck = ar.encDeck.filter((x) => x !== u)
				I(g, u).zone = 'dealt'
				picked.push(u)
				g.jobs.push({ k: 'reveal', area, player: p, uid: u, step: 0, fromDeck: false })
			}
			return next()
		}
		case 'villainDeck': {
			// every villain of the scenario's sets, on the same side (A standard, B expert), shuffled; the top one is in play
			const ar = g.areas[area]
			const sc = scenarioById(ar.scenario)
			const cur = I(g, ar.villain)
			const side = cur.code.slice(-1)
			const codes = CARDS.filter((c) => c.t === 'villain' && sc?.sets.includes(c.st ?? '') && c.c.endsWith(side)).map((c) => c.c)
			if (codes.length > 1) {
				const deck = shuffle(g, codes)
				cur.code = deck[0]
				cur.dmg = 0
				cur.tough = kw(g, cur.uid, 'toughness') ? 1 : 0
				ar.villainDeck = deck.slice(1)
				ar.villainSeq = [deck[0]]
				log(g, `Setup: the villain deck is shuffled; ${card(deck[0]).n} is the first villain (${deck.length - 1} more in the villain deck).`)
			}
			return next()
		}
		case 'advanceScheme':
			if (src === g.areas[area].main) advanceMain(g, g.areas[area], 'counters')
			return next()
		case 'fromSetAside': {
			const ok = cardFilter(s.what)
			const ps = s.each ? g.areas[area].players.filter((q) => !g.players[q].out) : [p]
			const n = ps.length === 1 && s.solo ? s.solo : s.n
			for (const q of ps)
				for (let k = 0; k < n; k++) {
					const u = Object.values(g.insts).find((x) => x.area === area && x.zone === 'setAside' && ok(face(x)))
					if (!u) break
					u.owner = u.owner >= 0 ? u.owner : -1
					putIntoPlay(g, u.uid, q)
					log(g, `${srcName}: ${face(u).n} joins ${g.players[q].name}.`, q)
				}
			return next()
		}
		case 'encShuffleIn': {
			const ar = g.areas[area]
			const ok = cardFilter(s.what)
			const u = Object.values(g.insts).find((x) => x.area === area && (x.zone === 'setAside' || (x.uid === src && x.zone === 'engaged') || (s.fromDiscard && x.zone === 'encDiscard')) && ok(face(x)))
			if (u) {
				moveTo(g, u.uid, 'encDeck')
				shuffle(g, ar.encDeck)
				log(g, `${srcName}: ${face(u).n} is shuffled into the encounter deck.`, p)
			}
			ctx.did = !!u
			return next()
		}
		case 'ifAdvanced': {
			j.i++
			if (g.areas[area].advancedBy === s.how) pushSteps(g, s.steps, ctx)
			return false
		}
		case 'toughTrait': {
			for (const x of Object.values(g.insts))
				if (x.area === area && x.zone === 'play' && face(x).t === s.kind && (face(x).tr ?? '').toLowerCase().includes(s.trait.toLowerCase())) setStatus(g, x.uid, 'tough')
			return next()
		}
		case 'ifSolo': {
			j.i++
			pushSteps(g, perHero(g, area) === 1 ? s.yes : s.no, ctx)
			return false
		}
		case 'boostPlus':
			return next()
		case 'ifControl': {
			const ok = cardFilter(s.what)
			const x = Object.values(g.insts).find((y) => y.ctrl === p && y.zone === 'play' && ok(face(y)))
			j.i++
			if (x) pushSteps(g, s.steps, { ...ctx, that: x.uid })
			return false
		}
		case 'syncRatio': {
			const pl = g.players[p]
			const ready = syncable(g, p)
			if (!ready.length) return next()
			if (ready.length > 1 && j.pick === undefined) {
				ask(g, { who: p, kind: 'target', options: ready, text: `${srcName}: exhaust which Interface upgrade?`, card: src, why: 'pick' })
				return false
			}
			const u = j.pick ?? ready[0]
			const r = printedRes(g, u)
			I(g, u).ex = true
			pl.pool += r
			pl.sync = (pl.sync ?? '') + r
			generated(g, p, r.length)
			log(g, `${srcName}: +${r.length} resource (from ${nameOf(g, u)}).`, p)
			return next()
		}
		case 'resTopDiscard': {
			const pl = g.players[p]
			const top = pl.discard[pl.discard.length - 1]
			if (top !== undefined) {
				pl.pool += printedRes(g, top)
				generated(g, p, printedRes(g, top).length)
				log(g, `${srcName}: +${printedRes(g, top).length} resource (from ${nameOf(g, top)}).`, p)
			}
			return next()
		}
		case 'gainTrait': {
			const pl = g.players[p]
			pl.gained = [...new Set([...(pl.gained ?? []), s.trait.toLowerCase()])]
			if (s.round) pl.gainedRound = [...new Set([...(pl.gainedRound ?? []), s.trait.toLowerCase()])]
			return next()
		}
		case 'ifTrait': {
			j.i++
			pushSteps(g, hasTrait(g, p, s.trait) ? s.yes : s.no, ctx)
			return false
		}
		case 'ifFinal': {
			j.i++
			pushSteps(g, ctx.final ? s.yes : s.no, ctx)
			return false
		}
		case 'pickMany': {
			const all = targetsFor(g, s.who, ctx, attackTag)
			const max = s.max === 'X' ? (ctx.paid?.n ?? 0) : s.max === 'types' ? new Set(g.paid ?? '').size : s.max === 'mental' ? [...(g.paid ?? '')].filter((r) => r === 'm').length : s.max === 'tough' ? heroOf(g, p).tough : s.max
			// (what paid for it isn't a choice)
			ctx.picks = (ctx.picks ?? []).filter((u) => all.includes(u))
			if (j.pick !== undefined && all.includes(j.pick) && !ctx.picks.includes(j.pick)) ctx.picks.push(j.pick)
			j.pick = undefined
			const left = all.filter((u) => !ctx.picks!.includes(u))
			if (max === 'budget') {
				const cost = (u: number) => face(I(g, u)).cost ?? 0
				const spare = (s.budget ?? 0) - ctx.picks.reduce((a, u) => a + cost(u), 0)
				const fits = left.filter((u) => cost(u) <= spare)
				if (!fits.length) return next()
				ask(g, { who: p, kind: 'target', options: fits, skip: true, why: 'pick', text: `${srcName}: choose supports (cost left: ${spare}). Skip when done.`, card: src })
				return false
			}
			if (ctx.picks.length < max && left.length) {
				// fewer choices than picks: take them all
				if (all.length <= max) {
					ctx.picks = all
					return next()
				}
				const enough = !!s.upTo && ctx.picks.length > 0
				ask(g, { who: p, kind: 'target', options: left, ...(enough ? { skip: true } : {}), text: `${srcName}: choose ${ctx.picks.length ? 'another' : 'an'} ${s.who === 'anyFriendly' || s.who === 'tired' ? 'friendly character' : s.who} (${ctx.picks.length + 1} of ${max}).${enough ? ' Skip when done.' : ''}`, card: src, why: 'pick' })
				return false
			}
			return next()
		}
		case 'perSupport': {
			const n = shieldSupports(g, area).filter((u) => I(g, u).ctrl === p).length
			j.i++
			pushSteps(g, Array.from({ length: n }, () => s.steps).flat(), ctx)
			return false
		}
		case 'dropControlled': {
			const gone = minions(g, area).filter((m) => m.facedown && m.controlled)
			for (const m of gone) {
				m.facedown = false
				m.controlled = undefined
				discard(g, m.uid, true)
			}
			ctx.paid = { n: gone.length, cards: [] }
			return next()
		}
		case 'perDropped': {
			j.i++
			pushSteps(g, Array.from({ length: ctx.paid?.n ?? 0 }, () => s.steps).flat(), ctx)
			return false
		}
		case 'perType': {
			j.i++
			pushSteps(g, Array.from({ length: new Set(g.paid ?? '').size }, () => s.steps).flat(), ctx)
			return false
		}
		case 'returnNamed': {
			const u = Object.values(g.insts).find((x) => x.ctrl === p && x.zone === 'play' && face(x).n.toLowerCase() === s.name.toLowerCase())
			if (u) moveTo(g, u.uid, 'hand')
			return next()
		}
		case 'dropNamed': {
			const u = Object.values(g.insts).find((x) => ((x.ctrl === p && x.zone === 'play') || g.players[p].hand.includes(x.uid)) && face(x).n.toLowerCase() === s.name.toLowerCase())
			ctx.did = !!u
			if (u) {
				log(g, `${g.players[p].name} discards ${nameOf(g, u.uid)}.`, p)
				if (u.zone === 'hand') moveTo(g, u.uid, 'discard')
				else discard(g, u.uid)
			}
			return next()
		}
		case 'stash': {
			for (const q of rotate(g.areas[area].players, g.areas[area].first).filter((q) => !g.players[q].out)) {
				const h = g.players[q].hand
				if (!h.length) continue
				const u = h[Math.floor(rand(g) * h.length)]
				moveTo(g, u, 'removed', { host: src })
				log(g, `${g.players[q].name} places ${nameOf(g, u)} facedown on ${srcName}.`, q)
			}
			return next()
		}
		case 'spell': {
			const sp = mage(g, area, p)?.special
			const top = sp?.deck[0]
			const it = ctx.that
			if (s.do === 'back') {
				if (sp && it !== undefined && C(g, it).st === sp.set) {
					moveTo(g, it, 'spDeck')
					log(g, `${nameOf(g, it)} goes back on top of the ${sp.name} deck.`, p)
				}
			} else if (s.do === 'return') {
				for (const x of stashed(g, src)) {
					moveTo(g, x.uid, 'spDeck')
					const own = g.players[x.owner].special
					if (own) own.deck = shuffle(g, own.deck)
					log(g, `${face(x).n} is shuffled back into the Invocation deck.`, x.owner)
				}
			} else {
				ctx.did = top !== undefined
				if (!sp || top === undefined) return next()
				ctx.that = top
				if (s.do === 'resolve') {
					log(g, `${srcName}: ${nameOf(g, top)}.`, p)
					j.i++
					for (const a of [...P(g, top).abilities].reverse()) if (a.timing === 'special') pushSteps(g, a.steps, { area, player: p, src: top })
					return false
				}
				log(g, `${srcName}: ${nameOf(g, top)} ${s.do === 'under' ? 'goes facedown under it' : `is discarded from the ${sp.name} deck`}.`, p)
				if (s.do === 'under') moveTo(g, top, 'removed', { host: src })
				else moveTo(g, top, 'discard')
			}
			return next()
		}
		case 'weather': {
			const sp = g.players[p].special
			if (!sp?.open || !sp.deck.length) return next()
			if (j.pick === undefined || !sp.deck.includes(j.pick)) {
				ask(g, { who: p, kind: 'searchPick', options: [...sp.deck], text: `${srcName}: choose the weather.`, card: src })
				return false
			}
			const u = j.pick
			const old = Object.values(g.insts).find((x) => x.zone === 'play' && x.owner === p && card(x.code).st === sp.set)
			putIntoPlay(g, u, p)
			if (old) moveTo(g, old.uid, 'spDeck')
			log(g, `The weather is now ${nameOf(g, u)}.`, p)
			return next()
		}
		case 'ninja': {
			const q = ninjaPlayer(g)
			const sp = q >= 0 ? g.players[q].special! : undefined
			ctx.did = false
			if (!sp) return next()
			const ar = g.areas[g.players[q].area]
			if (s.do === 'holdSelf') holdBoost(g, q, src)
			else if (s.do === 'hold') {
				const u = drawEncounter(g, g.players[q].area)
				if (u !== null) holdBoost(g, q, u)
			} else {
				const n = s.per ? Object.values(g.insts).filter((x) => x.zone === 'play' && x.ctrl === q && face(x).n === s.per).length : 1
				for (let k = 0; k < n && sp.deck.length; k++) {
					const u = sp.deck.shift()!
					ar.encDeck.splice(Math.floor(rand(g) * (ar.encDeck.length + 1)), 0, u)
					Object.assign(I(g, u), { zone: 'encDeck', area: g.players[q].area })
					ctx.did = true
					log(g, `A Ninja card is shuffled into the encounter deck.`, q)
				}
			}
			return next()
		}
		case 'encTop': {
			const ar = g.areas[area]
			if (!ar.encDiscard.length) return next()
			if (j.pick === undefined || !ar.encDiscard.includes(j.pick)) {
				ask(g, { who: p, kind: 'searchPick', options: [...ar.encDiscard], skip: true, text: `${srcName}: put a card on top of the encounter deck.`, card: src })
				return false
			}
			const u = j.pick
			ar.encDiscard = ar.encDiscard.filter((x) => x !== u)
			ar.encDeck.unshift(u)
			I(g, u).zone = 'encDeck'
			log(g, `${srcName}: ${nameOf(g, u)} goes on top of the encounter deck.`, p)
			return next()
		}
		case 'swing': {
			const aj = current(g)
			if (aj) aj.plus = (aj.plus ?? 0) + s.n
			return next()
		}
		case 'returnSelf':
			if (g.insts[src]?.zone === 'discard') {
				moveTo(g, src, 'hand')
				log(g, `${srcName} returns to ${g.players[p].name}'s hand.`, p)
			}
			return next()
		case 'engageThat': {
			const h = ctx.that === undefined ? undefined : g.insts[ctx.that]
			if (h?.zone === 'engaged' && h.ctrl !== p) {
				h.ctrl = p
				log(g, `${nameOf(g, h.uid)} engages ${g.players[p].name}.`, p)
				tell(g, 'engages', h.uid)
			}
			return next()
		}
		case 'sweep': {
			const pj = powerJob(g)
			if (pj) pj.sweep = s.engaged ? 'engaged' : true
			return next()
		}
		case 'twin': {
			const pj = powerJob(g)
			if (!pj) return next()
			const opts = targetsFor(g, 'enemy', ctx, true).filter((u) => u !== pj.pick)
			if (j.pick === undefined && opts.length > 1) {
				ask(g, { who: p, kind: 'target', options: opts, why: 'pick', text: `${srcName}: choose a second enemy to attack.`, card: src })
				return false
			}
			pj.also = j.pick ?? opts[0]
			j.pick = undefined
			return next()
		}
		case 'rally': {
			ctx.picks ??= []
			if (j.pick !== undefined && j.pick >= 0) {
				I(g, j.pick).ex = true
				ctx.picks.push(j.pick)
				log(g, `${srcName}: ${nameOf(g, j.pick)} is exhausted.`, p)
			}
			j.pick = undefined
			const ready = allies(g, p).filter((a) => !a.ex && hasAny(g, a.uid, [s.trait])).map((a) => a.uid)
			if (!ready.length) return next()
			ask(g, { who: p, kind: 'target', options: ready, skip: true, why: 'pick', text: `${srcName}: choose allies to exhaust, one by one. Skip when done.`, card: src })
			return false
		}
		case 'rallyHit': {
			const n = [g.players[p].ident, ...(ctx.picks ?? [])].reduce((a, u) => a + Math.max(0, stat(g, u, 'atk')), 0)
			ctx.picks = []
			j.steps = [...j.steps.slice(0, j.i), { k: 'split', of: 'dmg', n }, ...j.steps.slice(j.i + 1)]
			return false
		}
		case 'ifEngaged': {
			j.i++
			if (engaged(g, p).length) pushSteps(g, s.steps, ctx)
			return false
		}
		case 'hold': {
			const x = ctx.that === undefined ? undefined : g.insts[ctx.that]
			if (x) x.held = s.off ? undefined : true
			if (x && !s.off) log(g, `${srcName}: ${nameOf(g, x.uid)} can't activate until the end of the phase.`, p)
			return next()
		}
		case 'perPaid':
			j.steps = [...j.steps.slice(0, j.i), ...Array.from({ length: ctx.paid?.n ?? 0 }, () => s.steps).flat(), ...j.steps.slice(j.i + 1)]
			return j.i >= j.steps.length
		case 'engageHost': {
			const h = g.insts[g.insts[src]?.host ?? -1]
			if (h?.zone === 'engaged' && h.ctrl !== p) {
				h.ctrl = p
				log(g, `${nameOf(g, h.uid)} engages ${g.players[p].name}.`, p)
				tell(g, 'engages', h.uid)
			}
			return next()
		}
		case 'attacksAgain': {
			const u = g.insts[ctx.that ?? -1]
			j.i++
			if (!u || !IN_PLAY.includes(u.zone)) return false
			const ally = u.zone !== 'identity'
			for (let k = 0; k < s.n; k++) g.jobs.push({ ...activation(g, area, src, ally ? u.ctrl : u.owner, 'attack'), ...(ally ? { defender: u.uid } : {}) })
			return false
		}
		case 'scan':
			g.players[p].scan = g.round
			return next()
		case 'chooseDiff': {
			const n = typeof s.n === 'number' ? s.n : tally(g, heroOf(g, p), p, s.n)
			if (n <= 0 || !s.options.length) return next()
			const options = s.options.map((o) => ({ label: o.label, steps: [...o.steps, { k: 'chooseDiff' as const, n: n - 1, options: s.options.filter((x) => x !== o) }] }))
			j.steps = [...j.steps.slice(0, j.i), { k: 'choose', options }, ...j.steps.slice(j.i + 1)]
			return false
		}
		case 'version': {
			const pl = g.players[p]
			const c = setCards(pl.set).find((c) => c.t === 'hero' && traitWords(c).join(' ').includes(String(s.n)))
			if (c?.back) {
				pl.hero = c.c
				pl.alter = c.back
				heroOf(g, p).code = pl.form === 'hero' ? pl.hero : pl.alter
				log(g, `${pl.name} is now Version ${s.n} ${c.n}.`, p)
			}
			return next()
		}
		case 'dealMe': {
			const x = g.insts[src]
			if (x) {
				for (const a of attachments(g, src)) discard(g, a.uid, true)
				moveTo(g, src, 'encDiscard')
				log(g, `${srcName} is dealt to ${g.players[p].name} as a facedown encounter card.`, p)
				dealTo(g, p, src)
			}
			return next()
		}
		case 'ifBoostAbility': {
			j.i++
			if (ctx.that !== undefined && P(g, ctx.that).abilities.some((a) => a.timing === 'boost')) pushSteps(g, s.steps, ctx)
			return false
		}
		case 'selfTop': {
			if (g.insts[src]) moveTo(g, src, 'deck')
			return next()
		}
		case 'sense': {
			const sp = g.players[p].special
			if (!sp?.bottom) return next()
			const hostsOf = (u: number) => attachTargets(g, p, parse(C(g, u)).attach ?? '', u).filter((h) => h !== I(g, u).host && h !== src)
			if (s.do === 'play') {
				const opts = sp.deck.filter((u) => hostsOf(u).length)
				if (!opts.length) return next()
				if (j.pick === undefined || !opts.includes(j.pick)) {
					ask(g, { who: p, kind: 'searchPick', options: opts, text: `${srcName}: play a Sense upgrade for free.`, card: src, ...(s.may ? { skip: true } : {}) })
					return false
				}
				const u = j.pick
				j.i++
				j.pick = undefined
				g.paid = ''
				notePlay(g, p, u)
				log(g, `${g.players[p].name} plays ${nameOf(g, u)} for free.`, p)
				lay(g, p, u, undefined, srcName)
				return false
			}
			// picks: this step, the upgrade being placed (or -1), then those already moved
			if (j.picks?.[0] !== j.i) j.picks = [j.i, -1]
			const done = j.picks!
			if (done[1] < 0) {
				const from = s.do === 'lay' ? sp.deck : Object.values(g.insts).filter((x) => x.zone === 'play' && x.owner === p && face(x).st === sp.set).map((x) => x.uid)
				const opts = from.filter((u) => !done.slice(2).includes(u) && hostsOf(u).length)
				if (!opts.length) {
					j.picks = undefined
					return next()
				}
				if (j.pick === undefined || !opts.includes(j.pick)) {
					j.pick = undefined
					if (s.do === 'lay') ask(g, { who: p, kind: 'searchPick', options: opts, skip: true, text: `${srcName}: put any number of Sense upgrades into play, one by one.`, card: src })
					else ask(g, { who: p, kind: 'target', options: opts, skip: true, why: 'pick', text: `${srcName}: move any number of Sense upgrades, one by one.`, card: src })
					return false
				}
				done[1] = j.pick
				j.pick = undefined
			}
			const u = done[1]
			const hosts = hostsOf(u)
			if (hosts.length > 1 && (j.pick === undefined || !hosts.includes(j.pick))) {
				ask(g, { who: p, kind: 'target', options: hosts, text: `Attach ${nameOf(g, u)} to…`, why: 'pick', card: u })
				return false
			}
			const host = hosts.length > 1 ? j.pick! : hosts[0]
			j.pick = undefined
			j.picks = [j.i, -1, ...done.slice(2), u]
			log(g, `${srcName}: ${nameOf(g, u)} goes on ${nameOf(g, host)}.`, p)
			if (s.do === 'lay') {
				moveTo(g, u, 'play', { host })
				I(g, u).ctrl = p
				entered(g, u)
			} else {
				I(g, u).host = host
				tell(g, 'attachedTo', u, { host })
			}
			return false
		}
		case 'blankMinion': {
			const opts = minions(g, area).filter((m) => !hasAny(g, m.uid, ['elite'])).map((m) => m.uid)
			if (!opts.length) {
				log(g, `${srcName}: there is no minion to choose.`, p)
				return next()
			}
			if (opts.length > 1 && (j.pick === undefined || !opts.includes(j.pick))) {
				ask(g, { who: p, kind: 'target', options: opts, text: `${srcName}: whose text box is blank until the end of the round?`, why: 'pick', card: src })
				return false
			}
			I(g, opts.length > 1 ? j.pick! : opts[0]).hush = true
			return next()
		}
		case 'topFoe': {
			const foes = enemies(g, area)
			const best = Math.max(...foes.map((u) => stat(g, u, 'atk')))
			const opts = foes.filter((u) => stat(g, u, 'atk') === best)
			if (opts.length > 1 && (j.pick === undefined || !opts.includes(j.pick))) {
				ask(g, { who: p, kind: 'target', options: opts, text: `${srcName}: choose an enemy with the highest ATK.`, why: 'pick', card: src })
				return false
			}
			ctx.that = opts.length > 1 ? j.pick : opts[0]
			return next()
		}
		case 'swapStatus': {
			const u = ctx.that
			const ways = u !== undefined && g.insts[u] ? statusSwaps(g, u) : []
			if (!ways.length || u === undefined) return next()
			if (j.pick === undefined) {
				ask(g, { who: p, kind: 'choose', options: ways.map((w) => `${STATUS[w.from]} → ${STATUS[w.to]}`), text: `${srcName}: replace which status card on ${nameOf(g, u)}?`, card: u })
				return false
			}
			const w = ways[j.pick]
			if (w) {
				if (w.from === 'tough') dropTough(g, u)
				else I(g, u)[w.from]--
				setStatus(g, u, w.to)
				log(g, `${srcName}: ${nameOf(g, u)} is ${STATUS[w.to]} instead of ${STATUS[w.from]}.`, p)
			}
			return next()
		}
		case 'dropRes':
		case 'dropAll': {
			const out = s.k === 'dropRes' ? g.players[p].hand.filter((u) => printedRes(g, u).includes(s.r)) : Object.values(g.insts).filter((x) => x.zone === 'play' && (s.ally ? x.area === area && face(x).t === 'ally' : x.ctrl === p) && s.names.includes(face(x).n.toLowerCase())).map((x) => x.uid).slice(0, s.one ? 1 : undefined)
			for (const u of out) {
				log(g, `${g.players[p].name} discards ${nameOf(g, u)}.`, p)
				if (s.k === 'dropRes') moveTo(g, u, 'discard')
				else discard(g, u)
			}
			ctx.milled = out
			ctx.did = s.k === 'dropRes' ? out.length > 0 : out.some((u) => I(g, u).zone !== 'play')
			return next()
		}
		case 'accelHere': {
			const x = g.insts[src]
			if (x?.zone === 'main') x.ctr += s.n
			else if (x) x.acc = (x.acc ?? 0) + s.n
			tell(g, 'accel', src)
			log(g, `${srcName}: +${s.n} acceleration.`)
			return next()
		}
		case 'hunt': {
			const foe = named(g, area, s.name).find((u) => I(g, u).zone === 'engaged')
			const left = (q: number) => stat(g, g.players[q].ident, 'hp') - heroOf(g, q).dmg
			const prey = rotate(g.areas[area].players, g.areas[area].first).filter((q) => !g.players[q].out).sort((a, b) => left(a) - left(b))[0]
			ctx.attacked = undefined
			const kill = j.steps[j.i + 1]?.k === 'surgeIfKill'
			j.i++
			if (foe !== undefined && prey !== undefined) g.jobs.push({ ...activation(g, area, foe, prey, 'attack'), by: src, ...(kill ? { ends: [{ if: 'killed' as const, steps: [{ k: 'surge' as const }], ctx }] } : {}) })
			return false
		}
		case 'roundKw': {
			const x = I(g, g.players[p].ident)
			x.roundKw = [...(x.roundKw ?? []), { kw: s.kw, while: s.while }]
			return next()
		}
		case 'surgeIfKill':
			if (!ctx.attacked?.length) markSurge(g, src)
			return next()
		case 'tuckMilled': {
			const host = Object.values(g.insts).find((x) => x.area === area && IN_PLAY.includes(x.zone) && face(x).n.toLowerCase() === s.under)
			for (const u of host ? (ctx.milled ?? []) : []) if (I(g, u).zone === 'discard') moveTo(g, u, 'removed', { host: host!.uid })
			return next()
		}
		case 'stashNamed': {
			// where it is best kept safe comes first: hand, deck, discard pile, then play
			const q = g.players.find((x) => C(g, src).st?.startsWith(x.set))?.id ?? p
			const x = (['hand', 'deck', 'discard', 'play'] as Zone[]).flatMap((z) => Object.values(g.insts).filter((x) => x.zone === z && x.owner === q && face(x).n.toLowerCase() === s.name))[0]
			ctx.did = !!x
			if (!x) return next()
			for (const a of attachments(g, x.uid)) discard(g, a.uid, true)
			moveTo(g, x.uid, 'removed', { host: src })
			g.players[q].deck = shuffle(g, g.players[q].deck)
			log(g, `${nameOf(g, x.uid)} is held under ${srcName}.`, q)
			return next()
		}
		case 'setAsideIn': {
			const x = Object.values(g.insts).find((x) => x.zone === 'setAside' && face(x).n.toLowerCase() === s.name)
			ctx.did = !!x
			if (!x) return next()
			j.i++
			moveTo(g, x.uid, 'engaged')
			x.ctrl = g.areas[area].players[g.areas[area].first]
			x.area = area
			log(g, `${nameOf(g, x.uid)} enters play engaged with ${g.players[x.ctrl].name}.`, x.ctrl)
			entered(g, x.uid)
			return false
		}
		case 'moveCounter': {
			const to = Object.values(g.insts).filter((x) => x.zone === 'play' && x.ctrl === p && x.uid !== src && face(x).t === 'upgrade' && hasAny(g, x.uid, [s.trait])).map((x) => x.uid)
			if (!to.length || !(g.insts[src]?.ctr > 0)) {
				log(g, `${srcName}: there is no counter to move.`, p)
				return next()
			}
			if (to.length > 1 && (j.pick === undefined || !to.includes(j.pick))) {
				ask(g, { who: p, kind: 'target', options: to, text: `${srcName}: move a counter to…`, card: src, why: 'pick' })
				return false
			}
			const u = to.length > 1 ? j.pick! : to[0]
			bump(g, src, -1)
			bump(g, u, 1)
			log(g, `A counter moves from ${srcName} to ${nameOf(g, u)}.`, p)
			return next()
		}
		case 'leech':
			g.players[p].leech = (g.players[p].leech ?? 0) + s.n
			return next()
		case 'unstash': {
			for (const x of stashed(g, src)) {
				moveTo(g, x.uid, 'hand')
				log(g, `${nameOf(g, x.uid)} goes back to ${g.players[x.owner].name}'s hand.`, x.owner)
			}
			return next()
		}
		case 'ifUndefended': {
			const aj = attackJob(g)
			const open = !!aj && aj.mode === 'attack' && (!s.villain || g.insts[aj.enemy]?.zone === 'villain') && (aj.defender === undefined || !IN_PLAY.includes(g.insts[aj.defender]?.zone))
			j.i++
			if (open) pushSteps(g, s.steps, ctx)
			return false
		}
		case 'eachSpared': {
			j.i++
			const ps = rotate(g.areas[area].players, g.areas[area].first).filter((q) => !g.players[q].out && (s.but === 'attacked' ? !ctx.attacked?.includes(q) : !engaged(g, q).length))
			for (const q of ps.reverse()) pushSteps(g, s.steps, { ...ctx, player: q })
			return false
		}
		case 'topAttack': {
			const ar = g.areas[area]
			const top = (us: number[]) => us.filter((u) => stat(g, u, 'atk') === Math.max(...us.map((v) => stat(g, v, 'atk'))))
			const ps = ar.players.filter((q) => !g.players[q].out)
			const foes = top(enemies(g, area))
			const prey = top(ps.flatMap((q) => [...(g.players[q].form === 'hero' ? [g.players[q].ident] : []), ...allies(g, q).map((a) => a.uid)]))
			ctx.did = false
			if (!foes.length || !prey.length) return next()
			j.picks ??= []
			for (const list of [foes, prey].slice(j.picks.length)) {
				const u = list.length === 1 ? list[0] : j.pick !== undefined && list.includes(j.pick) ? j.pick : undefined
				if (u === undefined) {
					ask(g, { who: firstPlayer(g, area) ?? p, kind: 'target', options: list, text: `${srcName}: these are tied for the highest ATK. ${list === foes ? 'Which one attacks' : 'Which one is attacked'}?`, why: 'attack', card: src })
					return false
				}
				j.picks.push(u)
				if (list.length > 1) j.pick = undefined
			}
			const [foe, to] = j.picks
			j.picks = j.pick = undefined
			const x = I(g, to)
			const ally = x.zone !== 'identity'
			if (ally) log(g, `${nameOf(g, foe)} attacks ${nameOf(g, to)}.`)
			j.i++
			g.jobs.push({ ...activation(g, area, foe, ally ? x.ctrl : x.owner, 'attack'), by: src, ...(ally ? { defender: to } : {}) })
			return false
		}
		case 'moveDmg': {
			const h = I(g, g.players[p].ident)
			const n = Math.min(s.n, h.dmg)
			if (!n) return next()
			const t = refs('enemy')
			if (!t) return false
			h.dmg -= n
			for (const u of t) strike(g, u, n, ctx)
			return next()
		}
		case 'drawUp': {
			const pl = g.players[p]
			drawUp(g, p)
			return next()
		}
		case 'lookEnc': {
			const top = g.areas[area].encDeck[0]
			ctx.milled = top !== undefined ? [top] : []
			if (top !== undefined) log(g, `${srcName}: the top encounter card is ${nameOf(g, top)} (${boostOf(g, top)} boost).`, p)
			return next()
		}
		case 'peek': {
			const decks = [
				...g.players.flatMap((pl, q) => (!pl.out && pl.deck.length ? [{ u: pl.deck[0], label: q === p ? 'Your deck' : `${pl.name}'s deck` }] : [])),
				...g.areas.flatMap((ar, a) => (ar.encDeck.length ? [{ u: ar.encDeck[0], label: g.areas.length > 1 ? `Encounter deck ${a + 1}` : 'Encounter deck' }] : [])),
			]
			if (!decks.length) return next()
			// first pick a deck (facedown), then see its top card until you tap it
			if (!j.picks) {
				if (j.pick === undefined) {
					ask(g, { who: p, kind: 'searchPick', options: decks.map((d) => d.u), down: decks.map((d) => d.label), text: `${srcName}: look at the top card of which deck?`, card: src })
					return false
				}
				j.picks = [j.pick]
				j.pick = undefined
			}
			if (j.pick === undefined) {
				ask(g, { who: p, kind: 'searchPick', options: j.picks, text: `${srcName}: the top card. Tap it to put it back.`, card: src })
				return false
			}
			return next()
		}
		case 'cancelAttack': {
			const aj = [...g.jobs].reverse().find((x) => x.k === 'activate') as Extract<Job, { k: 'activate' }> | undefined
			if (aj) {
				for (const b of aj.boosts) if (g.insts[b]?.zone === 'boost') moveTo(g, b, 'encDiscard')
				g.jobs = g.jobs.filter((x) => x !== aj)
				log(g, `${srcName}: the attack is cancelled.`, p)
			}
			return next()
		}
		case 'readyKind': {
			for (const x of Object.values(g.insts))
				if (x.ctrl === p && x.zone === 'play' && face(x).t === s.kind && (face(x).tr ?? '').toLowerCase().includes(s.trait.toLowerCase())) readyCard(g, x.uid, ctx)
			return next()
		}
		case 'drawTopIf': {
			const pl = g.players[p]
			const top = pl.deck[0]
			if (top !== undefined) {
				log(g, `${srcName}: the top card is ${nameOf(g, top)}.`, p)
				if (cardFilter(s.what)(C(g, top))) moveTo(g, top, 'hand')
			}
			return next()
		}
		case 'win':
			g.areas[area].result = 'win'
			log(g, `${srcName}: the players win!`)
			return next()
		case 'encReshuffle': {
			const ar = g.areas[area]
			const back = ar.encDiscard.filter((u) => !s.what || isWhat(g, u, s.what))
			ar.encDiscard = ar.encDiscard.filter((u) => !back.includes(u))
			ar.encDeck = shuffle(g, [...ar.encDeck, ...back])
			if (s.what) log(g, `${srcName}: ${back.length} card${back.length === 1 ? '' : 's'} shuffled into the encounter deck.`, p)
			for (const u of ar.encDeck) I(g, u).zone = 'encDeck'
			return next()
		}
		case 'setHp': {
			for (const u of fixedTargets(g, s.who, ctx) ?? []) {
				const x = g.insts[u]
				if (!x) continue
				const hp = stat(g, u, 'hp')
				const n = s.n === 'printed' ? hp : Math.min(hp, nval(g, s.n, area))
				x.dmg = hp - n
				x.doomed = undefined
				log(g, `${nameOf(g, u)} is at ${n} hit point${n === 1 ? '' : 's'} instead.`, p)
			}
			return next()
		}
		case 'toAlter': {
			j.i++
			for (const u of fixedTargets(g, s.who, ctx) ?? []) if (g.insts[u]?.zone === 'identity' && g.players[g.insts[u].owner].form === 'hero') flip(g, g.insts[u].owner, true)
			return false
		}
		case 'thatTo': {
			const u = ctx.that
			const x = u !== undefined ? g.insts[u] : undefined
			if (!x || u === undefined) return next()
			j.i++
			for (const a of attachments(g, u)) discard(g, a.uid)
			if (s.to === 'hand' && x.owner >= 0) moveTo(g, u, 'hand')
			else if (s.to === 'victory') moveTo(g, u, 'victory')
			else if (s.to === 'discard') discard(g, u)
			else if (s.to === 'deckShuffle' && x.owner >= 0) {
				moveTo(g, u, 'deck')
				shuffle(g, g.players[x.owner].deck)
			} else if (s.to === 'encShuffle') {
				moveTo(g, u, 'encDeck')
				shuffle(g, g.areas[area].encDeck)
			}
			return false
		}
		case 'ifMilled':
			j.i++
			if (s.res ? evalExpr(g, area, p, src, undefined, `milled:${s.res}`, ctx.milled) >= s.min! : (ctx.milled ?? []).some((u) => C(g, u).t === s.t)) pushSteps(g, s.steps, ctx)
			return false
		case 'flipVillain': {
			const v = I(g, g.areas[area].villain)
			const c = CARDS.find((c) => c.c === v.code.replace(/[ab]$/, (z) => (z === 'a' ? 'b' : 'a')))
			if (c && c.c !== v.code) {
				v.code = c.c
				v.dmg = 0
				v.doomed = v.fall = undefined
				log(g, `${c.n} flips to the other side.`, p)
				g.banner = `${c.n} flips!`
			}
			return next()
		}
		case 'findOwn': {
			const x = (['hand', 'deck', 'discard'] as Zone[]).flatMap((z) => Object.values(g.insts).filter((x) => x.zone === z && x.owner === p && face(x).n.toLowerCase() === s.name))[0]
			ctx.did = !!x
			if (!x) log(g, `${srcName}: ${s.name} can't be found.`, p)
			else {
				ctx.that = x.uid
				putIntoPlay(g, x.uid, p)
			}
			g.players[p].deck = shuffle(g, g.players[p].deck)
			return next()
		}
		case 'revealSelf':
			j.i++
			if (g.insts[src]) for (const a of P(g, src).abilities.filter((a) => a.timing === 'whenRevealed').reverse()) pushSteps(g, a.steps, ctx)
			return false
		case 'ifHosting':
			j.i++
			pushSteps(g, attachments(g, src).some((a) => face(a).n.toLowerCase() === s.name) ? s.steps : s.no, ctx)
			return false
		case 'dropAttachments':
			j.i++
			for (const u of fixedTargets(g, s.who, ctx) ?? []) for (const a of attachments(g, u)) if (!kw(g, a.uid, 'permanent')) discard(g, a.uid)
			return false
		case 'accel': {
			const main = I(g, g.areas[area].main)
			// removing one: from the main scheme, else from whatever card holds one
			if (s.n < 0) {
				const at = main.ctr > 0 ? main : table(g, area).find((x) => (x.acc ?? 0) > 0)
				if (at === main) main.ctr--
				else if (at) at.acc!--
				else ctx.did = false
				if (at) log(g, `${srcName}: 1 acceleration token removed.`)
				return next()
			}
			main.ctr += s.n
			tell(g, 'accel', g.areas[area].main)
			log(g, `${srcName}: +${s.n} acceleration on the main scheme.`)
			return next()
		}
		case 'defeat': {
			if (s.upgraded) {
				const opts = upgradedMinions(g, area)
				if (!opts.length) return next()
				if (j.pick === undefined || !opts.includes(j.pick)) {
					if (opts.length === 1) j.pick = opts[0]
					else {
						ask(g, { who: p, kind: 'target', options: opts, text: `${srcName}: choose a minion to defeat.`, card: src })
						return false
					}
				}
				I(g, j.pick).mute = true
				defeatMinion(g, j.pick, ctx)
				j.pick = undefined
				return next()
			}
			const t = refs(s.who)
			if (!t) return false
			for (const u of t) if (g.insts[u]?.zone === 'engaged' && !/\belite\b/i.test(C(g, u).tr ?? '')) defeatMinion(g, u, ctx)
			return next()
		}
		case 'shield': {
			const v = I(g, g.areas[area].villain)
			v.bonus = { ...(v.bonus ?? {}), shield: 1 }
			return next()
		}
		case 'forAttack': {
			const aj = attackJob(g)
			if (aj && s.noBoost) aj.noBoost = true
			if (aj && s.retaliate) aj.heroRetaliate = { player: p, n: s.retaliate }
			return next()
		}
		case 'surgeIfThat':
			if (ctx.that !== undefined && traitWords(C(g, ctx.that)).includes(s.trait)) markSurge(g, src)
			return next()
		case 'ifForm': {
			j.i++
			ctx.did = formCard(g, p).n.toLowerCase() === s.name
			if (ctx.did) pushSteps(g, s.steps, ctx)
			return false
		}
		case 'otherwise': {
			j.i++
			if (!ctx.did) pushSteps(g, s.steps, ctx)
			return false
		}
		case 'ifDid': {
			j.i++
			if (ctx.did) pushSteps(g, s.steps, ctx)
			return false
		}
		case 'tuck': {
			const pl = g.players[p]
			const opts = s.max !== undefined && stashed(g, src).length >= s.max ? [] : [...pl.hand, ...(s.pile ? pl.discard : [])].filter((u) => u !== src && isWhat(g, u, s.what))
			ctx.did = opts.length > 0
			if (!opts.length) {
				log(g, `${srcName}: no card can be attached.`, p)
				return next()
			}
			if (j.pick === undefined || !opts.includes(j.pick)) {
				ask(g, { who: p, kind: 'searchPick', options: opts, text: `${srcName}: choose a card from your hand${s.pile ? ' or discard pile' : ''} to attach facedown.`, card: src })
				return false
			}
			const on = (s.on ? named(g, area, s.on)[0] : undefined) ?? src
			moveTo(g, j.pick, 'removed', { host: on })
			log(g, `${pl.name} attaches a card facedown to ${nameOf(g, on)}.`, p)
			return next()
		}
		case 'perRes': {
			const each = (ctx.milled ?? []).flatMap((u) => [...countedRes(g, u)]).flatMap((r): Step[] => (r === 'w' ? [{ k: 'choose', options: s.rows }] : (s.rows.find((x) => x.r === r)?.steps ?? [])))
			next()
			pushSteps(g, each, ctx)
			return true
		}
		case 'tuckThat': {
			const u = ctx.that
			ctx.did = u !== undefined && g.players[p].discard.includes(u) && stashed(g, src).length < s.max
			if (ctx.did) {
				moveTo(g, u!, 'removed', { host: src })
				log(g, `${g.players[p].name} attaches a card facedown to ${srcName}.`, p)
			}
			return next()
		}
		case 'silk':
			return silk(g, j, s, next)
		case 'ionic':
			return ionic(g, j, s, next)
		case 'echo':
			return echo(g, j, s, next)
		case 'untuck': {
			const opts = stashed(g, src).map((x) => x.uid)
			j.picks ??= []
			const take = !s.may && opts.length <= s.n ? opts : j.pick !== undefined && opts.includes(j.pick) ? [j.pick] : []
			for (const u of take) {
				moveTo(g, u, 'hand')
				j.picks.push(u)
				log(g, `${g.players[I(g, u).owner].name} takes back a card from ${srcName}.`, p)
			}
			j.pick = undefined
			const left = opts.filter((u) => !take.includes(u))
			if (left.length && j.picks.length < s.n) {
				ask(g, { who: p, kind: 'searchPick', options: left, ...(s.may ? { skip: true } : {}), text: `${srcName}: choose ${s.may ? `up to ${s.n - j.picks.length} card${s.n - j.picks.length > 1 ? 's' : ''}` : 'a card'} to add to your hand.`, card: src })
				return false
			}
			ctx.did = j.picks.length > 0
			if (!opts.length && !j.picks.length) log(g, `${srcName}: no card is attached.`, p)
			j.picks = undefined
			return next()
		}
		case 'exhaustKind': {
			const out = table(g, area).filter((x) => x.zone === 'play' && !x.ex && face(x).t === s.kind && hasAny(g, x.uid, [s.trait]))
			for (const x of out) x.ex = true
			if (out.length) log(g, `${srcName}: ${out.map((x) => nameOf(g, x.uid)).join(', ')} exhausted.`, p)
			ctx.milled = out.map((x) => x.uid)
			ctx.did = out.length > 0
			return next()
		}
		case 'hushSelf':
			I(g, src).hush = 'phase'
			log(g, `${srcName}'s text box is blank until the end of the phase.`, p)
			return next()
		case 'ifInPlay': {
			// a subtitle or an alter-ego is a name too: Wanda Maximoff is the Scarlet Witch ally, or that player's identity
			const here = named(g, area, s.name).length > 0 || table(g, area).some((x) => (x.zone === 'identity' ? [g.players[x.owner].hero, g.players[x.owner].alter].some((c) => card(c).n.toLowerCase() === s.name) : face(x).s?.toLowerCase() === s.name))
			j.i++
			if (here !== s.not) pushSteps(g, s.steps, ctx)
			ctx.did = here !== s.not
			return false
		}
		case 'ifStatus': {
			const t = fixedTargets(g, s.who, ctx) ?? []
			const has = t.some((u) => (g.insts[u]?.[s.s] ?? 0) > 0)
			j.i++
			if (has) pushSteps(g, s.steps, ctx)
			return false
		}
		case 'forEachPlayer': {
			j.i++
			const ps = rotate(g.areas[area].players, g.areas[area].first).filter((q) => !g.players[q].out)
			for (const q of [...ps].reverse()) pushSteps(g, s.steps, { ...ctx, player: q })
			return false
		}
		case 'drone': {
			const ps = s.each ? g.areas[area].players.filter((q) => !g.players[q].out) : [s.first ? g.areas[area].players[g.areas[area].first] : p]
			for (const q of ps) {
				const pl = g.players[q]
				for (let k = 0; k < s.n; k++) {
					if (!pl.deck.length) break
					const u = pl.deck.shift()!
					const x = I(g, u)
					x.zone = 'engaged'
					x.ctrl = q
					x.facedown = true
					x.controlled = s.controlled
					entered(g, u)
					log(g, `${pl.name} gets a ${s.controlled ? 'Controlled minion' : 'Drone'} (the top card of their deck, facedown).`, q)
				}
			}
			ctx.did = true
			return next()
		}
		case 'revealTop': {
			const u = drawEncounter(g, area)
			j.i++
			if (u !== null) {
				I(g, u).zone = 'dealt'
				I(g, u).ctrl = p
				g.jobs.push({ k: 'reveal', area, player: p, uid: u, step: 0, fromDeck: true })
			}
			return false
		}
		case 'enemyAttacks': {
			const t = s.hero && g.players[p].form !== 'hero' ? [] : (fixedTargets(g, s.who, ctx) ?? [])
			j.i++
			if (!s.scheme) ctx.did = false // "if no attack was made this way"
			const gains = trailingGains(j)
			for (const u of t) if (g.insts[u]?.zone === 'engaged' || g.insts[u]?.zone === 'villain') g.jobs.push({ ...activation(g, area, u, p, s.scheme ? 'scheme' : 'attack'), gains: [...gains], by: src, ...(s.plus ? { plus: s.plus } : {}), ...(s.mute ? { mute: true as const } : {}) })
			return false
		}
		case 'cheapNext': {
			const n = nval(g, s.n, area, 0, p, src, ctx.that, ctx.milled, ctx.paid)
			if (n > 0) g.cheapNext = [...(g.cheapNext ?? []), { n, what: s.what, until: s.until, area, by: p, ...(s.any ? {} : { player: p }) }]
			if (n > 0) log(g, `${srcName}: the next ${s.what} ${s.any ? '' : `${g.players[p].name} plays `}this ${s.until} costs ${n >= 99 ? 'nothing' : `${n} less`}.`, p)
			return next()
		}
		case 'playTop': // asIfInHand(): the card itself offers it
		case 'playAside':
		case 'cheaper': // cheaper(): part of playing the card
		case 'playSelf': // useOnEvent(): paid for and put into play before these steps
			return next()
		case 'asPlayer': {
			const q = g.players.find((q) => q.area === area && !q.out && [q.hero, q.alter].some((c) => card(c).n.toLowerCase() === s.name))
			j.i++
			if (q) pushSteps(g, s.steps, { ...ctx, player: q.id })
			return false
		}
		case 'swapTop': {
			const pl = g.players[p]
			const top = s.of === 'deck' ? pl.deck[0] : pl.discard.at(-1)
			if (top === undefined || !pl.hand.length) {
				log(g, `${srcName}: nothing to swap.`, p)
				return next()
			}
			if (j.pick === undefined || !pl.hand.includes(j.pick)) {
				ask(g, { who: p, kind: 'searchPick', options: [...pl.hand], text: `${srcName}: choose a card in your hand to swap with the top card of your ${s.of === 'deck' ? 'deck' : 'discard pile'}.`, card: src })
				return false
			}
			const u = j.pick
			j.pick = undefined
			moveTo(g, top, 'hand')
			moveTo(g, u, s.of)
			log(g, `${pl.name} swaps a card with the top card of their ${s.of === 'deck' ? 'deck' : 'discard pile'}.`, p)
			return next()
		}
		case 'discardAfterAttack': {
			const aj = [...g.jobs].reverse().find((x) => x.k === 'activate') as (Job & { discardAfter?: number[] }) | undefined
			if (aj) aj.discardAfter = [...(aj.discardAfter ?? []), src]
			return next()
		}
		case 'thatCard': {
			// "discard cards until a Magnetic card is discarded. Reveal that card"
			const u = ctx.that
			if (s.then !== 'reveal' || u === undefined || g.insts[u]?.zone !== 'encDiscard' || (s.only && !s.only.includes(face(I(g, u)).t))) return next()
			moveTo(g, u, 'dealt')
			I(g, u).ctrl = p
			j.i++
			g.jobs.push({ k: 'reveal', area, player: p, uid: u, step: 0, fromDeck: true })
			return false
		}
		case 'manualLook':
			return next()
		case 'lookTop': {
			const pl = g.players[p]
			const top = j.picks ?? pl.deck.slice(0, s.n)
			if (!top.length) return next()
			if (j.pick === undefined || !top.includes(j.pick)) {
				if (top.length === 1) j.pick = top[0]
				else {
					ask(g, { who: p, kind: 'searchPick', options: top, text: s.rest === 'top' ? `${srcName}: ${j.picks ? 'pick a card to discard (the other stays on top of your deck)' : 'pick a card to draw'}.` : j.picks ? `${srcName}: which card goes to the bottom of your deck first? (The last one ends up lowest.)` : `${srcName}: pick a card for your hand (the others ${s.rest === 'bottom' ? 'go to the bottom of your deck' : 'are discarded'}).`, card: src })
					return false
				}
			}
			if (s.rest === 'bottom') {
				// the first pick goes to your hand, the others to the bottom, one after the other
				if (!j.picks) {
					j.picks = top.filter((u) => u !== j.pick)
					moveTo(g, j.pick, 'hand')
				} else {
					moveTo(g, j.pick, 'deck')
					pl.deck.push(pl.deck.shift()!)
					j.picks = j.picks.filter((u) => u !== j.pick)
				}
				j.pick = undefined
				if (j.picks.length) return false
				j.picks = undefined
				return next()
			}
			if (s.rest === 'top') {
				// Scrying: draw the first pick, discard the second; what is left stays on top
				if (!j.picks) {
					j.picks = top.filter((u) => u !== j.pick)
					moveTo(g, j.pick, 'hand')
					j.pick = undefined
					if (j.picks.length > 1) return false
				} else moveTo(g, j.pick, 'discard')
				j.picks = undefined
				return next()
			}
			moveTo(g, j.pick, 'hand')
			for (const u of top) if (u !== j.pick && pl.deck.includes(u)) moveTo(g, u, 'discard')
			return next()
		}
		case 'traitAttack': {
			const trait = s.trait.toLowerCase()
			const list = Object.values(g.insts).filter(
				(x) => x.area === area && x.zone === 'engaged' && (!s.mine || x.ctrl === p) && (faceDownAs(x, trait) || (face(x).tr ?? '').toLowerCase().includes(trait)),
			)
			if (s.me || s.acts) {
				// Wrapped in Metal: one that can't activate doesn't count
				const able = list.filter((x) => !banned(g, 'activate', x.uid) && !g.players[x.ctrl]?.out)
				ctx.did = able.length > 0
				j.i++
				for (const x of able.reverse()) g.jobs.push(s.me ? { ...activation(g, area, x.uid, p, 'attack'), by: src } : { ...activation(g, area, x.uid, x.ctrl, 'attack'), ...(s.attack ? {} : { auto: true }) })
				return false
			}
			ctx.did = list.length > 0
			j.i++
			for (const x of [...list].reverse()) if (g.players[x.ctrl]?.form === 'hero') g.jobs.push({ ...activation(g, area, x.uid, x.ctrl, 'attack'), by: src })
			return false
		}
		case 'encSearch': {
			const ar = g.areas[area]
			const what = s.what.toLowerCase().replace(/^(the|a|an) /, '').replace(/[.]$/, '')
			const kind = what.match(/\b(minion|side scheme|treachery|attachment|environment)$/)?.[1]?.replace(' ', '_')
			const core = what.replace(/\s*\b(minion|side scheme|treachery|attachment|environment|card)$/, '').trim()
			const pool = [...ar.encDeck, ...(s.discard ? ar.encDiscard : []), ...Object.values(g.insts).filter((x) => x.area === area && x.zone === 'setAside').map((x) => x.uid)]
			const fits = (u: number) => {
				const c = C(g, u)
				if (kind && c.t !== kind) return false
				if (!core) return true
				const tr = (c.tr ?? '').toLowerCase()
				return c.n.toLowerCase().replace(/^the /, '').replace(/[.]$/, '') === core || tr.split(/\.\s*/).includes(core) || (core.split(' ').length > 1 && c.n.toLowerCase().startsWith(core))
			}
			const found = pool.find(fits)
			ctx.did = found !== undefined
			j.i++
			if (found === undefined) {
				log(g, `${srcName}: no “${s.what}” found.`, p)
				return false
			}
			ar.encDeck = ar.encDeck.filter((u) => u !== found)
			ar.encDiscard = ar.encDiscard.filter((u) => u !== found)
			shuffle(g, ar.encDeck)
			const x = I(g, found)
			x.ctrl = p
			log(g, `${srcName}: ${nameOf(g, found)} is found.`, p)
			if (s.then === 'hand') {
				moveTo(g, found, 'encDiscard')
			} else if (s.then === 'reveal') {
				x.zone = 'dealt'
				g.jobs.push({ k: 'reveal', area, player: p, uid: found, step: 0, fromDeck: false })
			} else {
				encIntoPlay(g, found, p, s.host ? (fixedTargets(g, s.host, ctx) ?? [])[0] : undefined)
			}
			return false
		}
		case 'encMill': {
			const ar = g.areas[area]
			let k = 0
			let last: number | undefined
			let found = false
			const out: number[] = []
			const many = nval(g, s.n, area, 0, p, src, ctx.that, ctx.milled, ctx.paid)
			while (k < many) {
				const u = drawEncounter(g, area)
				if (u === null) break
				moveTo(g, u, 'encDiscard')
				last = u
				out.push(u)
				k++
				const kindred = s.until?.toLowerCase().match(/^(.+) minion$/)?.[1]
				if (s.until && ((kindred && C(g, u).t === 'minion' && traitWords(C(g, u)).includes(plainTrait(kindred))) || C(g, u).t === s.until.toLowerCase().replace(' ', '_') || (C(g, u).tr ?? '').toLowerCase().includes(s.until.toLowerCase().replace(/ card$/, '')) || (/ set$/.test(s.until) && `${setInfo(C(g, u).st ?? '')?.name} set`.toLowerCase() === s.until))) {
					found = true
					break
				}
			}
			if (s.until && / set$| minion$/i.test(s.until) && !found) last = undefined
			// "that enemy" is still the one before the cards were discarded
			if (ctx.foe === undefined && ctx.that !== undefined && IN_PLAY.includes(g.insts[ctx.that]?.zone)) ctx.foe = ctx.that
			ctx.that = last
			ctx.milled = ar.milled = out
			ctx.did = k > 0
			if (k) log(g, `${srcName}: ${k} encounter card${k > 1 ? 's' : ''} discarded${last !== undefined ? ` (last: ${nameOf(g, last)})` : ''}.`, p)
			// somebody is going to count their boost icons: later in this effect, or in the effect this is the cost of
			if (out.length && COUNTS_BOOSTS.test(JSON.stringify(g.jobs.flatMap((x) => (x === j ? j.steps.slice(j.i + 1) : 'steps' in x && 'ctx' in x && ctx.bill !== undefined && x.ctx.bill === ctx.bill ? x.steps ?? [] : []))))) {
				const last = next()
				for (const u of out) tell(g, 'encMilled', u, { player: p })
				counting(g, out)
				if (last) g.jobs = g.jobs.filter((x) => x !== j)
				return false
			}
			const done = next()
			if (out.map((u) => tell(g, 'encMilled', u, { player: p })).some(Boolean)) {
				if (done) g.jobs = g.jobs.filter((x) => x !== j)
				return false
			}
			return done
		}
		case 'deckMill': {
			const ps = s.each ? g.areas[area].players.filter((q) => !g.players[q].out) : [p]
			const n = nval(g, s.n, area, 0, p, src, ctx.that, ctx.milled, ctx.paid)
			ctx.milled = []
			for (const q of ps) for (let k = 0; k < n && g.players[q].deck.length; k++) {
				const u = g.players[q].deck[0]
				moveTo(g, u, 'discard')
				ctx.milled.push(u)
				tell(g, 'milled', u)
			}
			ctx.did = true
			return next()
		}
		case 'discardHand': {
			if (s.only) {
				const pl = g.players[p]
				let out = pl.hand.filter((u) => C(g, u).t === 'resource')
				if (s.only === 'most') {
					const top = Math.max(0, ...pl.hand.map((u) => printedRes(g, u).length))
					const tied = pl.hand.filter((u) => printedRes(g, u).length === top)
					if (j.pick === undefined || !tied.includes(j.pick)) {
						if (tied.length > 1) {
							ask(g, { who: p, kind: 'searchPick', options: tied, text: `${srcName}: choose a card with the most resources to discard.`, card: src })
							return false
						}
						j.pick = tied[0]
					}
					out = j.pick === undefined ? [] : [j.pick]
					j.pick = undefined
					ctx.paid = { n: 0, cards: out }
				}
				for (const u of out) {
					moveTo(g, u, 'discard')
					log(g, `${pl.name} discards ${nameOf(g, u)}.`, p)
				}
				ctx.did = out.length > 0
				ctx.milled = out
				return next()
			}
			// "Choose and discard 1 card from your hand": you pick
			if (!s.random && !s.each) {
				const pl = g.players[p]
				j.picks ??= []
				if (j.pick !== undefined && pl.hand.includes(j.pick)) {
					moveTo(g, j.pick, 'discard')
					log(g, `${pl.name} discards ${nameOf(g, j.pick)}.`, p)
					j.picks.push(j.pick)
					j.pick = undefined
				}
				const n = s.n === 'half' ? Math.floor((pl.hand.length + j.picks.length) / 2) : s.n
				if (j.picks.length < n && pl.hand.length) {
					ask(g, { who: p, kind: 'searchPick', options: [...pl.hand], text: `${srcName}: choose a card to discard from your hand.`, card: src })
					return false
				}
				ctx.did = j.picks.length > 0
				ctx.milled = j.picks
				j.picks = undefined
				return next()
			}
			const ps = s.each ? g.areas[area].players.filter((q) => !g.players[q].out) : [p]
			let any = false
			for (const q of ps) {
				for (let k = 0; k < (s.n === 'half' ? 0 : s.n); k++) {
					const h = g.players[q].hand
					if (!h.length) break
					// a player's own choice where the card says so would be nicer; at random keeps the game moving
					const u = h[Math.floor(rand(g) * h.length)]
					moveTo(g, u, 'discard')
					log(g, `${g.players[q].name} discards ${nameOf(g, u)}.`, q)
					any = true
				}
			}
			ctx.did = any
			return next()
		}
		case 'eventDamage': {
			g.eventDamage = (g.eventDamage ?? 0) + s.n
			if (s.n > 0) g.later = [...(g.later ?? []), { when: g.phase !== 'player' ? 'round' : 'phase', steps: [{ k: 'eventDamage', n: -s.n }], ctx: { ...ctx } }]
			return next()
		}
		case 'spill': {
			j.i++
			const n = ctx.spilled ?? 0
			ctx.milled = []
			if (n > 0) pushSteps(g, s.steps.map((x) => ('n' in x ? ({ ...x, n } as Step) : x)), ctx)
			return false
		}
		case 'takeMilled': {
			for (const u of ctx.milled ?? [])
				if (g.insts[u]?.zone === 'discard' && C(g, u).f === s.aspect) {
					moveTo(g, u, 'hand')
					log(g, `${srcName}: ${nameOf(g, u)} goes to ${g.players[p].name}'s hand.`, p)
				}
			return next()
		}
		case 'shuffleMinion': {
			const opts = shufflable(g, area, s.trait)
			if (!opts.length) return next()
			if (j.pick === undefined || !opts.includes(j.pick)) {
				if (opts.length === 1) j.pick = opts[0]
				else {
					ask(g, { who: p, kind: 'target', options: opts, text: `${srcName}: choose a minion to shuffle into the encounter deck.`, card: src, why: 'shuffle' })
					return false
				}
			}
			const u = j.pick
			j.pick = undefined
			log(g, `${srcName}: ${nameOf(g, u)} is shuffled into the encounter deck.`, p)
			for (const a of attachments(g, u)) discard(g, a.uid)
			moveTo(g, u, 'encDeck')
			shuffle(g, g.areas[area].encDeck)
			return next()
		}
		case 'shuffleIn': {
			const x = g.insts[src]
			if (x) {
				moveTo(g, src, 'encDeck')
				shuffle(g, g.areas[area].encDeck)
			}
			return next()
		}
		case 'done':
			return next()
		case 'attachAlly': {
			const x = g.insts[src]
			let t: number | undefined
			if (s.by === 'that') {
				t = ctx.did !== false ? ctx.that : undefined
				if (t !== undefined && g.insts[t]) {
					moveTo(g, t, 'play')
					I(g, t).ctrl = p
				}
			} else {
				const worth = (u: number) => (s.by === 'cost' ? (C(g, u).cost ?? 0) : stat(g, u, 'thw')) * (s.low ? -1 : 1)
				t = (s.mine ? [p] : rotate(g.areas[area].players, g.areas[area].players.indexOf(p)))
					.flatMap((q) => allies(g, q).map((a) => a.uid))
					.filter((u) => !(s.fresh && attachments(g, u).some((a) => face(a).n === srcName)))
					.sort((a, b) => worth(b) - worth(a))[0]
			}
			ctx.did = !!x && t !== undefined
			if (x && t !== undefined) {
				g.areas[area].encDiscard = g.areas[area].encDiscard.filter((u) => u !== src)
				x.zone = 'attached'
				x.host = t
				log(g, `${srcName} is attached to ${nameOf(g, t)}.`, p)
				turnSides(g)
			}
			return next()
		}
		case 'attachSelf': {
			let t = fixedTargets(g, s.who, ctx) ?? targetsFor(g, s.who, ctx)
			if (!t.length && s.or) t = fixedTargets(g, s.or, ctx) ?? targetsFor(g, s.or, ctx)
			const x = g.insts[src]
			if (x && t.length) {
				g.areas[area].encDiscard = g.areas[area].encDiscard.filter((u) => u !== src)
				x.zone = x.owner >= 0 ? 'play' : 'attached'
				x.host = t[0]
				tell(g, 'attachedTo', src, { host: t[0] })
			}
			return next()
		}
		case 'payPlay': {
			const pl = g.players[p]
			// a card is chosen, then the cards that pay for it, one at a time
			if (s.uid === undefined) {
				const opts = payable(g, p, s)
				if (!opts.length) {
					log(g, `${srcName}: no card to play.`, p)
					if (!s.icon) pl.deck = shuffle(g, pl.deck)
					return next()
				}
				if (j.pick === undefined || !opts.includes(j.pick)) {
					ask(g, { who: p, kind: 'searchPick', options: opts, text: `${srcName}: choose a card to play${s.off ? ` for ${s.off} less` : ''}.`, card: src })
					return false
				}
				const u = j.pick
				// it doesn't pay for itself
				moveTo(g, u, 'removed')
				if (!s.icon) pl.deck = shuffle(g, pl.deck)
				j.steps = [...j.steps.slice(0, j.i), { ...s, uid: u }, ...j.steps.slice(j.i + 1)]
				j.pick = undefined
				j.picks = []
				return false
			}
			const u = s.uid
			const price = Math.max(0, costOf(g, p, u) - (s.off ?? 0))
			const paying = j.picks ?? []
			if (j.pick !== undefined && pl.hand.includes(j.pick) && !paying.includes(j.pick)) paying.push(j.pick)
			j.picks = paying
			j.pick = undefined
			if (spend(g, p, price, paying, u)) {
				j.i++
				j.picks = undefined
				log(g, `${pl.name} plays ${C(g, u).n}.`, p)
				lay(g, p, u, undefined, srcName)
				return false
			}
			const left = pl.hand.filter((v) => !paying.includes(v) && resourcesOf(g, v, u).length > 0)
			ask(g, { who: p, kind: 'searchPick', options: left, text: `${C(g, u).n} costs ${price}: choose a card to pay with${paying.length ? ` (${paying.length} chosen)` : ''}.`, card: u })
			return false
		}
		case 'solve': {
			const x = g.insts[src]
			const v = g.insts[g.areas[area].villain]
			const need = v ? Math.max(0, stat(g, v.uid, 'hp') - v.dmg) : 0
			if (!x || !v || !need || x.ctr < need || banned(g, 'defeat', v.uid)) return next()
			if (j.pick === undefined) {
				ask(g, { who: p, kind: 'choose', options: [`Remove ${need} evidence counters: defeat ${face(v).n}'s stage`, 'Keep the evidence'], text: `${srcName}: the case is solved.`, card: v.uid })
				return false
			}
			if (j.pick === 0) {
				bump(g, src, -need)
				v.dmg += need
				log(g, `${srcName}: the evidence defeats ${face(v).n}.`, p)
			}
			return next()
		}
		case 'healRec': {
			const opts = restable(g, area, s.trait)
			if (!opts.length) return next()
			if (j.pick === undefined && opts.length > 1) {
				ask(g, { who: p, kind: 'target', options: opts, why: 'heal', text: `${srcName}: choose an alter-ego to heal.`, card: src })
				return false
			}
			const u = opts.includes(j.pick!) ? j.pick! : opts[0]
			const k = stopped(g, 'heal', u, "can't be healed", ctx) ? 0 : heal(g, u, stat(g, u, 'rec'))
			log(g, `${srcName}: ${nameOf(g, u)} heals ${k} damage.`, p)
			ctx.did = k > 0
			return next()
		}
		case 'discardNamed': {
			for (const u of named(g, area, s.name)) discard(g, u)
			return next()
		}
		case 'drainScheme': {
			const main = I(g, g.areas[area].main)
			for (const u of named(g, area, s.name)) {
				const x = I(g, u)
				if (x.zone !== 'side') continue
				main.thr += x.thr
				log(g, `${srcName}: ${x.thr} threat moves to the main scheme.`, p)
				x.thr = 0
				x.doomed = true
			}
			return next()
		}
		case 'scream': {
			const t = fixedTargets(g, 'eachFriendly', ctx) ?? []
			const hit = t.filter((u) => I(g, u).stun > 0)
			j.i++
			pushSteps(g, [...hit.flatMap((u): Step[] => [{ k: 'aimAt', uid: u }, { k: 'dmg', n: 1, to: 'that' }]), { k: 'status', s: 'stun', who: 'eachFriendly' }], ctx)
			return false
		}
		case 'frame': {
			const opts = framed(g, p, s.on)
			if (!opts.length) return next()
			if (j.pick === undefined || !opts.includes(j.pick)) {
				ask(g, { who: p, kind: 'target', options: opts, why: 'frame', text: `${srcName}: choose a minion to discard.`, card: src })
				return false
			}
			bump(g, mine(g, p, s.on)!.uid, -evidenceFor(g, j.pick))
			log(g, `${nameOf(g, j.pick)} is discarded.`, p)
			discard(g, j.pick)
			return next()
		}
		case 'attachScheme': {
			const x = g.insts[src]
			const opts = x && x.zone === 'play' && x.host === undefined ? openSchemes(g, area) : []
			if (!opts.length) return next()
			if (j.pick === undefined && opts.length > 1) {
				ask(g, { who: p, kind: 'target', options: opts, why: 'scheme', text: `${srcName}: choose a side scheme.`, card: src })
				return false
			}
			x.host = opts.includes(j.pick!) ? j.pick! : opts[0]
			tell(g, 'attachedTo', src, { host: x.host })
			return next()
		}
		case 'exhaustHeroCost': {
			heroOf(g, p).ex = true
			return next()
		}
		case 'search': {
			const pl = g.players[p]
			const ok = cardFilter(s.what)
			const top = s.alterTop && pl.form === 'alter' ? s.alterTop : s.top
			const pool = s.zone === 'discard' ? [...pl.discard] : [...(top ? pl.deck.slice(0, top) : pl.deck), ...(s.zone === 'deckDiscard' ? pl.discard : [])]
			let match = [...new Set(pool.filter((u) => ok(C(g, u))))]
			if (s.top === -1 && match.length) match = [match[match.length - 1]] // "the topmost … in your discard pile"
			if (s.top === -2 && match.length) match = [match[0]] // "the bottommost …"
			if (!match.length) {
				log(g, `${srcName}: nothing found for “${s.what}”.`, p)
				ctx.did = false
				if (s.zone !== 'discard') pl.deck = shuffle(g, pl.deck)
				return next()
			}
			if (j.pick === undefined || !match.includes(j.pick)) {
				if (match.length === 1 && !s.upTo) j.pick = match[0]
				else {
					const verb = s.then === 'play' ? 'put into play' : s.then === 'top' ? 'put on top of your deck' : s.then === 'bottom' ? 'place on the bottom of your deck' : s.then === 'shuffle' ? 'shuffle into your deck' : s.then === 'under' ? `attach to ${srcName}` : 'add to your hand'
					ask(g, { who: p, kind: 'searchPick', options: match, ...(s.upTo ? { skip: true } : {}), text: `${srcName}: choose ${s.upTo ? `up to ${s.upTo} card${s.upTo > 1 ? 's' : ''}` : 'a card'} to ${verb}.`, card: src })
					return false
				}
			}
			const u = j.pick
			ctx.that = u
			if (s.then === 'play') putIntoPlay(g, u, p)
			else if (s.then === 'host') {
				if (g.insts[src] && IN_PLAY.includes(g.insts[src].zone)) {
					moveTo(g, u, 'attached', { host: src })
					I(g, u).ctrl = p
					I(g, u).ctr = countersOn(C(g, u))
					entered(g, u)
				}
			} else if (s.then === 'top') {
				moveTo(g, u, 'deck')
			} else if (s.then === 'bottom') {
				moveTo(g, u, 'deck')
				pl.deck.push(pl.deck.shift()!)
			} else if (s.then === 'under') {
				moveTo(g, u, 'removed', { host: src })
			} else if (s.then === 'shuffle') {
				moveTo(g, u, 'deck')
				pl.deck = shuffle(g, pl.deck)
			} else moveTo(g, u, 'hand')
			if (s.zone !== 'discard' && s.then !== 'top') pl.deck = shuffle(g, pl.deck)
			log(g, `${pl.name}: ${nameOf(g, u)} ${s.then === 'play' ? 'enters play' : s.then === 'top' ? 'goes on top of the deck' : s.then === 'bottom' ? 'goes to the bottom of the deck' : s.then === 'shuffle' ? 'is shuffled into the deck' : s.then === 'under' ? `is attached to ${srcName}` : 'goes to their hand'}.`, p)
			ctx.did = true
			if ((s.upTo ?? 0) > 1) {
				j.steps = [...j.steps.slice(0, j.i), { ...s, upTo: s.upTo! - 1 }, ...j.steps.slice(j.i + 1)]
				j.pick = undefined
				return false
			}
			return next()
		}
		case 'flip': {
			const pl = g.players[p]
			const all = otherForms(g, p)
			const to = s.to === undefined ? all : s.to === 'alter' || s.to === 'hero' ? (pl.form === s.to ? [] : all.filter((c) => (c === pl.alter) === (s.to === 'alter'))) : all.filter((c) => c === s.to || card(c).n.toLowerCase() === s.to || (c !== pl.alter && (s.to === 'other' ? pl.form === 'hero' : traitWords(card(c)).includes(s.to!))))
			if (to.length > 1 && !cannotFlip(g, p)) {
				j.steps = [...j.steps.slice(0, j.i), { k: 'choose', options: to.map((c) => ({ label: formName(g, p, c), steps: [{ k: 'flip', to: c }] })) }, ...j.steps.slice(j.i + 1)]
				return false
			}
			ctx.did = to.length > 0
			if (to.length) flip(g, p, true, to[0])
			return next()
		}
		case 'noFlip':
			// (the turn going on isn't the next one)
			g.players[p].stuck = !s.phase && g.phase === 'player' && g.active === p && !g.players[p].done ? 2 : 1
			return next()
		case 'aimAt':
			ctx.that = s.uid
			return next()
		case 'digFoe': {
			const ar = g.areas[area]
			const opts = ar.encDeck.slice(0, s.top).filter((u) => C(g, u).t === 'minion')
			if (!opts.length) {
				log(g, `${srcName}: no minion in the top ${s.top} cards.`, p)
				ar.encDeck = shuffle(g, ar.encDeck)
				j.steps = [...j.steps.slice(0, j.i), { k: 'discardSelf' }, ...j.steps.slice(j.i + 1)]
				return false
			}
			if (j.pick === undefined || !opts.includes(j.pick)) {
				if (opts.length === 1) j.pick = opts[0]
				else {
					ask(g, { who: p, kind: 'searchPick', options: opts, text: `${srcName}: choose a minion to put into play engaged with you.`, card: src })
					return false
				}
			}
			const u = j.pick
			j.pick = undefined
			moveTo(g, u, 'dealt')
			ar.encDeck = shuffle(g, ar.encDeck)
			I(g, u).ctrl = p
			j.i++
			encIntoPlay(g, u, p)
			return false
		}
		case 'chain': {
			const seen = s.seen ?? []
			if (s.last) {
				const x = g.insts[s.last.uid]
				// defeated: gone from play, out of hit points, or the villain's next stage
				if (x && x.code === s.last.code && ['villain', 'engaged'].includes(x.zone) && !x.doomed && x.dmg < stat(g, x.uid, 'hp')) return next()
			}
			const opts = targetsFor(g, 'enemy', ctx, ctx.how === 'attack').filter((u) => !seen.includes(u))
			if (!s.ns.length || !opts.length) return next()
			if (j.pick === undefined || !opts.includes(j.pick)) {
				if (opts.length === 1) j.pick = opts[0]
				else {
					ask(g, { who: p, kind: 'target', options: opts, text: `${srcName}: choose an enemy for ${s.ns[0]} damage.`, card: src })
					return false
				}
			}
			const u = j.pick
			j.pick = undefined
			j.steps = [...j.steps.slice(0, j.i), { k: 'aimAt', uid: u }, { k: 'dmg', n: s.ns[0], to: 'that' }, { k: 'chain', ns: s.ns.slice(1), seen: [...seen, u], last: { uid: u, code: g.insts[u].code } }, ...j.steps.slice(j.i + 1)]
			return false
		}
		case 'thwartPicks': {
			// X is the number of schemes chosen: anything spent past that is overpaying
			const n = (g.paid ?? '').length > (ctx.picks?.length ?? 0) ? s.over : s.n
			j.steps = [...j.steps.slice(0, j.i), { k: 'thwart', n, from: 'picks' }, ...j.steps.slice(j.i + 1)]
			return false
		}
		case 'freeThwart': {
			const hero = g.players[p].ident
			const opts = thwartTargets(g, p, hero, true)
			// (confused: the status card goes instead, so no scheme is needed)
			const lost = I(g, hero).conf
			if (!lost && !opts.length) {
				log(g, `${srcName}: no scheme to thwart.`, p)
				return next()
			}
			if (!lost && (j.pick === undefined || !opts.includes(j.pick))) {
				ask(g, { who: p, kind: 'target', options: opts, text: `${srcName}: choose a scheme to thwart.`, card: src, why: 'pick' })
				return false
			}
			const target = j.pick
			j.pick = undefined
			j.i++
			power(g, { area, player: p, uid: hero, mode: 'thwart', basic: true, ctx: { area, player: p, src: hero, how: 'thwart', basic: true }, pick: target, plus: s.plus })
			return false
		}
		case 'energyConfuse': {
			const t = ctx.that
			if (t === undefined || !g.insts[t]) return next()
			const n = t === g.areas[area].villain ? 2 : 1
			const have = [...g.players[p].pool, ...g.players[p].hand.flatMap((u) => [...resourcesOf(g, u)])].filter((r) => r === 'e' || r === 'w').length
			if (have < n) {
				log(g, `${srcName}: not enough [energy] to confuse ${nameOf(g, t)}.`, p)
				return next()
			}
			j.steps = [...j.steps.slice(0, j.i), { k: 'spendRes', r: 'e', n }, { k: 'status', s: 'conf', who: 'that' }, ...j.steps.slice(j.i + 1)]
			return false
		}
		case 'split': {
			const what = s.of === 'thwart' ? 'threat' : 'damage'
			const total = s.more && hasTrait(g, p, s.more[0]) ? s.more[1] : s.n
			// a scheme can't lose more threat than it has, nobody heals more than their damage
			const most = (u: number) => (s.of === 'dmg' ? Infinity : s.of === 'heal' ? I(g, u).dmg : I(g, u).thr)
			const opts = splitTargets(g, s.of, ctx)
			let uids = s.uids ?? []
			const count = (u: number) => uids.filter((x) => x === u).length
			const low = Math.min(...opts.map(count))
			const room = opts.filter((u) => count(u) < most(u) && (!s.even || count(u) === low))
			if (j.pick !== undefined && room.includes(j.pick)) uids = [...uids, j.pick]
			// evenly, and enough left for everyone: nothing to choose
			else if (s.even && room.length && total - uids.length >= room.length) uids = [...uids, ...room]
			else if (room.length === 1 && !s.even) uids = [...uids, ...Array.from({ length: Math.min(total - uids.length, most(room[0]) - uids.filter((x) => x === room[0]).length) }, () => room[0])]
			else if (room.length === 1) uids = [...uids, room[0]]
			else if (room.length) {
				ask(g, { who: p, kind: 'target', options: room, text: `${srcName}: choose where to ${s.of === 'dmg' ? 'deal' : s.of === 'heal' ? 'heal' : 'remove'} ${what} ${uids.length + 1} of ${total}.`, why: 'split', card: src })
				return false
			}
			j.pick = undefined
			if (uids.length < total && room.length && (s.uids ?? []).length < uids.length) {
				j.steps = [...j.steps.slice(0, j.i), { ...s, uids }, ...j.steps.slice(j.i + 1)]
				return false
			}
			// all chosen: each target takes its share at once
			const each = [...new Set(uids)].flatMap((u): Step[] => {
				const n = uids.filter((x) => x === u).length
				return [{ k: 'aimAt', uid: u }, s.of === 'dmg' ? { k: 'dmg', n, to: 'that' } : s.of === 'heal' ? { k: 'heal', n, who: 'that' } : { k: 'thwart', n, from: 'that' }]
			})
			j.steps = [...j.steps.slice(0, j.i), ...each, ...j.steps.slice(j.i + 1)]
			return j.i >= j.steps.length
		}
		case 'returnHand':
			if (g.insts[src] && g.insts[src].owner >= 0) moveTo(g, src, 'hand')
			return next()
		case 'discardSelf':
			if (g.insts[src] && !['discard', 'encDiscard', 'hand', 'removed'].includes(g.insts[src].zone)) discard(g, src)
			return next()
		case 'removeSelf':
			if (g.insts[src]) moveTo(g, src, 'removed')
			return next()
		case 'prevent': {
			const n = s.n === 'all' ? 'all' : nval(g, s.n, area, 0, p, src, ctx.that, ctx.milled, ctx.paid)
			soften(g, { less: n })
			return next()
		}
		case 'absorb': {
			const x = g.insts[src]
			const n = Math.max(0, nval(g, s.n, area) - (s.over ?? 0))
			soften(g, s.over === undefined ? { less: 'all' } : { cap: s.over })
			if (x && n) {
				x.dmg += n
				log(g, `${srcName} takes the ${n} damage instead.`, p)
				if (s.max !== undefined && x.dmg >= s.max) discard(g, src)
			}
			return next()
		}
		case 'soak': {
			const x = g.insts[src]
			const n = Math.min(s.all ? 1 : nval(g, s.n, area), x?.ctr ?? 0)
			if (x && n > 0) {
				bump(g, src, -n)
				soften(g, { less: s.all ? 'all' : n })
				log(g, `${srcName} loses ${n} counter${n > 1 ? 's' : ''} instead.`, p)
			}
			return next()
		}
		case 'lessThreat': {
			const pl = [...g.jobs].reverse().find((x): x is Extract<Job, { k: 'place' }> => x.k === 'place')
			if (pl) pl.less = pl.less === 'all' || s.n === 'all' ? 'all' : (pl.less ?? 0) + s.n
			return next()
		}
		case 'trimCounters': {
			const me = heroOf(g, p)
			const n = Math.max(0, me.ctr - s.keep)
			if (n) {
				bump(g, me.uid, -n)
				const k = heal(g, me.uid, n)
				log(g, `${srcName}: removes ${n} counter${n > 1 ? 's' : ''}${k ? ` and heals ${k}` : ''}.`, p)
			}
			return next()
		}
		case 'takeCounters': {
			const me = heroOf(g, p)
			const n = me.ctr
			if (n && g.insts[src]) {
				bump(g, me.uid, -n)
				bump(g, src, n)
			}
			return next()
		}
		case 'putTop': {
			const u = g.players[p].discard.at(-1)
			if (u !== undefined && traitWords(face(g.insts[u])).includes(s.trait)) {
				putIntoPlay(g, u, p)
				log(g, `${nameOf(g, u)} enters play.`, p)
			} else log(g, `${srcName}: the top card of the discard pile is no ${s.trait} card.`, p)
			return next()
		}
		case 'tuckFind': {
			// "find": wherever it is, the set-aside nemesis cards too
			const found = Object.values(g.insts).filter((x) => x.area === area && face(x).n.toLowerCase() === s.name && !['removed', 'dealt', 'boost'].includes(x.zone)).slice(0, s.n)
			for (const x of found) {
				const deck = x.zone === 'encDeck'
				for (const a of attachments(g, x.uid)) discard(g, a.uid, true)
				moveTo(g, x.uid, 'removed', { host: src })
				if (deck) g.areas[area].encDeck = shuffle(g, g.areas[area].encDeck)
			}
			log(g, `${srcName}: ${found.length} card${found.length === 1 ? '' : 's'} tucked underneath.`, p)
			return next()
		}
		case 'tuckUnder': {
			const host = named(g, area, s.name)[0]
			if (host !== undefined && g.insts[src]) {
				moveTo(g, src, 'removed', { host })
				log(g, `${srcName} is tucked under ${nameOf(g, host)}.`, p)
			}
			return next()
		}
		case 'shieldTucked': {
			const under = g.insts[src]?.tough ? undefined : stashed(g, src)[0]
			if (under) {
				moveTo(g, under.uid, 'encDeck')
				g.areas[area].encDeck = shuffle(g, g.areas[area].encDeck)
				soften(g, { less: 'all' })
				log(g, `${nameOf(g, under.uid)} is shuffled into the encounter deck instead.`, p)
			}
			return next()
		}
		case 'tuckToll': {
			const under = stashed(g, src).length ? src : named(g, area, 'davos')[0]
			const tucked = under === undefined ? undefined : stashed(g, under).find((x) => face(x).n.toLowerCase() === s.name)
			const out = minions(g, area).find((m) => face(m).n.toLowerCase() === s.name)
			if (tucked && out && !s.how) {
				if (j.pick === undefined) {
					ask(g, { who: p, kind: 'choose', options: ['Discard the one tucked under Davos', 'Defeat the one in play'], text: `${srcName}: which goes?`, card: src })
					return false
				}
				j.steps[j.i] = { ...s, how: j.pick ? 'defeat' : 'tucked' }
				j.pick = undefined
				return false
			}
			if (!tucked && !out) return next()
			if (tucked && s.how !== 'defeat') moveTo(g, tucked.uid, 'encDiscard')
			else if (out) out.dmg = Math.max(out.dmg, stat(g, out.uid, 'hp'))
			j.steps = [...j.steps.slice(0, j.i), { k: 'attackPlus', n: s.n, stat: 'atk' }, ...j.steps.slice(j.i + 1)]
			return false
		}
		case 'allBut':
			for (const u of fixedTargets(g, s.on, ctx) ?? []) removeThreat(g, u, (g.insts[u]?.thr ?? 0) - s.n, ctx)
			return next()
		case 'ifHere': {
			j.i++
			const need = s.expert && g.areas[area].expert ? s.expert : nval(g, s.n, area)
			if ((g.insts[src]?.[s.what] ?? 0) >= need) pushSteps(g, s.steps, ctx)
			return false
		}
		case 'lose':
			g.areas[area].result = 'lose'
			log(g, `${srcName}: the players lose the game.`)
			return next()
		case 'capDamage':
			soften(g, { cap: s.n })
			return next()
		case 'switchTo': {
			const aj = attackJob(g)
			if (aj) {
				aj.mode = s.mode
				aj.auto = false
				log(g, `${srcName}: ${nameOf(g, aj.enemy)} ${s.mode === 'attack' ? 'attacks' : 'schemes'} instead.`, p)
			}
			return next()
		}
		case 'skim': {
			const aj = attackJob(g)
			if (aj) aj.skim = src
			return next()
		}
		case 'divert': {
			const pl = [...g.jobs].reverse().find((x): x is Extract<Job, { k: 'place' }> => x.k === 'place')
			const suit = massOf(g, p)
			const n = pl && suit && pl.less !== 'all' ? Math.min(s.n, pl.n - (pl.less ?? 0)) : 0
			if (pl && suit && n > 0) {
				pl.moved = (pl.moved ?? 0) + n
				pl.less = ((pl.less as number | undefined) ?? 0) + n
				addThreat(g, suit, n, ctx)
				log(g, `${srcName}: ${n} threat goes on ${nameOf(g, suit.uid)} instead.`, p)
			}
			return next()
		}
		case 'ifSuit':
			j.i++
			pushSteps(g, massOf(g, p)?.thr ? s.yes : s.no, ctx)
			return false
		case 'schemeRemoves': {
			const aj = attackJob(g)
			if (aj) aj.removes = true
			return next()
		}
		case 'boostEach': {
			const aj = attackJob(g)
			if (aj) aj.perBoost = (aj.perBoost ?? 0) + s.n
			return next()
		}
		case 'cancelBoost': {
			const aj = attackJob(g)
			const b = aj?.boosts[aj.turn ?? 0]
			if (aj && b !== undefined) {
				aj.cancelBoost = s.what
				ctx.milled = [b]
				log(g, `${srcName}: ${nameOf(g, b)} is cancelled.`, p)
			}
			return next()
		}
		case 'defendWith': {
			const aj = attackJob(g)
			const d = s.who === 'hero' ? g.players[p].ident : src
			if (aj && IN_PLAY.includes(I(g, d).zone)) {
				aj.defender = d
				aj.via = src
				log(g, `${nameOf(g, d)} defends.`, p)
				if (s.who === 'hero') tell(g, 'madeDefender', src, { player: p, attacker: aj.enemy })
			}
			return next()
		}
		case 'atEnd': {
			const aj = attackJob(g)
			if (aj) aj.ends = [...(aj.ends ?? []), { if: s.if, steps: s.steps, ctx }]
			return next()
		}
		case 'cancelPlay': {
			const u = ctx.that
			const job = [...g.jobs].reverse().find((x) => x !== j && (x.k === 'steps' || x.k === 'power') && x.ctx.src === u)
			if (job?.k === 'steps') job.i = job.steps.length
			else if (job?.k === 'power') job.cancelled = true
			if (u !== undefined && g.insts[u]) {
				log(g, `${nameOf(g, u)} is cancelled and discarded.`, p)
				if (g.insts[u].zone === 'play') discard(g, u)
			}
			return next()
		}
		case 'cancelDeal': {
			const d = [...g.jobs].reverse().find((x): x is Extract<Job, { k: 'dealOne' }> => x.k === 'dealOne')
			if (d) d.off = true
			return next()
		}
		case 'cancel': {
			const rj = [...g.jobs].reverse().find((x) => x.k === 'reveal') as (Job & { cancelled?: boolean }) | undefined
			const no = (rj as { uid?: number } | undefined)?.uid
			if (no !== undefined && stopped(g, 'cancel', no, "can't be canceled")) return next()
			if (rj) rj.cancelled = true
			if (rj && s.discard) (rj as { toss?: boolean }).toss = true
			return next()
		}
		case 'mill': {
			const pl = g.players[p]
			ctx.milled = []
			const n = nval(g, s.n, area, 0, p, src, ctx.that, ctx.milled, ctx.paid)
			for (let k = 0; k < n && pl.deck.length; k++) {
				const u = pl.deck[0]
				moveTo(g, u, 'discard')
				ctx.milled.push(u)
				log(g, `${srcName}: ${pl.name} discards ${nameOf(g, u)} from the top of their deck.`, p)
				tell(g, 'milled', u)
			}
			return next()
		}
		case 'attackGains':
		case 'extraBoost': {
			const aj = s.k === 'extraBoost' ? attackJob(g) : current(g)
			if (aj && s.k === 'attackGains') aj.gains.push(s.kw)
			if (aj?.k === 'activate' && s.k === 'extraBoost') aj.extra += s.n
			return next()
		}
		case 'revealThis':
		case 'resolveRevealed': {
			const ab = P(g, src).abilities.filter((a) => a.timing === 'whenRevealed')
			j.i++
			for (const a of ab) pushSteps(g, a.steps, ctx)
			return false
		}
		case 'cost':
			return stepCost(g, j, s.c, next)
		case 'bringIn':
			return next() // newGame() did it
		case 'flipPsi': {
			const mine = Object.values(g.insts).filter((x) => x.zone === 'play' && x.ctrl === p && !x.facedown && isPsi(x))
			if (s.each) {
				for (const x of mine) {
					if (face(x).n === 'Psi-Knife') flipPsi(g, x.uid)
					x.ex = true
				}
				return next()
			}
			const can = mine.filter((x) => !psiStuck(g, x))
			ctx.did = can.length > 0
			if (!can.length) return next()
			// two alike: nothing to choose
			const pick = can.every((x) => x.code === can[0].code && x.ex === can[0].ex) ? can[0].uid : j.pick
			if (pick === undefined || !can.some((x) => x.uid === pick)) {
				ask(g, { who: p, kind: 'target', options: can.map((x) => x.uid), text: `${srcName}: choose the Psi-Energy upgrade to flip.`, card: src })
				return false
			}
			j.pick = undefined
			flipPsi(g, pick)
			return next()
		}
		case 'eachOwn': {
			const n = countOf(g, area, p, s.count, src)
			// Psionic Redirect: "that enemy" is the one attacking
			ctx.that ??= attackJob(g)?.enemy
			j.steps = [...j.steps.slice(0, j.i), ...Array.from({ length: n }, () => s.steps).flat(), ...j.steps.slice(j.i + 1)]
			return j.i >= j.steps.length
		}
		case 'nameRes': {
			const pj = current(g)
			if (pj?.k !== 'power' || (ctx.milled ?? []).some((u) => printedRes(g, u).includes(s.r))) return next()
			const friends = [g.players[p].ident, ...allies(g, p).map((a) => a.uid)]
			const pick = friends.length === 1 ? friends[0] : j.pick
			if (pick === undefined || !friends.includes(pick)) {
				ask(g, { who: p, kind: 'target', options: friends, text: `${srcName}: choose the friendly character your attack hits instead.`, card: src })
				return false
			}
			j.pick = undefined
			pj.astray = pick
			log(g, `${srcName}: the attack turns on ${nameOf(g, pick)}.`, p)
			discard(g, src)
			return next()
		}
		case 'countThat': {
			const u = ctx.that
			const last = next()
			if (u !== undefined && g.insts[u]) counting(g, [u])
			return last
		}
		case 'peekBoost': {
			const aj = attackJob(g)
			const now = aj?.given
			const top = g.areas[area].encDeck[0]
			if (!aj || now === undefined || !aj.boosts.includes(now)) return next()
			const icons = (u: number) => `${nameOf(g, u)} (${evalExpr(g, area, p, src, undefined, 'milled:printed', [u])} icons)`
			if (top !== undefined && j.pick === undefined) {
				ask(g, { who: p, kind: 'searchPick', options: [now, top], text: `${srcName}: the boost card is ${icons(now)}, the top encounter card is ${icons(top)}. Which one is the boost card? You draw a card for each of its icons.`, card: src })
				return false
			}
			if (top !== undefined && j.pick === top) {
				const x = I(g, top)
				g.areas[area].encDeck[0] = now
				Object.assign(I(g, now), { zone: 'encDeck', host: undefined })
				Object.assign(x, { zone: 'boost', host: aj.enemy, icons: undefined })
				aj.boosts = aj.boosts.map((u) => (u === now ? top : u))
				aj.given = top
				log(g, `${srcName}: the boost card and the top encounter card trade places.`, p)
			}
			j.pick = undefined
			ctx.milled = [aj.given!]
			return next()
		}
		case 'perIcon': {
			const n = (ctx.milled ?? g.areas[area].milled ?? []).reduce((a, u) => a + areaIcons(g, u), 0)
			log(g, `${srcName}: ${n} icon${n === 1 ? '' : 's'}.`, p)
			j.steps = [...j.steps.slice(0, j.i), ...Array.from({ length: n }, () => s.steps).flat(), ...j.steps.slice(j.i + 1)]
			return j.i >= j.steps.length
		}
		case 'dealThat': {
			const u = ctx.that
			const to = firstPlayer(g, area)
			const last = next()
			if (u !== undefined && to !== undefined && I(g, u).zone === 'encDiscard') {
				log(g, `${srcName}: ${nameOf(g, u)} is dealt to ${g.players[to].name}.`, p)
				dealTo(g, to, u)
				if (last) g.jobs = g.jobs.filter((x) => x !== j)
				return false
			}
			return last
		}
		case 'tireless':
			g.players[p].tireless = true
			return next()
		case 'recount': {
			const u = drawEncounter(g, area)
			if (u === null || ctx.that === undefined) return next()
			moveTo(g, u, 'encDiscard')
			I(g, ctx.that).icons = boostOf(g, u)
			log(g, `${srcName}: ${nameOf(g, u)} is counted instead (${boostOf(g, u)} boost icons).`, p)
			return next()
		}
		case 'icons':
			if (ctx.that !== undefined) I(g, ctx.that).icons = Math.max(0, boostOf(g, ctx.that) + s.n)
			return next()
		case 'ifBoosts':
			j.i++
			if ((ctx.milled ?? []).reduce((a, u) => a + boostOf(g, u), 0) >= s.n) pushSteps(g, s.steps, ctx)
			return false
		case 'byBoosts': {
			j.i++
			for (const u of [...(ctx.milled ?? [])].reverse()) {
				const n = boostOf(g, u)
				const row = s.rows.find((r) => n === r.n || (r.more && n >= r.n))
				if (row) pushSteps(g, row.steps, { ...ctx })
			}
			return false
		}
		case 'foeActivates': {
			j.i++
			if (s.that) {
				const u = ctx.that
				if (u !== undefined && ['villain', 'engaged'].includes(g.insts[u]?.zone)) g.jobs.push({ ...activation(g, area, u, p, 'attack'), auto: true })
				return false
			}
			for (const x of Object.values(g.insts)) if (x.area === area && x.zone === 'engaged' && nameOf(g, x.uid).toLowerCase() === s.name) g.jobs.push(activation(g, area, x.uid, p, g.players[p].form === 'hero' ? 'attack' : 'scheme'))
			return false
		}
		case 'playFree': {
			const opts = g.players[p].hand.filter((u) => !playProblem(g, p, u, true))
			if (!opts.length) {
				log(g, `${srcName}: no card to play.`, p)
				ctx.that = undefined
				return next()
			}
			if (j.pick === undefined || !opts.includes(j.pick)) {
				ask(g, { who: p, kind: 'searchPick', options: opts, text: `${srcName}: play a card from your hand for free. The encounter deck then loses as many cards as it costs.`, card: src })
				return false
			}
			const u = j.pick
			ctx.that = u
			j.i++
			j.pick = undefined
			const c = C(g, u)
			g.paid = ''
			notePlay(g, p, u)
			log(g, `${g.players[p].name} plays ${c.n} for free.`, p)
			lay(g, p, u, undefined, srcName)
			return false
		}
		case 'playThat': {
			const u = ctx.that
			j.i++
			if (u === undefined || I(g, u).zone !== 'hand') return false
			const c = C(g, u)
			const abs = parse(c, card(g.players[p].alter).n).abilities
			const ab = playedAbility({ abilities: abs }, g, p)
			g.paid = ''
			notePlay(g, p, u)
			log(g, `${g.players[p].name} plays ${c.n} for free.`, p)
			moveTo(g, u, 'discard')
			if (ab) use(g, p, u, abs.indexOf(ab), ab, [...(s.gains ?? []).map((kw) => ({ k: 'attackGains', kw }) as Step), ...ab.steps], { area, player: p, src: u, via: srcName }, undefined, true)
			return false
		}
		case 'again': {
			// damage that a tough status card stops can't be a payment
			const ab = P(g, src).abilities.find((a) => a.tag === 'attack')
			if (!ab || heroOf(g, p).tough || !attackTargets(g, p).length) return next()
			if (j.pick === undefined) {
				ask(g, { who: p, kind: 'choose', options: [`Take ${s.hurt} damage and do it again`, 'No'], text: `${srcName} defeated an enemy.`, card: src })
				return false
			}
			const yes = j.pick === 0
			j.i++
			j.pick = undefined
			if (yes) {
				resolve(g, ab, ab.steps, { area, player: p, src })
				pushSteps(g, [{ k: 'dmg', n: s.hurt, to: 'hero' }], { area, player: p, src })
			}
			return false
		}
		case 'prey': {
			const x = ctx.that !== undefined ? g.insts[ctx.that] : undefined
			if (x) x.bonus = { ...(x.bonus ?? {}), prey: [...(x.bonus?.prey ?? []), { by: s.by, n: s.n }] }
			return next()
		}
		case 'schemeOn': {
			const aj = attackJob(g)
			const u = named(g, area, s.name).find((u) => I(g, u).zone === 'side')
			if (aj && u !== undefined) aj.onto = u
			return next()
		}
		case 'recover': {
			const n = heal(g, src, stat(g, src, 'rec'))
			log(g, `${g.players[p].name} recovers ${n} damage.`, p)
			return next()
		}
		case 'noRecover': {
			for (const x of g.jobs) if (x.k === 'steps' && x.ctx.player === p) x.steps = x.steps.map((q) => (q.k === 'recover' ? { k: 'noop' } : q))
			return next()
		}
		case 'collect': {
			// one of each printed upgrade, shown as cards to pick from; the others go back to the box
			if (!j.picks) {
				const names = new Set<string>()
				const found = CARDS.filter((c) => c.t === 'upgrade' && ASPECTS.includes(c.f) && c.f !== 'basic' && traitWords(c).includes(s.trait) && !names.has(c.n) && !!names.add(c.n))
				j.picks = found.map((c) => make(g, c.c, p, area, 'setAside'))
			}
			if (j.pick === undefined || !j.picks.includes(j.pick)) {
				ask(g, { who: p, kind: 'searchPick', options: j.picks, text: `${srcName}: choose a card to put facedown here.`, card: src })
				return false
			}
			for (const u of j.picks) if (u !== j.pick) delete g.insts[u]
			moveTo(g, j.pick, 'removed', { host: src })
			log(g, `${nameOf(g, j.pick)} is facedown under ${srcName}.`, p)
			j.picks = undefined
			return next()
		}
		case 'swapStash': {
			const under = stashed(g, src)[0]
			const mine = ctx.that !== undefined ? g.insts[ctx.that] : undefined
			if (!under || mine?.zone !== 'play') return next()
			const at = parse(C(g, under.uid)).attach
			const hosts = at ? attachTargets(g, p, at, under.uid) : []
			if (at && !hosts.length) {
				log(g, `${nameOf(g, under.uid)} has nothing to attach to.`, p)
				return next()
			}
			if (hosts.length > 1 && j.pick === undefined) {
				ask(g, { who: p, kind: 'target', options: hosts, text: `Attach ${nameOf(g, under.uid)} to…`, why: 'swap', card: under.uid })
				return false
			}
			moveTo(g, mine.uid, 'removed', { host: src })
			moveTo(g, under.uid, 'play', { host: hosts.length > 1 ? j.pick : hosts[0] })
			under.ctrl = p
			under.ctr = countersOn(face(under))
			log(g, `${nameOf(g, under.uid)} enters play; ${nameOf(g, mine.uid)} goes facedown under ${srcName}.`, p)
			entered(g, under.uid)
			return next()
		}
		case 'ifCleared': {
			j.i++
			if (ctx.cleared) pushSteps(g, s.steps, ctx)
			return false
		}
		case 'byCharge': // stepPower() read them before the attack
		case 'moreIf':
			return next()
		case 'ifKw': {
			j.i++
			if (kw(g, g.players[p].ident, s.kw)) pushSteps(g, s.steps, ctx)
			return false
		}
		case 'encPick': {
			const ar = g.areas[area]
			if (!ar.encDeck.length) {
				const u = drawEncounter(g, area)
				if (u !== null) ar.encDeck.unshift(u)
			}
			const top = ar.encDeck.slice(0, s.n === 'won' ? won(g, area) : s.n)
			ctx.milled = []
			ctx.did = top.length > 0
			if (!top.length) {
				log(g, `${srcName}: no cards to look at.`, p)
				return next()
			}
			const kept = j.pick === -1 // "you may discard": declined
			if (kept) j.pick = undefined
			else if (j.pick === undefined || !top.includes(j.pick)) {
				if (s.may) {
					ask(g, { who: p, kind: 'searchPick', skip: true, options: top, text: `${srcName}: you may discard one of the top ${top.length} encounter card${top.length > 1 ? 's' : ''}.`, card: src })
					return false
				}
				if (top.length === 1) j.pick = top[0]
				else {
					ask(g, { who: p, kind: 'searchPick', options: top, text: `${srcName}: the top ${top.length} encounter cards. Discard one: ${top.map((u) => `${nameOf(g, u)} (${C(g, u).boost ?? 0} boost icons)`).join(' or ')}. ${s.order ? 'The others go back in any order.' : 'The other stays on top.'}`, card: src })
					return false
				}
			}
			if (kept) {
				// one card more than 1 to put in order; j.pick is free again for that
				if (s.order && top.length > 1) j.steps = [...j.steps.slice(0, j.i + 1), { k: 'encOrder', from: top, done: [] }, ...j.steps.slice(j.i + 1)]
				return next()
			}
			const u = j.pick!
			moveTo(g, u, 'encDiscard')
			log(g, `${srcName}: ${nameOf(g, u)} is discarded.`, p)
			ctx.that = u
			ctx.milled = ar.milled = [u]
			if (s.order && top.length > 2) j.steps = [...j.steps.slice(0, j.i + 1), { k: 'encOrder', from: top.filter((v) => v !== u), done: [] }, ...j.steps.slice(j.i + 1)]
			const last = next()
			tell(g, 'encMilled', u, { player: p })
			counting(g, [u])
			return last
		}
		case 'followForm': {
			j.i++
			const form = g.players[p].form
			const others = rotate(g.areas[area].players, p).filter((q) => q !== p && !g.players[q].out && g.players[q].form !== form && !cannotFlip(g, q))
			for (const q of others.reverse()) pushSteps(g, [{ k: 'choose', options: [{ label: `Change to ${form === 'hero' ? 'hero' : 'alter-ego'} form`, steps: [{ k: 'flip' }] }, { label: 'No', steps: [] }] }], { ...ctx, player: q })
			return false
		}
		case 'leap': {
			const opts = Object.values(g.insts).filter((x) => x.area === area && x.zone === 'victory' && /side_scheme$/.test(face(x).t)).map((x) => x.uid)
			if (!opts.length) return next()
			if (j.pick === undefined || !opts.includes(j.pick)) {
				if (opts.length === 1) j.pick = opts[0]
				else {
					ask(g, { who: p, kind: 'searchPick', options: opts, text: `${srcName}: choose a side scheme to bring back.`, card: src })
					return false
				}
			}
			const u = j.pick
			const x = I(g, u)
			const c = face(x)
			const main = I(g, g.areas[area].main)
			const moved = Math.min(s.n, main.thr)
			moveTo(g, u, 'side')
			x.thr = (c.bt ?? 0) * (has(c, 'btF') ? 1 : perHero(g, area)) + kw(g, u, 'hinder') + moved
			main.thr -= moved
			log(g, `${srcName}: ${c.n} returns, and ${moved} threat moves to it from the main scheme.`, p)
			entered(g, u)
			return next()
		}
		case 'resurge': {
			const pl = g.players[p]
			const u = [...pl.deck, ...pl.discard, ...pl.hand, ...Object.values(g.insts).filter((x) => x.owner === p && x.zone === 'victory').map((x) => x.uid)].find((u) => sameName(C(g, u), s.name))
			if (u === undefined) {
				j.steps = [...j.steps.slice(0, j.i), { k: 'discardSelf' }, { k: 'dealEncounter', each: false }, ...j.steps.slice(j.i + 1)]
				return false
			}
			const inDeck = pl.deck.includes(u)
			putIntoPlay(g, u, p)
			if (inDeck) pl.deck = shuffle(g, pl.deck)
			log(g, `${srcName}: ${nameOf(g, u)} enters play.`, p)
			const o = g.insts[src]
			if (o) {
				g.areas[area].encDiscard = g.areas[area].encDiscard.filter((v) => v !== src)
				o.zone = 'attached'
				o.host = u
				tell(g, 'attachedTo', src, { host: u })
			}
			return next()
		}
		case 'encOrder': {
			const ar = g.areas[area]
			const left = s.from.filter((u) => ar.encDeck.includes(u) && !s.done.includes(u))
			const done = j.pick !== undefined && left.includes(j.pick) ? [...s.done, j.pick] : s.done
			const more = left.filter((u) => !done.includes(u))
			j.pick = undefined
			if (more.length > 1) {
				j.steps = [...j.steps.slice(0, j.i), { ...s, done }, ...j.steps.slice(j.i + 1)]
				ask(g, { who: p, kind: 'searchPick', options: more, text: `${srcName}: put them back. Which one is drawn ${done.length ? 'next' : 'first'}?`, card: src })
				return false
			}
			const order = [...done, ...more]
			ar.encDeck = [...order, ...ar.encDeck.filter((u) => !order.includes(u))]
			return next()
		}
		case 'techs': {
			const done = s.done ?? []
			const max = s.that ? 1 : s.n === 'all' ? Infinity : s.n === 'X' ? (ctx.paid?.n ?? 0) : s.n
			const all = s.that ? [ctx.that].filter((u): u is number => u !== undefined && g.insts[u]?.zone === 'play') : table(g, area).filter((x) => x.zone === 'play' && x.ctrl === p && face(x).t === 'upgrade' && hasAny(g, x.uid, [s.trait])).map((x) => x.uid)
			const left = done.length < max ? all.filter((u) => !done.includes(u)) : []
			if (!left.length) {
				if (!done.length) log(g, `${srcName}: nothing to resolve.`, p)
				ctx.did = done.length > 0
				if (s.drop) for (const u of done) if (g.insts[u]?.zone === 'play') discard(g, u)
				return next()
			}
			if (j.pick === undefined || !left.includes(j.pick)) {
				if (left.length === 1 && s.n !== 'X') j.pick = left[0]
				else {
					ask(g, { who: p, kind: 'target', options: left, why: 'pick', skip: s.n === 'X', text: `${srcName}: which “Special” ability resolves ${done.length ? 'next' : 'first'}?`, card: src })
					return false
				}
			}
			const u = j.pick
			j.pick = undefined
			j.steps = [...j.steps.slice(0, j.i), { ...s, done: [...done, u] }, ...j.steps.slice(j.i + 1)]
			log(g, `${nameOf(g, u)}: its “Special” ability resolves.`, p)
			for (const a of [...P(g, u).abilities].reverse()) if (a.timing === 'special') resolve(g, a, a.steps, { area, player: p, src: u })
			return false
		}
		case 'giveCounters': {
			const n = g.insts[src]?.ctr ?? 0
			if (n) {
				bump(g, src, -n)
				bump(g, g.players[p].ident, n)
				log(g, `${n} counter${n > 1 ? 's move' : ' moves'} from ${srcName} to ${heroName(g, p)}.`, p)
			}
			ctx.did = n > 0
			return next()
		}
		case 'surgeIfFew':
			if ((ctx.paid?.n ?? 0) <= s.n) markSurge(g, src)
			return next()
		case 'friendAttacks': {
			// her ATK against you: she doesn't exhaust, and you may defend
			const x = table(g, area).find((x) => !x.facedown && face(x).n.toLowerCase() === s.name && ((x.zone === 'identity' && x.owner !== p && g.players[x.owner].form === 'hero') || (x.zone === 'play' && face(x).t === 'ally')))
			j.i++
			if (x) g.jobs.push({ ...activation(g, area, x.uid, p, 'attack'), by: src, friend: true })
			return false
		}
		case 'touch': {
			const x = ownCard(g, p, 'touched')
			const opts = touchable(g, p)
			ctx.did = false
			if (!x || !opts.length) return next()
			if (j.pick === undefined || !opts.includes(j.pick)) {
				ask(g, { who: p, kind: 'target', options: opts, text: `${srcName}: attach Touched to another character.`, why: 'choose', card: src })
				return false
			}
			const t = j.pick
			Object.assign(x, { zone: 'play', ctrl: p, host: t })
			log(g, `Touched is attached to ${nameOf(g, t)}.`, p)
			ctx.that = t
			ctx.did = true
			const last = next()
			tell(g, 'attachedTo', x.uid, { host: t })
			return last
		}
		case 'copyTraits': {
			const h = touchedOn(g, area)
			const pl = g.players[p]
			const tr = h ? traitsOf(g, h.uid) : []
			if (tr.length) {
				pl.gained = [...new Set([...(pl.gained ?? []), ...tr])]
				pl.gainedRound = [...new Set([...(pl.gainedRound ?? []), ...tr])]
				log(g, `${heroName(g, p)} gains ${tr.join(', ')} until the end of the round.`, p)
			}
			return next()
		}
		case 'ifTouched': {
			const h = touchedOn(g, area)
			const mine = h?.zone === 'play' || h?.zone === 'identity'
			j.i++
			pushSteps(g, mine ? s.yes : s.no, mine ? { ...ctx, that: h!.uid } : ctx)
			return false
		}
		case 'adapt': {
			const opts = adaptable(g, p, src)
			if (!opts.length) return next()
			if (opts.length > 1 && (j.pick === undefined || !opts.includes(j.pick))) {
				ask(g, { who: p, kind: 'searchPick', options: opts, text: `${srcName}: choose an event to add to your hand.`, card: src })
				return false
			}
			const u = opts.length > 1 ? j.pick! : opts[0]
			lend(g, u, p)
			moveTo(g, u, 'hand')
			log(g, `${srcName}: ${nameOf(g, u)} goes to ${g.players[p].name}'s hand.`, p)
			return next()
		}
		case 'ownAside': {
			const x = ownCard(g, p, s.name)
			if (x && x.zone !== 'setAside') {
				const from = x.zone
				moveTo(g, x.uid, 'setAside')
				if (from === 'deck') shuffle(g, g.players[p].deck)
				log(g, `${nameOf(g, x.uid)} is set aside.`, p)
			}
			return next()
		}
		case 'encToDeck': {
			const x = Object.values(g.insts).find((x) => x.area === area && x.owner < 0 && ['encDeck', 'encDiscard', ...(s.aside ? ['setAside'] : [])].includes(x.zone) && face(x).n.toLowerCase() === s.name)
			ctx.did = !!x
			if (x) {
				const from = x.zone
				lend(g, x.uid, p)
				moveTo(g, x.uid, 'deck')
				shuffle(g, g.players[p].deck)
				if (from !== 'setAside') shuffle(g, g.areas[area].encDeck)
				log(g, `${srcName}: ${nameOf(g, x.uid)} is shuffled into ${g.players[p].name}'s deck.`, p)
			} else log(g, `${srcName}: no ${s.name} found.`, p)
			return next()
		}
		case 'findEnc': {
			// FFG's "find": in play, set aside, decks and discard piles, never a facedown dealt card
			const all = Object.values(g.insts).filter((x) => x.area === area && x.owner < 0 && !x.facedown && (['engaged', 'side', 'env', 'attached', 'encDeck', 'encDiscard', 'setAside'].includes(x.zone) || x.uid === src) && face(x).n.toLowerCase() === s.name)
			const x = all[0]
			ctx.did = !!x
			if (!x) {
				log(g, `${srcName}: ${s.name} can't be found.`, p)
				return next()
			}
			const from = x.zone
			log(g, `${srcName}: ${nameOf(g, x.uid)} is found.`, p)
			if (s.then === 'engage') {
				if (from !== 'engaged') {
					moveTo(g, x.uid, 'dealt')
					if (from === 'encDeck') g.areas[area].encDeck = shuffle(g, g.areas[area].encDeck)
				}
				x.ctrl = p
				j.i++
				if (from !== 'engaged') encIntoPlay(g, x.uid, p)
				return false
			}
			if (s.then === 'deal') {
				if (IN_PLAY.includes(from)) for (const a of attachments(g, x.uid)) discard(g, a.uid, true)
				if (from !== 'dealt') moveTo(g, x.uid, 'encDiscard')
				if (from === 'encDeck') shuffle(g, g.areas[area].encDeck)
				dealTo(g, p, x.uid)
				return next()
			}
			if (from !== 'engaged') moveTo(g, x.uid, 'dealt')
			if (from === 'encDeck') shuffle(g, g.areas[area].encDeck)
			x.ctrl = p
			j.i++
			g.jobs.push({ k: 'reveal', area, player: p, uid: x.uid, step: 0, fromDeck: false })
			return false
		}
		case 'dropOff': {
			const opts = dropHosts(g, p, src, s)
			ctx.did = false
			if (!opts.length) return next()
			if (opts.length > 1 && (j.pick === undefined || !opts.includes(j.pick))) {
				ask(g, { who: p, kind: 'target', options: opts, text: `${srcName}: choose ${s.what === 'host' ? 'the minion to discard' : 'the enemy to attack'}.`, why: 'cost', card: src })
				return false
			}
			const t = opts.length > 1 ? j.pick! : opts[0]
			const u = s.what === 'host' ? t : attachments(g, t).find((a) => face(a).n.toLowerCase() === s.name)!.uid
			log(g, `${srcName}: ${nameOf(g, u)} is discarded${s.what === 'host' ? '' : ` from ${nameOf(g, t)}`}.`, p)
			discard(g, u)
			ctx.that = s.what === 'host' ? undefined : t
			ctx.did = true
			return next()
		}
		case 'fetchOn': {
			const pl = g.players[p]
			const u = [...pl.deck, ...pl.discard].find((u) => C(g, u).n.toLowerCase() === s.name)
			const opts = u === undefined ? [] : attachTargets(g, p, parse(C(g, u)).attach ?? 'an enemy', u)
			ctx.did = false
			if (u === undefined || !opts.length) {
				log(g, `${srcName}: ${u === undefined ? 'no copy found' : 'nothing to attach it to'}.`, p)
				shuffle(g, pl.deck)
				return next()
			}
			if (opts.length > 1 && (j.pick === undefined || !opts.includes(j.pick))) {
				ask(g, { who: p, kind: 'target', options: opts, text: `${srcName}: attach ${nameOf(g, u)} to an enemy.`, why: 'choose', card: src })
				return false
			}
			const t = opts.length > 1 ? j.pick! : opts[0]
			moveTo(g, u, 'play', { host: t })
			I(g, u).ctrl = p
			shuffle(g, pl.deck)
			log(g, `${nameOf(g, u)} is attached to ${nameOf(g, t)}.`, p)
			ctx.did = true
			const last = next()
			entered(g, u)
			return last
		}
		case 'asideOn': {
			const t = refs(s.who)
			if (!t) return false
			const owner = I(g, src).owner >= 0 ? I(g, src).owner : p
			const on: number[] = []
			for (const h of t.filter((u) => ['villain', 'engaged'].includes(I(g, u).zone))) {
				const u = asideCopy(g, owner, s.name)
				if (u === undefined) {
					log(g, `${srcName}: no set-aside copy is left.`, p)
					break
				}
				moveTo(g, u, 'play', { host: h })
				I(g, u).ctrl = owner
				log(g, `${nameOf(g, u)} is attached to ${nameOf(g, h)}.`, p)
				on.push(u)
			}
			ctx.did = on.length > 0
			const last = next()
			for (const u of on) entered(g, u)
			return last
		}
		case 'backPer': {
			const fits = cardFilter(s.what)
			const n = Math.min(Object.values(g.insts).filter((x) => IN_PLAY.includes(x.zone) && face(x).n.toLowerCase() === s.name).length, g.players[p].discard.filter((u) => fits(C(g, u))).length)
			j.i++
			if (n) pushSteps(g, Array.from({ length: n }, (): Step => ({ k: 'search', what: s.what, zone: 'discard', then: 'shuffle' })), { ...ctx })
			return false
		}
		case 'spread': {
			const n = nval(g, s.n, area, 0, p, src, ctx.that, ctx.milled, ctx.paid)
			if (s.surge && !n) markSurge(g, src)
			const uids = [...(s.uids ?? [])]
			const own = [g.players[p].ident, ...allies(g, p).map((a) => a.uid)]
			// nobody can be given more than would defeat them
			const room = () => own.filter((u) => uids.filter((x) => x === u).length < stat(g, u, 'hp') - I(g, u).dmg)
			if (j.pick !== undefined && room().includes(j.pick) && uids.length < n) uids.push(j.pick)
			j.pick = undefined
			while (uids.length < n && room().length === 1) uids.push(room()[0])
			if (uids.length < n && room().length) {
				j.steps = [...j.steps.slice(0, j.i), { ...s, n, uids }, ...j.steps.slice(j.i + 1)]
				ask(g, { who: p, kind: 'target', options: room(), text: `${srcName}: choose who takes indirect damage ${uids.length + 1} of ${n}.`, why: 'split', card: src })
				return false
			}
			const aj = s.hit ? attackJob(g) : undefined
			const main = (aj as { victim?: number } | undefined)?.victim
			const share = (u: number) => uids.filter((x) => x === u).length
			// the character attacked takes its share when the attack goes on
			if (aj) (aj as { dmg?: number }).dmg = share(main!)
			const last = next()
			for (const u of own) {
				if (!share(u) || (aj && u === main)) continue
				log(g, `${nameOf(g, u)} takes ${share(u)} indirect damage.`, p)
				strike(g, u, share(u), { ...ctx, indirect: true })
			}
			return last
		}
		case 'moreFrom': {
			const u = g.players[p].hand.find((u) => C(g, u).n.toLowerCase() === s.card)
			const opts = u === undefined ? [] : targetsFor(g, 'scheme', ctx).filter((t) => t !== ctx.that && I(g, t).thr > 0)
			if (u === undefined || !opts.length) return next()
			j.steps = [...j.steps.slice(0, j.i), { k: 'choose', options: [...opts.map((t) => ({ label: `Discard ${nameOf(g, u)}: remove ${s.n} threat from ${nameOf(g, t)}`, steps: [{ k: 'dropHand' as const, name: s.card }, { k: 'aimAt' as const, uid: t }, { k: 'thwart' as const, n: s.n, from: 'that' as const }] })), { label: 'No', steps: [] }] }, ...j.steps.slice(j.i + 1)]
			j.pick = undefined
			return false
		}
		case 'dropHand': {
			const fits = g.players[p].hand.filter((u) => (s.name ? C(g, u).n.toLowerCase() === s.name : C(g, u).t === 'event' && traitWords(C(g, u)).some((t) => s.traits?.includes(t))))
			const out = s.name ? fits.slice(0, 1) : fits
			for (const u of out) {
				moveTo(g, u, 'discard')
				log(g, `${g.players[p].name} discards ${nameOf(g, u)}.`, p)
			}
			ctx.did = out.length > 0
			ctx.milled = out
			return next()
		}
		case 'regain': {
			const u = attackJob(g)?.via
			if (u !== undefined && g.insts[u]?.zone === 'discard') moveTo(g, u, 'hand')
			return next()
		}
		case 'byPull': {
			const rs = new Set((g.players[p].pull ?? []).flatMap((u) => [...(C(g, u).res ?? '')]))
			j.i++
			for (const r of [...s.rows].reverse()) if (rs.has(r.r)) pushSteps(g, r.steps, ctx)
			return false
		}
		case 'discardBack': {
			const pl = g.players[p]
			const out = pl.discard.filter((u) => !s.only || C(g, u).t === s.only).slice(-s.n)
			for (const u of out) moveTo(g, u, 'deck')
			shuffle(g, pl.deck)
			if (out.length) log(g, `${srcName}: ${out.map((u) => nameOf(g, u)).join(', ')} shuffled into ${pl.name}'s deck.`, p)
			ctx.did = out.length > 0
			return next()
		}
		case 'multiverse': {
			const pl = g.players[p]
			for (const u of [...pl.hand]) moveTo(g, u, 'discard')
			for (const u of [...pl.discard]) moveTo(g, u, 'deck')
			shuffle(g, pl.deck)
			drawUp(g, p)
			for (const x of table(g, area)) if ((x.zone === 'identity' ? x.owner : x.zone === 'play' ? x.ctrl : -1) === p && face(x).st === pl.set) readyCard(g, x.uid, ctx)
			log(g, `${srcName}: a new hand, and ${pl.name}'s own cards are ready.`, p)
			return next()
		}
		case 'tired':
			g.players[p].tired = g.phase === 'player' && g.active === p && !g.players[p].done ? 2 : 1
			return next()
		case 'manual': {
			// collect consecutive manual lines into one prompt
			const lines: string[] = []
			let k = j.i
			while (k < j.steps.length && j.steps[k].k === 'manual') {
				lines.push((j.steps[k] as { text: string }).text)
				k++
			}
			if (j.pick === undefined) {
				ask(g, { who: p, kind: 'manual', lines, card: src, text: `${srcName}: do this with the table tools, then tap Done.` })
				return false
			}
			j.i = k
			j.pick = undefined
			return j.i >= j.steps.length
		}
	}
	return next()
}

const attackJob = (g: Game) => [...g.jobs].reverse().find((x) => x.k === 'activate') as Extract<Job, { k: 'activate' }> | undefined

function markSurge(g: Game, src: number) {
	const rj = [...g.jobs].reverse().find((x) => x.k === 'reveal' && x.uid === src) as (Job & { surged?: boolean }) | undefined
	if (rj) rj.surged = true
	else {
		// surge from a card that isn't being revealed (e.g. a boost): nothing to do
	}
}

/** Resolve these steps as if card `src` did them (for tests and the table tools). */
export function resolveSteps(g0: Game, steps: Step[], ctx: Ctx): Game {
	const g = structuredClone(g0)
	pushSteps(g, steps, ctx)
	run(g)
	return g
}

export function describe(s: Step): string {
	switch (s.k) {
		case 'dmg':
			return `deal ${typeof s.n === 'number' ? s.n : 'X'} damage`
		case 'thwart':
			return `remove ${typeof s.n === 'number' ? s.n : 'X'} threat`
		case 'heal':
			return `heal ${s.n === 'all' ? 'all' : typeof s.n === 'number' ? s.n : 'X'} damage`
		case 'status':
			return { stun: 'stun', conf: 'confuse', tough: 'give a tough status' }[s.s]
		case 'ready':
			return 'ready'
		case 'exhaust':
			return 'exhaust'
		default:
			return s.k
	}
}

// ───────── player actions ─────────

const cannotFlip = (g: Game, p: number, to?: string) => {
	const pl = g.players[p]
	if (pl.stuck) return 'until your next turn ends'
	const x = banned(g, 'flip', pl.ident) ?? ((to === undefined ? pl.form === 'hero' : to === pl.alter) ? banned(g, 'toAlter', pl.ident) : pl.form === 'alter' ? banned(g, 'toHero', pl.ident) : undefined)
	return x && face(x).n
}
/** The sides this identity can change to now: Ant-Man and Wasp have two hero forms, and any form can become any other (FFG). */
export function otherForms(g: Game, p: number): string[] {
	const pl = g.players[p]
	const heroSides = /^(ant|wsp|angel)$/.test(pl.set) ? setCards(pl.set).filter((c) => c.t === 'hero').map((c) => c.c) : [pl.hero]
	return [...heroSides, pl.alter].filter((c) => c !== formCard(g, p).c)
}
const formName = (g: Game, p: number, code: string) => {
	const size = code !== g.players[p].alter && traitWords(card(code)).find((t) => /^(giant|tiny)$/.test(t))
	return `${card(code).n}${size ? ` (${size[0].toUpperCase()}${size.slice(1)})` : ''}`
}
function flip(g: Game, p: number, free = false, to = otherForms(g, p).find((c) => (c === g.players[p].alter) === (g.players[p].form === 'hero'))!) {
	const pl = g.players[p]
	const no = cannotFlip(g, p, to)
	if (no) return log(g, `${pl.name} can't change form (${no}).`, p)
	if (!free) pl.flippedThisRound = true
	const old = formCard(g, p).c
	pl.form = to === pl.alter ? 'alter' : 'hero'
	if (pl.form === 'hero') pl.hero = to
	const h = heroOf(g, p)
	h.code = pl.form === 'hero' ? pl.hero : pl.alter
	log(g, `${pl.name} flips to ${formName(g, p, to)}.`, p)
	if (pl.set === 'spdr') flipSuit(g, p)
	const ev = { area: pl.area, player: p, to: pl.form, old, card: h.uid }
	emit(g, { on: 'changed', ...ev })
	emit(g, { on: 'changing', ...ev })
}

/** SP//dr's second two-sided card: the Suit (inactive) beside Peni Parker, the SP//dr upgrade beside the active Suit. */
function flipSuit(g: Game, p: number) {
	const pl = g.players[p]
	const h = heroOf(g, p)
	const x = Object.values(g.insts).find((x) => x.ctrl === p && x.uid !== pl.ident && /^(31001b|31002b)$/.test(x.code))
	if (!x) return
	x.code = pl.form === 'hero' ? '31002b' : '31001b'
	x.used = undefined
	// ready or exhausted stays with the physical card, and the two swap places
	;[h.ex, x.ex] = [x.ex, h.ex]
}

/** Older SP//dr saves had the inactive Suit as her alter-ego and no second card. */
function mendSuit(g: Game) {
	for (const p of g.players.filter((p) => p.alter === '31001b')) {
		p.alter = '31002a'
		const h = heroOf(g, p.id)
		if (p.form === 'alter') h.code = '31002a'
		make(g, p.form === 'hero' ? '31002b' : '31001b', p.id, p.area, 'play')
	}
}

/** Which of a card's abilities playing it uses. Solar Beam has one for each mass form: the one that does something now. */
function playedAbility(pr: Pick<Parsed, 'abilities'>, g: Game, p: number): Ability | undefined {
	const all = pr.abilities.filter((a) => a.timing === 'action' || a.timing === 'response' || a.timing === 'interrupt')
	const idle = (a: Ability) => a.steps[0]?.k === 'ifTrait' && !a.steps[0].no.length && a.steps.length === 1 && !hasTrait(g, p, a.steps[0].trait)
	return (all.length > 1 ? all.find((a) => !idle(a)) : undefined) ?? all[0] ?? pr.abilities[0]
}
/** Psylocke's two-sided Psi-Knife / Psi-Katana upgrades. */
const isPsi = (x: Inst) => /^41002[ab]$/.test(x.code)
/** "You cannot flip your Psi-Katana upgrades." (Body Swapped) */
const psiStuck = (g: Game, x: Inst) => face(x).n === 'Psi-Katana' && Object.values(g.insts).some((y) => y.ctrl === x.ctrl && IN_PLAY.includes(y.zone) && /cannot flip your Psi-Katana/i.test(face(y).x ?? ''))
function flipPsi(g: Game, uid: number) {
	const x = I(g, uid)
	if (psiStuck(g, x)) return log(g, `${g.players[x.ctrl].name} can't flip Psi-Katana (Body Swapped).`, x.ctrl)
	x.code = x.code === '41002a' ? '41002b' : '41002a'
	x.used = undefined
	log(g, `${heroName(g, x.ctrl)} flips to ${face(x).n}.`, x.ctrl)
	// flipped as a basic attack is made: piercing comes or goes with it
	const pj = current(g)
	if (pj?.k === 'power' && pj.mode === 'attack' && pj.basic && pj.player === x.ctrl) pj.gains = [...pj.gains.filter((k) => k !== 'piercing'), ...(kw(g, pj.uid, 'piercing') || kw(g, pj.uid, 'basic:piercing') ? ['piercing'] : [])]
	emit(g, { on: 'flipped', area: g.players[x.ctrl].area, player: x.ctrl, card: uid })
}
/** Your mass / suit form upgrade (Vision, Shadowcat, Nick Fury), in alter-ego form too; also while its text box is blank. */
const massOf = (g: Game, p: number): Inst | undefined => Object.values(g.insts).find((x) => x.zone === 'play' && x.ctrl === p && !x.facedown && isMass(card(x.code)))
const massName = (g: Game, p: number) => {
	const x = massOf(g, p)
	return x && card(x.code).n.toLowerCase()
}
const inMass = (g: Game, p: number, name: string) => massName(g, p) === name
/** Change mass form. It counts as changing form for card effects, not as your form change for the turn (FFG, Vision's insert). */
function turnMass(g: Game, p: number, to?: string, by?: number): boolean {
	const x = massOf(g, p)
	const other = x && (card(x.code).back ? card(card(x.code).back!) : CARDS.find((c) => c.back === x.code))
	if (!x || !other || (to && other.n.toLowerCase() !== to)) return false
	const kind = /^suit/i.test(card(x.code).x ?? '') ? 'suit' : 'mass'
	const no = kind === 'mass' ? banned(g, 'mass', g.players[p].ident) : undefined
	if (no && no.uid !== by) {
		log(g, `${g.players[p].name} can't change ${kind} form (${face(no).n}).`, p)
		return false
	}
	x.code = other.c
	x.used = undefined
	log(g, `${heroName(g, p)} changes to ${other.n} ${kind} form.`, p)
	const ev = { area: g.players[p].area, player: p, card: g.players[p].ident, mass: x.uid }
	emit(g, { on: 'changed', ...ev })
	emit(g, { on: 'changing', ...ev })
	return true
}
/** Spectrum's three energy form upgrades; only the faceup one does anything. */
const energyForms = (g: Game, p: number): Inst[] => Object.values(g.insts).filter((x) => x.zone === 'play' && x.ctrl === p && /^energy form\./i.test(card(x.code).x ?? ''))
const RES_NAME: Record<string, string> = { e: 'energy', m: 'mental', p: 'physical', w: 'wild' }
/** "Play only if …", "Max 1 per …" and the like (null: nothing against it). */
export function rulesProblem(g: Game, p: number, uid: number): string | null {
	const x = I(g, uid)
	const c = face(x)
	for (const r of parse(formCard(g, p)).rules)
		if (r.k === 'cap' && c.t === 'upgrade' && traitWords(c).includes(r.trait) && Object.values(g.insts).filter((y) => y.zone === 'play' && y.ctrl === p && traitWords(face(y)).includes(r.trait)).length >= r.n)
			return `you can't have more than ${r.n} ${r.trait} upgrade in play`
	for (const r of parse(c, card(g.players[p].alter).n).rules) {
		if (r.k === 'only' && !standing(g, x, r.if, p)) return (c.x ?? '').replace(/<[^>]+>|\[\[|\]\]/g, '').match(/play only if (?:S\.H\.I\.E\.L\.D\.|[^.\n])+/i)?.[0].toLowerCase() ?? 'not now'
		if (r.k === 'max' && r.per === 'player' && Object.values(g.insts).filter((y) => y.zone === 'play' && y.ctrl === p && (r.trait ? traitWords(face(y)).includes(r.trait) : face(y).n === c.n)).length >= r.n) return `max ${r.n} ${r.trait ? `${r.trait} card ` : ''}per player`
		if (r.k === 'max' && (r.per === 'round' || r.per === 'phase') && (g.plays ?? []).filter((q) => face(q).n === c.n && !(r.per === 'phase' && q.past)).length >= r.n) return `max ${r.n} per ${r.per}`
		if (r.k === 'confuseToPlay' && !hasAny(g, g.players[p].ident, [r.unless]) && I(g, g.players[p].ident).conf) return 'your identity is already confused'
	}
	return null
}
/** "As an additional cost to attack / change form …": what has to be paid on top, and for which card. */
function tolls(g: Game, p: number, on: Extract<Rule, { k: 'toll' }>['on'], uid: number): { src: number; cost: Cost }[] {
	return table(g, g.players[p].area).flatMap((x) =>
		rulesOn(g, x, 'toll')
			.filter((r) => r.on === on && (on === 'target' ? face(I(g, uid)).n.toLowerCase() === r.who : on === 'attack' || on === 'thwart' ? x.uid === uid : on === 'basicAttack' ? I(g, uid).zone === 'identity' : youOf(g, x) === p))
			.map((r) => ({ src: x.uid, cost: r.cost })),
	)
}
const basicTolls = (g: Game, p: number, uid: number, mode: 'attack' | 'thwart') => (mode === 'attack' && !I(g, uid).stun ? [...tolls(g, p, 'attack', uid), ...tolls(g, p, 'basicAttack', uid)] : [])
/** "… to thwart this scheme", charged on top of whatever else */
const schemeTolls = (g: Game, p: number, targets: number[]) => targets.flatMap((t) => (g.insts[t] ? tolls(g, p, 'thwart', t) : []))
const canToll = (g: Game, p: number, ts: { src: number; cost: Cost }[]) => !ts.length || canPay(g, p, ts[0].src, ts.map((t) => t.cost))
const flipTolls = (g: Game, p: number) => [...(g.players[p].form === 'alter' ? tolls(g, p, 'toHero', g.players[p].ident) : []), ...tolls(g, p, 'flip', g.players[p].ident)]
/** charge them before whatever is on the stack goes on */
function payTolls(g: Game, p: number, ts: { src: number; cost: Cost }[]) {
	for (const t of ts) g.jobs.push({ k: 'steps', cost: true, steps: charge([t.cost]), ctx: { area: g.players[p].area, player: p, src: t.src }, i: 0 })
}
/** Why a card can't be played right now (null = it can). free: something else pays its printed cost. */
/** Magik: the top card of this player's deck, while their identity keeps it faceup. */
export const topShown = (g: Game, p: number): number | undefined => (deckTopRules(g, p).length ? g.players[p].deck[0] : undefined)
const deckTopRules = (g: Game, p: number) => (heroOf(g, p).blank ? [] : parse(formCard(g, p)).rules.flatMap((r) => (r.k === 'deckTop' ? [r] : [])))
/** marks on the identity "once per phase": under 100, so it goes when the phase ends */
const DECK_TOP_USED = 99
/** … if it may still be played this phase */
function deckTopFree(g: Game, p: number): number | undefined {
	const u = topShown(g, p)
	if (u === undefined || !deckTopRules(g, p).some((r) => r.less !== undefined) || heroOf(g, p).used?.includes(DECK_TOP_USED)) return
	return C(g, u).t === 'resource' ? undefined : u
}
/** This card is being played: from the top of the deck, that is the once for this phase. */
function noteDeckTop(g: Game, p: number, uid: number) {
	if (deckTopFree(g, p) !== uid) return
	const i = heroOf(g, p)
	i.used = [...(i.used ?? []), DECK_TOP_USED]
}
/** Cards lying faceup on something of yours that lets you play them "as if they were in your hand" (Hawkeye's Quiver). */
export function asIfInHand(g: Game, p: number): number[] {
	// Daredevil: the top card of his Sense deck
	const top = topSpell(g, p)
	// Valkyrie: Death-Glow, while it is set aside
	const aside = g.players[p] ? parse(formCard(g, p)).abilities.flatMap((a) => a.steps.flatMap((s) => (s.k === 'playAside' ? [ownCard(g, p, s.name)] : []))).filter((x) => x?.zone === 'setAside').map((x) => x!.uid) : []
	const senses = top !== undefined && parse(formCard(g, p)).abilities.some((a) => a.steps.some((s) => s.k === 'playTop')) ? [top] : []
	// Magik: the top card of her deck, once per phase
	const next = g.players[p] ? deckTopFree(g, p) : undefined
	if (next !== undefined) senses.push(next)
	return Object.values(g.insts)
		.filter((x) => x.zone === 'removed' && x.owner === p && x.host !== undefined && g.insts[x.host]?.zone === 'play' && g.insts[x.host].ctrl === p && /may play .+? attached to this card as if they were in your hand|^events attached to .+? may be played as if they were in your hand/im.test(C(g, x.host).x ?? ''))
		.map((x) => x.uid)
		.concat(senses, aside, g.players[p]?.form === 'hero' && g.players[p].hand.some((u) => C(g, u).n === 'Photographic Reflexes') ? echoUnder(g, p).map((x) => x.uid) : [])
}

export function playProblem(g: Game, p: number, uid: number, free = false): string | null {
	const pl = g.players[p]
	const i = g.insts[uid]
	if (!i || (!pl.hand.includes(uid) && !asIfInHand(g, p).includes(uid))) return 'not in your hand'
	const c = face(i)
	if (['treachery', 'minion', 'side_scheme', 'attachment', 'environment', 'obligation'].includes(c.t)) return 'an encounter card: discard it at the end of the player phase'
	if (c.t === 'resource') return 'resource cards are only used to pay for other cards'
	if (c.n === 'Photographic Reflexes') return 'discard it by playing an event tucked under Echo'
	const pr = parse(c, card(pl.alter).n)
	if (pr.formOnly && pr.formOnly !== pl.form) return `${pr.formOnly === 'hero' ? 'Hero' : 'Alter-ego'} form only`
	if (pr.needs && !hasTrait(g, p, pr.needs)) return `needs the ${pr.needs.replace(/\b\w/g, (l) => l.toUpperCase())} trait`
	if (c.t === 'event') {
		const ab = playedAbility(pr, g, p)
		if (ab?.form && ab.form !== pl.form) return `${ab.form === 'hero' ? 'Hero' : 'Alter-Ego'} only`
		if (ab && (ab.window || momentOf(c, ab)) && (ab.timing === 'interrupt' || ab.timing === 'response')) return `play it ${ab.trigger?.replace(/^when/i, 'when').replace(/^after/i, 'after') ?? 'at its moment'} — the game will offer it then`
	}
	if (c.u && Object.values(g.insts).some((x) => x.ctrl === p && ['play', 'identity'].includes(x.zone) && face(x).n === c.n)) return 'unique: one is already in play'
	const no = rulesProblem(g, p, uid)
	if (no) return no
	if (c.t === 'event') {
		const tag = playedAbility(pr, g, p)?.tag ?? ''
		const x = (['attack', 'thwart', 'defend'] as const).map((k) => (tag.includes(k === 'defend' ? 'defense' : k) ? banned(g, k, pl.ident) : undefined)).find(Boolean) ?? (tag.includes('attack') || traitWords(c).includes('attack') ? banned(g, 'attackEvent', pl.ident) : undefined)
		if (x) return `${face(x).n} says you can't`
	}
	if (pr.abilities.some((a) => a.steps.some((s) => s.k === 'hunted')) && !huntable(g, g.players[p].area).length) return 'no minion to search for'
	if (pr.abilities.some((a) => a.steps.some((s) => s.k === 'defeat' && s.upgraded)) && !upgradedMinions(g, g.players[p].area).length) return 'no minion with an upgrade'
	if (pr.attach && c.t !== 'event' && !attachTargets(g, p, pr.attach, uid).length) return 'nothing to attach it to'
	const cost = costOf(g, p, uid)
	if (!free && !affordable(g, p, cost, [uid], uid)) {
		const need = pr.rules.find((r) => r.k === 'need')
		const off = g.players[p].cheap === undefined ? cheaper(g, p) : undefined
		const toons = toonGap(g, p, (h) => affordable(h, p, cost, [uid], uid))
		const hint = off && affordable(discounted(g, p, off.n), p, Math.max(0, cost - off.n), [uid], uid) ? `. Tap it to play it for ${off.n} less` : toons ? `. Tap ${toons} of your toon counters to pay with them` : ''
		return `costs ${cost}${need ? ` (with ${[...need.r].map((r) => RES_NAME[r]).join(' + ')})` : ''}: not enough resources${hint}`
	}
	const ab = c.t === 'event' ? playedAbility(pr, g, p) : undefined
	if (ab && noTarget(g, p, uid, ab)) return 'no enemy has an upgrade attached'
	if (ab?.cost.length && !(free ? canPay(g, p, uid, ab.cost) : payFor(g, p, uid, ab))) return `you can't pay “${ab.text.split('→')[0].replace(/^[^:]*:\s*/, '').trim()}”`
	return null
}

export function canAct(g: Game, p: number) {
	return g.phase === 'player' && g.active === p && !g.queue.length && !g.jobs.length
}

/** A card that was paid for (or is free) leaves the hand: an event resolves, anything else enters play. */
function lay(g: Game, p: number, uid: number, target?: number, via?: string) {
	const pl = g.players[p]
	const c = C(g, uid)
	const pr = parse(c, card(pl.alter).n)
	const ab = c.t === 'event' ? playedAbility(pr, g, p) : undefined
	if (pr.rules.some((r) => r.k === 'confuseToPlay' && !hasAny(g, pl.ident, [r.unless]))) setStatus(g, pl.ident, 'conf')
	if (c.t === 'event') {
		moveTo(g, uid, 'discard')
		if (ab) use(g, p, uid, pr.abilities.indexOf(ab), ab, ab.steps, { area: pl.area, player: p, src: uid, ...(via ? { via } : {}) }, target, true)
	} else {
		const i = I(g, uid)
		moveTo(g, uid, 'play')
		i.ctrl = p
		layScheme(g, i)
		i.ctr = countersOn(c) || i.ctr
		if (pr.attach) {
			const opts = attachTargets(g, p, pr.attach, uid)
			const host = target !== undefined && opts.includes(target) ? target : opts.length === 1 ? opts[0] : undefined
			if (host !== undefined) i.host = host
			else if (opts.length) ask(g, { who: p, kind: 'target', options: opts, text: `Attach ${c.n} to…`, why: 'attach', card: uid })
		}
		if (kw(g, uid, 'toughness')) i.tough = 1
		// still choosing what it goes on: announced once that is known
		if (!g.queue.some((q) => q.kind === 'target' && q.why === 'attach' && q.card === uid)) arrived(g, uid)
	}
}

export function apply(g0: Game, it: Intent): Game {
	const g: Game = structuredClone(g0)
	g.banner = undefined
	mendSuit(g)
	const p = it.player
	const pl = g.players[p]
	const ctx = (src: number): Ctx => ({ area: pl.area, player: p, src })
	const head = g.queue[0]
	switch (it.t) {
		case 'mulligan': {
			if (!head || head.kind !== 'mulligan' || head.who !== p) throw new Error('not now')
			for (const u of it.cards) if (pl.hand.includes(u)) moveTo(g, u, 'discard')
			drawUp(g, p)
			if (it.cards.length) log(g, `${pl.name} mulligans ${it.cards.length} card(s).`, p)
			g.queue.shift()
			break
		}
		case 'answer': {
			if (!head || (head.who !== p && it.player !== -1)) throw new Error('not your decision')
			if (head.kind === 'defend' && head.must && typeof it.value !== 'number') throw new Error('an ally must defend')
			g.queue.shift()
			if (head.kind === 'manual' && head.took) tidyDecks(g, p, head)
			const job = g.jobs[g.jobs.length - 1]
			if (head.kind === 'defend') {
				const aj = [...g.jobs].reverse().find((x) => x.k === 'activate') as Extract<Job, { k: 'activate' }> | undefined
				const v = typeof it.value === 'number' ? it.value : null
				if (aj && v !== null && head.options.includes(v)) {
					aj.defender = v
					const d = I(g, v)
					if (d.zone !== 'identity' || !g.players[d.owner].tireless) d.ex = true
					if (d.zone !== 'identity') {
						// an ally defends: it takes the whole attack
						log(g, `${nameOf(g, v)} defends.`, p)
						aj.defender = v
					}
				}
			} else if (head.kind === 'window') {
				const v = typeof it.value === 'number' ? it.value : null
				const o = v !== null ? head.options[v] : undefined
				const wctx = (g as Game & { windowCtx?: Ctx }).windowCtx ?? ctx(pl.ident)
				const ej = job?.k === 'event' ? job : undefined
				if (ej) {
					if (o) ej.used.push(`${o.uid}:${o.ab}`)
					else ej.left.shift()
				}
				if (ej && o) useOnEvent(g, p, ej.ev, o.uid, o.ab)
				else if (o) {
					const x = I(g, o.uid)
					if (held(g, x)) {
						const c = face(x)
						const ab = parse(c, card(pl.alter).n).abilities[o.ab]
						setAside(g, p, (pl.toons ?? 0) + (momentGap(g, p, x, ab) ?? 0))
						spend(g, p, costOf(g, p, o.uid), payFor(g, p, o.uid, ab) ?? [], o.uid)
						noteDeckTop(g, p, o.uid)
						log(g, `${pl.name} plays ${c.n}.`, p)
						if (playsSelf(ab)) lay(g, p, o.uid)
						else moveTo(g, o.uid, 'discard')
						use(g, p, o.uid, o.ab, ab, ab.steps, { ...wctx, player: p, src: o.uid }, undefined, true)
					} else {
						const ab = abilitiesOf(g, o.uid)[o.ab]
						setAside(g, p, ab.cost.some(takesRes) ? (pl.toons ?? 0) + (momentGap(g, p, x, ab) ?? 0) : 0)
						use(g, p, o.uid, o.ab, ab, ab.steps, { ...wctx, player: p, src: o.uid })
					}
				}
			} else if (head.kind === 'manual') {
				if (job?.k === 'steps') job.pick = 1
			} else if (head.kind === 'discardDown') {
				const v = Array.isArray(it.value) ? it.value : []
				for (const u of v) if (pl.hand.includes(u)) moveTo(g, u, 'discard')
			} else if ((head.kind === 'target' && head.why === 'attach') || head.kind === 'allyLimit') {
				// handled below
			} else if (job?.k === 'steps') {
				const v = typeof it.value === 'number' ? it.value : null
				const paying = job.steps[job.i]?.k === 'cost'
				if (v === null && head.kind === 'searchPick' && job.steps[job.i]?.k === 'encPick') job.pick = -1 // keep them all, but still order them
				else if (v === null && paying) job.pick = (head.kind === 'target' || head.kind === 'searchPick') && head.skip ? -1 : undefined // costs aren't skipped
				else if (v === null && head.kind === 'target' && head.skip) job.i++
				else if (v === null) {
					// declined: skip (the rest of) this step
					job.i++
					job.picks = undefined
				}
				else job.pick = v
			}
			break
		}
		case 'flip': {
			if (!canAct(g, p)) throw new Error('not your turn')
			if (pl.flippedThisRound) throw new Error('you already changed form this round')
			if (it.to !== undefined && !otherForms(g, p).includes(it.to)) throw new Error('not one of your other forms')
			if (cannotFlip(g, p, it.to)) throw new Error(`you can't change form (${cannotFlip(g, p, it.to)})`)
			const extra = flipTolls(g, p)
			if (!canToll(g, p, extra)) throw new Error("you can't pay the additional cost")
			flip(g, p, false, it.to)
			payTolls(g, p, extra)
			break
		}
		case 'basic': {
			if (!canAct(g, p)) throw new Error('not your turn')
			const h = heroOf(g, p)
			if (h.ex) throw new Error('your identity is exhausted')
			if (it.power === 'recover') {
				if (pl.form !== 'alter') throw new Error('recover is an alter-ego power')
				if (banned(g, 'recover', h.uid)) throw new Error("you can't recover")
				h.ex = true
				// the last one pushed goes first
				g.jobs.push({ k: 'say', ev: { on: 'used', area: pl.area, player: p, card: h.uid, acts: ['recover'], basic: true } })
				g.jobs.push({ k: 'say', ev: { on: 'recovered', area: pl.area, player: p, card: h.uid } })
				pushSteps(g, [{ k: 'recover' }], ctx(h.uid))
				emit(g, { on: 'recovering', area: pl.area, player: p, card: h.uid })
				break
			}
			if (pl.form !== 'hero') throw new Error(`${it.power} is a hero power`)
			if (it.power !== 'attack' || !basicTolls(g, p, h.uid, 'attack').length) setAside(g, p, 0)
			h.ex = true
			startBasic(g, p, h.uid, it.power, it.target)
			break
		}
		case 'ally': {
			if (!canAct(g, p)) throw new Error('not your turn')
			const a = I(g, it.uid)
			if (a.ctrl !== p || a.zone !== 'play' || face(a).t !== 'ally') throw new Error('not your ally')
			if (a.ex) throw new Error('that ally is exhausted')
			a.ex = true
			startBasic(g, p, a.uid, it.power, it.target)
			break
		}
		case 'play': {
			if (!canAct(g, p)) throw new Error('not your turn')
			const off = it.cheaper ? cheaper(g, p) : undefined
			if (it.cheaper && !off) throw new Error('already used')
			if (off) pl.cheap = off.n
			const why = playProblem(g, p, it.uid)
			if (why) throw new Error(why)
			const c = C(g, it.uid)
			const ab = c.t === 'event' ? playedAbility(parse(c, card(pl.alter).n), g, p) : undefined
			const cost = costOf(g, p, it.uid)
			const pay = it.pay.length ? it.pay : (payFor(g, p, it.uid, ab) ?? [])
			if (!spend(g, p, cost, pay, it.uid)) throw new Error('not enough resources')
			log(g, `${pl.name} plays ${c.n}${cost ? ` (pays ${cost})` : ''}.`, p)
			noteDeckTop(g, p, it.uid)
			if (off) {
				// its own cost comes first: before the card does anything
				pl.cheap = undefined
				markUsed(g, off.uid, off.k, off.ab)
				const from = g.jobs.length
				for (const s of off.ab.cost.flatMap((q) => (q.k === 'do' ? q.steps : []))) if (s.k === 'dealEncounter') dealTo(g, p)
				log(g, `${nameOf(g, off.uid)}: ${off.n} less to pay, and ${pl.name} is dealt an encounter card.`, p)
				const first = g.jobs.splice(from)
				lay(g, p, it.uid, it.target)
				g.jobs.push(...first)
			} else lay(g, p, it.uid, it.target)
			break
		}
		case 'ability': {
			const x = I(g, it.uid)
			const abs = abilitiesOf(g, it.uid)
			const ab = abs[it.ab]
			if (!ab) throw new Error('no such ability')
			if (ab.timing === 'resource') {
				// resource abilities can be used any time you could pay
			} else if (!canAct(g, p)) throw new Error('not your turn')
			if (ab.form && ab.form !== pl.form) throw new Error(`${ab.form === 'hero' ? 'Hero' : 'Alter-Ego'} form only`)
			if (ab.only) throw new Error(`it pays for ${ab.only} by itself`)
			if (ab.steps.some((s) => ['cheaper', 'playTop', 'playAside'].includes(s.k))) throw new Error('use it from the card you play')
			if (ab.first && firstPlayer(g, pl.area) !== p) throw new Error('only the first player can do this')
			if (labelOff(g, p, x, ab)) throw new Error(`you can't ${/attack/.test(ab.tag!) ? 'attack' : /thwart/.test(ab.tag!) ? 'thwart' : 'defend'} now`)
			if (usedUp(g, it.uid, it.ab, ab)) throw new Error('already used')
			if (pinned(g, it.uid, ab)) throw new Error("it can't be discarded now")
			if (!canPayCost(g, p, it.uid, ab)) throw new Error("you can't pay that cost")
			if (ab.timing !== 'resource' && !ab.cost.some(takesRes)) setAside(g, p, 0)
			log(g, `${pl.name} uses ${nameOf(g, it.uid)}.`, p)
			use(g, p, it.uid, it.ab, ab, ab.steps, ctx(it.uid), it.target, false, it.pay ?? [])
			void x
			break
		}
		case 'endTurn': {
			if (!canAct(g, p)) throw new Error('not your turn')
			setAside(g, p, 0)
			g.jobs.push({ k: 'turnEnd', player: p, step: 0, discard: it.discard })
			break
		}
		case 'tool': {
			tool(g, p, it.uid, it.op)
			break
		}
		case 'draw': {
			draw(g, p, 1)
			log(g, `${pl.name} draws a card (table tool).`, p)
			break
		}
		case 'counters': {
			if (g.phase === 'over' || pl.out) throw new Error('not now')
			if (!Number.isInteger(it.n) || it.n < 0 || it.n > (pl.toons ?? 0) + toonsLeft(g, p)) throw new Error('not that many counters')
			setAside(g, p, it.n)
			// "how many resources do you spend?" and the like are asked again with what there is now
			const top = g.jobs[g.jobs.length - 1]
			if (head?.who === p && ((head.kind === 'choose' && top?.k === 'steps' && ['cost', 'spendRes'].includes(top.steps[top.i]?.k)) || (head.kind === 'window' && top?.k === 'event'))) g.queue.shift()
			break
		}
		case 'concede': {
			for (const ar of g.areas) if (ar.players.includes(p)) ar.result = 'lose'
			break
		}
	}
	// ally limit prompt answered
	if (it.t === 'answer' && head?.kind === 'allyLimit' && typeof it.value === 'number') discard(g, it.value)
	// attach target answered
	if (it.t === 'answer' && head?.kind === 'target' && head.why === 'attach' && typeof it.value === 'number' && head.card) {
		I(g, head.card).host = it.value
		tell(g, 'attachedTo', head.card, { host: it.value })
		arrived(g, head.card)
	}
	run(g)
	// done paying: counters that weren't spent go back on the hero
	const generates = it.t === 'ability' && abilitiesOf(g0, it.uid)[it.ab]?.timing === 'resource'
	if (pl?.toons && !generates && !['counters', 'tool', 'draw'].includes(it.t) && !g.jobs.some((j) => j.k === 'steps' && j.cost)) setAside(g, p, 0)
	return g
}

/** Your hero or an ally uses its basic attack or thwart (already exhausted). */
/** The card that keeps this character from attacking / thwarting at all. */
const cannotBasic = (g: Game, uid: number, mode: 'attack' | 'thwart') => {
	const x = banned(g, mode, uid) ?? (mode === 'attack' ? banned(g, 'basicAttack', uid) : undefined)
	return x && face(x).n
}
function startBasic(g: Game, p: number, uid: number, mode: 'attack' | 'thwart', target?: number) {
	const x = I(g, uid)
	const ctx: Ctx = { area: g.players[p].area, player: p, src: uid, how: mode, basic: true }
	if (cannotBasic(g, uid, mode)) throw new Error(`${nameOf(g, uid)} can't ${mode} (${cannotBasic(g, uid, mode)})`)
	// a stunned attacker (or confused thwarter) only loses the status card, so it needs no target
	if (!(mode === 'attack' ? x.stun : x.conf)) {
		const opts = mode === 'attack' ? targetsFor(g, 'enemy', ctx, true) : thwartTargets(g, p, uid)
		if (target === undefined || !opts.includes(target)) throw new Error(mode === 'attack' ? 'choose an enemy you can attack' : 'choose a scheme you can thwart')
	}
	const extra = [...basicTolls(g, p, uid, mode), ...(mode === 'thwart' && !x.conf && target !== undefined ? schemeTolls(g, p, [target]) : [])]
	if (!canToll(g, p, extra)) throw new Error("you can't pay the additional cost")
	// "while Wolverine or Jubilee is making a basic attack against that enemy, they get +2 ATK"
	const prey = mode === 'attack' && target !== undefined ? (I(g, target).bonus?.prey ?? []).filter((q) => q.by.includes((x.zone === 'identity' ? heroName(g, p) : nameOf(g, uid)).toLowerCase())) : []
	power(g, { area: ctx.area, player: p, uid, mode, basic: true, ctx, pick: target, plus: prey.reduce((a, q) => a + q.n, 0) })
	payTolls(g, p, extra)
}

/** by: who thwarts (your hero unless told). */
export function thwartTargets(g: Game, p: number, by = g.players[p].ident, past = false): number[] {
	const area = g.players[p].area
	const ar = g.areas[area]
	const patrol = !past && engaged(g, p).some((m) => kw(g, m.uid, 'patrol')) && !ignores(g, by, 'patrol', true)
	const icon = !past && crisis(g, area) && !ignores(g, by, 'cri', true)
	const ctx: Ctx = { area, player: p, src: by, how: 'thwart', basic: true }
	const all = schemes(g, area).filter((u) => !(u === ar.main && (icon || patrol)) && !banned(g, 'threat', u, ctx) && !banned(g, 'thwart', by, ctx, u) && canToll(g, p, schemeTolls(g, p, [u])))
	// "can only remove threat from the scheme with the most threat"
	if (by !== g.players[p].ident || !table(g, area).some((x) => youOf(g, x) === p && rulesOn(g, x, 'thwartMost').length)) return all
	const top = Math.max(...schemes(g, area).map((u) => I(g, u).thr))
	return all.filter((u) => I(g, u).thr === top)
}
export function attackTargets(g: Game, p: number, by = g.players[p].ident): number[] {
	return targetsFor(g, 'enemy', { area: g.players[p].area, player: p, src: by }, true)
}
/** Where a card may go; `uid`: the card, for "Max 1 per ally". */
export function attachTargets(g: Game, p: number, what: string, uid?: number): number[] {
	const c = uid !== undefined ? C(g, uid) : undefined
	const all = attachable(g, p, what).filter((h) => !(c?.t === 'upgrade' && banned(g, 'upgrades', h)) && !(c && banned(g, 'playerCards', h)))
	if (uid === undefined) return all
	const max = parse(C(g, uid)).rules.find((r): r is Extract<Rule, { k: 'max' }> => r.k === 'max' && r.per === 'host')
	return max ? all.filter((h) => attachments(g, h).filter((a) => a.uid !== uid && (max.trait ? traitWords(face(a)).includes(max.trait) : face(a).n === nameOf(g, uid))).length < max.n) : all
}
function attachable(g: Game, p: number, what: string): number[] {
	const area = g.players[p].area
	const w = what.toLowerCase()
	if (/encounter card/.test(w)) return table(g, area).filter((x) => x.owner < 0).map((x) => x.uid)
	if (/minion/.test(w)) return minions(g, area).filter((m) => !(/\bnon-(\[\[)?elite/.test(w) && hasAny(g, m.uid, ['elite']))).map((m) => m.uid)
	if (/enemy/.test(w)) return enemies(g, area)
	if (/villain/.test(w)) return [g.areas[area].villain]
	// "an X-Men ally", "a S.H.I.E.L.D. character": only with the trait
	const bare = (t: string) => t.replace(/\.$/, '')
	const tr = (w.match(/^(?:an? )?(.+?) (?:ally|character)\b/)?.[1].split(' or ') ?? []).map(bare)
	const known = tr.filter((t) => NAMES.traits.has(t) || NAMES.traits.has(`${t}.`))
	const has = (u: number) => !tr.length || known.length < tr.length || traitsOf(g, u).some((t) => tr.includes(bare(t)))
	if (/ally/.test(w)) return allies(g, p).map((a) => a.uid).filter(has)
	if (/character/.test(w)) return [g.players[p].ident, ...allies(g, p).map((a) => a.uid)].filter(has)
	if (/side scheme/.test(w)) return sides(g, area).map((x) => x.uid)
	if (/main scheme/.test(w)) return [g.areas[area].main]
	if (/scheme/.test(w)) return schemes(g, area)
	return [g.players[p].ident]
}

/** Doing a card by hand: how many cards off the top it lets you look at (undefined = search the whole deck). */
export function peekLimit(lines: string[], deck: 'deck' | 'encDeck'): number | undefined {
	const t = lines.join(' ').replace(/<[^>]+>/g, '').toLowerCase()
	const whose = deck === 'deck' ? "(?:your|their|his or her|that player's|each player's)" : 'the encounter'
	if (new RegExp(`search ${whose} deck`).test(t)) return undefined
	const m = t.match(new RegExp(`top (?:(\\w+) )?cards? of ${whose} deck`))
	if (!m) return undefined
	const words = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
	const n = m[1] === undefined ? 1 : words.includes(m[1]) ? words.indexOf(m[1]) : Number(m[1])
	return Number.isFinite(n) ? n : undefined
}
/** Cards you may look through in this pile right now, or null: discard piles always, decks only while you do a card by hand. */
export function pileCards(g: Game, p: number, pile: 'deck' | 'discard' | 'encDeck' | 'encDiscard'): number[] | null {
	const pl = g.players[p]
	const ar = g.areas[pl.area]
	if (pile === 'discard') return [...pl.discard].reverse()
	if (pile === 'encDiscard') return [...ar.encDiscard].reverse()
	const q = g.queue[0]
	if (q?.kind !== 'manual' || q.who !== p) return null
	const all = pile === 'deck' ? pl.deck : ar.encDeck
	const n = peekLimit(q.lines, pile)
	if (n !== undefined) return all.slice(0, Math.max(0, n - (q.took?.[pile] ?? 0)))
	// the whole deck: sorted, so its order stays secret
	return [...all].sort((a, b) => C(g, a).t.localeCompare(C(g, b).t) || C(g, a).n.localeCompare(C(g, b).n) || a - b)
}
/** Done by hand: shuffle each deck you searched (after a look at the top few, only if the card says so). */
function tidyDecks(g: Game, p: number, q: Extract<Prompt, { kind: 'manual' }>) {
	const says = /shuffle/i.test(q.lines.join(' ') + (q.card !== undefined && g.insts[q.card] ? (C(g, q.card).x ?? '') : ''))
	const pl = g.players[p]
	const ar = g.areas[pl.area]
	if (q.took?.deck && (says || peekLimit(q.lines, 'deck') === undefined)) {
		pl.deck = shuffle(g, pl.deck)
		log(g, `${pl.name} shuffles their deck.`, p)
	}
	if (q.took?.encDeck && (says || peekLimit(q.lines, 'encDeck') === undefined)) {
		ar.encDeck = shuffle(g, ar.encDeck)
		log(g, 'The encounter deck is shuffled.', p)
	}
}

/** Table tools: fix anything by hand (like moving tokens on a real table). */
function tool(g: Game, p: number, uid: number, op: string) {
	const x = g.insts[uid]
	if (!x) return
	const n = nameOf(g, uid)
	// a card straight out of a deck: only one you may look at while doing a card by hand
	const from = x.zone === 'deck' || x.zone === 'encDeck' ? x.zone : undefined
	const q = g.queue[0]
	if (from) {
		if (!['hand', 'discard', 'enter', 'reveal'].includes(op) || q?.kind !== 'manual' || !pileCards(g, p, from)?.includes(uid)) throw new Error("you can't take that card now")
		q.took = { ...q.took, [from]: (q.took?.[from] ?? 0) + 1 }
	}
	switch (op) {
		case 'dmg+':
			x.dmg++
			x.hit = undefined
			break
		case 'dmg-':
			x.dmg = Math.max(0, x.dmg - 1)
			break
		case 'thr+':
			x.thr++
			break
		case 'thr-':
			if (x.zone === 'side' && x.thr === 1) removeThreat(g, uid, 1, { area: x.area, player: p, src: uid }, true)
			else x.thr = Math.max(0, x.thr - 1)
			break
		case 'ctr+':
			if (x.zone === 'main') x.ctr++
			else bump(g, uid, 1)
			break
		case 'ctr-':
			if (x.zone === 'main') x.ctr = Math.max(0, x.ctr - 1)
			else bump(g, uid, -1)
			break
		case 'exhaust':
			x.ex = true
			break
		case 'ready':
			x.ex = false
			break
		case 'stun':
			x.stun = x.stun ? 0 : 1
			break
		case 'conf':
			x.conf = x.conf ? 0 : 1
			break
		case 'tough':
			x.tough = x.tough ? 0 : 1
			break
		case 'discard':
			if (from) moveTo(g, uid, x.owner >= 0 ? 'discard' : 'encDiscard')
			else if (x.zone === 'engaged') defeatMinion(g, uid)
			else discard(g, uid)
			break
		case 'enter':
			if (!from && x.zone !== 'discard' && x.zone !== 'encDiscard') break
			if (x.owner >= 0) {
				if (['ally', 'upgrade', 'support', 'player_side_scheme'].includes(face(x).t)) putIntoPlay(g, uid, p)
				break
			}
			moveTo(g, uid, 'dealt')
			x.ctrl = p
			encIntoPlay(g, uid, p)
			break
		case 'deck':
			if (x.zone !== 'discard' || x.owner < 0) break
			moveTo(g, uid, 'deck')
			g.players[x.owner].deck = shuffle(g, g.players[x.owner].deck)
			break
		case 'defeat':
			if (x.zone === 'engaged') defeatMinion(g, uid)
			break
		case 'hand':
			if (x.owner >= 0) moveTo(g, uid, 'hand')
			break
		case 'reveal':
			if (from === 'encDeck' || x.zone === 'encDiscard') {
				moveTo(g, uid, 'dealt')
				x.ctrl = p
			}
			if (x.zone === 'dealt') g.jobs.push({ k: 'reveal', area: x.area, player: x.ctrl, uid, step: 0, fromDeck: false })
			break
	}
	log(g, `(table) ${n}: ${op}`, p)
}

/** A card was played from hand and is in its place. */
function arrived(g: Game, uid: number) {
	tell(g, 'played', uid)
	entered(g, uid)
	tell(g, 'playingAny', uid)
}
const firstPlayer = (g: Game, area: number) => rotate(g.areas[area].players, g.areas[area].first).find((q) => !g.players[q].out)

/** For the UI: what a card in play can do now. */
export function actionsFor(g: Game, p: number, uid: number): { label: string; intent: Intent; why?: string }[] {
	const out: { label: string; intent: Intent; why?: string }[] = []
	const x = g.insts[uid]
	if (!x) return out
	const pl = g.players[p]
	// the top card of a special deck shows the actions that use it
	if (x.zone === 'spDeck') return topSpell(g, p) === uid ? actionsFor(g, p, pl.ident).filter((a) => /(invocation|weather) deck/i.test(a.label)) : out
	const my = canAct(g, p)
	if (x.zone === 'identity' && x.owner === p) {
		if (pl.form === 'hero') {
			out.push({ label: `Attack (${stat(g, uid, 'atk')})`, intent: { t: 'basic', player: p, power: 'attack' }, why: !my ? 'not your turn' : x.ex ? 'exhausted' : cannotBasic(g, uid, 'attack') ? `can't (${cannotBasic(g, uid, 'attack')})` : !canToll(g, p, basicTolls(g, p, uid, 'attack')) ? "can't pay the additional cost" : undefined })
			out.push({ label: `Thwart (${stat(g, uid, 'thw')})`, intent: { t: 'basic', player: p, power: 'thwart' }, why: !my ? 'not your turn' : x.ex ? 'exhausted' : cannotBasic(g, uid, 'thwart') ? `can't (${cannotBasic(g, uid, 'thwart')})` : undefined })
		} else out.push({ label: `Recover (${stat(g, uid, 'rec')})`, intent: { t: 'basic', player: p, power: 'recover' }, why: !my ? 'not your turn' : x.ex ? 'exhausted' : banned(g, 'recover', uid) ? "can't" : undefined })
		const forms = otherForms(g, p)
		for (const to of forms) out.push({ label: `Flip to ${formName(g, p, to).replace(/^.+ \((Giant|Tiny)\)$/, '$1')}`, intent: { t: 'flip', player: p, ...(forms.length > 1 ? { to } : {}) }, why: !my ? 'not your turn' : pl.flippedThisRound ? 'already flipped this round' : cannotFlip(g, p, to) ? `can't (${cannotFlip(g, p, to)})` : !canToll(g, p, flipTolls(g, p)) ? "can't pay the additional cost" : undefined })
	}
	if (x.zone === 'play' && x.ctrl === p && face(x).t === 'ally') {
		out.push({ label: `Attack (${stat(g, uid, 'atk')})${(face(x).ac ?? 0) + enraged(g, uid) ? ` · takes ${(face(x).ac ?? 0) + enraged(g, uid)}` : ''}`, intent: { t: 'ally', player: p, uid, power: 'attack' }, why: !my ? 'not your turn' : x.ex ? 'exhausted' : cannotBasic(g, uid, 'attack') ? `can't (${cannotBasic(g, uid, 'attack')})` : !canToll(g, p, basicTolls(g, p, uid, 'attack')) ? "can't pay the additional cost" : undefined })
		out.push({ label: `Thwart (${stat(g, uid, 'thw')})${face(x).tc ? ` · takes ${face(x).tc}` : ''}`, intent: { t: 'ally', player: p, uid, power: 'thwart' }, why: !my ? 'not your turn' : x.ex ? 'exhausted' : cannotBasic(g, uid, 'thwart') ? `can't (${cannotBasic(g, uid, 'thwart')})` : undefined })
	}
	const off = pl.hand.includes(uid) || asIfInHand(g, p).includes(uid) ? cheaper(g, p) : undefined
	if (off && face(x).t !== 'resource' && costOf(g, p, uid) > 0) {
		const h = discounted(g, p, off.n)
		out.push({ label: `“What could go wrong?” Play for ${costOf(h, p, uid)}, and be dealt 1 encounter card`, intent: { t: 'play', player: p, uid, pay: [], cheaper: true }, why: playProblem(h, p, uid) ?? (my ? undefined : 'not your turn') })
	}
	// encounter cards in play with an Action ("Hero Action: Spend [physical][physical][physical] → discard this card")
	if (x.owner < 0 && ['main', 'side', 'env', 'attached', 'villain', 'engaged'].includes(x.zone) && x.area === pl.area) {
		abilitiesOf(g, uid).forEach((ab, k) => {
			if (ab.timing !== 'action' || (ab.when && !holds(g, uid, ab))) return
			const why = ab.first && firstPlayer(g, pl.area) !== p ? 'first player only' : ab.form && ab.form !== pl.form ? `${ab.form === 'hero' ? 'hero' : 'alter-ego'} form only` : usedUp(g, uid, k, ab) ? 'used' : pinned(g, uid, ab) ? "can't be discarded" : !canPayCost(g, p, uid, ab) ? "can't pay" : !my ? 'not your turn' : undefined
			const label = ab.text.replace(/^([^:]*):\s*/, (_, h) => `${h.replace(/ \(.+\)/, '')}: `)
			out.push({ label, intent: { t: 'ability', player: p, uid, ab: k }, why })
		})
	}
	if (((x.zone === 'play' || x.zone === 'identity') && x.ctrl === p) || (x.zone === 'hand' && x.owner === p)) {
		abilitiesOf(g, uid).forEach((ab, k) => {
			if (!['action', 'resource', 'response', 'interrupt'].includes(ab.timing)) return
			if ((ab.when || x.zone === 'hand') && !(ab.when && holds(g, uid, ab))) return
			if (ab.steps.some((s) => s.k === 'playTop' || s.k === 'playAside')) return // the card itself is among those in hand
			const inPlay = ab.steps.some((s) => s.k === 'cheaper') // chosen on the card you play
			if (momentOf(x.zone === 'identity' ? formCard(g, p) : face(x), ab)) return // the game offers it at its moment
			const why =
				ab.form && ab.form !== pl.form
					? `${ab.form === 'hero' ? 'hero' : 'alter-ego'} form only`
					: usedUp(g, uid, k, ab)
						? 'used'
						: labelOff(g, p, x, ab)
							? "you can't now"
						: ab.only
							? 'pays by itself when you use that ability'
						: inPlay
							? 'tap the card you want to play'
							: !canPayCost(g, p, uid, ab)
								? "can't pay"
								: ab.timing !== 'resource' && !my
									? 'not your turn'
									: undefined
			const label = ab.text.replace(/^([^:]*):\s*/, (_, h) => `${h.replace(/ \(.+\)/, '')}: `)
			out.push({ label, intent: { t: 'ability', player: p, uid, ab: k }, why })
		})
	}
	return out
}

export const isOver = (g: Game) => g.phase === 'over'
