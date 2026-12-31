// The tutorial's fifth chapter, "Allies": attack and thwart with them, what that costs them, no more than three, and letting one take Rhino's hit.
// It starts in round 3, after two rounds played out in `setup` that leave Jessica Jones, Daredevil and a worn-out Mockingbird on the table.
// (Not Nick Fury: leaving at the end of the round is still done by hand.)
import { card } from '../data/data'
import { allyLimit, apply, payFor, playProblem, stat, threshold, type Game } from '../engine/engine'
import { held, inHand, me, onTop, stackHand, tile, type LessonStep } from './lesson'

const CAT = '01002'
const DAREDEVIL = '01058'
const JESSICA = '01059'
const MOCKINGBIRD = '01083'
// Mockingbird and the three cards that pay for her
const ROUND1 = [MOCKINGBIRD, '01065', '01063', '01006']
// Daredevil (The Power of Justice pays double for him, twice), Jessica Jones and the three cards that pay for her
const ROUND2 = [DAREDEVIL, '01062', '01062', JESSICA, '01008', '01008', '01092']
// Black Cat (a resource card pays); Spider-Tracer has no minion to go on
export const ALLIES_HAND = [CAT, '01088', '01090', '01007', '01007']
// Nothing here interrupts Rhino or his cards. Black Cat turns over the first two of DRAWS3: no brain symbol.
const DRAWS = ['01087', '01064', '01091', '01093', '01063', '01086']
const DRAWS3 = ['01060', '01093', '01064', '01005', '01063', '01005', '01086', '01091']
// Round 1 (Rhino is stunned): Advance, no boost. Round 2: no boost, then the same. Round 3: Shocker (boost 2), Hard to Keep Down
const ENCOUNTERS = ['01186', '01187', '01105', '01186', '01105', '01103', '01104']

export function alliesSetup(g: Game): Game {
	const deck = (codes: string[]) => (g.players[0].deck = onTop(g, g.players[0].deck, codes))
	const play = (code: string) => (g = apply(g, { t: 'play', player: 0, uid: held(g, code)!, pay: [] }))
	/** Mockingbird attacks, and the turn ends. */
	const end = () => {
		g = apply(g, { t: 'ally', player: 0, uid: ally(g, MOCKINGBIRD)!.uid, power: 'attack', target: g.areas[0].villain })
		g = apply(g, { t: 'endTurn', player: 0, discard: [] })
	}
	stackHand(g, ROUND1)
	deck(DRAWS)
	g.areas[0].encDeck = onTop(g, g.areas[0].encDeck, ENCOUNTERS)
	g = apply(g, { t: 'mulligan', player: 0, cards: [] })
	g = apply(g, { t: 'flip', player: 0 })
	play(MOCKINGBIRD)
	end()
	stackHand(g, ROUND2)
	deck(DRAWS)
	play(DAREDEVIL)
	play(JESSICA)
	end()
	g = apply(g, { t: 'answer', player: 0, value: null })
	stackHand(g, ALLIES_HAND)
	deck(DRAWS3)
	return g
}

const mine = (g: Game) => g.phase === 'player' && g.round === 3
const ally = (g: Game, code: string) => Object.values(g.insts).find((x) => x.code === code && x.zone === 'play')
/** A fourth ally: one must go. */
const crowded = (g: Game) => mine(g) && g.queue[0]?.kind === 'allyLimit'
/** This ally is on the table and hasn’t done anything yet. */
const ready = (g: Game, code: string) => mine(g) && !crowded(g) && ally(g, code)?.ex === false
const threat = (g: Game) => g.insts[g.areas[0].main].thr
const left = (g: Game) => stat(g, me(g).uid, 'hp') - me(g).dmg
const can = (g: Game) => {
	const u = held(g, CAT)
	return mine(g) && !crowded(g) && u !== undefined && !playProblem(g, 0, u)
}
const pays = (g: Game) => (payFor(g, 0, held(g, CAT)!) ?? []).map((u) => card(g.insts[u].code).n).join(' and ')
/** Rhino is attacking: the question who defends is open. */
const attacked = (g: Game) => g.round === 3 && g.queue[0]?.kind === 'defend'

/** Everything there is to do, in order. */
const TODO: [string, (g: Game) => boolean][] = [
	['jessica', (g) => ready(g, JESSICA)],
	['daredevil', (g) => ready(g, DAREDEVIL) && threat(g) > 0],
	['mockingbird', (g) => ready(g, MOCKINGBIRD)],
	['cat', can],
	['limit', crowded],
	['bargain', (g) => ready(g, CAT)],
	['end', mine],
	['block', attacked],
]
/** The first thing before step `key` that was undone. */
const undone = (key: string) => (g: Game) => {
	for (const [k, open] of TODO) {
		if (k === key) return null
		if (open(g)) return k
	}
	return null
}

export const ALLIES: LessonStep[] = [
	{
		key: 'story',
		title: 'You’re not alone',
		body: (g) => `Round 3. Rhino’s plan is at ${threat(g)} threat of ${threshold(g, 0)}. But Jessica Jones, Daredevil and Mockingbird are here to help.`,
		next: true,
	},
	{
		key: 'numbers',
		title: 'An ally is a small hero',
		body: 'Jessica Jones has a THW, an ATK and hit points of her own. Once a round she can attack or thwart, and you can still do that too.',
		target: (g) => tile(ally(g, JESSICA)?.uid),
		skip: (g) => !mine(g),
		next: true,
	},
	{
		key: 'jessica',
		title: 'Send in Jessica',
		body: 'She hits as hard as Spider-Man: 2 damage. Nothing to pay, no card needed.',
		target: (g) => tile(ally(g, JESSICA)?.uid),
		done: (g) => !ready(g, JESSICA),
		todo: 'Tap Jessica Jones, then “Attack (2)”',
	},
	{
		key: 'price',
		title: 'It wears them out',
		body: 'She is exhausted, and took 1 damage for it. That price is printed under her ATK and THW. An ally with no hit points left is discarded.',
		target: (g) => tile(ally(g, JESSICA)?.uid),
		back: undone('daredevil'),
		skip: (g) => !mine(g) || !ally(g, JESSICA)?.dmg,
		next: true,
	},
	{
		key: 'daredevil',
		title: 'Now stop that plan',
		body: 'Daredevil clears 2 threat when he thwarts, twice as much as Spider-Man. His Response also deals 1 damage to an enemy.',
		target: (g) => tile(ally(g, DAREDEVIL)?.uid),
		back: undone('daredevil'),
		done: (g) => !ready(g, DAREDEVIL) || !threat(g),
		todo: 'Tap Daredevil, then “Thwart (2)”',
	},
	{
		key: 'mockingbird',
		title: 'One last punch',
		body: 'Mockingbird has fought for two rounds and has 1 hit point left. If she attacks now she is out, but her damage still counts.',
		target: (g) => tile(ally(g, MOCKINGBIRD)?.uid),
		back: undone('mockingbird'),
		done: (g) => !ready(g, MOCKINGBIRD),
		todo: 'Tap Mockingbird, then “Attack (1)”',
	},
	{
		key: 'cat',
		title: 'Three is the limit',
		body: (g) => `You can only have ${allyLimit(g, 0)} allies. Play a fourth, and one must go. Now there is room for Black Cat! She costs 2. Paying now: ${pays(g)}.`,
		target: (g) => inHand(g, CAT),
		back: undone('cat'),
		done: (g) => !can(g),
		todo: 'Drag Black Cat up onto the table',
	},
	{
		// only if she came while the other three were still there
		key: 'limit',
		title: 'One too many',
		body: 'You can only have 3 allies, and now there are 4. Pick the one you need least, like one who is nearly out of hit points.',
		target: () => '.tray.prompt',
		back: undone('limit'),
		done: (g) => !crowded(g),
		todo: 'Tap an ally to discard',
	},
	{
		key: 'bargain',
		title: 'Straight into action',
		body: 'An ally can act in the turn she arrives. And look: thwarting costs Black Cat 1 hit point, but attacking costs her nothing!',
		target: (g) => tile(ally(g, CAT)?.uid),
		back: undone('bargain'),
		done: (g) => !ready(g, CAT),
		todo: 'Tap Black Cat, then “Attack (1)”',
	},
	{
		key: 'end',
		title: 'Ready for Rhino',
		body: (g) => `${me(g).ex ? '' : 'Spider-Man can still attack or thwart, if you like. '}When your turn ends, all your allies get ready again: just in time.`,
		target: () => '.handbar .acts .end',
		back: undone('end'),
		done: (g) => !mine(g),
		todo: 'Tap “End turn”, then once more',
	},
	{
		key: 'block',
		title: 'Take the hit for me!',
		body: (g) => `An ally can defend for you, and then takes all the damage. Pick one you can do without${ally(g, JESSICA)?.dmg ? ': Jessica is a good choice' : ''}.`,
		target: () => '.tray.prompt',
		back: undone('block'),
		done: (g) => !attacked(g),
		todo: 'Tap an ally who “takes the hit”',
	},
	{
		key: 'blocked',
		title: 'Not a scratch',
		body: (g) => `Rhino hit for 4, more than your ally had left. The rest is lost: it doesn’t reach you, unless a card says “overkill”. You still have ${left(g)} hit points.`,
		target: (g) => tile(me(g).uid),
		back: undone('over'),
		// he took it himself, or defended
		skip: (g) => g.round !== 4 || g.phase !== 'player' || me(g).dmg !== 2 || me(g).ex,
		next: true,
	},
	{
		key: 'recap',
		title: 'A good team',
		body: 'Use your allies every round, and let one who is nearly out of hit points block. One who blocks and survives is still exhausted in your next turn.',
		back: undone('over'),
		next: true,
	},
]
