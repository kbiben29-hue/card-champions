// Plays the tutorial's stacked games through the engine, the way the lesson asks and the ways a beginner might wander off.
import assert from 'node:assert/strict'
import test from 'node:test'
import { card, scenarioById } from '../data/data'
import { allyLimit, apply, attackTargets, handSize, payFor, stat, threshold, thwartTargets, type Game, type Intent } from '../engine/engine'
import { CHAPTERS, doneFrom, lessonAt, placeFrom, placeKey, practiceGame, stepBefore } from './chapters'
import { ALLIES, ALLIES_HAND } from './allies'
import { AROUND_APP, AROUND_HAND } from './aroundApp'
import { CARD_KINDS, KINDS_HAND } from './cardKinds'
import { CHANGE_FORM, HAND } from './changeForm'
import { FIRST_HAND, FIRST_TURN, type LessonStep } from './lesson'
import { SIDE_TROUBLE, TROUBLE_HAND } from './sideTrouble'
import { STATUSES, STATUS_HAND } from './statuses'
import { SURPRISE_HAND, SURPRISES } from './surprises'
import { VILLAIN_TURN } from './villainTurn'
import { LAST_HAND, WIN_LOSE } from './winLose'

const UI = { aiming: false, ending: false }
const ENDING = { ...UI, ending: true }
const at = (key: string) => FIRST_TURN.findIndex((s) => s.key === key)
const keep = (g: Game, cards: number[] = []) => apply(g, { t: 'mulligan', player: 0, cards })

const inHand = (g: Game, code: string) => g.players[0].hand.find((u) => g.insts[u].code === code)!
/** What the player does at each step that waits for him. */
const MOVES: Record<string, (g: Game) => Intent> = {
	keep: () => ({ t: 'mulligan', player: 0, cards: [] }),
	ready: () => ({ t: 'flip', player: 0 }),
	kick: (g) => ({ t: 'play', player: 0, uid: inHand(g, '01005'), pay: [] }),
	thwart: (g) => ({ t: 'basic', player: 0, power: 'thwart', target: g.areas[0].main }),
	swap: (g) => ({ t: 'endTurn', player: 0, discard: [inHand(g, '01007')] }),
}
const play = (g: Game, ...keys: string[]) => keys.reduce((x, k) => apply(x, MOVES[k](x)), g)

/** Follows a chapter to its last step. `end` only opens the end of the turn if the chapter has a `swap` step after it. */
function follow(see: (key: string, g: Game) => void = () => {}, chapter = CHAPTERS[0], moves = MOVES) {
	const steps: LessonStep[] = chapter.steps
	let g = practiceGame(chapter)
	let k = 0
	let ui = UI
	const shown: string[] = []
	for (let n = 0; n < 60; n++) {
		k = lessonAt(steps, g, k, ui)
		const s = steps[k]
		shown.push(s.key)
		see(s.key, g)
		const t = s.target?.(g)
		assert.notEqual(t, null, `${s.key} points at nothing`)
		const u = t?.match(/data-uid="(\d+)"/)?.[1]
		if (u) assert.ok(g.insts[Number(u)], `${s.key}: its card is on the table`)
		if (t?.includes('.tray')) assert.ok(g.queue[0], `${s.key}: a question is open`)
		if (k === steps.length - 1) return { g, shown }
		if (s.next) k++
		else if (s.key === 'end' && !moves.end) ui = ENDING
		else if (moves[s.key]) g = apply(g, moves[s.key](g))
		else assert.fail(`${s.key}: nobody told the test what to do`)
	}
	assert.fail(`stuck on ${steps[k]?.key}`)
}

test('chapters: keys are unique, and none is the word for "finished"', () => {
	assert.equal(new Set(CHAPTERS.map((c) => c.key)).size, CHAPTERS.length)
	for (const c of CHAPTERS) {
		const keys = c.steps.map((s) => s.key)
		assert.equal(new Set(keys).size, keys.length)
		assert.ok(!keys.includes('over'))
		assert.ok(c.steps.at(-1)!.next, `${c.key} ends on an explanation`)
		assert.deepEqual(practiceGame(c), practiceGame(c), `${c.key} always starts the same`)
	}
})

test('chapter 1: every step comes, in order', () => {
	assert.deepEqual(follow().shown, FIRST_TURN.map((s) => s.key))
})

test('chapter 1: what each step says is true', () => {
	const { g } = follow((key, g) => {
		const p = g.players[0]
		const ar = g.areas[0]
		if (key === 'villain') {
			assert.equal(stat(g, ar.villain, 'hp'), 14)
			assert.equal(g.insts[ar.villain].dmg, 0)
			assert.equal(ar.villainSeq.length, 2)
			assert.ok(card(ar.villainSeq[1]).hp! > 14)
		}
		if (key === 'scheme') {
			assert.equal(threshold(g, 0), 7)
			assert.equal(g.insts[ar.main].thr, 1)
			assert.equal(scenarioById('rhino')!.schemes.length, 1) // completing it loses the game
			assert.ok(card(g.insts[ar.main].code).esc! > 0)
		}
		if (key === 'identity') {
			assert.equal(p.form, 'alter')
			assert.equal(stat(g, p.ident, 'hp'), 10)
		}
		if (key === 'hand') {
			assert.deepEqual(p.hand.map((u) => g.insts[u].code), FIRST_HAND)
			assert.equal(p.hand.length, 6)
			assert.equal(handSize(g, 0), 6)
			assert.ok(p.hand.every((u) => g.insts[u].zone === 'hand') && p.deck.every((u) => g.insts[u].zone === 'deck'))
			assert.equal(p.hand.length + p.deck.length, 40)
		}
		const v = g.insts[ar.villain]
		const id = g.insts[p.ident]
		if (key === 'powers') assert.deepEqual((['thw', 'atk', 'def'] as const).map((x) => stat(g, p.ident, x)), [1, 2, 3])
		if (key === 'cost') {
			assert.equal(card('01005').cost, 3)
			assert.equal(card('01090').res!.length, 2)
		}
		if (key === 'kick') assert.deepEqual(payFor(g, 0, inHand(g, '01005'))!.map((u) => card(g.insts[u].code).n), ['Strength', 'Heroic Intuition'])
		if (key === 'hit') {
			assert.equal(v.dmg, 8)
			assert.equal(p.discard.length, 3)
		}
		if (key === 'thwart') assert.ok(!id.ex)
		if (key === 'tired') {
			assert.ok(id.ex)
			assert.equal(g.insts[ar.main].thr, 0)
			assert.throws(() => apply(g, { t: 'basic', player: 0, power: 'attack', target: ar.villain }))
		}
		if (key === 'end') assert.ok(inHand(g, '01003'))
		if (key === 'swap') assert.equal(handSize(g, 0), 5)
		if (key === 'drawn') {
			assert.ok(!id.ex)
			assert.equal(p.hand.length, 6) // 5, and one for Spider-Sense
			assert.equal(g.queue[0].kind, 'defend')
		}
	})
	assert.equal(g.phase, 'villain')
})

test('chapter 1: undo goes back, wandering off goes on', () => {
	const g = practiceGame(CHAPTERS[0])
	const step = (g: Game, from: string, ui = UI) => FIRST_TURN[lessonAt(FIRST_TURN, g, at(from), ui)].key
	const kept = keep(g)
	// undo, from the move just made
	assert.equal(step(g, 'ready'), 'keep')
	assert.equal(step(kept, 'powers'), 'ready')
	assert.equal(step(play(kept, 'ready'), 'hit'), 'kick')
	assert.equal(step(play(kept, 'ready', 'kick'), 'tired'), 'thwart')
	assert.equal(step(play(kept, 'ready', 'kick', 'thwart'), 'swap'), 'end') // "Back" instead of ending the turn
	assert.equal(step(play(kept, 'ready', 'kick', 'thwart'), 'drawn'), 'end')
	// everything swapped away, attacking instead, ending the turn at once
	assert.equal(step(keep(g, [...g.players[0].hand]), 'keep'), 'ready')
	const noKick = play(keep(g, [inHand(g, '01005')]), 'ready')
	assert.equal(inHand(noKick, '01005'), undefined)
	assert.equal(step(noKick, 'cost'), 'thwart')
	const hit = apply(play(kept, 'ready', 'kick'), { t: 'basic', player: 0, power: 'attack', target: g.areas[0].villain })
	assert.equal(step(hit, 'thwart'), 'tired')
	const early = apply(kept, { t: 'endTurn', player: 0 })
	for (const s of FIRST_TURN.slice(at('ready'))) assert.equal(step(early, s.key), 'drawn')
	// Back never asks for something already done
	assert.equal(stepBefore(FIRST_TURN, kept, at('ready'), UI), at('hand'))
	assert.equal(stepBefore(FIRST_TURN, g, 0, UI), -1)
})

test('the saved place and ticks survive anything', () => {
	for (let k = 0; k <= FIRST_TURN.length; k++) assert.equal(placeFrom(FIRST_TURN, placeKey(FIRST_TURN, k)), k)
	assert.equal(placeFrom(FIRST_TURN, null), 0)
	assert.equal(placeFrom(FIRST_TURN, 'gone'), FIRST_TURN.length)
	assert.deepEqual(doneFrom('{oops'), [])
	assert.deepEqual(doneFrom('["first-turn",3]'), ['first-turn'])
})

// ------------------------------------------------------------------ chapter 2: the villain's turn

const answer = (value: number | null): Intent => ({ t: 'answer', player: 0, value })
const TURN2 = (defends: boolean): Record<string, (g: Game) => Intent> => ({
	end: () => ({ t: 'endTurn', player: 0, discard: [] }),
	defend: (g) => answer(defends ? g.players[0].ident : null),
	peter: () => ({ t: 'flip', player: 0 }),
	again: () => ({ t: 'endTurn', player: 0, discard: [] }),
})
const bodyOf = (steps: LessonStep[], key: string, g: Game) => {
	const b = steps.find((s) => s.key === key)!.body
	return typeof b === 'string' ? b : b(g)
}

for (const defends of [true, false])
	test(`chapter 2: every step comes and is true (${defends ? 'defending' : 'taking the hit'})`, () => {
		const { shown } = follow(
			(key, g) => {
				const p = g.players[0]
				const v = g.insts[g.areas[0].villain]
				const id = g.insts[p.ident]
				const thr = g.insts[g.areas[0].main].thr
				const body = bodyOf(VILLAIN_TURN, key, g)
				if (key === 'story') {
					assert.deepEqual([v.dmg, thr, p.form, id.ex, g.phase], [8, 0, 'hero', true, 'player'])
					assert.ok(p.hand.every((u) => g.insts[u].zone === 'hand') && p.deck.every((u) => g.insts[u].zone === 'deck'))
				}
				if (key === 'threat') {
					assert.equal(thr, 1)
					assert.equal(threshold(g, 0), 7)
				}
				if (key === 'attack') assert.equal(stat(g, v.uid, 'atk'), 2)
				if (key === 'defend') {
					assert.equal(stat(g, p.ident, 'def'), 3)
					const q = g.queue[0]
					assert.ok(q.kind === 'defend' && q.options.includes(p.ident) && !q.must)
				}
				if (key === 'boost') {
					assert.equal(card('01099').boost, 2)
					assert.deepEqual([id.dmg, id.ex], defends ? [1, true] : [4, false])
					assert.match(body, defends ? /lost only 1\./ : /took all 4,/)
				}
				if (key === 'encounter') {
					assert.equal(card(g.insts[g.areas[0].encDiscard.at(-1)!].code).n, 'Hard to Keep Down')
					assert.equal(v.dmg, 4)
					assert.match(body, /has 10 hit points/)
				}
				if (key === 'again') assert.equal(handSize(g, 0), 6)
				if (key === 'schemes') {
					assert.equal(thr, 1 + 1 + 1 + 1)
					assert.equal(stat(g, v.uid, 'sch'), 1)
					assert.equal(card('01101').boost, 1)
					assert.equal(id.dmg, defends ? 1 : 4) // Peter wasn't touched
					assert.match(body, /4 of 7/)
				}
				if (key === 'horn') assert.equal(stat(g, v.uid, 'atk'), 3)
			},
			CHAPTERS[1],
			TURN2(defends),
		)
		assert.deepEqual(shown, VILLAIN_TURN.map((s) => s.key))
	})

test('chapter 2: undo goes back, wandering off goes on', () => {
	const step = (g: Game, from: string, ui = UI) => VILLAIN_TURN[lessonAt(VILLAIN_TURN, g, VILLAIN_TURN.findIndex((s) => s.key === from), ui)].key
	const m = TURN2(true)
	const start = practiceGame(CHAPTERS[1])
	const asked = apply(start, m.end(start))
	const hit = apply(asked, m.defend(asked))
	const peter = apply(hit, m.peter(hit))
	const done = apply(peter, m.again(peter))
	assert.equal(step(start, 'defend'), 'end')
	assert.equal(step(start, 'end', ENDING), 'end')
	assert.equal(step(asked, 'boost'), 'defend')
	assert.equal(step(asked, 'peter'), 'defend')
	assert.equal(step(hit, 'again'), 'peter')
	assert.equal(step(peter, 'schemes'), 'again')
	assert.equal(step(peter, 'order'), 'again')
	assert.equal(step(done, 'schemes'), 'schemes')
	// staying Spider-Man: Rhino attacks again, and the scheming steps don't come
	const stays = apply(hit, m.again(hit))
	assert.equal(stays.queue[0].kind, 'defend')
	for (const s of ['peter', 'again', 'schemes', 'order']) assert.equal(step(stays, s), 'order')
})

// ------------------------------------------------------------------ chapter 3: hero or alter-ego

const onTable = (g: Game, code: string) => Object.values(g.insts).find((x) => x.code === code && x.zone === 'play')
const TURN3: Record<string, (g: Game) => Intent> = {
	flip: () => ({ t: 'flip', player: 0 }),
	recover: () => ({ t: 'basic', player: 0, power: 'recover' }),
	clever: (g) => ({ t: 'ability', player: 0, uid: g.players[0].ident, ab: 0 }),
	may: (g) => ({ t: 'play', player: 0, uid: inHand(g, '01006'), pay: [] }),
	care: (g) => ({ t: 'ability', player: 0, uid: onTable(g, '01006')!.uid, ab: 0 }),
	end: () => ({ t: 'endTurn', player: 0, discard: [] }),
	suit: () => ({ t: 'flip', player: 0 }),
	justice: (g) => ({ t: 'play', player: 0, uid: inHand(g, '01060'), pay: [] }),
	brain: () => answer(0),
}

test('chapter 3: every step comes and is true', () => {
	const { shown, g } = follow(
		(key, g) => {
			const p = g.players[0]
			const v = g.insts[g.areas[0].villain]
			const id = g.insts[p.ident]
			const thr = g.insts[g.areas[0].main].thr
			const body = bodyOf(CHANGE_FORM, key, g)
			if (key === 'story') {
				assert.deepEqual([g.round, g.phase, p.form, id.ex, id.dmg, thr], [2, 'player', 'hero', false, 7, 1])
				assert.deepEqual(p.hand.map((u) => g.insts[u].code), HAND)
				assert.ok(!g.queue.length && !p.flippedThisRound)
				assert.ok(p.hand.every((u) => g.insts[u].zone === 'hand') && p.deck.every((u) => g.insts[u].zone === 'deck'))
			}
			if (key === 'hurt') {
				assert.match(body, /Only 3 /)
				assert.equal(stat(g, v.uid, 'atk'), 2)
				assert.equal(Math.max(...[...g.areas[0].encDeck, ...g.areas[0].encDiscard].map((u) => card(g.insts[u].code).boost ?? 0)), 2)
			}
			if (key === 'room') assert.match(body, /1 threat of 7/)
			if (key === 'recover') {
				assert.equal(stat(g, p.ident, 'rec'), 3)
				assert.throws(() => apply(g, TURN3.flip(g)))
			}
			if (key === 'may') {
				assert.equal(id.dmg, 4)
				assert.ok(id.ex)
				assert.equal(card('01006').cost, 1)
				assert.equal(p.pool.length, 1)
			}
			if (key === 'care') assert.equal(p.hand.length, 5) // Peter paid, not a card
			if (key === 'better') assert.match(body, /back to 10 /)
			if (key === 'end') {
				assert.equal(handSize(g, 0), 6)
				assert.match(body, /For Justice!/)
			}
			if (key === 'price') {
				assert.deepEqual([thr, stat(g, v.uid, 'sch'), card('01103').boost], [5, 1, 2])
				assert.equal(p.hand.length, 6)
				assert.equal(id.dmg, 0)
				assert.ok(!onTable(g, '01006')!.ex)
			}
			if (key === 'danger') assert.ok(thr + 4 >= threshold(g, 0))
			if (key === 'justice') {
				assert.equal(handSize(g, 0), 5)
				assert.match(body, /Paying now: Genius\./)
			}
			if (key === 'brain') {
				assert.match(body, /answer is yes/)
				const q = g.queue[0]
				assert.ok(q.kind === 'choose' && /^Yes/.test(q.options[0]))
			}
		},
		CHAPTERS[2],
		TURN3,
	)
	assert.deepEqual(shown, CHANGE_FORM.map((s) => s.key))
	assert.equal(g.insts[g.areas[0].main].thr, 1)
})

test('chapter 3: undo goes back, wandering off goes on', () => {
	const step = (g: Game, from: string) => CHANGE_FORM[lessonAt(CHANGE_FORM, g, CHANGE_FORM.findIndex((s) => s.key === from), UI)].key
	const go = (g: Game, ...keys: string[]) => keys.reduce((x, k) => apply(x, TURN3[k](x)), g)
	const start = practiceGame(CHAPTERS[2])
	const home = go(start, 'flip')
	const fed = go(home, 'recover', 'clever', 'may', 'care')
	const next = go(fed, 'end')
	assert.equal(step(start, 'recover'), 'flip')
	assert.equal(step(home, 'may'), 'clever')
	assert.equal(step(go(home, 'clever'), 'may'), 'may')
	assert.equal(step(go(home, 'recover', 'may'), 'better'), 'care')
	assert.equal(step(home, 'better'), 'recover')
	assert.equal(step(fed, 'price'), 'end')
	assert.equal(step(next, 'justice'), 'suit')
	assert.equal(step(next, 'both'), 'suit')
	assert.equal(step(go(next, 'suit'), 'both'), 'justice')
	assert.equal(step(go(next, 'suit', 'justice', 'brain'), 'justice'), 'both')
	// Aunt May before the rest, or not at all
	assert.equal(step(go(home, 'may', 'care'), 'recover'), 'recover')
	assert.equal(step(go(home, 'may', 'care', 'recover'), 'recover'), 'better')
	assert.equal(step(go(home, 'recover', 'end'), 'care'), 'price')
	// tired before going home: no rest
	const tired = go(apply(start, { t: 'basic', player: 0, power: 'attack', target: start.areas[0].villain }), 'flip')
	assert.equal(step(tired, 'recover'), 'clever')
	// For Justice! thrown away
	const without = go(apply(fed, { t: 'endTurn', player: 0, discard: [inHand(fed, '01060')] }), 'suit')
	assert.equal(step(without, 'justice'), 'both')
	// staying Spider-Man and taking the hit
	const asked = go(start, 'end')
	assert.equal(asked.queue[0].kind, 'defend')
	const out = apply(asked, answer(null))
	assert.equal(out.phase, 'over')
	for (const k of ['flip', 'better', 'justice', 'both']) assert.equal(step(out, k), 'both')
	assert.match(bodyOf(CHANGE_FORM, 'both', out), /went wrong/)
})

// ------------------------------------------------------------------ chapter 4: kinds of cards

const power = (code: string) => (g: Game): Intent => ({ t: 'ability', player: 0, uid: onTable(g, code)!.uid, ab: 0 })
const playIt = (code: string) => (g: Game): Intent => ({ t: 'play', player: 0, uid: inHand(g, code), pay: [] })
const strike = (g: Game): Intent => ({ t: 'basic', player: 0, power: 'attack', target: g.areas[0].villain })
const TURN4: Record<string, (g: Game) => Intent> = {
	ally: playIt('01002'),
	support: playIt('01064'),
	action: power('01064'),
	upgrade: playIt('01008'),
	hit: strike,
	web: power('01008'),
	tenacity: power('01093'),
	again: strike,
	end: () => ({ t: 'endTurn', player: 0, discard: [] }),
	take: () => answer(null),
	backflip: () => answer(0),
}

test('chapter 4: every step comes and is true', () => {
	const { shown } = follow(
		(key, g) => {
			const p = g.players[0]
			const id = g.insts[p.ident]
			const v = g.insts[g.areas[0].villain]
			const thr = g.insts[g.areas[0].main].thr
			const body = bodyOf(CARD_KINDS, key, g)
			if (key === 'story') {
				assert.deepEqual([g.round, g.phase, p.form, id.ex, thr, v.dmg], [2, 'player', 'hero', false, 1, 0])
				assert.deepEqual(p.hand.map((u) => g.insts[u].code), KINDS_HAND)
				assert.ok(onTable(g, '01093') && !g.queue.length)
				const kinds = new Set([...p.hand, ...p.deck].map((u) => card(g.insts[u].code).t))
				assert.deepEqual([...kinds].sort(), ['ally', 'event', 'resource', 'support', 'upgrade'])
			}
			if (key === 'resource') {
				assert.equal(card('01088').res, 'ee')
				assert.throws(() => apply(g, playIt('01088')(g)))
			}
			if (key === 'ally') assert.match(body, /costs 2\. Paying now: Energy\./)
			if (key === 'response') {
				assert.match(card('01002').x!, /Forced Response.*top 2 cards/)
				assert.ok(inHand(g, '01089') && inHand(g, '01063') === undefined)
			}
			if (key === 'support') assert.match(body, /costs 2\. Paying now: Genius\./)
			if (key === 'action') assert.equal(onTable(g, '01064')!.ctr, 3)
			if (key === 'upgrade') {
				assert.deepEqual([thr, onTable(g, '01064')!.ex, onTable(g, '01064')!.ctr], [0, true, 2])
				assert.match(body, /costs 1\. Paying now: Spider-Tracer\./)
			}
			if (key === 'hit') assert.equal(stat(g, p.ident, 'atk'), 2)
			if (key === 'colour') {
				assert.ok(id.ex)
				assert.match(card('01093').x!, /Hero Action.*\[physical\].*ready your hero/)
				assert.throws(() => apply(g, TURN4.tenacity(g)))
			}
			if (key === 'tenacity') assert.equal(p.pool, 'w')
			if (key === 'again') assert.ok(!id.ex && !onTable(g, '01093'))
			if (key === 'end') {
				assert.match(body, /hand is empty.*up to 5 /)
				assert.equal(v.dmg, 4)
			}
			if (key === 'take') assert.match(body, /you drew Backflip/)
			if (key === 'backflip') {
				assert.equal(card('01003').t, 'event')
				assert.equal(card('01003').cost, 0)
			}
			if (key === 'dodged') {
				assert.equal(id.dmg, 2) // from the first round
				assert.ok(!id.ex)
				assert.match(body, /has 10 hit points left/)
			}
		},
		CHAPTERS[3],
		TURN4,
	)
	assert.deepEqual(shown, CARD_KINDS.map((s) => s.key))
})

test('chapter 4: undo goes back, wandering off goes on', () => {
	const step = (g: Game, from: string) => CARD_KINDS[lessonAt(CARD_KINDS, g, CARD_KINDS.findIndex((s) => s.key === from), UI)].key
	const go = (g: Game, ...keys: string[]) => keys.reduce((x, k) => apply(x, TURN4[k](x)), g)
	const start = practiceGame(CHAPTERS[3])
	// undo, from the step after the move
	const order = Object.keys(TURN4)
	let g = start
	for (const [k, key] of order.entries()) {
		const later = CARD_KINDS.slice(CARD_KINDS.findIndex((s) => s.key === key) + 1)
		for (const s of later) assert.equal(step(g, s.key), key, `${key} undone, from ${s.key}`)
		g = go(g, key)
		if (k === order.length - 1) assert.equal(step(g, 'backflip'), 'dodged')
	}
	// another order: Web-Shooter first takes Energy, so not everything can be paid for
	const web = go(start, 'upgrade', 'ally')
	assert.equal(step(web, 'ally'), 'response')
	assert.ok(['action', 'hit'].includes(step(web, 'support')))
	// attacking first, going home, ending at once
	assert.equal(step(go(start, 'hit'), 'story'), 'story')
	assert.equal(step(go(start, 'hit', 'ally', 'support', 'action', 'upgrade'), 'hit'), 'colour')
	const home = apply(go(start, 'ally', 'support', 'action', 'upgrade'), { t: 'flip', player: 0 })
	for (const k of ['hit', 'web', 'again']) assert.equal(step(home, k), 'end')
	assert.equal(step(go(home, 'end'), 'end'), 'recap')
	const early = go(start, 'end')
	assert.equal(step(early, 'ally'), 'take')
	// defending, or not using Backflip
	const full = go(start, 'ally', 'support', 'action', 'upgrade', 'hit', 'web', 'tenacity', 'again', 'end')
	const blocked = apply(full, answer(full.players[0].ident))
	assert.equal(step(blocked, 'take'), 'backflip')
	assert.equal(step(apply(blocked, answer(null)), 'backflip'), 'recap')
})

// ------------------------------------------------------------------ chapter 5: allies

const send = (code: string, what: 'attack' | 'thwart') => (g: Game): Intent => ({ t: 'ally', player: 0, uid: onTable(g, code)!.uid, power: what, target: what === 'attack' ? g.areas[0].villain : g.areas[0].main })
const TURN5: Record<string, (g: Game) => Intent> = {
	jessica: send('01059', 'attack'),
	daredevil: send('01058', 'thwart'),
	mockingbird: send('01083', 'attack'),
	cat: playIt('01002'),
	bargain: send('01002', 'attack'),
	end: () => ({ t: 'endTurn', player: 0, discard: [] }),
	block: (g) => answer(onTable(g, '01059')!.uid),
}

test('chapter 5: every step comes and is true', () => {
	const { shown } = follow(
		(key, g) => {
			const p = g.players[0]
			const id = g.insts[p.ident]
			const v = g.insts[g.areas[0].villain]
			const thr = g.insts[g.areas[0].main].thr
			const body = bodyOf(ALLIES, key, g)
			const jessica = onTable(g, '01059')
			if (key === 'story') {
				assert.deepEqual([g.round, g.phase, p.form, id.ex, id.dmg, v.dmg], [3, 'player', 'hero', false, 2, 2])
				assert.deepEqual(p.hand.map((u) => g.insts[u].code), ALLIES_HAND)
				assert.ok(!g.queue.length)
				for (const c of ['01059', '01083', '01058']) assert.equal(onTable(g, c)!.ex, false)
				assert.match(body, /at 4 threat of 7/)
			}
			if (key === 'jessica') assert.equal(stat(g, jessica!.uid, 'atk'), stat(g, p.ident, 'atk'))
			if (key === 'price') {
				assert.deepEqual([v.dmg, jessica!.ex, jessica!.dmg], [4, true, 1])
				assert.deepEqual([card('01059').ac, card('01059').tc], [1, 1])
			}
			if (key === 'daredevil') assert.deepEqual([stat(g, onTable(g, '01058')!.uid, 'thw'), stat(g, p.ident, 'thw')], [2, 1])
			if (key === 'mockingbird') {
				assert.deepEqual([thr, v.dmg], [2, 5]) // and 1 for Daredevil's Response
				assert.deepEqual([card('01083').hp! - onTable(g, '01083')!.dmg, card('01083').ac], [1, 1])
			}
			if (key === 'cat') {
				assert.equal(v.dmg, 6)
				assert.ok(!onTable(g, '01083'))
				assert.match(body, /only have 3 allies.*costs 2\. Paying now: (Energy|Strength)\./)
			}
			if (key === 'bargain') {
				assert.ok(!onTable(g, '01002')!.ex)
				assert.deepEqual([card('01002').tc, card('01002').ac ?? 0], [1, 0])
			}
			if (key === 'end') {
				assert.deepEqual([v.dmg, onTable(g, '01002')!.dmg], [7, 0])
				assert.match(body, /can still attack/)
			}
			if (key === 'block') {
				const q = g.queue[0]
				assert.ok(q.kind === 'defend')
				for (const c of ['01059', '01058', '01002']) assert.ok(q.options.includes(onTable(g, c)!.uid)) // all ready again
			}
			if (key === 'blocked') {
				assert.equal(stat(g, v.uid, 'atk') + card('01103').boost!, 4)
				assert.ok(!jessica && !id.ex)
				assert.match(body, /still have 8 hit points/)
			}
		},
		CHAPTERS[4],
		TURN5,
	)
	assert.deepEqual(shown, ALLIES.map((s) => s.key).filter((k) => k !== 'limit'))
})

test('chapter 5: undo goes back, wandering off goes on', () => {
	const step = (g: Game, from: string) => ALLIES[lessonAt(ALLIES, g, ALLIES.findIndex((s) => s.key === from), UI)].key
	const go = (g: Game, ...keys: string[]) => keys.reduce((x, k) => apply(x, TURN5[k](x)), g)
	const start = practiceGame(CHAPTERS[4])
	let g = start
	for (const key of Object.keys(TURN5)) {
		for (const s of ALLIES.slice(ALLIES.findIndex((s) => s.key === key) + 1)) assert.equal(step(g, s.key), key, `${key} undone, from ${s.key}`)
		g = go(g, key)
	}
	assert.equal(step(g, 'block'), 'blocked')
	// a fourth ally while the other three are still there
	const four = go(start, 'cat')
	assert.equal(four.queue[0].kind, 'allyLimit')
	for (const s of ['jessica', 'mockingbird', 'cat', 'bargain', 'end']) assert.equal(step(four, s), 'limit')
	for (const c of ['01083', '01002', '01058', '01059']) {
		const three = apply(four, answer(onTable(four, c)!.uid))
		assert.ok(!three.queue.length)
		assert.equal(step(three, 'story'), 'story')
		assert.equal(step(three, 'limit'), c === '01059' ? 'daredevil' : 'jessica')
	}
	// whoever blocks, he is out and Spider-Man isn't touched
	const hit = go(start, 'jessica', 'daredevil', 'mockingbird', 'cat', 'bargain', 'end')
	for (const c of ['01002', '01058', '01059']) {
		const x = apply(hit, answer(onTable(hit, c)!.uid))
		assert.equal(step(x, 'block'), 'blocked')
		assert.ok(!onTable(x, c))
	}
	// defending or taking it himself, ending at once, going home
	assert.equal(step(apply(hit, answer(hit.players[0].ident)), 'block'), 'recap')
	assert.equal(step(apply(hit, answer(null)), 'block'), 'recap')
	assert.equal(step(go(start, 'end'), 'jessica'), 'block')
	const home = apply(start, { t: 'flip', player: 0 })
	assert.equal(step(home, 'jessica'), 'jessica')
	assert.equal(step(go(home, 'end'), 'jessica'), 'recap')
})

// ------------------------------------------------------------------ chapter 6: stunned, confused, tough

const TURN6: Record<string, (g: Game) => Intent> = {
	shake: (g) => ({ t: 'basic', player: 0, power: 'attack', target: g.areas[0].villain }),
	agent: playIt('01083'),
	pop: send('01083', 'attack'),
	kick: playIt('01005'),
	end: () => ({ t: 'endTurn', player: 0, discard: [] }),
	clear: (g) => ({ t: 'basic', player: 0, power: 'thwart', target: g.areas[0].main }),
	partner: send('01083', 'thwart'),
}

test('chapter 6: every step comes and is true', () => {
	const { shown } = follow(
		(key, g) => {
			const p = g.players[0]
			const id = g.insts[p.ident]
			const v = g.insts[g.areas[0].villain]
			const thr = g.insts[g.areas[0].main].thr
			const body = bodyOf(STATUSES, key, g)
			if (key === 'story') {
				assert.deepEqual([g.round, g.phase, p.form, id.ex, id.dmg, v.dmg, thr], [3, 'player', 'hero', false, 4, 0, 2])
				assert.deepEqual([id.stun, id.conf, id.tough, v.stun, v.conf, v.tough], [1, 0, 0, 0, 0, 1])
				assert.deepEqual(p.hand.map((u) => g.insts[u].code), STATUS_HAND)
				assert.ok(!g.queue.length)
			}
			if (key === 'stunned') {
				const kick = apply(g, playIt('01005')(g)) // an attack card is lost to the stun too
				assert.deepEqual([kick.insts[p.ident].stun, kick.insts[v.uid].tough, kick.insts[v.uid].dmg], [0, 1, 0])
				assert.equal(apply(g, TURN6.clear(g)).insts[g.areas[0].main].thr, 1) // and he can still thwart
			}
			if (key === 'tough') {
				assert.deepEqual([id.stun, id.ex, v.tough, v.dmg], [0, true, 1, 0])
				const kick = apply(g, playIt('01005')(g))
				assert.deepEqual([kick.insts[v.uid].tough, kick.insts[v.uid].dmg], [0, 0])
			}
			if (key === 'agent') assert.match(body, /costs 3\. Paying now: Energy and Spider-Tracer\./)
			if (key === 'pop') assert.deepEqual([v.stun, v.tough], [1, 1])
			if (key === 'kick') {
				assert.deepEqual([v.tough, v.dmg], [0, 0])
				assert.equal(payFor(g, 0, inHand(g, '01005'))!.length, p.hand.length - 1)
			}
			if (key === 'end') assert.match(body, /has 6 hit points left\. And he is still stunned/)
			if (key === 'missed') assert.deepEqual([g.round, v.stun, id.dmg], [4, 0, 4])
			if (key === 'confused') {
				assert.deepEqual([id.conf, id.ex, g.insts[g.areas[0].encDiscard.at(-1)!].code], [1, false, '01112'])
				assert.equal(apply(g, TURN6.shake(g)).insts[v.uid].dmg, 10)
			}
			if (key === 'partner') assert.deepEqual([id.conf, thr], [0, 3])
			if (key === 'you') assert.equal(thr, 2)
		},
		CHAPTERS[5],
		TURN6,
	)
	assert.deepEqual(shown, STATUSES.map((s) => s.key).filter((k) => k !== 'charge'))
})

test('chapter 6: undo goes back, wandering off goes on', () => {
	const step = (g: Game, from: string) => STATUSES[lessonAt(STATUSES, g, STATUSES.findIndex((s) => s.key === from), UI)].key
	const go = (g: Game, ...keys: string[]) => keys.reduce((x, k) => apply(x, TURN6[k](x)), g)
	const start = practiceGame(CHAPTERS[5])
	let g = start
	for (const key of Object.keys(TURN6)) {
		for (const s of STATUSES.slice(STATUSES.findIndex((s) => s.key === key) + 1)) assert.equal(step(g, s.key), key, `${key} undone, from ${s.key}`)
		g = go(g, key)
	}
	assert.equal(step(g, 'partner'), 'you')
	// the kick wasted on the stun, or on tough
	assert.equal(step(go(start, 'kick'), 'stunned'), 'tough')
	assert.equal(step(go(start, 'shake', 'kick'), 'tough'), 'end') // no cards left to pay for Mockingbird
	// thwarting while stunned: the kick is not worth it
	assert.equal(step(go(start, 'clear', 'agent', 'pop'), 'pop'), 'end')
	// ending at once: Rhino attacks, and you are confused all the same
	const early = go(start, 'end')
	assert.equal(step(early, 'shake'), 'charge')
	const hit = apply(early, answer(null))
	assert.ok(hit.insts[hit.players[0].ident].dmg < 10 && hit.phase === 'player')
	assert.equal(step(hit, 'charge'), 'confused')
	assert.equal(step(go(hit, 'clear'), 'clear'), 'you')
	assert.equal(step(apply(early, answer(early.players[0].ident)), 'charge'), 'you')
	// going home
	const home = apply(start, { t: 'flip', player: 0 })
	assert.equal(step(home, 'stunned'), 'tough')
	assert.equal(step(go(home, 'agent', 'pop', 'end'), 'end'), 'missed')
})

// ------------------------------------------------------------------ chapter 7: minions and side schemes

const foe = (g: Game, code: string) => Object.values(g.insts).find((x) => x.code === code && ['engaged', 'side'].includes(x.zone))
const TURN7: Record<string, (g: Game) => Intent> = {
	tracer: playIt('01007'),
	punch: playIt('01087'),
	choose: (g) => answer(foe(g, '01108')!.uid),
	thwart: (g) => ({ t: 'basic', player: 0, power: 'thwart', target: g.areas[0].main }),
	end: () => ({ t: 'endTurn', player: 0, discard: [] }),
	charge: () => answer(null),
	bomber: () => answer(1),
	swat: (g) => ({ t: 'basic', player: 0, power: 'attack', target: foe(g, '01110')!.uid }),
	jessica: playIt('01059'),
	call: (g) => ({ t: 'ally', player: 0, uid: onTable(g, '01059')!.uid, power: 'thwart', target: foe(g, '01109')!.uid }),
}

test('chapter 7: every step comes and is true', () => {
	const { g: over, shown } = follow(
		(key, g) => {
			const id = g.insts[g.players[0].ident]
			const main = g.insts[g.areas[0].main]
			const rhino = g.areas[0].villain
			const body = bodyOf(SIDE_TROUBLE, key, g)
			if (key === 'story') {
				assert.deepEqual([g.round, g.phase, g.players[0].form, id.ex, id.dmg, main.thr], [3, 'player', 'hero', false, 2, 3])
				assert.deepEqual([foe(g, '01101')!.dmg, foe(g, '01107')!.thr, foe(g, '01108')!.thr], [0, 3, 2])
				assert.deepEqual(g.players[0].hand.map((u) => g.insts[u].code), TROUBLE_HAND)
			}
			if (key === 'minion') assert.deepEqual(attackTargets(g, 0), [foe(g, '01101')!.uid])
			if (key === 'crisis') assert.ok(!thwartTargets(g, 0).includes(main.uid))
			if (key === 'punch') {
				assert.equal(stat(g, foe(g, '01101')!.uid, 'hp'), 3)
				assert.match(body, /Avengers Mansion and Aunt May/)
			}
			if (key === 'choose') {
				assert.equal(foe(g, '01101')!.dmg, 3) // beaten, and gone after the answer
				const q = g.queue[0]
				assert.ok(q.kind === 'target' && q.options.includes(foe(g, '01108')!.uid) && !q.options.includes(main.uid))
			}
			if (key === 'thwart') {
				assert.ok(!foe(g, '01101') && !foe(g, '01108') && thwartTargets(g, 0).includes(main.uid) && attackTargets(g, 0).includes(rhino))
				assert.match(body, /at 3 threat of 7/)
			}
			if (key === 'end') assert.equal(main.thr, 2)
			if (key === 'charge') assert.match(body, /have 8 hit points/)
			if (key === 'bomber') assert.deepEqual([id.dmg, main.thr, !!foe(g, '01109')], [4, 3, true]) // two cards came
			if (key === 'accel') {
				assert.deepEqual([g.round, id.ex, main.thr], [4, false, 4])
				// ending now: 2 more threat, not 1
				assert.equal(apply(g, TURN7.end(g)).insts[main.uid].thr, 6)
			}
			if (key === 'swat') assert.deepEqual([stat(g, foe(g, '01110')!.uid, 'hp'), stat(g, id.uid, 'atk'), attackTargets(g, 0).includes(rhino)], [2, 2, true])
			if (key === 'jessica') {
				assert.ok(!foe(g, '01110'))
				assert.match(body, /costs 3\. Paying now: Energy and Web-Shooter\./)
			}
			if (key === 'call') {
				assert.match(body, /clears 3 threat/)
				for (const c of ['01107', '01109']) assert.equal(foe(g, c)!.thr, 3)
			}
			if (key === 'recap') assert.match(body, /close to 7/)
		},
		CHAPTERS[6],
		TURN7,
	)
	assert.deepEqual(shown, SIDE_TROUBLE.map((s) => s.key))
	assert.ok(!foe(over, '01109'))
})

test('chapter 7: undo goes back, wandering off goes on', () => {
	const step = (g: Game, from: string) => SIDE_TROUBLE[lessonAt(SIDE_TROUBLE, g, SIDE_TROUBLE.findIndex((s) => s.key === from), UI)].key
	const go = (g: Game, ...keys: string[]) => keys.reduce((x, k) => apply(x, TURN7[k](x)), g)
	const start = practiceGame(CHAPTERS[6])
	let g = start
	for (const key of Object.keys(TURN7)) {
		for (const s of SIDE_TROUBLE.slice(SIDE_TROUBLE.findIndex((s) => s.key === key) + 1)) assert.equal(step(g, s.key), key, `${key} undone, from ${s.key}`)
		g = go(g, key)
	}
	assert.equal(step(g, 'call'), 'order')
	// the tracer on the hazard: the crisis stays, and only one card comes
	const other = go(start, 'tracer', 'punch')
	const haz = apply(other, answer(foe(other, '01107')!.uid))
	assert.equal(step(haz, 'choose'), 'thwart')
	assert.match(bodyOf(SIDE_TROUBLE, 'thwart', haz), /still there/)
	const cc = apply(haz, { t: 'basic', player: 0, power: 'thwart', target: foe(haz, '01108')!.uid })
	assert.equal(foe(cc, '01108')!.thr, 1)
	assert.equal(step(cc, 'thwart'), 'end')
	const one = go(cc, 'end', 'charge')
	assert.equal(step(one, 'charge'), 'accel')
	assert.equal(step(one, 'swat'), 'jessica')
	// no tracer
	assert.equal(step(go(start, 'punch'), 'tracer'), 'thwart')
	// ending at once: Rhino, then the Mercenary, and the plan still isn't finished
	let early = go(start, 'end')
	assert.equal(step(early, 'tracer'), 'charge')
	early = go(early, 'charge')
	assert.equal(step(early, 'charge'), 'charge')
	early = go(early, 'charge')
	assert.equal(step(early, 'charge'), 'bomber')
	assert.equal(step(go(early, 'bomber'), 'bomber'), 'accel')
	// defending: too tired for the Bomber
	const def = go(start, 'tracer', 'punch', 'choose', 'thwart', 'end')
	const tired = go(apply(def, answer(def.players[0].ident)), 'bomber')
	assert.equal(step(tired, 'swat'), 'jessica')
	// going home
	const home = go(apply(start, { t: 'flip', player: 0 }), 'end')
	assert.ok(['bomber', 'accel'].includes(step(home, 'tracer')))
})

const cardAt = (g: Game, code: string) => Object.values(g.insts).find((x) => x.code === code && ['attached', 'engaged', 'side', 'play'].includes(x.zone))
const TURN8: Record<string, (g: Game) => Intent> = {
	horn: (g) => ({ t: 'ability', player: 0, uid: cardAt(g, '01100')!.uid, ab: 0 }),
	suit: strike,
	punch: playIt('01087'),
	end: () => ({ t: 'endTurn', player: 0, discard: [] }),
	charge: () => answer(null),
	home: () => answer(0),
	rent: () => answer(0),
	aid: playIt('01086'),
	empty: (g) => ({ t: 'ability', player: 0, uid: cardAt(g, '01091')!.uid, ab: 0 }),
	night: () => ({ t: 'endTurn', player: 0, discard: [] }),
	suitup: () => ({ t: 'flip', player: 0 }),
	kick: playIt('01005'),
	thwart: (g) => ({ t: 'basic', player: 0, power: 'thwart', target: cardAt(g, '01166')!.uid }),
}
/** The move, and then the card's target if the game asks for one. */
const TARGET8: Record<string, (g: Game) => number> = { punch: (g) => g.areas[0].villain, aid: (g) => g.players[0].ident, kick: (g) => cardAt(g, '01167')!.uid }
/** One thing at a time: the card, then the answer. */
const MOVES8 = Object.fromEntries(Object.keys(TURN8).map((k) => [k, (g: Game) => (g.queue[0]?.kind === 'target' ? answer(TARGET8[k](g)) : TURN8[k](g))]))
const do8 = (g: Game, key: string) => {
	const x = g.queue[0]?.kind === 'target' ? g : apply(g, TURN8[key](g))
	return x.queue[0]?.kind === 'target' && TARGET8[key] ? apply(x, answer(TARGET8[key](g))) : x
}

test('chapter 8: every step comes and is true', () => {
	const { g: over, shown } = follow(
		(key, g) => {
			const p = g.players[0]
			const id = g.insts[p.ident]
			const main = g.insts[g.areas[0].main]
			const rhino = g.areas[0].villain
			const body = bodyOf(SURPRISES, key, g)
			if (key === 'story') {
				assert.deepEqual([g.round, g.phase, p.form, id.ex, id.dmg, main.thr, g.insts[rhino].dmg], [3, 'player', 'hero', false, 2, 0, 0])
				assert.deepEqual(p.hand.map((u) => g.insts[u].code), SURPRISE_HAND)
			}
			if (key === 'horn') assert.equal(stat(g, rhino, 'atk'), 3)
			if (key === 'suit') {
				assert.equal(stat(g, rhino, 'atk'), 2)
				assert.match(card('01098').x!, /at least 5 damage here, discard/)
			}
			if (key === 'punch') assert.match(body, /has 2 damage/)
			if (key === 'end') assert.deepEqual([cardAt(g, '01098'), g.insts[rhino].dmg, p.hand.length], [undefined, 0, 0])
			if (key === 'charge') assert.match(body, /have 8 hit points/)
			if (key === 'treachery') assert.equal(g.insts[g.areas[0].encDiscard.at(-1)!].code, '01104')
			if (key === 'rent') {
				assert.equal(p.form, 'alter')
				assert.match(body, /Exhaust Peter/)
			}
			if (key === 'aid') {
				assert.deepEqual([g.round, id.ex, id.dmg, p.deck.length, p.hand.length], [4, true, 4, 0, 6])
				assert.match(body, /exhausted.*Paying now: Heroic Intuition\./)
				assert.ok(!Object.values(g.insts).some((x) => x.code === '01165' && ['encDeck', 'encDiscard'].includes(x.zone)))
			}
			if (key === 'empty') assert.deepEqual([id.dmg, p.deck.length], [2, 0])
			if (key === 'extra') assert.deepEqual([p.discard.length, Object.values(g.insts).filter((x) => x.zone === 'dealt').map((x) => x.code)], [0, ['01190']])
			if (key === 'nemesis') {
				assert.deepEqual([g.round, p.form, id.ex, id.dmg, main.thr], [5, 'alter', false, 2, 3])
				assert.match(body, /Lucky/)
			}
			if (key === 'robbery') assert.equal(Object.values(g.insts).filter((x) => x.owner === 0 && x.host === cardAt(g, '01166')!.uid).length, 1)
			if (key === 'kick') assert.match(body, /has 4 hit points.*(Paying now: .+|pick who gets it)\./)
			if (key === 'thwart') {
				assert.equal(cardAt(g, '01167'), undefined)
				assert.match(body, /has 3 threat/)
				assert.ok(thwartTargets(g, 0).includes(cardAt(g, '01166')!.uid))
			}
		},
		CHAPTERS[7],
		MOVES8,
	)
	assert.deepEqual([...new Set(shown)], SURPRISES.map((s) => s.key).filter((k) => !['help', 'early'].includes(k)))
	assert.equal(cardAt(over, '01166')!.thr, 2)
})

test('chapter 8: undo goes back, wandering off goes on', () => {
	const step = (g: Game, from: string) => SURPRISES[lessonAt(SURPRISES, g, SURPRISES.findIndex((s) => s.key === from), UI)].key
	const go = (g: Game, ...keys: string[]) => keys.reduce(do8, g)
	const start = practiceGame(CHAPTERS[7])
	let g = start
	for (const key of Object.keys(TURN8)) {
		for (const s of SURPRISES.slice(SURPRISES.findIndex((s) => s.key === key) + 1)) assert.equal(step(g, s.key), key, `${key} undone, from ${s.key}`)
		g = go(g, key)
	}
	assert.equal(step(g, 'thwart'), 'decks')
	// Every other way to answer and to skip moves: the lesson never gets stuck and never throws.
	// Only leaving Rhino his gear and taking the harder answers too can lose the game
	const ways: [string, string[], (g: Game) => Intent][] = [
		['ends at once', [], TURN8.end],
		['keeps the suit', ['horn'], TURN8.end],
		['stays a hero', ['horn', 'suit', 'punch', 'end', 'charge'], () => answer(1)],
		['loses a card', ['horn', 'suit', 'punch', 'end', 'charge', 'home'], () => answer(1)],
		['defends', ['horn', 'suit', 'punch', 'end'], (x) => answer(x.players[0].ident)],
		['no first aid', ['horn', 'suit', 'punch', 'end', 'charge', 'home', 'rent'], TURN8.empty],
		['leaves the deck empty', ['horn', 'suit', 'punch', 'end', 'charge', 'home', 'rent', 'aid'], TURN8.night],
		['goes home first', [], TURN8.suitup],
	]
	for (const [name, before, move] of ways)
		for (const last of [0, 1]) {
			let x = go(start, ...before)
			x = apply(x, move(x))
			let k = 0
			const seen: string[] = []
			for (let n = 0; n < 60 && k < SURPRISES.length - 1; n++) {
				k = lessonAt(SURPRISES, x, k, UI)
				const s = SURPRISES[k]
				seen.push(s.key)
				bodyOf(SURPRISES, s.key, x)
				if (s.target) assert.notEqual(s.target(x), null, `${name}: ${s.key} points at nothing`)
				if (s.next) k++
				else if (s.key === 'help' || s.key === 'rent') {
					const q = x.queue[0]
					x = apply(x, answer(q.kind === 'choose' ? Math.min(last, q.options.length - 1) : q.kind === 'defend' && (last || stat(x, x.players[0].ident, 'hp') - x.insts[x.players[0].ident].dmg <= 5) ? (q.options[0] ?? null) : null))
				} else x = s.key === 'early' ? apply(x, TURN8.suitup(x)) : do8(x, s.key)
				if (x.phase === 'over') break
			}
			if (x.phase === 'over') assert.ok(name === 'keeps the suit' && last, `${name}: lost (${seen}) ${x.log.slice(-12).map((l) => l.t).join(' / ')}`)
			else assert.equal(SURPRISES[k].key, 'recap', `${name}: ${seen}`)
		}
})

// ------------------------------------------------------------------ chapter 9: winning and losing

const TURN9: Record<string, (g: Game) => Intent> = {
	justice: (g) => (g.queue[0]?.kind === 'target' ? answer(g.areas[0].main) : playIt('01060')(g)),
	brain: () => answer(0),
	small: strike,
	kick: playIt('01005'),
	end: () => ({ t: 'endTurn', player: 0, discard: [] }),
	defend: (g) => answer(g.players[0].ident),
	bomber: () => answer(1),
	finish: (g) => (g.queue[0]?.kind === 'target' ? answer(g.areas[0].villain) : playIt('01005')(g)),
}
const do9 = (g: Game, key: string) => {
	const x = apply(g, TURN9[key](g))
	return key === 'finish' && x.queue[0]?.kind === 'target' ? apply(x, TURN9.finish(x)) : x
}

test('chapter 9: every step comes and is true', () => {
	const { g: over, shown } = follow(
		(key, g) => {
			const p = g.players[0]
			const id = g.insts[p.ident]
			const main = g.insts[g.areas[0].main]
			const rhino = g.insts[g.areas[0].villain]
			const body = bodyOf(WIN_LOSE, key, g)
			if (key === 'story') {
				assert.deepEqual([g.round, g.phase, p.form, id.ex, id.conf, rhino.tough, rhino.code], [3, 'player', 'hero', false, 0, 0, '01094'])
				assert.deepEqual(p.hand.map((u) => g.insts[u].code), LAST_HAND)
				assert.equal(g.areas[0].villainSeq.length, 2)
			}
			if (key === 'hearts') assert.match(body, /have 4 hit points left.*hits for 2,/)
			if (key === 'plan') assert.match(body, /^5 threat, and at 7/)
			if (key === 'justice') assert.match(body, /Paying now: Genius\./)
			if (key === 'brain') assert.match(body, /answer is yes/)
			if (key === 'small') {
				assert.equal(main.thr, 1)
				assert.match(body, /has 2 hit points left.*attack for 2,/)
			}
			if (key === 'stage') {
				assert.deepEqual([rhino.code, rhino.dmg], ['01095', 0])
				assert.match(body, /15 hit points, and he hits for 3\./)
			}
			if (key === 'arrives') assert.ok(foe(g, '01107'))
			if (key === 'kick') assert.match(body, /Paying now: Strength, Energy\./)
			if (key === 'end') assert.match(body, /needs 6 more.*hits for 3 plus.*have 4 hit points/)
			if (key === 'defend') {
				assert.match(body, /hits for 3,.*have 4 hit points.*blocks 3\./)
				// taking it really is the end
				const lost = apply(g, answer(null))
				assert.deepEqual([lost.phase, lost.winner], ['over', 'villain'])
			}
			if (key === 'bomber') {
				assert.match(body, /have 2 hit points left.*room for 5 more.*would finish you/)
				const q = g.queue[0]
				assert.ok(q.kind === 'choose' && /2 damage/.test(q.options[0]) && /1 threat/.test(q.options[1]))
				assert.equal(apply(g, answer(0)).winner, 'villain')
			}
			if (key === 'finish' && !g.queue[0]) {
				assert.match(body, /has 7 hit points left.*Paying now: \w/)
				assert.ok(inHand(g, '01086'), 'First Aid is there to be tempted by')
			}
			if (key === 'won') assert.deepEqual([g.phase, g.winner], ['over', 'heroes'])
		},
		CHAPTERS[8],
		TURN9,
	)
	assert.deepEqual([...new Set(shown)], WIN_LOSE.map((s) => s.key).filter((k) => k !== 'free'))
	assert.equal(over.winner, 'heroes')
})

test('chapter 9: the other way to lose, undo, and wandering off', () => {
	const step = (g: Game, from: string) => WIN_LOSE[lessonAt(WIN_LOSE, g, WIN_LOSE.findIndex((s) => s.key === from), UI)].key
	const go = (g: Game, ...keys: string[]) => keys.reduce(do9, g)
	const start = practiceGame(CHAPTERS[8])
	let g = start
	for (const key of Object.keys(TURN9)) {
		for (const s of WIN_LOSE.slice(WIN_LOSE.findIndex((s) => s.key === key) + 1)) assert.equal(step(g, s.key), key, `${key} undone, from ${s.key}`)
		g = go(g, key)
	}
	assert.equal(step(g, 'finish'), 'won')
	// 7 threat is the end, right then, as the lesson says
	const plan = structuredClone(go(start, 'justice', 'brain', 'small', 'kick'))
	plan.insts[plan.areas[0].main].thr = 6
	assert.equal(go(plan, 'end').winner, 'villain')
	// a defeat waits at "free" (behind the Defeat window); taking it back returns to the question
	const asked = go(start, 'justice', 'brain', 'small', 'kick', 'end')
	assert.equal(step(apply(asked, answer(null)), 'defend'), 'free')
	assert.equal(step(asked, 'free'), 'defend')
	// whatever else he does, the lesson goes on and points at something, until the game is over
	const ways: [string, string[], (g: Game) => Intent][] = [
		['ends at once', [], TURN9.end],
		['kicks first', [], TURN9.kick],
		['goes home', [], () => ({ t: 'flip', player: 0 })],
		['thwarts instead', ['justice', 'brain'], (x) => ({ t: 'basic', player: 0, power: 'thwart', target: x.areas[0].main })],
		['says no', ['justice'], () => answer(1)],
		['keeps the kick', ['justice', 'brain', 'small'], TURN9.end],
		['ends before the last kick', ['justice', 'brain', 'small', 'kick', 'end', 'defend', 'bomber'], TURN9.end],
		['kicks the Bomber', ['justice', 'brain', 'small', 'kick', 'end', 'defend', 'bomber'], TURN9.kick],
	]
	for (const [name, before, move] of ways) {
		let x = go(start, ...before)
		x = apply(x, move(x))
		if (name === 'kicks the Bomber') x = apply(x, answer(foe(x, '01110')!.uid))
		let k = 0
		const seen: string[] = []
		for (let n = 0; n < 80 && x.phase !== 'over'; n++) {
			k = lessonAt(WIN_LOSE, x, k, UI)
			const s = WIN_LOSE[k]
			seen.push(s.key)
			assert.ok(!['won', 'others', 'recap'].includes(s.key), `${name}: ${seen}`)
			bodyOf(WIN_LOSE, s.key, x)
			if (s.target) assert.notEqual(s.target(x), null, `${name}: ${s.key} points at nothing`)
			if (s.next) k++
			else if (s.key !== 'free') x = do9(x, s.key)
			else {
				const q = x.queue[0]
				if (q) x = apply(x, answer(q.kind === 'choose' ? 0 : ((q as { options?: number[] }).options?.[0] ?? null)))
				else x = apply(x, x.players[0].form === 'hero' && !x.insts[x.players[0].ident].ex && attackTargets(x, 0).length ? { t: 'basic', player: 0, power: 'attack', target: attackTargets(x, 0)[0] } : TURN9.end(x))
			}
		}
		assert.equal(x.phase, 'over', `${name}: ${seen}`)
		assert.equal(step(x, 'free'), x.winner === 'heroes' ? 'won' : 'free', name)
	}
})

// ------------------------------------------------------------------ chapter 10: getting around the app

const TURN10: Record<string, (g: Game) => Intent> = {
	flip: () => ({ t: 'flip', player: 0 }),
	fury: playIt('01084'),
	choose: () => answer(2),
	yours: () => answer(1),
	end: () => ({ t: 'endTurn', player: 0, discard: [] }),
	question: () => answer(null),
	leave: (g) => ({ t: 'tool', player: 0, uid: Object.values(g.insts).find((x) => x.code === '01084')!.uid, op: 'discard' }),
}
/** The steps that wait until something was opened, and what. */
const LOOKS: Record<string, string> = { read: 'card', pile: 'pile', log: 'log', rules: 'rules', look: 'hand' }

/** Plays chapter 10 with undo and windows; `moves` are what this player does differently, once each. */
function around(other: Record<string, (g: Game) => Intent> = {}, see: (key: string, g: Game) => void = () => {}) {
	const moves = { ...other }
	const history = [practiceGame(CHAPTERS[9])]
	let k = 0
	let seen: string[] = []
	const shown: string[] = []
	for (let n = 0; n < 80; n++) {
		const g = history.at(-1)!
		const to = lessonAt(AROUND_APP, g, k, { ...UI, seen })
		if (to !== k) seen = []
		k = to
		const s = AROUND_APP[k]
		if (shown.at(-1) !== s.key) shown.push(s.key)
		see(s.key, g)
		if (s.target) assert.notEqual(s.target(g), null, `${s.key} points at nothing`)
		bodyOf(AROUND_APP, s.key, g)
		if (k === AROUND_APP.length - 1) return { g, shown }
		const move = moves[s.key] ?? TURN10[s.key]
		if (moves[s.key]) {
			history.push(apply(g, move(g)))
			delete moves[s.key]
		} else if (s.next) k++
		else if (LOOKS[s.key]) seen.push(LOOKS[s.key])
		else if (s.key === 'undo') (history.pop(), seen.push('undo'))
		else history.push(apply(g, move(g)))
	}
	assert.fail(`stuck: ${shown}`)
}

test('chapter 10: every step comes and is true', () => {
	const { shown } = around({}, (key, g) => {
		const p = g.players[0]
		if (key === 'story') {
			assert.deepEqual([g.round, g.phase, p.form, g.queue.length], [2, 'player', 'alter', 0])
			assert.deepEqual(p.hand.map((u) => g.insts[u].code), AROUND_HAND)
		}
		if (key === 'pile') assert.ok(p.discard.length >= 4 && g.areas[0].encDiscard.length > 0)
		if (key === 'undo') assert.throws(() => apply(g, { t: 'flip', player: 0 })) // once a turn
		if (key === 'fury') assert.match(bodyOf(AROUND_APP, key, g), /Paying now: Strength, Energy\.$/)
		if (key === 'choose') assert.equal((g.queue[0] as { options: string[] }).options.length, 3)
		// Nick Fury's last line is still done by hand; if this fails because he now leaves by himself, the chapter needs another card
		if (key === 'yours') assert.match((g.queue[0] as { lines: string[] }).lines.join(), /end of the round/)
		if (key === 'leave') assert.deepEqual([g.round, g.phase, g.queue.length], [3, 'player', 0])
		if (key === 'tools') assert.ok(p.discard.some((u) => g.insts[u].code === '01084'))
	})
	assert.deepEqual(shown, AROUND_APP.map((s) => s.key).filter((k) => k !== 'question'))
})

test('chapter 10: undo, a reload, and wandering off', () => {
	const step = (g: Game, from: string, seen: string[] = []) => AROUND_APP[lessonAt(AROUND_APP, g, AROUND_APP.findIndex((s) => s.key === from), { ...UI, seen })].key
	let g = practiceGame(CHAPTERS[9])
	assert.equal(step(g, 'log'), 'log') // what was opened is forgotten on a reload: it only waits for its own window
	assert.equal(step(g, 'undo'), 'flip')
	assert.equal(step(g, 'undo', ['undo']), 'look')
	for (const key of ['fury', 'choose', 'yours', 'end', 'leave']) {
		for (const s of AROUND_APP.slice(AROUND_APP.findIndex((s) => s.key === key) + 1)) assert.equal(step(g, s.key).replace('help', 'yours'), key, `${key} undone, from ${s.key}`)
		g = apply(g, TURN10[key](g))
	}
	const ways: Record<string, Record<string, (g: Game) => Intent>> = {
		'ends at once': { read: TURN10.end },
		'plays him at once': { read: TURN10.fury },
		'plays him from his window': { look: TURN10.fury },
		'fights as Spider-Man': { look: TURN10.flip, question: TURN10.question },
		'less threat': { choose: () => answer(0) },
		'three cards': { choose: () => answer(1) },
		'kicks first': { undo: playIt('01005') },
		'sends him away early': { end: (x) => (Object.values(x.insts).some((i) => i.code === '01084' && i.zone === 'play') ? TURN10.leave(x) : TURN10.end(x)) },
	}
	for (const [name, moves] of Object.entries(ways)) {
		try {
			const r = around(moves)
			assert.equal(r.shown.at(-1), 'recap', name)
		} catch (e) {
			assert.fail(`${name}: ${(e as Error).message}`)
		}
	}
})
