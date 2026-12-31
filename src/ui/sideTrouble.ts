// The tutorial's seventh chapter, "Minions and side schemes": guard, the crisis, hazard and acceleration icons, and what to deal with first.
// It starts in round 3: `setup` plays two rounds that bring Breakin' & Takin', a Hydra Mercenary and Crowd Control. In round 4 Bomb Scare and a Hydra Bomber follow.
import { card } from '../data/data'
import { apply, payFor, playProblem, stat, threshold, type Game } from '../engine/engine'
import { held, inHand, me, onTop, stackHand, tile, type LessonStep } from './lesson'

const TRACER = '01007'
const HAYMAKER = '01087'
const JESSICA = '01059'
const MERCENARY = '01101'
const BOMBER = '01110'
const HAZARD = '01107'
const CRISIS = '01108'
const ACCEL = '01109'
// Three cards to pay with: one for Spider-Tracer, two for Haymaker (it comes last, or the game would spend it)
export const TROUBLE_HAND = ['01092', '01091', '01006', TRACER, HAYMAKER]
// Nothing here interrupts Rhino or his cards
const DRAWS = ['01063', '01064', '01086', '01008']
// Jessica Jones, and Energy with one more to pay for her
const DRAWS3 = ['01088', '01008', '01064', JESSICA, '01093', '01065', '01086']
// Round 1 (Peter, Rhino schemes): no boost, Breakin' & Takin'. Round 2: no boost, Hydra Mercenary, Crowd Control.
// Round 3: no boost, Bomb Scare and, if the hazard icon is still there, a Hydra Bomber
const ENCOUNTERS = ['01186', HAZARD, '01187', MERCENARY, CRISIS, '01105', ACCEL, BOMBER, '01104']

export function sideTroubleSetup(g: Game): Game {
	const deck = (codes: string[]) => (g.players[0].deck = onTop(g, g.players[0].deck, codes))
	const end = () => (g = apply(g, { t: 'endTurn', player: 0, discard: [] }))
	stackHand(g, ['01063', '01064', '01065', '01093', '01008', '01002'])
	deck(DRAWS)
	g.areas[0].encDeck = onTop(g, g.areas[0].encDeck, ENCOUNTERS)
	g = apply(g, { t: 'mulligan', player: 0, cards: [] })
	end()
	g = apply(g, { t: 'flip', player: 0 })
	end()
	while (g.queue[0]) g = apply(g, { t: 'answer', player: 0, value: null }) // takes the hit
	stackHand(g, TROUBLE_HAND)
	deck(DRAWS3)
	return g
}

const mine = (g: Game) => g.phase === 'player' && g.round === 3
const after = (g: Game) => g.phase === 'player' && g.round === 4
/** Spider-Man can still attack or thwart by himself. */
const fresh = (g: Game) => g.players[0].form === 'hero' && !me(g).ex
const there = (g: Game, code: string) => Object.values(g.insts).find((x) => x.code === code && ['engaged', 'side', 'play'].includes(x.zone))
const at = (code: string) => (g: Game) => tile(there(g, code)?.uid)
/** The main scheme and the side schemes. */
const SCHEMES = '.scheme-group'
const main = (g: Game) => g.insts[g.areas[0].main]
const can = (g: Game, code: string) => {
	const u = held(g, code)
	return u !== undefined && !g.queue[0] && !playProblem(g, 0, u)
}
const pays = (g: Game, code: string) => (payFor(g, 0, held(g, code)!) ?? []).map((u) => card(g.insts[u].code).n).join(' and ')
/** The open question comes from this card. */
const asks = (g: Game, code: string) => g.insts[(g.queue[0] as { card?: number } | undefined)?.card ?? -1]?.code === code

/** Everything there is to do, in order. */
const TODO: [string, (g: Game) => boolean][] = [
	['tracer', (g) => mine(g) && can(g, TRACER)],
	['punch', (g) => mine(g) && can(g, HAYMAKER) && !!there(g, MERCENARY)],
	['choose', (g) => mine(g) && asks(g, TRACER)],
	['thwart', (g) => mine(g) && fresh(g) && (!!there(g, CRISIS) || main(g).thr > 0)],
	['end', mine],
	['charge', (g) => g.round === 3 && g.queue[0]?.kind === 'defend'],
	['bomber', (g) => g.round === 3 && asks(g, BOMBER)],
	['swat', (g) => after(g) && fresh(g) && !!there(g, BOMBER)],
	['jessica', (g) => after(g) && can(g, JESSICA)],
	['call', (g) => after(g) && there(g, JESSICA)?.ex === false],
]
const open = (key: string) => TODO.find(([k]) => k === key)![1]
/** The first thing before step `key` that was undone. */
const undone = (key: string) => (g: Game) => {
	for (const [k, is] of TODO) {
		if (k === key) return null
		if (is(g)) return k
	}
	return null
}

export const SIDE_TROUBLE: LessonStep[] = [
	{
		key: 'story',
		title: 'A crowded table',
		body: 'Round 3, and Rhino has help: a minion is after you, and two side schemes are making things worse. Let’s sort them out.',
		next: true,
	},
	{
		key: 'minion',
		title: 'A minion',
		body: 'The Hydra Mercenary attacks you every round, after Rhino. GUARD means: while he is here, you can’t attack Rhino at all.',
		target: at(MERCENARY),
		skip: (g) => !mine(g),
		next: true,
	},
	{
		key: 'crisis',
		title: 'A side scheme',
		body: 'It stays until all its threat is gone. CRISIS means: while it is here, nobody can clear threat from the main scheme.',
		target: at(CRISIS),
		skip: (g) => !mine(g),
		next: true,
	},
	{
		key: 'tracer',
		title: 'Tag him first',
		body: 'At last, a minion for Spider-Tracer! When the minion wearing it is defeated, it clears 3 threat from a scheme.',
		target: (g) => inHand(g, TRACER),
		done: (g) => !open('tracer')(g),
		todo: 'Drag Spider-Tracer up onto the table',
	},
	{
		key: 'punch',
		title: 'Knock him out',
		body: (g) => `The Mercenary has 3 hit points, and Haymaker does exactly 3 damage. Paying now: ${pays(g, HAYMAKER)}.`,
		target: (g) => inHand(g, HAYMAKER),
		back: undone('punch'),
		done: (g) => !open('punch')(g),
		todo: 'Drag Haymaker up onto the table',
	},
	{
		key: 'choose',
		title: 'Now the tracer',
		body: 'That beats the guard! Which scheme gets the 3? The main one is still locked by the crisis, so take Crowd Control away.',
		target: at(CRISIS),
		back: undone('choose'),
		done: (g) => !open('choose')(g),
		todo: 'Tap Crowd Control',
	},
	{
		key: 'thwart',
		title: 'Use your free move',
		body: (g) =>
			there(g, CRISIS)
				? 'The crisis is still there, so the main scheme is locked. Thwart Crowd Control instead.'
				: `Nothing is locked any more. Rhino’s plan is at ${main(g).thr} threat of ${threshold(g, 0)}, so bring it down a little.`,
		target: () => '.handbar [data-act="thwart"]',
		aim: () => SCHEMES,
		back: undone('thwart'),
		done: (g) => !open('thwart')(g),
		todo: 'Tap “Thwart”, then the scheme',
	},
	{
		key: 'hazard',
		title: 'Still one left',
		body: 'HAZARD means one more encounter card for you, every round. So this time you get 2 instead of 1.',
		target: at(HAZARD),
		back: undone('end'),
		skip: (g) => !mine(g),
		next: true,
	},
	{
		key: 'end',
		title: 'Over to Rhino',
		body: 'You can’t clear everything in one turn, and that’s fine. Let’s see what he brings.',
		target: () => '.handbar .acts .end',
		back: undone('end'),
		done: (g) => !mine(g),
		todo: 'Tap “End turn”, then once more',
	},
	{
		key: 'charge',
		title: 'Take this one',
		body: (g) => `You have ${stat(g, me(g).uid, 'hp') - me(g).dmg} hit points, enough for this. Defending would leave Spider-Man tired in your next turn, and you’ll want him.`,
		target: () => '.tray.prompt',
		back: undone('charge'),
		done: (g) => !open('charge')(g),
		todo: 'Tap “Don’t defend”',
	},
	{
		key: 'bomber',
		title: 'Another minion',
		body: 'Some cards do something as they arrive. The Hydra Bomber lets you pick: 2 damage for you, or 1 threat on the main scheme.',
		target: () => '.tray.prompt',
		back: undone('bomber'),
		done: (g) => !open('bomber')(g),
		todo: 'Tap your answer',
	},
	{
		key: 'accel',
		title: 'And another scheme',
		body: 'ACCEL is short for acceleration: 1 more threat on the main scheme every round. So Rhino’s plan now grows by 2, not 1.',
		target: at(ACCEL),
		back: undone('swat'),
		skip: (g) => !after(g),
		next: true,
	},
	{
		key: 'swat',
		title: 'A quick one',
		body: 'No guard on the Bomber, so you could hit Rhino. But one free attack knocks the Bomber out, before he gets to attack you.',
		target: () => '.handbar [data-act="attack"]',
		aim: at(BOMBER),
		back: undone('swat'),
		done: (g) => !open('swat')(g),
		todo: 'Tap “Attack”, then the Bomber',
	},
	{
		key: 'jessica',
		title: 'Call an expert',
		body: (g) => `Jessica Jones gets +1 THW for each side scheme on the table. She costs 3. Paying now: ${pays(g, JESSICA)}.`,
		target: (g) => inHand(g, JESSICA),
		back: undone('jessica'),
		done: (g) => !open('jessica')(g),
		todo: 'Drag Jessica Jones up onto the table',
	},
	{
		key: 'call',
		title: 'Your call',
		body: (g) => `She clears ${stat(g, there(g, JESSICA)!.uid, 'thw')} threat right now. Fewer cards for you, slower threat, or the main scheme? There is no wrong answer.`,
		target: at(JESSICA),
		aim: () => SCHEMES,
		back: undone('call'),
		done: (g) => !open('call')(g),
		todo: 'Tap her, then “Thwart”, then a scheme',
	},
	{
		key: 'order',
		title: 'What goes first?',
		body: 'First, whatever is in your way: a guard or a crisis. Then minions, hazard and acceleration: they cost you something every round.',
		back: undone('over'),
		next: true,
	},
	{
		key: 'recap',
		title: 'But watch the big plan',
		body: (g) => `If the main scheme gets close to ${threshold(g, 0)}, forget the rest and thwart. A side scheme can hurt you, but only the main one makes you lose.`,
		back: undone('over'),
		next: true,
	},
]
