// Plays the guided New game through the wizard's pages, and checks what it says against the cards.
import assert from 'node:assert/strict'
import test from 'node:test'
import { ASPECTS, card, CARDS, heroes, scenarioById, scenarios } from '../data/data'
import { deckCodes, packAspect, PRECONS, preconDeck } from '../engine/decks'
import { newGame } from '../engine/engine'
import { CHAPTERS, lessonAt, stepBefore } from './chapters'
import { FIRST_GAME, FIRST_GAME_STEPS as STEPS, FIRST_HEROES, FIRST_VILLAINS, type Wiz } from './firstGame'

const START: Wiz = { page: 0, mode: 'solo', hero: 'spider_man', scenario: 'rhino', mods: ['bomb_scare'], pickedHero: false, pickedVillain: false, replaces: false }
const k = (key: string) => STEPS.findIndex((s) => s.key === key)
const at = (w: Wiz, key: string) => STEPS[lessonAt(STEPS, w, k(key), null)].key
const text = (x: string | ((w: Wiz) => string) | undefined, w: Wiz) => (typeof x === 'function' ? x(w) : x ?? '')
const body = (key: string, w: Partial<Wiz> = {}) => text(STEPS[k(key)].body, { ...START, ...w })

test('the guided New game: every step comes, in order, and it ends on Start', () => {
	const MOVES: Record<string, Partial<Wiz>> = { solo: { page: 1 }, hero: { hero: 'she_hulk', pickedHero: true }, deck: { page: 2 }, villain: { pickedVillain: true }, fight: { page: 3 } }
	let w = START
	let i = 0
	const shown: string[] = []
	for (;;) {
		i = lessonAt(STEPS, w, i, null)
		const s = STEPS[i]
		shown.push(s.key)
		if (s.key === 'start') break
		if (s.next) i++
		else {
			assert.ok(MOVES[s.key], `${s.key}: nobody told the test what to do`)
			w = { ...w, ...MOVES[s.key] }
			assert.notEqual(lessonAt(STEPS, w, i, null), i, `${s.key} moves on`)
		}
	}
	assert.deepEqual(shown, STEPS.map((s) => s.key))
	assert.equal(new Set(shown).size, shown.length)
	assert.ok(!CHAPTERS.some((c) => c.key === FIRST_GAME.key))
})

test('the guided New game: going back a page, running ahead, other choices', () => {
	assert.equal(at({ ...START, page: 0, pickedHero: true }, 'deck'), 'solo')
	assert.equal(at({ ...START, page: 1, pickedHero: true }, 'villains'), 'deck')
	assert.equal(at({ ...START, page: 2, pickedHero: true, pickedVillain: true }, 'start'), 'fight')
	assert.equal(at({ ...START, page: 1 }, 'hello'), 'heroes')
	assert.equal(at({ ...START, page: 2 }, 'aspects'), 'villains')
	assert.equal(at({ ...START, page: 3 }, 'villains'), 'level')
	assert.equal(at({ ...START, page: 3, mods: [] }, 'modular'), 'start')
	assert.equal(stepBefore(STEPS, { ...START, page: 1 }, k('heroes'), null), -1)
	const two = { ...START, mode: 'two' }
	assert.equal(at(two, 'solo'), 'solo')
	assert.equal(STEPS[k('solo')].target!(two), '.mode-card.m-solo')
	assert.match(body('start', { replaces: true }), /takes the place/)
	assert.doesNotMatch(body('start'), /takes the place/)
	// every hero and villain has something to say
	for (const p of PRECONS) assert.ok(text(STEPS[k('deck')].title, { ...START, hero: p.set }) && body('deck', { hero: p.set }))
	for (const s of scenarios()) assert.ok(body('fight', { scenario: s.id }) && body('level', { scenario: s.id }))
})

test('the guided New game: what it says is true', () => {
	const face = (set: string) => card(heroes().find((h) => h.set === set)!.code)
	assert.deepEqual(Object.keys(FIRST_HEROES).map(packAspect).sort(), [...ASPECTS].sort(), 'one hero for each aspect')
	assert.match(face('spider_man').x!, /villain initiates an attack against you, draw 1 card/)
	const cm = face('captain_marvel')
	assert.deepEqual([cm.hp, cm.atk, cm.thw], [12, 2, 2])
	const first = Object.keys(FIRST_HEROES).map(face)
	const sh = face('she_hulk')
	assert.deepEqual([sh.hp, sh.atk, sh.hand], [15, 3, 4])
	assert.ok(first.every((c) => c === sh || (c.hp! < 15 && Number(c.atk) < 3 && c.hand! > 4)))
	assert.match(face('black_panther').x!, /Retaliate 1/)
	assert.match(card('01113').x!, /1 additional boost card/)
	assert.match(card('01116b').x!, /until a minion is discarded. Put that minion into play/)
	assert.match(card('01134').x!, /top card of your deck into play facedown/)
	assert.equal(CARDS.filter((c) => c.st === 'expert').reduce((n, c) => n + c.q, 0), 3, 'three Expert cards')
	assert.match(body('level'), /Rhino I, then II.*II, then III/)
	assert.match(body('modular'), /Bomb Scare/)
	// each of these games starts
	for (const hero of Object.keys(FIRST_HEROES))
		for (const scenario of Object.keys(FIRST_VILLAINS)) {
			const g = newGame({ mode: 'coop', seed: 7, players: [{ name: hero, hero, deck: deckCodes(preconDeck(hero)), area: 0 }], areas: [{ scenario, modular: scenarioById(scenario)!.modular, expert: false }] })
			assert.equal(g.phase, 'setup')
		}
})
