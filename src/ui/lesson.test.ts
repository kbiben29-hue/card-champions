// Plays the tutorial's stacked games through the engine, the way the lesson asks and the ways a beginner might wander off.
import assert from 'node:assert/strict'
import test from 'node:test'
import { card, scenarioById } from '../data/data'
import { apply, handSize, payFor, stat, threshold, type Game, type Intent } from '../engine/engine'
import { CHAPTERS, doneFrom, lessonAt, placeFrom, placeKey, practiceGame, stepBefore } from './chapters'
import { FIRST_HAND, FIRST_TURN, type LessonStep } from './lesson'
import { VILLAIN_TURN } from './villainTurn'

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
