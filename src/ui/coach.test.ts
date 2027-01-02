// The coach: what it suggests is always allowed, it knows no more than the player, and its reasons come in the right order.
import assert from 'node:assert/strict'
import test from 'node:test'
import { card, scenarios } from '../data/data'
import { autoIntent } from '../engine/autoplay'
import { deckCodes, preconDeck, PRECONS } from '../engine/decks'
import { apply, newGame, stat, threshold, type Game } from '../engine/engine'
import { adviceFor, comingThreat } from './coach'
import { me, rhino, stackHand } from './lesson'

const start = (hero = 'spider_man', scenario = scenarios().find((s) => s.id === 'rhino')!, seed = 5) =>
	newGame({ mode: 'coop', seed, players: [{ name: 'Kris', hero, deck: deckCodes(preconDeck(hero)), area: 0 }], areas: [{ scenario: scenario.id, modular: scenario.modular.slice(0, scenario.modularCount), expert: false }] })
/** Spider-Man in hero form in his first turn, with this hand. */
function table(hand: string[], form: 'hero' | 'alter' = 'hero'): Game {
	let g = start()
	stackHand(g, hand)
	g = apply(g, { t: 'mulligan', player: 0, cards: [] })
	// (the mulligan drew back up to six)
	g.players[0].deck.push(...g.players[0].hand.splice(hand.length))
	for (const u of g.players[0].deck) g.insts[u].zone = 'deck'
	return form === 'hero' ? apply(g, { t: 'flip', player: 0 }) : g
}
const main = (g: Game) => g.insts[g.areas[0].main]
const minion = (g: Game, code: string) => {
	const x = Object.values(g.insts).find((i) => i.code === code && i.zone === 'encDeck')!
	g.areas[0].encDeck = g.areas[0].encDeck.filter((u) => u !== x.uid)
	return Object.assign(x, { zone: 'engaged', ctrl: 0 })
}

test('the coach: every suggestion is allowed, in every scenario and with every ready-made deck', () => {
	const all = scenarios()
	const n = Math.max(all.length, PRECONS.length)
	let moves = 0
	for (let k = 0; k < n; k++) {
		let g = start(PRECONS[k % PRECONS.length].set, all[k % all.length], k + 1)
		for (let step = 0; step < 50 && g.phase !== 'over'; step++) {
			const a = adviceFor(g, 0)
			if (a) {
				assert.ok(a.what && a.why, 'a move comes with its reason')
				assert.doesNotMatch(a.what + a.why, /undefined|NaN|null|for only Infinity/)
				for (const u of a.uids) assert.ok(g.insts[u])
			}
			if (a?.intent) {
				moves++
				g = apply(g, a.intent) // throws when it isn't allowed
			} else {
				assert.ok(g.queue[0], 'in your own turn there is always a move')
				try {
					g = apply(g, autoIntent(g)!)
				} catch {
					break // the autoplayer is stuck, not the coach
				}
			}
		}
	}
	assert.ok(moves > 1000)
})

test('the coach never knows more than the player: hidden cards change nothing', () => {
	let g = start()
	for (let step = 0; step < 60 && g.phase !== 'over'; step++) {
		const other = structuredClone(g)
		other.players[0].deck.reverse()
		other.areas[0].encDeck.reverse()
		other.rng += 99
		const a = adviceFor(g, 0)
		assert.deepEqual(adviceFor(other, 0), a)
		g = apply(g, a?.intent ?? autoIntent(g)!)
	}
	// a Drone is a card of yours, facedown: it is never named
	g = table(['01088', '01089', '01090'])
	const d = g.insts[g.players[0].deck[0]]
	g.players[0].deck.shift()
	Object.assign(d, { zone: 'engaged', ctrl: 0, facedown: true })
	const a = adviceFor(g, 0)!
	assert.match(a.what, /a Drone/)
	assert.ok(!(a.what + a.why).includes(card(d.code).n))
})

test('the coach: first win, then the main scheme, then minions, then the villain', () => {
	// Strength, Energy, Genius, Swinging Web Kick
	const HAND = ['01090', '01088', '01089', '01005']
	let g = table(HAND)
	assert.match(adviceFor(g, 0)!.why, /Rhino/)
	const shocker = minion(g, '01103')
	assert.ok(adviceFor(g, 0)!.uids.includes(shocker.uid), 'a minion before the villain')
	main(g).thr = threshold(g, 0) - comingThreat(g, 0)
	let a = adviceFor(g, 0)!
	assert.equal(a.act, 'thwart')
	assert.match(a.why, /you lose the game/)
	assert.ok(main(apply(g, a.intent!)).thr < main(g).thr)
	// Rhino II with 2 hit points left: nothing else matters
	g.areas[0].vStage = 1
	rhino(g).code = g.areas[0].villainSeq[1]
	rhino(g).dmg = stat(g, rhino(g).uid, 'hp') - 2
	a = adviceFor(g, 0)!
	assert.equal(a.act, 'attack')
	assert.match(a.why, /you win/)
	g = apply(g, a.intent!)
	assert.equal(g.winner, 'heroes')
})

test('the coach: resting, changing form, and a stun', () => {
	// hurt as Peter Parker, with room on the main scheme: rest
	let g = table(['01088'], 'alter')
	assert.equal(adviceFor(g, 0)!.act, 'flip')
	me(g).dmg = 7
	assert.equal(adviceFor(g, 0)!.act, 'recover')
	// as Spider-Man with everything used: out of danger
	g = table(['01088'])
	me(g).dmg = 7
	me(g).ex = true
	g.players[0].flippedThisRound = false // (a later turn)
	let a = adviceFor(g, 0)!
	assert.equal(a.act, 'flip')
	assert.match(a.why, /3 hit points left/)
	// … but not when the plan would be finished by it
	main(g).thr = threshold(g, 0) - 2
	assert.notEqual(adviceFor(g, 0)!.act, 'flip')
	// stunned: the kick would be wasted
	g = table(['01090', '01088', '01089', '01005'])
	me(g).stun = 1
	a = adviceFor(g, 0)!
	assert.equal(a.act, 'attack')
	assert.match(a.why, /stun/)
})

test('the coach: to defend or not', () => {
	const attacked = (dmg: number) => {
		let g = table(['01088'])
		me(g).dmg = dmg
		g = apply(g, { t: 'endTurn', player: 0 })
		while (g.queue[0] && g.queue[0].kind !== 'defend') g = apply(g, { t: 'answer', player: 0, value: null })
		return adviceFor(g, 0)!
	}
	assert.match(attacked(0).what, /Don’t defend/)
	assert.match(attacked(7).what, /Defend with Spider-Man/)
})
