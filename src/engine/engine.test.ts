import { test } from 'node:test'
import assert from 'node:assert/strict'
import { card, CARDS, heroes, scenarios, setCards } from '../data/data'
import { cardFilter, topShown, countOf, pileCards, actionsFor, encTopShown, asIfInHand, discard, allyLimit, apply, attachTargets, attackTargets, costOf, handSize, named, payFor, newGame, resourcesOf, playProblem, toonsToPlay, removeThreat, resolveSteps, stat, thwartTargets, threshold, kw, hasTrait, icons, type Game, type Intent  } from './engine'
import { autoIntent } from './autoplay'
import { deckCodes, starterDeck } from './decks'
import { parse } from './text'

const ASP = ['aggression', 'justice', 'leadership', 'protection']
function game(scenario = 'rhino', heroSets = ['spider_man'], seed = 1, mode: 'coop' | 'pvp' = 'coop'): Game {
	const players = heroSets.map((h, i) => ({ name: `P${i + 1}`, hero: h, deck: deckCodes(starterDeck(h, ASP[i % 4], null, seed)), area: mode === 'pvp' ? i : 0 }))
	const sc = scenarios().find((s) => s.id === scenario)!
	const areas = mode === 'pvp' ? [{ scenario: 'captain_america_leader', modular: [], expert: false }, { scenario: 'iron_man_leader', modular: [], expert: false }] : [{ scenario, modular: sc.modular.slice(0, sc.modularCount), expert: false }]
	return newGame({ mode, seed, players, areas })
}
/** keep only the prompts we want; answers mulligans */
function ready(g: Game): Game {
	while (g.queue[0]?.kind === 'mulligan') g = apply(g, { t: 'mulligan', player: g.queue[0].who, cards: [] })
	while (g.queue.length && g.phase !== 'player') g = apply(g, autoIntent(g)!)
	return g
}
function playOut(g: Game, max = 3000): Game {
	let n = 0
	while (g.phase !== 'over' && n++ < max) {
		const it: Intent | null = autoIntent(g)
		if (!it) throw new Error(`stuck: phase ${g.phase}, jobs ${g.jobs.map((j) => j.k)}`)
		try {
			g = apply(g, it)
		} catch (e) {
			if (it.t === 'play' || it.t === 'basic' || it.t === 'ally' || it.t === 'flip') g = apply(g, { t: 'endTurn', player: it.player })
			else throw e
		}
	}
	return g
}

test('the card data has every hero and scenarios to play', () => {
	assert.ok(heroes().length >= 70)
	assert.ok(scenarios().length >= 55)
	assert.equal(card('01001a').n, 'Spider-Man')
})

test('the text reader understands common card text', () => {
	const kick = parse(card('01005')).abilities[0]
	assert.equal(kick.tag, 'attack')
	assert.deepEqual(kick.steps, [{ k: 'dmg', n: 8, to: 'enemy' }])
	const shooter = parse(card('01008'))
	assert.equal(shooter.uses, 3)
	assert.equal(shooter.abilities[0].timing, 'resource')
	const merc = parse(card('01101'))
	assert.equal(merc.keywords.guard, true)
	const sense = parse(card('01001a')).abilities[0]
	assert.equal(sense.window, 'villainAttacksYou')
})

test('setup: alter-ego form, hand of 6, villain with hit points per player, main scheme 1B', () => {
	const g = ready(game())
	const p = g.players[0]
	assert.equal(p.form, 'alter')
	assert.equal(p.hand.length, 6)
	assert.equal(g.phase, 'player')
	const v = g.insts[g.areas[0].villain]
	assert.equal(card(v.code).n, 'Rhino')
	assert.equal(stat(g, v.uid, 'hp'), 14)
	assert.equal(card(g.insts[g.areas[0].main].code).stage, '1B')
})

test('hero basic attack damages the villain and exhausts the hero', () => {
	let g = ready(game())
	g = apply(g, { t: 'flip', player: 0 })
	const v = g.areas[0].villain
	g = apply(g, { t: 'basic', player: 0, power: 'attack', target: v })
	assert.equal(g.insts[v].dmg, 2)
	assert.equal(g.insts[g.players[0].ident].ex, true)
	assert.throws(() => apply(g, { t: 'basic', player: 0, power: 'thwart', target: g.areas[0].main }))
})

test('a stunned hero removes the stun instead of attacking; tough stops damage', () => {
	let g = ready(game())
	g = apply(g, { t: 'flip', player: 0 })
	g.insts[g.players[0].ident].stun = 1
	const v = g.areas[0].villain
	g = apply(g, { t: 'basic', player: 0, power: 'attack', target: v })
	assert.equal(g.insts[v].dmg, 0)
	assert.equal(g.insts[g.players[0].ident].stun, 0)
	g.insts[g.players[0].ident].ex = false
	g.insts[v].tough = 1
	g = apply(g, { t: 'basic', player: 0, power: 'attack', target: v })
	assert.equal(g.insts[v].dmg, 0)
	assert.equal(g.insts[v].tough, 0)
})

test('guard minions stop attacks on the villain; crisis stops thwarting the main scheme', () => {
	let g = ready(game())
	g = apply(g, { t: 'flip', player: 0 })
	const merc = Object.values(g.insts).find((x) => x.code === '01101')!
	merc.zone = 'engaged'
	merc.ctrl = 0
	assert.ok(!attackTargets(g, 0).includes(g.areas[0].villain))
	assert.ok(attackTargets(g, 0).includes(merc.uid))
	const crowd = Object.values(g.insts).find((x) => x.code === '01108')
	if (crowd) {
		crowd.zone = 'side'
		crowd.thr = 2
		assert.ok(!thwartTargets(g, 0).includes(g.areas[0].main))
	}
})

test('the villain phase adds threat and the villain schemes against an alter ego', () => {
	let g = ready(game())
	const main = g.areas[0].main
	const before = g.insts[main].thr
	g = apply(g, { t: 'endTurn', player: 0 })
	while (g.queue.length) g = apply(g, autoIntent(g)!)
	// 1 escalation threat + Rhino's SCH 1 + boost
	assert.ok(g.insts[main].thr >= before + 2, `threat ${g.insts[main].thr}`)
	assert.equal(g.round, 2)
	assert.equal(g.phase, 'player')
})

test('resource cards pay for cards; events go to the discard pile', () => {
	let g = ready(game())
	g = apply(g, { t: 'flip', player: 0 })
	const p = g.players[0]
	const ev = p.hand.find((u) => card(g.insts[u].code).t === 'event' && !playProblem(g, 0, u))
	if (ev !== undefined) {
		const before = p.hand.length
		g = apply(g, { t: 'play', player: 0, uid: ev, pay: [] })
		while (g.queue.length && g.queue[0].kind !== 'mulligan') g = apply(g, autoIntent(g)!)
		assert.ok(g.players[0].hand.length < before)
		assert.ok(g.players[0].discard.includes(ev))
	}
})

test('every scenario sets up and plays out without errors', () => {
	const hs = heroes()
	scenarios().forEach((s, k) => {
		const h = [hs[k % hs.length].set, hs[(k * 7 + 3) % hs.length].set].slice(0, 1 + (k % 2))
		const g = playOut(game(s.id, h, k + 1, 'coop'))
		assert.ok(g.phase === 'over' || g.round > 1, s.id)
	})
})

test('every hero sets up and plays a game', () => {
	for (const [k, h] of heroes().entries()) {
		const g = playOut(game(['rhino', 'klaw', 'ultron'][k % 3], [h.set], k + 3))
		assert.ok(g.round >= 1, h.set)
	}
})

test('Civil War: two teams, each against the other leader, play out', () => {
	let g = game('rhino', ['iron_man', 'captain_america'], 5, 'pvp')
	assert.equal(g.areas.length, 2)
	assert.ok(g.insts[g.areas[0].villain].code.startsWith('561'))
	assert.ok(Object.values(g.insts).some((x) => x.zone === 'side' && card(x.code).n === 'Choosing Sides'))
	g = playOut(g)
	assert.equal(g.phase, 'over')
	assert.ok(g.winner)
})

test('the text reader: "instead if", "for each", drones, encounter searches', () => {
	// "(8 damage instead if you have the Aerial trait)": the game checks the trait itself
	const punch = parse(card('01032')).abilities[0].steps[0]
	assert.equal(punch.k, 'ifTrait')
	if (punch.k === 'ifTrait') {
		assert.deepEqual(punch.yes, [{ k: 'dmg', n: 8, to: 'enemy' }])
		assert.deepEqual(punch.no, [{ k: 'dmg', n: 4, to: 'enemy' }])
	}
	assert.deepEqual(parse(card('01144a')).abilities[0].steps, [{ k: 'drone', n: 1, each: true, first: false }])
	const repair = parse(card('01146')).abilities[0].steps
	assert.deepEqual(repair[0], { k: 'heal', n: { mul: 2, count: 'Drone minion engaged with you' }, who: 'villain' })
	const legions = parse(card('01180')).abilities[0].steps
	assert.equal(legions[0].k, 'ifInPlay')
	assert.ok(parse(card('01180')).abilities.every((a) => a.steps.every((st) => st.k !== 'manual')))
})

test('drones: facedown 1/1/1 minions that go back to their owner\'s discard pile', () => {
	let g = ready(game('ultron'))
	const deck = g.players[0].deck.length
	g = resolveSteps(g, [{ k: 'drone', n: 1, each: true }], { area: 0, player: 0, src: g.areas[0].main })
	const drone = Object.values(g.insts).find((x) => x.facedown)!
	assert.ok(drone)
	assert.equal(g.players[0].deck.length, deck - 1)
	assert.equal(drone.zone, 'engaged')
	assert.equal(stat(g, drone.uid, 'hp'), 1)
	assert.equal(stat(g, drone.uid, 'sch'), 1)
	g = resolveSteps(g, [{ k: 'dmg', n: 1, to: 'that' }], { area: 0, player: 0, src: g.areas[0].main, that: drone.uid })
	assert.equal(g.insts[drone.uid].zone, 'discard')
	assert.equal(g.insts[drone.uid].facedown, false)
})

test('encounter searches put a named minion into play; "if X is not in play" checks first', () => {
	let g = ready(game('crossbones'))
	const steps = parse(card('01180')).abilities[0].steps
	const ctx = { area: 0, player: 0, src: g.areas[0].main }
	if (!named(g, 0, 'Madame Hydra').length) {
		g = resolveSteps(g, steps.slice(0, 1), ctx)
		while (g.queue.length && g.queue[0].kind !== 'mulligan' && g.phase === 'player' && g.queue[0].kind !== 'manual') g = apply(g, autoIntent(g)!)
	}
	const mh = named(g, 0, 'Madame Hydra')
	assert.equal(mh.length, 1)
	assert.equal(g.insts[mh[0]].zone, 'engaged')
	// a second time: she's already there, nothing happens
	const before = Object.values(g.insts).filter((x) => x.zone === 'engaged').length
	g = resolveSteps(g, steps.slice(0, 1), ctx)
	assert.equal(Object.values(g.insts).filter((x) => x.zone === 'engaged').length, before)
})

test('shield: the villain can\'t take damage this phase; "the players win the game"', () => {
	let g = ready(game())
	const v = g.areas[0].villain
	const ctx = { area: 0, player: 0, src: v }
	g = resolveSteps(g, [{ k: 'shield' }, { k: 'dmg', n: 3, to: 'villain' }], ctx)
	assert.equal(g.insts[v].dmg, 0)
	g = resolveSteps(g, [{ k: 'win' }], ctx)
	assert.equal(g.phase, 'over')
	assert.equal(g.winner, 'heroes')
})

test('attack-time text: "+2 ATK for this attack", Special abilities, spending a coloured resource', () => {
	const kang = parse(card('11001')).abilities[0].steps[0]
	assert.equal(kang.k, 'choose')
	if (kang.k === 'choose') assert.deepEqual(kang.options[1].steps, [{ k: 'attackPlus', n: 2, stat: 'atk' }])
	const slab = parse(card('40116')).abilities[0].steps
	assert.deepEqual(slab[1], { k: 'attackPlus', n: { mul: 1, count: 'growth counter on this card' }, stat: 'atk' })
	const hood = parse(card('24001')).abilities[0]
	assert.equal(hood.timing, 'special')
	assert.equal(hood.label, 'Foul Play')
	const kid = parse(card('49013')).abilities[0].steps[0]
	assert.equal(kid.k, 'choose')
	if (kid.k === 'choose') assert.deepEqual(kid.options[1].steps[0], { k: 'spendRes', r: 'm', n: 1 })

	let g = ready(game())
	const v = g.areas[0].villain
	// the villain attacks with +2 ATK from an interrupt-style step; nobody defends
	g.players[0].form = 'hero'
	const before = g.insts[g.players[0].ident].dmg
	g.jobs.push({ k: 'activate', area: 0, enemy: v, target: 0, mode: 'attack', step: 2, boosts: [], extra: 0, gains: [], prevent: null, plus: 2 })
	g = resolveSteps(g, [], { area: 0, player: 0, src: v })
	while (g.queue.length && g.queue[0].kind !== 'manual') g = apply(g, autoIntent(g)!)
	assert.equal(g.insts[g.players[0].ident].dmg - before, stat(g, v, 'atk') + 2)

	// spending a resource you don't have stops the rest of the effect
	g = ready(game())
	g.players[0].hand = g.players[0].hand.filter((u) => !card(g.insts[u].code).res?.includes('m') && !card(g.insts[u].code).res?.includes('w'))
	const thr = g.insts[g.areas[0].main].thr
	g = resolveSteps(g, [{ k: 'spendRes', r: 'm', n: 1 }, { k: 'threat', n: 3, on: 'main' }], { area: 0, player: 0, src: v })
	assert.equal(g.insts[g.areas[0].main].thr, thr)
})

test('the villain\'s stage number and counters on a named card count for "X"', () => {
	let g = ready(game())
	const v = g.areas[0].villain
	g.insts[v].dmg = 5
	g = resolveSteps(g, [{ k: 'heal', n: { mul: 2, count: 'villain stage' }, who: 'villain' }], { area: 0, player: 0, src: v })
	assert.equal(g.insts[v].dmg, 3) // Rhino I: heals 2
})

test('"choose and discard" lets you pick the card', () => {
	let g = ready(game())
	const hand = g.players[0].hand.length
	g = resolveSteps(g, [{ k: 'discardHand', n: 1, random: false, each: false }], { area: 0, player: 0, src: g.areas[0].main })
	assert.equal(g.queue[0]?.kind, 'searchPick')
	g = apply(g, autoIntent(g)!)
	assert.equal(g.players[0].hand.length, hand - 1)
})

test('encounter attachments add their printed stat modifier (Charge: +3 ATK)', () => {
	const g = ready(game())
	const v = g.areas[0].villain
	const base = stat(g, v, 'atk')
	const charge = Object.values(g.insts).find((x) => x.code === '01099')!
	charge.zone = 'attached'
	charge.host = v
	assert.equal(stat(g, v, 'atk'), base + 3)
})

test('"If that card\'s printed resource has:" rows follow the discarded card; "at the end of the round" waits', () => {
	const hulk = parse(card('01050')).abilities[0].steps
	assert.equal(hulk[1].k, 'branch')
	let g = ready(game())
	const v = g.areas[0].villain
	// put a known [mental] card on top of the deck: Hulk's mental row discards Hulk (the source)
	const pl = g.players[0]
	const mental = Object.values(g.insts).find((x) => x.owner === 0 && card(x.code).res === 'm' && pl.deck.includes(x.uid))
	if (mental) {
		pl.deck = [mental.uid, ...pl.deck.filter((u) => u !== mental.uid)]
		const src = pl.hand[0]
		pl.hand = pl.hand.slice(1)
		g.insts[src].zone = 'play'
		g = resolveSteps(g, hulk, { area: 0, player: 0, src })
		assert.equal(g.insts[src].zone, 'discard')
	}
	g = resolveSteps(g, [{ k: 'later', when: 'round', steps: [{ k: 'dmg', n: 2, to: 'villain' }] }], { area: 0, player: 0, src: v })
	assert.equal(g.later?.length, 1)
	assert.equal(g.insts[v].dmg, 0)
})

test('Morlock Siege: Hide! and the Morlocks are set aside; a villain deck; 3 routed villains win', () => {
	const sc = scenarios().find((x) => x.id === 'morlock_siege')!
	let g = newGame({ mode: 'coop', seed: 3, players: [{ name: 'K', hero: 'spider_man', deck: deckCodes(starterDeck('spider_man', 'justice', null, 1)) }], areas: [{ scenario: sc.id, modular: sc.modular.slice(0, 2), expert: false }] })
	g = apply(g, { t: 'mulligan', player: 0, cards: [] })
	const ar = g.areas[0]
	assert.equal(ar.villainDeck?.length, 6)
	assert.ok(!ar.encDeck.some((u) => ['Hide!', 'Morlock'].includes(card(g.insts[u].code).n)))
	const ctx = { area: 0, player: 0, src: ar.villain }
	for (let k = 0; k < 3; k++) {
		assert.equal(g.phase, 'player')
		g = resolveSteps(g, [{ k: 'dmg', n: 40, to: 'villain' }], ctx)
	}
	assert.equal(g.areas[0].routed?.length, 3)
	assert.equal(g.winner, 'heroes')
})

test('Knock, Knock: knock counters each villain phase; at 3 the scheme advances and Morlocks join you', () => {
	const sc = scenarios().find((x) => x.id === 'morlock_siege')!
	let g = newGame({ mode: 'coop', seed: 4, players: [{ name: 'K', hero: 'spider_man', deck: deckCodes(starterDeck('spider_man', 'justice', null, 1)) }], areas: [{ scenario: sc.id, modular: sc.modular.slice(0, 2), expert: false }] })
	g = apply(g, { t: 'mulligan', player: 0, cards: [] })
	const ar = g.areas[0]
	const knock = parse(card(g.insts[ar.main].code)).abilities.find((a) => /step one/i.test(a.trigger ?? ''))!
	assert.ok(knock.steps.every((st) => st.k !== 'manual'))
	for (let k = 0; k < 3; k++) g = resolveSteps(g, knock.steps, { area: 0, player: 0, src: ar.main })
	while (g.queue.length) g = apply(g, autoIntent(g)!)
	assert.equal(card(g.insts[g.areas[0].main].code).n, 'Mutant Massacre')
	const morlocks = Object.values(g.insts).filter((x) => x.zone === 'play' && card(x.code).n === 'Morlock')
	assert.equal(morlocks.length, 2) // single-player game: 2 Morlocks
	assert.ok(morlocks.every((x) => x.tough > 0)) // advanced by knock counters
	assert.ok(g.areas[0].encDeck.some((u) => card(g.insts[u].code).n === 'Hide!'))
	assert.equal(g.insts[g.areas[0].main].ctr, 0) // no stray acceleration
	// Mutant Massacre's Action: exhaust a Morlock ally → shuffle Hide! from the encounter discard pile back in
	const hide = g.areas[0].encDeck.find((u) => card(g.insts[u].code).n === 'Hide!')!
	g.areas[0].encDeck = g.areas[0].encDeck.filter((u) => u !== hide)
	g.areas[0].encDiscard.push(hide)
	g.insts[hide].zone = 'encDiscard'
	g.phase = 'player'
	g.active = 0
	const acts = actionsFor(g, 0, g.areas[0].main)
	assert.equal(acts.length, 1)
	assert.equal(acts[0].why, undefined)
	g = settle(apply(g, acts[0].intent))
	assert.equal(g.insts[hide].zone, 'encDeck')
	assert.equal(Object.values(g.insts).filter((x) => x.zone === 'play' && card(x.code).n === 'Morlock' && x.ex).length, 1)
})

// ───────── moments: phases, changing form, recovering, defending ─────────
/** a fresh card with this code, in this zone */
function put(g: Game, code: string, zone: 'play' | 'hand' | 'side' | 'env' | 'engaged' | 'attached', owner = 0, host?: number): number {
	const uid = g.next++
	g.insts[uid] = { uid, code, owner, ctrl: zone === 'side' || zone === 'env' ? -1 : 0, area: 0, zone, dmg: 0, thr: 0, ctr: 0, ex: false, stun: 0, conf: 0, tough: 0, host }
	if (zone === 'hand') g.players[owner].hand.push(uid)
	return uid
}
/** answer prompts (no cards, no defender unless told) until the player can act again */
function settle(g: Game, defend = false): Game {
	let n = 0
	while (g.queue.length && g.phase !== 'over' && n++ < 200) {
		const q = g.queue[0]
		const value = q.kind === 'defend' ? (defend ? q.options[0] : null) : q.kind === 'window' ? null : (autoIntent(g) as { value: number }).value
		g = apply(g, { t: 'answer', player: q.who, value })
	}
	return g
}
/** hero form, ready, nothing in hand, the villain attacks once */
function attacked(hero = 'spider_man', hand: string[] = [], play: string[] = []): { g: Game; ids: number[] } {
	let g = ready(game('rhino', [hero]))
	g = settle(apply(g, { t: 'flip', player: 0 }))
	for (const u of g.players[0].hand) g.insts[u].zone = 'deck'
	g.players[0].deck.push(...g.players[0].hand)
	g.players[0].hand = []
	for (const u of g.areas[0].encDeck) g.insts[u].code = '01186' // Advance: no star boost
	const ids = [...hand.map((c) => put(g, c, 'hand')), ...play.map((c) => put(g, c, 'play'))]
	return { g, ids }
}
const strike = (g: Game) => resolveSteps(g, [{ k: 'enemyAttacks', who: 'villain' }], { area: 0, player: 0, src: g.areas[0].villain })
const until = (g: Game, kind: string) => {
	let n = 0
	while (g.queue[0] && g.queue[0].kind !== kind && n++ < 20) g = apply(g, { t: 'answer', player: 0, value: null })
	return g
}

test('changing form: She-Hulk deals 2 damage when she changes to hero form, not to alter-ego', () => {
	let g = ready(game('rhino', ['she_hulk']))
	const v = g.areas[0].villain
	g = settle(apply(g, { t: 'flip', player: 0 }))
	assert.equal(g.insts[v].dmg, 2)
	g.players[0].flippedThisRound = false
	g = settle(apply(g, { t: 'flip', player: 0 }))
	assert.equal(g.insts[v].dmg, 2)
})

test('"when you change to hero form" works although it is printed on the alter-ego side', () => {
	let g = ready(game('rhino', ['echo']))
	const n = g.players[0].hand.length
	g = apply(g, { t: 'flip', player: 0 })
	assert.equal(g.queue[0]?.kind, 'window') // a deck search is offered, not forced
	g = apply(g, { t: 'answer', player: 0, value: 0 })
	if (g.queue[0]?.kind === 'searchPick') g = apply(g, autoIntent(g)!)
	assert.ok(g.players[0].hand.length >= n)
})

test('recovering: Peter Porker gets a toon counter, also when there is nothing to heal', () => {
	let g = ready(game('rhino', ['spiderham']))
	g = settle(apply(g, { t: 'basic', player: 0, power: 'recover' }))
	assert.equal(g.insts[g.players[0].ident].ctr, 1)
})

test('end of the turn: Hulk discards his hand before drawing back up', () => {
	let g = ready(game('rhino', ['hulk']))
	g = settle(apply(g, { t: 'flip', player: 0 }))
	const old = [...g.players[0].hand]
	assert.ok(old.length)
	g = apply(g, { t: 'endTurn', player: 0 })
	assert.ok(old.every((u) => g.insts[u].zone === 'discard'))
	assert.equal(g.players[0].hand.length, 4)
})

test('villain phase, round and turn triggers fire once each round', () => {
	let g = ready(game('rhino'))
	const fire = put(g, '16026', 'side', -1) // Blazing Inferno: after the villain phase begins, 2 damage to each player
	g.insts[fire].thr = 9
	const ench = put(g, '09010', 'play') // Magical Enhancements: when the round ends, discard it
	const jet = put(g, '03019', 'play') // Quinjet: after your turn begins, 1 counter
	const me = g.players[0].ident
	const before = g.insts[me].dmg
	g = apply(g, { t: 'endTurn', player: 0 })
	assert.ok(g.log.filter((l) => /^Blazing Inferno: After/.test(l.t)).length === 1)
	assert.ok(g.insts[me].dmg >= before + 2)
	g = settle(g)
	assert.equal(g.insts[ench].zone, 'discard')
	assert.equal(g.insts[jet].ctr, 1)
	assert.equal(g.round, 2)
})

test('a two-sided card flips itself, not your hero', () => {
	const g = ready(game('rhino'))
	const c = put(g, '16080b', 'env', -1) // Collector (Wounded side)
	const form = g.players[0].form
	const steps = parse(card('16080b')).abilities.find((a) => /round ends/.test(a.trigger ?? ''))!.steps
	const h = resolveSteps(g, steps, { area: 0, player: 0, src: c })
	assert.equal(h.insts[c].code, '16080a')
	assert.equal(h.players[0].form, form)
})

test('defending: Desperate Defense gives +2 DEF for that attack only, and readies you if nothing got through', () => {
	let { g } = attacked('spider_man', ['09015'])
	const me = g.players[0].ident
	const def = stat(g, me, 'def')
	for (const u of g.areas[0].encDeck) g.insts[u].code = '01186'
	g.insts[g.areas[0].villain].bonus = { atk: -1 }
	g = until(strike(g), 'defend')
	g = apply(g, { t: 'answer', player: 0, value: me })
	assert.equal(g.queue[0]?.kind, 'window')
	assert.ok(g.insts[me].ex)
	g = apply(g, { t: 'answer', player: 0, value: 0 })
	const boost = Number(g.log.map((l) => l.t.match(/^Boost: \+(\d+)/)?.[1]).filter(Boolean).pop() ?? 0)
	g = settle(g)
	const through = Math.max(0, 1 + boost - def - 2)
	assert.equal(g.insts[me].dmg, through)
	assert.equal(g.insts[me].ex, through > 0)
	assert.equal(stat(g, me, 'def'), def)
})

test('after defending: Electrostatic Armor hits the attacker; not when you do not defend', () => {
	const { g } = attacked('spider_man', [], ['10031'])
	const v = g.areas[0].villain
	assert.equal(settle(strike(g), true).insts[v].dmg, 1)
	assert.equal(settle(strike(g), false).insts[v].dmg, 0)
})

test('after defending: Counter-Punch is offered from hand and paid for; an ally defending does not count', () => {
	const { g } = attacked('spider_man', ['01077', '01088', '01088'], ['01084'])
	const me = g.players[0].ident
	const ally = Object.values(g.insts).find((x) => x.code === '01084' && x.zone === 'play')!.uid
	const at = until(strike(g), 'defend')
	let a = apply(at, { t: 'answer', player: 0, value: me })
	assert.equal(a.queue[0]?.kind, 'window')
	a = settle(apply(a, { t: 'answer', player: 0, value: 0 }))
	assert.equal(a.insts[a.areas[0].villain].dmg, stat(a, me, 'atk'))
	const b = apply(at, { t: 'answer', player: 0, value: ally })
	assert.ok(b.queue[0]?.kind !== 'window' || !/defended/.test(b.queue[0].text))
})

test('an obligation with lasting text stays in front of you; Medical Emergency hurts at the end of a turn in hero form', () => {
	let g = ready(game('rhino'))
	const ob = put(g, '04164', 'env', -1)
	g.jobs.push({ k: 'reveal', area: 0, player: 0, uid: ob, step: 0, fromDeck: false })
	g = settle(resolveSteps(g, [], { area: 0, player: 0, src: ob }))
	assert.equal(g.insts[ob].zone, 'play')
	g = settle(apply(g, { t: 'flip', player: 0 }))
	g = apply(g, { t: 'endTurn', player: 0 })
	assert.equal(g.log.filter((l) => /^Medical Emergency: 1 damage/.test(l.t)).length, 1)
})

// ───────── moments: something is defeated or leaves play ─────────
/** deal this much damage to a card, as if this card attacked */
const hitFor = (g: Game, uid: number, n: number, src = g.players[0].ident, how?: 'attack' | 'thwart' | 'cons') => {
	g.insts[uid].dmg = stat(g, uid, 'hp') - n
	return resolveSteps(g, [{ k: 'dmg', n, to: 'that' }], { area: 0, player: 0, src, that: uid, how })
}
const steps = (g: Game, uid: number, n: number, src = g.players[0].ident, how?: 'thwart') => resolveSteps(g, [{ k: 'thwart', n, from: 'that' }], { area: 0, player: 0, src, that: uid, how })

test('defeated: "you" are your hero and events, an ally defeats for itself', () => {
	const { g } = attacked('spider_man', [], ['06017', '01051'])
	const [hall, tigra] = ['06017', '01051'].map((c) => Object.values(g.insts).find((x) => x.code === c && x.zone === 'play')!.uid)
	g.insts[tigra].dmg = 1
	const m = put(g, '37026', 'engaged', -1)
	const a = settle(hitFor(structuredClone(g), m, 1))
	assert.equal(a.insts[m].zone, 'encDiscard')
	assert.equal(a.insts[hall].ctr, 1)
	assert.equal(a.insts[tigra].dmg, 1)
	const b = settle(hitFor(structuredClone(g), m, 1, tigra, 'attack'))
	assert.equal(b.insts[hall].ctr, 0)
	assert.equal(b.insts[tigra].dmg, 0) // Tigra heals herself, not the villain
})

test('Spider-Tracer: when attached minion is defeated, 3 threat is removed; then both are discarded', () => {
	const { g } = attacked()
	const m = put(g, '37026', 'engaged', -1)
	const t = put(g, '01007', 'play', 0, m)
	const main = g.areas[0].main
	g.insts[main].thr = 5
	const a = settle(hitFor(g, m, 1))
	assert.equal(a.insts[main].thr, 2)
	assert.equal(a.insts[t].zone, 'discard')
	assert.equal(a.insts[m].zone, 'encDiscard')
})

test('would be defeated: Biomechanical Upgrades and Captain America\'s Helmet save the day once', () => {
	const { g } = attacked('captain_america')
	const m = put(g, '37026', 'engaged', -1)
	const up = put(g, '01185', 'attached', -1, m)
	let a = settle(hitFor(g, m, 1))
	assert.equal(a.insts[m].zone, 'engaged')
	assert.equal(a.insts[m].dmg, 0)
	assert.equal(a.insts[up].zone, 'encDiscard')
	a = settle(hitFor(a, m, 1))
	assert.equal(a.insts[m].zone, 'encDiscard')
	const helmet = put(a, '03008', 'play')
	const me = a.players[0].ident
	let b = hitFor(a, me, 1, a.areas[0].villain, 'attack')
	assert.equal(b.queue[0]?.kind, 'window')
	assert.match(b.queue[0].text, /would be defeated/)
	const no = apply(b, { t: 'answer', player: 0, value: null })
	assert.equal(no.phase, 'over')
	b = settle(apply(b, { t: 'answer', player: 0, value: 0 }))
	assert.equal(stat(b, me, 'hp') - b.insts[me].dmg, 1)
	assert.equal(b.insts[helmet].zone, 'discard')
	assert.notEqual(b.phase, 'over')
})

test('Deadpool comes back at 1 hit point as Wade Wilson', () => {
	const { g } = attacked('deadpool')
	const me = g.players[0].ident
	const a = settle(hitFor(g, me, 3, g.areas[0].villain, 'attack'))
	assert.notEqual(a.phase, 'over')
	assert.equal(a.players[0].form, 'alter')
	assert.equal(stat(a, me, 'hp') - a.insts[me].dmg, 1)
})

test('side schemes: defeated at 0 threat, Skilled Investigator draws, Time Portal goes back into the encounter deck', () => {
	const { g } = attacked('spider_man', [], ['04047'])
	const s = put(g, '11033', 'side', -1)
	g.insts[s].thr = 2
	let a = steps(g, s, 1)
	assert.equal(a.insts[s].zone, 'side')
	a = steps(a, s, 1)
	assert.equal(a.queue[0]?.kind, 'window')
	const n = a.players[0].hand.length
	a = settle(apply(a, { t: 'answer', player: 0, value: 0 }))
	assert.equal(a.players[0].hand.length, n + 1)
	assert.equal(a.insts[s].zone, 'encDeck')
})

test('leaving play: Odin is removed from the game; excess damage heals with Moment of Triumph', () => {
	const { g } = attacked('spider_man', ['12030'])
	const odin = put(g, '21139b', 'play')
	const a = settle(hitFor(g, odin, 1))
	assert.equal(a.insts[odin].zone, 'removed')
	const m = put(a, '37026', 'engaged', -1)
	const me = a.players[0].ident
	a.insts[me].dmg = 6
	a.insts[m].dmg = stat(a, m, 'hp') - 1
	let b = resolveSteps(a, [{ k: 'dmg', n: 4, to: 'that' }], { area: 0, player: 0, src: me, that: m, how: 'attack' })
	assert.equal(b.queue[0]?.kind, 'window')
	b = settle(apply(b, { t: 'answer', player: 0, value: 0 }))
	assert.equal(b.insts[me].dmg, 3)
})

test('villains: Batroc resets and the main scheme drops; emptying it moves the story on; Collector flips', () => {
	let g = ready(game('batroc'))
	const v = g.areas[0].villain
	g.insts[g.areas[0].main].thr = 4
	g = settle(hitFor(g, v, 1))
	assert.notEqual(g.phase, 'over')
	assert.equal(g.insts[v].dmg, 0)
	assert.equal(g.areas[0].mStage, 1)
	let c = ready(game('escape_the_museum'))
	c.insts[c.areas[0].main].thr = 9
	c = settle(hitFor(c, c.areas[0].villain, 1))
	assert.equal(c.insts[c.areas[0].villain].code, '16080b')
	assert.equal(c.insts[c.areas[0].main].thr, 6)
	assert.notEqual(c.phase, 'over')
})

test('MaGog: the players win when The Challengers have wowed the crowd', () => {
	let g = ready(game('magog'))
	for (let k = 0; k < 4 && g.phase !== 'over'; k++) g = settle(hitFor(g, g.areas[0].villain, 1))
	assert.equal(g.winner, 'heroes')
})

// ───────── your side attacks and thwarts ─────────
/** a hero-form table, with an enemy minion (Hydra Mercenary-sized) engaged */
function fight(hero = 'spider_man', hand: string[] = [], play: string[] = []) {
	const { g, ids } = attacked(hero, hand, play)
	g.insts[g.players[0].ident].ex = false
	return { g, ids, me: g.players[0].ident, v: g.areas[0].villain, main: g.areas[0].main }
}
/** Ant-Man or Wasp in this hero form */
function sized(hero: 'ant' | 'wsp', size: 'giant' | 'tiny', hand: string[] = [], play: string[] = []) {
	const f = fight(hero, hand, play)
	const pl = f.g.players[0]
	pl.hero = f.g.insts[f.me].code = `${hero === 'ant' ? 12 : 13}001${size === 'giant' ? 'c' : 'a'}`
	pl.flippedThisRound = false
	return f
}
const hit = (g: Game, target: number) => apply(g, { t: 'basic', player: 0, power: 'attack', target })
const answer = (g: Game, value: number | null = 0) => apply(g, { t: 'answer', player: g.queue[0].who, value })

test('basic attacks: Skilled Strike adds 2 for that attack only, then One-Two Punch readies the hero', () => {
	const { g, me, v } = fight('spider_man', ['09037', '01024', '01088', '01088', '01088'])
	const atk = stat(g, me, 'atk')
	let a = hit(g, v)
	assert.equal(a.queue[0]?.kind, 'window')
	assert.equal(a.insts[v].dmg, 0)
	a = answer(a)
	assert.equal(a.insts[v].dmg, atk + 2)
	assert.equal(stat(a, me, 'atk'), atk)
	assert.equal(a.queue[0]?.kind, 'window')
	a = settle(answer(a))
	assert.equal(a.insts[me].ex, false)
})

test('allies: "after" abilities come before consequential damage; a stunned ally takes none', () => {
	const { g, ids, main } = fight('captain_america', [], ['01058'])
	g.insts[main].thr = 5
	g.insts[ids[0]].dmg = stat(g, ids[0], 'hp') - 1
	const a = apply(g, { t: 'ally', player: 0, uid: ids[0], power: 'thwart', target: main })
	// Daredevil's last thwart still deals his 1 damage
	assert.equal(a.insts[a.areas[0].villain].dmg, 1)
	assert.equal(a.insts[ids[0]].zone, 'discard')
	g.insts[ids[0]].conf = 1
	const b = apply(g, { t: 'ally', player: 0, uid: ids[0], power: 'thwart', target: main })
	assert.equal(b.insts[main].thr, 5)
	assert.equal(b.insts[ids[0]].zone, 'play')
	assert.equal(b.insts[ids[0]].conf, 0)
})

test('Speed readies once a round; Captain Marvel draws after a basic power', () => {
	const { g, ids, main, v } = fight('captain_america', [], ['15010', '04032'])
	g.insts[main].thr = 5
	let a = apply(g, { t: 'ally', player: 0, uid: ids[0], power: 'thwart', target: main })
	assert.equal(a.insts[ids[0]].ex, false)
	const n = a.players[0].hand.length
	a = apply(a, { t: 'ally', player: 0, uid: ids[1], power: 'attack', target: v })
	assert.equal(a.players[0].hand.length, n + 1)
})

test('events: Embiggen! adds 2 to the attack event only, and Gamora\'s Sword waits for an attack event', () => {
	const { g, ids, v } = fight('spider_man', ['01005', '01088', '01088', '01088'], ['05010', '18010'])
	let a = apply(g, { t: 'play', player: 0, uid: ids[0], pay: [] })
	assert.equal(a.queue[0]?.kind, 'window')
	a = settle(answer(a))
	assert.equal(a.insts[v].dmg, 8 + 2 + 1)
	// the sword itself entering play is not an attack event
	const { g: g2, v: v2 } = fight('spider_man', ['01088', '01088'])
	const sword = put(g2, '18010', 'hand')
	const b = settle(apply(g2, { t: 'play', player: 0, uid: sword, pay: [] }))
	assert.equal(b.insts[sword].zone, 'play')
	assert.equal(b.insts[v2].dmg, 0)
})

test('attack events: a stunned hero loses the stun instead; retaliate hits back; Ms. Marvel takes the event back', () => {
	const { g, ids, me, v } = fight('ms_marvel', ['01005', '01088', '01088', '01088'])
	const s = structuredClone(g)
	s.insts[me].stun = 1
	const b = apply(s, { t: 'play', player: 0, uid: ids[0], pay: [] })
	assert.equal(b.insts[me].stun, 0)
	assert.equal(settle(b).insts[v].dmg, 0)
	let a = apply(g, { t: 'play', player: 0, uid: ids[0], pay: [] })
	assert.equal(a.queue[0]?.kind, 'window')
	a = settle(answer(a))
	assert.equal(a.insts[v].dmg, 8)
	assert.equal(a.insts[ids[0]].zone, 'hand')
	assert.equal(a.insts[me].ex, true)
})

test('overkill: what a minion can\'t take goes to the villain; Last Stand discards the ally afterwards', () => {
	const { g, ids, v } = fight('captain_america', ['15029', '01088', '01088'], ['16019'])
	const m = put(g, '37026', 'engaged', -1)
	const hp = stat(g, m, 'hp')
	const atk = stat(g, ids[3], 'atk')
	let a = apply(g, { t: 'ally', player: 0, uid: ids[3], power: 'attack', target: m })
	if (a.queue[0]?.kind === 'window') a = answer(a)
	a = settle(a)
	assert.equal(a.insts[m].zone, 'encDiscard')
	assert.equal(a.insts[v].dmg, atk + 3 + 3 - hp)
	assert.equal(a.insts[ids[3]].zone, 'discard')
})

test('enemy attachments: a basic attack against the right enemy lets you pay to discard them; "would attack" is replaced', () => {
	const { g, me, v } = fight('spider_man', ['01088', '01088'])
	const bind = put(g, '50145', 'attached', -1, me)
	const a = settle(hit(g, v))
	assert.equal(a.insts[v].dmg, 0)
	assert.equal(a.insts[me].stun, 1)
	assert.notEqual(a.insts[bind].zone, 'attached')
})

test('"uses a basic power" includes defending', () => {
	let { g } = fight('spider_man', [], ['43035'])
	g = until(strike(g), 'defend')
	const n = g.players[0].hand.length
	g = apply(g, { t: 'answer', player: 0, value: g.players[0].ident })
	while (g.queue.length) g = answer(g)
	assert.equal(g.players[0].hand.length, n + 1)
})

// ───────── enemies attack, scheme and activate (R6) ─────────
/** an enemy attacks or schemes against player 1 */
const act = (g: Game, enemy: number, mode: 'attack' | 'scheme' = 'attack', extra: object = {}) => {
	const x: Game = structuredClone(g)
	x.jobs.push({ k: 'activate', area: 0, enemy, target: 0, mode, step: 0, boosts: [], extra: 0, gains: [], prevent: null, ...extra })
	return resolveSteps(x, [], { area: 0, player: 0, src: enemy })
}
/** accept the first window, choice or target that comes up; nobody defends unless told */
const yes = (g: Game, defender?: number): Game => {
	let n = 0
	while (g.queue.length && n++ < 60) {
		const q = g.queue[0]
		const value = q.kind === 'defend' ? (defender ?? null) : q.kind === 'window' || q.kind === 'choose' ? 0 : (autoIntent(g) as { value: number }).value
		g = apply(g, { t: 'answer', player: q.who, value })
	}
	return g
}

test('would attack: Webbed Up stuns instead, Norman Osborn gains infamy, Kingpin schemes, Armor Up turns a scheme into an attack', () => {
	let { g, me, v } = fight()
	const web = put(g, '01009', 'play', 0, v)
	let a = settle(act(g, v))
	assert.equal(a.insts[me].dmg, 0)
	assert.equal(a.insts[v].stun, 1)
	assert.equal(a.insts[web].zone, 'discard')
	assert.equal(a.jobs.length, 0)

	;({ g, me, v } = fight())
	const thr = () => a.insts[a.areas[0].main].thr - g.insts[g.areas[0].main].thr
	g.insts[v].code = '60159a' // "When Kingpin would attack you, he schemes instead"
	a = settle(act(g, v))
	assert.equal(a.insts[me].dmg, 0)
	assert.ok(thr() >= stat(g, v, 'sch'))

	g.insts[v].code = '02001a'
	const ce = put(g, '02006a', 'env', -1)
	a = settle(act(g, v))
	assert.equal(a.insts[me].dmg, 0)
	assert.equal(a.insts[ce].ctr, 1)

	// alter-ego: the villain would scheme, Armor Up changes you to hero form first
	;({ g, me, v } = fight('spider_man', ['32010', '01088', '01088', '01088']))
	g.players[0].form = 'alter'
	a = yes(act(g, v, 'scheme', { auto: true }))
	assert.equal(a.players[0].form, 'hero')
	assert.ok(a.insts[me].dmg > 0)
	assert.equal(a.insts[a.areas[0].main].thr, g.insts[g.areas[0].main].thr)
})

test('after an enemy attacks: "attacks you" also when an ally defends, "damages you" only when you are hurt, "that character" is who was hit', () => {
	const { g, ids, me, v } = fight('spider_man', ['01088', '01088'], ['01066'])
	const shark = put(g, '01131', 'engaged')
	let a = settle(act(g, shark))
	assert.equal(a.insts[shark].tough, 1)
	assert.equal(a.insts[v].tough, 0)

	const rad = put(g, '01129', 'engaged')
	g.insts[ids[2]].dmg = 0
	a = yes(act(g, rad), ids[2])
	assert.equal(a.players[0].hand.length, 1)
	assert.equal(a.insts[me].dmg, 0)

	const gob: Game = structuredClone(g)
	gob.insts[v].code = '02014'
	const main = gob.areas[0].main
	assert.equal(yes(act(gob, v)).insts[main].thr, gob.insts[main].thr + 1)
	assert.equal(yes(act(gob, v), ids[2]).insts[main].thr, gob.insts[main].thr)

	const scorpion = put(g, '02038', 'engaged')
	a = yes(act(g, scorpion))
	assert.equal(a.insts[me].stun, 1)
	assert.equal(a.insts[v].stun, 0)
})

test('boost cards: Klaw gets exactly one more; Preemptive Strike cancels the icons and hits back for them', () => {
	const { g, me, v } = fight('spider_man', ['05014', '01088', '01088'])
	for (const u of g.areas[0].encDeck) g.insts[u].code = '01111' // two boost icons
	const k: Game = structuredClone(g)
	k.insts[v].code = '01113'
	k.players[0].hand = []
	const deck = k.areas[0].encDeck.length
	assert.equal(settle(act(k, v)).areas[0].encDeck.length, deck - 2)

	const boosted = card(g.insts[g.areas[0].encDeck[0]].code).boost ?? 0
	assert.ok(boosted > 0)
	const atk = stat(g, v, 'atk')
	assert.equal(settle(act(g, v)).insts[me].dmg, atk + boosted)
	const a = yes(act(g, v))
	assert.equal(a.insts[me].dmg, atk)
	assert.equal(a.insts[v].dmg, boosted)
})

test('damage from attacks: Counterattack returns it, Temporal Shield and Shocker answer your attacks', () => {
	let { g, ids, me, v } = fight('spider_man', [], ['08030'])
	let a = yes(act(g, v))
	assert.ok(a.insts[me].dmg > 0)
	assert.equal(a.insts[v].dmg, a.insts[me].dmg)
	assert.equal(a.insts[ids[0]].zone, 'discard')

	;({ g, me, v } = fight('hulk'))
	g.insts[v].code = '11001'
	const shield = put(g, '11014', 'attached', -1, v)
	a = settle(hit(g, v))
	assert.equal(a.insts[v].dmg, 0)
	assert.equal(a.insts[me].dmg, 1)
	assert.equal(a.insts[shield].zone, 'encDiscard')

	;({ g, me, v } = fight('hulk'))
	const shocker = put(g, '24045', 'engaged')
	a = settle(hit(g, shocker))
	if (a.insts[shocker].zone === 'engaged') assert.equal(a.insts[me].stun, 1)
	else assert.equal(a.insts[me].stun, 0)
})

test('schemes: Emergency, Psychic Manipulation and Quake; Subdue weakens one attack', () => {
	const plain = (g: Game, v: number) => settle(act(g, v, 'scheme')).insts[g.areas[0].main].thr
	let { g, me, v, main } = fight('spider_man', ['01085', '01088', '01088'])
	const n = plain(g, v)
	assert.equal(yes(act(g, v, 'scheme')).insts[main].thr, n - 1)

	;({ g, v, main } = fight('spider_man', ['34017', '01088', '01088', '01088', '01088']))
	g.players[0].gained = ['psionic'] // only PSIONIC heroes may play it
	g.insts[main].thr = 5
	const up = plain(g, v) - 5
	assert.equal(yes(act(g, v, 'scheme')).insts[main].thr, 5 - up < 0 ? 0 : 5 - up)

	;({ g, v, main } = fight('spider_man', [], ['08012']))
	const m = put(g, '01131', 'engaged')
	assert.equal(yes(act(g, m, 'scheme')).insts[m].dmg, 2)
	assert.equal(yes(act(g, v, 'scheme')).insts[v].dmg, 0)

	;({ g, me, v } = fight('spider_man', ['19018', '01088', '01088']))
	const full = settle(act(g, v)).insts[me].dmg
	assert.equal(yes(act(g, v)).insts[me].dmg, Math.max(0, full - 3))
})

test('card text for enemy attacks is never shown half-translated', () => {
	for (const c of CARDS) assert.ok(!JSON.stringify(parse(c).abilities.map((a) => a.steps)).includes('⟪'), c.c)
})

// ───────── damage, healing, status cards and threat (R7, R8) ─────────
const cause = (g: Game, s: Parameters<typeof resolveSteps>[1], src?: number, how?: 'attack' | 'thwart') => resolveSteps(g, s, { area: 0, player: 0, src: src ?? g.areas[0].villain, how })

test('damage from anything: Cosmic Flight, Warning and Wiggle Room prevent it, and a tough status card comes first', () => {
	let { g, ids, me } = fight('captain_marvel', [], ['01017'])
	let a = yes(cause(g, [{ k: 'dmg', n: 5, to: 'hero' }]))
	assert.equal(a.insts[me].dmg, 2)
	assert.equal(a.insts[ids[0]].zone, 'discard')
	// declined: all of it
	assert.equal(settle(cause(g, [{ k: 'dmg', n: 5, to: 'hero' }])).insts[me].dmg, 5)
	// the tough status card stops it, so nothing is offered
	g.insts[me].tough = 1
	a = cause(g, [{ k: 'dmg', n: 5, to: 'hero' }])
	assert.equal(a.queue.length, 0)
	assert.deepEqual([a.insts[me].dmg, a.insts[me].tough], [0, 0])

	;({ g, me } = fight('spider_man', ['09021', '01088']))
	assert.equal(yes(cause(g, [{ k: 'dmg', n: 3, to: 'hero' }])).insts[me].dmg, 2)
})

test('Groot loses growth counters, Beast Mode and Wild Wild Mojo add damage', () => {
	let { g, me } = fight('groot')
	g.insts[me].ctr = 2
	let a = settle(cause(g, [{ k: 'dmg', n: 5, to: 'hero' }]))
	assert.deepEqual([a.insts[me].ctr, a.insts[me].dmg], [0, 3])

	;({ g, me } = fight('spider_man'))
	put(g, '24014', 'side', -1)
	for (const x of Object.values(g.insts)) if (x.code === '24014') x.thr = 9
	assert.equal(settle(cause(g, [{ k: 'dmg', n: 2, to: 'hero' }])).insts[me].dmg, 2)
	g.insts[me].stun = 1
	a = settle(cause(g, [{ k: 'dmg', n: 2, to: 'hero' }]))
	assert.equal(a.insts[me].dmg, 3)
})

test('armour takes the damage, is discarded when full (later in expert mode), and the enemy was not damaged', () => {
	const { g, v } = fight('spider_man')
	const suit = put(g, '60117', 'attached', -1, v) // 5, or 8 in expert mode
	let a = settle(cause(g, [{ k: 'dmg', n: 5, to: 'villain' }]))
	assert.equal(a.insts[v].dmg, 0)
	assert.notEqual(a.insts[suit].zone, 'attached')
	g.areas[0].expert = true
	a = settle(cause(g, [{ k: 'dmg', n: 5, to: 'villain' }]))
	assert.deepEqual([a.insts[suit].zone, a.insts[suit].dmg], ['attached', 5])
})

test('consequential damage and retaliate can be prevented too', () => {
	const { g } = fight('spider_man')
	const nick = put(g, '27044', 'play') // Field Agent
	g.insts[nick].ctr = 3
	const ally = put(g, '01084', 'play') // Nick Fury (S.H.I.E.L.D.)
	const go = (x: Game) => apply(x, { t: 'ally', player: 0, uid: ally, power: 'attack', target: x.areas[0].villain })
	const cons = settle(go(g)).insts[ally].dmg
	assert.ok(cons > 0)
	const a = yes(go(g))
	assert.equal(a.insts[ally].dmg, cons - 1)
	assert.deepEqual([a.insts[nick].ctr, a.insts[nick].ex], [2, true])
})

test('after damage: Spider-Ham gains a toon counter, X-23 readies only when exhausted, Orion turns tough', () => {
	let { g, me } = fight('spiderham')
	const toons = g.insts[me].ctr
	assert.equal(settle(cause(g, [{ k: 'dmg', n: 1, to: 'hero' }])).insts[me].ctr, toons + 1)

	;({ g, me } = fight('x23'))
	let a = settle(cause(g, [{ k: 'dmg', n: 1, to: 'hero' }]))
	assert.ok(!a.log.some((l) => /^X-23: After/.test(l.t)))
	a.insts[me].ex = true
	a = settle(cause(a, [{ k: 'dmg', n: 1, to: 'hero' }]))
	assert.equal(a.insts[me].ex, false)

	;({ g } = fight('spider_man'))
	const orion = put(g, '50060', 'engaged')
	a = settle(cause(g, [{ k: 'dmg', n: 1, to: 'eachMinion' }]))
	assert.deepEqual([a.insts[orion].dmg, a.insts[orion].tough], [1, 1])
})

test('Rocket draws for excess damage only', () => {
	const { g } = fight('rocket')
	const m = put(g, '01101', 'engaged') // Hydra Mercenary
	const left = stat(g, m, 'hp')
	const n = g.players[0].hand.length
	const at = (k: number) => {
		const x: Game = structuredClone(g)
		x.insts[m].dmg = k
		return settle(hit(x, m)).players[0].hand.length
	}
	const atk = stat(g, g.players[0].ident, 'atk')
	assert.equal(at(left - atk), n)
	if (atk > 1) assert.equal(at(left - 1), n + 1)
	else assert.equal(settle(cause(g, [{ k: 'dmg', n: left + 1, to: 'eachMinion' }], g.players[0].ident)).players[0].hand.length, n + 1)
})

test('status cards: Luke Cage, Mister Sinister and Solid Sound Constructs', () => {
	let { g, me, v, main } = fight('luke_cage')
	g.insts[me].tough = 1
	let a = settle(cause(g, [{ k: 'dmg', n: 4, to: 'hero' }]))
	assert.deepEqual([a.insts[me].tough, a.insts[me].dmg], [0, 1])

	;({ g, v, main } = fight('spider_man'))
	g.insts[v].code = '40136'
	const thr = g.insts[main].thr
	a = settle(cause(g, [{ k: 'status', s: 'stun', who: 'villain' }]))
	assert.deepEqual([a.insts[v].stun, a.insts[main].thr], [1, thr + 1])

	;({ g, v } = fight('spider_man'))
	const c = put(g, '50144', 'attached', -1, v)
	a = settle(cause(g, [{ k: 'status', s: 'stun', who: 'villain' }]))
	assert.equal(a.insts[v].stun, 0)
	assert.notEqual(a.insts[c].zone, 'attached')
	assert.equal(settle(cause(a, [{ k: 'status', s: 'stun', who: 'villain' }])).insts[v].stun, 1)
})

test('threat: Counterintelligence and Great Responsibility step in; Day of Reckoning and Henchmen Heist react', () => {
	let { g, ids, me, main } = fight('spider_man', [], ['08017'])
	g.insts[main].thr = 0
	const place = (x: Game, n: number) => cause(x, [{ k: 'threat', n, on: 'main' }])
	let a = yes(place(g, 5))
	assert.equal(a.insts[main].thr, 2)
	assert.equal(a.insts[ids[0]].zone, 'discard')
	assert.equal(settle(place(g, 5)).insts[main].thr, 5)

	;({ g, me, main } = fight('spider_man', ['01061']))
	g.insts[main].thr = 0
	a = yes(place(g, 2))
	assert.deepEqual([a.insts[main].thr, a.insts[me].dmg], [0, 2])

	;({ g, me } = fight('spider_man'))
	const day = put(g, '07004', 'side', -1)
	g.insts[day].thr = 7
	const put1 = (x: Game, n: number) => settle(cause(x, [{ k: 'threat', n, on: 'thisCard' }], day))
	assert.deepEqual([put1(g, 1).insts[day].thr, put1(g, 1).insts[me].dmg], [8, 0])
	assert.deepEqual([put1(g, 3).insts[day].thr, put1(g, 3).insts[me].dmg], [3, 2])

	;({ g, main } = fight('spider_man'))
	g.insts[main].thr = 0
	const heist = put(g, '27178', 'side', -1)
	g.insts[heist].thr = 2
	const lift = (n: number) => settle(cause(g, [{ k: 'thwart', n, from: 'thisCard' }], heist)).insts[main].thr
	assert.equal(lift(1), 1)
	assert.equal(lift(2), 2) // also when that was the last of it
})

test('the main scheme would be completed: the card that says so steps in first', () => {
	const { g, v, main } = fight('spider_man')
	g.insts[v].code = '45101a'
	const a = settle(cause(g, [{ k: 'threat', n: 99, on: 'main' }]))
	assert.notEqual(a.phase, 'over')
	assert.equal(a.insts[main].thr, 0)
	g.insts[v].code = '45102b'
	assert.equal(cause(g, [{ k: 'threat', n: 99, on: 'main' }]).phase, 'over')
})

test('Vision the leader\'s card is not about your own Vision', () => {
	const { g, me } = fight('vision')
	put(g, '57046b', 'attached', -1, g.areas[0].villain)
	assert.equal(settle(cause(g, [{ k: 'dmg', n: 2, to: 'hero' }])).insts[me].dmg, 2)
})

// ───────── cards played, entering play, engaged, revealed, spent, counters (R9) ─────────
const play = (g: Game, uid: number, pay: number[] = []) => apply(g, { t: 'play', player: 0, uid, pay })
/** player 1 reveals this encounter card */
const reveal = (g: Game, code: string) => {
	const x: Game = structuredClone(g)
	const u = put(x, code, 'env', -1)
	x.insts[u].zone = 'dealt'
	x.jobs.push({ k: 'reveal', area: 0, player: 0, uid: u, step: 0, fromDeck: true })
	return { g: cause(x, []), u }
}

test('entering play: a card reacts to itself once, and Hawkeye to minions, not to himself', () => {
	const { g, ids } = fight('spider_man', ['01067', '01066', '01088', '01088', '01088', '01088'])
	g.players[0].pool = 'wwww'
	let a = settle(play(g, ids[0])) // Maria Hill: each player draws 1
	assert.equal(a.players[0].hand.length, 6)
	a = structuredClone(g)
	a.players[0].pool = 'www'
	a = play(a, ids[1])
	assert.equal(a.queue.length, 0)
	const hawk = ids[1]
	a.insts[hawk].ctr = 4
	const r = reveal(a, '01101')
	const b = yes(r.g)
	assert.deepEqual([b.insts[r.u].dmg, b.insts[hawk].ctr], [2, 3])
})

test('a cost after "After you play" is really paid, or the ability is left alone', () => {
	const { g, ids, v } = fight('spider_man', ['04100', '01090'])
	const go = (pool: string) => {
		const x: Game = structuredClone(g)
		x.players[0].pool = pool
		return play(x, ids[0])
	}
	const cost = card('04100').cost ?? 0
	assert.equal(yes(go('w'.repeat(cost))).insts[v].dmg, 3)
	assert.equal(settle(go('w'.repeat(cost))).insts[v].dmg, 0)
	const broke: Game = structuredClone(g)
	broke.players[0].hand = [ids[0]]
	broke.players[0].pool = 'w'.repeat(cost)
	assert.equal(play(broke, ids[0]).queue.length, 0)
})

test('"After you play an event" waits for events; Counterspell cancels one', () => {
	let { g, ids, v } = fight('spider_man', ['01005', '01067'], ['56035'])
	g.players[0].pool = 'wwwwwwwww'
	let a = yes(apply(g, { t: 'play', player: 0, uid: ids[0], pay: [], target: v }))
	assert.equal(a.insts[v].dmg, 8)
	assert.equal(a.insts[ids[2]].ex, true)
	a = yes(play(g, ids[1]))
	assert.equal(a.insts[ids[2]].ex, false)

	;({ g, ids, v } = fight('spider_man', ['01005']))
	g.players[0].pool = 'www'
	const c = put(g, '09030', 'attached', -1, g.players[0].ident)
	a = yes(apply(g, { t: 'play', player: 0, uid: ids[0], pay: [], target: v }))
	assert.deepEqual([a.insts[v].dmg, a.insts[ids[0]].zone], [0, 'discard'])
	assert.notEqual(a.insts[c].zone, 'attached')
})

test('engaging: Thor draws once a phase, Batroc costs a card', () => {
	let { g } = fight('thor')
	let a = settle(reveal(g, '01101').g)
	assert.equal(a.players[0].hand.length, 2)
	a = settle(reveal(a, '01101').g)
	assert.equal(a.players[0].hand.length, 2)
	;({ g } = fight('spider_man', ['01088', '01088']))
	assert.equal(settle(reveal(g, '50161').g).players[0].hand.length, 1)
})

test('revealing: Spycraft cancels and discards a minion and another card is revealed; Cosmic Ward does treacheries by itself', () => {
	let { g, ids } = fight('spider_man', [], ['08018'])
	let r = reveal(g, '01101')
	assert.equal(r.g.queue[0]?.kind, 'window')
	let a = yes(r.g)
	assert.deepEqual([a.insts[r.u].zone, a.insts[ids[0]].zone], ['encDiscard', 'discard'])
	assert.ok(a.log.some((l) => /reveals Advance/.test(l.t)))
	assert.equal(settle(r.g).insts[r.u].zone, 'engaged')

	;({ g, ids } = fight('spider_man', [], ['21036']))
	assert.equal(reveal(g, '01101').g.insts[ids[0]].zone, 'play')
	a = settle(reveal(g, '01186').g)
	assert.equal(a.insts[ids[0]].zone, 'discard')
})

test('spending: resource cards react, and the ones for an event strengthen that event', () => {
	let { g, ids, v } = fight('spider_man', ['01067', '21046', '01088'])
	let a = settle(play(g, ids[0], [ids[1], ids[2]]))
	assert.equal(a.insts[ids[0]].zone, 'play')
	assert.equal(a.insts[v].dmg, 1)
	;({ g, ids, v } = fight('spider_man', ['01005', '32047', '01088']))
	a = settle(apply(g, { t: 'play', player: 0, uid: ids[0], pay: [ids[1], ids[2]], target: v }))
	assert.equal(a.insts[v].dmg, 9)
})

test('decks: Digging Deep comes to your hand, Misled adds threat when drawn, Aerial Recon stops a dealt card', () => {
	const { g, main } = fight('spider_man')
	const dig = put(g, '40060', 'hand')
	g.players[0].hand = []
	g.insts[dig].zone = 'deck'
	g.players[0].deck.unshift(dig)
	assert.ok(yes(cause(g, [{ k: 'mill', n: 1 }], g.players[0].ident)).players[0].hand.includes(dig))
	g.insts[dig].code = '38027'
	const thr = g.insts[main].thr
	assert.equal(settle(cause(g, [{ k: 'draw', n: 1 }], g.players[0].ident)).insts[main].thr, thr + 2)

	const recon = put(g, '53009', 'play')
	g.insts[recon].ctr = 2
	const dealt = (x: Game) => Object.values(x.insts).filter((i) => i.zone === 'dealt').length
	const x = cause(g, [{ k: 'dealEncounter', each: false }])
	assert.deepEqual([dealt(yes(x)), yes(x).insts[recon].ctr, dealt(settle(x))], [0, 1, 1])
})

test('counters: the last one goes (Fireball), enough of them arrive (Phoenix Force, Asteroid M)', () => {
	const { g, me, main } = fight('spider_man')
	const fire = put(g, '21076', 'env', -1)
	g.insts[fire].ctr = 2
	const take = (x: Game) => settle(apply(x, { t: 'tool', player: 0, uid: fire, op: 'ctr-' }))
	let a = take(g)
	assert.equal(a.insts[me].dmg, 0)
	a = take(a)
	assert.deepEqual([a.insts[me].dmg, a.insts[fire].zone], [4, 'encDiscard'])

	const force = put(g, '34002b', 'play')
	g.insts[force].ctr = 2
	const add = (n: number) => settle(cause(g, [{ k: 'counter', n, who: 'thisCard' }], force)).insts[force].code
	assert.deepEqual([add(1), add(2)], ['34002b', '34002a'])

	g.insts[main].code = '32141b'
	g.insts[main].mctr = 1
	a = settle(cause(g, [{ k: 'counter', n: 1, who: 'main' }]))
	assert.equal(a.insts[main].mctr, 2)
	a = settle(cause(a, [{ k: 'counter', n: 1, who: 'main' }]))
	assert.equal(a.insts[main].mctr, 0)
})

test('Frozen in Time: discarded instead of readying; named abilities set off their upgrades', () => {
	let { g, me } = fight('spider_man')
	g.insts[me].ex = true
	const ice = put(g, '11016', 'attached', -1, me)
	let a = settle(cause(g, [{ k: 'ready', who: 'hero' }]))
	assert.equal(a.insts[me].ex, true)
	assert.notEqual(a.insts[ice].zone, 'attached')
	assert.equal(settle(cause(a, [{ k: 'ready', who: 'hero' }])).insts[me].ex, false)
	const pull = parse(card('49001a')).abilities.find((x) => x.name === 'magnetic pull')
	assert.ok(pull)
})

// ───────── costs before the "→" (R10) ─────────
/** use ability `k` of a card in play */
const useIt = (g: Game, uid: number, k = 0) => apply(g, { t: 'ability', player: 0, uid, ab: k })
/** why it can't be used now */
const whyNot = (g: Game, uid: number, word: RegExp) => actionsFor(g, 0, uid).find((a) => word.test(a.label))?.why

test('costs: damage is taken (never past a tough status card), and an ally hurts itself, not the villain', () => {
	const { g, ids, me, v } = fight('she_hulk', [], ['01027', '01030'])
	const n = g.players[0].hand.length
	const a = settle(useIt(g, ids[0]))
	assert.deepEqual([a.insts[me].dmg, a.players[0].hand.length, a.insts[ids[0]].ex], [1, n + 1, true])
	g.insts[me].tough = 1
	assert.throws(() => useIt(g, ids[0]), /can't pay/)
	const before = g.insts[v].dmg
	const b = settle(useIt(g, ids[1]))
	assert.deepEqual([b.insts[ids[1]].dmg, b.insts[v].dmg], [2, before + 1])
})

test('costs: resources must be of the right type, and a card that fits is found', () => {
	const { g, ids } = fight('iron_man', ['01088', '01089'], ['01039'])
	const a = useIt(g, ids[2])
	assert.deepEqual([a.insts[ids[0]].zone, a.insts[ids[1]].zone], ['hand', 'discard'])
	g.players[0].hand = [ids[0]]
	assert.equal(whyNot(g, ids[2], /Rocket Boots/), "can't pay")
	g.players[0].pool = 'w'
	assert.equal(useIt(g, ids[2]).players[0].pool, '')
})

test('costs: X resources and "up to" ask how many, and the effect counts them', () => {
	const { g, ids } = fight('captain_marvel', ['01088', '01088'], ['01018'])
	let a = useIt(g, ids[2])
	assert.equal(a.queue[0].kind === 'choose' && a.queue[0].options.length, 4)
	a = settle(answer(a, 3))
	assert.deepEqual([a.insts[ids[2]].ctr, a.players[0].hand.length], [4, 0])

	const { g: g2, ids: i2, main } = fight('she_hulk', ['01023', '01088', '01089', '01090'])
	g2.players[0].form = 'alter'
	g2.insts[main].thr = 6
	let b = play(g2, i2[0])
	b = answer(b, i2[1])
	b = answer(b, i2[2])
	b = settle(answer(b, null)) // enough
	assert.deepEqual([b.insts[main].thr, b.insts[i2[3]].zone], [4, 'hand'])
})

test('costs: you choose the card; a cost can\'t be skipped', () => {
	const { g, ids } = fight('captain_america', ['01088', '01089'])
	const me = g.players[0].ident
	g.insts[me].ex = true
	let a = useIt(g, me)
	assert.equal(a.queue[0].kind, 'searchPick')
	assert.equal(a.insts[me].ex, true)
	a = answer(a, null)
	assert.equal(a.queue[0].kind, 'searchPick')
	a = settle(answer(a, ids[1]))
	assert.deepEqual([a.insts[me].ex, a.insts[ids[1]].zone, a.insts[ids[0]].zone], [false, 'discard', 'hand'])
})

test('costs of events: exhaust your hero, a named card or allies; not playable when that is impossible', () => {
	const { g, ids, me } = fight('captain_america', ['25019', '03017', '01090', '01090', '01090'], ['01084', '01083'])
	const a = settle(play(g, ids[0]))
	assert.equal(a.insts[me].ex, true)
	g.insts[me].ex = true
	assert.match(playProblem(g, 0, ids[0]) ?? '', /can't pay/)
	const n = g.players[0].hand.length
	let b = play(g, ids[1])
	b = answer(b, ids[5])
	b = settle(answer(b, ids[6]))
	assert.deepEqual([b.insts[ids[5]].ex, b.insts[ids[6]].ex], [true, true])
	assert.equal(b.players[0].hand.length, n - 1 - Math.ceil((card('03017').cost ?? 0) / 2) + 2)

	const { g: h, ids: hi } = fight('hawkeye', ['04009', '01090', '01090'])
	assert.match(playProblem(h, 0, hi[0]) ?? '', /can't pay/)
	const bow = put(h, CARDS.find((c) => c.n === "Hawkeye's Bow")!.c, 'play')
	assert.equal(settle(play(h, hi[0])).insts[bow].ex, true)
})

test('costs: "choose to either" offers what you can pay; a filtered discard keeps that card from being spent', () => {
	const { g, ids } = fight('spider_man', ['01088'], [])
	const ob = put(g, '39030', 'side', -1)
	g.insts[ob].thr = 4
	let a = useIt(g, ob)
	assert.equal(a.queue[0].kind === 'choose' && a.queue[0].options.length, 2)
	a = settle(answer(a, 1))
	assert.equal(a.insts[ids[0]].zone, 'discard')
	g.players[0].hand = []
	a = settle(useIt(g, ob))
	assert.equal(a.insts[g.players[0].ident].ex, true)
})

test('every cost in the game can be charged without trouble', () => {
	const { g, v } = fight('spider_man', ['01088', '01089', '01090', '01005', '01005'], ['01084', '01085'])
	let used = 0
	for (const c of CARDS) {
		if (!['ally', 'upgrade', 'support', 'event', 'attachment', 'environment', 'side_scheme', 'obligation'].includes(c.t)) continue
		parse(c).abilities.forEach((ab, k) => {
			if (!ab.cost.length || ab.timing !== 'action') return
			for (const form of ['hero', 'alter'] as const) {
				if (ab.form && ab.form !== form) continue
				const x: Game = structuredClone(g)
				x.players[0].form = form
				x.players[0].pool = 'www'
				const own = ['ally', 'upgrade', 'support'].includes(c.t)
				const uid = put(x, c.c, c.t === 'event' ? 'hand' : own ? 'play' : c.t === 'attachment' ? 'attached' : c.t === 'side_scheme' ? 'side' : 'env', own || c.t === 'event' ? 0 : -1, c.t === 'attachment' ? v : undefined)
				x.insts[uid].ctr = x.insts[uid].thr = 3
				if (c.t === 'event' ? playProblem(x, 0, uid) : actionsFor(x, 0, uid).find((a) => a.intent.t === 'ability' && a.intent.ab === k)?.why) continue
				const a = settle(c.t === 'event' ? play(x, uid) : useIt(x, uid, k))
				assert.ok(a.phase === 'over' || !a.jobs.length, c.c)
				used++
			}
		})
	}
	assert.ok(used > 500, String(used))
})

// ───────── R11: abilities printed in unusual ways ─────────

/** Black Widow (the villain) with this card on top of the encounter deck */
function widow(top: string, hero = 'spider_man', play: string[] = []) {
	const f = fight(hero, [], play)
	const { g, v, main } = f
	g.insts[v].code = '50064'
	g.insts[main].thr = 3
	const uid = put(g, top, 'side', -1)
	g.insts[uid].zone = 'encDeck'
	g.areas[0].encDeck.unshift(uid)
	return { ...f, top: uid }
}

test('Preparation: attacking Black Widow removes 1 threat and resolves the discarded card', () => {
	let f = widow('50079') // Widow's Bite: after this attack, stun the attacking character
	const atk = stat(f.g, f.me, 'atk')
	let a = settle(hit(f.g, f.v))
	assert.deepEqual([a.insts[f.main].thr, a.insts[f.v].dmg, a.insts[f.me].stun, a.insts[f.top].zone], [2, atk, 1, 'encDiscard'])

	f = widow('50076') // Attacrobatics
	a = settle(hit(f.g, f.v))
	assert.deepEqual([a.insts[f.v].dmg, a.insts[f.me].dmg], [0, f.g.insts[f.me].dmg])
	f.g.areas[0].expert = true
	a = settle(hit(f.g, f.v))
	assert.deepEqual([a.insts[f.v].dmg, a.insts[f.me].dmg], [0, f.g.insts[f.me].dmg + atk])

	f = widow('50073') // A.I.M. Grunt takes the attack
	a = settle(hit(f.g, f.v))
	assert.deepEqual([a.insts[f.v].dmg, a.insts[f.top].dmg >= 1 || a.insts[f.top].zone === 'encDiscard'], [0, true])

	f = widow('50071') // Stun Net
	a = settle(hit(f.g, f.v))
	assert.deepEqual([a.insts[f.top].zone, a.insts[f.top].host, a.areas[0].encDiscard.includes(f.top)], ['attached', f.me, false])

	f = widow('50068') // her Gauntlet attaches to the villain, not to a hero called Black Widow
	a = settle(hit(f.g, f.v))
	assert.equal(a.insts[f.top].host, f.v)

	// nothing left to remove: no Preparation
	f = widow('50079')
	f.g.insts[f.main].thr = 0
	a = settle(hit(f.g, f.v))
	assert.equal(a.insts[f.me].stun, 0)
})

test('Preparation given to cards without one, and the Gauntlet goes when none was resolved', () => {
	let f = widow('01101')
	const gog = put(f.g, '50070', 'attached', -1, f.v)
	let a = settle(hit(f.g, f.v))
	assert.deepEqual([a.insts[f.v].dmg, a.insts[gog].zone], [0, 'encDiscard'])
	for (const [top, zone] of [['01101', 'encDiscard'], ['50079', 'attached']] as const) {
		f = widow(top)
		const gl = put(f.g, '50068', 'attached', -1, f.v)
		a = hit(f.g, f.v)
		while (a.queue.length) a = answer(a, a.queue[0].kind === 'window' ? 0 : (autoIntent(a) as { value: number }).value)
		assert.equal(a.insts[gl].zone, zone, top)
	}
})

test('Forced Actions can be used at any time, and happen by themselves before the player phase ends', () => {
	const { g, main, me } = fight()
	const serve = put(g, '60107', 'play', -1)
	g.insts[serve].ctr = 3
	const act = actionsFor(g, 0, serve)
	assert.equal(act.length, 1)
	assert.equal(act[0].why, undefined)
	const t = g.insts[main].thr
	const a = settle(useIt(g, serve))
	assert.deepEqual([a.insts[main].thr, a.insts[serve].ctr, a.insts[serve].ex], [t + 2, 2, true])
	const end = (x: Game) => apply(x, { t: 'endTurn', player: 0 })
	const said = (x: Game) => x.log.filter((l) => /Forced Action/.test(l.t)).length
	assert.deepEqual([said(end(g)), said(end(a))], [1, 0])
	assert.equal(end(g).insts[serve].ctr, 2)
	// Conditioned by the Hand: "Forced Response (Hero)" only in hero form
	assert.equal(parse(card('63028')).abilities[0].form, 'hero')
	void me
})

test('gained abilities: only while their condition is true', () => {
	const { g, ids } = fight('spider_man', [], ['29004', '22033'])
	const [brawn, guard] = ids
	const has = (x: Game, u: number) => actionsFor(x, 0, u).some((a) => a.intent.t === 'ability')
	assert.equal(has(g, brawn), false)
	g.insts[brawn].ex = true
	assert.equal(has(g, brawn), true)
	// Everyday Hero heals 1 when spent by a Civilian identity
	const civ = heroes().find((h) => /civilian/i.test(card(h.alter).tr ?? ''))
	assert.ok(civ)
	const { g: e, ids: ei, me } = fight(civ.set, ['01088', '28019', '01084'])
	e.players[0].form = 'alter'
	e.insts[me].code = e.players[0].alter
	e.insts[me].dmg = 3
	const after = (x: Game) => settle(resolveSteps(x, [{ k: 'cost', c: { k: 'res', n: 1 } }], { area: 0, player: 0, src: me })).insts
	e.players[0].hand = [ei[1]]
	const r = after(e)
	assert.deepEqual([r[ei[1]].zone, r[me].dmg], ['discard', 2])
	// Guardians of the Galaxy: every character needs the trait
	const { g: s, ids: si } = fight('drax', ['01088'], ['22033'])
	s.players[0].hand = []
	const n = () => {
		const up = put(s, CARDS.find((c) => c.t === 'upgrade' && /^Attach to an ally/i.test(c.x ?? '') && !c.cost)?.c ?? CARDS.find((c) => c.t === 'upgrade' && /Attach to an ally/i.test(c.x ?? '') && (c.cost ?? 9) <= 1)!.c, 'hand')
		const pal = put(s, CARDS.find((c) => c.t === 'ally' && /guardian/i.test(c.tr ?? ''))!.c, 'play')
		put(s, '01088', 'hand')
		const a = settle(apply(s, { t: 'play', player: 0, uid: up, pay: [], target: pal }))
		assert.equal(a.insts[up].host, pal)
		return a.log.filter((l) => /^Guardians of the Galaxy: After/.test(l.t)).length
	}
	const alone = n()
	// choosing the ally after tapping the card counts too
	const t = structuredClone(s)
	put(t, CARDS.find((c) => c.t === 'ally' && /guardian/i.test(c.tr ?? ''))!.c, 'play')
	const up = put(t, CARDS.find((c) => c.t === 'upgrade' && /^Attach to an ally/i.test(c.x ?? '') && !c.cost)?.c ?? CARDS.find((c) => c.t === 'upgrade' && /Attach to an ally/i.test(c.x ?? '') && (c.cost ?? 9) <= 1)!.c, 'hand')
	let b = apply(t, { t: 'play', player: 0, uid: up, pay: [] })
	assert.equal(b.queue[0]?.kind, 'target')
	b = settle(b)
	assert.ok(b.log.some((l) => /^Guardians of the Galaxy: After/.test(l.t)))
	put(s, '01084', 'play') // Mockingbird is no Guardian
	s.players[0].hand = []
	assert.deepEqual([alone, n()], [1, 0])
	void si
	void guard
})

test('Hellcat and Pip the Troll act from the hand', () => {
	const { g, ids } = fight('daredevil', ['61025'])
	const x = structuredClone(g)
	const cat = ids[0]
	const can = actionsFor(g, 0, cat).some((a) => a.intent.t === 'ability')
	assert.equal(can, /defender/i.test(card(g.players[0].hero).tr ?? ''))
	assert.ok(can)
	let a = settle(useIt(g, cat))
	assert.equal(a.insts[cat].zone, 'play')
	a = settle(apply(a, { t: 'endTurn', player: 0 }))
	assert.notEqual(a.insts[cat].zone, 'play')
	const other = fight('spider_man', ['61025'])
	assert.equal(actionsFor(other.g, 0, other.ids[0]).length, 0)
	void x

	const { g: p, ids: pi } = attacked('spider_man', ['21032', '01088', '01089'], [])
	let b = p.queue.length ? p : apply(p, { t: 'endTurn', player: 0 })
	let n = 0
	let seen = false
	while (b.queue.length && n++ < 60 && !seen) {
		const q = b.queue[0]
		const k = q.kind === 'window' ? q.options.findIndex((o) => o.uid === pi[0]) : -1
		if (k >= 0) {
			seen = true
			b = answer(b, k)
		} else b = answer(b, q.kind === 'defend' || q.kind === 'window' ? null : (autoIntent(b) as { value: number }).value)
	}
	assert.ok(seen)
	assert.equal(b.insts[pi[0]].zone, 'play')
	assert.equal(b.insts[pi[0]].tough, 1)
})

test('When Revealed (Norman Osborn) and "each minion gains: When Defeated"', () => {
	const one = parse(card('02013')).abilities
	assert.deepEqual(one.map((a) => a.villain), ['Green Goblin', 'Norman Osborn'])
	const { g, main } = fight()
	g.insts[main].code = '60142b'
	for (const [code, n] of [['01101', 1], [CARDS.find((c) => c.t === 'minion' && /\bElite\b/i.test(c.tr ?? '') && !/defeat/i.test(c.x ?? ''))!.c, 2]] as const) {
		const x = structuredClone(g)
		x.insts[main].thr = 5
		const m = put(x, code, 'engaged', -1)
		const a = settle(apply(x, { t: 'tool', player: 0, uid: m, op: 'defeat' }))
		assert.equal(a.insts[main].thr, 5 - n, code)
	}
})

// ───────── text that is always true (R12–R14) ─────────

test('who may play it: traits, cards you control, the victory display', () => {
	const { g } = fight('spider_man', ['01088', '01088', '01088', '01088'])
	const can = (x: Game, code: string) => {
		const uid = put(x, code, 'hand')
		return playProblem(x, 0, uid)
	}
	// Inspiring Presence: Avengers only (Spider-Man is one, Daredevil is not)
	assert.equal(!!can(structuredClone(g), '10030')?.startsWith('play only if'), !/avenger/i.test(card(g.players[0].hero).tr ?? ''))
	const gained = structuredClone(g)
	gained.players[0].gained = ['Avenger']
	assert.ok(!can(gained, '10030')?.startsWith('play only if'))
	// S.H.I.E.L.D. Deputy: the dots are no end of a sentence
	assert.match(can(structuredClone(g), '54033') ?? '', /shield|s\.h\.i\.e\.l\.d/i)
	// Giant Stomp only while Giant; Superdense Strike only while Dense (Vision starts Intangible)
	assert.match(can(fight('ant').g, '12003') ?? '', /giant/)
	assert.doesNotMatch(can(sized('ant', 'giant').g, '12003') ?? '', /play only if/)
	assert.match(can(structuredClone(g), '12003') ?? '', /giant/)
	assert.match(can(fight('vision').g, '26009') ?? '', /dense mass form/)
	// Mission Planning: a side scheme in the victory display
	assert.match(can(structuredClone(g), '40017') ?? '', /side scheme/)
	const won = structuredClone(g)
	const s = put(won, '01107', 'side', -1)
	won.insts[s].zone = 'victory'
	assert.equal(can(won, '40017'), null)
	// The Posse needs 3 POSSE characters, not 2
	const posse = CARDS.filter((c) => c.t === 'ally' && /posse/i.test(c.tr ?? '')).map((c) => c.c)
	const two = structuredClone(g)
	for (const c of posse.slice(0, 2)) put(two, c, 'play')
	assert.match(can(structuredClone(two), '40058') ?? '', /play only if/)
	put(two, posse[2] ?? posse[0], 'play')
	assert.doesNotMatch(can(two, '40058') ?? '', /play only if/)
})

test('Max 1 per player, per ally, per round and per phase', () => {
	const { g, ids } = fight('spider_man', ['01057', '01088', '01088', '01088'])
	assert.equal(playProblem(g, 0, ids[0]), null)
	put(g, '01057', 'play')
	assert.equal(playProblem(g, 0, ids[0]), 'max 1 per player')

	// Inspired goes on an ally that has none yet
	const f = fight('spider_man', ['01074', '01088', '01088']).g
	const up = f.players[0].hand[0]
	assert.equal(playProblem(f, 0, up), 'nothing to attach it to')
	const a = put(f, '01084', 'play')
	const b = put(f, '01067', 'play')
	put(f, '01074', 'play', 0, a)
	assert.deepEqual(attachTargets(f, 0, 'an ally', up), [b])

	// Avengers Assemble! once each round; Maximum Velocity once each phase
	let r = fight('spider_man', ['03015', '03015', '01088', '01088', '01088', '01088']).g
	r = settle(apply(r, { t: 'play', player: 0, uid: r.players[0].hand[0], pay: r.players[0].hand.slice(2, 4) }))
	assert.equal(playProblem(r, 0, r.players[0].hand[0]), 'max 1 per round')
	r.plays = undefined
	assert.equal(playProblem(r, 0, r.players[0].hand[0]), null)
	r.plays = [{ player: 0, code: '14005', area: 0 }]
	const v = put(r, '14005', 'hand')
	assert.equal(playProblem(r, 0, v), 'max 1 per phase')
	r.plays[0].past = true
	assert.equal(playProblem(r, 0, v), null)
})

test('Requirement ([mental][mental]): the right types have to be among the resources', () => {
	// Honed Technique (cost 3): Energy + Strength can't, Genius can
	const { g, ids } = fight('spider_man', ['28017', '01088', '01090', '01089'])
	const res = (u: number) => card(g.insts[u].code).res
	assert.deepEqual(ids.slice(1).map(res), ['ee', 'pp', 'mm'])
	const pay = payFor(g, 0, ids[0])!
	assert.ok(pay.includes(ids[3]) && pay.length === 2)
	const no = structuredClone(g)
	no.players[0].hand = no.players[0].hand.filter((u) => u !== ids[3])
	assert.match(playProblem(no, 0, ids[0]) ?? '', /with mental \+ mental/)
	assert.throws(() => apply(g, { t: 'play', player: 0, uid: ids[0], pay: [ids[1], ids[2]] }))
	const done = apply(g, { t: 'play', player: 0, uid: ids[0], pay: [] })
	assert.equal(done.insts[ids[0]].zone, 'play')
})

test('The Power of Justice pays 2 for Justice cards, 1 for others', () => {
	const { g, ids } = fight('spider_man', ['01065', '01057', '01062'])
	assert.deepEqual([card('01065').cost, card('01057').cost, card('01062').res], [2, 2, 'w'])
	assert.equal(playProblem(g, 0, ids[0]), null)
	const other = structuredClone(g)
	other.players[0].hand = ids.slice(1)
	assert.match(playProblem(other, 0, ids[1]) ?? '', /not enough/)
	const a = apply(g, { t: 'play', player: 0, uid: ids[0], pay: [] })
	assert.equal(a.insts[ids[0]].zone, 'play')
	assert.equal(a.insts[ids[2]].zone, 'discard')
	assert.equal(a.paid, 'ww')

	// Band Together: a wild for each ally, 3 at most; Limitless Strength only in hero form
	const b = fight('hulk', ['01069', '21018', '10007'])
	const only = (x: Game, u: number) => (x.players[0].hand = [b.ids[0], u])
	const x = structuredClone(b.g)
	only(x, b.ids[1])
	assert.equal(payFor(x, 0, b.ids[0], undefined, 1), null)
	for (const c of ['01083', '01084', '01067', '01068']) put(x, c, 'play')
	assert.equal(payFor(x, 0, b.ids[0], undefined, 3)?.length, 1)
	assert.equal(payFor(x, 0, b.ids[0], undefined, 4), null)
	const y = structuredClone(b.g)
	only(y, b.ids[2])
	assert.equal(payFor(y, 0, b.ids[0], undefined, 3)?.length, 1)
	y.players[0].form = 'alter'
	assert.equal(payFor(y, 0, b.ids[0], undefined, 1), null)
})

test('cheaper and dearer cards', () => {
	// Hercules: 1 less for each minion engaged with you
	const { g, ids } = fight('thor', ['06011', '01084', '01065'])
	const full = card('06011').cost!
	assert.equal(costOf(g, 0, ids[0]), full)
	put(g, '01101', 'engaged', -1)
	put(g, '01101', 'engaged', -1)
	assert.equal(costOf(g, 0, ids[0]), full - 2)

	// Steve Rogers: the first ally each round; only while he is Steve
	const c = fight('captain_america', ['01084', '01083', '01065', '01088', '01088', '01088'])
	const cap = structuredClone(c.g)
	cap.players[0].form = 'alter'
	cap.insts[c.me].code = cap.players[0].alter
	assert.equal(costOf(c.g, 0, c.ids[0]), card('01084').cost)
	assert.equal(costOf(cap, 0, c.ids[0]), card('01084').cost! - 1)
	assert.equal(costOf(cap, 0, c.ids[2]), card('01065').cost)
	const after = settle(apply(cap, { t: 'play', player: 0, uid: c.ids[0], pay: [] }))
	assert.equal(after.insts[c.ids[0]].zone, 'play')
	assert.equal(costOf(after, 0, c.ids[1]), card('01083').cost)

	// Disavowed: S.H.I.E.L.D. cards cost 1 more
	const d = fight('spider_man', ['08011', '03014'])
	const was = d.ids.map((u) => costOf(d.g, 0, u))
	put(d.g, '50180', 'side', -1)
	assert.deepEqual(d.ids.map((u) => costOf(d.g, 0, u)), [was[0] + 1, was[1]])
})

test('additional costs: Wonder Man discards a card to attack, Mother\'s Orders asks for a resource', () => {
	const { g, ids, v } = fight('spider_man', ['01088'], ['03014'])
	const a = settle(apply(g, { t: 'ally', player: 0, uid: ids[1], power: 'attack', target: v }))
	assert.equal(a.insts[v].dmg, card('03014').atk)
	assert.equal(a.insts[ids[0]].zone, 'discard')
	const none = structuredClone(g)
	none.players[0].hand = []
	assert.throws(() => apply(none, { t: 'ally', player: 0, uid: ids[1], power: 'attack', target: v }), /additional cost/)

	const m = fight('spider_man', ['01088'])
	put(m.g, '13027', 'side', -1)
	const b = settle(hit(m.g, m.v))
	assert.equal(b.insts[m.ids[0]].zone, 'discard')
	assert.ok(b.insts[m.v].dmg > 0)
	assert.throws(() => hit(b, m.v))
})

test('bonuses by name, for everyone, and for what is in play', () => {
	// She-Hulk gets +2 ATK (Superhuman Strength): her own name, not only "your hero"
	const s = fight('she_hulk')
	const atk = stat(s.g, s.me, 'atk')
	put(s.g, '01028', 'play')
	assert.equal(stat(s.g, s.me, 'atk'), atk + 2)

	// Jessica Jones: +1 THW for each side scheme
	const { g, ids, me, v } = fight('spider_man', [], ['01059'])
	assert.equal(stat(g, ids[0], 'thw'), card('01059').thw)
	put(g, '01107', 'side', -1)
	put(g, '01108', 'side', -1)
	assert.equal(stat(g, ids[0], 'thw'), card('01059').thw! + 2)

	// Sound the Alarms: each enemy, and nobody else
	const minion = put(g, '01101', 'engaged', -1)
	const before = [v, minion, me, ids[0]].map((u) => stat(g, u, 'atk'))
	put(g, '16140', 'side', -1)
	assert.deepEqual([v, minion, me, ids[0]].map((u) => stat(g, u, 'atk')), [before[0] + 1, before[1] + 1, before[2], before[3]])

	// Goblin Nation: Goblins only
	const gob = put(g, '02024', 'engaged', -1)
	const [x, y] = [stat(g, gob, 'atk'), stat(g, minion, 'atk')]
	put(g, '02027', 'side', -1)
	assert.deepEqual([stat(g, gob, 'atk'), stat(g, minion, 'atk')], [x + 1, y])

	// Inspired: the ally it is on; Practiced Defense: −1 ATK, never below 0
	put(g, '01074', 'play', 0, ids[0])
	assert.equal(stat(g, ids[0], 'atk'), before[3] + 1)
	for (let k = 0; k < 12; k++) put(g, '33006', 'play', 0, v)
	assert.equal(stat(g, v, 'atk'), 0)
})

test('"if", "instead", "to a maximum": Giant-Man, Captain Marvel\'s Helmet, Iron Man', () => {
	const { g, ids } = fight('spider_man', [], ['12012'])
	const hp = stat(g, ids[0], 'hp')
	assert.equal(stat(g, ids[0], 'atk'), card('12012').atk! + 2)
	g.insts[ids[0]].dmg = hp - 2
	assert.equal(stat(g, ids[0], 'atk'), card('12012').atk)

	const c = fight('captain_marvel')
	const def = stat(c.g, c.me, 'def')
	put(c.g, '01016', 'play')
	assert.equal(stat(c.g, c.me, 'def'), def + 1)
	c.g.players[0].gained = ['aerial']
	assert.equal(stat(c.g, c.me, 'def'), def + 2)

	const i = fight('iron_man')
	const size = handSize(i.g, 0)
	assert.equal(size, card('01029a').hand)
	const tech = CARDS.filter((q) => q.st === 'iron_man' && q.t === 'upgrade' && /tech/i.test(q.tr ?? '')).map((q) => q.c)
	put(i.g, tech[0], 'play')
	assert.equal(handSize(i.g, 0), size + 1)
	for (let k = 0; k < 9; k++) put(i.g, tech[k % tech.length], 'play')
	assert.equal(handSize(i.g, 0), 7)
})

test('the ally limit: The Triskelion adds one, some allies don\'t count', () => {
	const { g } = fight('spider_man', [], ['01083', '01084', '01067'])
	assert.equal(allyLimit(g, 0), 3)
	const q = (x: Game) => apply(x, { t: 'tool', player: 0, uid: x.players[0].ident, op: 'ready' }).queue[0]?.kind
	assert.equal(q(g), undefined)
	const four = structuredClone(g)
	put(four, '01068', 'play')
	assert.equal(q(four), 'allyLimit')
	const more = structuredClone(four)
	put(more, '01073', 'play')
	assert.equal(allyLimit(more, 0), 4)
	assert.equal(q(more), undefined)
	put(g, '12014', 'play') // Stinger doesn't count
	assert.equal(q(g), undefined)
})

test('an undefended attack by Wrecker hurts 2 more', () => {
	const { g, v, me } = fight()
	const w = put(g, '24065', 'engaged', -1)
	assert.equal(stat(g, w, 'atk'), card('24065').atk)
	const dealt = (d: boolean) => {
		const a = resolveSteps(structuredClone(g), [{ k: 'enemyAttacks', who: 'thisCard' } as never], { area: 0, player: 0, src: w })
		return settle(a, d).insts[me].dmg
	}
	const open = dealt(false)
	assert.equal(open, card('24065').atk! + 2)
	assert.equal(dealt(true), Math.max(0, card('24065').atk! - stat(g, me, 'def')))
	void v
})

test('gained keywords and traits, and surge when there is nothing to attach to', () => {
	const g = ready(game())
	// "Each minion gains guard"
	const m = put(g, '01163', 'engaged')
	const before = kw(g, m, 'guard')
	put(g, '45139', 'env')
	assert.deepEqual([before, kw(g, m, 'guard') > 0], [0, true])
	// Star-Lord: "Each ally you control gains the Guardian trait"; Captain Marvel's Flight: Aerial
	const c = ready(game('rhino', ['captain_marvel']))
	c.players[0].form = 'hero'
	c.insts[c.players[0].ident].code = c.players[0].hero
	assert.equal(hasTrait(c, 0, 'aerial'), false)
	put(c, '01017', 'play')
	assert.equal(hasTrait(c, 0, 'aerial'), true)
	// Crossfire's attacks gain piercing; Victory 0 still counts
	assert.ok(kw(g, put(g, '04027', 'engaged'), 'piercing') > 0)
	assert.deepEqual(parse(card('04027')).notes, [])
	assert.ok(parse(card('51036')).keywords.victory)
	assert.ok(parse(card('02019')).rules.some((r) => r.k === 'surgeIfLoose'))
})

test('gained icons, and amplify gives each boost card one more boost icon', () => {
	const { g, v, me } = fight()
	assert.equal(icons(g, 0, 'acc'), 0)
	put(g, '24061', 'env') // Secret Lair: each enemy gains an acceleration icon
	assert.equal(icons(g, 0, 'acc'), 1)
	put(g, '01101', 'engaged')
	assert.equal(icons(g, 0, 'acc'), 2)
	// Pure Force: crisis while Blockbuster is in play, amplify while Chimera is
	put(g, '40109', 'side')
	assert.deepEqual([icons(g, 0, 'cri'), icons(g, 0, 'amp')], [0, 0])
	const byName = (n: string) => CARDS.find((c) => c.n === n && c.t === 'minion')!.c
	put(g, byName('Blockbuster'), 'engaged')
	assert.equal(icons(g, 0, 'cri'), 1)
	assert.ok(!thwartTargets(g, 0).includes(g.areas[0].main))
	const hit = (h: Game) => settle(resolveSteps(structuredClone(h), [{ k: 'enemyAttacks', who: 'villain' } as never], { area: 0, player: 0, src: v })).insts[me].dmg
	const thr = g.insts[g.areas[0].main].thr
	const calm = structuredClone(g)
	put(g, byName('Chimera'), 'engaged')
	assert.equal(icons(g, 0, 'amp'), 1)
	assert.equal(hit(g), hit(calm) + 1)
	assert.equal(g.insts[g.areas[0].main].thr, thr)
})

test('attacks aimed at a marked minion: overkill, more damage; the shield stops piercing', () => {
	const { g, v, me } = fight()
	const m = put(g, '01101', 'engaged')
	const swing = (h: Game, t: number) => settle(apply(h, { t: 'basic', player: 0, power: 'attack', target: t }))
	const hp = stat(g, m, 'hp')
	g.insts[m].dmg = hp - 1
	const atk = stat(g, me, 'atk')
	assert.equal(swing(g, m).insts[v].dmg, 0)
	const a = structuredClone(g)
	put(a, '33032', 'play', 0, m)
	assert.equal(swing(a, m).insts[v].dmg, atk - 1)
	const b = structuredClone(g)
	put(b, '62009', 'play', 0, m)
	assert.equal(swing(b, m).insts[v].dmg, atk + 1)
	// Cap's Shield: retaliate 1, and attacks against him lose piercing
	const s = structuredClone(g)
	put(s, '14029', 'play', 0) // Brute Force: basic attacks gain piercing
	s.insts[v].tough = 1
	s.insts[m].zone = 'encDiscard'
	assert.equal(swing(s, v).insts[v].dmg, stat(s, me, 'atk'))
	put(s, '56143', 'attached', -1, v)
	const after = swing(s, v)
	assert.deepEqual([after.insts[v].dmg, after.insts[v].tough, after.insts[me].dmg], [0, 0, 1])
})

test('traits and keywords copied from others; retaliate X; rows of thresholds', () => {
	const { g, v } = fight()
	// Absorbing Man has the traits of the environments in play
	const am = put(g, '04076', 'engaged')
	assert.ok(!named(g, 0, 'secret lair').length)
	put(g, '24061', 'env')
	put(g, '24064', 'side') // Top Talent: villain and Elite minions
	assert.equal(kw(g, v, 'retaliate'), 1)
	assert.equal(kw(g, am, 'retaliate'), 0)
	// Earth's Mightiest Heroes: each Avenger minion has the printed keywords of the others
	const wasp = put(g, '56074', 'engaged')
	const other = put(g, CARDS.find((c) => c.t === 'minion' && /avenger/i.test(c.tr ?? '') && parse(c).keywords.guard)!.c, 'engaged')
	assert.equal(kw(g, wasp, 'guard'), 0)
	put(g, '56077', 'side')
	assert.ok(kw(g, wasp, 'guard') > 0 && kw(g, other, 'guard') === 1)
	// Mandrill: retaliate for each confused character
	const man = put(g, '24016', 'engaged')
	assert.equal(kw(g, man, 'retaliate'), 0)
	g.insts[v].conf = 1
	g.insts[wasp].conf = 1
	assert.equal(kw(g, man, 'retaliate'), 2)
	// Escort Vehicle: 3 / 6 / 9 speed counters on the main scheme
	const car = put(g, '60130', 'engaged')
	const has = () => ['toughness', 'quickstrike', 'surge'].map((k) => kw(g, car, k))
	assert.deepEqual(has(), [0, 0, 0])
	g.insts[g.areas[0].main].mctr = 6
	assert.deepEqual(has(), [1, 1, 0])
	// Bullseye's attacks are ranged (no retaliate), until he has the Deadly Sai
	const b = fight()
	b.g.insts[b.v].code = '60065'
	put(b.g, '53034', 'play', 0)
	assert.equal(kw(b.g, b.me, 'retaliate'), 1)
	const hurt = (h: Game) => settle(resolveSteps(structuredClone(h), [{ k: 'enemyAttacks', who: 'villain' } as never], { area: 0, player: 0, src: b.v })).insts[b.v].dmg
	assert.equal(hurt(b.g), 0)
	put(b.g, '60070', 'attached', -1, b.v)
	assert.equal(hurt(b.g), 1)
})

test('Hawkeye\'s Bow: only Arrow attacks are ranged; Touched and Hope Summers', () => {
	const h = fight('hawkeye')
	put(h.g, '04002', 'play', 0)
	assert.deepEqual([kw(h.g, h.me, 'ranged'), kw(h.g, h.me, 'arrow:ranged')], [0, 1])
	const r = fight('rogue')
	const t = put(r.g, '38002', 'play', 0, r.v)
	assert.deepEqual([kw(r.g, r.me, 'retaliate'), kw(r.g, r.me, 'overkill')], [1, 0])
	r.g.insts[t].host = put(r.g, '01101', 'engaged')
	assert.deepEqual([kw(r.g, r.me, 'retaliate'), kw(r.g, r.me, 'overkill')], [0, 1])
})

test('Teamwork: the new minion activates if a teammate is in play; the first minion each round surges', () => {
	const reveal = (g: Game, code: string) => {
		const u = put(g, code, 'side', -1)
		g.insts[u].zone = 'encDeck'
		g.areas[0].encDeck.unshift(u)
		g.jobs.push({ k: 'reveal', area: 0, player: 0, uid: u, step: 0, fromDeck: true })
		return settle(apply(g, { t: 'tool', player: 0, uid: g.players[0].ident, op: 'ready' }))
	}
	const said = (g: Game, r: RegExp) => g.log.filter((l) => r.test(l.t)).length
	const alone = reveal(fight().g, '56074')
	assert.equal(said(alone, /^Teamwork/), 0)
	const { g } = fight()
	put(g, '56150', 'engaged')
	assert.equal(said(reveal(g, '56074'), /^Teamwork: Wasp/), 1)

	const s = fight().g
	put(s, '57016', 'side')
	const one = reveal(s, '01101')
	assert.equal(said(one, /surge/i), 1)
	assert.equal(said(reveal(one, '01101'), /surge/i), 1) // the second one doesn't
})

// ───────── R16: "cannot", "can only", "must" ─────────
const why = (g: Game, u: number, label: RegExp) => actionsFor(g, 0, u).find((a) => label.test(a.label))?.why

test('cannot take damage: always, while something is in play, or only from some cards', () => {
	const { g, v } = fight()
	const zap = (h: Game, t: number, src = v) => resolveSteps(structuredClone(h), [{ k: 'dmg', n: 1, to: 'picks' }], { area: 0, player: 0, src, picks: [t] }).insts[t]
	const robot = put(g, '05028', 'engaged')
	g.insts[robot].tough = 1
	assert.deepEqual([zap(g, robot).dmg, zap(g, robot).tough], [0, 1], 'the tough card stays')
	// Loki, while a side scheme is in play
	g.insts[v].code = '21160'
	assert.equal(zap(g, v).dmg, 1)
	put(g, '57016', 'side')
	assert.equal(zap(g, v).dmg, 0)
	// Thomas Edison hides behind another minion
	const e = fight()
	const ed = put(e.g, '05027', 'engaged')
	assert.equal(zap(e.g, ed).dmg, 1)
	put(e.g, '01101', 'engaged')
	assert.equal(zap(e.g, ed).dmg, 0)
	// Killmonger: not from Black Panther upgrades
	const k = put(e.g, '01157', 'engaged')
	const claw = put(e.g, CARDS.find((c) => c.t === 'upgrade' && /black panther/i.test(c.tr ?? ''))!.c, 'play')
	assert.deepEqual([zap(e.g, k, claw).dmg, zap(e.g, k, e.me).dmg], [0, 1])
	// Blob 3.14: 2 from each attack
	const b = put(e.g, '39055', 'engaged')
	e.g.insts[e.me].bonus = { atk: 5 }
	assert.equal(settle(hit(e.g, b)).insts[b].dmg, 2)
})

test('threat that cannot be removed: at all, by thwarting, or except by somebody', () => {
	const { g, me } = fight()
	const s = put(g, '31030', 'side') // while a Criminal minion is in play
	g.insts[s].thr = 4
	assert.ok(thwartTargets(g, 0).includes(s))
	const c = put(g, CARDS.find((q) => q.t === 'minion' && /criminal/i.test(q.tr ?? ''))!.c, 'engaged')
	assert.ok(!thwartTargets(g, 0).includes(s))
	delete g.insts[c]
	assert.equal(apply(g, { t: 'basic', player: 0, power: 'thwart', target: s }).insts[s].thr, 4 - stat(g, me, 'thw'))
	// Technovirus Purge: only Cable
	const t = put(g, '40006', 'side')
	g.insts[t].thr = 3
	assert.ok(!thwartTargets(g, 0).includes(t))
	const cable = fight('cable')
	const u = put(cable.g, '40006', 'side')
	cable.g.insts[u].thr = 3
	assert.ok(thwartTargets(cable.g, 0).includes(u))
	// Retinal Display: only the scheme with the most threat
	const r = fight()
	const [a, b] = [put(r.g, '57016', 'side'), put(r.g, '31030', 'side')]
	r.g.insts[a].thr = 90
	r.g.insts[b].thr = 91
	assert.equal(thwartTargets(r.g, 0).length > 1, true)
	put(r.g, '27186a', 'attached', -1, r.me)
	assert.deepEqual(thwartTargets(r.g, 0), [b])
})

test('cannot be defeated until the other one is gone; cannot leave play', () => {
	const { g } = fight()
	const s = put(g, '10027', 'side') // no threat may go while Abomination is there
	const day = put(g, '04140', 'side') // cannot leave play while The Sleeper is in play
	const sleeper = put(g, CARDS.find((c) => c.n === 'The Sleeper' && c.t === 'minion')!.c, 'engaged')
	g.insts[s].thr = 1
	g.insts[day].thr = 1
	const a = settle(apply(g, { t: 'basic', player: 0, power: 'thwart', target: day }))
	assert.equal(a.insts[day].zone, 'side')
	const b = structuredClone(g)
	delete b.insts[sleeper]
	assert.notEqual(settle(apply(b, { t: 'basic', player: 0, power: 'thwart', target: day })).insts[day].zone, 'side')
	// Citizen V needs a Thunderbolt minion in the victory display
	const c = fight()
	c.g.insts[c.v].code = '50129a'
	c.g.areas[0].villainSeq = ['50129a']
	c.g.areas[0].vStage = 0
	c.g.insts[c.v].dmg = 500
	const kept = settle(hit(c.g, c.v))
	assert.equal(kept.phase === 'over', false)
	const m = put(kept, CARDS.find((q) => q.t === 'minion' && /thunderbolt/i.test(q.tr ?? ''))!.c, 'engaged')
	kept.insts[m].zone = 'victory'
	assert.equal(settle(apply(kept, { t: 'draw', player: 0 })).winner, 'heroes')
})

test('cannot ready, attack, thwart, change form, activate or defend', () => {
	const { g, me } = fight()
	put(g, '21083', 'attached', -1, me) // Restrained
	g.insts[me].ex = true
	const r = resolveSteps(structuredClone(g), [{ k: 'ready', who: 'hero' } as never], { area: 0, player: 0, src: me })
	assert.equal(r.insts[me].ex, true)
	// Imprisoned: no thwart, no attack, no alter-ego
	const p = fight()
	put(p.g, '60150', 'attached', -1, p.me)
	p.g.players[0].flippedThisRound = false
	for (const l of [/^Attack/, /^Thwart/, /^Flip/]) assert.match(why(p.g, p.me, l) ?? '', /Imprisoned/)
	assert.throws(() => hit(p.g, p.v))
	// Mental Paralysis: that minion does nothing in the villain phase
	const n = fight()
	const thug = put(n.g, '01101', 'engaged')
	put(n.g, '34008', 'attached', 0, thug)
	const done = settle(resolveSteps(structuredClone(n.g), [{ k: 'enemyAttacks', who: 'eachMinion' } as never], { area: 0, player: 0, src: thug }))
	assert.equal(done.insts[n.me].dmg, n.g.insts[n.me].dmg)
	// Drax cannot attack minions
	const d = fight('spider_man')
	const drax = put(d.g, '18019', 'play')
	const min = put(d.g, '01102', 'engaged')
	assert.ok(!attackTargets(d.g, 0, drax).includes(min))
	assert.ok(attackTargets(d.g, 0).includes(min))
})

test('Melter: an ally must defend, if able', () => {
	const { g } = fight()
	const mel = put(g, '01132', 'engaged')
	const ally = put(g, CARDS.find((c) => c.t === 'ally' && c.hp === 3 && !c.x?.includes('defend'))!.c, 'play')
	const step = [{ k: 'enemyAttacks', who: 'thisCard' } as never]
	let a = resolveSteps(structuredClone(g), step, { area: 0, player: 0, src: mel })
	let q = a.queue[0]
	assert.ok(q.kind === 'defend' && q.must)
	assert.deepEqual(q.kind === 'defend' && q.options, [ally])
	assert.throws(() => answer(a, null))
	g.insts[ally].ex = true
	a = resolveSteps(structuredClone(g), step, { area: 0, player: 0, src: mel })
	q = a.queue[0]
	assert.ok(q.kind === 'defend' && !q.must)
})

// ───────── R17: damage reduction, "ignores …", blank text boxes, "treat … as …" ─────────
const zapped = (h: Game, t: number, n: number, how?: 'attack', src = h.areas[0].villain) => resolveSteps(structuredClone(h), [{ k: 'dmg', n, to: 'picks' }], { area: 0, player: 0, src, picks: [t], how }).insts[t].dmg

test('damage reduction: from attacks only, not from an attacker with the right trait, consequential damage', () => {
	const { g, v, me } = fight()
	g.insts[me].bonus = { atk: 3 }
	const plain = settle(hit(g, v)).insts[v].dmg
	put(g, '27150', 'attached', -1, v) // Neocarbon Scales
	assert.equal(settle(hit(g, v)).insts[v].dmg, plain - 1)
	assert.equal(zapped(g, v, 2), 2, 'not an attack')
	// a tough status card stays when nothing is left of the damage
	const weak = structuredClone(g)
	weak.insts[me].bonus = { atk: 1 - stat(weak, me, 'atk') + 3 }
	weak.insts[v].tough = 1
	assert.equal(stat(weak, me, 'atk'), 1)
	assert.deepEqual([settle(hit(weak, v)).insts[v].dmg, settle(hit(weak, v)).insts[v].tough], [0, 1])
	// Thumbelina: not from Tiny attackers
	const th = put(g, '40182', 'engaged')
	assert.equal(zapped(g, th, 2, 'attack', me), 1)
	g.players[0].gained = ['tiny']
	assert.equal(zapped(g, th, 2, 'attack', me), 2)
	// Echo: your hero's DEF, enemy attacks only
	const e = put(g, '61038', 'play')
	const n = stat(g, me, 'def') + 1
	assert.deepEqual([zapped(g, e, n, 'attack'), zapped(g, e, 1, 'attack', me)], [1, 1])
	// Venom: no consequential damage lost while the main scheme is empty
	const f = fight()
	const ven = put(f.g, '22013', 'play')
	const go = (thr: number) => {
		f.g.insts[f.main].thr = thr
		return settle(apply(structuredClone(f.g), { t: 'ally', player: 0, uid: ven, power: 'attack', target: f.v })).insts[ven].dmg
	}
	assert.equal(go(3) - go(0), 1)
})

test('ignoring guard, patrol, crisis and retaliate', () => {
	const { g, v, main } = fight()
	g.insts[main].thr = 5
	put(g, '01101', 'engaged') // guard
	put(g, CARDS.find((c) => c.t === 'side_scheme' && c.ic?.cri)!.c, 'side')
	const cat = put(g, '32002', 'play')
	const other = put(g, '26015', 'play')
	const fan = put(g, '21191', 'play') // crisis only
	assert.deepEqual([cat, other, fan].map((u) => attackTargets(g, 0, u).includes(v)), [true, false, false])
	assert.deepEqual([cat, other, fan].map((u) => thwartTargets(g, 0, u).includes(main)), [true, false, true])
	assert.ok(!thwartTargets(g, 0).includes(main))
	put(g, CARDS.find((c) => c.t === 'minion' && parse(c).keywords.patrol)!.c, 'engaged')
	assert.deepEqual([cat, fan].map((u) => thwartTargets(g, 0, u).includes(main)), [true, false])
	// Retinal Display: your hero's basic thwarts
	const r = fight()
	put(r.g, CARDS.find((c) => c.t === 'side_scheme' && c.ic?.cri)!.c, 'side')
	r.g.insts[r.main].thr = 5
	put(r.g, '27186a', 'play')
	assert.ok(thwartTargets(r.g, 0).includes(r.main))
	// Aerial Bombardment: the villain ignores retaliate, unless you are Aerial
	const b = fight()
	put(b.g, '03009', 'play') // needs Captain America: nothing for Spider-Man
	const back = (h: Game) => settle(resolveSteps(structuredClone(h), [{ k: 'enemyAttacks', who: 'villain' } as never], { area: 0, player: 0, src: b.v })).insts[b.v].dmg
	put(b.g, '53034', 'play') // your hero gains retaliate 1
	assert.equal(back(b.g), 1)
	put(b.g, '40152', 'attached', -1, b.v)
	assert.equal(back(b.g), 0)
	b.g.players[0].gained = ['aerial']
	assert.equal(back(b.g), 1)
})

test('blank text boxes: your identity, somebody by name, a kind of card; the text comes back', () => {
	const { g, me } = fight()
	const x = settle(apply(g, { t: 'draw', player: 0 }))
	const collar = put(x, '40092', 'attached', -1, me)
	const a = settle(apply(x, { t: 'draw', player: 0 }))
	assert.equal(a.insts[me].blank, true)
	// no Spider-Sense any more
	const cards = (h: Game) => settle(resolveSteps(structuredClone(h), [{ k: 'enemyAttacks', who: 'villain' } as never], { area: 0, player: 0, src: h.areas[0].villain })).players[0].hand.length
	assert.equal(cards(x.insts[collar] ? a : a), a.players[0].hand.length)
	assert.equal(cards(g), g.players[0].hand.length + 1)
	delete a.insts[collar]
	assert.equal(settle(apply(a, { t: 'draw', player: 0 })).insts[me].blank, undefined)
	// Wrapped in Metal: the minion loses guard
	const m = put(g, '01101', 'engaged')
	put(g, '49007', 'play', 0, m)
	assert.ok(!kw(settle(apply(g, { t: 'draw', player: 0 })), m, 'guard'))
	// Panic in the Streets: Location and Persona supports
	const p = fight()
	const may = put(p.g, '01006', 'play') // Aunt May, Persona
	put(p.g, '27127', 'side')
	const q = settle(apply(p.g, { t: 'draw', player: 0 }))
	assert.equal(q.insts[may].blank, true)
	assert.equal(actionsFor(q, 0, may).length, 0)
})

test('Beguiled: the best ally turns into a minion with SCH = THW, and comes back when it is gone', () => {
	const { g, me } = fight()
	const small = put(g, '32002', 'play')
	const big = put(g, CARDS.find((c) => c.t === 'ally' && c.cost === 5 && c.thw === 2)!.c, 'play')
	const src = put(g, '21178', 'attached', -1)
	g.insts[src].zone = 'boost'
	const steps = parse(card('21178')).abilities[0].steps
	const a = settle(resolveSteps(structuredClone(g), steps, { area: 0, player: 0, src }))
	assert.deepEqual([a.insts[big].zone, a.insts[big].ctrl, a.insts[src].host, a.insts[small].zone], ['engaged', 0, big, 'play'])
	assert.equal(stat(a, big, 'sch'), 2)
	assert.ok(attackTargets(a, 0).includes(big))
	// defeated: back in its owner's discard pile, not the encounter deck's
	a.insts[big].dmg = 99
	const dead = settle(apply(a, { t: 'draw', player: 0 }))
	assert.ok(dead.players[0].discard.includes(big))
	assert.equal(dead.insts[big].as, undefined)
	// the attachment leaves: an ally again
	const b = settle(resolveSteps(structuredClone(g), steps, { area: 0, player: 0, src }))
	delete b.insts[src]
	const free = settle(apply(b, { t: 'draw', player: 0 }))
	assert.deepEqual([free.insts[big].zone, free.insts[big].as], ['play', undefined])
	// no ally: surge
	delete g.insts[small]
	delete g.insts[big]
	assert.equal(g.insts[me].zone, 'identity')
	g.insts[src].zone = 'encDiscard'
	g.areas[0].encDiscard.push(src)
	assert.ok(!parse(card('21178')).abilities[0].steps.some((s) => s.k === 'manual'))
})

test('Mind Control: a minion fights for you, with consequential damage', () => {
	const { g, v } = fight()
	const thug = put(g, CARDS.find((c) => c.t === 'minion' && c.sch === 1 && c.atk === 1 && (c.hp ?? 0) >= 3 && !/elite/i.test(c.tr ?? '') && !c.x?.includes('takes'))!.c, 'engaged', -1)
	const elite = put(g, CARDS.find((c) => c.t === 'minion' && /elite/i.test(c.tr ?? ''))!.c, 'engaged', -1)
	assert.deepEqual(attachTargets(g, 0, 'a non-ELITE minion'), [thug])
	void elite
	put(g, '34009', 'play', 0, thug)
	delete g.insts[elite]
	const a = settle(apply(g, { t: 'draw', player: 0 }))
	assert.deepEqual([a.insts[thug].zone, stat(a, thug, 'thw')], ['play', 1])
	assert.equal(actionsFor(a, 0, thug).length, 2)
	const b = settle(apply(a, { t: 'ally', player: 0, uid: thug, power: 'attack', target: v }))
	assert.deepEqual([b.insts[v].dmg - a.insts[v].dmg, b.insts[thug].dmg], [1, 1])
})

test('Restricted cards: two, Laser Swords count twice, a holster makes room; one player side scheme', () => {
	const sword = CARDS.filter((c) => c.t === 'upgrade' && parse(c).keywords.restricted && !parse(c).keywords.permanent && /weapon/i.test(c.tr ?? '')).map((c) => c.c)
	const asked = (codes: string[]) => {
		const { g } = fight()
		codes.forEach((c) => put(g, c, 'play'))
		return apply(g, { t: 'draw', player: 0 })
	}
	assert.equal(asked([sword[0], sword[1]]).queue.length, 0)
	const q = asked([sword[0], sword[1], sword[2]])
	assert.equal(q.queue[0]?.kind, 'allyLimit')
	assert.equal(settle(q).queue.length, 0)
	assert.equal(asked(['44055', sword[0]]).queue[0]?.kind, 'allyLimit')
	assert.equal(asked([sword[0], sword[1], sword[2], '20021']).queue.length, 0)
	const pss = CARDS.filter((c) => c.t === 'player_side_scheme' && c.c !== '40190a').map((c) => c.c)
	const s = fight().g
	const two = [put(s, pss[0], 'side'), put(s, pss[1], 'side'), put(s, '40190a', 'side')]
	two.forEach((u) => (s.insts[u].thr = 3))
	const r = apply(s, { t: 'draw', player: 0 })
	assert.deepEqual(r.queue[0]?.kind === 'allyLimit' && r.queue[0].options, two.slice(0, 2))
	assert.equal(settle(r).queue.length, 0)
})

test('free for the right trait, Haywire, Radiation Exposure, secret counters, Masterful Mirage', () => {
	const { g, ids, me } = fight('spider_man', ['27023', '01088'])
	const free = /web-warrior/i.test(card(g.players[0].hero).tr ?? '')
	assert.equal(costOf(g, 0, ids[0]), free ? 0 : card('27023').cost)
	g.players[0].gained = ['web-warrior']
	assert.equal(costOf(g, 0, ids[0]), 0)
	put(g, '29038', 'attached', -1, me)
	assert.match(resourcesOf(g, ids[1]), /^e+$/)
	const atk = stat(g, me, 'atk')
	put(g, '50153', 'attached', -1, me)
	assert.equal(stat(g, me, 'atk'), atk - 1)
	g.players[0].gained = ['gamma']
	assert.equal(stat(g, me, 'atk'), atk + 1)
	const env = put(g, '50181a', 'env', -1)
	g.insts[env].ctr = 4
	const f = settle(apply(g, { t: 'draw', player: 0 })).insts[env]
	assert.deepEqual([f.code, f.zone, f.host], ['50181b', 'attached', g.areas[0].villain])
	const m = fight()
	m.g.insts[m.v].code = CARDS.find((c) => c.t === 'villain' && c.n === 'Mysterio')!.c
	const mir = put(m.g, '27090', 'attached', -1, m.v)
	const deck = m.g.players[0].deck.length
	const z = settle(hit(m.g, m.v))
	assert.deepEqual([z.insts[m.v].dmg, z.players[0].deck.length, z.insts[mir].zone], [0, deck - 4, 'encDiscard'])
	// Webbed Up: discarded instead of the attack, and you are stunned
	const w = fight()
	const web = put(w.g, '27166', 'attached', -1, w.me)
	const y = settle(hit(w.g, w.v))
	assert.deepEqual([y.insts[w.v].dmg, y.insts[web].zone, y.insts[w.me].stun], [0, 'encDiscard', 1])
})

/** reveal an encounter card to the first player */
/** obligations first ask "flip to alter-ego?": no, unless told */
const noFlip = (a: Game, flip = false) => (a.queue[0]?.kind === 'choose' && (a.queue[0] as { options: string[] }).options[0] === 'Flip to alter-ego' ? answer(a, flip ? 0 : 1) : a)
const turnUp = (g: Game, code: string) => {
	const uid = put(g, code, 'side', -1)
	return { uid, g: noFlip(resolveSteps(g, [{ k: 'revealThis' }], { area: 0, player: 0, src: uid })) }
}

test('Spider-Man, Iron Man: what was discarded counts (types, resources); cards lie facedown under Highway Robbery', () => {
	const { g, main } = fight('spider_man', ['01088'])
	g.insts[main].thr = 0
	const plans = settle(turnUp(g, '01169').g)
	assert.deepEqual([plans.insts[main].thr, plans.players[0].hand.length], [1, 0]) // Energy: two of one type
	const { uid, g: rob } = turnUp(g, '01166')
	const card1 = g.players[0].hand[0]
	assert.deepEqual([rob.players[0].hand.length, rob.insts[card1].zone, rob.insts[card1].host], [0, 'removed', uid])
	rob.insts[uid].thr = 1
	const back = settle(resolveSteps(rob, [{ k: 'thwart', n: 1, from: 'thisCard' }], { area: 0, player: 0, src: uid }))
	assert.deepEqual([back.players[0].hand, back.insts[uid].zone], [[card1], 'encDiscard'])
	const gone = apply(rob, { t: 'tool', player: 0, uid, op: 'discard' })
	assert.equal(gone.insts[card1].zone, 'discard')

	// Electromagnetic Backlash: 5 cards, 3 of them Energy (2 icons each)
	const b = fight('iron_man')
	const top = ['01088', '01089', '01088', '01090', '01088'].map((c) => put(b.g, c, 'hand'))
	b.g.players[0].hand = []
	top.forEach((u) => (b.g.insts[u].zone = 'deck'))
	b.g.players[0].deck.unshift(...top)
	assert.equal(settle(turnUp(b.g, '01174').g).insts[b.me].dmg, 6)
})

test('Iron Man: Electric Whip Attack and Business Problems count, exhaust and discard your upgrades', () => {
	const { g, ids, me, v } = fight('iron_man', [], ['01035', '01036'])
	const whip = turnUp(g, '01173').g
	assert.equal(whip.queue[0].kind, 'choose')
	assert.equal(settle(answer(whip, 0)).insts[me].dmg, 2)
	const lost = answer(answer(whip, 1), ids[1])
	assert.deepEqual([lost.insts[ids[1]].zone, lost.insts[me].dmg], ['discard', 0])
	const biz = answer(turnUp(g, '01170').g, 1)
	assert.deepEqual(ids.map((u) => biz.insts[u].ex), [true, true])
	// the boost ability: only when nobody defends
	const boost = (defend: boolean) => {
		const h = structuredClone(g)
		const b = put(h, '01173', 'side', -1)
		h.insts[b].zone = 'encDeck'
		h.areas[0].encDeck.unshift(b)
		return settle(resolveSteps(h, [{ k: 'activate', mode: 'attack' }], { area: 0, player: 0, src: v }), defend)
	}
	assert.equal(ids.filter((u) => boost(false).insts[u].zone === 'discard').length, 1)
	assert.equal(ids.filter((u) => boost(true).insts[u].zone === 'discard').length, 0)
})

test('Captain America: Shield Toss, Man Out of Time, Hit Squad, Hail Hydra!', () => {
	const shield = CARDS.find((c) => c.n === "Captain America's Shield" && c.t === 'upgrade')!.c
	const { g, ids, v } = fight('captain_america', ['03006', '01088', '01089', '01090'])
	assert.ok(playProblem(g, 0, ids[0])) // no shield to throw
	const sh = put(g, shield, 'play')
	const m = [put(g, '01101', 'engaged', -1), put(g, '01110', 'engaged', -1)]
	m.forEach((u) => ((g.insts[u].ctrl = 0), (g.insts[u].code = '01110')))
	g.insts[v].dmg = 0
	let a = apply(g, { t: 'play', player: 0, uid: ids[0], pay: [] })
	a = answer(answer(answer(a, ids[1]), ids[2]), null) // X = 2
	assert.deepEqual([a.insts[sh].zone, a.insts[ids[3]].zone], ['hand', 'hand'])
	assert.equal(a.queue[0].kind, 'target')
	a = settle(answer(answer(a, v), m[0]))
	assert.deepEqual([a.insts[v].dmg, a.insts[m[0]].zone, a.insts[m[1]].dmg], [4, 'encDiscard', 0])

	const late = fight('captain_america', ['01088', '01089', '01090', '01088', '01089'])
	const half = settle(answer(turnUp(late.g, '03026').g, 1))
	assert.equal(half.players[0].hand.length, 3)

	const two = ready(game('rhino', ['captain_america', 'spider_man']))
	const boosts = two.areas[0].encDeck.slice(0, 2).map((u) => card(two.insts[u].code).boost ?? 0)
	const squad = settle(turnUp(two, '03027').g)
	assert.deepEqual([0, 1].map((p) => squad.insts[squad.players[p].ident].dmg), boosts)

	// a Hydra minion attacks the first player; the second searches for one
	two.players.forEach((p) => (p.form = 'hero'))
	const hydra = CARDS.filter((c) => c.t === 'minion' && /hydra/i.test(c.tr ?? '') && !c.x)[0] ?? CARDS.find((c) => c.t === 'minion' && /hydra/i.test(c.tr ?? ''))!
	two.areas[0].encDeck.forEach((u) => (two.insts[u].zone = 'removed'))
	two.areas[0].encDeck = []
	two.areas[0].encDiscard = []
	const near = put(two, hydra.c, 'engaged', -1)
	const far = put(two, hydra.c, 'engaged', -1)
	two.insts[far].zone = 'encDeck'
	two.areas[0].encDeck.push(far)
	const hail = settle(turnUp(two, '03030').g)
	assert.deepEqual([hail.insts[far].zone, hail.insts[far].ctrl, hail.insts[near].ctrl], ['engaged', 1, 0])
	// stunned: it didn't attack, so the first player searches (and finds the only one)
	two.insts[near].stun = 1
	assert.equal(settle(turnUp(two, '03030').g).insts[far].ctrl, 0)
})

test('Hulk: Crushing Blow takes only physical (or wild) resources; Clash Of The Titans', () => {
	const energy = fight('hulk', ['10002', '01088'])
	assert.match(playProblem(energy.g, 0, energy.ids[0]) ?? '', /not enough/)
	energy.g.players[0].pool = 'e'
	assert.match(playProblem(energy.g, 0, energy.ids[0]) ?? '', /not enough/)
	const strength = fight('hulk', ['10002', '01088', '01090'])
	assert.equal(playProblem(strength.g, 0, strength.ids[0]), null)
	assert.deepEqual(payFor(strength.g, 0, strength.ids[0]), [strength.ids[2]])

	const { g, ids, me, v } = fight('hulk', [], ['01058'])
	const clash = settle(turnUp(g, '10028').g)
	assert.ok(clash.insts[me].dmg >= stat(g, v, 'atk'))
	assert.equal(clash.insts[ids[0]].dmg, 0)
	// in alter-ego form the ally is the strongest
	g.players[0].form = 'alter'
	const ally = settle(turnUp(g, '10028').g)
	assert.equal(ally.insts[me].dmg, 0)
	assert.ok(ally.insts[ids[0]].zone === 'discard' || ally.insts[ids[0]].dmg > 0)
})

test("Thor: Lightning Strike goes through tough with Aerial, Odin's Anger, Trickster", () => {
	const { g, ids, v, main, me } = fight('thor', ['06006', '01088', '01088'])
	const thug = put(g, '01110', 'engaged', -1)
	g.insts[thug].ctrl = 0
	g.insts[v].tough = 1
	const cast = (h: Game) => {
		const a = apply(h, { t: 'play', player: 0, uid: ids[0], pay: [ids[1]] })
		return settle(a.queue[0]?.kind === 'choose' ? answer(a, a.queue[0].options.length - 1) : a)
	}
	const plain = cast(g)
	assert.deepEqual([plain.insts[v].dmg, plain.insts[v].tough, plain.insts[thug].zone], [0, 0, 'encDiscard'])
	g.players[0].gained = ['aerial']
	const fly = cast(g)
	assert.deepEqual([fly.insts[v].dmg, fly.insts[v].tough], [2, 1])

	const mj = put(g, CARDS.find((c) => c.n === 'Mjolnir' && c.t === 'upgrade')!.c, 'play')
	const odin = answer(turnUp(g, '06026').g, 1)
	assert.deepEqual([odin.insts[mj].zone, odin.insts[me].stun], ['discard', 1])
	g.insts[main].thr = 0
	const types = new Set(g.players[0].deck.slice(0, 3).map((u) => card(g.insts[u].code).t)).size
	assert.equal(settle(turnUp(g, '06030').g).insts[main].thr, types)
})

test("Wolverine: claws start in play and play attacks for damage; Healing Factor, Jubilee, Berserker Barrage, Death Factor", () => {
	const fresh = newGame({ mode: 'coop', seed: 3, players: [{ name: 'A', hero: 'wolverine', deck: deckCodes(starterDeck('wolverine', 'aggression', null, 3)), area: 0 }], areas: [{ scenario: 'rhino', modular: [], expert: false }] })
	const claws0 = named(fresh, 0, "Wolverine's Claws")[0]
	assert.deepEqual([fresh.insts[claws0].zone, fresh.players[0].hand.length, fresh.players[0].deck.includes(claws0)], ['play', handSize(fresh, 0), false])

	const { g, ids, me, v } = fight('wolverine', ['35008', '01088', '35003', '01088', '01089', '01090'])
	const claws = named(g, 0, "Wolverine's Claws")[0]
	g.insts[claws].ex = false
	g.insts[me].dmg = 0
	g.insts[v].dmg = 0
	g.insts[v].tough = 1
	const cost = card('35008').cost!
	// only the attack event can be chosen; piercing takes the tough card off, nothing is paid
	const a = settle(apply(g, { t: 'ability', player: 0, uid: claws, ab: 0 }))
	assert.deepEqual([a.insts[ids[0]].zone, a.insts[me].dmg, a.insts[v].dmg, a.insts[v].tough, a.insts[claws].ex, a.players[0].hand.length], ['discard', cost, 4, 0, true, 5])
	const none = structuredClone(g)
	none.players[0].hand = none.players[0].hand.filter((u) => u !== ids[0])
	assert.throws(() => apply(none, { t: 'ability', player: 0, uid: claws, ab: 0 }), /can't pay/)

	// Berserker Barrage again after a defeat, for 2 damage
	g.insts[v].tough = 0
	const thug = put(g, '01110', 'engaged', -1)
	let b = apply(g, { t: 'play', player: 0, uid: ids[0], pay: [], target: thug })
	assert.equal(b.insts[thug].zone, 'encDiscard')
	assert.match(b.queue[0].text, /defeated an enemy/)
	b = settle(answer(b, 0))
	assert.deepEqual([b.insts[me].dmg, b.insts[v].dmg], [2, 4])

	// Jubilee: +2 for basic attacks against the chosen enemy, this phase only
	const h = structuredClone(g)
	const other = put(h, '01110', 'engaged', -1)
	h.insts[v].dmg = 0
	h.players[0].pool = 'wwwww'
	let j = apply(h, { t: 'play', player: 0, uid: ids[2], pay: [] })
	while (j.queue[0]?.kind === 'window') j = answer(j, 0)
	j = settle(answer(j, v))
	const atk = stat(j, me, 'atk')
	assert.equal(settle(hit(j, v)).insts[v].dmg, atk + 2)
	assert.equal(settle(hit(j, other)).insts[v].dmg, 0)

	// Healing Factor heals 2 when the player phase begins
	const w = structuredClone(g)
	w.insts[me].dmg = 4
	w.areas[0].encDeck.forEach((u) => (w.insts[u].code = '01110'))
	const before = settle(apply(w, { t: 'endTurn', player: 0 }), true)
	assert.ok(before.log.some((l) => /heals 2 damage/.test(l.t)))

	// Death Factor: discard it instead of healing, or keep it and heal
	const d = structuredClone(g)
	d.players[0].form = 'alter'
	d.insts[me].code = d.players[0].alter
	d.insts[me].dmg = 5
	const df = put(d, '35030', 'attached', -1, me)
	const ask = apply(d, { t: 'basic', player: 0, power: 'recover' })
	assert.equal(ask.queue[0].kind, 'window')
	const off = settle(answer(ask, 0))
	assert.deepEqual([off.insts[df].zone, off.insts[me].dmg], ['encDiscard', 5])
	const heals = answer(ask, null)
	assert.equal(heals.insts[df].zone, 'attached')
	assert.equal(heals.insts[me].dmg, Math.max(0, 5 - stat(d, me, 'rec')))

	// Regenerative Healing takes off both kinds of status card
	const r = put(d, '35012', 'hand')
	d.insts[me].stun = d.insts[me].conf = 1
	d.players[0].pool = 'wwww'
	const clean = settle(answer(apply(d, { t: 'play', player: 0, uid: r, pay: [] }), 1))
	assert.deepEqual([clean.insts[me].stun, clean.insts[me].conf], [0, 0])
})

test('Black Widow: Attacrobatics, Taskmaster as a boost card, Burn Notice', () => {
	const { g, me, v } = fight('black_widow', [], ['08006'])
	const [acro] = named(g, 0, 'Attacrobatics')
	const boosted = CARDS.find((c) => c.f === 'encounter' && c.boost === 2 && !/boost/i.test(c.x ?? '') && c.t === 'treachery')!.c
	const swing = (h: Game, code: string) => {
		const b = h.next++
		h.insts[b] = { uid: b, code, owner: -1, ctrl: -1, area: 0, zone: 'encDeck', dmg: 0, thr: 0, ctr: 0, ex: false, stun: 0, conf: 0, tough: 0 }
		h.areas[0].encDeck.unshift(b)
		h.insts[me].dmg = h.insts[v].dmg = 0
		return resolveSteps(h, [{ k: 'activate', mode: 'attack' }], { area: 0, player: 0, src: v })
	}
	const no = (h: Game) => {
		while (h.queue[0]?.kind === 'defend') h = answer(h, null)
		return h
	}
	const asked = no(swing(structuredClone(g), boosted))
	assert.equal(asked.queue[0].kind, 'window')
	const used = settle(answer(asked, 0))
	const kept = settle(answer(asked, null))
	assert.deepEqual([used.insts[acro].zone, used.insts[v].dmg, kept.insts[me].dmg - used.insts[me].dmg], ['discard', 2 + 1, 2]) // and Widowmaker: 1 more for using a Preparation

	// +1 ATK for each upgrade you control
	const t0 = settle(swing(structuredClone(g), '08026')).insts[me].dmg
	const more = structuredClone(g)
	put(more, '08006', 'play')
	assert.equal(settle(swing(more, '08026')).insts[me].dmg - t0, 1)

	const preps = CARDS.filter((c) => c.st === 'black_widow' && /preparation/i.test(c.tr ?? '')).sort((a, b) => (b.cost ?? 0) - (a.cost ?? 0))
	const n = structuredClone(g)
	n.insts[acro].zone = 'removed'
	const dear = put(n, preps[0].c, 'play')
	const cheap = put(n, preps[preps.length - 1].c, 'play')
	const burnt = settle(answer(turnUp(n, '08025').g, 1))
	assert.deepEqual([burnt.insts[dear].zone, burnt.insts[cheap].zone], ['discard', 'play'])
	// an exhausted identity can't be exhausted again: only the other option is left
	n.insts[me].ex = true
	const q = turnUp(n, '08025').g.queue[0]
	assert.equal(q.kind === 'choose' && q.options.length, 1)
})

test("Black Panther: Foresight after the mulligan, Affairs of State, Ritual Combat", () => {
	let start = game('rhino', ['black_panther'])
	const size = start.players[0].hand.length
	start = apply(start, { t: 'mulligan', player: 0, cards: [] })
	assert.equal(start.queue[0]?.kind, 'searchPick')
	const pick = (start.queue[0] as { options: number[] }).options[0]
	start = answer(start, pick)
	assert.deepEqual([start.players[0].hand.length, start.insts[pick].zone, start.phase], [size + 1, 'hand', 'player'])

	const { g, me, main } = fight('black_panther', [], ['01046', '01047'])
	const state = answer(turnUp(g, '01155').g, 1)
	assert.equal(state.queue[0].kind, 'target')
	const gone = (state.queue[0] as { options: number[] }).options[1]
	assert.equal(settle(answer(state, gone)).insts[gone].zone, 'discard')

	const x = 1 + (card(g.insts[g.areas[0].encDeck[0]].code).boost ?? 0)
	g.insts[me].dmg = g.insts[main].thr = 0
	const rc = turnUp(g, '01159').g
	assert.equal(settle(answer(rc, 0)).insts[me].dmg, x)
	assert.equal(settle(answer(rc, 1)).insts[main].thr, x)
})

test("Deadpool: acceleration tokens, Armed to the Teeth, This Card is Fire, The Merc with the Mouth, Butler", () => {
	const { g, ids, me, v, main } = fight('deadpool', ['44003', '44012', '44011', '44009'], ['44010', '01058'])
	const [talk, fire, over, armed, katana, ally] = ids
	g.players[0].pool = 'wwwwwwwwww'
	g.insts[main].ctr = 1
	const stunned = settle(answer(apply(g, { t: 'play', player: 0, uid: talk, pay: [] }), 0))
	assert.deepEqual([stunned.insts[main].ctr, stunned.insts[v].stun, stunned.insts[v].conf], [2, 1, 1])
	const drew = settle(answer(apply(stunned, { t: 'play', player: 0, uid: put(stunned, '44003', 'hand'), pay: [] }), 1))
	assert.deepEqual([drew.insts[me].ex, drew.players[0].hand.length], [true, stunned.players[0].hand.length - 1 + 2])

	// It Ain't Over…: 2 more threat for each token
	const top = threshold(g, 0)
	put(g, '01107', 'side', -1)
	const longer = settle(apply(g, { t: 'play', player: 0, uid: over, pay: [] }))
	assert.deepEqual([longer.insts[over].host, threshold(longer, 0)], [main, top + 2])

	// Armed to the Teeth: pick any aspect's weapon, later swap it with one you control
	let a = apply(g, { t: 'play', player: 0, uid: armed, pay: [] })
	assert.equal(a.queue[0].kind, 'searchPick')
	const opts = (a.queue[0] as { options: number[] }).options
	assert.ok(opts.length > 5 && opts.every((u) => /weapon/i.test(card(a.insts[u].code).tr ?? '')))
	const bazooka = opts.find((u) => a.insts[u].code === '44052')!
	a = answer(a, bazooka)
	assert.deepEqual([a.insts[bazooka].zone, a.insts[bazooka].host, opts.filter((u) => a.insts[u]).length], ['removed', armed, 1])
	const sw = settle(apply(a, { t: 'ability', player: 0, uid: armed, ab: 1 }))
	assert.deepEqual([sw.insts[bazooka].zone, sw.insts[katana].zone, sw.insts[katana].host], ['play', 'removed', armed])

	// This Card is Fire burns in your hand, and deals what you have sustained
	g.insts[me].dmg = 3
	g.insts[v].dmg = 0
	assert.equal(settle(apply(g, { t: 'play', player: 0, uid: fire, pay: [], target: v })).insts[v].dmg, 3)
	const burns = (h: Game) => settle(apply(h, { t: 'endTurn', player: 0 })).log.filter((l) => /^This Card is Fire: 1 damage/.test(l.t)).length
	const safe = structuredClone(g)
	safe.players[0].hand = safe.players[0].hand.filter((u) => u !== fire)
	safe.insts[fire].zone = 'removed'
	assert.deepEqual([burns(g), burns(safe)], [1, 0])
	g.players[0].form = 'alter'
	assert.match(playProblem(g, 0, fire) ?? '', /Hero only/)
	g.players[0].form = 'hero'

	const ob = put(g, '44032', 'attached', -1)
	g.insts[ob].zone = 'encDiscard'
	const merc = settle(resolveSteps(g, [{ k: 'thatCard', then: 'reveal' }], { area: 0, player: 0, src: v, that: ob }))
	assert.deepEqual([merc.insts[ob].zone, merc.insts[ally].ex], ['play', true])
	g.insts[ob].zone = 'removed'

	// Butler's threat goes on his side scheme while it is in play
	const plot = CARDS.find((c) => c.n === 'Involuntary Procedures')!.c
	const butler = put(g, '44033', 'engaged', -1)
	const scheme = (h: Game) => settle(resolveSteps(h, [{ k: 'activate', mode: 'scheme', minions: true }], { area: 0, player: 0, src: v }))
	g.insts[main].thr = 0
	// the villain is confused, so only Butler schemes
	g.insts[v].conf = 1
	const n = stat(g, butler, 'sch')
	const alone = scheme(g)
	const side = put(g, plot, 'side', -1)
	const with_ = scheme(g)
	assert.deepEqual([alone.insts[main].thr, with_.insts[main].thr, with_.insts[side].thr], [n, 0, n])
})

test("Wolverine's Claws: Lunging Strike has overkill when the Claws paid for it", () => {
	const claw = (hand: string[]) => {
		const f = fight('wolverine', hand)
		const claws = Object.values(f.g.insts).find((x) => x.code === '35002')!.uid
		return { ...f, claws, use: () => apply(f.g, { t: 'ability', player: 0, uid: claws, ab: 0, pay: [] } as Intent) }
	}
	const { g, me, v, ids, claws, use } = claw(['35010', '35011'])
	g.insts[v].tough = 1
	const a = settle(use())
	assert.deepEqual([a.insts[me].dmg, a.insts[v].dmg, a.insts[v].tough, a.insts[claws].ex, a.insts[ids[0]].zone], [3, 8, 0, true, 'discard'])
	assert.equal(a.players[0].hand.length, 1)
	// Lunging Strike has overkill when the Claws were used
	const thug = put(g, '01110', 'engaged', -1)
	g.insts[v].tough = 0
	const lunge = use()
	const o = settle(answer(lunge, thug))
	assert.equal(o.insts[thug].zone, 'encDiscard')
	assert.equal(o.insts[v].dmg, 8 - stat(g, thug, 'hp'))
	// a tough status card would prevent the damage, and there must be an attack event
	g.insts[me].tough = 1
	assert.throws(use)
	assert.throws(claw(['35011']).use)
})

test('Slice and Dice is two attacks', () => {
	const { g, ids, v } = fight('wolverine', ['35009', '01088', '01088'])
	g.insts[v].tough = 1
	const a = settle(apply(g, { t: 'play', player: 0, uid: ids[0], pay: [] }))
	assert.deepEqual([a.insts[v].dmg, a.insts[v].tough], [3, 0])
	// a stun only stops the first one
	g.insts[v].tough = 0
	g.insts[g.players[0].ident].stun = 1
	const s = settle(apply(g, { t: 'play', player: 0, uid: ids[0], pay: [] }))
	assert.deepEqual([s.insts[v].dmg, s.insts[g.players[0].ident].stun], [3, 0])
})

test('player side schemes come into play with their threat, can be thwarted, and go to their owner when beaten', () => {
	const cable = ready(game('rhino', ['cable']))
	const own = Object.values(cable.insts).filter((x) => x.owner === 0 && x.zone === 'side')
	assert.ok(own.every((x) => x.thr > 0))
	const pss = CARDS.find((c) => c.t === 'player_side_scheme' && c.f === 'justice')!
	const { g, ids, me } = fight('spider_man', [pss.c, '01088', '01088', '01088'])
	const a = settle(apply(g, { t: 'play', player: 0, uid: ids[0], pay: [] }))
	assert.equal(a.insts[ids[0]].zone, 'side')
	assert.ok(a.insts[ids[0]].thr > 0)
	assert.ok(thwartTargets(a, 0).includes(ids[0]))
	a.insts[ids[0]].thr = 1
	a.insts[me].ex = false
	const b = settle(apply(a, { t: 'basic', player: 0, power: 'thwart', target: ids[0] }))
	assert.ok(['discard', 'victory'].includes(b.insts[ids[0]].zone), b.insts[ids[0]].zone)
})

/** Doctor Strange in hero form with this card on top of his Invocation deck */
function strange(top: string, hand: string[] = [], play: string[] = []) {
	const f = fight('doctor_strange', hand, play)
	const sp = f.g.players[0].special!
	const u = [...sp.deck, ...sp.discard].find((u) => f.g.insts[u].code === top)!
	sp.deck = [u, ...sp.deck.filter((v) => v !== u)]
	return { ...f, u, cast: (g = f.g) => apply(g, { t: 'ability', player: 0, uid: f.me, ab: 0 }) }
}

test('Doctor Strange: the Invocation deck is used from the top, has its own discard pile and refills itself', () => {
	const { g, me, v, u, cast } = strange('09032', ['01088'])
	assert.equal(g.players[0].special!.deck.length, 5)
	// exhaust him and pay 2: stun the villain and deal 7 to it
	const a = settle(cast())
	assert.deepEqual([a.insts[me].ex, a.insts[v].stun, a.insts[v].dmg, a.insts[me].dmg, a.players[0].hand.length], [true, 1, 7, g.insts[me].dmg, 0])
	assert.deepEqual([a.players[0].special!.deck.length, a.players[0].special!.discard, a.players[0].discard.includes(u)], [4, [u], false])
	// the card itself offers the same action; a card further down does not
	assert.equal(actionsFor(g, 0, u).length, 1)
	assert.equal(actionsFor(g, 0, g.players[0].special!.deck[1]).length, 0)
	// not enough to pay
	assert.throws(strange('09032').cast)
	// the last card used: the discard pile becomes the deck
	const last = strange('09036')
	const sp = last.g.players[0].special!
	sp.discard = sp.deck.splice(1)
	const b = settle(last.cast())
	assert.deepEqual([b.players[0].special!.deck.length, b.players[0].special!.discard.length], [5, 0])
	assert.equal(b.players[0].hand.length, 3)
	assert.ok(b.players[0].special!.deck.every((x) => b.insts[x].zone === 'spDeck'))
})

test('Doctor Strange: Master of the Mystic Arts keeps the card on top, Natural Talent and Wong discard it', () => {
	// 1 for the event and 1 for Images of Ikonn
	const { g, ids, me, v, u, main } = strange('09033', ['09005', '09007', '09007'])
	g.insts[main].thr = 6
	const a = settle(apply(g, { t: 'play', player: 0, uid: ids[0], pay: [] }))
	assert.deepEqual([a.insts[v].conf, a.insts[main].thr, a.players[0].special!.deck[0], a.insts[me].ex, a.players[0].hand.length], [1, 2, u, false, 0])
	assert.ok(playProblem(strange('09032', ['09005', '01088']).g, 0, ids[0]))

	const w = strange('09036', [], ['09002'])
	const wong = Object.values(w.g.insts).find((x) => x.code === '09002' && x.zone === 'play')!.uid
	const c = settle(answer(apply(w.g, { t: 'ability', player: 0, uid: wong, ab: 0 }), 1))
	assert.deepEqual(c.players[0].special!.discard, [w.u])
	w.g.players[0].form = 'alter'
	const n = settle(w.cast())
	assert.deepEqual(n.players[0].special!.discard, [w.u])
	assert.throws(() => w.cast(n)) // once per phase
})

test('Doctor Strange: Seven Rings and Vapors of Valtorr', () => {
	const r = strange('09034', ['01088'], ['09002', '09012', '09013'])
	let a = r.cast()
	const allies = Object.values(a.insts).filter((x) => x.zone === 'play' && card(x.code).t === 'ally').map((x) => x.uid)
	for (const u of [r.me, allies[0], allies[2]]) a = answer(a, u)
	a = settle(a)
	assert.deepEqual([r.me, ...allies].map((u) => a.insts[u].tough), [1, 1, 0, 1])

	const s = strange('09035')
	s.g.insts[s.me].stun = 1
	let b = s.cast()
	assert.deepEqual((b.queue[0] as { options: string[] }).options, ['stunned → confused', 'stunned → tough'])
	b = settle(answer(b, 1))
	assert.deepEqual([b.insts[s.me].stun, b.insts[s.me].tough, b.players[0].special!.discard.length], [0, 1, 1])
	// nothing to replace: it is still discarded
	assert.equal(settle(strange('09035').cast()).players[0].special!.discard.length, 1)
})

const revealCard = (g: Game, uid: number, flip = false) => noFlip(resolveSteps(g, [{ k: 'thatCard', then: 'reveal' }], { area: 0, player: 0, src: g.areas[0].villain, that: uid }), flip)
/** a card on top of the encounter discard pile, to be revealed */
const encCard = (g: Game, code: string) => {
	const u = put(g, code, 'attached', -1)
	g.insts[u].zone = 'encDiscard'
	g.insts[u].ctrl = -1
	return u
}

test("Doctor Strange's obligation and nemesis: Physical Toll, Open the Dark Dimension, Thoughtcasting", () => {
	const { g, ids, me, u } = strange('09036', ['09007', '01005', '01088', '01088', '01088', '09005'])
	const toll = encCard(g, '09027')
	const kick = ids[1]
	assert.equal(costOf(g, 0, kick), 3)
	const a = settle(answer(revealCard(g, toll), 1))
	assert.deepEqual([a.insts[toll].zone, costOf(a, 0, kick)], ['play', 6])
	const b = settle(apply(a, { t: 'play', player: 0, uid: kick, pay: [] }))
	assert.deepEqual([b.insts[toll].zone, costOf(b, 0, ids[0])], ['encDiscard', 1])
	assert.equal(settle(answer(revealCard(g, toll), 0)).insts[toll].zone, 'removed')

	const dark = encCard(g, '09029')
	const d = settle(revealCard(g, dark))
	assert.deepEqual([d.insts[dark].zone, d.insts[u].host, d.players[0].special!.deck.length], ['side', dark, 4])
	d.insts[dark].thr = 1
	d.insts[me].ex = false
	const e = settle(apply(d, { t: 'basic', player: 0, power: 'thwart', target: dark }))
	assert.deepEqual([e.insts[u].zone, e.players[0].special!.deck.length, e.insts[u].host], ['spDeck', 5, undefined])

	const think = encCard(g, '09031')
	g.players[0].hand = [ids[0], kick, ids[5]]
	const t = settle(revealCard(g, think))
	assert.deepEqual([t.insts[kick].zone, t.insts[me].dmg - g.insts[me].dmg, t.players[0].hand.length], ['discard', 3, 2])
})

test('Mystical Studies finds any of Doctor Strange\'s own cards', () => {
	const { g, ids } = fight('doctor_strange', ['09006', '01088'])
	g.players[0].form = 'alter'
	const a = apply(g, { t: 'play', player: 0, uid: ids[0], pay: [] })
	const opts = (a.queue[0] as { options: number[] }).options
	assert.ok(opts.length > 5 && opts.every((u) => a.insts[u].code < '09012'))
})

test("Captain Marvel's nemesis: Yon-Rogg feeds The Psyche-Magnitron, his Treason takes energy cards or surges", () => {
	const { g, ids, me } = fight('captain_marvel', ['01088', '01089', '01090'])
	const rogg = put(g, '01177', 'engaged', -1)
	const side = put(g, '01176', 'side', -1)
	g.insts[side].thr = 1
	const a = settle(resolveSteps(g, [{ k: 'enemyAttacks', who: 'that' }], { area: 0, player: 0, src: me, that: rogg }))
	assert.equal(a.insts[side].thr, 2)
	const treason = encCard(g, '01179')
	const surges = (h: Game) => h.log.filter((l) => /^Surge:/.test(l.t)).length - g.log.filter((l) => /^Surge:/.test(l.t)).length
	const b = settle(revealCard(g, treason))
	assert.deepEqual([b.players[0].hand.length, b.insts[ids[0]].zone], [2, 'discard'])
	g.players[0].hand = ids.slice(1)
	assert.ok(surges(settle(revealCard(g, treason))) > 0)
})

test("Miles Morales's obligation and nemesis: Keeping Secrets, Tracking Prey, Slice and Dice", () => {
	const { g, me } = fight('spider_man_morales')
	const surges = (h: Game) => h.log.filter((l) => /^Surge: /.test(l.t)).length - g.log.filter((l) => /^Surge: /.test(l.t)).length
	// no surprises from a surge
	const calm = (h: Game) => ((h.areas[0].encDeck = h.areas[0].encDeck.filter((u) => !card(h.insts[u].code).x?.includes('Surge'))), h)
	calm(g)
	const secrets = encCard(g, '27056')
	assert.equal(surges(answer(revealCard(g, secrets), 1)), 1)
	const ganke = put(g, CARDS.find((c) => c.n === 'Ganke Lee')!.c, 'play')
	const a = answer(revealCard(g, secrets), 1)
	assert.deepEqual([surges(a), a.insts[ganke].zone, a.insts[secrets].zone], [0, 'discard', 'encDiscard'])

	// an acceleration token on the side scheme counts while that is in play
	const prey = encCard(g, '27057')
	const before = icons(g, 0, 'acc')
	assert.equal(icons(settle(revealCard(g, prey)), 0, 'acc'), before + 1)
	g.players[0].form = 'alter'
	assert.equal(icons(settle(revealCard(g, prey)), 0, 'acc'), before + 2)
	// Prowler attacks even an alter-ego; without him, or when he is stunned, the card surges
	const slice = encCard(g, '27060')
	assert.equal(surges(revealCard(g, slice)), 1)
	const prowler = put(g, '27058', 'engaged', -1)
	const s = settle(revealCard(g, slice))
	assert.deepEqual([s.insts[me].dmg - g.insts[me].dmg, surges(s)], [2, 0])
	const ally = put(g, '09013', 'play')
	const k = settle(revealCard(g, slice), true)
	void ally
	assert.equal(surges(k), k.insts[ally].zone === 'play' ? 0 : 1)
	g.insts[prowler].stun = 1
	assert.equal(surges(revealCard(g, slice)), 1)
})

test("Hawkeye's Quiver holds Arrow events you can play as if they were in your hand; Marked for Death takes Mockingbird until it is defeated", () => {
	const { g, ids, v, main } = fight('hawkeye', ['01088', '01089', '01090'], ['04002', '04003'])
	const quiver = ids[4]
	// only Arrow events among the top 5
	const top = g.players[0].deck.slice(0, 5)
	top.forEach((u) => (g.insts[u].code = '01088'))
	g.insts[top[3]].code = '04009' // Vibranium Arrow
	const arrow = top[3]
	const i = actionsFor(g, 0, quiver).findIndex((x) => !x.why)
	const a = settle(apply(g, actionsFor(g, 0, quiver)[i].intent))
	assert.deepEqual([a.insts[arrow].zone, a.insts[arrow].host, a.players[0].hand.length, a.insts[quiver].ex], ['removed', quiver, 3, true])
	assert.deepEqual(asIfInHand(a, 0), [arrow])
	const b = settle(apply(a, { t: 'play', player: 0, uid: arrow, pay: [], target: v }))
	assert.equal(b.insts[v].dmg, 6)
	assert.deepEqual([b.insts[arrow].zone, b.insts[arrow].host, asIfInHand(b, 0).length], ['discard', undefined, 0])
	// the Quiver is gone: so are its arrows
	a.insts[quiver].ctrl = 0
	discard(a, quiver)
	assert.equal(a.insts[arrow].zone, 'discard')

	const mock = () => Object.values(g.insts).filter((x) => card(x.code).n === 'Mockingbird')
	const bird = mock()[0]?.uid ?? put(g, '04004', 'hand')
	const marked = encCard(g, '04028')
	const c = settle(revealCard(g, marked))
	assert.deepEqual([c.insts[bird].zone, c.insts[bird].host, c.insts[marked].zone], ['removed', marked, 'side'])
	c.insts[marked].thr = 1
	const d = settle(apply(c, { t: 'basic', player: 0, power: 'thwart', target: marked }))
	assert.equal(d.insts[bird].zone, 'hand')
	void main

	const past = encCard(g, '04026')
	const e = settle(answer(revealCard(g, past), 1))
	assert.deepEqual([e.insts[ids[3]].zone, e.insts[past].zone], ['discard', 'encDiscard'])
})

test('cards that enter play with counters have them, and stay in play when they run out (Rocket Raccoon, Hawkeye the ally)', () => {
	const { g, ids, me, v } = fight('rocket', ['16034', '16038', '16032', '01088', '01088', '01088', '01088'])
	let a = settle(apply(g, { t: 'play', player: 0, uid: ids[1], pay: [] }))
	assert.equal(a.insts[ids[1]].ctr, 3)
	a = settle(apply(a, { t: 'play', player: 0, uid: ids[0], pay: [] }))
	assert.equal(a.insts[ids[0]].ctr, 2)
	a = settle(apply(a, actionsFor(a, 0, ids[0]).find((x) => !x.why)!.intent))
	assert.deepEqual([a.insts[ids[0]].ctr, a.insts[ids[1]].ctr], [1, 4])
	a.insts[ids[1]].ctr = 1
	a.insts[me].dmg = 5
	a = settle(apply(a, { t: 'play', player: 0, uid: ids[2], pay: [] })) // Schadenfreude
	a = settle(apply(a, actionsFor(a, 0, ids[1]).find((x) => !x.why)!.intent))
	assert.equal(a.insts[v].dmg, 2)
	assert.equal(a.insts[me].dmg, 3)
	assert.deepEqual([a.insts[ids[1]].zone, a.insts[ids[1]].ctr], ['play', 0])
	const h = fight('captain_america', ['01066', '01088', '01088', '01088'])
	assert.equal(settle(apply(h.g, { t: 'play', player: 0, uid: h.ids[0], pay: [] })).insts[h.ids[0]].ctr, 4)
	// Crisis on Halfworld: your most expensive upgrade, or a surge
	const crisis = encCard(g, '16053')
	const surges = (x: Game) => x.log.filter((l) => /^Surge: /.test(l.t)).length - g.log.filter((l) => /^Surge: /.test(l.t)).length
	assert.equal(surges(settle(answer(revealCard(g, crisis), 1))) > 0, true)
	const cheap = put(g, '16038', 'play')
	const dear = put(g, '16036', 'play')
	const c = settle(answer(revealCard(g, crisis), 1))
	assert.deepEqual([c.insts[cheap].zone, c.insts[dear].zone], ['play', 'discard'])
})

test('Groot: "We Are Groot" gives tough to as many characters as counters removed; Fan the Flames burns more with his nemesis around', () => {
	const { g, ids, me } = fight('groot', ['16006', '01088'], ['01066', '01083'])
	g.insts[me].ctr = 2
	const a = settle(apply(g, { t: 'play', player: 0, uid: ids[0], pay: [] }))
	const n = 2 - a.insts[me].ctr
	assert.ok(n > 0)
	assert.equal([me, ids[2], ids[3]].filter((u) => a.insts[u].tough).length, n)
	const fan = encCard(g, '16028')
	g.insts[me].ctr = 0
	const dmg = (x: Game) => settle(revealCard(x, fan)).insts[me].dmg - x.insts[me].dmg
	assert.equal(dmg(g), 2)
	put(g, '16027', 'engaged', -1)
	assert.equal(dmg(g), 3)
})

test('Venom: Locked and Loaded finds a weapon, the Multi-Gun chooses, Struggle for Control brings an Enraged Symbiote', () => {
	const { g, ids, me, v } = fight('vnm', ['20004'], ['20008'])
	const a = apply(g, { t: 'play', player: 0, uid: ids[0], pay: [] })
	const opts = a.queue[0]?.kind === 'searchPick' ? a.queue[0].options : []
	assert.ok(opts.every((u) => /Weapon/.test(card(a.insts[u].code).tr ?? '')))
	assert.ok(settle(a).players[0].hand.length === g.players[0].hand.length)
	let b = apply(g, actionsFor(g, 0, ids[1]).find((x) => !x.why)!.intent)
	b = settle(answer(b, 0))
	assert.equal(b.insts[v].dmg, 2)
	const obl = encCard(g, '20023')
	const c = settle(answer(revealCard(g, obl), 1))
	assert.equal(Object.values(c.insts).filter((x) => x.zone === 'engaged' && card(x.code).n === 'Enraged Symbiote' && x.ctrl === 0).length, 1)
	const d = settle(answer(revealCard(g, obl), 0))
	assert.deepEqual([d.insts[me].ex, d.insts[me].dmg - g.insts[me].dmg], [true, 2])
})

/** these encounter cards on top of the deck, first one first */
const stack = (g: Game, codes: string[]) => {
	const us = codes.map((c) => encCard(g, c))
	for (const u of us) g.insts[u].zone = 'encDeck'
	g.areas[0].encDeck.unshift(...us)
	return us
}
const BOOSTS = ['01186', '01101', '01102', '01151'] // 0, 1, 2 and 3 boost icons
/** window prompts: use the named card, or say no */
const useCard = (g: Game, name: string) => answer(g, (g.queue[0] as { options: { label: string }[] }).options.findIndex((o) => o.label.startsWith(name)))
const atWindow = (g: Game) => g.queue[0]?.kind === 'window'

test('Scarlet Witch: Chaos Control counts another card instead, once per phase; her Crest adds or takes away one', () => {
	const { g, ids, me } = fight('scw', [], ['15009'])
	stack(g, [BOOSTS[3], BOOSTS[1]])
	const hurt = (x: Game) => settle(x).insts[me].dmg - g.insts[me].dmg
	let a = resolveSteps(g, [{ k: 'activate', mode: 'attack' }], { area: 0, player: 0, src: me })
	while (a.queue[0]?.kind === 'defend') a = answer(a, null)
	const atk = stat(g, g.areas[0].villain, 'atk')
	assert.ok(atWindow(a))
	assert.match(a.queue[0].text, /Under Attack has 3/)
	assert.equal(hurt(answer(a, null)), atk + 3)
	const chaos = useCard(a, 'Scarlet Witch:')
	assert.match(chaos.queue[0].text, /has 1/)
	assert.equal(hurt(answer(chaos, null)), atk + 1)
	const crest = answer(useCard(chaos, "Scarlet Witch's Crest"), 0)
	assert.equal(hurt(crest), atk)
	assert.equal(crest.insts[ids[0]].ex, true)
	assert.equal(hurt(answer(useCard(chaos, "Scarlet Witch's Crest"), 1)), atk + 2)
	// used this phase: not offered again
	const again = resolveSteps(settle(crest), [{ k: 'activate', mode: 'attack' }], { area: 0, player: 0, src: me })
	assert.equal(atWindow(again.queue[0]?.kind === 'defend' ? answer(again, null) : again), false)
})

test('Scarlet Witch: Hex Bolt does something for each card by its boost icons, Molecular Decay adds damage, The Next Evolution adds icons', () => {
	const { g, ids, v, main } = fight('scw', ['15004', '01088', '01088', '15005', '01088', '01088'])
	const used = (x: Game) => { for (const q of [0, 1]) x.insts[x.players[0].ident].used = [...(x.insts[x.players[0].ident].used ?? []), q]; return x }
	used(g) // no Chaos Control here
	g.insts[main].thr = 6
	stack(g, [BOOSTS[0], BOOSTS[1], BOOSTS[3]])
	const play = (x: Game, uid: number) => apply(x, { t: 'play', player: 0, uid, pay: [] })
	let a = play(g, ids[0])
	const seen: string[] = []
	while (a.queue.length) {
		const q = a.queue[0]
		seen.push(q.text ?? '')
		a = answer(a, q.kind === 'target' ? (q.options.includes(v) ? v : q.options[0]) : 0)
	}
	assert.equal(a.insts[v].dmg, 2, seen.join('|'))
	assert.equal(a.insts[main].thr, 4)
	assert.equal(a.insts[v].stun, 1)
	const b = structuredClone(g)
	stack(b, [BOOSTS[1], BOOSTS[2]])
	assert.equal(settle(apply(b, { t: 'play', player: 0, uid: ids[3], pay: [], target: v })).insts[v].dmg, 8)
	put(b, '15024', 'side', -1)
	b.insts[Object.values(b.insts).at(-1)!.uid].thr = 3
	assert.equal(settle(apply(b, { t: 'play', player: 0, uid: ids[3], pay: [], target: v })).insts[v].dmg, 10)
})

test('Scarlet Witch: Chaos Magic plays any card for free, then discards as many encounter cards as it costs', () => {
	const { g, ids, v } = fight('scw', ['15003', '15002', '15005', '15009'])
	g.players[0].pool = ''
	const gone = (x: Game) => g.areas[0].encDeck.length - x.areas[0].encDeck.length
	const a = apply(g, { t: 'play', player: 0, uid: ids[0], pay: [] })
	assert.equal(a.queue[0].kind, 'searchPick')
	const ally = settle(answer(a, ids[1]))
	assert.equal(ally.insts[ids[1]].zone, 'play')
	assert.equal(ally.players[0].hand.length, 2)
	assert.equal(gone(ally), 4)
	stack(a, [BOOSTS[0], BOOSTS[0]])
	const event = settle(answer(a, ids[2]))
	assert.equal(event.insts[v].dmg, 5)
	assert.equal(event.insts[ids[2]].zone, 'discard')
	assert.equal(a.areas[0].encDeck.length - event.areas[0].encDeck.length, 5) // its own 2, then its cost
})

test('Scarlet Witch: Warp Reality cancels a revealed card and discards by its boost icons; Agatha Harkness finds a card', () => {
	const { g, ids } = fight('scw', ['15006', '01088'])
	const [top] = stack(g, [BOOSTS[2]])
	let a = resolveSteps(g, [{ k: 'revealTop' }], { area: 0, player: 0, src: g.areas[0].villain })
	assert.ok(atWindow(a))
	a = useCard(a, 'Play Warp Reality')
	assert.match(a.queue[0].text, /Counting boost icons/)
	const b = settle(a)
	assert.equal(b.insts[top].zone, 'encDiscard')
	assert.equal(b.insts[ids[0]].zone, 'discard')
	assert.equal(g.areas[0].encDeck.length - b.areas[0].encDeck.length, 3)
	const h = fight('scw', [], ['15007'])
	h.g.players[0].form = 'alter'
	const [x, y, z] = h.g.players[0].deck
	let c = apply(h.g, actionsFor(h.g, 0, h.ids[0]).find((q) => !q.why)!.intent)
	c = answer(answer(c, y), z)
	assert.ok(c.players[0].hand.includes(y))
	assert.deepEqual(c.players[0].deck.slice(-2), [z, x])
	assert.equal(c.queue.length, 0)
})

test("Scarlet Witch's obligation and nemesis: star icons are threat, Luminous strikes when 2 or more boost icons are discarded", () => {
	const { g, me, main } = fight('scw')
	g.insts[me].used = [0, 1]
	const obl = encCard(g, '15023')
	stack(g, ['01121', '01101', '01123', '01101', '01101'])
	const a = settle(answer(revealCard(g, obl), 1))
	assert.equal(a.insts[main].thr - g.insts[main].thr, 2)
	assert.equal(a.players[0].form, 'hero')
	const flipped = settle(answer(revealCard(g, obl, true), 0))
	assert.deepEqual([flipped.players[0].form, flipped.insts[me].ex, flipped.insts[obl].zone], ['alter', true, 'removed'])
	// nothing but cards with 1 or 3 boost icons: Luminous is found (the deck is shuffled), and only the second time she activates
	for (const [code, strikes] of [[BOOSTS[1], false], [BOOSTS[3], true]] as const) {
		const h = structuredClone(g)
		h.areas[0].encDeck = []
		stack(h, [code, code, code, code, code, code])
		const b = settle(revealCard(h, encCard(h, '15027')))
		assert.equal(Object.values(b.insts).filter((x) => x.zone === 'engaged' && x.code === '15025').length, 1)
		assert.equal(b.insts[me].dmg > h.insts[me].dmg, strikes)
	}
})

const dealt = (g: Game, p = 0) => Object.values(g.insts).filter((x) => x.zone === 'dealt' && x.ctrl === p).length

test('Star-Lord: "What could go wrong?" makes one card a round 3 cheaper for an encounter card; Peter Quill swaps a card with the top of the deck', () => {
	const { g, ids, me } = fight('stld', ['17006', '01088', '01083'])
	g.players[0].pool = ''
	g.players[0].hand = [ids[0]]
	assert.match(playProblem(g, 0, ids[0])!, /not enough resources\. Tap it to play it for 3 less/)
	assert.throws(() => apply(g, { t: 'play', player: 0, uid: ids[0], pay: [] }))
	const cheap = (x: Game, u: number) => actionsFor(x, 0, u).find((a) => /What could go wrong/.test(a.label))
	assert.equal(cheap(g, ids[0])!.why, undefined)
	assert.ok(actionsFor(g, 0, me).find((a) => /reduce the cost/.test(a.label))!.why)
	const a = settle(apply(g, cheap(g, ids[0])!.intent))
	assert.equal(a.insts[ids[0]].zone, 'play')
	assert.equal(dealt(a) - dealt(g), 1)
	assert.equal(a.players[0].cheap, undefined)
	// once per round
	a.players[0].hand = [ids[2]]
	assert.equal(cheap(a, ids[2]), undefined)
	assert.throws(() => apply(a, { t: 'play', player: 0, uid: ids[2], pay: [], cheaper: true }))
	assert.equal(costOf(a, 0, ids[2]), card('01083').cost)
	// Peter Quill
	const h = structuredClone(g)
	h.players[0].form = 'alter'
	h.insts[me].code = h.players[0].alter
	assert.equal(cheap(h, ids[0]), undefined)
	const top = h.players[0].deck[0]
	const n = h.players[0].deck.length
	let b = apply(h, actionsFor(h, 0, me).find((x) => /Swap that card/.test(x.label))!.intent)
	b = answer(b, ids[0])
	assert.deepEqual([b.players[0].hand, b.players[0].deck[0], b.players[0].deck.length, b.queue.length], [[top], ids[0], n, 0])
	assert.deepEqual([b.insts[top].zone, b.insts[ids[0]].zone], ['hand', 'deck'])
})

test("Star-Lord: Bad Boy stops all damage of the villain's attack only, changes form and draws 2; Banishment knows whether there was an Element Gun", () => {
	const { g, ids, me, main } = fight('stld', [], ['17006'])
	let a = strike(g)
	while (a.queue[0] && a.queue[0].kind !== 'window') a = answer(a, null)
	assert.ok(atWindow(a))
	const b = settle(useCard(a, 'Bad Boy'))
	assert.deepEqual([b.insts[me].dmg, b.players[0].form, b.insts[ids[0]].zone, b.players[0].hand.length], [g.insts[me].dmg, 'alter', 'discard', g.players[0].hand.length + 2])
	assert.ok(settle(a).insts[me].dmg > g.insts[me].dmg)
	// a minion's attack is not the villain's
	const m = put(g, '01101', 'engaged', -1)
	let c = act(g, m)
	while (c.queue[0]?.kind === 'defend') c = answer(c, null)
	assert.equal(atWindow(c), false)
	const gun = CARDS.find((x) => x.n === 'Element Gun')!.c
	const obl = encCard(g, '17024')
	const none = settle(answer(revealCard(g, obl), 1))
	assert.equal(none.insts[main].thr - g.insts[main].thr, 3)
	const two = [put(g, gun, 'play'), put(g, gun, 'play')]
	const one = settle(answer(revealCard(g, obl), 1))
	assert.equal(one.insts[main].thr, g.insts[main].thr)
	assert.deepEqual(two.map((u) => one.insts[u].zone).sort(), ['discard', 'play'])
	assert.equal(one.insts[obl].zone, 'encDiscard')
})

test('Gamora: her obligation takes 2 events, and her nemesis cards find her wherever she sits', () => {
	const { g, ids } = fight('gam', ['01088', '18003', '18004', '18005'])
	const events = ids.filter((u) => card(g.insts[u].code).t === 'event')
	assert.ok(events.length >= 2)
	const a = settle(answer(revealCard(g, encCard(g, '18024')), 1))
	assert.equal(events.filter((u) => a.insts[u].zone === 'discard').length, 2)
	assert.equal(a.insts[ids[0]].zone, 'hand')
	const ally = put(g, CARDS.find((x) => x.n === 'Nebula' && x.t === 'ally')!.c, 'play')
	const minion = encCard(g, '18026')
	const b = settle(revealCard(g, minion))
	assert.deepEqual([b.insts[ally].zone, b.insts[minion].zone], ['discard', 'engaged'])
	// two players: Gamora is the second one, the first one reveals the cards
	const t = ready(game('rhino', ['spider_man', 'gam']))
	const [spidey, gamora] = t.players.map((p) => p.ident)
	const way = encCard(t, '18028')
	const surges = (x: Game) => x.log.filter((l) => /^Surge: /.test(l.t)).length
	const c = settle(revealCard(t, way))
	assert.deepEqual([c.insts[gamora].stun, c.insts[gamora].conf, c.insts[spidey].stun, c.insts[spidey].conf], [1, 1, 0, 0])
	assert.equal(surges(c), surges(t))
	t.insts[gamora].conf = 1
	assert.equal(surges(settle(revealCard(t, way))), surges(t) + 1)
	const steps = parse(card('18025')).abilities[0].steps
	const d = settle(resolveSteps(t, steps, { area: 0, player: 0, src: t.areas[0].villain }))
	assert.deepEqual([dealt(d, 0) - dealt(t, 0), dealt(d, 1) - dealt(t, 1)], [0, 1])
})

test('Drax: 3 vengeance counters at most, then a card; changing form heals 2 for each; Yotat attacks with +1 ATK, or else the villain', () => {
	const { g, me, v } = fight('drax')
	g.players[0].hand = []
	g.insts[me].ctr = 2
	const struck = (x: Game) => {
		x = strike(x)
		while (x.queue.length) x = atWindow(x) ? useCard(x, 'Drax') : answer(x, null)
		return x
	}
	const a = struck(g)
	assert.deepEqual([a.insts[me].ctr, a.players[0].hand.length], [3, 0])
	a.insts[me].ex = false
	const b = struck(a)
	assert.deepEqual([b.insts[me].ctr, b.players[0].hand.length], [3, 1])
	b.insts[me].dmg = 7
	b.players[0].flippedThisRound = false
	const c = settle(apply(b, { t: 'flip', player: 0 }))
	assert.deepEqual([c.players[0].form, c.insts[me].ctr, c.insts[me].dmg], ['alter', 0, 1])
	// "I Will Destroy You!"
	const card29 = encCard(g, '19029')
	g.areas[0].encDeck = []
	stack(g, [BOOSTS[0], BOOSTS[0], BOOSTS[0]])
	const alone = settle(revealCard(g, card29))
	assert.equal(alone.insts[me].dmg - g.insts[me].dmg, stat(g, v, 'atk'))
	const yotat = put(g, CARDS.find((x) => x.n === 'Yotat the Destroyer')!.c, 'engaged', 0)
	const both = settle(revealCard(g, card29))
	assert.equal(both.insts[me].dmg - g.insts[me].dmg, stat(g, yotat, 'atk') + 1)
})

test('Groot never has more than 10 growth counters', () => {
	const { g, ids, me } = fight('groot', ['16002'])
	g.insts[me].ctr = 9
	assert.equal(settle(apply(g, { t: 'play', player: 0, uid: ids[0], pay: [] })).insts[me].ctr, 10)
})

/** Storm in hero form with this weather in play */
function storm(sky: string, hand: string[] = [], play: string[] = []) {
	const f = fight('storm', hand, play)
	const g = settle(f.g)
	const sp = g.players[0].special!
	const old = Object.values(g.insts).find((x) => x.zone === 'play' && card(x.code).st === sp.set)
	const u = [...sp.deck, ...(old ? [old.uid] : [])].find((v) => g.insts[v].code === sky)!
	const all = [...sp.deck, ...(old ? [old.uid] : [])]
	for (const v of all) g.insts[v].zone = 'spDeck'
	g.insts[u].zone = 'play'
	sp.deck = all.filter((v) => v !== u)
	const of = (code: string) => all.find((v) => g.insts[v].code === code)!
	return { ...f, g, u, of }
}
const [CLEAR, HURRICANE, THUNDER, BLIZZARD] = ['36002', '36003', '36004', '36005']
const pickCard = (g: Game, u: number) => apply(g, { t: 'answer', player: g.queue[0].who, value: u })

test('Storm: one weather card is in play from the start; Weather Control swaps it and uses its Special ability, once per round', () => {
	const s = game('rhino', ['storm'])
	const g0 = ready(s)
	assert.equal(g0.players[0].special!.deck.length, 3)
	assert.equal(Object.values(g0.insts).filter((x) => x.zone === 'play' && /Weather/.test(card(x.code).tr ?? '')).length, 1)
	assert.equal(g0.players[0].deck.some((u) => card(g0.insts[u].code).st === 'storm_weather_deck'), false)
	const { g, me, v, u, of } = storm(CLEAR)
	const atk = [stat(g, me, 'atk'), stat(g, v, 'atk')]
	const a = apply(g, { t: 'ability', player: 0, uid: me, ab: 0 })
	assert.equal(a.queue[0].kind, 'searchPick')
	assert.equal((a.queue[0] as { options: number[] }).options.length, 3)
	const b = pickCard(a, of(THUNDER))
	assert.deepEqual([b.insts[u].zone, b.insts[of(THUNDER)].zone, b.players[0].special!.deck.length, b.queue.length], ['spDeck', 'play', 3, 0])
	assert.deepEqual([stat(b, me, 'atk'), stat(b, v, 'atk')], atk.map((n) => n + 1))
	assert.equal(b.insts[v].dmg, 2)
	assert.throws(() => apply(b, { t: 'ability', player: 0, uid: me, ab: 0 }))
})

test("Storm: her Crown makes the weather's resource, her Cape readies her after its Special ability", () => {
	const { g, ids, me, of } = storm(HURRICANE, ['36009'], ['36006', '36007'])
	const crown = (x: Game) => apply(x, { t: 'ability', player: 0, uid: ids[1], ab: 0 }).players[0].pool
	assert.equal(crown(g), 'p')
	g.insts[me].ex = true
	let a = pickCard(apply(g, { t: 'play', player: 0, uid: ids[0], pay: [] }), of(CLEAR))
	assert.equal(a.players[0].hand.length, 1)
	assert.ok(atWindow(a))
	a = useCard(a, "Storm's Cape")
	assert.deepEqual([a.insts[me].ex, a.insts[ids[2]].ex, a.queue.length], [false, true, 0])
	assert.equal(crown(a), 'w')
})

test('Storm: Lightning Bolt, Torrential Rain and Flash Freeze use only their own weather', () => {
	const pay = ['01088', '01088']
	const bolt = (sky: string) => {
		const f = storm(sky, ['36011', ...pay])
		const a = settle(apply(f.g, { t: 'play', player: 0, uid: f.ids[0], pay: [] }))
		return a.insts[f.v].dmg
	}
	assert.deepEqual([bolt(THUNDER), bolt(HURRICANE)], [10, 8])
	const rain = (sky: string) => {
		const f = storm(sky, ['36010', ...pay])
		f.g.insts[f.main].thr = 6
		const side = put(f.g, '01107', 'side', -1)
		f.g.insts[side].thr = 2
		let a = apply(f.g, { t: 'play', player: 0, uid: f.ids[0], pay: [] })
		// 3 threat, divided: 1 from the main scheme, 2 from the side scheme
		a = pickCard(a, f.main)
		a = pickCard(a, side)
		a = pickCard(a, side)
		a = settle(a)
		return [a.insts[f.main].thr, a.insts[side].zone]
	}
	assert.deepEqual(rain(CLEAR), [5, 'encDiscard'])
	assert.deepEqual(rain(HURRICANE), [3, 'encDiscard'])
	// Blizzard: -1 ATK for everybody, and a minion loses its text until the end of the round
	const f = storm(BLIZZARD, ['36012', '01088'])
	const guard = put(f.g, '01101', 'engaged', -1)
	assert.ok(kw(f.g, guard, 'guard'))
	let a = strike(f.g)
	while (a.queue[0] && !atWindow(a)) a = answer(a, null)
	const used = settle(useCard(a, 'Play Flash Freeze'))
	assert.equal(used.insts[f.me].dmg, 0)
	assert.equal(!!kw(used, guard, 'guard'), false)
	assert.equal(stat(used, guard, 'atk'), 0)
	const later = settle(apply(used, { t: 'endTurn', player: 0 }))
	assert.equal(later.round, f.g.round + 1)
	assert.ok(kw(later, guard, 'guard'))
})

test('Storm: Blast of Wind on another player still uses her own weather', () => {
	const t = ready(game('rhino', ['spider_man', 'storm']))
	const p = t.players[1]
	p.form = 'hero'
	t.insts[p.ident].code = p.hero
	t.active = 1
	const sky = Object.values(t.insts).find((x) => x.zone === 'play' && x.owner === 1 && /Weather/.test(card(x.code).tr ?? ''))!
	sky.code = CLEAR
	p.hand = []
	const wind = put(t, '36013', 'hand', 1)
	put(t, '01088', 'hand', 1)
	put(t, '01088', 'hand', 1)
	const m = put(t, '01102', 'engaged', -1)
	const n = t.players[0].hand.length
	let a = apply(t, { t: 'play', player: 1, uid: wind, pay: [] })
	assert.equal(a.queue[0].kind, 'choose')
	a = settle(answer(a, 0))
	assert.equal(a.insts[t.areas[0].villain].dmg, 3)
	assert.ok(a.insts[m].dmg === 3 || a.insts[m].zone === 'encDiscard')
	assert.deepEqual([a.players[0].hand.length, a.players[1].hand.length], [n, 1])
})

test("Storm's obligation and nemesis: Claustrophobia, Knife Fight, Leader of the Morlocks", () => {
	const { g, me, v } = storm(CLEAR)
	const obl = encCard(g, '36030')
	const a = settle(revealCard(g, obl))
	assert.deepEqual([a.players[0].form, a.insts[obl].zone], ['alter', 'play'])
	a.players[0].flippedThisRound = false
	assert.throws(() => apply(a, { t: 'flip', player: 0 }), /Claustrophobia/)
	a.insts[me].ex = false
	const act1 = actionsFor(a, 0, obl).find((x) => !x.why)!
	const b = settle(apply(a, act1.intent))
	assert.deepEqual([b.insts[obl].zone, b.insts[me].ex], ['removed', true])
	assert.equal(settle(apply(b, { t: 'flip', player: 0 })).players[0].form, 'hero')
	const knife = settle(revealCard(g, encCard(g, '36034')))
	assert.equal(knife.insts[me].dmg - g.insts[me].dmg, stat(g, v, 'atk'))
	assert.equal(knife.insts[v].dmg - g.insts[v].dmg, stat(g, me, 'atk'))
	// a stronger enemy is the one she fights
	const cal = put(g, '36031', 'engaged', -1)
	const c = settle(revealCard(g, encCard(g, '36034')))
	assert.equal(c.insts[v].dmg, g.insts[v].dmg)
	assert.equal(c.insts[me].dmg - g.insts[me].dmg, 3)
	assert.equal(c.insts[cal].dmg, 0) // Callisto got a tough status card first
	const steps = parse(card('36032')).abilities[0].steps
	const d = settle(resolveSteps(g, steps, { area: 0, player: 0, src: v }))
	assert.ok(d.log.some((l) => /reveals Knife Fight/.test(l.t)))
})

test('Cyclops: Optic Blast needs an enemy with an upgrade; his Visor pays for it with piercing and ranged; Full Blast adds 8 and overkill', () => {
	const { g, ids, me, v } = fight('cyclops', ['33005', '01088', '33008'], ['33003'])
	const blast = (x: Game) => apply(x, { t: 'ability', player: 0, uid: me, ab: 0 })
	assert.ok(actionsFor(g, 0, me).find((a) => /deal 3 damage/i.test(a.label))!.why)
	assert.throws(() => blast(g))
	assert.throws(() => apply(g, { t: 'ability', player: 0, uid: ids[3], ab: 0 }), /by itself/)
	const m = put(g, '01102', 'engaged', -1)
	g.players[0].pool = 'e'
	let a = settle(apply(g, { t: 'play', player: 0, uid: ids[0], pay: [], target: v }))
	assert.equal(a.insts[ids[0]].host, v)
	a.insts[v].tough = 1
	// the Visor pays, the tough status card is gone, Exploit Weakness adds 1
	const b = settle(until(blast(a), 'x'))
	assert.deepEqual([b.insts[v].dmg, b.insts[v].tough, b.insts[ids[3]].ex, b.players[0].hand.length], [4, 0, true, 2])
	assert.throws(() => blast(b))
	// Full Blast on a minion: 3 + 8, the rest goes to the villain
	a.insts[ids[0]].host = m
	a.insts[v].tough = 0
	let c = blast(a)
	assert.ok(atWindow(c))
	c = settle(useCard(c, 'Play Full Blast'))
	assert.equal(c.insts[m].zone, 'encDiscard')
	assert.equal(c.insts[v].dmg, 12 - card('01102').hp!)
	assert.equal(c.insts[me].ex, true)
	// without the Visor a card pays
	a.insts[ids[3]].ex = true
	a.insts[ids[0]].host = v
	const d = settle(until(blast(a), 'x'))
	assert.equal(d.insts[v].dmg, 4)
	assert.equal(d.players[0].hand.length, 1)
	// Full Blast is only for Optic Blast
	assert.equal(atWindow(hit(a, v)), false)
})

test('Cyclops: Ricochet Beam and Exploit Weakness; Field Commander keeps his upgrades on minions and gives him the first turn', () => {
	const { g, ids, v } = fight('cyclops', ['33009', '01088'], ['33004'])
	const on = put(g, '33006', 'play', 0, v)
	const m = put(g, '01102', 'engaged', -1)
	const onM = put(g, '33007', 'play', 0, m)
	const only = apply(g, { t: 'play', player: 0, uid: ids[0], pay: [], target: v })
	assert.equal(only.queue[0].kind, 'target')
	const a = settle(pickCard(only, v))
	assert.equal(a.insts[v].dmg, 6)
	const later = settle(apply(g, { t: 'endTurn', player: 0 }))
	assert.deepEqual([later.insts[on].zone, later.insts[onM].zone], ['discard', 'play'])
	// two players: he goes first although the other one is the first player
	const t = ready(game('rhino', ['spider_man', 'cyclops']))
	put(t, '33004', 'play', 1)
	Object.values(t.insts).find((x) => x.code === '33004' && x.zone === 'play')!.ctrl = 1
	const end = (x: Game) => {
		const y = settle(apply(x, { t: 'endTurn', player: x.active }))
		y.insts[y.areas[0].main].thr = 0
		for (const q of y.players) y.insts[q.ident].dmg = 0
		return y
	}
	const r2 = end(end(t))
	assert.deepEqual([r2.round, r2.areas[0].first, r2.active], [2, 1, 1])
	const r3 = end(end(r2))
	assert.deepEqual([r3.round, r3.areas[0].first, r3.active], [3, 0, 1])
	const next = end(r3)
	assert.deepEqual([next.round, next.active], [3, 0])
	assert.equal(end(next).round, 4)
})

test("Cyclops' obligation and nemesis: Lost Visor, Mister Sinister, Concussive Force", () => {
	const { g, ids, me, v, main } = fight('cyclops', [], ['33003'])
	put(g, '33005', 'play', 0, v)
	for (const u of g.players[0].deck) if (g.insts[u].code === '33003') g.insts[u].code = '01088' // the other copy
	const obl = encCard(g, '33027')
	const a = settle(revealCard(g, obl))
	assert.deepEqual([a.insts[ids[0]].zone, a.insts[ids[0]].host, a.insts[obl].zone], ['removed', obl, 'play'])
	assert.throws(() => hit(a, v), /Lost Visor/)
	assert.ok(actionsFor(a, 0, me).find((x) => /deal 3 damage/i.test(x.label))!.why)
	a.players[0].form = 'alter'
	a.insts[me].code = a.players[0].alter
	const b = settle(apply(a, actionsFor(a, 0, obl).find((x) => !x.why)!.intent))
	assert.deepEqual([b.insts[ids[0]].zone, b.insts[obl].zone], ['hand', 'removed'])
	// "You are stunned. If you are already stunned, take 2 damage."
	const boost = parse(card('33028')).abilities.find((x) => x.timing === 'boost')!.steps
	const s1 = settle(resolveSteps(g, boost, { area: 0, player: 0, src: v }))
	assert.deepEqual([s1.insts[me].stun, s1.insts[me].dmg], [1, g.insts[me].dmg])
	assert.equal(settle(resolveSteps(s1, boost, { area: 0, player: 0, src: v })).insts[me].dmg, g.insts[me].dmg + 2)
	// Concussive Force
	const force = encCard(g, '33031')
	assert.equal(settle(revealCard(g, force)).insts[me].dmg, g.insts[me].dmg + 2)
	const sin = put(g, '33028', 'engaged', -1)
	stack(g, [BOOSTS[0], BOOSTS[0]])
	const c = settle(revealCard(g, force))
	assert.equal(c.insts[me].dmg - g.insts[me].dmg, stat(g, sin, 'atk'))
	const h = structuredClone(g)
	h.players[0].form = 'alter'
	h.insts[me].code = h.players[0].alter
	assert.equal(settle(revealCard(h, force)).insts[main].thr - h.insts[main].thr, stat(h, sin, 'sch'))
})

// ───────── Phoenix, Ant-Man, Wasp ─────────
const FORCE = 'Phoenix Force'
const force = (g: Game) => Object.values(g.insts).find((x) => x.zone === 'play' && card(x.code).n === FORCE)!
/** Phoenix with this many power counters, on this side */
function phoenix(n: number, side: 'a' | 'b', hand: string[] = [], play: string[] = []) {
	const f = fight('phoenix', hand, play)
	const x = force(f.g)
	x.code = `34002${side}`
	x.ctr = n
	return f
}
const PAY = ['01088', '01088', '01088']

test('Phoenix: the Phoenix Force starts in play with 4 counters; the last one turns it over, the fourth turns it back', () => {
	const g0 = ready(game('rhino', ['phoenix']))
	assert.deepEqual([force(g0).code, force(g0).ctr], ['34002a', 4])
	assert.equal(g0.players[0].deck.some((u) => card(g0.insts[u].code).n === FORCE), false)
	const { g, me } = phoenix(1, 'a', ['34013', '01088'])
	const [atk, thw] = [stat(g, me, 'atk'), stat(g, me, 'thw')]
	assert.ok(hasTrait(g, 0, 'restrained'))
	g.insts[me].ex = true
	// Phoenix Firebird: remove one to ready her
	const asked = apply(g, { t: 'play', player: 0, uid: g.players[0].hand[0], pay: [] })
	const a = settle(answer(asked, 0))
	assert.deepEqual([a.insts[me].ex, force(a).code, force(a).ctr], [false, '34002b', 0])
	assert.deepEqual([stat(a, me, 'atk'), stat(a, me, 'thw')], [atk + 2, thw - 2])
	assert.ok(hasTrait(a, 0, 'unleashed') && !hasTrait(a, 0, 'restrained'))
	// nothing left to remove: only the other choice
	const empty = phoenix(0, 'b', ['34013', '01088']).g
	const only = apply(empty, { t: 'play', player: 0, uid: empty.players[0].hand[0], pay: [] })
	assert.equal((only.queue[0] as { options: string[] }).options.length, 1)
	const three = phoenix(2, 'b', ['34013', '01088']).g
	const b = settle(answer(apply(three, { t: 'play', player: 0, uid: three.players[0].hand[0], pay: [] }), 1))
	assert.deepEqual([force(b).code, force(b).ctr], ['34002a', 4])
})

test('Phoenix: Telekinetic Attack is one attack of 9 with overkill while Unleashed, 7 while Restrained', () => {
	for (const [side, dealt, over] of [['b', 9, 6], ['a', 7, 0]] as const) {
		const { g, ids, v } = phoenix(1, side, ['34010', ...PAY])
		const m = put(g, '01102', 'engaged', -1)
		const left = stat(g, m, 'hp')
		const onV = settle(apply(g, { t: 'play', player: 0, uid: ids[0], pay: [], target: v }))
		assert.equal(onV.insts[v].dmg, dealt)
		const onM = settle(apply(g, { t: 'play', player: 0, uid: ids[0], pay: [], target: m }))
		assert.equal(onM.insts[v].dmg, over ? dealt - left : 0)
	}
})

test("Phoenix's obligation and nemesis: Burning Hunger, Dark Phoenix, Consume the World, Fiery Rage", () => {
	const at = (g: Game, code: string) => Object.values(g.insts).filter((x) => x.code === code)
	// restrained: lose a counter, surge, discard
	const r = phoenix(3, 'a')
	const o1 = encCard(r.g, '34028')
	const a = settle(revealCard(r.g, o1))
	assert.deepEqual([force(a).ctr, a.insts[o1].zone], [2, 'encDiscard'])
	assert.equal(at(a, '34029').some((x) => x.zone === 'engaged'), false)
	// unleashed: Dark Phoenix comes, and brings Consume the World
	const u = phoenix(1, 'b')
	const o2 = encCard(u.g, '34028')
	const b = settle(revealCard(u.g, o2))
	const dark = at(b, '34029')[0]
	const world = at(b, '34030')[0]
	assert.deepEqual([dark.zone, world.zone, world.thr, b.insts[o2].zone], ['engaged', 'side', 6, 'removed'])
	// she schemes on it, not on the main scheme
	stack(b, [BOOSTS[0], BOOSTS[0], BOOSTS[0]])
	const main = b.insts[u.main].thr
	const c = settle(resolveSteps(b, [{ k: 'enemyAttacks', who: 'named:dark phoenix', scheme: true }], { area: 0, player: 0, src: u.v }))
	assert.deepEqual([c.insts[world.uid].thr, c.insts[u.main].thr], [6 + stat(b, dark.uid, 'sch') + 1, main]) // +1: amplify on her boost card
	// no threat, no amplify icon (and it stays)
	assert.equal(icons(b, 0, 'amp'), 1)
	const e = settle(resolveSteps(b, [{ k: 'thwart', n: 6, from: 'thisCard' }], { area: 0, player: 0, src: world.uid }))
	assert.deepEqual([e.insts[world.uid].zone, icons(e, 0, 'amp')], ['side', 0])
	// Fiery Rage: she attacks; without her, 1 threat
	stack(b, [BOOSTS[0], BOOSTS[0], BOOSTS[0]])
	const rage = encCard(b, '34031')
	assert.equal(settle(revealCard(b, rage)).insts[u.me].dmg, b.insts[u.me].dmg + stat(b, dark.uid, 'atk') + 1)
	const alone = structuredClone(b)
	alone.insts[dark.uid].zone = 'removed'
	assert.equal(settle(revealCard(alone, rage)).insts[world.uid].thr, 7)
	// 12 threat: lost
	const end = settle(resolveSteps(b, [{ k: 'threat', n: 6, on: 'thisCard' }], { area: 0, player: 0, src: world.uid }))
	assert.equal(end.phase, 'over')
})

const flips = (g: Game) => actionsFor(g, 0, g.players[0].ident).filter((x) => x.intent.t === 'flip')
test('Ant-Man: from any form to any other, once per round; Resize is on top of that', () => {
	const g0 = ready(game('rhino', ['ant']))
	const me = g0.players[0].ident
	assert.deepEqual(flips(g0).map((x) => x.label), ['Flip to Tiny', 'Flip to Giant'])
	const v = g0.areas[0].villain
	const big = settle(apply(g0, flips(g0)[1].intent))
	assert.deepEqual([big.insts[me].code, big.insts[v].dmg, stat(big, me, 'atk'), handSize(big, 0)], ['12001c', 1, 3, 4])
	const { g, ids, main } = sized('ant', 'giant', ['12005'], ['12008', '12009'])
	assert.deepEqual(flips(g).map((x) => x.label), ['Flip to Tiny', 'Flip to Scott Lang'])
	g.insts[main].thr = 3
	const cards = g.players[0].hand.length
	const small = settle(apply(g, flips(g)[0].intent))
	// Puny Pest, and the Helmet draws a card
	assert.deepEqual([small.insts[me].code, small.insts[main].thr, small.players[0].hand.length], ['12001a', 2, cards + 1])
	assert.ok(flips(small).every((x) => x.why))
	// Resize: Giant again: the Helmet heals, Giant Strength adds 1 ATK
	small.insts[me].dmg = 5
	const back = settle(apply(small, { t: 'play', player: 0, uid: ids[0], pay: [] }))
	assert.deepEqual([back.insts[me].code, back.insts[me].dmg, stat(back, me, 'atk')], ['12001c', 3, 4])
})

test('Ant-Man: Wasp and Pym Particles do what his size says; Army of Ants only while Tiny', () => {
	for (const size of ['giant', 'tiny'] as const) {
		const { g, ids, v, main, me } = sized('ant', size, ['12002', '12006', '01088', '01088'], ['12007'])
		g.insts[main].thr = 5
		g.insts[me].dmg = 4
		const a = settle(apply(g, { t: 'play', player: 0, uid: ids[0], pay: [ids[1], ids[2]] }))
		const big = size === 'giant'
		assert.deepEqual([a.insts[v].dmg, a.insts[main].thr, a.insts[me].dmg], [big ? 2 : 0, big ? 5 : 3, big ? 2 : 4])
		assert.equal(!!actionsFor(g, 0, ids[4]).find((x) => /deal 1 damage/.test(x.label))!.why, big)
	}
})

test("Ant-Man's obligation and nemesis: Care for Cassie, Yellowjacket's Plan", () => {
	const { g, me } = sized('ant', 'tiny', ['01088', '01088'])
	const obl = encCard(g, '12025')
	const kept = revealCard(g, obl)
	const a = settle(answer(kept, (kept.queue[0] as { options: string[] }).options.findIndex((o) => /^Choose and discard/.test(o))))
	assert.equal(a.insts[obl].zone, 'encDiscard')
	assert.ok(flips(a).every((x) => /until your next turn ends/.test(x.why ?? '')))
	// revealed during this turn: the next one has to end too
	assert.equal(a.players[0].stuck, 2)
	const calm = (x: Game) => {
		x.insts[x.areas[0].main].thr = 0
		x.insts[me].dmg = 0
		return x
	}
	const t2 = calm(settle(apply(a, { t: 'endTurn', player: 0 })))
	assert.ok(flips(t2).every((x) => x.why))
	const t3 = calm(settle(apply(t2, { t: 'endTurn', player: 0 })))
	assert.ok(flips(t3).every((x) => !x.why))
	// yes to alter-ego: that side, no question which
	const yes = revealCard(g, obl, true)
	assert.equal(yes.insts[me].code, '12001b')
	const plan = encCard(g, '12029')
	const [, , jacket] = stack(g, [BOOSTS[0], BOOSTS[0], '12027'])
	assert.equal(settle(revealCard(g, plan)).insts[jacket].zone, 'engaged')
})

test('Wasp: Giant basic powers may be divided; Rapid Growth makes her Giant with +2', () => {
	const { g, me, v, main } = sized('wsp', 'giant')
	const m = put(g, '01102', 'engaged', -1)
	assert.deepEqual((hit(g, v).queue[0] as { options: string[] }).options, ['All 2 damage to Rhino', 'Divide it among enemies'])
	const all = settle(answer(hit(g, v), 0))
	assert.deepEqual([all.insts[v].dmg, all.insts[m].dmg], [2, 0])
	const part = settle(pickCard(pickCard(answer(hit(g, v), 1), v), m))
	assert.deepEqual([part.insts[v].dmg, part.insts[m].dmg, part.insts[me].ex], [1, 1, true])
	// one enemy: nothing to divide
	const one = structuredClone(g)
	one.insts[m].zone = 'removed'
	assert.equal(settle(hit(one, v)).insts[v].dmg, 2)
	const s = put(g, '01107', 'side', -1)
	g.insts[s].thr = 3
	g.insts[main].thr = 3
	const t = apply(g, { t: 'basic', player: 0, power: 'thwart', target: s })
	const cut = settle(pickCard(pickCard(answer(t, 1), s), main))
	assert.deepEqual([cut.insts[s].thr, cut.insts[main].thr], [2, 2])
	const r = sized('wsp', 'tiny', ['13005', '01088'])
	const grown = settle(answer(hit(r.g, r.v), 0))
	assert.deepEqual([grown.insts[r.me].code, grown.insts[r.v].dmg], ['13001c', 4])
})

test('Wasp: Wasp Sting, Pinpoint Strike and Giant Help by size; G.I.R.L. shuffles mental cards back', () => {
	const cast = (size: 'giant' | 'tiny', code: string, target?: number) => {
		const f = sized('wsp', size, [code, ...PAY])
		const m = put(f.g, '01102', 'engaged', -1)
		f.g.insts[f.main].thr = 5
		return { ...f, m, a: apply(f.g, { t: 'play', player: 0, uid: f.ids[0], pay: [], target: target === -1 ? m : target }) }
	}
	const big = cast('giant', '13006')
	const split = settle([big.v, big.v, big.v, big.m].reduce(pickCard, big.a))
	assert.deepEqual([split.insts[big.v].dmg, split.insts[big.m].dmg], [3, 1])
	const small = cast('tiny', '13006')
	assert.equal(settle(pickCard(small.a, small.v)).insts[small.v].dmg, 5)
	const over = (size: 'giant' | 'tiny') => {
		const f = cast(size, '13004', -1)
		return settle(f.a).insts[f.v].dmg
	}
	const left = stat(small.g, small.m, 'hp')
	assert.deepEqual([over('tiny'), over('giant')], [8 - left + 1, 0]) // +1: Small but Mighty
	const help = cast('giant', '13003')
	assert.equal(settle(help.a).insts[help.main].thr, 1)
	const less = cast('tiny', '13003')
	assert.equal(settle(less.a).insts[less.main].thr, 2)
	const { g } = sized('wsp', 'tiny')
	const pl = g.players[0]
	pl.form = 'alter'
	g.insts[pl.ident].code = pl.alter
	const dropped = ['13003', '13006', '13005', '13004'].map((c) => put(g, c, 'hand'))
	pl.hand = []
	pl.discard = dropped
	for (const u of dropped) g.insts[u].zone = 'discard'
	const girl = apply(g, actionsFor(g, 0, pl.ident).find((x) => /shuffle up to 2/i.test(x.label))!.intent)
	assert.deepEqual((girl.queue[0] as { options: number[] }).options.length, 3)
	const done = pickCard(pickCard(girl, dropped[0]), dropped[1])
	assert.deepEqual([done.queue.length, done.players[0].discard.length], [0, 2])
	const none = apply(girl, { t: 'answer', player: 0, value: null })
	assert.deepEqual([none.queue.length, none.players[0].discard.length], [0, 4])
})

/** Daredevil in hero form with this card on top of his Sense deck */
function senses(top: string, hand: string[] = [], play: string[] = []) {
	const f = fight('daredevil', hand, play)
	const sp = f.g.players[0].special!
	const u = sp.deck.find((u) => f.g.insts[u].code === top)!
	sp.deck = [u, ...sp.deck.filter((v) => v !== u)]
	return { ...f, u }
}
/** one of his Sense upgrades already on this card */
const sensing = (g: Game, code: string, host: number) => {
	const sp = g.players[0].special!
	const u = sp.deck.find((x) => g.insts[x].code === code)!
	sp.deck = sp.deck.filter((x) => x !== u)
	Object.assign(g.insts[u], { zone: 'play', host, ctrl: 0 })
	return u
}

test('Daredevil: the top Sense card is played as if from hand, and goes to the bottom of its deck when it leaves play', () => {
	const { g, v, u } = senses('60005', ['01088'])
	assert.equal(g.players[0].special!.deck.length, 5)
	assert.equal(playProblem(g, 0, u), null)
	assert.match(playProblem(g, 0, g.players[0].special!.deck[1])!, /not in your hand/)
	const alter = structuredClone(g)
	alter.players[0].form = 'alter'
	assert.match(playProblem(alter, 0, u)!, /not in your hand/)
	const poor = structuredClone(g)
	poor.players[0].hand = []
	assert.match(playProblem(poor, 0, u)!, /costs 1/)
	// Radar Sense on the villain: 3 more damage after an attack
	const a = settle(apply(g, { t: 'play', player: 0, uid: u, pay: [], target: v }))
	assert.deepEqual([a.insts[u].zone, a.insts[u].host, a.players[0].special!.deck.length, a.players[0].hand.length], ['play', v, 4, 0])
	const b = yes(hit(a, v))
	assert.equal(b.insts[v].dmg, 2 + 3)
	assert.deepEqual([b.insts[u].zone, b.players[0].special!.deck.at(-1), b.players[0].discard.includes(u)], ['spDeck', u, false])
	// its enemy is defeated: the same
	const m = put(g, '37026', 'engaged', -1)
	const taste = sensing(g, '60004', m)
	const c = settle(hitFor(g, m, 1))
	assert.equal(c.players[0].special!.deck.at(-1), taste)
})

test('Daredevil: Acute Tactility readies him, Enhanced Olfaction makes only the next card cheaper', () => {
	const f = fight('daredevil', ['60011', '01088', '60013', '01088', '01088', '01088'])
	const m = put(f.g, '37026', 'engaged', -1)
	sensing(f.g, '60002', m)
	f.g.insts[m].dmg = stat(f.g, m, 'hp') - 1
	const a = yes(hit(f.g, m))
	assert.equal(a.insts[f.me].ex, false)

	const h = fight('daredevil', ['60011', '01088', '60013', '01088', '01088', '01088'])
	sensing(h.g, '60003', h.main)
	h.g.insts[h.main].thr = 1
	const b = yes(apply(h.g, { t: 'basic', player: 0, power: 'thwart', target: h.main }))
	assert.deepEqual([costOf(b, 0, h.ids[0]), costOf(b, 0, h.ids[2])], [0, 0])
	const c = settle(apply(b, { t: 'play', player: 0, uid: h.ids[2], pay: [] }))
	assert.deepEqual([costOf(c, 0, h.ids[0]), c.players[0].hand.length], [2, 5])
	// gone at the end of the phase
	assert.equal(b.cheapNext?.length, 1)
	assert.ok(!settle(apply(b, { t: 'endTurn', player: 0 })).cheapNext?.length)
})

test('"the next Avenger ally played this phase" costs less: only that kind of card', () => {
	const { g, ids } = fight('captain_america', ['01066', '60013', '01088'], ['03024'])
	const tower = Object.values(g.insts).find((x) => x.code === '03024' && x.zone === 'play')!.uid
	const [ally, foggy] = [costOf(g, 0, ids[0]), costOf(g, 0, ids[1])]
	const a = settle(useIt(g, tower))
	assert.deepEqual([costOf(a, 0, ids[0]), costOf(a, 0, ids[1])], [ally - 1, foggy])
})

test('Daredevil: Cross-Examination, Living Lie Detector and Raising Hell count the upgrades on each target', () => {
	const f = fight('daredevil', ['60008', '60010', '60011', '01088', '01088', '01088'])
	const m = put(f.g, '37026', 'engaged', -1)
	sensing(f.g, '60004', f.v)
	sensing(f.g, '60002', f.v)
	sensing(f.g, '60006', f.main)
	f.g.insts[f.main].thr = 6
	const no = (g: Game) => {
		while (g.queue.length) g = answer(g, g.queue[0].kind === 'window' ? null : (g.queue[0] as { options: number[] }).options.indexOf(0) >= 0 ? 0 : (autoIntent(g) as { value: number }).value)
		return g
	}
	const x = no(apply(f.g, { t: 'play', player: 0, uid: f.ids[0], pay: [], target: f.v }))
	assert.equal(x.insts[f.v].dmg, 5)
	const y = no(apply(f.g, { t: 'play', player: 0, uid: f.ids[1], pay: [], target: f.main }))
	assert.equal(y.insts[f.main].thr, 3)
	const hell = (g: Game) => no(apply(g, { t: 'play', player: 0, uid: f.ids[2], pay: [] }))
	const z = hell(f.g)
	assert.deepEqual([z.insts[f.v].dmg, z.insts[m]?.dmg], [4, 0])
	f.g.players[0].gained = ['aerial']
	assert.equal(hell(f.g).insts[f.v].dmg, 6)
})

test('Daredevil: Billy Club gives Aerial until the end of the round, The Man Without Fear and Deposition play any Sense upgrade', () => {
	const f = fight('daredevil', ['60009', '01088', '01088'], ['60017', '60018'])
	const [club, fear] = ['60017', '60018'].map((c) => Object.values(f.g.insts).find((x) => x.code === c && x.zone === 'play')!.uid)
	const a = answer(useIt(f.g, club), 1)
	assert.deepEqual([a.insts[club].zone, a.players[0].gained, a.players[0].gainedRound], ['hand', ['aerial'], ['aerial']])
	let b = answer(useIt(f.g, fear), 0)
	assert.equal(b.insts[f.me].dmg, f.g.insts[f.me].dmg + 1)
	const pick = (b.queue[0] as { options: number[] }).options.find((u) => b.insts[u].code === '60006')!
	b = answer(b, pick)
	if (b.queue.length) b = answer(b, f.main)
	assert.deepEqual([b.insts[pick].zone, b.insts[pick].host, b.queue.length, b.players[0].hand.length], ['play', f.main, 0, 3])
	f.g.players[0].form = 'alter'
	f.g.insts[f.main].thr = 5
	let d = apply(f.g, { t: 'play', player: 0, uid: f.ids[0], pay: [] })
	for (let n = 0; d.queue.length && n < 9; n++) {
		const q = d.queue[0] as { kind: string; options: number[] }
		d = answer(d, q.kind === 'window' ? null : q.options.includes(pick) ? pick : q.options.includes(f.main) ? f.main : q.options[0])
	}
	assert.deepEqual([d.insts[pick].host, d.insts[f.main].thr], [f.main, 3])
})

test('Daredevil: Focus the Senses moves upgrades and puts others into play', () => {
	const f = fight('daredevil')
	const m = put(f.g, '37026', 'engaged', -1)
	const radar = sensing(f.g, '60005', f.v)
	const side = put(f.g, '60012', 'side')
	let a = resolveSteps(f.g, [{ k: 'sense', do: 'move' }, { k: 'sense', do: 'lay' }], { area: 0, player: 0, src: side })
	a = answer(a, radar)
	assert.equal(a.insts[radar].host, m, 'the only other enemy')
	const taste = a.players[0].special!.deck.find((u) => a.insts[u].code === '60006')!
	assert.equal(a.queue[0].kind, 'searchPick')
	a = answer(a, taste)
	if ((a.queue[0] as { options: number[] }).options.includes(f.main)) a = answer(a, f.main)
	assert.equal(a.insts[taste].host, f.main)
	a = answer(a, null)
	assert.deepEqual([a.queue.length, a.players[0].special!.deck.length], [0, 3])
})

test("Daredevil's nemesis: Eye on the Target, Bullseye himself, Stolen Sai", () => {
	const f = fight('daredevil', ['01090'], ['60013', '60007'])
	const [foggy, elektra] = ['60013', '60007'].map((c) => Object.values(f.g.insts).find((x) => x.code === c && x.zone === 'play')!.uid)
	const r = reveal(f.g, '60036').g
	const gone = settle(answer(answer(r, 0), foggy))
	assert.equal(gone.insts[foggy].zone, 'removed')
	const found = answer(r, 1)
	assert.ok(Object.values(found.insts).some((x) => x.code === '60033' && x.zone !== 'setAside'), 'he is found and revealed')
	// in play: he attacks, not the villain
	const bull = put(f.g, '60033', 'engaged', -1)
	const hits = settle(answer(reveal(f.g, '60036').g, 1))
	assert.ok(hits.log.some((l) => /Bullseye attacks/.test(l.t)))
	assert.ok(hits.insts[bull])
	// nothing to remove: only the attack is left
	const bare = fight('daredevil')
	assert.equal((reveal(bare.g, '60036').g.queue[0] as { options: string[] }).options.length, 1)
	const sai = put(f.g, '60035', 'attached', -1, f.v)
	const atk = stat(f.g, elektra, 'atk')
	const s = settle(answer(useIt(f.g, sai), 0))
	assert.deepEqual([s.insts[sai].host, stat(s, elektra, 'atk')], [elektra, atk + 1])
})

// ───────── Vision, Shadowcat: mass forms ─────────
const mass = (g: Game) => Object.values(g.insts).find((x) => x.zone === 'play' && /^mass form\./i.test(card(x.code).x ?? ''))!
const SIDE: Record<string, string> = { intangible: '26002', dense: '26002b', solid: '32031a', phased: '32031b' }
/** Vision or Shadowcat in hero form and this mass form */
function dense(form: 'intangible' | 'dense' | 'solid' | 'phased', hand: string[] = [], play: string[] = []) {
	const f = fight(/^[id]/.test(form) ? 'vision' : 'shadowcat', hand, play)
	mass(f.g).code = SIDE[form]
	f.g.insts[f.me].used = undefined
	return f
}
const useAct = (g: Game, uid: number, re: RegExp) => {
	const o = actionsFor(g, 0, uid).find((x) => re.test(x.label) && !x.why)
	assert.ok(o, `no ${re} among ${actionsFor(g, 0, uid).map((x) => `${x.label} [${x.why ?? 'ok'}]`).join(' / ')}`)
	return apply(g, o.intent)
}
const playIt = (g: Game, uid: number, target?: number) => apply(g, { t: 'play', player: 0, uid, pay: [], target })

test('Vision: starts Intangible; Dense gives ATK, DEF and REC and a card; once per round', () => {
	const g0 = ready(game('rhino', ['vision']))
	assert.equal(mass(g0).code, '26002')
	assert.equal(g0.players[0].deck.some((u) => /^26002/.test(g0.insts[u].code)), false)
	assert.equal(g0.players[0].hand.length, 6) // 5 and Intangible
	const { g, me, v } = dense('intangible')
	assert.deepEqual([stat(g, me, 'atk'), stat(g, me, 'def'), stat(g, me, 'thw')], [0, 0, 2])
	assert.deepEqual(attackTargets(g, 0), [])
	const n = g.players[0].hand.length
	const a = settle(useAct(g, me, /Density|Change mass form/))
	assert.equal(mass(a).code, '26002b')
	assert.equal(a.players[0].hand.length, n + 1)
	assert.deepEqual([stat(a, me, 'atk'), stat(a, me, 'def')], [2, 2])
	assert.equal(a.players[0].flippedThisRound, g.players[0].flippedThisRound)
	assert.ok(actionsFor(a, 0, me).every((x) => !/mass form/i.test(x.label) || x.why))
	assert.equal(settle(hit(a, v)).insts[v].dmg, 2)
	const b = structuredClone(a)
	b.players[0].form = 'alter'
	b.insts[me].code = b.players[0].alter
	assert.deepEqual([stat(b, me, 'rec'), handSize(b, 0)], [5, 5])
	mass(b).code = '26002'
	assert.deepEqual([stat(b, me, 'rec'), handSize(b, 0)], [3, 6])
})

test('Vision: Intangible takes 2 less from an attack and cannot defend; Mass Increase stops it all and stuns', () => {
	const hurt = (form: 'intangible' | 'dense', hand: string[] = []) => {
		const f = dense(form, hand)
		f.g.insts[f.me].dmg = 0
		return f
	}
	const swing = (g: Game) => resolveSteps(g, [{ k: 'enemyAttacks', who: 'villain' }], { area: 0, player: 0, src: g.areas[0].villain })
	const a = swing(hurt('intangible').g)
	assert.ok(!a.queue.some((q) => q.kind === 'defend' && q.options.includes(a.players[0].ident)))
	const { g, me, v } = hurt('dense', ['26012', '01088'])
	let b = swing(g)
	assert.equal(b.queue[0].kind, 'defend')
	b = answer(b, me)
	while (b.queue[0]?.kind !== 'window') b = answer(b)
	b = settle(answer(b, 0))
	assert.deepEqual([b.insts[me].dmg, b.insts[v].stun], [0, 1])
})

test('Vision: Solar Beam does what his form says; the others need their form', () => {
	const { g, ids, v } = dense('dense', ['26008', '26009', '26010', '26011', ...PAY])
	assert.deepEqual(ids.slice(1, 4).map((u) => /mass form/.test(playProblem(g, 0, u) ?? '')), [false, true, true])
	assert.equal(settle(playIt(g, ids[0], v)).insts[v].dmg, 7)
	const f = dense('intangible', ['26008', '26009', '26010', '26011', ...PAY])
	f.g.insts[f.main].thr = 6
	assert.deepEqual(f.ids.slice(1, 4).map((u) => /mass form/.test(playProblem(f.g, 0, u) ?? '')), [true, false, false])
	const a = settle(playIt(f.g, f.ids[0], f.main))
	assert.deepEqual([a.insts[f.main].thr, a.insts[f.v].dmg], [1, 0])
})

test('Just Passing Through gets past a patrol and a crisis icon, other (thwart) events do not', () => {
	const { g, ids, main } = dense('intangible', ['26010', '26008', ...PAY])
	g.insts[main].thr = 6
	put(g, '32058', 'engaged', -1)
	const a = settle(playIt(g, ids[0], main))
	assert.equal(a.insts[main].thr, 3)
	const b = settle(playIt(g, ids[1], main))
	assert.equal(b.insts[main].thr, 6)
})

test('Phase Disruption confuses an enemy and discards an attachment with a Hero Action, no other', () => {
	const { g, ids, v } = dense('intangible', ['26011', ...PAY])
	const act = CARDS.find((c) => c.t === 'attachment' && /<b>Hero Action/.test(c.x ?? '') && !c.fl?.includes('perm'))!.c
	const none = CARDS.find((c) => c.t === 'attachment' && c.x && !/Hero (Action|Response)/.test(c.x) && !c.fl?.includes('perm'))!.c
	const x = put(g, act, 'attached', -1, v)
	const y = put(g, none, 'attached', -1, v)
	let a = playIt(g, ids[0])
	while (a.queue.length) a = answer(a, a.queue[0].kind === 'target' ? v : 0)
	assert.deepEqual([a.insts[v].conf, a.insts[x].zone === 'attached', a.insts[y].zone], [1, false, 'attached'])
})

test('Corrupted Programming blanks the mass form text, not the form; Density Control fetches an event', () => {
	const { g, me } = dense('dense', ['26009', ...PAY])
	put(g, '26028', 'play', -1)
	const a = settle(resolveSteps(g, [{ k: 'noop' }], { area: 0, player: 0, src: me }))
	assert.deepEqual([stat(a, me, 'atk'), hasTrait(a, 0, 'dense mass form'), kw(a, mass(a).uid, 'permanent') > 0], [0, true, true])
	const f = dense('intangible', [], ['26007'])
	const gone = put(f.g, '26008', 'hand')
	f.g.players[0].hand = f.g.players[0].hand.filter((u) => u !== gone)
	f.g.insts[gone].zone = 'discard'
	f.g.players[0].discard.push(gone)
	let b = useAct(f.g, f.me, /mass form/i)
	assert.equal(b.queue[0]?.kind, 'window')
	b = answer(b, 0)
	while (b.queue.length) b = apply(b, autoIntent(b)!)
	assert.ok(b.players[0].hand.includes(gone))
})

test('Ultron Unleashed brings Ultron Drones; Relentless Android then makes two', () => {
	const { g, me } = fight('vision')
	assert.equal(named(g, 0, 'Ultron Drones').length, 0)
	const a = settle(resolveSteps(g, parse(card('26030')).abilities[0].steps, { area: 0, player: 0, src: me }))
	assert.equal(named(a, 0, 'Ultron Drones').length, 1)
	const drones = (q: Game) => Object.values(q.insts).filter((x) => x.zone === 'engaged' && x.facedown).length
	assert.equal(drones(a), 1)
	const b = settle(resolveSteps(a, parse(card('26032')).abilities[0].steps, { area: 0, player: 0, src: me }))
	assert.equal(drones(b), 3)
})

test('Shadowcat: Solid may flip after an attack, Phased must; Phased she takes nothing while defending', () => {
	const g0 = ready(game('rhino', ['shadowcat']))
	assert.equal(mass(g0).code, '32031a')
	const s = dense('solid')
	const a = hit(s.g, s.v)
	assert.equal(a.queue[0]?.kind, 'window')
	const yes = settle(answer(a, 0))
	assert.equal(mass(yes).code, '32031b')
	assert.equal(mass(settle(answer(a, null))).code, '32031a')
	const f = dense('phased')
	const b = settle(hit(f.g, f.v))
	assert.equal(mass(b).code, '32031a')
	f.g.insts[f.me].dmg = 0
	let c = resolveSteps(f.g, [{ k: 'enemyAttacks', who: 'villain' }], { area: 0, player: 0, src: f.v })
	c = settle(answer(c, f.me))
	assert.deepEqual([c.insts[f.me].dmg, mass(c).code], [0, '32031a'])
})

test('Shadowcat: getting past a guard hurts it (Acute Control), past a crisis icon removes threat there', () => {
	const f = dense('phased', [], ['32034', '32035'])
	const pawn = put(f.g, '32058', 'engaged', -1)
	assert.ok(attackTargets(f.g, 0).includes(f.v))
	let a = hit(f.g, f.v)
	assert.equal(a.queue[0]?.kind, 'window')
	a = settle(answer(a, 0))
	assert.deepEqual([a.insts[pawn].dmg, a.insts[f.v].dmg, mass(a).code], [2, 2, '32031a'])
	assert.ok(!attackTargets(a, 0).includes(f.v)) // Solid again
	const crisis = CARDS.find((c) => c.t === 'side_scheme' && c.ic?.cri)!.c
	const side = put(f.g, crisis, 'side', -1)
	f.g.insts[side].thr = 5
	f.g.insts[pawn].zone = 'encDiscard'
	f.g.insts[f.main].thr = 5
	let b = apply(f.g, { t: 'basic', player: 0, power: 'thwart', target: f.main })
	assert.equal(b.queue[0]?.kind, 'window')
	b = settle(answer(b, 0))
	assert.deepEqual([b.insts[f.main].thr, b.insts[side].thr], [3, 3])
})

test('Shadowcat: Airwalk, Quick Shift and Phased Strike follow the form without asking', () => {
	for (const [form, left] of [['solid', 4], ['phased', 2]] as const) {
		const f = dense(form, ['32039', ...PAY])
		f.g.insts[f.main].thr = 6
		assert.equal(settle(playIt(f.g, f.ids[0], f.main)).insts[f.main].thr, left)
		const q = dense(form, ['32040'])
		let a = resolveSteps(q.g, [{ k: 'enemyAttacks', who: 'villain' }], { area: 0, player: 0, src: q.v })
		while (a.queue[0]?.kind !== 'window') a = answer(a, null)
		a = answer(a, 0)
		assert.deepEqual([hasTrait(a, 0, 'phased mass form'), a.players[0].hand.length], [true, form === 'solid' ? 0 : 2])
	}
	const act = CARDS.find((c) => c.t === 'attachment' && /<b>Hero Action/.test(c.x ?? '') && !c.fl?.includes('perm'))!.c
	const p = dense('phased', ['32038', ...PAY])
	const x = put(p.g, act, 'attached', -1, p.v)
	const b = playIt(p.g, p.ids[0], p.v)
	assert.deepEqual((b.queue[0] as { options: string[] }).options.length, 2)
	assert.notEqual(settle(answer(b, 0)).insts[x].zone, 'attached')
	assert.equal(settle(answer(b, 1)).insts[x].zone, 'attached')
})

test('Permanently Phased turns her Phased and keeps her there; White Queen confuses for as long as she is engaged', () => {
	const f = dense('solid')
	const o = put(f.g, '32055', 'play', -1)
	const a = settle(resolveSteps(f.g, parse(card('32055')).abilities[0].steps, { area: 0, player: 0, src: o }))
	assert.equal(mass(a).code, '32031b')
	assert.deepEqual(attackTargets(a, 0), [])
	assert.equal(mass(settle(resolveSteps(a, [{ k: 'mass' }], { area: 0, player: 0, src: f.me }))).code, '32031b')
	const w = dense('solid')
	const queen = put(w.g, '32056', 'engaged', -1)
	w.g.insts[w.main].thr = 5
	const b = settle(apply(w.g, { t: 'basic', player: 0, power: 'thwart', target: w.main }))
	const c = settle(resolveSteps(b, [{ k: 'noop' }], { area: 0, player: 0, src: w.me }))
	assert.equal(c.insts[w.me].conf, 1)
	discard(c, queen)
	const d = settle(resolveSteps(c, [{ k: 'noop' }], { area: 0, player: 0, src: w.me }))
	assert.equal(d.insts[w.me].conf, 0)
})

test('Vision against Vision: his mass form is about him, not about the villain with his name', () => {
	const g = settle(apply(ready(game('vision_leader', ['vision'])), { t: 'flip', player: 0 }))
	const v = g.areas[0].villain
	assert.equal(card(g.insts[v].code).n, 'Vision')
	const def = stat(g, v, 'atk')
	mass(g).code = SIDE.dense
	assert.equal(stat(g, v, 'atk'), def)
	const a = hit(g, v)
	assert.equal(a.insts[v].dmg, 2)
})

const STAR = '01158' // 1 boost icon and a star: 2 icons for Falcon
const falcon = (top: string[], hand: string[] = [], play: string[] = []) => {
	const f = fight('falcon', hand, play)
	return { ...f, top: stack(f.g, top) }
}
const optionsOf = (g: Game) => (g.queue[0] as { options: unknown[] }).options

test('Falcon: Bird of Prey and Bird\'s-Eye View may discard the top encounter card first, stars count, one attack', () => {
	const f = falcon([STAR], ['53003', ...PAY])
	f.g.insts[f.v].tough = 0
	const a = playIt(f.g, f.ids[0], f.v)
	assert.equal(a.queue[0]?.kind, 'choose')
	assert.equal(a.insts[f.v].dmg, 0) // asked before the damage
	assert.equal(settle(answer(a, 0)).insts[f.v].dmg, 6)
	assert.equal(settle(answer(a, 1)).insts[f.v].dmg, 4)
	f.g.insts[f.v].tough = 1
	assert.equal(settle(answer(playIt(f.g, f.ids[0], f.v), 0)).insts[f.v].dmg, 0) // the extra damage is no second hit
	const t = falcon(['01151'], ['53004', ...PAY])
	t.g.insts[t.main].thr = 6 // (at 7 the scheme is complete)
	const b = playIt(t.g, t.ids[0], t.main)
	assert.equal(settle(answer(b, 0)).insts[t.main].thr, 0)
	assert.equal(settle(answer(b, 1)).insts[t.main].thr, 3)
})

test('Falcon: Redwing goes home and hits for the icons; Battlefield Awareness adds them to a basic power', () => {
	const f = falcon([STAR], [], ['53002'])
	let a = useAct(f.g, f.ids[0], /Exhaust Redwing/i)
	while (a.queue[0]?.kind !== 'choose') a = answer(a)
	a = answer(a, 0)
	if (a.queue[0]?.kind === 'target') a = answer(a, f.v)
	a = settle(a)
	assert.deepEqual([a.insts[f.v].dmg, a.insts[f.ids[0]].zone], [2, 'hand'])
	const h = falcon(['01151'], [], ['53010'])
	const atk = stat(h.g, h.me, 'atk')
	const b = settle(useCard(hit(h.g, h.v), 'Battlefield'))
	assert.deepEqual([b.insts[h.v].dmg, b.insts[h.ids[0]].ex], [atk + 3, true])
})

test('Falcon: the top encounter card is faceup during the player phase; Talon Line does one thing for each icon', () => {
	const f = falcon([STAR, '01151'], ['53003', ...PAY], ['53012'])
	assert.equal(encTopShown(f.g, 0), f.top[0])
	assert.equal(encTopShown(fight('spider_man').g, 0), undefined)
	let a = answer(playIt(f.g, f.ids[0], f.v), 1)
	while (a.queue.length && !atWindow(a)) a = answer(a)
	// Eagle-Eyed discarded the star card: 2 icons
	assert.match(a.queue[0].text, /2 icons/)
	a = useCard(a, 'Talon Line')
	a.insts[f.me].ex = true
	assert.equal(a.queue[0]?.kind, 'choose')
	a = answer(a, 0)
	if (a.queue[0]?.kind === 'target') a = answer(a, f.me)
	assert.equal(a.queue[0]?.kind, 'choose')
	a = answer(a, 1)
	if (a.queue[0]?.kind === 'target') a = answer(a, f.v)
	assert.deepEqual([a.insts[f.me].ex, a.insts[f.v].stun, a.queue.length], [false, 1, 0])
})

test('Falcon: Up, Up, and Away swaps the boost card with the top one and draws for its icons', () => {
	const f = falcon(['01186', '01102'], ['53005', ...PAY])
	const [low, high] = f.top
	let a = strike(f.g)
	while (!atWindow(a)) a = answer(a, null)
	assert.match(a.queue[0].text, /facedown boost card/)
	a = useCard(a, 'Play Up, Up')
	assert.deepEqual(optionsOf(a), [low, high])
	const n = a.players[0].hand.length
	const swap = answer(a, high)
	// (Eagle-Eyed then discards what is on top now)
	assert.deepEqual([swap.insts[high].zone, swap.insts[low].zone, swap.players[0].hand.length], ['boost', 'encDiscard', n + 2])
	const keep = answer(a, low)
	assert.deepEqual([keep.insts[low].zone, keep.insts[high].zone, keep.players[0].hand.length], ['boost', 'encDiscard', n])
	const atk = stat(f.g, f.v, 'atk')
	assert.equal(settle(swap).insts[f.me].dmg, atk + 2)
	assert.equal(settle(keep).insts[f.me].dmg, atk)
})

test('Falcon: the Flock helps once per card, Draw Their Fire defends without exhausting, Aerial Evacuation sends both heroes home', () => {
	const f = falcon([], ['53003', '53004', ...PAY, ...PAY], ['53006'])
	f.g.insts[f.ids[f.ids.length - 1]].ctr = 5
	const flock = f.ids[f.ids.length - 1]
	const can = (g: Game) => actionsFor(g, 0, flock).some((o) => /bird counter/i.test(o.label) && !o.why)
	const a = useAct(f.g, flock, /bird counter/i)
	assert.equal(a.players[0].pool, 'e')
	assert.equal(can(a), false)
	const b = settle(playIt(a, f.ids[0], f.v))
	assert.equal(can(b), true)

	const d = falcon([])
	d.g.players[0].tireless = true
	const c = settle(strike(d.g), true)
	assert.equal(c.insts[d.me].ex, false)
	d.g.players[0].tireless = undefined
	assert.equal(settle(strike(d.g), true).insts[d.me].ex, true)
	const step = settle(resolveSteps(d.g, parse(card('53011')).abilities[0].steps, { area: 0, player: 0, src: d.me }))
	assert.equal(step.players[0].tireless, true)

	let g = ready(game('rhino', ['falcon', 'spider_man']))
	g = settle(g)
	for (const p of g.players) {
		p.form = 'hero'
		g.insts[p.ident].code = p.hero
	}
	put(g, '53008', 'play')
	const spidey = g.players[1].ident
	let e = resolveSteps(g, [{ k: 'dmg', n: 3, to: 'hero' }], { area: 0, player: 1, src: g.areas[0].villain })
	while (!atWindow(e)) e = answer(e, null)
	e = settle(useCard(e, 'Aerial Evacuation'))
	assert.deepEqual([e.insts[spidey].dmg, e.players[0].form, e.players[1].form], [0, 'alter', 'alter'])
})

test("Falcon's nemesis: Serpents discarded from the deck are dealt to the first player, Adder-tisement shuffles them back", () => {
	const f = falcon(['53032', '01186'])
	put(f.g, '53031', 'side', -1)
	const a = settle(resolveSteps(f.g, [{ k: 'encMill', n: 2 }], { area: 0, player: 0, src: f.me }))
	assert.deepEqual([a.insts[f.top[0]].zone, a.insts[f.top[0]].ctrl, a.insts[f.top[1]].zone], ['dealt', 0, 'encDiscard'])
	assert.ok(!a.areas[0].encDiscard.includes(f.top[0]))
	const s = encCard(f.g, '53032')
	const o = encCard(f.g, '01186')
	f.g.areas[0].encDiscard.push(s, o)
	const b = settle(resolveSteps(f.g, parse(card('53033')).abilities[0].steps, { area: 0, player: 0, src: f.me }))
	assert.deepEqual([b.areas[0].encDeck.includes(s), b.insts[s].zone, b.areas[0].encDiscard.includes(o)], [true, 'encDeck', true])
})

test('Winter Soldier: Red Room Programming, Hydra Hit Squad and High-Tech Armament', () => {
	const f = fight('winter_soldier', ['01088', '01020'])
	const cost = Math.max(...f.ids.map((u) => card(f.g.insts[u].code).cost ?? 0))
	assert.ok(cost > 0)
	const o = put(f.g, '54027', 'play', -1)
	const two = parse(card('54027')).abilities[0].steps.at(-1) as unknown as { options: { steps: never[] }[] }
	const a = settle(resolveSteps(f.g, two.options[1].steps, { area: 0, player: 0, src: o }))
	assert.deepEqual([a.insts[f.me].dmg, a.players[0].hand.length, a.insts[o].zone], [cost, 1, 'encDiscard'])

	const thug = encCard(f.g, '54031')
	f.g.areas[0].encDiscard.push(thug)
	const b = settle(resolveSteps(f.g, parse(card('54029')).abilities[0].steps, { area: 0, player: 0, src: f.me }))
	assert.equal(b.insts[thug].zone, 'engaged')

	const [arm] = stack(f.g, ['54030'])
	const c = settle(resolveSteps(f.g, [{ k: 'revealTop' }], { area: 0, player: 0, src: f.me }))
	assert.deepEqual([c.insts[arm].zone, c.insts[arm].host], ['attached', f.v])
	assert.equal(c.insts[f.me].dmg, stat(c, f.v, 'atk'))
})

test('Ms. Marvel: Teen Spirit finds one of her cards, Aamir swaps a card, Bruno keeps cards and gives them back', () => {
	const f = fight('ms_marvel', ['01088', '01089', '01090', '05003'], ['05006', '05007'])
	const g = f.g
	g.players[0].form = 'alter'
	g.insts[f.me].code = g.players[0].alter
	const pl = g.players[0]
	const [aamir, bruno] = f.ids.slice(4)
	const isHers = (u: number) => card(g.insts[u].code).st === 'ms_marvel'
	const first = pl.deck.findIndex(isHers)
	assert.ok(first >= 0)
	const want = pl.deck[first]
	const a = useAct(g, f.me, /teen spirit|discard cards/i)
	assert.deepEqual([a.insts[want].zone, a.players[0].discard.length - pl.discard.length], ['hand', first])

	// nothing in the discard pile: no card is drawn either
	const none = structuredClone(g)
	for (const u of none.players[0].discard.splice(0)) none.insts[u].zone = 'removed'
	assert.equal(settle(useAct(none, aamir, /aamir|discard pile/i)).players[0].hand.length, 4)
	const u = pl.deck[0]
	const b0 = structuredClone(none)
	b0.players[0].deck.shift()
	b0.players[0].discard.push(u)
	b0.insts[u].zone = 'discard'
	const b = settle(useAct(b0, aamir, /discard pile/i))
	assert.deepEqual([b.players[0].deck.at(-1), b.players[0].hand.length, b.players[0].discard.length], [u, 5, 0])

	let c = g
	for (const card of f.ids.slice(0, 4)) {
		c = answer(useAct(c, bruno, /attach 1 card/i), card)
		assert.deepEqual([c.insts[card].zone, c.insts[card].host], ['removed', bruno])
		c.insts[bruno].ex = false
	}
	assert.equal(c.players[0].hand.length, 0)
	c = useAct(c, bruno, /add up to 3/i)
	assert.equal(optionsOf(c).length, 4)
	const one = answer(answer(c, f.ids[3]), null)
	assert.deepEqual([one.players[0].hand, one.queue.length], [[f.ids[3]], 0])
	for (const x of [0, 1, 2]) c = answer(c, f.ids[x])
	assert.deepEqual([c.players[0].hand.length, c.queue.length, c.insts[f.ids[3]].host], [3, 0, bruno])
})

test("Ms. Marvel's nemesis: Generation Why? mills per ally and Persona, Harvest exhausts them, the Giant Robot can be switched off", () => {
	const f = fight('ms_marvel', ['01089'], ['05002', '05006', '05007', '05009'])
	const deck = f.g.players[0].deck.length
	assert.equal(settle(reveal(f.g, '05026').g).players[0].deck.length, deck - 3)

	f.g.insts[f.v].dmg = 5
	f.g.insts[f.ids[2]].ex = true
	const top = f.g.areas[0].encDeck[0]
	const a = settle(reveal(f.g, '05029').g)
	assert.deepEqual([a.insts[f.ids[3]].ex, a.insts[f.ids[1]].ex, a.insts[f.v].dmg, a.insts[top].zone], [true, false, 4, 'encDeck'])
	// a villain without damage: no surge as long as something was exhausted
	const well = structuredClone(f.g)
	well.insts[f.v].dmg = 0
	assert.equal(settle(reveal(well, '05029').g).insts[top].zone, 'encDeck')
	well.insts[f.ids[3]].ex = true
	assert.notEqual(settle(reveal(well, '05029').g).insts[top].zone, 'encDeck')

	const home = settle(reveal(f.g, '05025').g)
	assert.equal(home.queue.length, 0)
	const drop = parse(card('05025')).abilities[0].steps.at(-1) as unknown as { options: { steps: never[] }[] }
	const d = resolveSteps(f.g, drop.options[1].steps, { area: 0, player: 0, src: put(f.g, '05025', 'env', -1) })
	assert.deepEqual(optionsOf(d), [f.ids[2], f.ids[3]])

	const punch = (g: Game) => resolveSteps(g, [{ k: 'dmg', n: 3, to: 'that' }], { area: 0, player: 0, src: f.me, that: bot }).insts[bot].dmg
	const bot = put(f.g, '05028', 'engaged', -1)
	assert.equal(punch(f.g), 0)
	let r = useAct(f.g, bot, /mental/i)
	r = settle(r)
	assert.equal(punch(r), 3)
	r = settle(apply(r, { t: 'endTurn', player: 0 }))
	assert.equal(r.insts[bot].hush, undefined)
	assert.equal(punch(r), 0)
})

test("She-Hulk's nemesis: Titania hits as hard as she is healthy, Titania's Fury heals her when she can't attack; Legal Work", () => {
	const f = fight('she_hulk')
	const top = f.g.areas[0].encDeck[0]
	const t = put(f.g, '01162', 'engaged', -1)
	assert.equal(stat(f.g, t, 'atk'), 6)
	f.g.insts[t].dmg = 4
	assert.equal(stat(f.g, t, 'atk'), 2)
	put(f.g, '01163', 'attached', -1, t)
	assert.equal(stat(f.g, t, 'atk'), 5)
	const hit = settle(reveal(f.g, '01164').g)
	assert.deepEqual([hit.insts[f.me].dmg, hit.insts[t].dmg, hit.insts[top].zone], [5, 4, 'encDeck'])
	const stunned = structuredClone(f.g)
	stunned.insts[t].stun = 1
	const s = settle(reveal(stunned, '01164').g)
	assert.deepEqual([s.insts[f.me].dmg, s.insts[t].dmg], [0, 0])
	assert.notEqual(s.insts[top].zone, 'encDeck')
	const home = structuredClone(f.g)
	home.players[0].form = 'alter'
	home.insts[f.me].code = home.players[0].alter
	assert.equal(settle(reveal(home, '01164').g).insts[t].dmg, 0)

	const work = parse(card('01160')).abilities[0].steps.at(-1) as unknown as { options: { steps: never[] }[] }
	const w = settle(resolveSteps(f.g, work.options[1].steps, { area: 0, player: 0, src: put(f.g, '01160', 'env', -1) }))
	assert.equal(w.insts[f.main].ctr, f.g.insts[f.main].ctr + 1)
})

test('George Stacy: an event attached to him can be played as if in hand, three at most', () => {
	const f = fight('spider_man', ['01005', '01005', '01005', '01005', '01088', '01089', '01090'], ['27007'])
	const george = f.ids[7]
	let g = f.g
	for (const n of [0, 1, 2]) {
		g = answer(useAct(g, george, /attach 1 event/i), f.ids[n])
		g.insts[george].ex = false
	}
	assert.equal(useAct(g, george, /attach 1 event/i).queue.length, 0)
	const a = settle(playIt(g, f.ids[0], f.v))
	assert.deepEqual([a.insts[f.ids[0]].zone, a.insts[f.v].dmg > 0], ['discard', true])
})

/** Nick Fury in this suit, with this much threat on it */
function fury(suit: 'assault' | 'stealth', thr = 0, hand: string[] = [], play: string[] = []) {
	const f = fight('nick_fury', hand, play)
	const s = Object.values(f.g.insts).find((x) => /^50035/.test(x.code))!
	assert.deepEqual([s.zone, s.code], ['play', '50035a']) // Suit Up: he starts in Assault
	if (suit === 'stealth') s.code = '50035b'
	s.thr = thr
	return { ...f, s: s.uid }
}
const FUEL = ['01088', '01089', '01090', '01088', '01089', '01090']

test('Nick Fury: attacking breaks cover, and Assault turns threat into damage', () => {
	const f = fury('stealth', 5)
	let a = apply(f.g, { t: 'basic', player: 0, power: 'attack', target: f.v })
	assert.equal(a.insts[f.s].code, '50035a')
	assert.ok(atWindow(a))
	a = useCard(a, 'Assault')
	a = settle(answer(a, 2)) // 3 threat
	assert.deepEqual([a.insts[f.s].thr, a.insts[f.v].dmg], [2, 2 + 3])
	// Spray Fire: the extra damage goes to every enemy it hits
	const e = fury('assault', 1, ['50039', ...FUEL])
	const m = put(e.g, '50060', 'engaged', -1)
	let b = playIt(e.g, e.ids[0])
	while (!atWindow(b)) b = answer(b, 0)
	b = settle(useCard(b, 'Assault'))
	assert.deepEqual([b.insts[e.v].dmg, b.insts[m].dmg, b.insts[e.s].thr], [4, 4, 0])
})

test('Nick Fury: in Stealth enemies scheme instead and leave 1 threat on the suit, up to 6', () => {
	for (const [had, takes] of [[5, 1], [6, 0]]) {
		const f = fury('stealth', had)
		const before = f.g.insts[f.main].thr
		const a = settle(strike(f.g))
		const total = stat(f.g, f.v, 'sch')
		assert.equal(a.insts[f.me].dmg, 0)
		assert.deepEqual([a.insts[f.s].thr, a.insts[f.main].thr - before], [had + takes, total - takes])
	}
	const f = fury('assault', 0)
	assert.ok(settle(strike(f.g)).insts[f.me].dmg > 0)
})

test('Nick Fury: threat gathered by thwarts, Maria Hill, Covert Surveillance, Eyepatch Camera and Secret Agent', () => {
	const f = fury('assault', 0, ['50038', ...FUEL], ['50036', '50046'])
	f.g.insts[f.main].thr = 6
	const a = settle(apply(f.g, { t: 'basic', player: 0, power: 'thwart', target: f.main }))
	assert.deepEqual([a.insts[f.s].thr, a.insts[f.main].thr], [1, 4])
	const maria = f.ids[f.ids.length - 2]
	const b = settle(apply(f.g, { t: 'ally', player: 0, uid: maria, power: 'thwart', target: f.main }))
	assert.deepEqual([b.insts[f.s].thr, b.insts[f.main].thr], [2, 4])
	// Covert Surveillance: Stealth from Assault, or the threat when already there
	let c = playIt(f.g, f.ids[0], f.main)
	while (c.queue[0]?.kind === 'target') c = answer(c, f.main)
	assert.deepEqual(optionsOf(c), ['Change to Stealth suit form', 'No'])
	c = answer(c, 0)
	assert.deepEqual([c.insts[f.s].code, c.insts[f.s].thr], ['50035b', 0])
	f.g.insts[f.s].code = '50035b'
	let d = playIt(f.g, f.ids[0], f.main)
	while (d.queue[0]?.kind === 'target') d = answer(d, f.main)
	d = answer(d, 0)
	assert.deepEqual([d.insts[f.s].code, d.insts[f.s].thr, d.insts[f.main].thr], ['50035b', 2, 4])

	const e = fury('assault', 0, [], ['50043', '50046'])
	const had = (e.g.insts[e.main].thr = 2)
	let x = resolveSteps(e.g, [{ k: 'threat', n: 4, on: 'main' }], { area: 0, player: 0, src: e.v })
	assert.ok(atWindow(x))
	x = settle(useCard(x, 'Eyepatch'))
	// 3 of the 4 go on the suit; then Secret Agent moves 1 more
	assert.deepEqual([x.insts[e.s].thr, x.insts[e.main].thr, x.insts[e.ids[0]].zone], [4, had, 'discard'])
})

test("Nick Fury: spending the suit's threat: Watch, Flying Car, Intelligence Analysis; Concentrated Fire and Infiltrate", () => {
	const f = fury('assault', 3, ['50037', ...FUEL], ['50040', '50044', '50045'])
	const [car, watch] = f.ids.slice(-3)
	let a = useAct(f.g, watch, /mental/i)
	a = settle(answer(a, 1))
	assert.deepEqual([a.players[0].pool, a.insts[f.s].thr, a.insts[watch].ex], ['mm', 1, true])
	f.g.insts[f.me].ex = true
	a = settle(useAct(f.g, car, /ready/i))
	assert.deepEqual([a.insts[f.me].ex, a.insts[f.s].thr], [false, 2])
	const dry = structuredClone(f.g)
	dry.insts[f.s].thr = 0
	assert.ok(!actionsFor(dry, 0, car).some((o) => !o.why))
	let r = reveal(f.g, '01186').g
	assert.ok(atWindow(r))
	r = settle(useCard(r, 'Intelligence'))
	assert.deepEqual([r.insts[f.s].thr, r.insts[f.main].thr], [2, f.g.insts[f.main].thr])

	f.g.insts[f.s].thr = 0
	const m = put(f.g, '50062', 'engaged', -1)
	f.g.insts[m].code = '50060' // SCH 2
	f.g.insts[m].dmg = 3
	let c = playIt(f.g, f.ids[0], m)
	while (c.queue[0]?.kind === 'target') c = answer(c, m)
	assert.match(String(optionsOf(c)[0]), /printed SCH/)
	assert.equal(settle(answer(c, 0)).insts[f.s].thr, 2)
	assert.equal(settle(answer(c, 1)).insts[f.s].code, '50035b')

	const home = structuredClone(f.g)
	home.players[0].form = 'alter'
	home.insts[f.me].code = home.players[0].alter
	assert.equal(settle(useAct(home, f.me, /stealth/i)).insts[f.s].code, '50035b')
})

test("Nick Fury's obligation and nemesis: Discovered, Orion's many tough cards, Acquire Infinity Formula, Leviathan Soldier", () => {
	const f = fury('stealth', 2)
	const top = f.g.areas[0].encDeck[0]
	const a = reveal(f.g, '50059').g
	assert.equal(a.insts[f.s].code, '50035a')
	const hurt = settle(answer(a, 0))
	assert.deepEqual([hurt.insts[f.me].dmg, hurt.insts[f.s].thr, hurt.insts[top].zone], [2, 2, 'encDeck'])
	const lost = settle(answer(a, 1))
	assert.deepEqual([lost.insts[f.me].dmg, lost.insts[f.s].thr], [0, 0])
	f.g.insts[f.s].thr = 0
	assert.notEqual(settle(reveal(f.g, '50059').g).insts[top].zone, 'encDeck')

	const side = put(f.g, '50061', 'side', -1)
	f.g.insts[side].thr = 5
	const deal = (g: Game) => settle(resolveSteps(g, [{ k: 'dmg', n: 1, to: 'hero' }], { area: 0, player: 0, src: f.v }))
	const b = deal(f.g)
	const orion = Object.values(b.insts).find((x) => x.code === '50060')!
	assert.deepEqual([orion.zone, orion.tough], ['engaged', 1])
	const c = deal(deal(b))
	assert.equal(c.insts[orion.uid].tough, 3)
	// piercing takes them all
	const p = settle(resolveSteps(c, [{ k: 'dmg', n: 1, to: 'that', sure: true }], { area: 0, player: 0, src: f.me, that: orion.uid }))
	assert.deepEqual([p.insts[orion.uid].dmg, p.insts[orion.uid].tough], [1, 4])

	const s = put(f.g, '50062', 'engaged', -1)
	assert.equal(settle(act(f.g, s, 'scheme')).insts[f.me].dmg, 1)
})

/** the next prompts until nothing is waiting: windows by card name (or passed), targets by uid, anything else the first option */
const drive = (g: Game, use: string[] = [], targets: number[] = [], picks: number[] = []): Game => {
	let n = 0
	while (g.queue.length && n++ < 60) {
		const q = g.queue[0]
		if (q.kind === 'window') {
			const k = q.options.findIndex((o) => use.some((u) => o.label.includes(u)))
			if (k >= 0) use = use.filter((u) => !q.options[k].label.includes(u))
			g = answer(g, k >= 0 ? k : null)
		} else if (q.kind === 'target') g = answer(g, targets.length && q.options.includes(targets[0]) ? targets.shift()! : q.options[0])
		else if (q.kind === 'defend') g = answer(g, null)
		else if (q.kind === 'choose') g = answer(g, picks.shift() ?? 0)
		else g = answer(g, q.kind === 'searchPick' ? q.options[0] : 0)
	}
	return g
}

test('Gambit: Throw de Card adds damage to every hit, and gives Charged Card its keywords', () => {
	const f = fight('gambit', ['37006', '37007', ...FUEL])
	f.g.insts[f.me].ctr = 3
	const m = put(f.g, '01101', 'engaged', -1) // guard, 3 hit points
	f.g.insts[m].tough = 1
	// 3 counters: 4 + 3 = 7, through the tough status card, 4 over to the villain
	const hp = stat(f.g, m, 'hp')
	const a = drive(playIt(f.g, f.ids[0], m), ['Throw de Card', 'counter'], [m], [2])
	assert.deepEqual([a.insts[f.me].ctr, a.insts[m].zone, a.insts[f.v].dmg], [0, 'encDiscard', 7 - hp])
	// nothing removed: the tough status card stops it
	const b = drive(playIt(f.g, f.ids[0], m), [], [m])
	assert.deepEqual([b.insts[f.me].ctr, b.insts[m].tough, b.insts[m].dmg], [3, 0, 0])
	// Royal Flush: three hits of 0, each with the bonus; its own counter comes later
	const r = structuredClone(f.g)
	r.insts[m].zone = 'encDiscard'
	const c = drive(playIt(r, f.ids[1], f.v), ['counter'], [], [2])
	assert.deepEqual([c.insts[f.v].dmg, c.insts[f.me].ctr], [9, 1])
})

test('Gambit: Natural Agility adds DEF for each counter, for that attack only', () => {
	const f = fight('gambit', ['37008'])
	f.g.insts[f.me].ctr = 2
	const def = stat(f.g, f.me, 'def')
	let a = until(strike(f.g), 'defend')
	a = answer(a, f.me)
	assert.ok(atWindow(a))
	a = useCard(a, 'Play Natural')
	while (a.queue.length) a = answer(a, a.queue[0].kind === 'window' ? null : 0)
	assert.equal(a.insts[f.me].ctr, 3)
	assert.ok(a.log.some((l) => l.t.includes(`DEF ${def + 3}`)))
	assert.equal(stat(a, f.me, 'def'), def)
})

test('Remy LeBeau: discards one of the top two encounter cards and removes its boost icons in threat; The Thieves Guild follows', () => {
	const f = fight('gambit', [], ['37003'])
	f.g.players[0].form = 'alter'
	f.g.insts[f.me].code = f.g.players[0].alter
	const [x, y] = f.g.areas[0].encDeck
	f.g.insts[x].code = '01101'
	f.g.insts[y].code = '37027' // 3 boost icons
	f.g.insts[f.main].thr = 4
	let a = useAct(f.g, f.me, /top 2 cards/i)
	assert.deepEqual(optionsOf(a), [x, y])
	a = answer(a, y)
	while (a.queue[0]?.kind === 'target') a = answer(a, f.main)
	assert.deepEqual([a.insts[y].zone, a.areas[0].encDeck[0], a.insts[f.main].thr], ['encDiscard', x, 1])
	assert.ok(atWindow(a))
	const had = a.players[0].hand.length
	a = drive(useCard(a, 'The Thieves Guild'), [], [f.main])
	assert.deepEqual([a.insts[f.main].thr, a.players[0].hand.length], [0, had + 1])
})

test('Assassination Attempt: assassins attack even in alter-ego form; with none in play one is found', () => {
	const f = fight('gambit')
	f.g.players[0].form = 'alter'
	f.g.insts[f.me].code = f.g.players[0].alter
	const m = put(f.g, '37028', 'engaged', -1)
	assert.equal(settle(reveal(f.g, '37029').g).insts[f.me].dmg, 2)
	const none = structuredClone(f.g)
	none.insts[m].zone = 'encDiscard'
	none.areas[0].encDiscard.push(m)
	assert.equal(settle(reveal(none, '37029').g).insts[m].zone, 'engaged')
})

const touchedIn = (g: Game) => Object.values(g.insts).find((x) => x.code === '38002')!
test('Rogue: Touched starts set aside, gives traits for the round and comes back each round and in alter-ego form', () => {
	const g0 = ready(game('rhino', ['rogue']))
	assert.equal(touchedIn(g0).zone, 'setAside')
	assert.ok(!g0.players[0].deck.includes(touchedIn(g0).uid) && !g0.players[0].hand.includes(touchedIn(g0).uid))
	const f = fight('rogue', [], ['38003', '38004'])
	let a = useAct(f.g, f.me, /Attach Touched/i)
	assert.ok(!optionsOf(a).includes(f.me))
	a = drive(a, [], [f.ids[0]])
	assert.equal(touchedIn(a).host, f.ids[0])
	assert.ok(hasTrait(a, 0, 'aerial'))
	assert.equal(stat(a, f.me, 'thw'), stat(f.g, f.me, 'thw') + 1)
	const b = drive(useAct(f.g, f.me, /Attach Touched/i), [], [f.v])
	assert.equal(kw(b, f.me, 'retaliate'), 1)
	assert.ok(hasTrait(b, 0, 'brute')) // Rhino's
	assert.equal(stat(b, f.me, 'atk'), stat(f.g, f.me, 'atk') + 1)
	const home = settle(apply(b, { t: 'tool', player: 0, uid: f.me, op: 'ready' }))
	home.players[0].flippedThisRound = false
	assert.equal(touchedIn(settle(apply(home, { t: 'flip', player: 0 }))).zone, 'setAside')
	const next = settle(apply(b, { t: 'endTurn', player: 0 }))
	assert.deepEqual([next.round, touchedIn(next).zone, hasTrait(next, 0, 'brute')], [b.round + 1, 'setAside', false])
})

test("Rogue's events: Goin' Rogue, Southern Cross, Energy Transfer, Bulletproof Belle, Superpower Adaptation", () => {
	const f = fight('rogue', ['38005', '38006', '38007', '38008', '38009', ...FUEL], ['38003'])
	const on = (host?: number): Game => {
		const x = structuredClone(f.g)
		if (host !== undefined) Object.assign(touchedIn(x), { zone: 'play', ctrl: 0, host })
		x.insts[f.main].thr = 6
		return x
	}
	const ally = f.ids[f.ids.length - 1]
	assert.equal(settle(playIt(on(), f.ids[0], f.main)).insts[f.main].thr, 3)
	assert.equal(settle(playIt(on(ally), f.ids[0], f.main)).insts[f.main].thr, 1)
	const c = settle(playIt(on(f.v), f.ids[0], f.main))
	assert.deepEqual([c.insts[f.main].thr, c.insts[f.v].conf], [3, 1])
	assert.equal(settle(playIt(on(ally), f.ids[1], f.v)).insts[f.v].dmg, 8)
	const s = settle(playIt(on(f.v), f.ids[1], f.v))
	assert.deepEqual([s.insts[f.v].dmg, s.insts[f.v].stun], [6, 1])

	const t = on()
	t.insts[f.me].dmg = 5
	t.insts[f.me].ex = true
	const e = drive(playIt(t, f.ids[2]), [], [f.v])
	assert.deepEqual([e.insts[f.v].dmg, e.insts[f.me].dmg, e.insts[f.me].ex, touchedIn(e).host, hasTrait(e, 0, 'brute')], [2, 3, false, f.v, true])

	assert.ok(!atWindow(strike(on(ally))))
	let b = strike(on(f.v))
	assert.ok(atWindow(b))
	b = settle(useCard(b, 'Play Bulletproof'))
	assert.deepEqual([b.insts[f.me].dmg, b.insts[f.me].tough], [0, 1])

	// the ally is identity-specific: only those events, and not the card itself
	const d = on(ally)
	assert.match(playProblem(d, 0, f.ids[4])!, /can't pay/)
	const [own, other] = [f.ids[0], put(d, '01054', 'hand')]
	for (const u of [own, other]) {
		d.players[0].hand = d.players[0].hand.filter((q) => q !== u)
		d.players[0].discard.push(u)
		d.insts[u].zone = 'discard'
	}
	const got = settle(playIt(d, f.ids[4]))
	assert.deepEqual([got.insts[own].zone, got.insts[other].zone, got.insts[f.ids[4]].zone], ['hand', 'discard', 'discard'])
	const foe = on(f.v)
	assert.notEqual(playProblem(foe, 0, f.ids[4]), null)
})

test("Superpower Adaptation: a teammate's event is played from your hand and goes back to its owner", () => {
	const { g } = attacked('rogue', ['38009'])
	const two = ready(game('rhino', ['rogue', 'spider_man']))
	assert.ok(g)
	two.players[0].form = 'hero'
	two.insts[two.players[0].ident].code = two.players[0].hero
	Object.assign(touchedIn(two), { zone: 'play', ctrl: 0, host: two.players[1].ident })
	const kick = Object.values(two.insts).find((x) => x.owner === 1 && x.code === '01005')!
	for (const z of ['deck', 'hand'] as const) two.players[1][z] = two.players[1][z].filter((u) => u !== kick.uid)
	two.players[1].discard = [kick.uid]
	kick.zone = 'discard'
	const src = put(two, '38009', 'hand')
	const a = settle(playIt(two, src))
	assert.ok(a.players[0].hand.includes(kick.uid) && !a.players[1].discard.includes(kick.uid))
	a.players[0].pool = 'wwwwww'
	const b = settle(playIt(a, kick.uid, a.areas[0].villain))
	assert.equal(b.insts[b.areas[0].villain].dmg, 8)
	assert.deepEqual([b.players[1].discard, b.insts[kick.uid].owner], [[kick.uid], 1])
})

test('Rogue: Deadly Touch looks at Touched, and Misled hides in your deck until it is drawn', () => {
	const f = fight('rogue', [], ['38003'])
	const before = f.g.insts[f.main].thr
	assert.equal(settle(reveal(f.g, '38024').g).insts[f.main].thr, before + 2)
	const t = structuredClone(f.g)
	Object.assign(touchedIn(t), { zone: 'play', ctrl: 0, host: f.ids[0] })
	const hit = settle(reveal(t, '38024').g)
	assert.deepEqual([hit.insts[f.ids[0]].dmg, hit.insts[f.main].thr], [2, before])

	const m = reveal(f.g, '38027')
	const u = m.u
	const a = settle(m.g)
	assert.ok(a.players[0].deck.includes(u))
	a.players[0].deck = [u, ...a.players[0].deck.filter((x) => x !== u)]
	const thr = a.insts[f.main].thr
	const b = settle(resolveSteps(a, [{ k: 'draw', n: 1 }], { area: 0, player: 0, src: f.me }))
	assert.deepEqual([b.insts[u].zone, b.insts[f.main].thr], ['hand', thr + 2])
	assert.match(playProblem(b, 0, u)!, /encounter card/)
	discard(b, u)
	assert.deepEqual([b.insts[u].zone, b.insts[u].owner, b.areas[0].encDiscard.includes(u), b.players[0].hand.includes(u)], ['encDiscard', -1, true, false])
	// Mystique brings one from the set-aside nemesis set
	const q = settle(reveal(f.g, '38025').g)
	assert.equal(q.players[0].deck.filter((x) => q.insts[x].code === '38027').length, 1)
})

test('Magneto: Magnetic Pull, his Armor for the whole round, the Cape, and Old Grievances', () => {
	const f = fight('magneto', [], ['49004', '49005', '49027'])
	const pl = f.g.players[0]
	const [x, y, z] = pl.deck
	f.g.insts[x].code = '01089' // mental
	f.g.insts[y].code = '01088' // energy
	f.g.insts[z].code = '49011' // Master of Magnetism
	f.g.insts[f.me].ex = true
	f.g.insts[f.ids[2]].owner = -1
	const st = (g: Game) => (['thw', 'atk', 'def'] as const).map((s) => stat(g, f.me, s))
	const was = st(f.g)
	const a = drive(useAct(f.g, f.me, /until a/i), ['Armor', 'Cape', 'ready', '+1'])
	assert.deepEqual([a.insts[z].zone, a.insts[x].zone, a.insts[y].zone], ['hand', 'discard', 'discard'])
	assert.equal(a.insts[f.me].dmg, 3)
	assert.equal(a.insts[f.me].ex, false)
	const phys = (card('49011').res ?? '').includes('p') ? 1 : 0
	assert.deepEqual(st(a), [was[0] + 1, was[1] + phys, was[2] + 1])
	// still there in the villain phase, gone next round
	let b = apply(a, { t: 'endTurn', player: 0 })
	while (b.queue[0] && b.queue[0].kind !== 'defend') b = answer(b, null)
	assert.equal(stat(b, f.me, 'def'), was[2] + 1)
	b = settle(b)
	assert.equal(stat(b, f.me, 'def'), was[2])
})

test('Magneto: Survivor, Asteroid M, Metal Shards, Magnetic Missile and Electromagnetic Blast', () => {
	const f = fight('magneto', ['49009', '49010', '49008', ...FUEL], ['49002'])
	const m = put(f.g, '01101', 'engaged', -1)
	const s = settle(playIt(f.g, f.ids[0], m))
	assert.deepEqual([s.insts[m].zone, s.insts[f.me].tough], ['encDiscard', 1])
	assert.match(playProblem(f.g, 0, f.ids[1])!, /can't pay/)
	const w = structuredClone(f.g)
	const wrap = put(w, '49007', 'play', 0, m)
	const k = settle(playIt(w, f.ids[1], f.v))
	assert.deepEqual([k.insts[m].zone, k.insts[wrap].zone, k.insts[f.v].dmg, k.insts[f.v].stun], ['encDiscard', 'discard', 5, 1])

	const e = structuredClone(f.g)
	e.insts[m].zone = 'encDiscard'
	const horn = put(e, '01099', 'attached', -1, f.v) // Hero Action on it?
	e.insts[horn].code = '02019'
	e.insts[f.main].thr = 3
	let q = playIt(e, f.ids[2], f.main)
	while (q.queue[0]?.kind === 'target') q = answer(q, f.main)
	assert.equal(q.queue[0]?.kind, 'choose')
	assert.equal(settle(answer(q, 0)).insts[horn].zone, 'encDiscard')
	e.insts[f.main].thr = 4
	assert.equal(settle(playIt(e, f.ids[2], f.main)).insts[horn].zone, 'attached')

	const h = structuredClone(f.g)
	const pile = h.players[0].deck.splice(0, 4)
	for (const u of pile) h.insts[u].zone = 'discard'
	h.players[0].discard = pile
	h.insts[pile[1]].code = '49009'
	h.insts[pile[0]].code = '49009'
	h.insts[f.me].dmg = 2
	h.players[0].flippedThisRound = false
	const back = drive(apply(h, { t: 'flip', player: 0 }), ['top 3 cards'])
	assert.deepEqual(back.players[0].discard, [pile[0]])
	const no = settle(apply(h, { t: 'flip', player: 0 }))
	assert.equal(no.players[0].discard.length, 4)
	const ast = settle(useAct(no, f.ids[f.ids.length - 1], /topmost/i))
	assert.deepEqual([ast.insts[pile[1]].zone, ast.insts[pile[0]].zone, ast.insts[f.me].dmg], ['deck', 'discard', 1])
})

test("Magneto's nemesis: Martyr for Mutants, and Angry Acolyte with and without Acolytes", () => {
	const f = fight('magneto')
	const ps = f.g.players[0]
	const side = put(f.g, '49029', 'side', -1)
	f.g.insts[side].thr = 1
	const n = ps.deck.length
	const a = settle(cause(f.g, [{ k: 'thwart', n: 1, from: 'that' }], f.me).queue.length ? f.g : resolveSteps(f.g, [{ k: 'aimAt', uid: side }, { k: 'thwart', n: 1, from: 'that' }], { area: 0, player: 0, src: f.me }))
	assert.equal(a.players[0].deck.length, n - 9)
	const m = put(f.g, '49031', 'engaged', -1)
	assert.equal(settle(reveal(f.g, '49032').g).insts[f.me].dmg, 2)
	const none = structuredClone(f.g)
	none.insts[m].zone = 'removed'
	const third = none.areas[0].encDeck[2]
	none.insts[third].code = '49031'
	const b = settle(reveal(none, '49032').g)
	assert.deepEqual([b.insts[third].zone, b.areas[0].encDiscard.length >= 2, b.areas[0].encDeck.length > 0], ['engaged', true, true])
})

const bamf = (g: Game, host: number) => put(g, '48006', 'play', 0, host)
test('Nightcrawler: Bamf! defends without exhausting, and Tally Ho! brings it back', () => {
	const f = fight('nightcrawler', ['48011', '01088'])
	const u = bamf(f.g, f.v)
	let a = strike(f.g)
	assert.ok(atWindow(a))
	a = useCard(a, 'Bamf!')
	assert.ok(atWindow(a))
	const b = settle(a)
	assert.deepEqual([b.insts[u].zone, b.insts[f.me].ex, b.insts[f.v].dmg], ['discard', false, 0])
	const c = settle(useCard(a, 'Play Tally'))
	assert.deepEqual([c.insts[u].zone, c.insts[f.v].dmg], ['hand', 3])
	assert.ok(c.insts[f.me].dmg < settle(strike(fight('nightcrawler').g)).insts[f.me].dmg)
})

test("Nightcrawler's cards: Daytripper, 'Port and Punch, Teleport Drop, Scout Ahead", () => {
	const f = fight('nightcrawler', ['48002', '48007', '48008', '48009', '48006', ...FUEL])
	const m = put(f.g, '37026', 'engaged', -1)
	const d = structuredClone(f.g)
	bamf(d, f.v)
	const day = drive(playIt(d, f.ids[0]), ['Daytripper'], [m])
	const [on] = Object.values(day.insts).filter((x) => x.code === '48006' && x.host === m)
	assert.ok(on && on.zone === 'play' && !day.players[0].deck.includes(on.uid))
	assert.deepEqual([day.insts[m].dmg, day.insts[f.v].dmg], [1, 1]) // 1 Bamf! per enemy

	const free = drive(playIt(f.g, f.ids[0]), ['Daytripper'], [f.v])
	assert.deepEqual([free.insts[m].dmg + free.insts[m].tough, free.insts[f.v].dmg], [f.g.insts[m].tough, 1])

	const p = structuredClone(f.g)
	bamf(p, m)
	assert.deepEqual([settle(playIt(p, f.ids[1], f.v)).insts[f.v].dmg, settle(playIt(p, f.ids[1], f.v)).insts[m].dmg], [3, 3])
	assert.match(playProblem(f.g, 0, f.ids[2])!, /can't pay/)
	p.insts[m].zone = 'encDiscard'
	const t = structuredClone(f.g)
	const u = bamf(t, f.v)
	const k = settle(playIt(t, f.ids[2], f.v))
	assert.deepEqual([k.insts[u].zone, k.insts[f.v].dmg, k.insts[f.v].stun], ['discard', 8, 1])
	// a guard protects the villain
	t.insts[m].code = '01101'
	assert.match(playProblem(t, 0, f.ids[2])!, /can't pay/)

	const s = structuredClone(f.g)
	s.insts[f.main].thr = 5
	const side = put(s, '01108', 'side', -1)
	s.insts[side].code = '49029'
	s.insts[side].thr = 5
	let a = playIt(s, f.ids[3], f.main)
	while (a.queue[0]?.kind === 'target') a = answer(a, f.main)
	assert.equal(optionsOf(a).length, 2)
	const yep = settle(answer(a, 0))
	assert.deepEqual([yep.insts[f.main].thr, yep.insts[side].thr, yep.insts[f.ids[4]].zone], [2, 2, 'discard'])
	const nope = settle(answer(a, 1))
	assert.deepEqual([nope.insts[side].thr, nope.insts[f.ids[4]].zone], [5, 'hand'])
})

test("Nightcrawler's nemesis: Azazel is dealt facedown or found and revealed; Crisis of Faith", () => {
	const f = fight('nightcrawler', ['48007', '48011', '01088'])
	const az = (g: Game) => Object.values(g.insts).find((x) => x.code === '48027')!
	const own = Object.values(f.g.insts).find((x) => x.code === '48027')
	assert.ok(own && own.zone === 'setAside')
	// boost card: he waits facedown in front of Kurt instead of being discarded
	const b = structuredClone(f.g)
	b.areas[0].encDeck.unshift(own.uid)
	b.insts[own.uid].zone = 'encDeck'
	const a = settle(strike(b))
	assert.deepEqual([az(a).zone, az(a).ctrl], ['dealt', 0])
	const hero = settle(reveal(f.g, '48030').g)
	assert.deepEqual([az(hero).zone, hero.insts[f.me].dmg], ['engaged', 3]) // quickstrike
	const home = structuredClone(f.g)
	home.players[0].form = 'alter'
	home.insts[f.me].code = home.players[0].alter
	const thr = home.insts[f.main].thr
	const c = settle(reveal(home, '48030').g)
	assert.deepEqual([az(c).zone, c.insts[f.main].thr], ['engaged', thr + 2])
	const o = reveal(home, '48026').g
	const lost = settle(answer(o, 1))
	assert.deepEqual(f.ids.map((u) => lost.insts[u].zone), ['discard', 'discard', 'hand'])
})

/** alter-ego form without the form change of the turn */
const atHome = (g: Game): Game => {
	const x = structuredClone(g)
	x.players[0].form = 'alter'
	x.insts[x.players[0].ident].code = x.players[0].alter
	return x
}
const toDiscard = (g: Game, u: number) => {
	for (const z of ['hand', 'deck'] as const) g.players[0][z] = g.players[0][z].filter((q) => q !== u)
	g.insts[u].zone = 'discard'
	g.players[0].discard.push(u)
}

test('Ghost-Spider: responses held by George Stacy are offered at their moment; one of a kind per basic power', () => {
	const f = fight('ghost_spider', ['27002', '27002', '27004', ...FUEL, ...FUEL], ['27007'])
	const george = f.ids[f.ids.length - 1]
	const kick = f.ids[0]
	f.g.players[0].hand = f.g.players[0].hand.filter((u) => u !== kick)
	Object.assign(f.g.insts[kick], { zone: 'removed', host: george })
	f.g.insts[f.main].thr = 5
	let a = apply(f.g, { t: 'basic', player: 0, power: 'attack', target: f.v })
	assert.equal(optionsOf(a).length, 3)
	const k = (optionsOf(a) as { uid: number }[]).findIndex((o) => o.uid === kick)
	a = answer(a, k)
	while (a.queue[0]?.kind === 'target') a = answer(a, f.v)
	assert.deepEqual([a.insts[kick].zone, a.insts[f.v].dmg, a.insts[f.me].ex], ['discard', 2 + 6, false]) // Dizzying Reflexes
	// the second Ghost Kick waits for another basic power; Phantom Flip doesn't
	assert.deepEqual((optionsOf(a) as { uid: number }[]).map((o) => o.uid), [f.ids[2]])
	assert.equal(settle(answer(a, 0)).insts[f.main].thr, 0)
	// left play: they can't be played any more
	const gone = structuredClone(f.g)
	discard(gone, george)
	assert.equal(optionsOf(apply(gone, { t: 'basic', player: 0, power: 'attack', target: f.v })).length, 2)
})

test('Gwen Stacy: her action, Parental Guidance and Ticket to the Multiverse', () => {
	const f = fight('ghost_spider', ['27003', '27002', '01088'], ['27007', '27008', '27009'])
	const [guide, kick, , george, ticket, bracelet] = f.ids
	const h = atHome(f.g)
	h.insts[george].ex = true
	assert.equal(settle(useAct(h, f.me, /George Stacy/i)).insts[george].ex, false)
	// from the discard pile too, and never the event itself
	toDiscard(h, kick)
	const a = settle(playIt(h, guide))
	assert.deepEqual([a.insts[kick].zone, a.insts[kick].host, a.insts[guide].zone], ['removed', george, 'discard'])
	const none = structuredClone(h)
	discard(none, george)
	const got = settle(playIt(none, guide))
	assert.equal(got.insts[Object.values(got.insts).find((x) => x.code === '27007' && x.zone === 'hand')!.uid].zone, 'hand')

	const t = structuredClone(f.g)
	toDiscard(t, kick)
	for (const u of [f.me, george, bracelet]) t.insts[u].ex = true
	const b = settle(useAct(t, ticket, /remove ticket/i))
	assert.deepEqual([b.insts[ticket].zone, b.players[0].discard.length, b.players[0].hand.length], ['removed', 0, handSize(b, 0)])
	assert.deepEqual([f.me, george, bracelet].map((u) => b.insts[u].ex), [false, false, false])
	assert.equal(Object.values(b.insts).filter((x) => x.zone === 'dealt').length, 0)
})

test("Ghost-Spider's obligation and nemesis: Worried Father, In Cold Blood, Experimental Injection, Pirouette and Punch", () => {
	const f = fight('ghost_spider', ['27005', '27006', ...FUEL, ...FUEL], ['27007'])
	const george = f.ids[f.ids.length - 1]
	const r = reveal(atHome(f.g), '27025')
	let a = settle(r.g)
	assert.equal(a.insts[r.u].zone, 'play')
	const kept = Object.values(a.insts).find((x) => x.host === r.u)!
	assert.equal(kept.code, '27007')
	a = settle(useAct(a, r.u, /George Stacy/i))
	assert.deepEqual([a.insts[kept.uid].zone, a.insts[r.u].zone, a.insts[f.me].ex], ['hand', 'removed', true])
	assert.ok(george)

	// Web Binding would stop a normal attack, not this one
	const m = put(f.g, '27027', 'engaged', -1)
	assert.ok(atWindow(act(f.g, m)))
	let b = reveal(f.g, '27029').g
	while (b.queue[0]?.kind === 'window') b = answer(b, null) // Pirouette and Punch, before the attack
	assert.equal(b.queue[0]?.kind, 'defend')
	b = settle(b)
	assert.equal(b.insts[f.me].dmg, 3)

	const bare = structuredClone(f.g)
	bare.insts[m].zone = 'encDiscard'
	const top = bare.areas[0].encDeck[0]
	bare.players[0].hand = []
	const inj = reveal(bare, '27028')
	const c = settle(inj.g)
	assert.deepEqual([c.insts[inj.u].zone, c.insts[top].zone === 'encDeck'], ['encDiscard', false])
	const p = settle(useCard(reveal(f.g, '01186').g, 'Play Pirouette'))
	assert.equal(p.insts[f.v].dmg, 1 + (card('01186').boost ?? 0))
	assert.equal(p.insts[f.main].thr, f.g.insts[f.main].thr)
})

test('Quicksilver: Double Time, Speed Cyclone, Superpowered Siblings, Serval Industries, Need for Speed', () => {
	const f = fight('qsv', ['14004', '14006', ...FUEL], ['14007'])
	f.g.insts[f.main].thr = 5
	let a = playIt(f.g, f.ids[0], f.v)
	a = answer(a, 0)
	a = answer(a, 1)
	while (a.queue[0]?.kind === 'target') a = answer(a, f.main)
	assert.deepEqual([a.insts[f.v].dmg, a.insts[f.main].thr], [2, 3])
	assert.equal(settle(answer(playIt(f.g, f.ids[0]), 0)).insts[f.v].dmg, 4)

	const ms = ['01101', '01101'].map((c) => put(f.g, c, 'engaged', -1))
	const c = playIt(f.g, f.ids[1])
	assert.deepEqual(optionsOf(c), ['1', '2', '3']) // three enemies
	let d = answer(c, 1)
	d = answer(d, ms[0])
	d = settle(answer(d, f.v))
	assert.deepEqual([d.insts[ms[0]].stun, d.insts[f.v].stun, d.insts[ms[1]].stun, d.players[0].hand.length], [1, 1, 0, f.g.players[0].hand.length - 2]) // one double resource pays for two
	const broke = structuredClone(f.g)
	broke.players[0].hand = [f.ids[1]]
	assert.notEqual(playProblem(broke, 0, f.ids[1]), null)

	const home = atHome(f.g)
	const n = home.players[0].hand.length
	assert.equal(drive(useAct(home, f.me, /discard 2/i)).players[0].hand.length, n)
	const twins = structuredClone(home)
	put(twins, '14002', 'play')
	assert.equal(drive(useAct(twins, f.me, /discard 2/i)).players[0].hand.length, n + 1)
	toDiscard(home, f.ids[0])
	toDiscard(home, f.ids[1])
	const s = settle(useAct(home, f.ids[f.ids.length - 1], /shuffle 2/i))
	assert.deepEqual([s.insts[f.ids[0]].zone, s.insts[f.ids[1]].zone], ['deck', 'deck'])

	// taken in the villain phase: exhausted for the whole next turn, ready again when it ends
	const o = answer(reveal(home, '14024').g, 1)
	const t = settle(o)
	assert.deepEqual([t.insts[f.me].ex, t.players[0].tired], [true, 2])
	const e = settle(resolveSteps(t, [{ k: 'ready', who: 'hero' }], { area: 0, player: 0, src: f.me }))
	assert.equal(e.insts[f.me].ex, true)
	t.insts[f.main].thr = 0 // (or the villain wins first)
	const next = settle(apply(t, { t: 'endTurn', player: 0 }))
	next.insts[f.main].thr = 0
	assert.deepEqual([next.insts[f.me].ex, next.players[0].tired], [true, 1])
	assert.ok(!settle(apply(next, { t: 'endTurn', player: 0 })).players[0].tired)
	assert.equal(kw(reveal(f.g, '14026').g, reveal(f.g, '14026').u, 'incite'), 2)
})

test('Nebula: Combat Protocols, Lethal Intent, Wide Stance, Combat Ready, Gamora', () => {
	const T = { cut: '22004', evade: '22005', tough: '22006', gun: '22007', wide: '22008' }
	const f = fight('nebu', ['22010', '01088', '01088'], [T.gun, T.tough, T.cut])
	const tech = f.ids.slice(3)
	f.g.insts[f.main].thr = 5
	f.g.insts[f.v].tough = 0
	assert.equal(stat(f.g, f.me, 'atk'), 3) // Unyielding Persistence
	// Combat Protocols: each in the order you choose, then all of them are discarded
	const nebula = parse(card('22001a')).abilities[0].steps
	let a = resolveSteps(f.g, nebula, { area: 0, player: 0, src: f.me })
	assert.deepEqual(optionsOf(a), tech)
	a = answer(a, tech[0])
	while (a.queue[0]) a = answer(a, (optionsOf(a) as number[]).includes(tech[1]) ? tech[1] : (optionsOf(a) as number[]).includes(f.v) ? f.v : (optionsOf(a)[0] as number))
	assert.deepEqual([a.insts[f.v].dmg, a.insts[f.me].tough, a.insts[f.main].thr], [4, 1, 2])
	assert.deepEqual(tech.map((u) => a.insts[u].zone), ['discard', 'discard', 'discard'])
	// it fires by itself when her turn begins
	const eve = structuredClone(f.g)
	eve.insts[f.main].thr = 0
	const turn = settle(apply(eve, { t: 'endTurn', player: 0 }))
	assert.deepEqual(tech.map((u) => turn.insts[u].zone), ['discard', 'discard', 'discard'])
	// Lethal Intent: X = 2 of the 3, and they stay
	let l = playIt(f.g, f.ids[0])
	assert.deepEqual(optionsOf(l), ['1', '2', '3'])
	l = answer(l, 1)
	assert.deepEqual(optionsOf(l), tech)
	l = answer(l, tech[1])
	assert.equal(l.insts[f.me].tough, 1)
	l = settle(answer(l, tech[2]))
	assert.deepEqual([l.insts[f.main].thr, l.insts[f.v].dmg, l.insts[tech[0]].zone], [2, 0, 'play'])
	// Wide Stance: discard 1 of 3, the others back in the order you say
	const w = structuredClone(f.g)
	const wide = put(w, T.wide, 'play')
	const top = w.areas[0].encDeck.slice(0, 3)
	let b = resolveSteps(w, parse(card(T.wide)).abilities[0].steps, { area: 0, player: 0, src: wide })
	b = answer(answer(b, top[1]), top[2])
	assert.deepEqual([b.insts[top[1]].zone, b.areas[0].encDeck.slice(0, 2)], ['encDiscard', [top[2], top[0]]])
	// Combat Ready, both halves
	const home = atHome(f.g)
	for (const u of [...home.players[0].deck]) if (/Technique/.test(card(home.insts[u].code).tr ?? '')) home.insts[u].code = '01088'
	const ready1 = put(home, '22009', 'hand')
	toDiscard(home, tech[0])
	toDiscard(home, tech[1])
	const c = playIt(home, ready1)
	assert.match(String(optionsOf(c)[1]), /^Discard cards from the top of your deck/)
	const s = settle(answer(c, 0))
	assert.deepEqual([s.insts[tech[0]].zone, s.insts[tech[1]].zone], ['deck', 'deck'])
	home.insts[home.players[0].deck[1]].code = T.tough
	const u = home.players[0].deck[1]
	const d = settle(answer(playIt(home, ready1), 1))
	assert.deepEqual([d.insts[u].zone, d.insts[f.me].tough], ['play', 1])
	// Evasive Maneuvering; Gamora resolves one
	const e = structuredClone(f.g)
	for (const x of tech) e.insts[x].zone = 'removed'
	put(e, T.evade, 'play')
	const gam = put(e, '22002', 'hand')
	for (let k = 0; k < 3; k++) put(e, '01088', 'hand')
	let o = playIt(e, gam)
	while (o.queue[0]?.kind === 'window') o = answer(o, 0)
	assert.deepEqual(optionsOf(o), ['Stun an enemy', 'Confuse an enemy'])
	assert.equal(settle(answer(o, 1)).insts[f.v].conf, 1)
})

test('Nebula: Inferiority Complex and Old Rivals', () => {
	const f = fight('nebu', [], ['22007', '22006', '22004'])
	const bad = answer(noFlip(reveal(f.g, '22027').g), 1)
	assert.equal(optionsOf(bad).length, 3)
	assert.equal(f.ids.filter((u) => settle(bad).insts[u].zone === 'discard').length, 2)
	// the Gamora ally attacks without exhausting
	const g = structuredClone(f.g)
	const gam = put(g, '22002', 'play')
	const r = settle(reveal(g, '22031').g)
	assert.deepEqual([r.insts[f.me].dmg, r.insts[gam].ex], [2, false])
	const r2 = reveal(g, '22031').g
	assert.equal(r2.queue[0]?.kind, 'defend')
	// nobody there: surge
	const top = f.g.areas[0].encDeck[0]
	const s = settle(reveal(f.g, '22031').g)
	assert.notEqual(s.insts[top].zone, 'encDeck')
	assert.equal(settle(r2).insts[g.areas[0].encDeck[0]].zone, 'encDeck')
})

test('War Machine: ammo counters come, move and go', () => {
	const f = fight('warm', [], ['23003', '23007', '23005'])
	const [bunker, cannon, gun] = f.ids
	f.g.insts[f.v].tough = 0
	assert.equal(f.g.insts[f.me].ctr, 5)
	f.g.insts[bunker].ctr = 2
	const m = settle(useAct(f.g, bunker, /move each ammo/i))
	assert.deepEqual([m.insts[bunker].ctr, m.insts[f.me].ctr], [0, 7])
	const a = drive(useAct(f.g, cannon, /deal 1 damage/i), [], [f.v])
	assert.deepEqual([a.insts[f.v].dmg, a.insts[f.me].ctr, a.insts[cannon].ex], [1, 4, false])
	const dry = structuredClone(f.g)
	dry.insts[f.me].ctr = 0
	const b = drive(useAct(dry, cannon, /deal 1 damage/i), [], [f.v])
	assert.deepEqual([b.insts[f.v].dmg, b.insts[cannon].ex], [1, true])
	const r = settle(useAct(f.g, gun, /generate/i))
	assert.deepEqual([r.players[0].pool, r.insts[f.me].ctr], ['w', 6])
	// home again: they are gone
	f.g.players[0].flippedThisRound = false
	assert.equal(settle(apply(f.g, { t: 'flip', player: 0 })).insts[f.me].ctr, 0)
	// Equipment Malfunction: surge with 2 or fewer
	const top = f.g.areas[0].encDeck[0]
	const many = answer(noFlip(reveal(f.g, '23028').g), 1)
	const few = answer(noFlip(reveal({ ...f.g, insts: { ...f.g.insts, [f.me]: { ...f.g.insts[f.me], ctr: 2 } } }, '23028').g), 1)
	assert.deepEqual([settle(many).insts[f.me].ctr, settle(many).insts[top].zone, settle(few).insts[top].zone === 'encDeck'], [0, 'encDeck', false])
})

test('Valkyrie: Death-Glow is played from set aside, comes back and readies her', () => {
	const f = fight('valk', ['01088'], ['25004', '25008', '25005', '25006'])
	const glow = Object.values(f.g.insts).find((x) => x.code === '25002')!
	assert.equal(glow.zone, 'setAside')
	const m = put(f.g, '01101', 'engaged', -1)
	assert.ok(asIfInHand(f.g, 0).includes(glow.uid))
	const a = settle(playIt(f.g, glow.uid, m))
	assert.deepEqual([a.insts[glow.uid].zone, a.insts[glow.uid].host], ['play', m])
	assert.ok(!asIfInHand(a, 0).includes(glow.uid))
	a.insts[m].dmg = 1
	a.insts[f.main].thr = 6
	a.insts[f.me].dmg = 3
	const k = drive(apply(a, { t: 'basic', player: 0, power: 'attack', target: m }), ['Valhalla', 'Flight'])
	assert.deepEqual([k.insts[glow.uid].zone, k.insts[f.me].ex, k.insts[f.ids[1]].ex, k.insts[f.me].dmg, k.insts[f.ids[2]].zone, k.insts[f.main].thr], ['setAside', false, true, 2, 'discard', 1])
	// detach it at home
	const home = atHome(a)
	assert.equal(settle(useAct(home, f.me, /Detach/)).insts[glow.uid].zone, 'setAside')
	assert.ok(!asIfInHand(atHome(f.g), 0).includes(glow.uid)) // hero form only
	assert.ok(actionsFor(atHome(f.g), 0, f.me).find((x) => /Detach/.test(x.label))?.why)
	// Trouble in Otherworld
	assert.ok(attackTargets(a, 0).includes(m))
	put(a, '25028', 'env', -1)
	assert.ok(!attackTargets(a, 0).includes(m))
})

test('Enchantress finds Seduced; Powerful Enchantments keeps it on', () => {
	const f = fight('valk', ['01088', '01089'])
	const s = f.g.areas[0].encDeck[3]
	f.g.insts[s].code = '25032'
	const a = settle(reveal(f.g, '25029').g)
	assert.deepEqual([a.insts[s].zone, a.insts[s].host], ['attached', f.me])
	const home = atHome(a)
	assert.equal(settle(useAct(home, s, /discard this card/i)).insts[s].zone, 'encDiscard')
	put(home, '25030', 'side', -1)
	assert.ok(!actionsFor(home, 0, s).some((x) => /discard this card/i.test(x.label) && !x.why))
})

// ───────── Iceman: Frostbite ─────────
const frost = (g: Game, host?: number) => Object.values(g.insts).filter((x) => x.code === '46002' && x.zone === 'play' && (host === undefined || x.host === host)).length

test('Iceman: Freeze! on basic attacks and defenses; Frostbite goes back after the enemy acts or leaves', () => {
	const f = fight('iceman')
	const atk = stat(f.g, f.v, 'atk')
	const a = settle(hit(f.g, f.v))
	assert.deepEqual([frost(a, f.v), stat(a, f.v, 'atk')], [1, atk - 1])
	// its next activation is weaker, then the copy is set aside
	const b = settle(act(a, f.v))
	assert.deepEqual([b.insts[f.me].dmg, frost(b)], [atk - 1, 0])
	assert.equal(Object.values(b.insts).filter((x) => x.code === '46002')[0].zone, 'setAside')
	// a basic defense: 1 less from Frostbite, 2 from DEF
	const d = yes(act(f.g, f.v, 'attack', { plus: 3 }), f.me)
	assert.equal(d.insts[f.me].dmg, Math.max(0, atk + 3 - 1 - 2))
	assert.equal(frost(d), 0)
	// the enemy is defeated
	const m = put(f.g, '01101', 'engaged', -1)
	f.g.insts[m].dmg = stat(f.g, m, 'hp') - 1
	const k = settle(hit(f.g, m))
	assert.equal(k.insts[m].zone, 'encDiscard')
	assert.deepEqual([frost(k), k.players[0].discard.some((u) => k.insts[u].code === '46002')], [0, false])
	assert.ok(Object.values(k.insts).filter((x) => x.code === '46002').every((x) => x.zone === 'setAside'))
})

test('Iceman: Arctic Attack, Ice Blast and Chill Out! hand out the 6 copies, no more', () => {
	const f = fight('iceman', ['46009', '46009', '46010', '46011'])
	const [aa, ab, blast, chill] = f.ids
	f.g.players[0].pool = 'wwwwwwwwww'
	f.g.insts[f.v].tough = 0
	// nobody has Frostbite yet: only the first choice
	const a = settle(playIt(f.g, aa))
	assert.deepEqual([a.insts[f.v].dmg, frost(a, f.v)], [4, 1])
	const b = drive(playIt(a, ab), [], [f.v], [1])
	assert.deepEqual([b.insts[f.v].dmg, frost(b, f.v)], [10, 1])
	const m = put(f.g, '01101', 'engaged', -1)
	f.g.insts[m].dmg = 0
	const c = settle(playIt(f.g, blast))
	assert.equal(c.insts[f.v].dmg, 3)
	assert.equal(frost(c, f.v), 1)
	assert.ok(c.insts[m].zone === 'encDiscard' || c.insts[m].dmg === 3)
	f.g.insts[f.main].thr = 5
	const t = drive(playIt(f.g, chill), [], [f.main, m])
	assert.equal(t.insts[f.main].thr, 2)
	assert.equal(frost(t), 1)
	const all = resolveSteps(f.g, Array.from({ length: 8 }, () => ({ k: 'asideOn' as const, name: 'frostbite', who: 'villain' as const })), { area: 0, player: 0, src: f.me })
	assert.equal(frost(all, f.v), 6)
})

test('Iceman: Cool Off, Snow Clone and Frozen Solid', () => {
	const f = fight('iceman', [], ['46003'])
	const clone = f.ids[0]
	f.g.insts[f.v].tough = 0
	const bare = settle(apply(f.g, { t: 'ally', player: 0, uid: clone, power: 'attack', target: f.v }))
	assert.equal(bare.insts[clone].dmg, 1)
	const two = resolveSteps(f.g, [1, 2].map(() => ({ k: 'asideOn' as const, name: 'frostbite', who: 'villain' as const })), { area: 0, player: 0, src: f.me })
	const cold = settle(apply(two, { t: 'ally', player: 0, uid: clone, power: 'attack', target: f.v }))
	assert.deepEqual([cold.insts[clone].dmg, cold.insts[f.v].dmg], [0, 2])
	// 2 copies in play: 2 of the 3 Ice cards go back
	const ice = ['46009', '46010', '46011'].map((c) => put(two, c, 'hand'))
	two.players[0].hand = []
	const other = put(two, '01088', 'hand')
	two.players[0].hand = []
	for (const u of [...ice, other]) two.insts[u].zone = 'discard'
	two.players[0].discard = [...ice, other]
	two.players[0].flippedThisRound = false
	const home = settle(apply(two, { t: 'flip', player: 0 }))
	assert.deepEqual([home.players[0].discard.length, home.players[0].discard.includes(other)], [2, true])
	// Frozen Solid: no attack, a copy of Frostbite instead, and it stays
	const solid = put(f.g, '46007', 'play', 0, f.v)
	const s = settle(act(f.g, f.v))
	assert.deepEqual([s.insts[f.me].dmg, frost(s, f.v), s.insts[solid].zone], [0, 1, 'discard'])
})

test('Iceman: Ice Wall holds the damage, then breaks at 8 and freezes the attacker', () => {
	const f = fight('iceman', [], ['46008'])
	const w = f.ids[0]
	const a = settle(act(f.g, f.v))
	assert.deepEqual([a.insts[f.me].dmg, a.insts[w].dmg, a.insts[w].zone], [0, stat(f.g, f.v, 'atk'), 'play'])
	f.g.insts[w].dmg = 7
	const b = settle(act(f.g, f.v))
	assert.deepEqual([b.insts[f.me].dmg, b.insts[w].zone], [0, 'discard'])
	// only enemy attacks
	assert.equal(settle(cause(f.g, [{ k: 'dmg', n: 2, to: 'hero' }])).insts[f.me].dmg, 2)
})

test('Pyro: his attack is divided among your characters; Playing with Fire counts the discarded icons', () => {
	const f = fight('iceman', [], ['46003'])
	const clone = f.ids[0]
	const pyro = put(f.g, '46025', 'engaged', -1)
	const a = drive(act(f.g, pyro), [], [clone, clone])
	// the clone can be given 2 at most, the last one is Iceman's
	assert.equal(a.insts[clone].zone, 'discard')
	assert.equal(a.insts[f.me].dmg, 1)
	// alone: all of it
	f.g.insts[clone].zone = 'removed'
	assert.equal(settle(act(f.g, pyro)).insts[f.me].dmg, 3)
	// defending takes DEF off first (and Freeze! 1 more)
	assert.equal(yes(act(f.g, pyro), f.me).insts[f.me].dmg, 0)
	const s = put(f.g, '46026', 'side', -1)
	f.g.insts[s].thr = 1
	f.g.players[0].deck.slice(0, 3).forEach((u) => (f.g.insts[u].code = '01088')) // Energy: 2 icons
	const d = settle(steps(f.g, s, 1))
	assert.deepEqual([d.insts[s].zone, d.insts[f.me].dmg], ['encDiscard', 6])
})

test('Iceman: Cryokinetic Perception after Freeze! readies him for an Ice card; Ice Slide', () => {
	const f = fight('iceman', [], ['46005', '46006'])
	assert.deepEqual([stat(f.g, f.me, 'atk'), stat(f.g, f.me, 'thw'), stat(f.g, f.me, 'def')], [3, 2, 3])
	const top = f.g.players[0].deck[0]
	f.g.insts[top].code = '46011'
	const a = drive(hit(f.g, f.v), ['Cryokinetic'])
	assert.deepEqual([a.insts[top].zone, a.insts[f.me].ex, a.insts[f.ids[0]].ex], ['hand', false, true])
	f.g.insts[top].code = '01088'
	assert.equal(drive(hit(f.g, f.v), ['Cryokinetic']).insts[f.me].ex, true)
})

// ───────── Colossus ─────────

test('Colossus: two tough status cards; Bulletproof Protector and Steel Fist spend them', () => {
	const f = fight('colossus', ['32009', '32008'])
	const [guard, fist] = f.ids
	const tough = (n: number) => Array.from({ length: n }, () => ({ k: 'status' as const, s: 'tough' as const, who: 'hero' as const }))
	f.g.players[0].pool = 'wwwwwwwwww'
	const three = resolveSteps(f.g, tough(3), { area: 0, player: 0, src: f.me })
	assert.equal(three.insts[f.me].tough, 2)
	f.g.insts[f.me].tough = 1
	f.g.insts[f.v].tough = 0
	let g = playIt(f.g, guard)
	assert.equal(g.queue[0].kind, 'choose')
	g = settle(apply(g, { t: 'answer', player: 0, value: 0 }))
	assert.equal(g.insts[f.me].tough, 2)
	g = drive(playIt(g, fist), [], [f.v], [0])
	assert.deepEqual([g.insts[f.v].dmg, g.insts[f.me].tough, g.insts[f.v].stun, g.insts[f.v].conf], [5, 1, 1, 1])
})

test("Colossus: Piotr's Studio digs for a Colossus card; Homesick and Rampaging Juggernaut strip tough", () => {
	const f = fight('colossus')
	const pl = f.g.players[0]
	const own = pl.deck.find((u) => card(f.g.insts[u].code).st === 'colossus')!
	const other = pl.deck.find((u) => !card(f.g.insts[u].code).st?.startsWith('colossus'))!
	pl.deck = [other, own, ...pl.deck.filter((u) => u !== own && u !== other)]
	const run = (g: Game, code: string, src: number) => resolveSteps(g, parse(card(code)).abilities[0].steps, { area: 0, player: 0, src })
	const dug = run(f.g, '32003', f.me)
	assert.ok(dug.players[0].hand.includes(own) && dug.players[0].discard.includes(other))
	// the side scheme: 2 threat for each tough status card taken away
	f.g.insts[f.me].tough = 2
	const s = put(f.g, '32027', 'side', -1)
	f.g.insts[s].thr = 2
	const r = run(f.g, '32027', s)
	assert.deepEqual([r.insts[f.me].tough, r.insts[s].thr], [0, 6])
	// Homesick: surges only if there was nothing to discard
	for (const [n, surges] of [[2, false], [0, true]] as const) {
		f.g.insts[f.me].tough = n
		const deck = f.g.areas[0].encDeck.length
		let x = reveal(f.g, '32025').g
		for (let k = 0; k < 10 && x.queue[0]?.kind === 'choose'; k++) {
			const at = x.queue[0].options.findIndex((o) => /Discard this card|^No$/.test(String(o)))
			x = apply(x, { t: 'answer', player: 0, value: at })
		}
		assert.equal(x.insts[f.me].tough, 0)
		assert.equal(deck - x.areas[0].encDeck.length, surges ? 2 : 0) // the surge card (Advance) and its boost card
	}
})

// ───────── Cable ─────────

const won = (g: Game, code: string) => {
	const u = put(g, code, 'side', -1)
	g.insts[u].zone = 'victory'
	return u
}
const only = (g: Game, code: string, src: number, player = 0) => resolveSteps(g, parse(card(code)).abilities[0].steps, { area: 0, player, src })

test('Cable: Bodyslide lets the others follow; Precognition looks at one card per scheme in the victory display', () => {
	const two = ready(game('rhino', ['cable', 'spider_man']))
	let g = only(two, '40002', two.players[0].ident)
	assert.deepEqual([g.queue[0].kind, g.queue[0].who], ['choose', 1])
	g = apply(g, { t: 'answer', player: 1, value: 0 })
	assert.deepEqual(g.players.map((p) => p.form), ['hero', 'hero'])

	const f = fight('cable')
	assert.equal(only(f.g, '40004', f.me).queue.length, 0) // nothing in the victory display
	won(f.g, '40018')
	won(f.g, '40019')
	won(f.g, '40006')
	const top = f.g.areas[0].encDeck.slice(0, 3)
	let a = only(f.g, '40004', f.me)
	assert.deepEqual([a.queue[0].kind, (a.queue[0] as { options: number[] }).options], ['searchPick', top])
	const b = answer(answer(a, top[1]), top[2]) // discard one, the last of the others goes on top
	assert.deepEqual([b.areas[0].encDeck.slice(0, 2), b.areas[0].encDiscard.includes(top[1])], [[top[2], top[0]], true])
	a = answer(answer(answer(a, null), top[2]), top[0]) // keep all three
	assert.deepEqual(a.areas[0].encDeck.slice(0, 3), [top[2], top[0], top[1]])
})

test('Cable: Temporal Leap saves the main scheme; Technovirus Resurgence needs its Purge', () => {
	const f = fight('cable')
	const leap = put(f.g, '40013', 'play')
	const back = won(f.g, '40018')
	const full = threshold(f.g, 0)
	f.g.insts[f.main].thr = full - 1
	const g = drive(resolveSteps(f.g, [{ k: 'threat', n: 1, on: 'main' }], { area: 0, player: 0, src: f.v }), ['Temporal Leap'])
	assert.deepEqual([g.insts[leap].zone, g.insts[back].zone, g.insts[f.main].thr], ['removed', 'side', full - 4])
	assert.equal(g.insts[back].thr, (card('40018').bt ?? 0) + 4)

	const h = fight('cable')
	// his Setup side scheme is done with (only one player side scheme at a time)
	for (const x of Object.values(h.g.insts)) if (x.zone === 'side' && card(x.code).t === 'player_side_scheme') x.zone = 'removed'
	const purge = put(h.g, '40006', 'hand')
	const o = put(h.g, '40031', 'attached', -1)
	const r = only(h.g, '40031', o)
	assert.deepEqual([r.insts[purge].zone, r.insts[o].host], ['side', purge])
	// the Purge is already out: the card is discarded and another is dealt
	const o2 = put(r, '40031', 'attached', -1)
	const again = only(r, '40031', o2)
	assert.equal(again.areas[0].encDiscard.includes(o2), true)
})

test('Back to the Future keeps the Cable player and the others apart', () => {
	const two = ready(game('rhino', ['cable', 'spider_man']))
	const future = put(two, '40033', 'side', -1)
	const mine = put(two, '01101', 'engaged', -1)
	const theirs = put(two, '01101', 'engaged', -1)
	two.insts[mine].ctrl = 0
	two.insts[theirs].ctrl = 1
	const [cable, peter] = two.players.map((p) => p.ident)
	const v = two.areas[0].villain
	// 1 damage from a player's identity: does it land?
	const lands = (player: number, u: number) => resolveSteps(two, [{ k: 'dmg', n: 1, to: 'that' }], { area: 0, player, src: player ? peter : cable, that: u }).insts[u].dmg === 1
	assert.deepEqual([lands(0, mine), lands(0, theirs), lands(0, v)], [true, false, false])
	assert.deepEqual([lands(1, mine), lands(1, theirs), lands(1, v)], [false, true, true])
	two.insts[future].thr = 3
	two.insts[two.areas[0].main].thr = 3
	assert.deepEqual(thwartTargets(two, 0, cable), [future])
	assert.equal(thwartTargets(two, 1, peter).includes(future), false)
})

test('Psylocke: both Psi-Knives start in play, and a basic attack can flip one to Psi-Katana first', () => {
	const { g, me, v } = fight('psylocke')
	const psi = Object.values(g.insts).filter((x) => x.zone === 'play' && x.code === '41002a')
	assert.equal(psi.length, 2)
	assert.deepEqual([stat(g, me, 'thw'), stat(g, me, 'atk')], [card('41001a').thw! + 2, card('41001a').atk!])
	g.insts[v].tough = 1
	let a = hit(g, v)
	assert.equal(a.queue[0]?.kind, 'window')
	let n = 0
	while (a.queue[0] && n++ < 5) a = apply(a, autoIntent(a)!)
	assert.equal(Object.values(a.insts).filter((x) => x.code === '41002b').length, 1)
	assert.deepEqual([stat(a, me, 'atk'), a.insts[v].tough, a.insts[v].dmg], [card('41001a').atk! + 1, 0, card('41001a').atk! + 1])
})

test('Psylocke: cards count Psi-Knives and Psi-Katanas, and Body Swapped holds them as Katanas', () => {
	const { g, me, v, main } = fight('psylocke')
	const [a, b] = Object.values(g.insts).filter((x) => x.zone === 'play' && x.code === '41002a').map((x) => x.uid)
	g.insts[b].code = '41002b'
	g.insts[main].thr = 6
	const run = (from: Game, code: string, src = me) => resolveSteps(from, parse(card(code)).abilities[0].steps, { area: 0, player: 0, src })
	const thwarted = run(g, '41005')
	let t = thwarted
	while (t.queue[0]) t = answer(t, t.queue[0].options![0] as number)
	assert.equal(t.insts[main].thr, 3) // 1 + 2 for the Knife
	assert.equal(t.players[0].hand.length, g.players[0].hand.length + 1) // the Katana draws
	let f = run(g, '41004')
	let n = 0
	while (f.queue[0] && n++ < 6) f = apply(f, autoIntent(f)!)
	assert.deepEqual([f.insts[v].dmg, f.insts[v].conf], [4, 1])
	const swap = put(g, '41025', 'play')
	const s = run(g, '41025', swap)
	assert.deepEqual([a, b].map((u) => [s.insts[u].code, s.insts[u].ex]), [['41002b', true], ['41002b', true]])
	const stuck = resolveSteps(s, [{ k: 'flipSelf' }], { area: 0, player: 0, src: a })
	assert.equal(stuck.insts[a].code, '41002b')
})

test('Psylocke: Redirect, Chimera, Psionic Illusion and Telekinetic Dragon are played by the game', () => {
	const text = ['41006', '41007', '41026', '41028', '41029'].flatMap((c) => parse(card(c)).abilities.flatMap((a) => a.steps))
	assert.equal(JSON.stringify(text).includes('manual'), false)
	const { g, me, v } = fight('psylocke')
	const run = (code: string, src = me) => resolveSteps(g, parse(card(code)).abilities[0].steps, { area: 0, player: 0, src })
	// two Psi-Knives print two [mental] resources
	const d = run('41029', put(g, '41029', 'play'))
	assert.equal(d.insts[me].dmg, 2)
	// Psionic Illusion: a wrong guess turns the attack on a friendly character
	const ill = put(g, '41028', 'attached', -1, me)
	for (const u of g.players[0].deck) g.insts[u].code = '01088' // Energy
	let a = apply(g, { t: 'basic', player: 0, power: 'attack', target: v })
	let n = 0
	while (a.queue[0] && n++ < 6) a = answer(a, a.queue[0].kind === 'window' ? null : a.queue[0].kind === 'choose' ? 1 : (a.queue[0].options![0] as number))
	assert.deepEqual([a.insts[v].dmg, a.insts[me].dmg > 0, a.insts[ill].host === me && a.insts[ill].zone === 'attached'], [0, true, false])
})

test('Psylocke: Psionic Redirect confuses the attacker and Chimera grows with [mental] cards', () => {
	const { g, ids, v, me } = fight('psylocke', ['41006', '01088', '01088'])
	let a = apply(g, { t: 'endTurn', player: 0, discard: [] })
	let n = 0
	while (a.queue[0] && !a.log.some((l) => /Redirect/.test(l.t)) && n++ < 6) {
		const q = a.queue[0]
		a = q.kind === 'window' ? answer(a, 0) : q.kind === 'defend' ? answer(a, null) : apply(a, autoIntent(a)!)
	}
	assert.deepEqual([a.log.some((l) => /Rhino is confused: instead of scheming/.test(l.t)), a.insts[me].dmg, a.insts[ids[0]].zone], [true, 0, 'discard'])
	// the two Psi-Knives give Chimera +2 ATK
	const chimera = put(g, '41026', 'engaged', -1)
	g.insts[v].stun = 1
	let b = apply(g, { t: 'endTurn', player: 0, discard: [] })
	while (b.queue[0] && !b.log.some((l) => /Chimera attacks/.test(l.t)) && n++ < 30) b = answer(b, null)
	assert.ok(b.log.some((l) => l.t.includes(`Chimera gets +2 ATK`)), b.log.slice(-6).map((l) => l.t).join(' | '))
})

test('Jubilee: Blinding Flash and Grande Finale count the resource types paid; Shopping Spree fetches an Item', () => {
	const { g, v, me } = fight('jubilee')
	const minion = put(g, '01101', 'engaged', -1)
	const steps = (code: string) => parse(card(code)).abilities.flatMap((a) => a.steps)
	assert.equal(JSON.stringify(['47003', '47006', '47009'].flatMap(steps)).includes('manual'), false)
	const run = (code: string, paid: string) => {
		g.paid = paid
		let a = resolveSteps(g, steps(code), { area: 0, player: 0, src: put(g, code, 'play') })
		let n = 0
		while (a.queue[0]?.kind === 'target' && n++ < 8) a = answer(a, a.queue[0].options!.includes(v) ? v : (a.queue[0].options![0] as number))
		return a
	}
	const one = run('47006', 'ee')
	assert.deepEqual([one.insts[v].stun, one.insts[v].conf, one.insts[minion].stun], [1, 1, 0])
	const two = run('47006', 'ew')
	assert.deepEqual([v, minion].map((u) => [two.insts[u].stun, two.insts[u].conf]), [[1, 1], [1, 1]])
	// one hit, then one more for each of the two types
	assert.equal(run('47009', 'emm').insts[v].dmg, 6)
	// played for real, with a mental and an energy card: the choices follow what was paid
	const real = fight('jubilee', ['47006', '01089', '01088'])
	const foe = put(real.g, '01101', 'engaged', -1)
	let r = apply(real.g, { t: 'play', player: 0, uid: real.ids[0], pay: [] })
	let k = 0
	while (r.queue[0] && k++ < 10) r = answer(r, r.queue[0].options!.includes(real.ids[1]) ? real.ids[1] : r.queue[0].options!.includes(real.ids[2]) ? real.ids[2] : (r.queue[0].options![0] as number))
	assert.deepEqual([r.insts[real.v].stun, r.insts[foe].conf], [1, 1], r.log.slice(-8).map((l) => l.t).join(' | '))
	const item = parse(card('47003')).abilities.find((a) => a.timing === 'whenDefeated')!.steps
	assert.deepEqual(item, [{ k: 'search', what: 'Item card', zone: 'deckDiscard', then: 'play' }])
	// emptied: the player who did it digs the item out
	const spree = put(g, '47003', 'side')
	g.insts[spree].doomed = true
	g.insts[spree].hit = { src: g.players[0].ident, player: 0, how: 'thwart', basic: false, excess: 0, exact: false }
	const found = g.players[0].deck.find((u) => / Item\b|^Item\b/.test(card(g.insts[u].code).tr ?? ''))!
	assert.ok(found)
	let d = resolveSteps(g, [{ k: 'heal', n: 1, who: 'hero' }], { area: 0, player: 0, src: me })
	let n = 0
	while (d.queue[0] && n++ < 6) d = answer(d, d.queue[0].options![0] as number)
	assert.equal(card(d.insts[found].code).tr?.includes('Item'), true)
	assert.ok(['play', 'attached'].includes(d.insts[found].zone) || Object.values(d.insts).some((x) => ['play', 'attached'].includes(x.zone) && (card(x.code).tr ?? '').includes('Item')), d.log.slice(-6).map((l) => l.t).join(' | '))
})

test('X-23: Laura shuffles back, Claw Mastery, the split heal, Sisterly Bond and Self-Isolation', () => {
	const f = fight('x23', ['43007'])
	const { g, me } = f
	// her own copy, out of the deck
	const badger = [...g.players[0].deck, ...g.players[0].hand].find((u) => g.insts[u].code === '43003')!
	g.players[0].deck = g.players[0].deck.filter((u) => u !== badger)
	g.players[0].hand = g.players[0].hand.filter((u) => u !== badger)
	Object.assign(g.insts[badger], { zone: 'play', ctrl: 0, area: 0 })
	const run = (game: Game, code: string, src = me) => resolveSteps(game, parse(card(code)).abilities[0].steps, { area: 0, player: 0, src })
	for (const c of ['43005', '43006', '43007', '43008', '43028', '43029', '43033']) assert.equal(JSON.stringify(parse(card(c)).abilities).includes('manual'), false, c)
	assert.equal(parse(card('43001b')).abilities.some((a) => a.cost.some((c) => c.k === 'other')), false)
	const claw = run(g, '43005')
	assert.deepEqual([claw.insts[me].roundBonus?.atk, kw(claw, me, 'overkill')], [2, 1])
	// 4 damage healed, split by choosing the cards
	g.insts[me].dmg = 5
	g.insts[badger].dmg = 1
	let h = run(g, '43006')
	let n = 0
	while (h.queue[0]?.kind === 'target' && n++ < 6) h = answer(h, h.queue[0].options!.includes(badger) ? badger : me)
	assert.deepEqual([h.insts[me].dmg, h.insts[badger].dmg], [2, 0])
	// Sisterly Bond: X-23's ATK (1) on top of Honey Badger's
	g.insts[badger].dmg = 0
	let a = apply(g, { t: 'ally', player: 0, uid: badger, power: 'attack', target: f.v })
	let k = 0
	while (a.queue[0] && k++ < 6) a = a.queue[0].kind === 'window' ? answer(a, 0) : answer(a, a.queue[0].options!.includes(f.v) ? f.v : (a.queue[0].options![0] as number))
	assert.equal(a.insts[f.v].dmg, 2, a.log.slice(-8).map((l) => l.t).join(' | '))
	// Self-Isolation keeps her until Laura recovers
	const iso = put(g, '43028', 'play')
	const s = resolveSteps(g, parse(card('43028')).abilities.find((q) => q.timing === 'whenRevealed')!.steps, { area: 0, player: 0, src: iso })
	assert.deepEqual([s.insts[badger].zone, s.insts[badger].host], ['removed', iso])
	assert.equal(parse(card('43028')).abilities.some((q) => q.timing === 'response'), true)
	s.players[0].form = 'alter'
	s.insts[s.players[0].ident].dmg = 3
	let r = apply(s, { t: 'basic', player: 0, power: 'recover' })
	let m = 0
	while (r.queue[0] && m++ < 4) r = answer(r, 0)
	assert.deepEqual([r.insts[iso].zone, r.insts[badger].zone], ['discard', 'discard'], r.log.slice(-6).map((l) => l.t).join(' | '))
})

test('X-23: Lady Deathstrike, her Cybermods and Hack \'n\' Slash', () => {
	const f = fight('x23', ['01088'])
	const { g, me } = f
	const hack = resolveSteps(g, parse(card('43033')).abilities[0].steps, { area: 0, player: 0, src: me })
	assert.equal(hack.insts[me].dmg, 2)
	const lady = put(g, '43029', 'engaged', -1)
	const mods = put(g, '43031', 'attached', -1)
	g.insts[mods].host = lady
	g.insts[lady].dmg = 99
	g.insts[lady].hit = { src: me, player: 0, how: 'attack', basic: true, excess: 0, exact: false }
	let d = resolveSteps(g, [{ k: 'heal', n: 1, who: 'hero' }], { area: 0, player: 0, src: me })
	let n = 0
	while (d.queue[0]?.kind === 'target' && n++ < 8) d = answer(d, me)
	assert.deepEqual([d.insts[lady].zone, d.insts[mods].zone], ['encDeck', 'encDiscard'], d.log.slice(-6).map((l) => l.t).join(' | '))
})

test('X-23: Cybermods without Lady Deathstrike digs for a minion and attaches to it', () => {
	const f = fight('x23')
	const ar = f.g.areas[0]
	const minion = put(f.g, '01101', 'engaged', -1)
	f.g.insts[minion].zone = 'encDeck'
	ar.encDeck.unshift(minion)
	const mods = put(f.g, '43031', 'engaged', -1)
	f.g.insts[mods].zone = 'encDeck'
	f.g.jobs.push({ k: 'reveal', area: 0, player: 0, uid: mods, step: 0, fromDeck: true })
	const a = resolveSteps(f.g, [], { area: 0, player: 0, src: f.me })
	assert.deepEqual([a.insts[minion].zone, a.insts[mods].zone, a.insts[mods].host], ['engaged', 'attached', minion], a.log.slice(-6).map((l) => l.t).join(' | '))
})

test('Angel: Archangel form, the Aerial events and his nemesis cards', () => {
	const run = (g: Game, code: string, a = 0, src = g.players[0].ident) => resolveSteps(g, parse(card(code)).abilities[a].steps, { area: 0, player: 0, src })
	// Apocalyptic Influence: first changes form, then threat
	const f = fight('angel')
	const arch = run(f.g, '42024')
	assert.equal(arch.insts[f.me].code, '42001c')
	const thr = arch.insts[f.main].thr
	assert.equal(run(arch, '42024').insts[f.main].thr, thr + 2)
	assert.ok(actionsFor(arch, 0, f.me).some((a) => a.intent.t === 'flip' && a.intent.to === '42001a'))
	// Natural Flight ignores the crisis icon only as Angel
	for (const [form, down] of [['42001a', 4], ['42001c', 0]] as const) {
		const g = fight('angel', ['42006']).g
		g.players[0].hero = g.insts[f.me].code = form
		g.insts[g.areas[0].main].thr = 5
		put(g, '01108', 'side', -1)
		const fly = g.players[0].hand.find((u) => g.insts[u].code === '42006')!
		const t = resolveSteps(g, parse(card('42006')).abilities[0].steps, { area: 0, player: 0, src: fly, how: 'thwart' })
		const q = t.queue[0]
		assert.equal(q?.kind === 'target' && q.options.includes(t.areas[0].main), down > 0, form)
	}
	// Harpoon: indirect damage equal to the event's cost, shared with allies
	const h = fight('angel')
	const ev = put(h.g, '42029', 'hand')
	h.g.players[0].hand = h.g.players[0].hand.filter((u) => u !== ev)
	h.g.insts[ev].zone = 'deck'
	h.g.players[0].deck.unshift(ev)
	const hooked = put(h.g, '42026', 'side', -1)
	let d = run(h.g, '42025')
	assert.ok(hooked)
	assert.equal(d.insts[h.me].dmg, 2)
	assert.equal(d.insts[h.me].ex, true)
	// Spear Shot: an AERIAL event surges
	d = run(h.g, '42028')
	assert.equal(d.insts[h.me].dmg, 2)
})

test('Angel: Aerial Agility blanks the boost cards, or gives Archangel tough and retaliate', () => {
	for (const form of ['42001a', '42001c']) {
		const { g, me, v } = fight('angel', ['42004', '01088'])
		g.players[0].hero = g.insts[me].code = form
		let a = strike(g)
		assert.equal(a.queue[0]?.kind, 'window', a.log.slice(-4).map((l) => l.t).join(' | '))
		a = settle(answer(a))
		if (form === '42001a') assert.equal(a.insts[me].dmg, Math.max(0, stat(g, v, 'atk') - 0))
		else assert.deepEqual([a.insts[me].dmg, a.insts[v].dmg], [0, 2]) // retaliate 1, and 1 from his Archangel response
	}
})

// ───────── Elektra ─────────
/** Elektra in hero form, with these cards on top of the encounter deck */
function ninja(top: string[] = [], hand: string[] = [], play: string[] = []) {
	const f = fight('elektra', hand, play)
	for (const code of [...top].reverse()) {
		const u = put(f.g, code, 'play')
		Object.assign(f.g.insts[u], { zone: 'encDeck', owner: -1, ctrl: -1 })
		f.g.areas[0].encDeck.unshift(u)
	}
	return f
}
const waitingOn = (g: Game) => Object.values(g.insts).filter((x) => x.waiting).length

test('Elektra: a Ninja deck, and a boost card for each basic power', () => {
	const { g, v } = ninja(['01188'])
	const sp = g.players[0].special!
	// (changing to hero form on the way here may already have sent one to the encounter deck)
	assert.ok(sp.deck.length >= 5)
	assert.ok(sp.deck.every((u) => g.insts[u].owner === -1))
	const atk = stat(g, g.players[0].ident, 'atk')
	const top = g.areas[0].encDeck[0]
	const hit = settle(apply(g, { t: 'basic', player: 0, power: 'attack', target: v }))
	assert.equal(hit.insts[v].dmg - g.insts[v].dmg, atk + (g.insts[top].code === '01188' ? (CARDS.find((c) => c.c === '01188')!.boost ?? 0) : 0) + 1)
	assert.equal(hit.insts[top].zone, 'encDiscard')
})

test('Elektra: Ninja cards work when she uses a basic power, and otherwise wait facedown', () => {
	const { g, v } = ninja()
	const sp = g.players[0].special!
	const u = sp.deck.find((x) => g.insts[x].code === '63003')!
	sp.deck = sp.deck.filter((x) => x !== u)
	Object.assign(g.insts[u], { zone: 'encDeck' })
	g.areas[0].encDeck.unshift(u)
	const n = sp.deck.length
	const atk = stat(g, g.players[0].ident, 'atk')
	const hit = settle(apply(g, { t: 'basic', player: 0, power: 'attack', target: v }))
	assert.equal(hit.insts[v].dmg - g.insts[v].dmg, atk + 3)
	assert.equal(hit.players[0].special!.deck.length, n + 1)

	const held = settle(resolveSteps(g, [{ k: 'ninja', do: 'hold' }], { area: 0, player: 0, src: g.players[0].ident }))
	assert.equal(waitingOn(held), 1)
	// a saved game keeps the waiting card
	assert.equal(waitingOn(JSON.parse(JSON.stringify(held))), 1)
})

test('Elektra: Ninja Training, Sai Strike and Stealth Mastery', () => {
	const { g } = ninja()
	const before = g.areas[0].encDeck.length
	const had = g.players[0].special!.deck.length
	const shuffled = settle(resolveSteps(g, [{ k: 'ninja', do: 'shuffle' }], { area: 0, player: 0, src: g.players[0].ident }))
	assert.equal(shuffled.areas[0].encDeck.length, before + 1)
	assert.equal(shuffled.players[0].special!.deck.length, had - 1)
	for (const attacking of [true, false]) {
		const f = ninja([], [], ['63014'])
		const u = f.ids[0]
		let x = attacking ? apply(f.g, { t: 'basic', player: 0, power: 'attack', target: f.v }) : strike(f.g)
		let asked = false
		for (let n = 0; x.queue.length && n < 40; n++) {
			const q = x.queue[0]
			const less = q.kind === 'choose' ? (q as unknown as { options: string[] }).options.findIndex((o) => /3 less/.test(o)) : -1
			if (less >= 0) asked = true
			x = less >= 0 ? apply(x, { t: 'answer', player: 0, value: less }) : apply(x, { t: 'answer', player: q.who, value: q.kind === 'defend' || q.kind === 'window' ? null : (autoIntent(x) as { value: number }).value })
		}
		assert.ok(asked, attacking ? 'asked when you attack' : 'asked when attacked')
		assert.equal(x.players[0].deck[0], u)
	}
})

test("Elektra: a Ninja card as the villain's boost adds to her DEF if she defends, and otherwise waits for her", () => {
	for (const defend of [true, false]) {
		const { g, me } = ninja()
		const sp = g.players[0].special!
		const u = sp.deck.find((x) => g.insts[x].code === '63003')!
		sp.deck = sp.deck.filter((x) => x !== u)
		Object.assign(g.insts[u], { zone: 'encDeck' })
		g.areas[0].encDeck.unshift(u)
		const n = sp.deck.length
		let x = strike(g)
		for (let k = 0; x.queue.length && k < 20; k++) {
			const q = x.queue[0]
			x = apply(x, { t: 'answer', player: q.who, value: q.kind === 'defend' ? (defend ? me : null) : q.kind === 'window' ? null : (autoIntent(x) as { value: number }).value })
		}
		assert.equal(x.players[0].special!.deck.length, defend ? n + 1 : n)
		assert.equal(waitingOn(x), defend ? 0 : 1)
	}
})

// ───────── Luke Cage ─────────
const luke = () => {
	const g = ready(game('rhino', ['luke_cage']))
	const x = settle(apply(g, { t: 'flip', player: 0 }))
	for (const u of x.areas[0].encDeck) x.insts[u].code = '01186'
	return x
}
const lukeSteps = (g: Game, code: string, src: number, that?: number) => resolveSteps(g, parse(card(code)).abilities[0].steps, { area: 0, player: 0, src, that })

test('Luke Cage: attacks against him lose piercing, Metal Bracer gives retaliate 1', () => {
	const g = luke()
	const me = g.players[0].ident
	assert.equal(kw(g, me, 'against:blunt'), 1)
	put(g, '62010', 'play')
	assert.equal(kw(g, me, 'retaliate'), 1)
})

test("Luke Cage: Harlem's Hero gives a tough card, then readies a character for each", () => {
	const g = luke()
	const me = g.players[0].ident
	g.insts[me].ex = true
	const c = put(g, '62003', 'hand')
	const x = settle(lukeSteps(g, '62003', c))
	assert.equal(x.insts[me].tough, 1)
	assert.equal(x.insts[me].ex, false)
})

test('Luke Cage: Knuckle Sandwich comes back to hand for a tough status card', () => {
	const g = luke()
	const me = g.players[0].ident
	g.insts[me].tough = 1
	const c = put(g, '62004', 'hand')
	g.players[0].hand = [c]
	g.insts[c].zone = 'discard'
	g.players[0].hand = []
	g.players[0].discard.push(c)
	let x = lukeSteps(g, '62004', c)
	for (let n = 0; x.queue.length && n < 10; n++) x = apply(x, { t: 'answer', player: 0, value: x.queue[0].kind === 'choose' ? 0 : (autoIntent(x) as { value: number }).value })
	assert.equal(x.insts[c].zone, 'hand')
	assert.equal(x.insts[me].tough, 0)
	assert.equal(x.insts[me].dmg, 1) // his Forced Response
})

test("Luke Cage: Cruisin' for a Bruisin' pulls the minion over to you", () => {
	const g = ready(game('rhino', ['luke_cage', 'spider_man']))
	const m = put(g, '62029', 'engaged', -1)
	g.insts[m].ctrl = 1
	const c = put(g, '62009', 'attached', 0, m)
	assert.equal(settle(lukeSteps(g, '62009', c)).insts[m].ctrl, 0)
})

test('Luke Cage: Cottonmouth attacks the same character twice more', () => {
	const g = luke()
	const m = put(g, '62029', 'engaged', -1)
	const x = settle(resolveSteps(g, [{ k: 'enemyAttacks', who: 'named:cottonmouth' }], { area: 0, player: 0, src: m }))
	assert.equal(x.log.filter((l) => /^Cottonmouth attacks /.test(l.t)).length, 3)
})

test('Luke Cage: Internal Injury deals 3 damage through tough when the player phase ends', () => {
	const g = luke()
	const me = g.players[0].ident
	const o = put(g, '62028', 'env', -1)
	g.insts[o].ctrl = 0
	g.insts[me].tough = 1
	const x = apply(g, { t: 'endTurn', player: 0 })
	assert.ok(x.log.some((l) => /^Internal Injury: /.test(l.t)))
	assert.ok(x.insts[me].dmg >= 3)
})

test('Luke Cage: Venomous Whispers reveals the next Serpent Society minion', () => {
	const g = luke()
	const s = put(g, '62030', 'side', -1)
	const [a, b] = g.areas[0].encDeck
	g.insts[b].code = '62033'
	const x = settle(lukeSteps(g, '62030', s))
	assert.equal(x.insts[a].zone, 'encDiscard')
	assert.equal(x.insts[b].zone, 'engaged')
})

test('Luke Cage: Sidewinder slips away when the discarded card has a Boost ability', () => {
	for (const boost of [true, false]) {
		const g = luke()
		const m = put(g, '62033', 'engaged', -1)
		g.insts[g.areas[0].encDeck[0]].code = boost ? '62029' : '01186'
		const x = settle(resolveSteps(g, [{ k: 'dmg', n: 2, to: 'picks' }], { area: 0, player: 0, src: g.players[0].ident, picks: [m], how: 'attack' }))
		assert.equal(x.insts[m].zone, boost ? 'dealt' : 'engaged')
		assert.equal(x.insts[m].dmg, boost ? 0 : 2)
	}
})

test('Luke Cage: a basic attack on Sidewinder misses once he has slipped away', () => {
	const g = luke()
	const m = put(g, '62033', 'engaged', -1)
	g.insts[g.areas[0].encDeck[0]].code = '62029'
	const x = settle(apply(g, { t: 'basic', player: 0, power: 'attack', target: m }))
	assert.equal(x.insts[m].zone, 'dealt')
	assert.equal(x.insts[m].dmg, 0)
})

const jessica = (form: 'hero' | 'alter' = 'alter') => {
	let g = ready(game('rhino', ['jessica_jones']))
	if (form === 'hero') g = settle(apply(g, { t: 'flip', player: 0 }))
	for (const u of g.areas[0].encDeck) g.insts[u].code = '01186'
	const file = Object.values(g.insts).find((x) => x.code === '61002' && x.zone === 'play')!.uid
	return { g, file, me: g.players[0].ident }
}
const pick = (g: Game, word: RegExp) => answer(g, (g.queue[0] as { options: string[] }).options.findIndex((o) => word.test(o)))

test('Jessica Jones: enough evidence defeats the villain stage', () => {
	const { g, file } = jessica()
	const v = g.areas[0].villain
	const left = stat(g, v, 'hp')
	g.insts[file].ctr = left
	let x = resolveSteps(g, parse(card('61002')).abilities[0].steps.slice(1), { area: 0, player: 0, src: file })
	x = settle(pick(x, /Remove/))
	assert.equal(x.areas[0].vStage, 1)
	assert.equal(x.insts[file].ctr, 0)
})

test('Jessica Jones: Big Mistake spends evidence for 2 more damage, only when there is some', () => {
	for (const ctr of [1, 0]) {
		const { g, file } = jessica('hero')
		g.insts[file].ctr = ctr
		const c = put(g, '61004', 'hand')
		const res = put(g, '01088', 'hand')
		let x = play(g, c, [res])
		if (ctr) x = pick(x, /overkill/)
		x = settle(x)
		assert.equal(x.insts[x.areas[0].villain].dmg, ctr ? 5 : 3)
		assert.equal(x.insts[file].ctr, 0)
	}
})

test('Jessica Jones: the camcorder pays evidence to discard a minion', () => {
	const { g, file } = jessica()
	const cam = put(g, '61009', 'play')
	assert.ok(whyNot(g, cam, /./))
	const m = put(g, '62029', 'engaged', -1)
	const need = stat(g, m, 'hp') - 2
	g.insts[file].ctr = need
	let x = useIt(g, cam)
	x = settle(answer(x, m))
	assert.equal(x.insts[m].zone, 'encDiscard')
	assert.equal(x.insts[file].ctr, 0)
})

test('Jessica Jones: Calling in Favors plays an ally from the deck for 2 less', () => {
	const { g, file } = jessica()
	const s = put(g, '61008', 'play')
	g.insts[file].ctr = 2
	const ally = put(g, '61003', 'hand')
	g.players[0].hand = g.players[0].hand.filter((u) => u !== ally)
	g.insts[ally].zone = 'deck'
	g.players[0].deck.push(ally)
	g.players[0].hand = []
	const res = put(g, '01088', 'hand')
	let x = useIt(g, s)
	if (x.queue[0]?.kind === 'searchPick' && (x.queue[0] as { options: number[] }).options.includes(ally)) x = answer(x, ally)
	x = settle(answer(x, res))
	assert.equal(x.insts[ally].zone, 'play')
	assert.equal(x.insts[res].zone, 'discard')
	assert.equal(x.insts[file].ctr, 0)
})

test('Jessica Jones: Stakeout sits on a side scheme and takes 2 more threat', () => {
	const { g, file } = jessica('hero')
	const side = put(g, '01107', 'side', -1)
	g.insts[side].thr = stat(g, g.players[0].ident, 'thw') + 2
	const s = put(g, '61014', 'play')
	const x = settle(useIt(g, s))
	assert.equal(x.insts[s].host, side)
	const y = settle(apply(x, { t: 'basic', player: 0, power: 'thwart', target: side }))
	assert.equal(y.insts[side].zone === 'side', false)
	assert.equal(y.insts[file].ctr, 3) // and 1 for using a basic power
})

test('Jessica Jones: Work-Life Balance charges a card to change form', () => {
	const { g } = jessica()
	const w = put(g, '61030', 'play')
	const n = g.players[0].hand.length
	const x = settle(apply(g, { t: 'flip', player: 0 }))
	assert.equal(x.players[0].hand.length, n - 1)
})

test('Jessica Jones: Purple Man borrows the best numbers, Indomitable Will winds up a Suggestion', () => {
	const { g, me } = jessica('hero')
	const m = put(g, '61031', 'engaged', -1)
	assert.equal(stat(g, m, 'atk'), Math.max(stat(g, me, 'atk'), stat(g, g.areas[0].villain, 'atk')))
	assert.equal(stat(g, m, 'sch'), Math.max(stat(g, me, 'thw'), stat(g, g.areas[0].villain, 'sch')))
	const o = put(g, '61033a', 'play')
	g.insts[o].ctr = 3
	const x = settle(resolveSteps(g, parse(card('61032')).abilities[0].steps, { area: 0, player: 0, src: m }))
	assert.equal(x.insts[o].ctr, 5)
	const side = put(x, '61032', 'side', -1)
	const enc = x.areas[0].encDeck[0]
	x.insts[enc].code = '61033b'
	x.areas[0].encDeck.shift()
	x.areas[0].encDiscard.push(enc)
	x.insts[enc].zone = 'encDiscard'
	const y = settle(resolveSteps(x, [{ k: 'thatCard', then: 'reveal' }], { area: 0, player: 0, src: side, that: enc }))
	assert.ok(side)
	assert.equal(y.insts[enc].zone, 'play')
	assert.equal(y.insts[enc].ctr, 5)
})

test('Jessica Jones: Suggestion lets you play the printed icon or feeds the scheme', () => {
	const { g } = jessica()
	const o = put(g, '61033a', 'play')
	g.insts[o].ctr = 3
	g.players[0].hand = []
	const thr = g.insts[g.areas[0].main].thr
	const x = settle(useIt(g, o))
	assert.equal(x.insts[g.areas[0].main].thr, thr + 2)
	assert.equal(x.insts[o].ctr, 2)
})

test('Jessica Jones: Snooping Around reveals a discarded minion', () => {
	const { g, file } = jessica()
	const top = g.areas[0].encDeck[0]
	g.insts[top].code = '62029'
	g.insts[g.areas[0].main].thr = 4
	const x = settle(resolveSteps(g, parse(card('61006')).abilities[0].steps, { area: 0, player: 0, src: g.players[0].ident }))
	assert.equal(x.insts[top].zone, 'engaged')
	assert.equal(x.insts[file].ctr, 2)
})

const ironFist = (form: 'hero' | 'alter' = 'hero') => {
	let g = ready(game('rhino', ['iron_fist']))
	if (form === 'hero') g = settle(apply(g, { t: 'flip', player: 0 }))
	for (const u of g.areas[0].encDeck) g.insts[u].code = '01186'
	return { g, me: g.players[0].ident }
}
const run = (g: Game, code: string, src: number, k = 0) => resolveSteps(g, parse(card(code)).abilities[k].steps, { area: 0, player: 0, src })

test('Iron Fist: chi is trimmed to 4 and heals, Dragon Punch and The Way of Things spend it', () => {
	const { g, me } = ironFist()
	g.insts[me].ctr = 6
	g.insts[me].dmg = 3
	let x = settle(run(g, '64001a', me, 1))
	assert.equal(x.insts[me].ctr, 4)
	assert.equal(x.insts[me].dmg, 1)
	const m = put(x, '01101', 'engaged', 0) // a Hydra Mercenary-sized minion
	const v = x.areas[0].villain
	let y = run(x, '64003', me)
	assert.equal((y.queue[0] as { options: string[] }).options.length, 5) // 4 chi: keep, 1 to 4
	y = pick(y, /Remove 3 chi/)
	y = answer(y, v)
	y = settle(y)
	assert.equal(y.insts[v].dmg, 8)
	assert.equal(y.insts[v].stun, 1)
	assert.equal(y.insts[me].ctr, 1)
	assert.ok(m)
	const main = x.areas[0].main
	x.insts[main].thr = 6
	let z = run(x, '64005', me)
	z = settle(pick(z, /Remove 2 chi/))
	assert.equal(z.insts[main].thr, 2)
	assert.equal(z.insts[me].ctr, 2)
})

test('Iron Fist: Lack of Chi takes the chi until it holds 4', () => {
	const { g, me } = ironFist()
	g.insts[me].ctr = 3
	const o = put(g, '64026', 'play', -1)
	let x = settle(run(g, '64026', o))
	assert.equal(x.insts[me].ctr, 0)
	assert.equal(x.insts[o].ctr, 3)
	x = settle(run(x, '64001a', me))
	assert.equal(x.insts[me].ctr, 0)
	assert.notEqual(x.insts[o].zone, 'play')
})

test('Iron Fist: Technique cards last for Danny Rand only; Book and Embody the Dragon', () => {
	for (const form of ['alter', 'hero'] as const) {
		const { g } = ironFist(form)
		const t = put(g, '64010', 'play')
		const x = settle(apply(g, { t: 'endTurn', player: 0 }))
		assert.equal(x.insts[t].zone, form === 'alter' ? 'play' : 'discard')
	}
	const { g, me } = ironFist()
	const e = put(g, '64009', 'play')
	g.insts[me].ctr = 2
	const x = settle(useIt(g, e))
	assert.equal(x.insts[e].ctr, 1)
	assert.equal(x.insts[me].ctr, 1)
})

test('Iron Fist: Davos hides behind the Crane Daughters', () => {
	const { g, me } = ironFist()
	const d = put(g, '64027', 'engaged', -1)
	const cranes = [0, 1, 2].map(() => put(g, '64028', 'encDeck', -1))
	let x = settle(run(g, '64027', d))
	const under = () => Object.values(x.insts).filter((i) => i.host === d && i.code === '64028').length
	assert.equal(under(), 3)
	x = settle(hit(x, d))
	assert.equal(x.insts[d].dmg, 0)
	assert.equal(under(), 2)
	x = settle(run(x, '64028', cranes[0], 1))
	assert.ok(x.insts[d])
})

test('Iron Fist: Channel adds 2 to a basic attack, and the chi cards pay their cost', () => {
	const { g, me } = ironFist()
	put(g, '64008', 'play')
	const k = put(g, '64011', 'play')
	g.insts[me].ctr = 3
	const v = g.areas[0].villain
	let x = hit(g, v)
	assert.equal(x.queue[0]?.kind, 'window')
	x = settle(answer(x, 0))
	assert.equal(x.insts[v].dmg, stat(x, me, 'atk') + 2)
	assert.equal(x.insts[me].ctr, 2)
	x = settle(useIt(x, k))
	assert.equal(x.insts[me].ctr, 0)
	assert.equal(x.insts[me].ex, false)
})

test('Iron Fist: Meditation finds a Technique and the Book replays one from the discard pile', () => {
	const { g, me } = ironFist('alter')
	const x = settle(run(g, '64001b', me))
	assert.equal(Object.values(x.insts).filter((i) => i.zone === 'play' && card(i.code).tr?.includes('Technique')).length, 1)
	const book = put(x, '64007', 'play')
	const t = put(x, '64010', 'discard')
	x.players[0].discard = [t]
	assert.equal(settle(run(x, '64007', book)).insts[t].zone, 'play')
})

test('Adam Warlock: Battle Mage follows the discarded aspect, once a phase; Regeneration Cycle and the Church', () => {
	let g = ready(game('rhino', ['warlock']))
	const me = g.players[0].ident
	const v = g.areas[0].villain
	const run = (from: Game, code: string, src: number, k = 0) => resolveSteps(from, parse(card(code)).abilities[k].steps, { area: 0, player: 0, src })
	const pl = () => g.players[0]
	// a Leadership card discarded: +1 to each stat this round
	const stats = () => (['thw', 'atk', 'def'] as const).map((k) => stat(g, me, k))
	const was = stats()
	g.insts[pl().hand[0]].code = '01072' // Get Ready (leadership)
	assert.equal(card('01072').f, 'leadership')
	g = run(g, '21031a', me)
	g = apply(g, { t: 'answer', player: 0, value: pl().hand[0] })
	assert.deepEqual(stats(), was.map((n) => n + 1))
	assert.equal(g.queue.length, 0)
	assert.equal(parse(card('21031a')).abilities[0].limit, 'phase')
	// status removal
	g.insts[me].stun = 1
	g = run(g, '21031b', me)
	assert.equal(g.insts[me].stun, 0)
	// Regeneration Cycle: 1 threat for each aspect among the 5 discarded
	const main = g.areas[0].main
	const thr = g.insts[main].thr
	pl().deck.slice(0, 5).forEach((u, k) => (g.insts[u].code = ['01072', '01072', '01050', '01088', '01088'][k]))
	const aspects = new Set(['01072', '01050', '01088'].map((c) => card(c).f).filter((f) => f !== 'basic' && f !== 'hero')).size
	g.insts[me].ex = true // exhausted: only the discard option is left
	g = run(g, '21066', put(g, '21066', 'play'))
	while (g.queue[0]) g = apply(g, { t: 'answer', player: 0, value: 0 })
	assert.equal(g.insts[main].thr, thr + aspects)
	assert.equal(aspects, 2)
	// Universal Church of Truth: resetting your deck exhausts and stuns you
	put(g, '21068', 'side', -1)
	g.insts[me].ex = false
	pl().discard.push(...pl().deck.splice(0))
	g = settle(resolveSteps(g, [{ k: 'draw', n: 1, each: false }], { area: 0, player: 0, src: v }))
	assert.deepEqual([g.insts[me].ex, g.insts[me].stun], [true, 1])
})

test('Nova: helmet search, Unleash Nova Force, obligation and nemesis set work by themselves', () => {
	let g = ready(game('rhino', ['nova']))
	const pl = () => g.players[0]
	const me = pl().ident
	const boss = g.areas[0].villain
	const only28 = (code: string, src: number, k = 0) => resolveSteps(g, parse(card(code)).abilities[k].steps, { area: 0, player: 0, src })
	const helmet = () => Object.values(g.insts).find((x) => x.code === '28009')!
	const stash = () => {
		const u = helmet().uid
		pl().hand = pl().hand.filter((q) => q !== u)
		pl().deck = [...pl().deck.filter((q) => q !== u), u]
		helmet().zone = 'deck'
	}
	// a wild resource puts the helmet into play, anything else only draws it
	for (const [paid, zone] of [['e', 'hand'], ['w', 'play']] as const) {
		stash()
		g.paid = paid
		g = only28('28001b', me)
		while (g.queue[0]) g = answer(g)
		assert.equal(helmet().zone, zone)
	}
	// War Delivery boost and Warbringer count printed [wild] cards in hand, not cards in play
	pl().hand.forEach((u) => (g.insts[u].code = '01088'))
	g.insts[pl().hand[0]].code = '28007' // a printed [wild] resource
	const main = g.areas[0].main
	const thr = g.insts[main].thr
	g = only28('28024', boss, 1)
	assert.equal(g.insts[main].thr, thr + 1)
	// War Delivery: keep the resource and the villain attacks
	g = only28('28024', boss)
	assert.equal(optionsOf(g).length, 2)
	g = answer(g, 1)
	assert.ok(g.queue.length > 0 || g.log.some((l) => /attack/i.test(JSON.stringify(l))))
	g = settle(g)
	// The War's Been Brought discards one encounter card per printed [wild] resource you have
	const wild = () => [...pl().hand, ...pl().discard, ...Object.values(g.insts).filter((x) => x.zone === 'play' && x.ctrl === 0).map((x) => x.uid)].reduce((n, u) => n + [...(card(g.insts[u].code).res ?? '')].filter((r) => r === 'w').length, 0)
	const before = g.areas[0].encDiscard.length
	const n = wild()
	assert.ok(n > 0)
	g = only28('28025', boss)
	assert.equal(g.areas[0].encDiscard.length, before + n)
	// Unleash Nova Force: emptying a scheme readies Nova and draws 1
	pl().form = 'hero'
	g = only28('28006', me)
	g.insts[me].ex = true
	g.insts[main].thr = 2
	const hand = pl().hand.length
	removeThreat(g, main, 2, { area: 0, player: 0, src: me })
	assert.equal(g.insts[me].ex, false)
	assert.equal(pl().hand.length, hand + 1)
	// and so does defeating an enemy
	const foe = put(g, '01101', 'engaged')
	g.insts[me].ex = true
	g = settle(resolveSteps(g, [{ k: 'dmg', n: 99, to: 'eachMinion' }], { area: 0, player: 0, src: me }))
	assert.equal(g.insts[foe].zone === 'engaged', false)
	assert.equal(g.insts[me].ex, false)
	// Weight of the World leaves the game
	const ob = put(g, '28021', 'play')
	g = only28('28021', ob)
	assert.equal(g.insts[ob].zone, 'removed')
})

test('Spider-Woman: peek at any deck, Glide gives Aerial, Inconspicuous splits, Hydra Regular has incite', () => {
	let { g, me } = fight('spider_woman')
	g.players[0].form = 'alter'
	g = useAct(g, me, /top card of any deck/i)
	const q = g.queue[0] as { kind: string; options: number[]; down?: string[] }
	assert.deepEqual(q.down, ['Your deck', 'Encounter deck'])
	const top = g.areas[0].encDeck[0]
	g = answer(g, top)
	assert.deepEqual((g.queue[0] as { options: number[] }).options, [top])
	g = answer(g, top)
	assert.equal(g.queue.length, 0)
	assert.equal(g.areas[0].encDeck[0], top)
	assert.deepEqual(parse(card('04039')).abilities[0].steps.at(-1), { k: 'gainTrait', trait: 'aerial', round: true })
	assert.deepEqual(parse(card('04038')).abilities[0].steps, [{ k: 'thwart', n: 3, from: 'scheme', among: true }])
	assert.equal(parse(card('04056')).keywords.incite, 1)
})

test("Shuri: her search plays an upgrade for 2 less; Ramonda, M.U.S.I.C. and The Scream work", () => {
	let { g, me, main } = fight('black_panther_shuri', ['01088', '01088'])
	const pl = () => g.players[0]
	pl().flippedThisRound = false
	g = settle(apply(g, { t: 'flip', player: 0 }))
	g.players[0].hand = []
	for (const c of ['01088', '01088']) put(g, c, 'hand')
	g = useAct(g, me, /black panther/i)
	const q = g.queue[0] as { kind: string; options: number[] }
	assert.equal(q.kind, 'searchPick')
	assert.ok(q.options.every((u) => /Black Panther|Tech/.test(card(g.insts[u].code).tr ?? '') && card(g.insts[u].code).t === 'upgrade'))
	const up = q.options[0]
	g = answer(g, up)
	for (let n = 0; g.queue[0] && n < 9; n++) g = answer(g, (g.queue[0] as { options: number[] }).options[0])
	assert.equal(g.insts[up].zone, 'play')
	// Queen Ramonda heals REC from the alter-ego
	const ramonda = put(g, '51008', 'play')
	g.insts[me].dmg = 6
	g = settle(useAct(g, ramonda, /wakanda/i))
	assert.equal(g.insts[me].dmg, 6 - stat(g, me, 'rec'))
	// M.U.S.I.C. brings her scheme with her, and its threat goes to the main scheme when she falls
	const run = (steps: Parameters<typeof resolveSteps>[1], src = me) => (g = settle(resolveSteps(g, steps, { area: 0, player: 0, src })))
	const scheme = pl().nemesis.find((u) => g.insts[u].code === '51033')!
	const her = pl().nemesis.find((u) => g.insts[u].code === '51034')!
	g.insts[her].zone = 'engaged'
	run(parse(card('51034')).abilities[0].steps, her)
	assert.equal(g.insts[scheme].zone, 'side')
	const thr = g.insts[scheme].thr
	const before = g.insts[main].thr
	assert.ok(thr > 0)
	run([{ k: 'dmg', n: 9, to: 'eachMinion' }])
	assert.notEqual(g.insts[her].zone, 'engaged')
	assert.equal(g.insts[main].thr, before + thr)
	assert.notEqual(g.insts[scheme].zone, 'side')
	// the scheme finds her, and defeating it discards her
	g.insts[scheme].zone = 'side'
	g.insts[scheme].thr = 1
	run(parse(card('51033')).abilities[0].steps, scheme)
	assert.equal(g.insts[her].zone, 'engaged')
	run([{ k: 'discardNamed', name: 'm.u.s.i.c.' }])
	assert.notEqual(g.insts[her].zone, 'engaged')
	// The Scream: only the already stunned take damage
	g.insts[me].stun = 1
	const dmg = g.insts[me].dmg
	run(parse(card('51035')).abilities[0].steps)
	assert.equal(g.insts[me].dmg, dmg + 1)
	assert.equal(g.insts[me].stun, 1)
})

test('Silk: cards are tucked under her, counted, spent and bitten back', () => {
	const g = ready(game('rhino', ['silk']))
	g.players[0].form = 'hero'
	const me = g.players[0].ident
	const vil = g.areas[0].villain
	const set = card(g.insts[vil].code).st
	const enc = () => Object.values(g.insts).filter((x) => x.zone === 'encDeck' && x.owner < 0)
	const tucked = (x: Game) => Object.values(x.insts).filter((i) => i.zone === 'removed' && i.host === me)
	const does = (x: Game, code: string, src = put(x, code, 'play'), k = 0) => resolveSteps(x, parse(card(code)).abilities[k].steps, { area: 0, player: 0, src })
	// Albert Moon tucks the top card; a fifth has to push one out
	const albert = put(g, '52006', 'play')
	let x = does(g, '52006', albert)
	x = answer(x, 0)
	assert.equal(tucked(x).length, 1)
	for (const u of enc().slice(0, 3)) Object.assign(x.insts[u.uid], { zone: 'removed', host: me })
	x.areas[0].encDeck = x.areas[0].encDeck.filter((u) => x.insts[u].zone === 'encDeck')
	x = answer(does(x, '52006', albert), 0)
	assert.equal(x.queue[0]?.kind, 'searchPick')
	x = answer(x, (x.queue[0] as { options: number[] }).options[0])
	assert.equal(tucked(x).length, 4)
	// Smooth as Silk digs for the villain's set
	const s = does(g, '52002')
	const y = answer(s, vil)
	assert.deepEqual(tucked(y).map((i) => card(i.code).st), [set])
	// Swinging Silk Kick: discard the matching card for 2 more damage
	const kick = put(y, '52003', 'hand')
	let k = play(y, kick, [0, 1, 2].map(() => put(y, '52003', 'hand')))
	if (k.queue[0]?.kind === 'target') k = answer(k, vil)
	k = answer(k, tucked(y)[0].uid)
	assert.equal(tucked(k).length, 0)
	assert.equal(k.insts[vil].dmg, 9)
	// Hunting the Spider-Bride: 2 damage when she spends it
	const h = put(g, '52031', 'play', -1)
	const z = does(g, '52031', h)
	assert.deepEqual(tucked(z).map((i) => i.uid), [h])
	const w = resolveSteps(z, [{ k: 'silk', do: 'spend' }], { area: 0, player: 0, src: me })
	assert.equal(tucked(w).length, 0)
	assert.equal(w.insts[me].dmg, z.insts[me].dmg + 2)
})

test('Silk: the thwart and attack upgrades count matching tucked cards, and Overload takes player-card tucks', () => {
	const g = ready(game('rhino', ['silk']))
	g.players[0].form = 'hero'
	const me = g.players[0].ident
	const vil = g.areas[0].villain
	const set = card(g.insts[vil].code).st
	const same = Object.values(g.insts).filter((x) => x.zone === 'encDeck' && card(x.code).st === set)[0]
	Object.assign(same, { zone: 'removed', host: me })
	g.areas[0].encDeck = g.areas[0].encDeck.filter((u) => u !== same.uid)
	put(g, '52011', 'play')
	let x = apply(g, { t: 'basic', player: 0, power: 'attack', target: vil })
	assert.equal(x.queue[0]?.kind, 'window')
	x = settle(answer(x, 0))
	assert.equal(x.insts[vil].dmg, stat(g, me, 'atk') + 1)
	const over = put(g, '52028', 'play')
	const albert = put(g, '52006', 'play')
	const tuck = (from: Game) => answer(resolveSteps(from, parse(card('52006')).abilities[0].steps, { area: 0, player: 0, src: albert }), 0)
	let y = tuck(g)
	const under = (z: Game, host: number) => Object.values(z.insts).filter((i) => i.zone === 'removed' && i.host === host).length
	assert.deepEqual([under(y, me), under(y, over)], [1, 1])
	y = tuck(y)
	assert.equal(y.queue[0]?.kind, 'searchPick')
	y = answer(y, over)
	assert.deepEqual([under(y, me), under(y, over)], [1, 0])
})

test('Silk: Silk Sense tucks a defeated minion, and Eidetic Memory swaps a matching reveal', () => {
	const g = ready(game('rhino', ['silk']))
	g.players[0].form = 'hero'
	const me = g.players[0].ident
	const vil = g.areas[0].villain
	const set = card(g.insts[vil].code).st
	const pool = Object.values(g.insts).filter((x) => x.zone === 'encDeck' && card(x.code).st === set)
	const minion = pool.find((x) => card(x.code).t === 'minion')!
	g.areas[0].encDeck = g.areas[0].encDeck.filter((u) => u !== minion.uid)
	Object.assign(minion, { zone: 'engaged', ctrl: 0, dmg: 0 })
	let x = resolveSteps(g, [{ k: 'dmg', n: 20, to: 'that' }], { area: 0, player: 0, src: me, that: minion.uid })
	x = settle(x)
	assert.equal(x.insts[minion.uid].host, me)
	const memory = put(x, '52008', 'play')
	const next = Object.values(x.insts).find((i) => i.zone === 'encDeck' && card(i.code).st === set)!
	x.areas[0].encDeck = x.areas[0].encDeck.filter((u) => u !== next.uid)
	x.insts[next.uid].zone = 'encDiscard'
	x.areas[0].encDiscard.push(next.uid)
	let y = resolveSteps(x, [{ k: 'thatCard', then: 'reveal' }], { area: 0, player: 0, src: vil, that: next.uid })
	assert.equal(y.queue[0]?.kind, 'window')
	y = settle(answer(y, 0))
	assert.equal(y.insts[memory].ex, true)
	assert.equal(y.insts[next.uid].host, me)
	assert.notEqual(y.insts[minion.uid].host, me)
})

test('Ironheart: Level Up swaps her version, and New and Improved gets that many picks', () => {
	const g = ready(game('rhino', ['ironheart']))
	const pl = () => g.players[0]
	pl().form = 'hero'
	const me = pl().ident
	g.insts[me].code = pl().hero
	g.insts[me].ex = true
	assert.equal(g.insts[me].code, '29001a')
	const up = (code: string) => resolveSteps(x, parse(card(code), 'Riri Williams').abilities[0].steps, { area: 0, player: 0, src: me })
	let x = g
	x = up('29001a')
	assert.deepEqual([x.insts[me].code, x.players[0].alter, x.insts[me].ex, handSize(x, 0)], ['29002a', '29002b', false, 5])
	x = up('29002a')
	assert.deepEqual([x.insts[me].code, x.players[0].alter, x.insts[me].tough, handSize(x, 0)], ['29003a', '29003b', 1, 6])
	x.insts[me].tough = 0
	x.insts[me].ex = true
	let y = resolveSteps(x, parse(card('29007'), 'Riri Williams').abilities[0].steps, { area: 0, player: 0, src: me })
	let n = 0
	while (y.queue.length && n++ < 10) y = apply(y, autoIntent(y)!)
	assert.deepEqual([y.insts[me].tough, y.insts[me].ex], [1, false])
})

test('Ironheart: Sector Scan shows the top encounter card for the round; Tony Stark A.I. keeps one of two', () => {
	const g = ready(game('rhino', ['ironheart']))
	const me = g.players[0].ident
	const run = (s: Game, code: string) => resolveSteps(s, parse(card(code), 'Riri Williams').abilities[0].steps, { area: 0, player: 0, src: me })
	assert.equal(encTopShown(g, 0), undefined)
	const x = run(g, '29008')
	assert.equal(encTopShown(x, 0), x.areas[0].encDeck[0])
	x.round++
	assert.equal(encTopShown(x, 0), undefined)
	const hand = g.players[0].hand.length
	const y = settle(run(g, '29011'))
	assert.equal(y.players[0].hand.length, hand + 1)
})

test('Ironheart: Political Retribution surges only with neither Lucia nor Rule by Force', () => {
	const steps = parse(card('29032'), 'Riri Williams').abilities[0].steps
	assert.deepEqual(steps.map((s) => s.k), ['ifInPlay', 'ifInPlay', 'ifInPlay'])
	assert.deepEqual(parse(card('29031')).abilities.find((a) => a.timing === 'boost')!.steps, [{ k: 'dealMe' }])
})

test('doing a card by hand: look through a deck, take a card, and it is shuffled when you are done', () => {
	const { g } = fight()
	const pl = g.players[0]
	const ally = pl.deck.find((u) => card(g.insts[u].code).t === 'ally')!
	assert.ok(ally)
	const ask = (line: string) => {
		const x = structuredClone(g)
		x.queue.unshift({ who: 0, kind: 'manual', text: '', lines: [line] })
		return x
	}
	const done = (x: Game) => apply(x, { t: 'answer', player: 0, value: 1 })
	const take = (x: Game, uid: number, op: 'hand' | 'enter' | 'discard' | 'reveal' | 'deck') => apply(x, { t: 'tool', player: 0, uid, op })
	// closed unless a card is being done by hand; discard piles are always open
	assert.equal(pileCards(g, 0, 'deck'), null)
	assert.equal(pileCards(g, 0, 'encDeck'), null)
	assert.ok(pileCards(g, 0, 'discard') && pileCards(g, 0, 'encDiscard'))
	assert.throws(() => take(g, ally, 'hand'))
	// a search: every card, in an order that gives nothing away
	const s = ask('Search your deck for an ally and add it to your hand. Shuffle your deck.')
	assert.equal(pileCards(s, 0, 'deck')!.length, pl.deck.length)
	const a = take(s, ally, 'hand')
	assert.ok(a.players[0].hand.includes(ally))
	const b = done(a)
	assert.equal(b.players[0].deck.length, pl.deck.length - 1)
	assert.notDeepEqual(b.players[0].deck, a.players[0].deck)
	assert.equal(take(s, ally, 'enter').insts[ally].zone, 'play')
	// "look at the top 3": only those, and no shuffle unless the card says so
	const t = ask('Look at the top three cards of your deck. Add 1 to your hand and discard the others.')
	const top = pl.deck.slice(0, 3)
	assert.deepEqual(pileCards(t, 0, 'deck'), top)
	assert.throws(() => take(t, pl.deck[3], 'hand'))
	const u = take(take(t, top[0], 'hand'), top[1], 'discard')
	assert.deepEqual(pileCards(u, 0, 'deck'), [top[2]])
	assert.deepEqual(done(u).players[0].deck, pl.deck.slice(2))
	// from the discard pile back into the deck
	assert.ok(take(u, top[1], 'deck').players[0].deck.includes(top[1]))
	// the encounter deck: a minion comes straight into play
	const mob = g.areas[0].encDeck[4]
	g.insts[mob].code = '01101'
	const e = take(ask('Search the encounter deck for a minion and put it into play engaged with you. Shuffle the encounter deck.'), mob, 'enter')
	assert.equal(e.insts[mob].zone, 'engaged')
	assert.ok(!e.areas[0].encDeck.includes(mob))
	const trick = g.areas[0].encDeck.find((k) => card(g.insts[k].code).t === 'treachery')!
	const f = take(ask('Search the encounter deck for a treachery and reveal it.'), trick, 'reveal')
	assert.equal(f.insts[trick].zone, 'dealt')
	assert.notEqual(settle(done(f)).insts[trick].zone, 'dealt')
})

test('Hercules: a labor is revealed, completed, and pays out a gift', () => {
	const { g, me } = fight('hercules')
	g.players[0].form = 'alter'
	g.insts[me].code = g.players[0].alter
	const act = actionsFor(g, 0, me).find((a) => a.intent.t === 'ability' && !a.why)!
	for (let seed = 1; seed < 30; seed++) {
		const s = structuredClone(g)
		s.rng = seed
		const a = settle(apply(s, act.intent))
		const labor = Object.values(a.insts).find((x) => card(x.code).st === 'hercules_labor_deck' && x.zone !== 'removed')
		assert.ok(labor || a.log.length)
		if (!labor) continue
		assert.ok(['attached', 'play'].includes(labor.zone), `${labor.code} ${labor.zone}`)
		if (labor.zone === 'attached') assert.ok(['engaged', 'side'].includes(a.insts[labor.host!].zone))
	}
})

test('Hercules: beating the labor\'s minion gives a gift', () => {
	const { g } = fight('hercules')
	const m = put(g, '01101', 'engaged', -1)
	const labor = put(g, '59002', 'attached', -1, m)
	g.insts[m].dmg = 100
	const gifts = () => Object.values(g.insts).filter((x) => card(x.code).st === 'hercules_gift_deck')
	assert.equal(gifts().length, 0)
	let a = settle(apply(g, { t: 'tool', player: 0, uid: m, op: 'defeat' }))
	assert.equal(a.insts[labor].zone, 'victory')
	const q = a.queue[0]
	if (q?.kind === 'window') a = settle(apply(a, { t: 'answer', player: q.who, value: 0 }))
	assert.equal(Object.values(a.insts).filter((x) => card(x.code).st === 'hercules_gift_deck' && x.zone === 'play').length, 1)
})

test('Hercules: Protect Humanity turns the attack on an ally, and Hercules can step in', () => {
	const { g, me, v } = fight('hercules', [], ['59008'])
	const ob = put(g, '59004', 'play', -1)
	g.insts[ob].ctr = 3
	const cho = Object.values(g.insts).find((x) => x.code === '59008')!.uid
	let a = act(g, v)
	for (let n = 0; n < 20 && a.queue.length && a.queue[0].kind !== 'defend'; n++) a = answer(a, a.queue[0].kind === 'window' ? null : 0)
	const d = a.queue[0]
	assert.equal(d?.kind, 'defend')
	assert.ok(d.kind === 'defend' && d.options.includes(me) && !d.options.includes(cho))
	const stepIn = settle(answer(a, me))
	assert.equal(stepIn.insts[ob].ctr, 2)
	const left = settle(answer(a, null))
	assert.equal(left.insts[ob].ctr, 3)
	assert.ok(left.log.some((l) => /to Amadeus Cho/.test(l.t)))
})

test('Hercules: Gift cards count for Son of Zeus, Olympus, the Gauntlets and Appeal to Athena', () => {
	const { g, me } = fight('hercules')
	const gifts = () => countOf(g, 0, 0, 'gift card you control')
	const up = put(g, '59013', 'play')
	g.insts[up].ex = true
	g.insts[me].ex = true
	const zeus = (x: Game) => settle(run(x, '59010', me))
	let a = zeus(g)
	assert.equal(a.insts[me].ex, false)
	assert.equal(a.insts[up].ex, true)
	const made = setCards('hercules_gift_deck').slice(0, 3).map((c) => put(g, c.c, 'play'))
	assert.equal(gifts(), made.length)
	const hand = g.players[0].hand.length
	a = zeus(g)
	assert.equal(a.insts[up].ex, false)
	assert.equal(a.insts[me].tough, 1)
	assert.equal(a.players[0].hand.length, hand + 1)
	assert.equal(settle(run(g, '59012', me)).players[0].pool, 'www')
	put(g, '59035', 'play')
	assert.equal(gifts(), 0)
	assert.equal(settle(run(g, '59012', me)).players[0].pool, '')
})

test('Hercules: Appeal to Athena can be paid off, God of War sends every minion', () => {
	const { g } = fight('hercules')
	g.players[0].form = 'alter'
	g.insts[g.players[0].ident].code = g.players[0].alter
	const ob = put(g, '59035', 'play')
	const off = actionsFor(g, 0, ob).find((a) => a.intent.t === 'ability' && !a.why)!
	let a = apply(g, off.intent)
	if (a.queue[0]?.kind === 'choose') a = apply(a, { t: 'answer', player: 0, value: 0 })
	a = settle(a)
	assert.equal(a.insts[a.players[0].ident].ex, true)
	assert.ok(a.insts[ob].zone !== 'play')
	// he is in alter-ego form: the minion attacks all the same, so nothing is dug out
	const m = put(g, '01101', 'engaged')
	const before = a.players[0].ident
	const hp = g.insts[before].dmg
	const hit = settle(resolveSteps(g, parse(card('59040')).abilities[0].steps, { area: 0, player: 0, src: ob }))
	assert.ok(hit.insts[before].dmg > hp)
	assert.equal(Object.values(hit.insts).filter((x) => x.zone === 'engaged').length, 1, `${m}`)
})

test('Bishop: resource cards come back from the deck, the hand and the discard pile; Super-Charged', () => {
	const { g, me } = fight('bishop')
	const pl = g.players[0]
	const isRes = (s: Game, u: number) => card(s.insts[u].code).t === 'resource'
	const all = [...pl.hand, ...pl.deck, ...pl.discard]
	const res = all.filter((u) => isRes(g, u))
	const other = all.filter((u) => !isRes(g, u))
	const at = (zone: 'hand' | 'deck' | 'discard', ids: number[]) => ids.map((u) => ((g.insts[u].zone = zone), u))
	// Energy Absorption: 3 damage, 3 cards off the deck, the resource cards go to your hand
	pl.hand = []
	pl.discard = []
	pl.deck = at('deck', [res[0], other[0], res[1], ...res.slice(2), ...other.slice(1)])
	const uni = put(g, '45005', 'play')
	let a = resolveSteps(g, [{ k: 'enemyAttacks', who: 'villain' }], { area: 0, player: 0, src: g.areas[0].villain })
	for (let i = 0; i < 9 && a.queue[0]; i++) {
		const q = a.queue[0]
		a = apply(a, { t: 'answer', player: q.who, value: q.kind === 'window' ? 0 : q.kind === 'defend' ? null : 0 })
	}
	const took = pl.deck.length - a.players[0].deck.length
	assert.ok(took > 0, a.log.slice(-8).map((l) => l.text).join(' / '))
	assert.ok(a.players[0].hand.some((u) => isRes(a, u)))
	// Bishop's Uniform answers Energy Absorption and heals some of it back
	assert.equal(a.insts[uni].ex, true)
	assert.ok(a.insts[me].dmg - g.insts[me].dmg < took)
	// Temporal Trickery discards your richest card and threatens for it; Fear the Future takes the resource cards
	pl.hand = at('hand', [res[0], other[0]])
	pl.deck = at('deck', [res[1], ...other.slice(1)])
	pl.discard = at('discard', res.slice(2))
	const run = (code: string, src = me) => settle(resolveSteps(g, parse(card(code)).abilities[0].steps, { area: 0, player: 0, src }))
	const main = g.areas[0].main
	const t = run('45029')
	assert.equal(t.players[0].hand.length, 1)
	assert.ok(t.insts[main].thr > g.insts[main].thr)
	const e = settle(resolveSteps(g, parse(card('45009')).abilities[0].steps.slice(0, 1), { area: 0, player: 0, src: me }))
	assert.equal(e.players[0].discard.filter((u) => isRes(e, u)).length, 0)
	const opt = parse(card('45025')).abilities[0].steps.at(-1)!
	assert.ok(opt.k === 'choose')
	const f = settle(resolveSteps(g, opt.options[1].steps, { area: 0, player: 0, src: me }))
	assert.deepEqual(f.players[0].hand, [other[0]])
	// Super-Charged: +2 ATK a counter, no more than +8
	for (const [n, plus] of [[2, 4], [6, 8]]) {
		const s = fight('bishop')
		const up = put(s.g, '45006', 'play')
		s.g.insts[up].ctr = n
		const hit = (from: Game) => {
			let h = apply(from, { t: 'basic', player: 0, power: 'attack', target: s.v })
			for (let i = 0; i < 8 && h.queue[0]; i++) {
				const q = h.queue[0]
				h = apply(h, { t: 'answer', player: 0, value: q.kind === 'window' ? 0 : s.v })
			}
			return h.insts[s.v].dmg - from.insts[s.v].dmg
		}
		assert.equal(hit(s.g), 2 + plus)
	}
})

test('Domino: Luck Be a Lady counts wilds twice; The Painted Lady keeps the discard; Pip fetches; nemesis cards', () => {
	const { g, ids, me, v } = fight('domino', ['40041', '01088'], ['40045', '40044'])
	const [luck, pay, lady, pip] = ids
	const top = g.players[0].deck[0]
	g.insts[top].code = '40041' // one printed [wild]
	g.insts[me].dmg = 5
	const a = settle(cause(g, [{ k: 'mill', n: 1 }, { k: 'perRes', rows: [{ r: 'p', label: 'x', steps: [{ k: 'dmg', n: 3, to: 'villain' }] }] }], me))
	assert.ok(a.players[0].discard.includes(top) || a.insts[top].host === lady)
	const played = settle(apply(g, { t: 'play', player: 0, uid: luck, pay: [pay] }))
	assert.equal(played.players[0].hand.includes(luck), false)
	assert.ok(5 - played.insts[me].dmg + (played.insts[v].dmg - g.insts[v].dmg) > 0, 'the two wild picks did something')
	assert.equal(yes(cause(g, [{ k: 'mill', n: 1 }], me)).insts[top].host, lady)
	const steps = parse(card('40041')).abilities[0].steps
	assert.deepEqual(steps.map((s) => s.k), ['mill', 'perRes'])
	for (const c of ['40044', '40066', '40067', '40068']) assert.ok(!JSON.stringify(parse(card(c)).abilities).includes('manual'), c)
	g.players[0].discard.push(g.players[0].deck.splice(g.players[0].deck.indexOf(top), 1)[0])
	g.insts[top].zone = 'discard'
	const back = settle(cause(g, parse(card('40044')).abilities[0].steps, pip))
	assert.equal(back.players[0].deck[0], top)
	const fb = Object.values(g.insts).find((x) => card(x.code).n === 'Superpower Feedback')
	assert.ok(fb, 'her nemesis set is set aside')
	const t = settle(cause(g, parse(card('40066')).abilities[0].steps, put(g, '40066', 'engaged')))
	assert.equal(t.insts[fb.uid].host, me)
	const proto = put(g, '40068', 'engaged')
	assert.equal(cause(g, parse(card('40068')).abilities[0].steps, proto).insts[proto].ctr, 5)
})

test('Magik: the printed lines of her kit and nemesis are all read', () => {
	for (const id of ['45030a', '45031', '45036', '45037', '45054', '45055', '45058']) {
		const pr = parse(card(id))
		assert.deepEqual([pr.notes, pr.abilities.flatMap((a) => a.steps).filter((s) => s.k === 'manual' || s.k === 'manualLook')], [[], []], id)
	}
	const f = cardFilter('Magik card not named Stepping Disc')
	assert.deepEqual([f(card('45036')), f(card('45037'))], [true, false])
})

test('Magik: the top card of her deck lies faceup and is played once per phase for 1 less', () => {
	const { g, ids, me } = fight('magik', ['45036'])
	const top = g.players[0].deck[0]
	g.insts[top].code = '45037' // Stepping Disc, cost 1
	const [scry] = ids
	assert.equal(topShown(g, 0), top)
	assert.ok(asIfInHand(g, 0).includes(top))
	assert.equal(costOf(g, 0, top), 0)
	g.insts[me].ex = true
	g.players[0].discard.push(scry)
	g.players[0].hand = []
	g.insts[scry].zone = 'discard'
	const a = settle(apply(g, { t: 'play', player: 0, uid: top, pay: [] }))
	assert.equal(a.insts[me].ex, false)
	assert.equal(a.players[0].deck[0], scry, 'Stepping Disc puts a Magik card on top')
	assert.ok(!asIfInHand(a, 0).includes(scry), 'once per phase')
	assert.equal(topShown(a, 0), scry)
})

test('Magik: Scrying draws one, discards one and leaves one on top; Colossus jumps in to defend', () => {
	const { g, ids } = fight('magik', ['45036'])
	const [x, y, z] = g.players[0].deck
	let a = apply(g, { t: 'play', player: 0, uid: ids[0], pay: [] })
	a = answer(answer(a, y), z)
	assert.ok(a.players[0].hand.includes(y))
	assert.ok(a.players[0].discard.includes(z))
	assert.equal(a.players[0].deck[0], x)

	const f = fight('magik', ['45031', '01088', '01088'])
	const [col] = f.ids
	const w = act(f.g, f.v)
	const b = yes(w)
	assert.equal(b.insts[col].zone, 'play')
	assert.equal(b.insts[f.me].dmg, 0)
	assert.equal(b.insts[col].ex, false)
})

test('Magik: Limbo goes under Ruler of Limbo and comes back; Belasco and Battle for Limbo', () => {
	const { g } = fight('magik')
	const limbo = g.players[0].deck.concat(g.players[0].hand).find((u) => g.insts[u].code === '45032')!
	const ruler = put(g, '45055', 'side')
	let a = settle(cause(g, parse(card('45055')).abilities[0].steps, ruler))
	assert.equal(a.insts[limbo].host, ruler)
	const two = a.players[0].deck.slice(0, 3)
	a = settle(cause(a, parse(card('45054')).abilities[0].steps, a.areas[0].villain))
	assert.deepEqual(two.map((u) => a.insts[u].host), [ruler, ruler, ruler])
	a.insts[ruler].thr = 0
	discard(a, ruler, true)
	assert.equal(a.insts[limbo].zone, 'play')
	assert.equal(a.insts[two[0]].zone, 'discard')
	const imp = put(a, '45056', 'engaged')
	const before = a.insts[a.players[0].ident].dmg
	const b = settle(cause(a, parse(card('45058')).abilities[0].steps, a.areas[0].villain))
	assert.ok(b.insts[b.players[0].ident].dmg > before, `${b.insts[imp].code} attacks`)
})

test('Spectrum: energy forms start facedown, are chosen on changing to hero, and their cards work', () => {
	let g = ready(game('rhino', ['spectrum']))
	const me = () => g.players[0]
	const of = (n: string) => Object.values(g.insts).find((x) => x.zone === 'play' && x.ctrl === 0 && card(x.code).n === n)!
	const up = () => ['Gamma', 'Photon', 'Pulsar'].filter((n) => !of(n).facedown)
	assert.deepEqual(up(), [])
	g = apply(g, { t: 'flip', player: 0 })
	for (let n = 0; n < 8 && !(g.queue[0]?.kind === 'target' && g.queue[0].text.includes('energy form')); n++) g = apply(g, autoIntent(g)!)
	const q = g.queue[0]
	assert.equal(q.kind, 'target')
	assert.equal(q.kind === 'target' && q.options.length, 3)
	g = apply(g, { t: 'answer', player: 0, value: of('Gamma').uid })
	assert.deepEqual(up(), ['Gamma'])
	// Gamma's response
	const hurt = () => g.insts[g.areas[0].villain].dmg
	assert.equal(hurt(), 1)
	assert.equal(stat(g, me().ident, 'atk'), 3)
	const run = (code: string) => resolveSteps(g, parse(card(code)).abilities[0].steps, { area: 0, player: 0, src: me().ident })
	g.queue = []
	g.jobs = []
	g = run('21010')
	assert.equal(g.queue[0]?.kind, 'target')
	g = apply(g, { t: 'answer', player: 0, value: of('Photon').uid })
	assert.deepEqual(up(), ['Photon'])
	// Gamma Blast: 7 damage from another form, and it turns Gamma on
	g.queue = []
	g.jobs = []
	const before = hurt()
	g = run('21007')
	for (let n = 0; n < 4 && g.queue.length; n++) g = apply(g, autoIntent(g)!)
	assert.deepEqual(up(), ['Gamma'])
	assert.ok(hurt() >= before + 7)
	// Pulsar Shield while already Pulsar gives retaliate 1
	for (const x of ['Gamma', 'Photon', 'Pulsar']) of(x).facedown = x !== 'Pulsar'
	g.queue = []
	g.jobs = []
	g = run('21009')
	assert.equal(kw(g, me().ident, 'retaliate'), 1)
	for (const code of ['21002', '21003', '21004']) assert.equal(parse(card(code)).abilities.length, 1, code)
	for (const code of ['21001a', '21001b', '21005', '21006', '21007', '21008', '21009', '21010', '21029']) assert.ok(!JSON.stringify(parse(card(code)).abilities.map((a) => a.steps)).includes('"manual"'), code)
})

test('Spectrum: Photon Speed gets past a crisis icon only when already in Photon form, and Loss of Control stops changes', () => {
	const g = ready(game('rhino', ['spectrum']))
	g.players[0].form = 'hero'
	g.insts[g.players[0].ident].code = '21001a'
	const photon = Object.values(g.insts).find((x) => x.zone === 'play' && x.code === '21003')!
	const crisis = g.areas[0].encDeck.pop()!
	Object.assign(g.insts[crisis], { code: '21028', zone: 'side', thr: 9 })
	const main = g.insts[g.areas[0].main]
	main.thr = 6
	g.insts[g.players[0].hand[0]].code = '21008'
	const play = (from: typeof g) => {
		let h = resolveSteps(from, parse(card('21008')).abilities[0].steps, { area: 0, player: 0, src: from.players[0].hand[0], how: 'thwart' })
		for (let n = 0; n < 3 && h.queue[0]?.kind === 'target'; n++) h = apply(h, { t: 'answer', player: 0, value: h.queue[0].options[0] })
		return h
	}
	assert.equal(play(g).insts[main.uid].thr, 6)
	photon.facedown = false
	assert.ok(play(g).insts[main.uid].thr < 6)
	const lost = g.players[0].deck[0]
	Object.assign(g.insts[lost], { code: '21026', zone: 'play', ctrl: 0, area: 0 })
	const h = resolveSteps(g, [{ k: 'energy', to: 'gamma' }], { area: 0, player: 0, src: g.players[0].ident })
	assert.equal(h.insts[photon.uid].facedown, false)
})

test('Maria Hill: counters move between S.H.I.E.L.D. supports, events pick them by cost, Controlled minions', () => {
	let g = ready(game('rhino', ['maria_hill']))
	g.players[0].form = 'hero'
	const staff = put(g, '50008', 'play')
	const iliad = put(g, '50009', 'play')
	g.insts[staff].ctr = 2
	g.insts[iliad].ctr = 1
	const ctx = { area: 0, player: 0, src: g.players[0].ident }
	const steps = (code: string, k = 0) => parse(card(code)).abilities[k].steps
	const answer = (h: Game, value: number | null) => apply(h, { t: 'answer', player: 0, value })
	// move a counter: pick the one to take from, the other one gets it
	let h = resolveSteps(g, steps('50001a'), ctx)
	h = answer(h, iliad)
	assert.deepEqual([h.insts[iliad].ctr, h.insts[staff].ctr], [0, 3])
	// Reinforcements: up to 6 printed cost (Iliad costs 6, so nothing else fits after it)
	h = answer(resolveSteps(g, steps('50005'), ctx), iliad)
	assert.deepEqual([h.insts[iliad].ctr, h.insts[staff].ctr], [2, 2])
	// On the Double readies only what you pick, and you may stop
	g.insts[staff].ex = g.insts[iliad].ex = true
	h = answer(resolveSteps(g, steps('50004'), ctx), staff)
	assert.deepEqual([h.insts[staff].ex, h.insts[iliad].ex], [false, true])
	// All-Points Bulletin: one choice per support you control
	const main = g.insts[g.areas[0].main]
	main.thr = 5
	h = resolveSteps(g, steps('50003'), ctx)
	for (let n = 0; n < 6 && h.queue[0]; n++) h = answer(h, h.queue[0].kind === 'choose' ? 0 : (h.queue[0] as { options: number[] }).options[0])
	assert.equal(h.insts[main.uid].thr, 3)
	// Diabolical Discs: lose a counter, gain a Controlled minion, which costs 1 threat when it falls
	put(g, '50032', 'env')
	g = resolveSteps(g, steps('50033'), ctx)
	if (g.queue[0]?.kind === 'target') g = answer(g, staff)
	assert.equal(g.insts[staff].ctr, 1)
	const m = Object.values(g.insts).find((x) => x.facedown && x.controlled)!
	assert.ok(m)
	const was = g.insts[g.areas[0].main].thr
	const dead = resolveSteps(g, [{ k: 'dmg', n: 1, to: 'eachMinion' }], ctx)
	assert.ok(!dead.insts[m.uid].facedown)
	assert.equal(dead.insts[dead.areas[0].main].thr, was + 1)
	// Army of the Controlled: they leave, and each gives a counter back
	let free = resolveSteps(g, steps('50031', 1), ctx)
	if (free.queue[0]?.kind === 'target') free = answer(free, iliad)
	assert.ok(!Object.values(free.insts).some((x) => x.facedown && x.controlled))
	assert.equal(free.insts[iliad].ctr, 2)
})

test('Tigra: Hunted takes guard away and brings a stunned minion; her nemesis cards play themselves', () => {
	const { g, me } = fight('tigra')
	assert.equal(g.players[0].form, 'hero')
	const hunted = put(g, '56007', 'hand')
	const inDeck = (x: Game, code: string) => {
		const u = put(x, code, 'env', -1)
		x.insts[u].zone = 'encDeck'
		x.areas[0].encDeck.push(u)
		return u
	}
	// Hydra Mercenary has guard; only minion to find
	g.areas[0].encDeck = g.areas[0].encDeck.filter((u) => g.insts[u].code !== '01101')
	const bare = structuredClone(g)
	bare.areas[0].encDeck = []
	bare.areas[0].encDiscard = []
	assert.equal(playProblem(bare, 0, hunted), 'no minion to search for')
	bare.areas[0].encDeck = []
	const merc = inDeck(bare, '01101')
	const after = settle(play(bare, hunted))
	assert.equal(after.insts[merc].zone, 'engaged')
	assert.equal(after.insts[hunted].host, merc)
	assert.equal(after.insts[merc].stun, 1)
	assert.equal(kw(after, merc, 'guard'), 0)

	// Precinct HQ: 1, and 1 more for each minion engaged with you
	const hq = put(g, '56003', 'play')
	g.players[0].form = 'alter'
	g.insts[me].code = g.players[0].alter
	put(g, '01101', 'engaged')
	g.insts[g.areas[0].main].thr = 6
	const hqd = settle(apply(g, { t: 'ability', player: 0, uid: hq, ab: 0 }))
	assert.equal(hqd.insts[hqd.areas[0].main].thr, 4)

	// Madame Masque finds her side scheme; with it in play she puts 2 more threat on it
	const masque = put(g, '56027', 'env', -1)
	g.insts[masque].zone = 'dealt'
	const scheme = inDeck(g, '56025')
	const found = settle(reveal(g, '56027').g)
	assert.equal(found.insts[scheme].zone, 'side')
	const again = settle(reveal(found, '56027').g)
	assert.equal(again.insts[scheme].thr, found.insts[scheme].thr + 2)
	const steps = (code: string) => parse(card(code)).abilities.find((a) => a.timing === 'boost')!.steps
	assert.deepEqual(steps('56026'), [{ k: 'attachSelf', who: 'named:the hood', or: 'villain' }])
	assert.equal(steps('56027')[0].k, 'boostPlus')
	// The Hood isn't here, so the boost card goes on the villain
	const mantle = inDeck(g, '56026')
	const worn = resolveSteps(g, steps('56026'), { area: 0, player: 0, src: mantle })
	assert.equal(worn.insts[mantle].host, worn.areas[0].villain)
	// In Too Deep: with no minion it surges
	const deep = put(g, '56023', 'env', -1)
	g.insts[deep].zone = 'dealt'
	g.areas[0].encDeck = g.areas[0].encDeck.filter((u) => u !== deep)
	g.areas[0].encDeck = g.areas[0].encDeck.filter((u) => g.insts[u].code !== '56023')
	for (const x of Object.values(g.insts)) if (x.zone === 'engaged') x.zone = 'removed'
	const r = reveal(g, '56023').g
	const answer = (x: Game) => apply(x, { t: 'answer', player: 0, value: 1 })
	const done = apply(r, { t: 'answer', player: 0, value: 1 })
	assert.ok(done.log.some((l) => /^Surge: /.test(l.t)))
	assert.deepEqual(parse(card('56023')).abilities[0].steps.filter((s) => s.k === 'manual'), [])
	assert.equal(parse(card('56026')).notes.length, 0)
})

test('Hulkling: one Shapeshift at a time, Alien Physiology, Strike, Skrull Business, Fantastic Powers', () => {
	const g = ready(game('rhino', ['hulkling']))
	const me = g.players[0].ident
	g.players[0].form = 'hero'
	g.players[0].pool = 'wwwwww'
	const run = (x: Game, s: Parameters<typeof resolveSteps>[1], src = me) => resolveSteps(x, s, { area: 0, player: 0, src })

	// playing a second shape discards the first and readies Hulkling
	const winged = put(g, '56032', 'play')
	const hulk = put(g, '56033', 'hand')
	g.insts[me].ex = true
	const two = settle(play(g, hulk))
	assert.equal(two.insts[winged].zone, 'discard')
	assert.equal(two.insts[hulk].zone, 'play')
	assert.equal(two.insts[me].ex, false)

	// in alter-ego form a second one can't be played at all
	const alter: Game = structuredClone(g)
	alter.players[0].form = 'alter'
	assert.match(playProblem(alter, 0, hulk)!, /more than 1 shapeshift/)

	// Shapeshifter Strike readies the shape
	two.insts[hulk].ex = true
	const text = parse(card('56037')).abilities[0].steps.filter((s) => s.k === 'myKind')
	assert.equal(run(two, text).insts[hulk].ex, false)

	// Alien Physiology: 1 wild, 2 for a Hulkling card
	const a: Game = structuredClone(g)
	a.players[0].pool = ''
	const alien = put(a, '56036', 'play')
	const used = useIt(a, alien)
	assert.equal(used.players[0].pool, 'w')
	const own = put(used, '56034', 'hand')
	assert.equal(costOf(used, 0, own), 2)
	used.players[0].hand = [own]
	assert.deepEqual(payFor(used, 0, own), [])
	assert.equal(settle(play(used, own)).insts[own].zone, 'play')
	const other = put(used, '01088', 'hand')
	assert.equal(resourcesOf(used, other).length > 0, true)

	// Skrull Business keeps what is discarded from the deck, until it is defeated
	const sk: Game = structuredClone(g)
	const scheme = put(sk, '56056', 'side')
	sk.insts[scheme].thr = 5
	const top = sk.players[0].deck.slice(0, 2)
	const milled = settle(run(sk, [{ k: 'mill', n: 2 }]))
	for (const u of top) assert.deepEqual([milled.insts[u].zone, milled.insts[u].host], ['removed', scheme])
	discard(milled, scheme, true)
	for (const u of top) assert.equal(milled.insts[u].zone, 'discard')

	// Fantastic Powers brings Super Skrull, attaches to him, and he attacks a hero
	const f: Game = structuredClone(g)
	// (the nemesis set is already set aside by newGame)
	const skrull = Object.values(f.insts).find((x) => x.code === '56055')!.uid
	const r = reveal(f, '56057')
	const after = settle(r.g)
	assert.equal(after.insts[skrull].zone, 'engaged')
	assert.deepEqual([after.insts[r.u].zone, after.insts[r.u].host], ['attached', skrull])
	assert.ok(after.insts[me].dmg > f.insts[me].dmg)
})

test('Wonder Man: events tuck under Ionic Physiology, add ATK, and pay costs', () => {
	const g = apply(ready(game('rhino', ['wonder_man'])), { t: 'flip', player: 0 })
	const me = g.players[0].ident
	const host = Object.values(g.insts).find((i) => i.zone === 'play' && i.code === '58002')!.uid
	const under = (x: Game) => Object.values(x.insts).filter((i) => i.zone === 'removed' && i.host === host)
	const drop = (x: Game, code: string) => {
		const u = put(x, code, 'hand')
		x.players[0].hand = x.players[0].hand.filter((c) => c !== u)
		x.players[0].discard.push(u)
		x.insts[u].zone = 'discard'
		return u
	}
	const does = (x: Game, code: string, k = 0, src = put(x, code, 'play')) => resolveSteps(x, parse(card(code)).abilities[k].steps, { area: 0, player: 0, src })
	// "What Are You?" fills it to three, never more
	const events = ['58003', '58004', '58005', '58003'].map((c) => drop(g, c))
	const atk = stat(g, me, 'atk')
	let x = resolveSteps(g, [{ k: 'ionic', do: 'tuck', fill: true }], { area: 0, player: 0, src: me })
	for (const u of events.slice(0, 3)) x = answer(x, u)
	assert.equal(under(x).length, 3)
	assert.equal(stat(x, me, 'atk'), atk + 3)
	assert.equal(x.queue.length, 0)
	// Sunglasses take one back; Jet Belt and Pacifism spend them
	const t = answer(resolveSteps(x, [{ k: 'ionic', do: 'take' }], { area: 0, player: 0, src: me }), events[0])
	assert.ok(t.players[0].hand.includes(events[0]))
	const belt = put(t, '58008', 'play')
	const used = apply(t, { t: 'ability', player: 0, uid: belt, ab: 1 })
	const u = used.queue.length ? answer(used, events[1]) : used
	assert.equal(under(u).length, 1)
	assert.equal(u.players[0].pool, 'e')
	// after a basic attack they all go
	assert.equal(under(does(u, '58001a', 0, me)).length, 0)
	// Pacifism: three tucked cards are one way to discard it
	const p = structuredClone(x)
	p.players[0].form = 'alter'
	const pac = put(p, '58025', 'play')
	let q = apply(p, { t: 'ability', player: 0, uid: pac, ab: 0 })
	q = answer(q, 1)
	for (const c of events.slice(0, 3)) if (q.queue.length) q = answer(q, c)
	assert.equal(under(q).length, 0)
	assert.equal(q.insts[pac].zone === 'play', false)
	// Ionic Physiology: play an energy event, tuck it and heal 1
	const h = structuredClone(g)
	h.insts[me].dmg = 3
	const ev = put(h, '58004', 'hand')
	let y = play(h, ev, [put(h, '58004', 'hand')])
	for (let n = 0; n < 6 && y.queue.length; n++) y = y.queue[0].kind === 'window' ? answer(y) : y.queue[0].kind === 'target' ? answer(y, y.areas[0].villain) : y
	assert.deepEqual(under(y).map((i) => i.uid), [ev])
	assert.equal(y.insts[me].dmg, 2)
})

test('Wonder Man: Energy Siphon, Mr. Hollywood, Grim Reaper', () => {
	const g = apply(ready(game('rhino', ['wonder_man'])), { t: 'flip', player: 0 })
	const me = g.players[0].ident
	// Energy Siphon from hand: 1 printed + 1 per damage
	const siphon = put(g, '58006', 'hand')
	assert.ok(actionsFor(g, 0, siphon).some((a) => a.intent.t === 'ability' && !a.why))
	let x = apply(g, { t: 'ability', player: 0, uid: siphon, ab: 0 })
	x = answer(x, 1)
	assert.equal(x.insts[me].dmg, g.insts[me].dmg + 2)
	assert.equal(x.players[0].pool, 'eee')
	assert.equal(x.insts[siphon].zone, 'discard')
	// Mr. Hollywood: counts as paid, never towards the cost
	const h = put(g, '58009', 'play')
	const o = apply(g, { t: 'ability', player: 0, uid: h, ab: 0 })
	assert.deepEqual([o.players[0].pool, o.players[0].over], ['', 'e'])
	// Death Cannot Die brings Grim Reaper out
	const d = reveal(g, '58029')
	const after = settle(d.g)
	const reaper = Object.values(after.insts).find((i) => i.code === '58026')!
	assert.equal(reaper.zone, 'engaged')
	// Brother vs. Brother: attacking him costs a card
	const b = structuredClone(after)
	put(b, '58027', 'side')
	b.insts[me].ex = false
	const hand = b.players[0].hand.length
	assert.ok(hand > 0)
	let q = apply(b, { t: 'basic', player: 0, power: 'attack', target: reaper.uid })
	if (q.queue.length) q = answer(q, q.players[0].hand[0])
	assert.equal(q.players[0].hand.length, hand - 1)
	b.players[0].hand = []
	assert.ok(!attackTargets(b, 0).includes(reaper.uid))
})

test('Echo: events tuck under her, Photographic Reflexes plays them, and Kingpin is found', () => {
	const g = settle(apply(ready(game('rhino', ['echo'])), { t: 'flip', player: 0 }))
	const me = g.players[0].ident
	const under = (x: Game) => Object.values(x.insts).filter((i) => i.zone === 'removed' && i.host === me)
	const does = (x: Game, code: string, k = 0, src = put(x, code, 'play')) => resolveSteps(x, parse(card(code)).abilities[k].steps, { area: 0, player: 0, src })
	const bin = (x: Game, code: string) => {
		const u = put(x, code, 'play')
		x.insts[u].zone = 'discard'
		x.players[0].discard.push(u)
		return u
	}
	// Watch and Learn: at most 3 stay
	let x = g
	for (let n = 0; n < 4; n++) {
		const u = bin(x, '60041')
		x = resolveSteps(x, [{ k: 'echo', do: 'tuck' }], { area: 0, player: 0, src: me, that: u })
	}
	if (x.queue.length) x = settle(apply(x, { t: 'answer', player: 0, value: (x.queue[0] as { options: number[] }).options[0] }))
	assert.equal(under(x).length, 3)
	// Study the Tape, then tuck a real event and play it with a Photographic Reflexes
	const y = structuredClone(g)
	const ev = bin(y, '60041')
	const t = resolveSteps(y, [{ k: 'echo', do: 'tuck' }], { area: 0, player: 0, src: me, that: ev })
	assert.deepEqual([under(t).length, asIfInHand(t, 0).length], [1, t.players[0].hand.some((u) => card(t.insts[u].code).n === 'Photographic Reflexes') ? 1 : 0])
	const mirror = put(t, '60040a', 'hand')
	assert.ok(asIfInHand(t, 0).includes(ev))
	assert.match(playProblem(t, 0, mirror)!, /tucked under Echo/)
	const played = settle(apply(t, { t: 'play', player: 0, uid: ev, pay: [] }))
	assert.deepEqual([played.insts[ev].zone, under(played).length], ['discard', 0])
	assert.ok(JSON.stringify(played.log).includes('discards Photographic Reflexes'))
	// Muscle Memory and The Rez
	const took = does(structuredClone(t), '60047')
	assert.equal(took.insts[ev].zone === 'hand' || took.queue.length > 0, true)
	const hurt = structuredClone(t)
	hurt.insts[me].dmg = 5
	assert.equal(does(hurt, '60042').insts[me].dmg, 5 - (card('60041').cost ?? 0))
	// Raised by the Kingpin / Master Manipulator
	const k = does(structuredClone(g), '60062', 0, put(g, '60062', 'side'))
	assert.ok(Object.values(k.insts).some((i) => i.code === '60061' && i.zone === 'engaged' && i.ctrl === 0))
	for (const c of ['60037a', '60040a', '60041', '60042', '60047', '60060', '60062']) assert.ok(!JSON.stringify(parse(card(c)).abilities).includes('"manual"'), c)
})

test("Spider-Ham's nemesis set: the Gobbler attacks and is found, counters go, the Glider picks a minion", () => {
	for (const c of ['30025', '30026', '30028']) assert.ok(!JSON.stringify(parse(card(c)).abilities).includes('"manual"'), c)
	const g = ready(game('rhino', ['spiderham']))
	const run = (t: Game, code: string, src: number) => {
		return settle(resolveSteps(t, parse(card(code)).abilities[0].steps, { area: 0, player: 0, src }))
	}
	const trap = structuredClone(g)
	const gob = Object.values(trap.insts).find((x) => x.code === '30026')!.uid // set aside with the nemesis set
	const found = run(trap, '30025', put(trap, '30025', 'side'))
	assert.equal(found.insts[gob].zone, 'engaged')
	const me = g.players[0].ident
	const t = structuredClone(g)
	t.insts[me].ctr = 2
	assert.equal(run(t, '30026', put(t, '30026', 'engaged')).insts[me].ctr, 0)
	const c = structuredClone(g)
	c.insts[me].conf = 1
	const before = JSON.stringify(c.log).length
	const after = run(c, '30028', put(c, '30028', 'side'))
	assert.equal(after.insts[me].conf, 1)
	assert.ok(JSON.stringify(after.log).length > before)
	assert.equal(parse(card('30027')).attach, 'The Green Gobbler or else a minion')
})

/** Spider-Ham in hero form with n toon counters and only these cards in hand */
function ham(n: number, hand: string[]) {
	const g = ready(game('rhino', ['spiderham']))
	const pl = g.players[0]
	pl.form = 'hero'
	for (const u of pl.hand) g.insts[u].zone = 'deck'
	pl.deck.push(...pl.hand)
	pl.hand = []
	Object.assign(g.insts[pl.ident], { code: '30001a', ctr: n })
	const uids = hand.map((c) => put(g, c, 'hand'))
	return { g, uids, me: pl.ident }
}
const setToons = (g: Game, n: number) => apply(g, { t: 'counters', player: 0, n })

test('Spider-Ham: toon counters pay as wild resources, but only the ones set aside', () => {
	const { g, uids: [hammer, spare], me } = ham(3, ['30010', '30011']) // costs 2; the other card is worth 1
	assert.match(playProblem(g, 0, hammer)!, /Tap 1 of your toon counters/)
	assert.equal(toonsToPlay(g, 0, hammer), 1)
	assert.throws(() => apply(g, { t: 'play', player: 0, uid: hammer, pay: [] }))
	const one = setToons(g, 1)
	assert.deepEqual([one.insts[me].ctr, one.players[0].pool, one.players[0].toons], [2, 'w', 1])
	assert.equal(playProblem(one, 0, hammer), null)
	const done = settle(apply(one, { t: 'play', player: 0, uid: hammer, pay: [] }))
	assert.deepEqual([done.insts[hammer].zone, done.insts[spare].zone, done.insts[me].ctr, done.players[0].pool], ['play', 'discard', 2, ''])
	// all three aside: two are spent instead of the card, the third goes back
	const more = settle(apply(setToons(g, 3), { t: 'play', player: 0, uid: hammer, pay: [] }))
	assert.deepEqual([more.insts[spare].zone, more.insts[me].ctr, more.players[0].pool, more.players[0].toons], ['hand', 1, '', undefined])
})

test('Spider-Ham: counters are never spent without asking, and backing out loses nothing', () => {
	const { g, uids: [hammer], me } = ham(2, ['30010', '30011', '30003'])
	const paid = settle(apply(g, { t: 'play', player: 0, uid: hammer, pay: [] })) // enough cards
	assert.deepEqual([paid.insts[me].ctr, paid.players[0].hand.length], [2, 0])
	const back = setToons(setToons(g, 2), 0)
	assert.deepEqual([back.insts[me].ctr, back.players[0].pool, back.players[0].toons, back.players[0].hand.length], [2, '', undefined, 3])
	assert.throws(() => setToons(g, 3))
	assert.throws(() => setToons(g, -1))
	// changing form or ending the turn with counters set aside puts them back too
	const flipped = settle(apply(setToons(g, 2), { t: 'flip', player: 0 }))
	assert.deepEqual([flipped.insts[me].ctr, flipped.players[0].pool], [2, ''])
	assert.throws(() => setToons(flipped, 1)) // the text is on his hero side only
	const over = apply(setToons(g, 2), { t: 'endTurn', player: 0 })
	assert.deepEqual([over.insts[me].ctr, over.players[0].pool], [2, ''])
	// other heroes' counters aren't resources
	const spidey = ready(game('rhino', ['spider_man']))
	spidey.players[0].form = 'hero'
	spidey.insts[spidey.players[0].ident].ctr = 2
	assert.throws(() => setToons(spidey, 1))
})

test('Spider-Ham: counters set aside still count for what the card does and for its own counter cost', () => {
	const { g, uids: [ham1, hog], me } = ham(2, ['30003', '30004'])
	const main = g.areas[0].main
	g.insts[main].thr = 5
	let t = apply(setToons(g, 2), { t: 'play', player: 0, uid: ham1, pay: [] }) // cost 0: removes 1 threat per counter
	t = settle(t)
	assert.deepEqual([t.insts[main].thr, t.insts[me].ctr], [3, 2])
	// Hogwashed: 1 counter as its cost, 1 as the resource
	put(t, '01101', 'engaged')
	const hogged = settle(apply(setToons(t, 1), { t: 'play', player: 0, uid: hog, pay: [] }))
	assert.equal(hogged.insts[me].ctr, 0)
	t.insts[me].ctr = 1
	assert.equal(toonsToPlay(t, 0, hog), 0) // not enough for both
	// Organic Webbing removes a counter, also when it was set aside
	const web = put(t, '30011', 'play')
	const readied = settle(apply(setToons(t, 1), { t: 'ability', player: 0, uid: web, ab: parse(card('30011')).abilities.findIndex((a) => a.timing === 'action') }))
	assert.deepEqual([readied.insts[me].ctr, readied.players[0].pool], [0, ''])
})

test('Spider-Ham: at its moment, a card only counters can pay for is offered with what it takes', () => {
	const { g, uids: [no], me } = ham(2, ['30005'])
	const treachery = CARDS.find((c) => c.t === 'treachery' && c.p === 'core')!.c
	const uid = put(g, treachery, 'side')
	g.insts[uid].owner = -1
	const asked = structuredClone(g)
	asked.jobs.push({ k: 'reveal', area: 0, player: 0, uid, step: 0, fromDeck: true })
	const q = setToons(asked, 0)
	assert.equal(q.queue[0]?.kind, 'window')
	const label = q.queue[0].kind === 'window' ? q.queue[0].options[0].label : ''
	assert.match(label, /spends 1 toon counter\)/)
	const declined = settle(apply(q, { t: 'answer', player: 0, value: null }))
	assert.deepEqual([declined.insts[me].ctr, declined.insts[no].zone], [2, 'hand'])
	const used = settle(apply(q, { t: 'answer', player: 0, value: 0 }))
	assert.deepEqual([used.insts[me].ctr, used.insts[no].zone], [0, 'discard'])
	const tapped = settle(apply(setToons(q, 1), { t: 'answer', player: 0, value: 0 }))
	assert.deepEqual([tapped.insts[me].ctr, tapped.insts[no].zone], [0, 'discard'])
})

test('Spider-Ham: "spend a resource" asks before it takes counters, and autoplay sets aside what it needs', () => {
	const { g, me } = ham(2, [])
	const q = resolveSteps(g, [{ k: 'spendRes', r: 'e', n: 1 }], { area: 0, player: 0, src: me })
	assert.equal(q.queue[0]?.kind, 'choose')
	assert.equal(settle(apply(q, { t: 'answer', player: 0, value: 0 })).insts[me].ctr, 1)
	assert.equal(settle(apply(q, { t: 'answer', player: 0, value: 1 })).insts[me].ctr, 2)
	assert.equal(settle(setToons(q, 1)).insts[me].ctr, 1)
	const auto = ham(2, ['30010'])
	const it = autoIntent(auto.g)!
	assert.deepEqual(it, { t: 'counters', player: 0, n: 2 })
	assert.equal(autoIntent(apply(auto.g, it))!.t, 'play')
})

test('SP//dr: the second card starts as the Suit, and swaps sides and exhaustion with the identity', () => {
	let g = ready(game('rhino', ['spdr']))
	const me = g.players[0].ident
	const other = Object.values(g.insts).find((x) => x.code === '31001b')!.uid
	assert.equal(g.insts[other].zone, 'play')
	// Peni exhausts the Suit to draw, so it comes up exhausted as the hero
	g.insts[other].ex = true
	g = apply(g, { t: 'flip', player: 0 })
	assert.deepEqual([g.insts[me].code, g.insts[other].code, g.insts[me].ex, g.insts[other].ex], ['31001a', '31002b', true, false])
	g.players[0].flippedThisRound = false
	g = apply(g, { t: 'flip', player: 0 })
	assert.deepEqual([g.insts[me].code, g.insts[other].code, g.insts[me].ex, g.insts[other].ex], ['31002a', '31001b', false, true])
	// an older save: the Suit as her alter-ego and no second card
	delete g.insts[other]
	g.players[0].alter = g.insts[me].code = '31001b'
	g.players[0].flippedThisRound = false
	g = apply(g, { t: 'flip', player: 0 })
	assert.deepEqual([g.players[0].alter, g.insts[me].code], ['31002a', '31001a'])
	assert.equal(Object.values(g.insts).filter((x) => x.code === '31002b' && x.zone === 'play').length, 1)
})

test("SP//dr: Peni's Maintenance exhausts the Suit and draws 2", () => {
	const g = ready(game('rhino', ['spdr']))
	const other = Object.values(g.insts).find((x) => x.code === '31001b')!.uid
	const n = g.players[0].hand.length
	const a = settle(apply(g, { t: 'ability', player: 0, uid: g.players[0].ident, ab: 1 }))
	assert.deepEqual([a.insts[other].ex, a.players[0].hand.length], [true, n + 2])
})

test('SP//dr: Aunt May & Uncle Ben, Ejection Protocol, SP//dr Command and Energy Drain', () => {
	const start = () => ready(game('rhino', ['spdr']))
	const use = (g: Game, uid: number, ab = 0) => apply(g, { t: 'ability', player: 0, uid, ab })
	// May & Ben: 3 cards as Peni, 2 as the hero; only SP//dr cards come back
	for (const hero of [false, true]) {
		let g = start()
		if (hero) g = apply(g, { t: 'flip', player: 0 })
		const may = put(g, '31007', 'play')
		const top = ['31004', '01088', '31006'].map((c) => put(g, c, 'hand'))
		g.players[0].hand = g.players[0].hand.filter((u) => !top.includes(u))
		for (const u of top) g.insts[u].zone = 'deck'
		g.players[0].deck.unshift(...top)
		g = use(g, may)
		assert.deepEqual(top.map((u) => g.insts[u].zone), ['hand', 'discard', hero ? 'deck' : 'hand'])
	}
	let g = apply(start(), { t: 'flip', player: 0 })
	const me = g.players[0].ident
	const link = put(g, '31011', 'play')
	const host = put(g, '31010', 'play')
	const command = put(g, '31009', 'play')
	// SP//dr Command: discard a card, then choose which Interface upgrade readies
	g.insts[link].ex = g.insts[host].ex = true
	g = use(g, command, 1)
	g = answer(g, g.players[0].hand[0])
	g = answer(g, link)
	assert.deepEqual([g.insts[link].ex, g.insts[host].ex], [false, true])
	// Ejection Protocol
	const eject = put(g, '31008', 'play')
	g.insts[me].dmg = 0
	g = use(g, eject)
	assert.equal(g.players[0].form, 'alter')
	assert.equal(g.insts[me].tough, 1)
	assert.equal(g.insts[link].ex, true)
	assert.equal(g.insts[me].dmg, 8) // 14 hit points, dial at 6
	// Energy Drain in hero form: 3 damage is a choice
	g = apply(start(), { t: 'flip', player: 0 })
	g = reveal(g, '31028').g
	assert.equal(g.queue[0].kind, 'choose')
	const hurt = answer(g, 1)
	assert.equal(hurt.insts[hurt.players[0].ident].dmg, 3)
	// with nothing to spend, spending isn't offered
	const broke = apply(start(), { t: 'flip', player: 0 })
	broke.players[0].hand = []
	const q = reveal(broke, '31028').g.queue[0]
	assert.ok(q.kind === 'choose' && q.options.length === 1)
})

test('SP//dr: Sync Ratio, VEN#m, Rapid Deployment, M.O.R.B.I.U.S. and Giant Monster Attack', () => {
	const start = () => {
		const g = ready(game('rhino', ['spdr']))
		g.players[0].form = 'hero'
		g.insts[g.players[0].ident].code = '31001a'
		return g
	}
	const add = (g: Game, code: string, zone: 'hand' | 'play' | 'engaged') => {
		const uid = g.next++
		g.insts[uid] = { ...structuredClone(g.insts[g.players[0].ident]), uid, code, zone, ex: false, dmg: 0, thr: 0, ctr: 0, owner: zone === 'engaged' ? -1 : 0, ctrl: 0 }
		if (zone === 'hand') g.players[0].hand.push(uid)
		return uid
	}
	const sync = (g: Game) => apply(g, { t: 'ability', player: 0, uid: g.players[0].ident, ab: 0 })
	// no Interface upgrade, nothing to use
	assert.throws(() => sync(start()))
	let g = start()
	const up = add(g, '31010', 'play')
	const rapid = add(g, '31005', 'hand')
	const other = add(g, '31005', 'hand')
	const main = g.areas[0].main
	g.insts[main].thr = 6
	g = settle(sync(g))
	assert.deepEqual([g.insts[up].ex, g.players[0].pool.length, g.players[0].sync], [true, 1, g.players[0].pool])
	g = settle(apply(g, { t: 'play', player: 0, uid: rapid, pay: [other], target: main }))
	assert.equal(g.bySync, 1)
	assert.equal(g.insts[main].thr, 0)
	// M.O.R.B.I.U.S.: one damage for the one resource generated
	g = start()
	add(g, '31010', 'play')
	add(g, '31027', 'engaged')
	g = settle(sync(g))
	assert.equal(g.insts[g.players[0].ident].dmg, 1)
	// VEN#m: a counter for the Sync Ratio resource in her cost
	g = start()
	add(g, '31010', 'play')
	const venom = add(g, '31003', 'hand')
	const pay = [1, 2, 3].map(() => add(g, '31005', 'hand'))
	g = settle(apply(settle(sync(g)), { t: 'play', player: 0, uid: venom, pay }))
	assert.equal(g.insts[venom].ctr, 1)
	// Giant Monster Attack: thwarting it takes an [energy] resource
	g = start()
	const monster = add(g, '31026', 'play')
	g.insts[monster].zone = 'side'
	g.insts[monster].thr = 4
	g.players[0].hand = []
	assert.ok(!thwartTargets(g, 0).includes(monster))
	const energy = add(g, '31006', 'hand')
	assert.ok(thwartTargets(g, 0).includes(monster))
	g = settle(apply(g, { t: 'basic', player: 0, power: 'thwart', target: monster }))
	assert.deepEqual([g.insts[monster].thr, g.players[0].hand.includes(energy)], [2, false])
})

test('aggression A-C: Browbeat, Angela, The Best Defense…, Bombshell, Training, Boom Boom, Bellerophon, Bambino, Coup de Grâce, Combo Move, Chain Reaction', () => {
	const pay = (g: Game) => [1, 2].map(() => put(g, '01088', 'hand'))
	// events: play one, answering targets with the first choice
	const cast = (code: string, g: Game) => {
		const u = put(g, code, 'hand')
		return settle(apply(g, { t: 'play', player: 0, uid: u, pay: pay(g) }))
	}
	const as = (g: Game, u: number, code: string) => {
		const ab = parse(card(code)).abilities[0]
		return settle(resolveSteps(g, ab.steps, { area: 0, player: 0, src: u }))
	}
	let f = fight()
	f.g = as(f.g, f.me, '15028')
	assert.equal(f.g.insts[f.v].dmg, 3) // 2 + stage I
	// Coup de Grâce: only a minion with an upgrade
	f = fight()
	let m = put(f.g, '01101', 'engaged')
	const coup = put(f.g, '56016', 'hand')
	assert.match(playProblem(f.g, 0, coup) ?? '', /upgrade/)
	put(f.g, '32043', 'attached', 0, m)
	f.g = as(f.g, coup, '56016')
	assert.notEqual(f.g.insts[m].zone, 'engaged')
	// Combo Move: 2 damage shared out
	f = fight()
	m = put(f.g, '01101', 'engaged')
	f.g = as(f.g, f.me, '63017')
	assert.equal(f.g.insts[m].dmg + f.g.insts[f.v].dmg, 2)
	// Chain Reaction: on to the next one only after a defeat
	f = fight()
	m = put(f.g, '01101', 'engaged')
	f.g.insts[m].dmg = 2
	f.g = cast('63018', f.g)
	assert.deepEqual([f.g.insts[m].zone === 'engaged', f.g.insts[f.v].dmg], [false, 2])
	// Bellerophon
	f = fight()
	m = put(f.g, '01101', 'engaged')
	f.g.insts[f.v].tough = 1
	f.g = as(f.g, put(f.g, '50018', 'play'), '50018')
	assert.deepEqual([f.g.insts[f.v].dmg, f.g.insts[f.v].tough, f.g.insts[m].zone === 'engaged'], [3, 0, false])
	// Boom Boom
	f = fight()
	const boom = put(f.g, '43013', 'play')
	f.g = settle(useIt(f.g, boom))
	assert.ok(f.g.insts[boom].ctr === 1 || f.g.insts[f.v].dmg === 1)
	// Angela: a minion from the top of the encounter deck, or she leaves
	f = fight()
	const angela = put(f.g, '18011', 'play')
	const top = f.g.areas[0].encDeck[0]
	f.g.insts[top].code = '01101'
	f.g = as(f.g, angela, '18011')
	assert.equal(f.g.insts[top].zone, 'engaged')
	f = fight()
	const alone = put(f.g, '18011', 'play')
	f.g = as(f.g, alone, '18011')
	assert.equal(f.g.insts[alone].zone, 'discard')
	// Bombshell: her ATK spread over the enemies
	f = fight()
	m = put(f.g, '01129', 'engaged')
	const shell = put(f.g, '29033', 'play')
	const atk = stat(f.g, shell, 'atk')
	f.g = settle(apply(f.g, { t: 'ally', player: 0, uid: shell, power: 'attack', target: m }))
	assert.equal(f.g.insts[shell].ex, true)
	assert.equal(f.g.insts[m].dmg + f.g.insts[f.v].dmg, atk)
	assert.ok(Math.abs(f.g.insts[m].dmg - f.g.insts[f.v].dmg) <= 1)
	// attaching: traits, one Training per ally, S.H.I.E.L.D. characters
	f = fight()
	const ally = put(f.g, '29033', 'play')
	assert.equal(parse(card('54018')).attach, 'a S.H.I.E.L.D. character')
	assert.ok(!attachTargets(f.g, 0, parse(card('32043')).attach!).includes(ally))
	const xman = put(f.g, '43013', 'play')
	f.g.insts[xman].code = CARDS.find((c) => c.t === 'ally' && /X-Men\./.test(c.tr ?? ''))!.c
	const training = put(f.g, '32043', 'hand')
	assert.ok(attachTargets(f.g, 0, parse(card('32043')).attach!, training).includes(xman))
	put(f.g, '32043', 'attached', 0, xman)
	assert.ok(!attachTargets(f.g, 0, parse(card('32043')).attach!, training).includes(xman))
	// The Best Defense…: ATK (2) stands in for DEF (3), so one more gets through
	const hurt = (hand: string[]) => {
		const d = attacked('spider_man', hand)
		const me = d.g.players[0].ident
		d.g.insts[d.g.areas[0].villain].bonus = { atk: 3 }
		let g = until(strike(d.g), 'defend')
		g = answer(g, me)
		if (hand.length) {
			assert.equal(g.queue[0]?.kind, 'window')
			g = answer(g, 0)
		}
		g = settle(g)
		return g.insts[me].dmg
	}
	const plain = hurt([])
	assert.equal(hurt(['25020', '01088', '01088']), plain + 1)
})

test('Aggression D-H: Enraged, Dust, Get Over Here!, Follow Through, Deathlok, Firepower, prerequisite and discount', () => {
	// Enraged: one more consequential damage
	let f = fight()
	let ally = put(f.g, '33012', 'play')
	put(f.g, '03031', 'attached', 0, ally)
	f.g = settle(apply(f.g, { t: 'ally', player: 0, uid: ally, power: 'attack', target: f.v }))
	assert.equal(f.g.insts[ally].dmg, (card('33012').ac ?? 0) + 1)
	// Dust: both minions take the hit
	f = fight()
	const a = put(f.g, '01101', 'engaged')
	const b = put(f.g, '01101', 'engaged')
	ally = put(f.g, '33012', 'play')
	f.g = apply(f.g, { t: 'ally', player: 0, uid: ally, power: 'attack', target: a })
	while (f.g.queue.length) f.g = answer(f.g, 0)
	const atk = card('33012').atk!
	for (const m of [a, b]) assert.equal(f.g.insts[m].zone === 'engaged' ? f.g.insts[m].dmg : atk, atk)
	// Get Over Here!: with Aerial, the minion comes to you
	assert.equal(parse(card('06014')).abilities[0].steps.at(-1)!.k, 'ifTrait')
	// Follow Through: 1 more excess damage spills over with overkill
	f = fight()
	put(f.g, '16045', 'play')
	const weak = put(f.g, '01101', 'engaged')
	const left = stat(f.g, weak, 'hp')
	f.g.insts[f.g.players[0].ident].bonus = { atk: 10 }

	f.g.players[0].form = 'hero'
	put(f.g, '54020', 'play')
	f.g.insts[f.g.players[0].ident].roundKw = [{ kw: 'overkill', while: 's.h.i.e.l.d. sidearm' }]
	f.g.insts[weak].tough = 0
	const hits = stat(f.g, f.g.players[0].ident, 'atk')
	f.g = settle(hit(f.g, weak))
	assert.equal(f.g.insts[weak]?.zone === 'engaged', false)
	assert.ok(hits > left)
	assert.equal(f.g.insts[f.v].dmg, hits - left + 1)
	// Firepower: each weapon exhausted picks an enemy for 3
	f = fight()
	const gun1 = CARDS.find((c) => c.n === 'S.H.I.E.L.D. Sidearm')!.c
	const guns = [put(f.g, gun1, 'play'), put(f.g, gun1, 'play')]
	const fire = put(f.g, '54014', 'hand')
	f.g = play(f.g, fire, ['01088', '01089', '01090'].map((c) => put(f.g, c, 'hand')))
	while (f.g.queue.length) f.g = answer(f.g, (f.g.queue[0] as { options?: number[] }).options?.[0] ?? 0)
	assert.ok(guns.every((u) => f.g.insts[u].ex))
	assert.equal(f.g.insts[f.v].dmg, 6)
	// Get Over Here!: the other player's minion engages the Aerial hero
	f = fight()
	const far = put(f.g, '01101', 'engaged')
	f.g.insts[far].ctrl = 1
	f.g = settle(resolveSteps(f.g, parse(card('06014')).abilities[0].steps.slice(1).map((x) => (x.k === 'ifTrait' ? x.yes[0] : x)), { area: 0, player: 0, src: f.g.players[0].ident, that: far }))
	assert.equal(f.g.insts[far].ctrl, 0)
	// Deathlok fetches his Sidearm
	f = fight()
	const side = CARDS.find((c) => c.n === 'S.H.I.E.L.D. Sidearm')!.c
	const gun = put(f.g, side, 'hand')
	f.g.players[0].hand = f.g.players[0].hand.filter((u) => u !== gun)
	f.g.players[0].discard.push(gun)
	f.g.insts[gun].zone = 'discard'
	const lok = put(f.g, '54013', 'hand')
	f.g = play(f.g, lok, ['01088', '01089', '01090'].map((c) => put(f.g, c, 'hand')))
	while (f.g.queue.length) f.g = answer(f.g, (f.g.queue[0] as { options?: number[] }).options?.[0] ?? 0)
	const got = Object.values(f.g.insts).find((x) => x.code === side && x.host === lok)
	assert.equal(got?.zone, 'attached')
	assert.equal(got?.ctr, 3)
	// Prerequisite and Discount
	f = fight()
	const flow = put(f.g, '63020', 'hand')
	assert.equal(parse(card('63020')).needs, 'martial artist')
	assert.match(playProblem(f.g, 0, flow) ?? '', /Martial Artist/)
	assert.deepEqual(parse(card('64030')).discount, { n: 1, traits: ['martial artist', 'soldier'] })
})

test('aggression I-P cards work by themselves', () => {
	const fight = () => {
		const g = ready(game())
		g.players[0].form = 'hero'
		const put = (code: string, zone: 'hand' | 'engaged' | 'deck') => {
			const u = Math.max(...Object.keys(g.insts).map(Number)) + 1
			g.insts[u] = { ...structuredClone(g.insts[g.players[0].ident]), uid: u, code, zone, owner: zone === 'engaged' ? -1 : 0, ctrl: zone === 'engaged' ? 0 : -1, dmg: 0, thr: 0, ex: false, tough: 0, stun: 0, conf: 0 }
			if (zone === 'hand') g.players[0].hand.push(u)
			if (zone === 'deck') g.players[0].deck.unshift(u)
			return u
		}
		return { g, put }
	}
	const run = (g: Game, code: string, src: number) => {
		let x = settle(resolveSteps(g, parse(card(code)).abilities.at(-1)!.steps, { area: 0, player: 0, src }))
		while (x.queue.length) x = settle(apply(x, autoIntent(x)!))
		return x
	}
	// Into the Fray: 6 damage on a 3 hit point minion removes 3 threat
	let f = fight()
	let foe = f.put('01101', 'engaged')
	f.g.insts[f.g.areas[0].main].thr = 5
	const hp = card('01101').hp!
	assert.equal(run(f.g, '13013', f.put('13013', 'hand')).insts[f.g.areas[0].main].thr, 5 - (6 - hp))
	// No Quarter: excess cards are discarded, Aggression ones come to hand
	f = fight()
	foe = f.put('01101', 'engaged')
	f.g.insts[foe].dmg = hp - 1
	const top = ['13013', '01088', '18013'].map((c) => f.put(c, 'deck')).reverse()
	const nq = f.put('28013', 'hand')
	let x = resolveSteps(f.g, parse(card('28013')).abilities.at(-1)!.steps, { area: 0, player: 0, src: nq })
	while (x.queue.length) x = apply(x, x.queue[0].kind === 'target' ? { t: 'answer', player: 0, value: foe } : autoIntent(x)!)
	for (const u of top) assert.equal(x.insts[u].zone, card(x.insts[u].code).f === 'aggression' ? 'hand' : 'discard')
	// Magik's choice and Plan of Attack's search are read
	assert.deepEqual(parse(card('32042')).abilities[0].steps, [{ k: 'shuffleMinion', trait: 'x-men' }])
	assert.deepEqual(parse(card('18013')).abilities[0].steps[0], { k: 'search', what: 'attack event', zone: 'deck', top: 4, alterTop: 7, then: 'hand' })
	assert.equal(parse(card('61034')).keywords.starting, true)
	// Keep Up the Pressure lasts to the end of the phase
	f = fight()
	const kept = run(f.g, '46018', f.put('46018', 'hand'))
	assert.equal(kept.eventDamage, 1)
	assert.equal(kept.later?.some((l) => l.steps[0].k === 'eventDamage'), true)
})

test('Starting cards begin in the opening hand; Nerve Strike offers stun or confuse', () => {
	const deck = [...deckCodes(starterDeck('spider_man', 'aggression', null, 1)), '61034']
	const sc = scenarios().find((s) => s.id === 'rhino')!
	const g = newGame({ mode: 'coop', seed: 1, players: [{ name: 'P1', hero: 'spider_man', deck, area: 0 }], areas: [{ scenario: 'rhino', modular: sc.modular.slice(0, sc.modularCount), expert: false }] })
	const hand = g.players[0].hand
	assert.equal(hand.length, 6)
	assert.ok(hand.some((u) => g.insts[u].code === '61034'))
	assert.equal(parse(card('63019')).abilities.at(-1)!.steps.at(-1)!.k, 'choose')
})

test('"Limit twice per round": Shang-Chi spends two ring counters, then waits for the next round', () => {
	const f = fight()
	const foe = put(f.g, '01101', 'engaged')
	const u = put(f.g, '63015', 'play')
	f.g.insts[u].ctr = 10
	const once = (g: Game) => {
		let x = useIt(g, u)
		while (x.queue.length && x.queue[0].kind === 'target') x = apply(x, { t: 'answer', player: 0, value: foe })
		return x
	}
	const two = once(once(f.g))
	assert.equal(two.insts[u].ctr, 8)
	assert.equal(two.insts[foe].dmg, 2)
	assert.throws(() => useIt(two, u))
	// the last counter does not make him leave play
	f.g.insts[u].ctr = 1
	assert.equal(once(f.g).insts[u].zone, 'play')
})

test('Aggression T-Z: Thor, Throg, Two-Gun Kid, Team Strike and Target Spotter', () => {
	for (const c of ['25013', '25014', '32045', '51038', '56010']) assert.ok(!parse(card(c)).abilities.some((a) => a.steps.some((q) => q.k === 'manual')), c)
	/** take every offer; pick `want` when it is one of the choices */
	const drive = (g: Game, want: number[] = []) => {
		for (let n = 0; g.queue.length && n < 60; n++) {
			const q = g.queue[0]
			const value = q.kind === 'window' ? 0 : 'options' in q ? (want.find((u) => (q.options as unknown[]).includes(u)) ?? (q.options as number[])[0]) : (autoIntent(g) as { value: number }).value
			g = apply(g, { t: 'answer', player: q.who, value })
			const at = want.indexOf(value as number)
			if (at >= 0) want.splice(at, 1)
		}
		return g
	}
	const attack = (g: Game, uid: number, target: number) => apply(g, { t: 'ally', player: 0, uid, power: 'attack', target })
	// Two-Gun Kid hits two enemies with one basic attack
	let f = fight()
	const [a, b] = [put(f.g, '01101', 'engaged'), put(f.g, '01101', 'engaged')]
	const kid = put(f.g, '56010', 'play')
	let g = drive(attack(f.g, kid, a), [b])
	assert.ok(g.insts[a].dmg > 0)
	assert.equal(g.insts[b].dmg, g.insts[a].dmg)
	// Thor: every minion engaged with that player
	f = fight()
	const [c, d] = [put(f.g, '01101', 'engaged'), put(f.g, '01101', 'engaged')]
	const thor = put(f.g, '25013', 'play')
	put(f.g, '01088', 'hand') // Energy
	g = drive(attack(f.g, thor, c))
	const hurt = (x: Game, u: number) => x.insts[u].dmg > 0 || x.insts[u].zone !== 'engaged'
	assert.ok(hurt(g, c))
	assert.ok(hurt(g, d))
	assert.equal(g.insts[f.v].dmg, f.g.insts[f.v].dmg)
	// Team Strike: the hero's ATK plus the exhausted X-Men ally's, shared among enemies
	f = fight()
	const foe = put(f.g, '01101', 'engaged')
	const x = put(f.g, '32002', 'play')
	g = drive(run(f.g, '32045', f.me), [x])
	assert.equal(g.insts[x].ex, true)
	assert.equal(g.insts[f.v].dmg - f.g.insts[f.v].dmg + g.insts[foe].dmg, stat(f.g, f.me, 'atk') + stat(f.g, x, 'atk'))
	// Throg: tough only with a minion on you
	f = fight()
	const throg = put(f.g, '25014', 'play')
	assert.equal(run(f.g, '25014', throg).insts[throg].tough, 0)
	put(f.g, '01101', 'engaged')
	assert.equal(run(f.g, '25014', throg).insts[throg].tough, 1)
	// Target Spotter: a held minion does not activate
	f = fight()
	const spot = put(f.g, '51038', 'play')
	f.g.insts[spot].ctr = 2
	const m = put(f.g, '01101', 'engaged')
	g = drive(resolveSteps(f.g, parse(card('51038')).abilities[0].steps, { area: 0, player: 0, src: spot, that: m }))
	assert.equal(g.insts[m].held, true)
	const hp = g.insts[f.me].dmg
	const after = drive(resolveSteps(g, [{ k: 'activate', mode: 'attack', minions: true }], { area: 0, player: 0, src: f.v }))
	// (the villain still does)
	assert.ok(!after.log.slice(g.log.length).some((l) => /Hydra Mercenary (attacks|schemes)/i.test(JSON.stringify(l))))
	assert.ok(after.insts[f.me].dmg >= hp)
})

test('Justice A-C: Beat Cop, Crisis Averted, Befuddle, Cloak, Captain Marvel, Backstab, eased allies', () => {
	for (const c of ['10029', '15012', '17029', '33033', '60020', '61015', '63035']) assert.ok(!parse(card(c)).abilities.some((a) => a.steps.some((q) => q.k === 'manual')), c)
	const does = (c: string, k = 0) => parse(card(c)).abilities[k].steps
	const at = (src: number, extra: object = {}) => ({ area: 0, player: 0, src, ...extra })
	// Beat Cop: the threat moves onto him
	let f = fight()
	const main = f.g.areas[0].main
	f.g.insts[main].thr = 5
	const cop = put(f.g, '10029', 'play')
	let g = settle(resolveSteps(f.g, does('10029'), at(cop)))
	assert.equal(g.insts[main].thr, 4)
	assert.equal(g.insts[cop].thr, 1)
	// Cloak finds Dagger
	const dagger = put(f.g, '60021', 'hand')
	g = settle(resolveSteps(f.g, does('60020'), at(cop)))
	assert.equal(g.insts[dagger].zone, 'play')
	// Befuddle: THW for ATK
	f = fight()
	const m = put(f.g, '01101', 'engaged')
	put(f.g, '33033', 'attached', 0, m)
	const me = f.g.players[0].ident
	g = apply(f.g, { t: 'basic', player: 0, power: 'attack', target: m })
	for (let n = 0; g.queue.length && n < 9; n++) g = answer(g, g.queue[0].kind === 'window' ? 0 : (autoIntent(g) as { value: number }).value)
	assert.equal(g.insts[m].dmg, stat(f.g, me, 'thw'))
	// Chamber: one less consequential damage against a confused enemy
	const hurt = (conf: number) => {
		const h = fight()
		const foe = put(h.g, '01101', 'engaged')
		h.g.insts[foe].conf = conf
		const ch = put(h.g, '47011', 'play')
		return settle(apply(h.g, { t: 'ally', player: 0, uid: ch, power: 'attack', target: foe })).insts[ch].dmg
	}
	assert.equal(hurt(0) - hurt(1), 1)
	// Captain Marvel: two printed [energy] also confuses
	f = fight()
	const deck = f.g.players[0].deck
	const energy = put(f.g, '01088', 'hand')
	f.g.players[0].hand = f.g.players[0].hand.filter((u) => u !== energy)
	f.g.insts[energy].zone = 'deck'
	deck.unshift(energy)
	f.g.insts[f.g.areas[0].main].thr = 5
	const cm = put(f.g, '61015', 'play')
	g = settle(resolveSteps(f.g, does('61015'), at(cm)))
	assert.equal(g.insts[f.g.areas[0].main].thr, 3)
	assert.equal(g.insts[f.v].conf, 1)
})

test('Justice A-C: Crisis Averted paid with [mental] gets past a crisis icon; Agile Flight and Backstab', () => {
	const thwarted = (paid: string) => {
		const f = fight()
		const main = f.g.areas[0].main
		f.g.insts[main].thr = 6
		put(f.g, '01108', 'side') // Crowd Control (crisis)
		const ev = put(f.g, '15012', 'hand')
		f.g.paid = paid
		const r = settle(resolveSteps(f.g, parse(card('15012')).abilities[0].steps, { area: 0, player: 0, src: ev }))
		return r.insts[main].thr
	}
	assert.equal(thwarted('p'), 6)
	assert.equal(thwarted('m'), 0)
	assert.deepEqual(parse(card('17029')).abilities[0].steps, [{ k: 'split', of: 'thwart', n: 5 }])
	assert.deepEqual(parse(card('63035')).abilities.find((a) => a.timing === 'boost')!.steps, [{ k: 'dmg', n: 2, to: 'that' }])
})

test('Justice D-H (first part): Eros, Firebird, Husk, Dagger and Cloak, De-escalation', () => {
	// Eros: one minion for each [mental] spent
	const confused = (paid: string) => {
		const f = fight()
		const a = put(f.g, '01101', 'engaged')
		const b = put(f.g, '01101', 'engaged')
		f.g.paid = paid
		const r = settle(resolveSteps(f.g, parse(card('22011')).abilities[0].steps, { area: 0, player: 0, src: put(f.g, '22011', 'play') }))
		return r.insts[a].conf + r.insts[b].conf
	}
	assert.equal(confused('pp'), 0)
	assert.equal(confused('mp'), 1)
	assert.equal(confused('mm'), 2)
	// Firebird: a rebirth counter only if overpaid
	const reborn = (paid: string) => {
		const f = fight()
		const bird = put(f.g, '58012', 'play')
		f.g.paid = paid
		const ab = parse(card('58012')).abilities.find((a) => a.timing === 'forcedResponse')!
		return settle(resolveSteps(f.g, ab.steps, { area: 0, player: 0, src: bird })).insts[bird].ctr
	}
	assert.equal(reborn('pp'), 0)
	assert.equal(reborn('ppp'), 1)
	// … and by really playing her with more than her cost
	const played = (cards: string[]) => {
		const f = fight()
		const bird = put(f.g, '58012', 'hand')
		const pay = cards.map((c) => put(f.g, c, 'hand'))
		return settle(apply(f.g, { t: 'play', player: 0, uid: bird, pay })).insts[bird].ctr
	}
	assert.equal(played(['01088']), 0)
	assert.equal(played(['01088', '01089']), 1)
	assert.ok(!JSON.stringify(parse(card('47012'))).includes('manual'))
	// Dagger: with Cloak in play, no acceleration icon from him and 1 less damage to her
	const pair = (cloak: boolean) => {
		const f = fight()
		const dagger = put(f.g, '60021', 'play')
		if (cloak) put(f.g, '60020', 'play')
		const foe = put(f.g, '01101', 'engaged')
		const r = settle(apply(f.g, { t: 'ally', player: 0, uid: dagger, power: 'attack', target: foe }))
		return { dmg: r.insts[dagger].dmg, acc: icons(r, 0, 'acc') }
	}
	assert.equal(pair(false).dmg - pair(true).dmg, 1)
	assert.equal(pair(true).acc, pair(false).acc)
	// De-escalation: one token off the main scheme, never below none
	for (const [had, left] of [[2, 1], [0, 0]]) {
		const f = fight()
		f.g.insts[f.main].ctr = had
		const r = settle(resolveSteps(f.g, parse(card('60024')).abilities[0].steps, { area: 0, player: 0, src: f.me }))
		assert.equal(r.insts[f.main].ctr, left)
	}
})

test('Justice D-H (second part): Even the Odds, Everywhere All at Once, Grapnel Launcher, Ghost Rider', () => {
	const ab = (code: string) => parse(card(code)).abilities[0]
	const side = (g: Game, thr: number) => {
		const u = put(g, '16026', 'side', -1)
		g.insts[u].thr = thr
		return u
	}
	const run = (f: ReturnType<typeof fight>, steps: Parameters<typeof resolveSteps>[1], src: number, that?: number) =>
		resolveSteps(f.g, steps, { area: 0, player: 0, src, ...(that === undefined ? {} : { that }) })

	// Even the Odds: 1 damage for each side scheme it empties
	const a = fight()
	side(a.g, 1)
	const big = side(a.g, 5)
	const before = a.g.insts[a.v].dmg
	const r = settle(run(a, ab('30014').steps, put(a.g, '30014', 'play')))
	assert.equal(r.insts[big].thr, 4)
	assert.equal(r.insts[a.v].dmg - before, 1)

	// Everywhere All at Once: 2 from each chosen scheme, 3 if overpaid; may stop early
	assert.ok(ab('58018').cost.some((c) => c.k === 'res' && c.max === 'X'))
	const spread = (paid: string, picks: number) => {
		const f = fight()
		const s = [side(f.g, 5), side(f.g, 5), side(f.g, 5)]
		f.g.insts[f.main].thr = 0
		f.g.paid = paid
		const src = put(f.g, '58018', 'play')
		let g = resolveSteps(f.g, ab('58018').steps, { area: 0, player: 0, src, paid: { n: paid.length, cards: [] } })
		for (let k = 0; k < picks; k++) g = answer(g, s[k])
		if (g.queue[0]?.why === 'pick') g = answer(g, null)
		return s.map((u) => g.insts[u].thr)
	}
	assert.deepEqual(spread('pp', 2), [3, 3, 5])
	assert.deepEqual(spread('pp', 1), [2, 5, 5])

	// Grapnel Launcher: an exhausted hero still thwarts for +1, past a crisis icon
	const c = fight()
	c.g.insts[c.me].ex = true
	c.g.insts[c.main].thr = 6
	const crisis = put(c.g, '01108', 'side', -1)
	c.g.insts[crisis].thr = 3
	assert.ok(!thwartTargets(c.g, 0).includes(c.main))
	let g = run(c, ab('61023').steps, put(c.g, '61023', 'play'))
	const thw = stat(g, c.me, 'thw')
	g = settle(answer(g, c.main))
	assert.equal(g.insts[c.main].thr, 6 - thw - 1)

	// Ghost Rider: 1 [energy] for a minion, 2 for the villain
	const zap = (cards: string[], villain: boolean) => {
		const f = fight()
		for (const code of cards) put(f.g, code, 'hand')
		const t = villain ? f.v : put(f.g, '01101', 'engaged')
		return settle(run(f, ab('60022').steps, put(f.g, '60022', 'play'), t)).insts[t].conf
	}
	assert.equal(zap([], false), 0)
	assert.equal(zap(['01088'], false), 1)
})

test('a set name shared by two boxes means the one from the scenario own box', () => {
	const sets = (id: string) => {
		const s = scenarios().find((x) => x.id === id)!
		return [s.sets, s.modular]
	}
	assert.deepEqual(sets('loki'), [['loki', 'infinity_gauntlet'], ['frost_giants', 'enchantress']])
	assert.deepEqual(sets('sinister_six'), [['sinister_six', 'guerrilla_tactics'], []])
	assert.deepEqual(sets('enchantress_villain'), [['enchantress_villain'], ['trickster_magic']])
	assert.deepEqual(sets('taskmaster'), [['taskmaster', 'hydra_patrol'], ['weap_master']])
	assert.deepEqual(sets('thunderbolts'), [['thunderbolts'], []])
})

test('Four Horsemen: all four in a row, the active counter passes, and all four must fall', () => {
	let g = ready(game('four_horsemen', ['spider_man', 'she_hulk']))
	const row = () => g.areas[0].villains!
	assert.equal(row().length, 4)
	assert.equal(new Set(row().map((u) => g.insts[u].code)).size, 4)
	assert.ok(row().every((u) => g.insts[u].zone === 'villain'))
	assert.equal(g.areas[0].villain, row()[0])
	assert.equal(Object.values(g.insts).filter((x) => x.zone === 'side' && card(x.code).st === 'four_horsemen').length, 2)
	// every activation (two in the villain phase, more from cards) passes the counter one seat along
	for (const p of g.players) g = apply(g, { t: 'endTurn', player: p.id })
	let n = 0
	while (g.phase !== 'over' && !(g.phase === 'player' && g.round === 2) && n++ < 200) g = apply(g, autoIntent(g)!)
	const moves = g.log.filter((l) => l.t.startsWith('The active counter moves')).length
	assert.ok(moves >= 2)
	assert.equal(g.areas[0].villain, row()[moves % 4])
	for (const u of row().slice(0, 3)) g.insts[u].dmg = 999
	g = apply(g, { t: 'endTurn', player: g.active })
	assert.equal(g.areas[0].result, undefined)
	g.insts[row()[3]].dmg = 999
	g = apply(g, autoIntent(g)!)
	assert.equal(g.areas[0].result, 'win')
})

test("Rhino: I'm Tough only surges when he already was, Stampede stuns whoever it hurts; Total Annihilation's overkill counts", () => {
	const { g, me, v } = fight()
	g.insts[v].tough = 0
	stack(g, ['01086', '01104'])
	const surged = (a: Game, from: Game) => a.log.slice(from.log.length).some((l) => /^Surge/.test(l.t))
	const once = settle(revealCard(g, encCard(g, '01105')))
	assert.deepEqual([once.insts[v].tough, surged(once, g)], [1, false])
	const again = settle(revealCard(once, encCard(once, '01105')))
	assert.deepEqual([again.insts[v].tough, surged(again, once)], [1, true])
	const run = (x: Game) => settle(revealCard(x, encCard(x, '01106')))
	assert.equal(run(g).insts[me].stun, 1)
	g.insts[me].tough = 1
	const safe = run(g)
	assert.deepEqual([safe.insts[me].stun, safe.insts[me].tough], [0, 0]) // no damage, no stun
	for (const c of ['24054', '21120']) {
		const steps = parse(card(c)).abilities.find((a) => a.steps.some((s) => s.k === 'activate' && s.mode === 'attack'))!.steps
		const a = resolveSteps(g, steps, { area: 0, player: 0, src: v })
		const job = a.jobs.find((j) => j.k === 'activate')
		assert.ok(job?.k === 'activate' && job.gains.includes('overkill'), c)
	}
})
