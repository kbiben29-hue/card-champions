// The tutorial's tenth chapter, "Getting around the app": reading cards, the piles, the log, Rules, Ask, Undo, and a card
// the game leaves partly to you. Steps about a window wait for `ui.seen` (Board.tsx notes what the player opened since the
// step began). Nick Fury is the card done by hand: the game can't discard him at the end of the round by itself yet.
// If it ever can (CARD-TODO.md), this chapter needs another card for that; its test will say so.
import { card } from '../data/data'
import { apply, payFor, type Game } from '../engine/engine'
import { held, inHand, me, onTop, rhino, stackHand, tile, type LessonStep, type LessonUI } from './lesson'

const FURY = '01084'
const MAY = '01006'
// Strength and Energy pay for Nick Fury exactly
export const AROUND_HAND = [FURY, '01090', '01088', '01005', '01087', '01086']
// Heroic Intuition, Surveillance Team, Web-Shooter, Avengers Mansion, Black Cat, Jessica Jones, Daredevil: nothing that interrupts Rhino
const DRAWS = ['01065', '01064', '01008', '01091', '01002', '01059', '01058']
// boost, encounter card: Assault, False Alarm in round 1; Assault, I'm Tough in round 2
const ENC = ['01187', '01112', '01187', '01105']

export function aroundSetup(g: Game): Game {
	stackHand(g, [MAY, '01089', '01092', '01093', '01063', '01064'])
	g.players[0].deck = onTop(g, g.players[0].deck, DRAWS)
	g.areas[0].encDeck = onTop(g, g.areas[0].encDeck, ENC)
	g = apply(g, { t: 'mulligan', player: 0, cards: [] })
	g = apply(g, { t: 'play', player: 0, uid: held(g, MAY)!, pay: [] })
	// a few cards in the discard pile to look at
	g = apply(g, { t: 'endTurn', player: 0, discard: g.players[0].hand.slice(0, 3) })
	me(g).conf = 0
	stackHand(g, AROUND_HAND)
	g.players[0].deck = onTop(g, g.players[0].deck, DRAWS)
	return g
}

const mine = (g: Game) => g.phase === 'player' && g.round === 2
const inPlay = (g: Game) => Object.values(g.insts).find((x) => x.code === FURY && x.zone === 'play')
/** His own questions, in the turn he is played. */
const asks = (g: Game, kind: string) => g.round === 2 && g.queue[0]?.kind === kind && g.insts[(g.queue[0] as { card?: number }).card ?? -1]?.code === FURY
const unplayed = (g: Game) => mine(g) && held(g, FURY) !== undefined
const looked = (what: string) => (_: Game, ui: LessonUI) => !!ui.seen?.includes(what)

/** Everything that changes the game, in order. */
const TODO: [string, (g: Game) => boolean][] = [
	['fury', unplayed],
	['choose', (g) => asks(g, 'choose')],
	['yours', (g) => asks(g, 'manual')],
	['end', mine],
	['question', (g) => g.round === 2 && g.phase !== 'over'],
	['leave', (g) => !!inPlay(g)],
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
/** Nick Fury is out already: the steps before him have had their time. */
const late = (g: Game) => !unplayed(g)

export const AROUND_APP: LessonStep[] = [
	{
		key: 'story',
		title: 'Know your gadgets',
		body: 'You know how to fight. Now the table itself: how to read a card, look back, and fix a slip. It’s round 2, and Rhino can wait.',
		next: true,
	},
	{
		key: 'read',
		title: 'Read any card',
		body: 'Tap a card to see it big, with its special words explained. To close it, swipe right across it, or tap the ×. Try it!',
		target: (g) => tile(rhino(g).uid),
		skip: late,
		done: looked('card'),
		todo: 'Tap Rhino, then swipe him away',
	},
	{
		key: 'pile',
		title: 'Look through a pile',
		body: 'Discard piles are open: yours and Rhino’s. Tap one to see every card in it. The decks stay secret. Swipe right to close this one too.',
		target: () => '.tabletop [data-pile="discard"]',
		skip: late,
		done: looked('pile'),
		todo: 'Tap your discard pile',
	},
	{
		key: 'log',
		title: 'What just happened?',
		body: 'Rhino’s turn can go by fast. The log lists everything that happened, with the newest at the bottom.',
		target: () => '.topbar [data-tool="log"]',
		skip: late,
		done: looked('log'),
		todo: 'Tap “Log”, then swipe it away',
	},
	{
		key: 'rules',
		title: 'Forgot a rule?',
		body: 'Every rule in a few words, and you can search them. The tips that pop up in a real game are switched on and off here too.',
		target: () => '.topbar [data-tool="rules"]',
		skip: late,
		done: looked('rules'),
		todo: 'Tap “Rules”, then swipe it away',
	},
	{
		key: 'ask',
		title: 'Still stuck? Ask',
		body: 'Here you can ask about the table in your own words. Google’s Gemini answers. It needs a free key the first time, and it can be wrong.',
		target: () => '.handbar .ask-btn',
		skip: late,
		next: true,
	},
	{
		key: 'flip',
		title: 'Now make a mistake',
		body: 'Say you suit up, and then wish you hadn’t. You may change form only once a turn, so that would be a pity. Do it anyway.',
		target: () => '.handbar [data-act="flip"]',
		skip: late,
		done: (g) => g.players[0].form === 'hero',
		todo: 'Tap “Flip to Spider-Man”',
	},
	{
		key: 'undo',
		title: 'Take it back',
		body: 'Undo takes back your last move, and then the one before it, as often as you tap. Nobody minds: use it to try things out.',
		target: () => '.topbar [data-tool="undo"]',
		back: (g, ui) => (unplayed(g) && g.players[0].form === 'alter' && !ui.seen?.includes('undo') ? 'flip' : null),
		skip: late,
		done: (g) => g.players[0].form === 'alter',
		todo: 'Tap the ↶ arrow at the top',
	},
	{
		key: 'look',
		title: 'Before you play a card',
		body: 'Tap a card in your hand, and you also see its price and which cards would pay for it. If you can’t play it, it says why.',
		target: (g) => inHand(g, FURY),
		skip: late,
		done: looked('hand'),
		todo: 'Tap Nick Fury to read him',
	},
	{
		key: 'fury',
		title: 'Call Nick Fury',
		body: (g) => {
			const u = held(g, FURY)
			const pay = u === undefined || g.queue[0] ? [] : (payFor(g, 0, u) ?? [])
			return `Drag him up and let go anywhere on the table. If you change your mind, drop him back on your hand.${pay.length ? ` Paying now: ${pay.map((x) => card(g.insts[x].code).n).join(', ')}.` : ''}`
		},
		target: (g) => inHand(g, FURY),
		back: undone('fury'),
		done: (g) => !open('fury')(g),
		todo: 'Drag Nick Fury up onto the table',
	},
	{
		key: 'choose',
		title: 'He asks what you need',
		body: 'Any of the three is fine. If a question is in the way, tap “hide” to look at the table first. “Show the question” brings it back.',
		target: () => '.tray.prompt',
		back: undone('choose'),
		done: (g) => !open('choose')(g),
		todo: 'Tap your pick',
	},
	{
		key: 'help',
		title: 'Some cards need your help',
		body: 'The game can’t do every line of every card yet. Then a big “Your move!” window tells you what is left to do. Here comes one.',
		target: (g) => tile(inPlay(g)?.uid),
		back: undone('choose'),
		skip: (g) => !asks(g, 'manual'),
		next: true,
	},
	{
		key: 'when',
		title: 'Not yet, though',
		body: 'Nick Fury leaves at the end of the round. That is later, so for now there is nothing to do: just tap “Done” in the window.',
		target: (g) => tile(inPlay(g)?.uid),
		back: undone('choose'),
		skip: (g) => !asks(g, 'manual'),
		next: true,
	},
	{
		// the window hides the caption; this shows if he puts it aside with “Use the table”
		key: 'yours',
		title: 'Your move!',
		body: 'You put the window aside to use the table. That’s how you do a card by hand. Nick Fury’s part comes later, so you’re done here.',
		target: () => '.manual-banner',
		back: undone('yours'),
		done: (g) => !open('yours')(g),
		todo: 'Tap “Done”',
	},
	{
		key: 'end',
		title: 'Let the round end',
		body: (g) => (g.players[0].form === 'alter' ? 'Stay Peter: then Rhino only adds threat to his plan. Watch Nick Fury. When Rhino is finished, the round is over.' : 'Rhino will attack Spider-Man, so look out. When he is finished, the round is over, and Nick Fury should leave.'),
		target: () => '.handbar .acts .end',
		back: undone('end'),
		done: (g) => !open('end')(g),
		todo: 'Tap “End turn”, then once more',
	},
	{
		// only if he ends the turn as Spider-Man
		key: 'question',
		title: 'Rhino strikes',
		body: 'You know this one: defend, let an ally take it, or take it yourself. Pick what you like.',
		target: (g) => (g.queue[0] ? '.tray.prompt' : tile(rhino(g).uid)),
		back: undone('question'),
		done: (g) => !open('question')(g),
		todo: 'Tap your answer',
	},
	{
		key: 'leave',
		title: 'Now it’s your job',
		body: 'The round is over, but Nick Fury is still here. Tap him, scroll down to “Table tools”, open it and tap “Discard”. Then close the window.',
		target: (g) => tile(inPlay(g)?.uid),
		back: undone('leave'),
		done: (g) => !open('leave')(g),
		todo: 'Tap Nick Fury and discard him',
	},
	{
		key: 'tools',
		title: 'Fix anything',
		body: 'Every card has those tools: damage, threat, stunned, tired, draw a card. Use them whenever the table looks wrong. Undo works on them too.',
		target: (g) => tile(me(g).uid),
		back: undone('over'),
		next: true,
	},
	{
		key: 'menu',
		title: 'Time to go?',
		body: 'Leave whenever you like: every move is saved. On the first page, “Continue” brings back a real game, and “Learn to play” a lesson.',
		target: () => '.topbar [data-tool="menu"]',
		back: undone('over'),
		next: true,
	},
	{
		key: 'recap',
		title: 'You know your way around',
		body: 'Tap to read, drag to play, swipe right to close, ↶ to take it back. And if a card says “Your move!”, the table tools do the rest.',
		back: undone('over'),
		next: true,
	},
]
