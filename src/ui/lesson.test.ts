// Plays the tutorial's stacked games through the engine, the way the lesson asks and the ways a beginner might wander off.
import assert from 'node:assert/strict'
import test from 'node:test'
import { card, scenarioById } from '../data/data'
import { apply, handSize, payFor, stat, threshold, type Game, type Intent } from '../engine/engine'
import { CHAPTERS, doneFrom, lessonAt, placeFrom, placeKey, practiceGame, stepBefore } from './chapters'
import { FIRST_HAND, FIRST_TURN } from './lesson'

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

/** Follows chapter 1 to its last step. */
function follow(see: (key: string, g: Game) => void = () => {}) {
	let g = practiceGame(CHAPTERS[0])
	let k = 0
	let ui = UI
	const shown: string[] = []
	for (let n = 0; n < 60; n++) {
		k = lessonAt(FIRST_TURN, g, k, ui)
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
		else if (s.key === 'end') ui = ENDING
		else if (MOVES[s.key]) g = play(g, s.key)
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
