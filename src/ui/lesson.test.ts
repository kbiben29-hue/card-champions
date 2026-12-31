// Plays the tutorial's stacked games through the engine, the way the lesson asks and the ways a beginner might wander off.
import assert from 'node:assert/strict'
import test from 'node:test'
import { card, scenarioById } from '../data/data'
import { apply, handSize, stat, threshold, type Game } from '../engine/engine'
import { CHAPTERS, doneFrom, lessonAt, placeFrom, placeKey, practiceGame, stepBefore } from './chapters'
import { FIRST_HAND, FIRST_TURN } from './lesson'

const UI = { aiming: false, ending: false }
const at = (key: string) => FIRST_TURN.findIndex((s) => s.key === key)
const keep = (g: Game, cards: number[] = []) => apply(g, { t: 'mulligan', player: 0, cards })

/** Follows chapter 1 to its last step. */
function follow(see: (key: string, g: Game) => void = () => {}) {
	let g = practiceGame(CHAPTERS[0])
	let k = 0
	const shown: string[] = []
	for (let n = 0; n < 60; n++) {
		k = lessonAt(FIRST_TURN, g, k, UI)
		const s = FIRST_TURN[k]
		shown.push(s.key)
		see(s.key, g)
		const t = s.target?.(g)
		assert.notEqual(t, null, `${s.key} points at nothing`)
		const u = t?.match(/data-uid="(\d+)"/)?.[1]
		if (u) assert.ok(g.insts[Number(u)], `${s.key}: its card is on the table`)
		if (t?.includes('.tray')) assert.ok(g.queue[0], `${s.key}: a question is open`)
		if (k === FIRST_TURN.length - 1) return { g, shown }
		if (s.next) k++
		else if (s.key === 'keep') g = keep(g)
		else assert.fail(`${s.key}: nobody told the test what to do`)
	}
	assert.fail(`stuck on ${FIRST_TURN[k]?.key}`)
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
			assert.equal(g.insts[ar.main].thr, 0)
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
	})
	assert.equal(g.phase, 'player')
	assert.equal(g.queue.length, 0)
})

test('chapter 1: undo goes back to the hand, a mulligan goes on', () => {
	const g = practiceGame(CHAPTERS[0])
	assert.equal(lessonAt(FIRST_TURN, g, at('ready'), UI), at('keep'))
	assert.equal(lessonAt(FIRST_TURN, keep(g, g.players[0].hand.slice(0, 2)), at('keep'), UI), at('ready'))
	// Back never asks for something already done
	assert.equal(stepBefore(FIRST_TURN, keep(g), at('ready'), UI), at('hand'))
	assert.equal(stepBefore(FIRST_TURN, g, 0, UI), -1)
})

test('the saved place and ticks survive anything', () => {
	for (let k = 0; k <= FIRST_TURN.length; k++) assert.equal(placeFrom(FIRST_TURN, placeKey(FIRST_TURN, k)), k)
	assert.equal(placeFrom(FIRST_TURN, null), 0)
	assert.equal(placeFrom(FIRST_TURN, 'gone'), FIRST_TURN.length)
	assert.deepEqual(doneFrom('{oops'), [])
	assert.deepEqual(doneFrom('["first-turn",3]'), ['first-turn'])
})
