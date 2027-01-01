// The tutorial's eighth chapter, "Nasty surprises": attachments, treacheries, surge, the obligation, an empty deck and the nemesis.
// It starts in round 3: `setup` plays two rounds that bring Rhino's suit and horn, then leaves exactly the cards of round 4 in the deck.
// Round 3 brings Hard to Keep Down, which surges into Eviction Notice. In round 4 the deck runs out: the extra card is Shadow of the Past.
import { card } from '../data/data'
import { actionsFor, apply, payFor, playProblem, stat, type Game } from '../engine/engine'
import { held, inHand, me, onTop, stackHand, tile, type LessonStep } from './lesson'

const MANSION = '01091'
const KICK = '01005'
const HAYMAKER = '01087'
const AID = '01086'
const SUIT = '01098'
const HORN = '01100'
const FIZZLE = '01104'
const EVICTION = '01165'
const ROBBERY = '01166'
const VULTURE = '01167'
// Strength and Webbed Up are the three fists for the horn, Genius pays for Haymaker
export const SURPRISE_HAND = ['01090', '01009', '01089', HAYMAKER]
// Five cards at the end of round 3 and one from Spider-Sense: then the deck is empty. The kick comes last, or the game would spend it
const DRAWS = ['01065', AID, '01008', '01063', '01093', KICK]
// Rounds 1 and 2: no boost and an attachment. Round 3: no boost, Hard to Keep Down, and its surge.
// Round 4: the extra card for the empty deck, then I'm Tough twice (no boost, and harmless if the order shifts)
const ENCOUNTERS = ['01187', SUIT, '01187', HORN, '01186', FIZZLE, EVICTION, '01190', '01105', '01105']

export function surprisesSetup(g: Game): Game {
	const p = () => g.players[0]
	stackHand(g, [MANSION, '01092', '01088', '01064', '01063', '01093'])
	p().deck = onTop(g, p().deck, ['01063', '01064'])
	g.areas[0].encDeck = onTop(g, g.areas[0].encDeck, ENCOUNTERS)
	g = apply(g, { t: 'mulligan', player: 0, cards: [] })
	g = apply(g, { t: 'play', player: 0, uid: held(g, MANSION)!, pay: [] })
	g = apply(g, { t: 'flip', player: 0 })
	while (g.round < 3) {
		g = apply(g, { t: 'endTurn', player: 0, discard: [] })
		while (g.queue[0]) g = apply(g, { t: 'answer', player: 0, value: null }) // takes the hit
	}
	// room for a beginner who picks the harder answers
	me(g).dmg = 2
	g.insts[g.areas[0].main].thr = 0
	// a long fight: every other card has been through his hands already
	p().deck = [...p().deck, ...p().discard]
	p().discard = []
	stackHand(g, SURPRISE_HAND)
	const deck = onTop(g, p().deck, DRAWS)
	p().deck = deck.slice(0, DRAWS.length)
	p().discard = deck.slice(DRAWS.length)
	for (const u of p().discard) g.insts[u].zone = 'discard'
	return g
}

const mine = (g: Game) => g.phase === 'player' && g.round === 3
const after = (g: Game) => g.phase === 'player' && g.round === 4
const late = (g: Game) => g.phase === 'player' && g.round === 5
/** Spider-Man can still attack or thwart by himself. */
const fresh = (g: Game) => g.players[0].form === 'hero' && !me(g).ex
const there = (g: Game, code: string) => Object.values(g.insts).find((x) => x.code === code && ['engaged', 'side', 'play', 'attached'].includes(x.zone))
const at = (code: string) => (g: Game) => tile(there(g, code)?.uid)
const can = (g: Game, code: string) => {
	const u = held(g, code)
	return u !== undefined && !g.queue[0] && !playProblem(g, 0, u)
}
/** The ability of a card on the table can be used now. */
const usable = (g: Game, code: string) => {
	const x = there(g, code)
	return !!x && !g.queue[0] && actionsFor(g, 0, x.uid).some((a) => a.intent.t === 'ability' && !a.why)
}
/** What the game will pay with, or whom to pick once it is paid. */
const paying = (g: Game, code: string) => {
	const u = held(g, code)
	if (u === undefined || g.queue[0]) return 'Now pick who gets it.'
	return `Paying now: ${(payFor(g, 0, u) ?? []).map((x) => card(g.insts[x].code).n).join(', ')}.`
}
/** The open question comes from this card. */
const asks = (g: Game, code: string) => g.insts[(g.queue[0] as { card?: number } | undefined)?.card ?? -1]?.code === code
const choices = (g: Game) => (g.queue[0]?.kind === 'choose' ? g.queue[0].options : [])
const flips = (g: Game) => asks(g, EVICTION) && /^Flip/.test(choices(g)[0] ?? '')
const empty = (g: Game) => !g.players[0].deck.length

/** Everything there is to do, in order. */
const TODO: [string, (g: Game) => boolean][] = [
	['horn', (g) => mine(g) && usable(g, HORN)],
	['suit', (g) => mine(g) && fresh(g) && !!there(g, SUIT)],
	['punch', (g) => mine(g) && can(g, HAYMAKER) && !!there(g, SUIT)],
	['end', mine],
	['charge', (g) => g.round === 3 && g.queue[0]?.kind === 'defend' && !there(g, VULTURE)],
	['home', (g) => g.round === 3 && flips(g)],
	['rent', (g) => g.round === 3 && asks(g, EVICTION) && !flips(g)],
	['aid', (g) => after(g) && ((can(g, AID) && me(g).dmg > 0) || asks(g, AID))],
	['empty', (g) => after(g) && empty(g) && usable(g, MANSION)],
	['early', (g) => after(g) && !!there(g, VULTURE) && g.players[0].form === 'alter' && !g.players[0].flippedThisRound],
	['night', after],
	['help', (g) => g.phase === 'villain' && !!g.queue[0]],
	['suitup', (g) => late(g) && g.players[0].form === 'alter' && !g.players[0].flippedThisRound],
	['kick', (g) => late(g) && !!there(g, VULTURE) && (can(g, KICK) || asks(g, KICK))],
	['thwart', (g) => late(g) && fresh(g) && !!there(g, ROBBERY)],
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

export const SURPRISES: LessonStep[] = [
	{
		key: 'story',
		title: 'Rhino’s bag of tricks',
		body: 'Round 3 of a long fight. Not every encounter card is a minion or a scheme: the rest are nasty surprises. Let’s meet them all.',
		next: true,
	},
	{
		key: 'horn',
		title: 'An attachment',
		body: 'This horn sticks to Rhino: +1 ATK. Some tell you how to get rid of them. Here a hero pays three fists.',
		target: at(HORN),
		done: (g) => !open('horn')(g),
		todo: 'Tap the horn, then its “Hero Action”',
	},
	{
		key: 'suit',
		title: 'A suit of armor',
		body: 'This one takes all of Rhino’s damage for him, and breaks once it has 5. So start with your free attack.',
		target: at(SUIT),
		back: undone('suit'),
		done: (g) => !open('suit')(g),
		todo: 'Tap “Attack”, then Rhino',
	},
	{
		key: 'punch',
		title: 'Crack it',
		body: (g) => `The suit has ${there(g, SUIT)!.dmg} damage, and Haymaker adds 3. Anything over 5 is lost, so never waste a big hit on it.`,
		target: (g) => inHand(g, HAYMAKER),
		back: undone('punch'),
		done: (g) => !open('punch')(g),
		todo: 'Drag Haymaker up onto the table',
	},
	{
		key: 'end',
		title: 'Your turn is done',
		body: 'Now Rhino plays. Watch which encounter card you get this time.',
		target: () => '.handbar .acts .end',
		back: undone('end'),
		done: (g) => !mine(g),
		todo: 'Tap “End turn”, then once more',
	},
	{
		key: 'charge',
		title: 'Let him come',
		body: (g) => `You have ${stat(g, me(g).uid, 'hp') - me(g).dmg} hit points, so you can take it. Stay ready: you’ll see why in a moment.`,
		target: () => '.tray.prompt',
		back: undone('charge'),
		done: (g) => !open('charge')(g),
		todo: 'Tap “Don’t defend”',
	},
	{
		key: 'treachery',
		title: 'Treachery and surge',
		body: 'A treachery does one thing and is gone. This one heals Rhino, but he wasn’t hurt. So it has SURGE: you get another card instead.',
		target: () => '[data-pile="encDiscard"]',
		back: undone('home'),
		skip: (g) => !flips(g) || g.insts[g.areas[0].encDiscard.at(-1) ?? -1]?.code !== FIZZLE,
		next: true,
	},
	{
		key: 'home',
		title: 'Your obligation',
		body: 'Every hero brings one: trouble from private life, shuffled into the villain’s deck. Peter is losing his flat! Go home and deal with it.',
		target: () => '.tray.prompt',
		back: undone('home'),
		done: (g) => !open('home')(g),
		todo: 'Tap “Flip to alter-ego”',
	},
	{
		key: 'rent',
		title: 'Sort it out, or not?',
		body: (g) =>
			choices(g).length > 1
				? 'Exhaust Peter and it is gone for good: that’s the safe answer. Or lose a random card and get another surprise right away.'
				: 'Only a ready Peter can solve this. So you lose a random card and get another surprise right away.',
		target: () => '.tray.prompt',
		back: undone('rent'),
		done: (g) => !open('rent')(g),
		todo: 'Tap the first answer',
	},
	{
		key: 'aid',
		title: 'A quiet day',
		body: (g) => `${me(g).ex ? 'Peter is exhausted: no recovering. But he' : 'You'} can still play cards, like First Aid: heal 2. ${paying(g, AID)}`,
		target: (g) => (asks(g, AID) ? tile(me(g).uid) : inHand(g, AID)),
		back: undone('aid'),
		done: (g) => !open('aid')(g),
		todo: 'Drag First Aid up, then tap Peter',
	},
	{
		key: 'empty',
		title: 'Your deck is empty!',
		body: 'That doesn’t make you lose. Let’s see what happens when you draw anyway: Avengers Mansion gives you a card.',
		target: at(MANSION),
		back: undone('empty'),
		done: (g) => !open('empty')(g),
		todo: 'Tap the Mansion, then its “Action”',
	},
	{
		key: 'extra',
		title: 'A fresh deck, at a price',
		body: 'Your discard pile was shuffled into a new deck. The price is this: one extra encounter card. You’ll see it in Rhino’s turn.',
		target: (g) => (Object.values(g.insts).some((x) => x.zone === 'dealt') ? '.board .facedown' : null),
		back: undone('early'),
		skip: (g) => !after(g),
		next: true,
	},
	{
		// only if he took the harder answer: Shadow of the Past came a round early
		key: 'early',
		title: 'Vulture is here already!',
		body: 'That surprise was your hero’s old enemy. If you stay Peter, he and Rhino both push the plan forward. So suit up.',
		target: () => '.handbar [data-act="flip"]',
		back: undone('early'),
		done: (g) => !open('early')(g),
		todo: 'Tap “Flip”',
	},
	{
		key: 'night',
		title: 'That’s the day done',
		body: 'End your turn, and let’s see what else is in Rhino’s deck.',
		target: () => '.handbar .acts .end',
		back: undone('night'),
		done: (g) => !after(g),
		todo: 'Tap “End turn”, then once more',
	},
	{
		key: 'help',
		title: 'Your decision',
		body: (g) =>
			g.queue[0]?.kind === 'defend'
				? `You have ${stat(g, me(g).uid, 'hp') - me(g).dmg} hit points left. Defending blocks ${stat(g, me(g).uid, 'def')} damage, but leaves you tired in your next turn.`
				: 'One of your cards may help here. Use it, or save it for later.',
		target: () => '.tray.prompt',
		back: undone('help'),
		done: (g) => !open('help')(g),
		todo: 'Tap your answer',
	},
	{
		key: 'nemesis',
		title: 'Your nemesis',
		body: (g) => `Every hero has an old enemy, and Shadow of the Past brings him in. Vulture hits a hero as he arrives.${g.players[0].form === 'alter' ? ' Lucky you were Peter!' : ''}`,
		target: at(VULTURE),
		back: undone('suitup'),
		skip: (g) => !late(g),
		next: true,
	},
	{
		key: 'robbery',
		title: 'And his own scheme',
		body: 'Highway Robbery took a random card from your hand. Clear all its threat and you get that card back.',
		target: at(ROBBERY),
		back: undone('suitup'),
		skip: (g) => !late(g),
		next: true,
	},
	{
		key: 'suitup',
		title: 'Time to fight back',
		body: 'Peter is rested again. Vulture needs Spider-Man!',
		target: () => '.handbar [data-act="flip"]',
		back: undone('suitup'),
		done: (g) => !open('suitup')(g),
		todo: 'Tap “Flip”',
	},
	{
		key: 'kick',
		title: 'Clip his wings',
		body: (g) => `Vulture has ${stat(g, there(g, VULTURE)!.uid, 'hp') - there(g, VULTURE)!.dmg} hit points, and the kick does 8. ${paying(g, KICK)}`,
		target: (g) => (asks(g, KICK) ? at(VULTURE)(g) : inHand(g, KICK)),
		aim: at(VULTURE),
		back: undone('kick'),
		done: (g) => !open('kick')(g),
		todo: 'Drag the kick up, then tap Vulture',
	},
	{
		key: 'thwart',
		title: 'Get your card back',
		body: (g) => `Highway Robbery has ${there(g, ROBBERY)!.thr} threat. Your free thwart is a start, and next turn you can finish it.`,
		target: () => '.handbar [data-act="thwart"]',
		aim: at(ROBBERY),
		back: undone('thwart'),
		done: (g) => !open('thwart')(g),
		todo: 'Tap “Thwart”, then Highway Robbery',
	},
	{
		key: 'decks',
		title: 'Rhino’s deck runs out too',
		body: 'Then it is shuffled again, and his plan grows by 1 more every round from then on. So don’t let a fight drag on forever.',
		back: undone('over'),
		next: true,
	},
	{
		key: 'recap',
		title: 'Expect the unexpected',
		body: 'Keep a few hit points to spare, and some room on the main scheme. Then no single surprise can beat you.',
		back: undone('over'),
		next: true,
	},
]
