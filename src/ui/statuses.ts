// The tutorial's sixth chapter, "Stunned, confused, tough": what each status card stops, and how to use it up without wasting anything.
// It starts in round 3: `setup` plays two rounds, in which Rhino gets tough and tramples Spider-Man (stunned).
import { card } from '../data/data'
import { apply, payFor, playProblem, stat, type Game } from '../engine/engine'
import { held, inHand, me, onTop, rhino, stackHand, tile, type LessonStep } from './lesson'

const KICK = '01005'
const MOCKINGBIRD = '01083'
// Seven cards: five, and two for Spider-Sense. Energy and one more pay for Mockingbird, the other three for the kick; Spider-Tracer has no minion to go on.
// (The kick comes last, or the game would spend it on her; and no Strength, or both would go.)
export const STATUS_HAND = [MOCKINGBIRD, '01088', '01007', '01007', '01063', '01092', KICK]
// Nothing here interrupts Rhino or his cards
const DRAWS = ['01087', '01064', '01091', '01093', '01064', '01086']
const DRAWS3 = ['01087', '01065', '01064', '01008', '01090', '01091']
// Round 1: no boost, "I'm Tough". Round 2: no boost, Stampede, no boost.
// Round 3: False Alarm, with or without an attack first (then the other one is its boost card)
const ENCOUNTERS = ['01186', '01105', '01187', '01106', '01186', '01112', '01112', '01104']

export function statusesSetup(g: Game): Game {
	const deck = (codes: string[]) => (g.players[0].deck = onTop(g, g.players[0].deck, codes))
	const answer = (value: number | null) => (g = apply(g, { t: 'answer', player: 0, value }))
	const end = () => (g = apply(g, { t: 'endTurn', player: 0, discard: [] }))
	stackHand(g, ['01008', '01063', '01006', '01065', '01092'])
	deck(DRAWS)
	g.areas[0].encDeck = onTop(g, g.areas[0].encDeck, ENCOUNTERS)
	g = apply(g, { t: 'mulligan', player: 0, cards: [] })
	g = apply(g, { t: 'flip', player: 0 })
	end()
	answer(g.players[0].ident) // defends: no damage
	end()
	while (g.queue[0]) answer(null) // takes both hits
	stackHand(g, STATUS_HAND)
	deck(DRAWS3)
	return g
}

const mine = (g: Game) => g.phase === 'player' && g.round === 3
const after = (g: Game) => g.phase === 'player' && g.round === 4
const hero = (g: Game) => g.players[0].form === 'hero'
const bird = (g: Game) => Object.values(g.insts).find((x) => x.code === MOCKINGBIRD && x.zone === 'play')
const threat = (g: Game) => g.insts[g.areas[0].main].thr
const left = (g: Game) => stat(g, rhino(g).uid, 'hp') - rhino(g).dmg
const can = (g: Game, code: string) => {
	const u = held(g, code)
	return mine(g) && u !== undefined && !playProblem(g, 0, u)
}
const pays = (g: Game, code: string) => (payFor(g, 0, held(g, code)!) ?? []).map((u) => card(g.insts[u].code).n).join(' and ')

/** Everything there is to do, in order. */
const TODO: [string, (g: Game) => boolean][] = [
	['shake', (g) => mine(g) && hero(g) && me(g).stun > 0 && !me(g).ex],
	['agent', (g) => can(g, MOCKINGBIRD)],
	['pop', (g) => mine(g) && rhino(g).tough > 0 && bird(g)?.ex === false],
	['kick', (g) => can(g, KICK) && !me(g).stun && !rhino(g).tough],
	['end', mine],
	['charge', (g) => g.round === 3 && g.queue[0]?.kind === 'defend'],
	['clear', (g) => after(g) && hero(g) && me(g).conf > 0 && !me(g).ex],
	['partner', (g) => after(g) && threat(g) > 0 && bird(g)?.ex === false],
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

export const STATUSES: LessonStep[] = [
	{
		key: 'story',
		title: 'Trampled!',
		body: 'Round 3, and Rhino ran right over you. Now there is a STUN label on Spider-Man and a TOUGH label on Rhino. Those are status cards.',
		next: true,
	},
	{
		key: 'stunned',
		title: 'You are stunned',
		body: 'Your next attack only removes the stun. An attack card would be wasted on it too, so not the kick! You can still thwart.',
		target: (g) => tile(me(g).uid),
		skip: (g) => !open('shake')(g),
		next: true,
	},
	{
		key: 'shake',
		title: 'Shake it off',
		body: 'Use Spider-Man’s own attack for it. It does no damage and tires him out, but it costs no cards.',
		target: () => '.handbar [data-act="attack"]',
		done: (g) => !open('shake')(g),
		todo: 'Tap “Attack”',
	},
	{
		key: 'tough',
		title: 'Rhino is tough',
		body: 'Tough stops all damage from one hit, then it’s gone. Your kick for 8 would do nothing! So start with a small hit.',
		target: (g) => tile(rhino(g).uid),
		back: undone('agent'),
		skip: (g) => !mine(g) || !rhino(g).tough,
		next: true,
	},
	{
		key: 'agent',
		title: 'Call Mockingbird',
		body: (g) => `Two for one: she can throw that small punch, and when she arrives she stuns an enemy. She costs 3. Paying now: ${pays(g, MOCKINGBIRD)}.`,
		target: (g) => inHand(g, MOCKINGBIRD),
		back: undone('agent'),
		done: (g) => !open('agent')(g),
		todo: 'Drag Mockingbird up onto the table',
	},
	{
		key: 'pop',
		title: 'A small punch',
		body: 'Now Rhino is stunned too. Tough doesn’t stop that, only damage. Let Mockingbird attack to use up his tough card.',
		target: (g) => tile(bird(g)?.uid),
		back: undone('pop'),
		done: (g) => !open('pop')(g),
		todo: 'Tap Mockingbird, then “Attack (1)”',
	},
	{
		key: 'kick',
		title: 'Now kick him!',
		body: (g) => `No stun on you, no tough on him: all 8 damage will land. Your other cards pay for it.`,
		target: (g) => inHand(g, KICK),
		back: undone('kick'),
		done: (g) => !open('kick')(g),
		todo: 'Drag the kick up onto the table',
	},
	{
		key: 'end',
		title: 'Over to Rhino',
		body: (g) => `Rhino has ${left(g)} hit points left.${rhino(g).stun ? ' And he is still stunned: a status card stays until it is used up. See what that does to his turn.' : ''}`,
		target: () => '.handbar .acts .end',
		back: undone('end'),
		done: (g) => !mine(g),
		todo: 'Tap “End turn”, then once more',
	},
	{
		// only if Mockingbird stayed in hand
		key: 'charge',
		title: 'Here he comes',
		body: 'Nobody stunned Rhino, so he attacks. Defend or take it, as you like.',
		target: () => '.tray.prompt',
		back: undone('charge'),
		done: (g) => !open('charge')(g),
		todo: 'Tap your answer',
	},
	{
		key: 'missed',
		title: 'No attack at all',
		body: 'Rhino lost his stun instead of attacking you. In the same way, a confused villain loses his next scheme.',
		target: (g) => tile(rhino(g).uid),
		back: undone('clear'),
		skip: (g) => !after(g) || !bird(g),
		next: true,
	},
	{
		key: 'confused',
		title: 'You are confused',
		body: 'CONF, from the False Alarm card he drew. It’s like a stun, but for thwarting: your next thwart won’t happen. You can still attack.',
		target: (g) => tile(me(g).uid),
		back: undone('clear'),
		skip: (g) => !open('clear')(g),
		next: true,
	},
	{
		key: 'clear',
		title: 'Clear your head',
		body: 'You know the trick: use the thwart that costs no cards. The threat stays, but the confusion goes.',
		target: () => '.handbar [data-act="thwart"]',
		back: undone('clear'),
		done: (g) => !open('clear')(g),
		todo: 'Tap “Thwart”',
	},
	{
		key: 'partner',
		title: 'She thinks straight',
		body: 'Only you were confused, not your allies. Mockingbird can still thwart.',
		target: (g) => tile(bird(g)?.uid),
		back: undone('partner'),
		done: (g) => !open('partner')(g),
		todo: 'Tap Mockingbird, then “Thwart (1)”',
	},
	{
		key: 'you',
		title: 'You can be tough too',
		body: 'Some heroes and cards make you or an ally tough. Then the next hit does nothing to you, so save it for a big one!',
		back: undone('over'),
		next: true,
	},
	{
		key: 'recap',
		title: 'One of each',
		body: 'Stunned: no attack. Confused: no thwart or scheme. Tough: no damage. Each works once, and you can’t have two of the same.',
		back: undone('over'),
		next: true,
	},
]
