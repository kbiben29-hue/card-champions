// The coach: one suggested move with its reason, for a solo game after the lessons. It never plays anything itself.
// How it thinks: it tries every move on a copy of the table (trial()), looks at what really changed, and takes the first
// thing on a beginner's list that a move takes care of: win, don't lose, minions, threat, new cards, the villain.
// The copy's decks are put in a fixed order first, so the coach never knows more than the player.
import { card } from '../data/data'
import { actionsFor, allies, allyLimit, apply, asIfInHand, attackTargets, canAct, costOf, encTopShown, enemies, engaged, face, handSize, icons, kw, limited, minions, nameOf as printed, otherForms, payFor, playProblem, schemes, sides, stat, threshold, thwartTargets, topShown, type Game, type Intent, type Prompt } from '../engine/engine'

export interface Advice {
	/** The move in a few words, and why. */
	what: string
	why: string
	/** What to send to do it: always allowed. Not there when the coach leaves the choice to the player. */
	intent?: Intent
	/** Cards to ring: the one to use and what to use it on. */
	uids: number[]
	/** The button to ring (`data-act` in Board.tsx). */
	act?: string
	/** Cards to mark first (a mulligan). */
	mark?: number[]
}

// ------------------------------------------------------------------ on or off

const KEY = 'champions.coach'
/** In a normal game it is off until switched on; after a lesson it is on until switched off. */
export function coachOn(lesson = false): boolean {
	try {
		const v = localStorage.getItem(KEY)
		return v === 'on' || (lesson && v !== 'off')
	} catch {
		return lesson
	}
}
export function setCoach(on: boolean) {
	try {
		localStorage.setItem(KEY, on ? 'on' : 'off')
	} catch {}
}

// ------------------------------------------------------------------ reading the table

const inst = (g: Game, u: number) => g.insts[u]
const left = (g: Game, u: number) => stat(g, u, 'hp') - inst(g, u).dmg
/** A facedown card stays a secret: only its back is on the tall. */
const nameOf = (g: Game, u: number) => (inst(g, u).facedown ? (inst(g, u).controlled ? 'a facedown minion' : 'a Drone') : printed(g, u))
const areaOf = (g: Game, p: number) => g.areas[g.players[p].area]
const villains = (g: Game, p: number) => areaOf(g, p).villains ?? [areaOf(g, p).villain]
const s = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const names = (l: string[]) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`)
/** A usual boost card adds 0 to 2. */
const BOOST = 2

/** How much threat still fits on the main scheme. */
const room = (g: Game, p: number) => {
	const t = threshold(g, g.players[p].area)
	return t > 0 ? t - inst(g, areaOf(g, p).main).thr : Infinity
}
/** Threat the next villain phase adds by itself (step 1 of stepVillainPhase() in engine.ts). */
export const comingThreat = (g: Game, p: number) => {
	const ar = areaOf(g, p)
	const m = inst(g, ar.main)
	const c = face(m)
	return (c.esc ?? 0) * (c.fl?.includes('escF') ? 1 : ar.players.filter((q) => !g.players[q].out).length || 1) + m.ctr + icons(g, ar.id, 'acc')
}
/** … and what the enemies may add if this player ends the turn in alter-ego form. */
const schemed = (g: Game, p: number) => {
	const v = areaOf(g, p).villain
	return (inst(g, v).conf ? 0 : stat(g, v, 'sch') + BOOST) + engaged(g, p).reduce((n, m) => n + (m.conf ? 0 : stat(g, m.uid, 'sch')), 0)
}
/** The most that usually hits a hero who doesn't defend. */
const incoming = (g: Game, p: number) => {
	const v = areaOf(g, p).villain
	const hits = [inst(g, v).stun ? 0 : stat(g, v, 'atk') + BOOST, ...engaged(g, p).map((m) => (m.stun ? 0 : stat(g, m.uid, 'atk')))]
	// a tough card stops the first one
	return hits.slice(inst(g, g.players[p].ident).tough ? 1 : 0).reduce((a, b) => a + b, 0)
}
const lastScheme = (g: Game, p: number) => areaOf(g, p).mStage + 1 >= areaOf(g, p).schemeSeq.length
const lastVillain = (g: Game, p: number) => villains(g, p).length === 1 && !areaOf(g, p).villainDeck?.length && areaOf(g, p).vStage + 1 >= areaOf(g, p).villainSeq.length

/** How good the table looks for this player. Only used to compare what two answers lead to. */
function worth(g: Game, p: number): number {
	if (g.phase === 'over') return g.winner === 'heroes' ? 1e6 : -1e6
	const pl = g.players[p]
	const ar = areaOf(g, p)
	if (pl.out) return -1e5
	const me = inst(g, pl.ident)
	const hp = left(g, me.uid)
	const r = room(g, p)
	let n = hp + Math.min(hp, 5) + (me.tough ? 3 : 0) - (me.stun ? 2 : 0) - (me.conf ? 2 : 0) - (me.ex ? 1.5 : 0) + pl.hand.length
	for (const a of allies(g, p)) n += 2 + left(g, a.uid) - (a.ex ? 1 : 0)
	for (const x of Object.values(g.insts)) {
		if (x.zone === 'play' && x.ctrl === p && face(x).t !== 'ally') n += 1 + (face(x).cost ?? 0) + Math.min(3, x.ctr) * 0.3 - (x.ex ? 0.5 : 0)
		if (x.zone === 'attached' && x.area === ar.id) n -= 2
		if (x.zone === 'dealt' && x.ctrl === p) n -= 3
	}
	n += ar.vStage * 100 + (ar.routed?.length ?? 0) * 100 - ar.mStage * 30
	for (const v of villains(g, p)) if (inst(g, v)) n += (inst(g, v).stun ? 3 : 0) + (inst(g, v).conf ? 2.5 : 0) - (inst(g, v).tough ? 2 : 0) - left(g, v) * 1.1
	for (const m of minions(g, ar.id)) n -= 2 + stat(g, m.uid, 'atk') + left(g, m.uid) * 0.8 + (m.tough ? 1 : 0) - (m.stun ? 1 : 0)
	n -= inst(g, ar.main).thr * 1.3 + (r < 4 ? (4 - r) * 2 : 0)
	for (const x of sides(g, ar.id)) if (x.owner < 0) n -= 3 + x.thr
	return n
}

// ------------------------------------------------------------------ trying a move

/** The same table with every hidden card in a fixed order, so nothing unseen can change the advice. */
function unseen(g: Game): Game {
	const flat = (l: number[], up?: number) => {
		const rest = l.filter((u) => u !== up).sort((a, b) => inst(g, a).code.localeCompare(inst(g, b).code) || a - b)
		return up === undefined ? rest : [up, ...rest]
	}
	return { ...g, log: [], rng: 1, players: g.players.map((pl) => ({ ...pl, deck: flat(pl.deck, topShown(g, pl.id)) })), areas: g.areas.map((a) => ({ ...a, encDeck: flat(a.encDeck, encTopShown(g, a.id)) })) }
}
const tryIt = (g: Game, it: Intent): Game | null => {
	try {
		return apply(g, it)
	} catch {
		return null
	}
}
/** What a question can be answered with. */
function answers(g: Game, q: Prompt): Intent[] {
	const a = (value: number | null): Intent => ({ t: 'answer', player: q.who, value })
	switch (q.kind) {
		case 'target':
		case 'searchPick':
			return [...q.options.slice(0, 12).map(a), ...(q.skip === true ? [a(null)] : [])]
		case 'choose':
			return q.options.map((_, k) => a(k))
		case 'window':
			return [...q.options.map((_, k) => a(k)), a(null)]
		case 'defend':
			return [...q.options.map(a), ...(q.must ? [] : [a(null)])]
		case 'allyLimit':
			return (q.options ?? limited(g, q.who)).map(a)
		default:
			return []
	}
}
/** Answers what a tried move asks, each time with what looks best. Null when part of it has to be done by hand. */
function settle(g: Game | null, p: number): Game | null {
	for (let n = 0; g && n < 6 && g.queue[0]; n++) {
		const here: Game = g
		const q = here.queue[0]
		if (q.kind === 'manual' || q.who !== p) return null
		const all = answers(here, q).map((it) => tryIt(here, it)).filter((x): x is Game => !!x)
		if (!all.length) return null
		g = all.reduce((a, b) => (worth(b, p) > worth(a, p) ? b : a))
	}
	return g && !g.queue[0] ? g : null
}

interface Move {
	it: Intent
	uids: number[]
	act?: string
	what: string
	/** The table after it. */
	to: Game
	/** What it does. */
	hurt: number
	villain: number
	beaten: number[]
	main: number
	side: number
	cleared: number[]
	heal: number
	gain: number
	drawn: number
}

function trial(g: Game, p: number, m: Pick<Move, 'it' | 'uids' | 'act' | 'what'>): Move | null {
	const to = settle(tryIt(g, m.it), p)
	if (!to) return null
	const ar = areaOf(g, p)
	const over = to.phase === 'over' && to.winner === 'heroes'
	const sameStage = to.areas[ar.id].vStage === ar.vStage && !over
	const villain = villains(g, p).reduce((n, v) => n + (sameStage && inst(to, v) ? Math.max(0, inst(to, v).dmg - inst(g, v).dmg) : left(g, v)), 0)
	const before = minions(g, ar.id)
	const beaten = before.filter((x) => inst(to, x.uid).zone !== 'engaged').map((x) => x.uid)
	const hurt = before.reduce((n, x) => n + (beaten.includes(x.uid) ? left(g, x.uid) : Math.max(0, inst(to, x.uid).dmg - x.dmg)), 0)
	const was = sides(g, ar.id).filter((x) => x.owner < 0)
	const cleared = was.filter((x) => inst(to, x.uid).zone !== 'side').map((x) => x.uid)
	// an attack card: say on whom (the question that comes next gets the same answer)
	const card0 = m.it.t === 'play' && face(inst(g, m.it.uid)).t === 'event'
	const on = !card0 ? undefined : villain && !hurt && villains(g, p).length === 1 ? ar.villain : !villain && hurt ? before.filter((x) => beaten.includes(x.uid) || inst(to, x.uid).dmg > x.dmg).map((x) => x.uid) : undefined
	const target = Array.isArray(on) ? (on.length === 1 ? on[0] : undefined) : on
	return {
		...m,
		...(target === undefined ? {} : { what: `${m.what} on ${nameOf(g, target)}`, uids: [...m.uids, target] }),
		to,
		villain,
		beaten,
		hurt,
		main: inst(g, ar.main).thr - inst(to, ar.main).thr,
		side: was.reduce((n, x) => n + (cleared.includes(x.uid) ? x.thr : x.thr - inst(to, x.uid).thr), 0),
		cleared,
		heal: inst(g, g.players[p].ident).dmg - inst(to, to.players[p].ident).dmg,
		gain: worth(to, p) - worth(g, p),
		drawn: m.it.t === 'ability' ? to.players[p].hand.length - g.players[p].hand.length : 0,
	}
}

/** Everything this player can do now, but for changing form and ending the turn. */
function moves(g: Game, p: number): Move[] {
	const pl = g.players[p]
	const out: Pick<Move, 'it' | 'uids' | 'act' | 'what'>[] = []
	const power = (by: number, mode: 'attack' | 'thwart') => {
		const own = by === pl.ident
		for (const target of mode === 'attack' ? attackTargets(g, p, by) : thwartTargets(g, p, by))
			out.push({
				it: own ? { t: 'basic', player: p, power: mode, target } : { t: 'ally', player: p, uid: by, power: mode, target },
				uids: own ? [target] : [by, target],
				act: own ? mode : undefined,
				what: own ? `${mode === 'attack' ? 'Attack' : 'Thwart'} ${nameOf(g, target)}` : `${mode === 'attack' ? 'Attack' : 'Thwart'} ${nameOf(g, target)} with ${nameOf(g, by)}`,
			})
	}
	for (const u of [pl.ident, ...allies(g, p).map((a) => a.uid)])
		for (const a of actionsFor(g, p, u)) if (!a.why && (a.intent.t === 'basic' || a.intent.t === 'ally') && a.intent.power !== 'recover') power(u, a.intent.power as 'attack' | 'thwart')
	const seen = new Set<string>()
	for (const u of [...pl.hand, ...asIfInHand(g, p)]) {
		const c = face(inst(g, u))
		if (seen.has(c.c) || playProblem(g, p, u)) continue
		seen.add(c.c)
		// a fourth ally only pushes another one out
		if (c.t === 'ally' && limited(g, p).length >= allyLimit(g, p)) continue
		out.push({ it: { t: 'play', player: p, uid: u, pay: [] }, uids: [u], what: `Play ${c.n}` })
	}
	const table = Object.values(g.insts).filter((x) => x.uid === pl.ident || (x.zone === 'play' && x.ctrl === p) || (x.owner < 0 && ['main', 'side', 'env', 'attached', 'villain', 'engaged'].includes(x.zone) && x.area === pl.area))
	// only actions: an interrupt or a response is offered by the game at its own moment
	for (const x of table)
		for (const a of actionsFor(g, p, x.uid))
			if (!a.why && a.intent.t === 'ability' && /^[^:]*\baction\b[^:]*:/i.test(a.label)) out.push({ it: a.intent, uids: [x.uid], what: `Use ${nameOf(g, x.uid)}` })
	return out.map((m) => trial(g, p, m)).filter((m): m is Move => !!m)
}

// ------------------------------------------------------------------ choosing one

const best = (l: Move[], by: (m: Move) => number): Move | undefined => l.reduce<Move | undefined>((a, b) => (!a || by(b) > by(a) ? b : a), undefined)
/** A basic power costs no cards, so for the same result it comes first. */
const free = (m: Move) => (m.it.t === 'play' ? 0 : 0.5)
const advise = (m: Move, why: string): Advice => ({ what: m.what, why, intent: m.it, uids: m.uids, act: m.act })

/** What a move does, in plain words. */
function effects(g: Game, m: Move): string {
	const l: string[] = []
	const p = m.it.player
	if (m.beaten.length) l.push(`defeats ${names(m.beaten.map((u) => nameOf(g, u)))}`)
	else if (m.hurt) l.push(`deals ${m.hurt} damage to ${engaged(g, p).length === 1 ? nameOf(g, engaged(g, p)[0].uid) : 'your minions'}`)
	if (m.villain) l.push(`deals ${m.villain} damage to ${nameOf(g, areaOf(g, p).villain)}`)
	if (m.main > 0) l.push(`takes ${m.main} threat off the main scheme`)
	if (m.cleared.length) l.push(`clears ${names(m.cleared.map((u) => nameOf(g, u)))}`)
	else if (m.side > 0) l.push(`takes ${m.side} threat off a side scheme`)
	if (m.heal > 0) l.push(`heals ${m.heal}`)
	if (m.drawn > 0) l.push(`gets you ${s(m.drawn, 'more card')}`)
	return l.length ? `It ${names(l)}.` : ''
}

function turn(g0: Game, p: number): Advice {
	const g = unseen(g0)
	const pl = g.players[p]
	const ar = areaOf(g, p)
	const me = inst(g, pl.ident)
	const V = nameOf(g, ar.villain)
	const hero = pl.form === 'hero'
	const hp = left(g, me.uid)
	const r = room(g, p)
	const soon = comingThreat(g, p)
	const scheming = schemed(g, p)
	const risk = incoming(g, p)
	// stunned, an attack does nothing: never spend cards or an ability on that (confused: a thwart)
	const wasted = (m: Move) => m.it.t !== 'basic' && m.it.t !== 'ally' && ((me.stun && inst(m.to, me.uid).stun < me.stun) || (me.conf && inst(m.to, me.uid).conf < me.conf)) && !m.villain && !m.hurt && m.main <= 0 && m.side <= 0
	const all = moves(g, p).filter((m) => (m.to.phase !== 'over' || m.to.winner === 'heroes') && !wasted(m))
	const lose = lastScheme(g, p) ? 'you lose the game' : 'the villain’s plan moves on to its next stage'
	const fits = `The main scheme has room for only ${r} more threat`

	// changing form
	const flips = actionsFor(g, p, pl.ident).filter((a) => a.intent.t === 'flip' && !a.why)
	const sidesOf = otherForms(g, p)
	const flip = flips.find((a) => hero ? (a.intent as { to?: string }).to === pl.alter || sidesOf.length === 1 : true)
	const flipTo = (why: string): Advice | undefined => {
		const to = flip && tryIt(g, flip.intent)
		if (!flip || !to || to.players[p].form === pl.form) return
		return { what: `Change to ${card(hero ? pl.alter : ((flip.intent as { to?: string }).to ?? pl.hero)).n}`, why, intent: flip.intent, uids: [], act: 'flip' }
	}
	const rec = actionsFor(g, p, pl.ident).find((a) => a.intent.t === 'basic' && a.intent.power === 'recover' && !a.why)
	const recover = (why: string): Advice | undefined => (rec && me.dmg > 0 ? { what: 'Recover', why, intent: rec.intent, uids: [], act: 'recover' } : undefined)
	/** Resting is safe when the plan isn't finished by it. */
	const restSafe = r > soon + scheming
	const max = stat(g, me.uid, 'hp')
	const hurt = hp <= risk + 1 || hp * 5 <= max * 3
	const heals = `It heals ${Math.min(me.dmg, hero ? 0 : stat(g, me.uid, 'rec'))}.`
	const full = threshold(g, ar.id)

	// 1. win
	const win = best(all.filter((m) => m.to.phase === 'over'), free)
	if (win) return advise(win, `This finishes ${V}, and you win!`)
	if (lastVillain(g, p)) {
		// each fighter once, and the best card
		const by = new Map<string, Move>()
		for (const m of all.filter((x) => x.villain > 0)) {
			const key = m.it.t === 'play' ? 'card' : m.it.t === 'ally' ? `a${m.it.uid}` : m.it.t
			if (m.villain > (by.get(key)?.villain ?? 0)) by.set(key, m)
		}
		const hits = [...by.values()]
		if (hits.length > 1 && hits.reduce((n, m) => n + m.villain, 0) >= left(g, ar.villain)) {
			const m = best(hits, (x) => x.villain + (x.it.t === 'play' ? 100 : 0))! // the card first, while it can be paid
			return advise(m, `${V} has ${s(left(g, ar.villain), 'hit point')} left, and together your attacks can win the fight this turn.`)
		}
	}

	// 2. don't lose to the main scheme
	const inDanger = hero ? r <= soon : r <= soon + scheming
	if (inDanger) {
		if (!hero && r > soon) {
			const h = hurt && recover(`${heals} Rest first: you have to change to hero form this turn, because ${fits[0].toLowerCase()}${fits.slice(1)}.`)
			if (h) return h
			const f = flipTo(`${fits}. Against a hero the villain attacks instead of adding threat.`)
			if (f) return f
		}
		const m = best(all.filter((x) => x.main > 0), (x) => Math.min(x.main, soon + 3) + free(x))
		if (m) return advise(m, `${fits}, and at least ${soon} more will be added at the end of the turn. When it is full, ${lose}!`)
		const c = best(all.filter((x) => x.side > 0), (x) => x.side + x.cleared.length * 3 + free(x))
		if (c && icons(g, ar.id, 'cri')) return advise(c, `${fits}, and a crisis keeps you off it. Clear the side scheme with the crisis first.`)
		const f = !hero && flipTo(`${fits}. As a hero you can thwart it.`)
		if (f) return f
	}

	// 3. don't run out of hit points
	const danger = `You have ${s(hp, 'hit point')} left, and up to ${risk} damage may come.`
	if (hero && hp <= risk) {
		const h = best(all.filter((x) => x.heal > 0 && left(x.to, me.uid) > risk), (x) => x.heal)
		if (h) return advise(h, `${danger} ${effects(g, h)}`)
	}
	if (hero && hurt && !restSafe && flip) {
		const m = best(all.filter((x) => x.main > 0), (x) => Math.min(x.main, full - r) + free(x))
		if (m) return advise(m, `You are hurt, but the main scheme is too full to rest in alter-ego form. Make some room first. ${effects(g, m)}`)
	}
	if (!hero && hurt && (restSafe || flip)) {
		const h = recover(`${heals} ${flip ? 'You are badly hurt, so rest before anything else.' : 'You can’t change form again this turn, so use it to rest.'}`)
		if (h) return h
	}
	/** An ally's last hit point is better kept for a block. */
	const spent = (m: Move) => m.it.t === 'ally' && inst(m.to, m.it.uid).zone !== 'play'

	// 4. minions
	/** A big card on a small minion: the villain deserves that one. */
	const tooMuch = (m: Move) => m.it.t === 'play' && costOf(g, p, m.uids[0]) >= 3 && m.hurt <= 4 && !m.villain && face(inst(g, m.uids[0])).t === 'event'
	const foes = engaged(g, p)
	if (foes.length) {
		const m = best(all.filter((x) => x.beaten.length && !tooMuch(x)), (x) => x.beaten.length * 2 + free(x) + (x.it.t === 'ally' ? 0.3 : 0) - (spent(x) ? 1 : 0))
		if (m) return advise(m, `This defeats ${names(m.beaten.map((u) => nameOf(g, u)))}. ${m.beaten.length > 1 ? 'They' : 'It'} would act against you every round.`)
		const guards = foes.filter((x) => kw(g, x.uid, 'guard'))
		const c = best(all.filter((x) => x.hurt > 0 && !x.villain && !spent(x)), (x) => x.hurt + free(x))
		if (c && guards.length) return advise(c, `${nameOf(g, guards[0].uid)} guards ${V}: you can’t attack ${V} until the guard is gone.`)
		if (c && c.hurt * 2 >= Math.min(...foes.map((x) => left(g, x.uid)))) return advise(c, `${effects(g, c)} A minion acts against you every round, so wear it down early.`)
	}

	// 5. threat
	const bad = sides(g, ar.id).filter((x) => x.owner < 0)
	if (bad.length) {
		const m = best(all.filter((x) => x.cleared.length && !spent(x)), (x) => x.cleared.length * 2 + free(x))
		if (m) return advise(m, `It clears ${names(m.cleared.map((u) => nameOf(g, u)))}, and that trouble is over.`)
	}
	if (r !== Infinity && (r <= soon * 2 + 2 || (full - r) * 2 >= full)) {
		const m = best(all.filter((x) => x.main > 0 && !spent(x)), (x) => Math.min(x.main, full - r) + free(x))
		if (m) return advise(m, `The main scheme is at ${full - r} of ${full}, and ${soon} more ${soon === 1 ? 'comes' : 'come'} every round. ${effects(g, m)}`)
	}
	if (bad.length) {
		const m = best(all.filter((x) => x.side > 0 && !spent(x) && x.it.t !== 'play'), (x) => x.side)
		const marks = (['cri', 'haz', 'acc'] as const).some((k) => bad.some((x) => face(x).ic?.[k]))
		if (m && marks) return advise(m, `${effects(g, m)} A side scheme makes every round harder until it is cleared.`)
	}

	// 6. cards, weighed against the cards that pay for them
	const value = (m: Move): number => {
		const c = face(inst(g, m.uids[0]))
		const now = m.villain * 1.1 + m.hurt + m.beaten.length * 2 + m.main * 1.2 + m.side + m.cleared.length * 2 + Math.max(0, m.heal) * 0.8
		if (c.t === 'ally') return now + 4 + Math.max(stat(m.to, m.uids[0], 'atk'), stat(m.to, m.uids[0], 'thw')) * Math.min(2, stat(m.to, m.uids[0], 'hp'))
		if (c.t === 'event') return now || Math.max(0, m.gain + (c.cost ?? 0)) 
		return now + (c.cost ?? 0) * 1 + 1.5 - g.round * 0.15
	}
	const cards = new Map(all.filter((m) => m.it.t === 'play').map((m) => [m.uids[0], value(m)]))
	const net = (m: Move) => (cards.get(m.uids[0]) ?? 0) - (payFor(g, p, m.uids[0]) ?? []).reduce((n, u) => n + (pl.hand.includes(u) ? (cards.get(u) ?? 0.5) : 0), 0) * 0.6
	// 7. the villain
	const isNew = (m: Move) => m.it.t === 'play' && ['ally', 'upgrade', 'support', 'player_side_scheme'].includes(face(inst(g, m.it.uid)).t)
	const grow = () => {
		const a = best(all.filter((x) => x.it.t === 'ability' && x.gain >= 0.8), (x) => x.gain)
		if (a) return advise(a, effects(g, a) || 'You can use it now, and it leaves you better off.')
		const m = best(all.filter((x) => x.it.t === 'play' && net(x) > 0), net)
		if (!m) return
		if (!isNew(m)) return advise(m, effects(g, m) || 'It leaves you better off.')
		const c = face(inst(g, m.uids[0]))
		return advise(m, c.t === 'ally' ? 'An ally fights, thwarts or blocks for you from this turn on.' : 'It stays on the table and helps you for the rest of the game. You draw new cards after your turn anyway.')
	}
	const strike = () => {
		const shake = hero && me.stun && all.find((x) => x.it.t === 'basic' && x.it.power === 'attack' && !inst(x.to, me.uid).stun)
		if (shake) return advise({ ...shake, what: 'Use up your stun' }, 'You are stunned. Your attack button costs no cards, so spend the stun on that: the attack does nothing, but the next one counts.')
		const clear = hero && me.conf && all.find((x) => x.it.t === 'basic' && x.it.power === 'thwart' && !inst(x.to, me.uid).conf)
		if (clear && !all.some((x) => x.it.t === 'basic' && x.villain > 0)) return advise({ ...clear, what: 'Use up your confusion' }, 'You are confused. Your thwart button costs no cards, so spend the confusion on that.')
		const V0 = inst(g, ar.villain)
		const pop = V0.tough ? best(all.filter((x) => (x.it.t === 'basic' || x.it.t === 'ally') && !spent(x) && inst(x.to, ar.villain).tough < V0.tough), (x) => (x.it.t === 'ally' ? 1 : 0)) : undefined
		if (pop) return advise(pop, `${V} is tough: that stops one hit, however big. Use it up with a small one.`)
		const m = best(all.filter((x) => x.villain > 0 && !spent(x) && !isNew(x)), (x) => x.villain + (x.it.t === 'play' ? 0 : 50))
		if (m) return advise(m, `${effects(g, m)} Nothing more urgent is waiting, so go for ${V}.`)
	}
	if (!hero && !pl.flippedThisRound) {
		const a = best(all.filter((x) => x.it.t === 'ability' && x.gain >= 0.8), (x) => x.gain)
		if (a) return advise(a, effects(g, a) || 'You can use it now, and it leaves you better off.')
		if (hp > risk + 1 || (me.ex ? !restSafe : false)) {
			const f = flipTo(`Only a hero can attack and thwart, and ${V} attacks a hero instead of adding threat.`)
			if (f) return f
		}
	}
	const next = grow() ?? strike()
	if (next) return next
	// thwarting is better than nothing
	const thw = best(all.filter((x) => (x.main > 0 || x.side > 0) && !spent(x)), (x) => x.main + x.side + free(x))
	if (thw) return advise(thw, `${effects(g, thw)} Every bit of room helps.`)
	const any = best(all.filter((x) => x.gain >= 1 && !spent(x) && !isNew(x)), (x) => x.gain)
	if (any) return advise(any, effects(g, any) || 'It leaves you better off.')
	// done fighting: out of danger while the plan has room
	if (hero && restSafe && (hp <= risk + 1 || me.dmg * 3 >= max)) {
		const f = flipTo(`${hp <= risk ? danger : 'You are done fighting, and you are hurt.'} In alter-ego form the villain adds threat and doesn’t attack you, and next turn you can rest.`)
		if (f) return f
	}
	const h = !hero && recover(heals)
	if (h) return h
	const V0 = inst(g, ar.villain)
	const then = hero ? `Next ${V} attacks${V0.stun ? ', but is stunned' : ', and your hero is ready again to defend'}.` : `Next ${V} adds threat to the main scheme${V0.conf ? ', but is confused' : ''}.`
	return { what: 'End your turn', why: `${then} First tap cards you don’t want to keep, then you draw up to ${handSize(g, p)}.`, intent: { t: 'endTurn', player: p }, uids: [], act: 'end' }
}

// ------------------------------------------------------------------ questions

function question(g0: Game, p: number, q: Prompt): Advice | null {
	const g = unseen(g0)
	const pl = g.players[p]
	const answer = (value: number | null): Intent => ({ t: 'answer', player: p, value })
	const open = (why: string): Advice => ({ what: 'Your call', why, uids: [] })
	switch (q.kind) {
		case 'mulligan': {
			// what can't be paid for soon: keep at most one
			const big = pl.hand.filter((u) => (face(inst(g, u)).cost ?? 0) >= 4).sort((a, b) => (face(inst(g, b)).cost ?? 0) - (face(inst(g, a)).cost ?? 0)).slice(1)
			if (!big.length) return { what: 'Keep this hand', why: 'You can pay for most of these cards. What you don’t play pays for the rest.', intent: { t: 'mulligan', player: p, cards: [] }, uids: [] }
			return { what: `Put back ${names(big.map((u) => nameOf(g, u)))}`, why: 'Cards that cost 4 or more are hard to pay for in your first turns. One is enough.', intent: { t: 'mulligan', player: p, cards: big }, uids: big, mark: big }
		}
		case 'defend': {
			const foe = inst(g, q.attacker)
			if (!foe) return null
			const F = nameOf(g, q.attacker)
			const me = pl.ident
			const hp = left(g, me)
			const atk = stat(g, q.attacker, 'atk')
			const most = atk + BOOST
			const hit = `${F} hits for ${atk}, and a boost card often adds up to ${BOOST}.`
			const pals = q.options.filter((u) => u !== me && inst(g, u).zone === 'play').sort((a, b) => left(g, a) - left(g, b) || (face(inst(g, a)).cost ?? 0) - (face(inst(g, b)).cost ?? 0))
			const pal = kw(g, q.attacker, 'overkill') ? undefined : pals[0]
			const self = q.options.includes(me)
			const block = (u: number, why: string): Advice => ({ what: `Block with ${nameOf(g, u)}`, why, intent: answer(u), uids: [u] })
			const defend = (why: string): Advice => ({ what: `Defend with ${nameOf(g, me)}`, why, intent: answer(me), uids: [me] })
			if (!q.must && inst(g, me).tough) return { what: 'Don’t defend', why: 'Your tough card stops this hit for you.', intent: answer(null), uids: [] }
			if (pal !== undefined && hp <= most + 2) return block(pal, `${hit} You have ${hp} left. An ally who blocks takes it all for you.`)
			if (self && hp <= most) return defend(`${hit} You have ${hp} left. Defending takes ${stat(g, me, 'def')} off.`)
			if (pal !== undefined && left(g, pal) === 1 && most >= 3) return block(pal, `${hit} ${nameOf(g, pal)} has only 1 hit point left, and a block is a good last deed.`)
			if (!q.must) return { what: 'Don’t defend', why: `${hit} You have ${hp}, so you can take it, and ${self ? 'your hero stays ready for your next turn' : 'your allies stay ready'}.`, intent: answer(null), uids: [] }
			return self ? defend('Somebody has to defend this time.') : pals.length ? block(pals[0], 'Somebody has to defend this time.') : null
		}
		case 'allyLimit': {
			const l = [...(q.options ?? limited(g, p))].sort((a, b) => left(g, a) - left(g, b) || (face(inst(g, a)).cost ?? 0) - (face(inst(g, b)).cost ?? 0))
			if (!l.length) return null
			if (face(inst(g, l[0])).t !== 'ally') return open('You have one too many of these. Keep the ones you use most.')
			return { what: `Let ${nameOf(g, l[0])} go`, why: 'This one has the least left to give.', intent: answer(l[0]), uids: [l[0]] }
		}
		case 'target':
		case 'choose':
		case 'window':
		case 'searchPick': {
			const tried = answers(g, q)
				.map((it) => ({ it, to: settle(tryIt(g, it), p) }))
				.filter((x): x is { it: Intent; to: Game } => !!x.to)
				.map((x) => ({ ...x, n: worth(x.to, p) }))
				.sort((a, b) => b.n - a.n)
			const [a, b] = tried
			// part of it is done by hand, or it makes no real difference that can be seen
			if (!a || tried.length < answers(g, q).length || (b && a.n - b.n < 0.5)) return open(q.kind === 'searchPick' ? 'Take the card that helps with what is on the table now.' : 'No answer is clearly better here. Read them, and pick the one you like.')
			const v = (a.it as { value: number | null }).value
			if (v === null) return { what: q.kind === 'window' ? 'Say no this time' : 'Stop here', why: 'It costs more than it brings right now.', intent: a.it, uids: [] }
			if (q.kind === 'window' || q.kind === 'choose') {
				const label = q.kind === 'window' ? q.options[v].label : q.options[v]
				const u = q.kind === 'window' ? q.options[v].uid : undefined
				const what = u !== undefined && inst(g, u) ? `Use ${nameOf(g, u)}` : `Pick “${label.length > 60 ? `${label.slice(0, 57).trim()}…` : label}”`
				return { what, why: a.n <= -1e5 ? 'Nothing here can save you, but try it.' : 'It leaves you better off than the other answer.', intent: a.it, uids: u !== undefined ? [u] : [] }
			}
			return { what: `Pick ${nameOf(g, v)}`, why: enemies(g, pl.area).includes(v) ? 'It does the most good there.' : schemes(g, pl.area).includes(v) ? 'That scheme is the bigger problem.' : 'It helps you the most.', intent: a.it, uids: [v] }
		}
		default:
			return null
	}
}

/** The coach's advice for this player right now: null when it isn't up to them, or has to be done by hand. */
export function adviceFor(g: Game, p: number): Advice | null {
	if (g.phase === 'over' || g.mode !== 'coop' || !g.players[p] || g.players[p].out) return null
	const q = g.queue[0]
	if (q) return q.who === p ? question(g, p, q) : null
	return canAct(g, p) ? turn(g, p) : null
}
