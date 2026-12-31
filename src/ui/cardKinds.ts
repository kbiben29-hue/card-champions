// The tutorial's fourth chapter, "Kinds of cards": an ally, a support, an upgrade, an event and resource cards, one of each;
// the coloured symbols; and when an action, a response and an interrupt can be used.
// It starts in round 2, after a first turn played out in `setup` that leaves Tenacity on the table.
import { card } from '../data/data'
import { actionsFor, apply, handSize, payFor, playProblem, stat, type Game } from '../engine/engine'
import { held, inHand, me, onTop, rhino, stackHand, tile, type LessonStep } from './lesson'

const CAT = '01002'
const BACKFLIP = '01003'
const WEB = '01008'
const TEAM = '01064'
const ENERGY = '01088'
const GENIUS = '01089'
const TENACITY = '01093'
/** What the first turn is played with: Tenacity and the two cards that pay for it. */
const BEFORE = [TENACITY, '01087', '01065', '01063', '01092', '01059']
// Black Cat (Energy pays), Surveillance Team (Genius pays), Web-Shooter (Spider-Tracer pays): the whole hand gets used
export const KINDS_HAND = [CAT, ENERGY, TEAM, WEB, '01007']
// Black Cat turns up Genius and Interrogation Room; then Backflip, Jessica Jones, Strength, Daredevil, Helicarrier, and Avengers Mansion for Spider-Sense
const DRAWS = [GENIUS, '01063', BACKFLIP, '01059', '01090', '01058', '01092', '01091']
// Hard to Keep Down twice (no boost, then it heals what Spider-Man did); Charge (boost 2), Advance
const ENCOUNTERS = ['01104', '01104', '01099', '01186']

export function cardKindsSetup(g: Game): Game {
	stackHand(g, BEFORE)
	g.areas[0].encDeck = onTop(g, g.areas[0].encDeck, ENCOUNTERS)
	g = apply(g, { t: 'mulligan', player: 0, cards: [] })
	g = apply(g, { t: 'flip', player: 0 })
	g = apply(g, { t: 'play', player: 0, uid: held(g, TENACITY)!, pay: [] })
	g = apply(g, { t: 'basic', player: 0, power: 'attack', target: g.areas[0].villain })
	g = apply(g, { t: 'endTurn', player: 0, discard: [] })
	g = apply(g, { t: 'answer', player: 0, value: null })
	stackHand(g, KINDS_HAND)
	g.players[0].deck = onTop(g, g.players[0].deck, DRAWS)
	return g
}

const mine = (g: Game) => g.phase === 'player' && g.round === 2
/** Spider-Man's turn, not Peter's: attacking, Web-Shooter and Tenacity are for the hero. */
const hero = (g: Game) => mine(g) && g.players[0].form === 'hero'
const inPlay = (g: Game, code: string) => Object.values(g.insts).find((x) => x.code === code && x.zone === 'play')
const can = (g: Game, code: string) => {
	const u = held(g, code)
	return mine(g) && u !== undefined && !playProblem(g, 0, u)
}
/** This card on the table has a power that can be used now. */
const usable = (g: Game, code: string) => {
	const x = inPlay(g, code)
	return mine(g) && !!x && actionsFor(g, 0, x.uid).some((a) => a.intent.t === 'ability' && !a.why)
}
const pays = (g: Game, code: string) => (payFor(g, 0, held(g, code)!) ?? []).map((u) => card(g.insts[u].code).n).join(' and ')

// what each step waits for: still to do
const watch = (g: Game) => usable(g, TEAM) && g.insts[g.areas[0].main].thr > 0
const hit = (g: Game) => hero(g) && !me(g).ex && !!inPlay(g, TENACITY)
const spin = (g: Game) => hero(g) && !!inPlay(g, TENACITY) && !usable(g, TENACITY) && usable(g, WEB)
const rise = (g: Game) => hero(g) && usable(g, TENACITY)
const again = (g: Game) => hero(g) && !me(g).ex && !inPlay(g, TENACITY)
/** Rhino is attacking: the question whether to defend is open. */
const asked = (g: Game) => g.round === 2 && g.queue[0]?.kind === 'defend'
/** Backflip is offered. */
const offered = (g: Game) => {
	const q = g.queue[0]
	return q?.kind === 'window' && q.options.some((o) => g.insts[o.uid].code === BACKFLIP)
}

/** Everything there is to do, in order. */
const TODO: [string, (g: Game) => boolean][] = [
	['ally', (g) => can(g, CAT)],
	['support', (g) => can(g, TEAM)],
	['action', watch],
	['upgrade', (g) => can(g, WEB)],
	['hit', hit],
	['web', spin],
	['tenacity', rise],
	['again', again],
	['end', mine],
	['take', asked],
	['backflip', offered],
]
/** The first thing before step `key` that was undone. */
const undone = (key: string) => (g: Game) => {
	for (const [k, open] of TODO) {
		if (k === key) return null
		if (open(g)) return k
	}
	return null
}

export const CARD_KINDS: LessonStep[] = [
	{
		key: 'story',
		title: 'Five kinds of cards',
		body: 'Round 2, and it’s your turn. Your deck holds allies, supports, upgrades, events and resources. In this chapter you use one of each.',
		next: true,
	},
	{
		key: 'resource',
		title: 'Resources: your money',
		body: 'Energy is a resource card. You can’t play it: it only pays. Most cards pay 1, but Energy pays 2, so save it for something that costs 2.',
		target: (g) => inHand(g, ENERGY),
		skip: (g) => !mine(g),
		next: true,
	},
	{
		key: 'ally',
		title: 'Allies: your friends',
		body: (g) => `Black Cat is an ally. She stays on the table and fights beside you (more in the next chapter). She costs 2. Paying now: ${pays(g, CAT)}.`,
		target: (g) => inHand(g, CAT),
		done: (g) => !can(g, CAT),
		todo: 'Drag Black Cat up onto the table',
	},
	{
		key: 'response',
		title: '“Response” means: right after',
		body: 'Playing Black Cat turned over 2 cards from your deck. You keep any with a brain symbol: Genius! “Forced” means it always happens.',
		target: (g) => inHand(g, GENIUS),
		back: undone('support'),
		skip: (g) => !mine(g) || !inPlay(g, CAT),
		next: true,
	},
	{
		key: 'support',
		title: 'Supports: your helpers',
		body: (g) => `Supports are people and places that help you, round after round. Surveillance Team costs 2. Paying now: ${pays(g, TEAM)}.`,
		target: (g) => inHand(g, TEAM),
		back: undone('support'),
		done: (g) => !can(g, TEAM),
		todo: 'Drag Surveillance Team onto the table',
	},
	{
		key: 'action',
		title: '“Action” means: in your turn',
		body: 'Use it when you like. It clears 1 threat, exhausts the team and takes 1 of its 3 counters. With none left, the team is gone.',
		target: (g) => tile(inPlay(g, TEAM)?.uid),
		back: undone('action'),
		done: (g) => !watch(g),
		todo: 'Tap the team, then its power',
	},
	{
		key: 'upgrade',
		title: 'Upgrades: your gear',
		body: (g) => `Upgrades make you stronger, and they stay too. Web-Shooter will help you pay for things. It costs 1. Paying now: ${pays(g, WEB)}.`,
		target: (g) => inHand(g, WEB),
		back: undone('upgrade'),
		done: (g) => !can(g, WEB),
		todo: 'Drag Web-Shooter up onto the table',
	},
	{
		key: 'hit',
		title: 'Now hit him',
		body: (g) => `Attack for ${stat(g, me(g).uid, 'atk')}. That exhausts Spider-Man, but you have a trick for that.`,
		target: () => '.handbar [data-act="attack"]',
		back: undone('hit'),
		done: (g) => !hit(g),
		todo: 'Tap “Attack (2)”',
	},
	{
		key: 'colour',
		title: 'Symbols matter',
		body: 'Tenacity, from last turn, gets Spider-Man ready again. But it wants a fist symbol: lightning or a brain won’t do.',
		target: (g) => tile(inPlay(g, TENACITY)?.uid),
		back: undone('web'),
		skip: (g) => !spin(g) && !rise(g),
		next: true,
	},
	{
		key: 'web',
		title: 'A wild one',
		body: 'Web-Shooter makes 1 wild resource, once a round. Wild counts as any symbol you need, so it can be the fist.',
		target: (g) => tile(inPlay(g, WEB)?.uid),
		back: undone('web'),
		done: (g) => !spin(g),
		todo: 'Tap Web-Shooter, then its power',
	},
	{
		key: 'tenacity',
		title: 'Back on your feet',
		body: 'Tenacity says “Hero Action”: an action only Spider-Man can use, not Peter. It is discarded when you use it.',
		target: (g) => tile(inPlay(g, TENACITY)?.uid),
		back: undone('tenacity'),
		done: (g) => !rise(g),
		todo: 'Tap Tenacity, then its power',
	},
	{
		key: 'again',
		title: 'And again!',
		body: 'Spider-Man is ready, so he can attack a second time this turn.',
		target: () => '.handbar [data-act="attack"]',
		back: undone('again'),
		done: (g) => !again(g),
		todo: 'Tap “Attack (2)”',
	},
	{
		key: 'end',
		title: 'One kind left',
		body: (g) => `${g.players[0].hand.length ? '' : 'Your hand is empty: every card did a job. '}Only the event is missing. End your turn, and you draw back up to ${handSize(g, 0)} cards.`,
		target: () => '.handbar .acts .end',
		back: undone('end'),
		done: (g) => !mine(g),
		todo: 'Tap “End turn”, then once more',
	},
	{
		key: 'take',
		title: 'Here he comes!',
		body: (g) => (held(g, BACKFLIP) === undefined ? 'Rhino attacks. You can take this one: don’t defend, and Spider-Man stays ready.' : 'Rhino attacks, but you drew Backflip. So don’t defend: Spider-Man stays ready, and you dodge in a moment.'),
		target: () => '.tray.prompt',
		back: undone('take'),
		done: (g) => !asked(g),
		todo: 'Tap “Don’t defend”',
	},
	{
		key: 'backflip',
		title: '“Interrupt” means: just before',
		body: 'Backflip is an event: used once, then discarded. This one jumps in just before the damage lands. The game asks you when it’s time.',
		target: () => '.tray.prompt',
		back: undone('backflip'),
		done: (g) => !offered(g),
		todo: 'Tap “Play Backflip”',
	},
	{
		key: 'dodged',
		title: 'Missed me!',
		body: (g) => `No damage, and it cost nothing. Rhino has ${stat(g, rhino(g).uid, 'hp') - rhino(g).dmg} hit points left. It pays to keep a card like this for his turn.`,
		target: (g) => tile(me(g).uid),
		back: undone('over'),
		skip: (g) => g.round !== 3 || g.phase !== 'player' || !g.players[0].discard.some((u) => g.insts[u].code === BACKFLIP),
		next: true,
	},
	{
		key: 'recap',
		title: 'You know your cards',
		body: 'Allies, supports and upgrades stay. Events work once. Resources only pay. Action: in your turn. Interrupt: just before. Response: right after.',
		back: undone('over'),
		next: true,
	},
]
