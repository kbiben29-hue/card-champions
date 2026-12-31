// The tutorial's first chapter, "Your first turn" (chapters.ts lists them all), and what a lesson step is.
// The decks are stacked (firstTurnSetup) so the same things happen every time; each step points at one part of the
// table, explains it in our own words and, if it has `done`, waits for the player to do it.
import { card } from '../data/data'
import type { Game } from '../engine/engine'

/** What the player has open or half done on the table (Board.tsx). */
export interface LessonUI {
	/** Choosing a target for an attack, a thwart or a card. */
	aiming: boolean
	/** "End turn" was tapped once: choosing cards to discard. */
	ending: boolean
}
export interface LessonStep {
	/** The saved place: never change it. */
	key: string
	title: string
	body: string | ((g: Game) => string)
	/** CSS selector of what to point at (null: it isn't there, so an explanation of it is passed over). */
	target?: (g: Game) => string | null
	/** Show a "Next" button (otherwise the step waits for `done`). */
	next?: boolean
	done?: (g: Game, ui: LessonUI) => boolean
	/** What to do, in a few words. */
	todo?: string
	/** The player undid what this step needs: the key of the step to go back to. */
	back?: (g: Game, ui: LessonUI) => string | null
	/** This step's moment has passed (or never came): go on without it. */
	skip?: (g: Game) => boolean
}

/** A card on the table. */
export const tile = (uid: number | undefined) => (uid === undefined ? null : `.board [data-uid="${uid}"]`)

/** Put these cards on top of a pile, in this order. */
export function onTop(g: Game, pile: number[], codes: string[]): number[] {
	const rest = [...pile]
	const top = codes.flatMap((c) => {
		const k = rest.findIndex((u) => g.insts[u].code === c)
		if (k < 0) throw new Error(`${card(c).n} isn't in this pile`)
		return rest.splice(k, 1)
	})
	return [...top, ...rest]
}

/** Swap the opening hand for these cards (UI side: the engine stays untouched). */
export function stackHand(g: Game, codes: string[]) {
	const p = g.players[0]
	const all = onTop(g, [...p.hand, ...p.deck], codes)
	p.hand = all.slice(0, codes.length)
	p.deck = all.slice(codes.length)
	for (const u of p.hand) g.insts[u].zone = 'hand'
	for (const u of p.deck) g.insts[u].zone = 'deck'
}

// Swinging Web Kick, Strength, Genius, Mockingbird, Web-Shooter, Backflip
export const FIRST_HAND = ['01005', '01090', '01089', '01083', '01008', '01003']

export function firstTurnSetup(g: Game): Game {
	stackHand(g, FIRST_HAND)
	return g
}

/** Undone back to before the first turn. */
const toHand = (g: Game) => (g.phase === 'setup' ? 'keep' : null)

export const FIRST_TURN: LessonStep[] = [
	{
		key: 'hello',
		title: 'Welcome, hero!',
		body: 'You are Spider-Man, and Rhino is up to no good. Nobody plays Rhino: the game moves him for you. Knock him out before he knocks you out or finishes his plan.',
		next: true,
	},
	{
		key: 'villain',
		title: 'The villain',
		body: 'This is Rhino. The heart shows his hit points: 14. Bring them to 0 and a tougher Rhino takes his place. Beat that one too and you win!',
		target: (g) => tile(g.areas[0].villain),
		next: true,
	},
	{
		key: 'scheme',
		title: 'His plan',
		body: 'This is the main scheme, what Rhino is trying to do. Threat builds up on it every round. If it gets to 7, he pulls it off and you lose, so keep it low.',
		target: (g) => tile(g.areas[0].main),
		next: true,
	},
	{
		key: 'identity',
		title: 'This is you',
		body: 'You start as Peter Parker, with 10 hit points. If they run out, you lose. The other side of this card is Spider-Man: Peter rests and heals, Spider-Man fights.',
		target: (g) => tile(g.players[0].ident),
		next: true,
	},
	{
		key: 'hand',
		title: 'Your hand',
		body: 'These six cards are your moves, gadgets and friends. They are also your money: you pay for one card by discarding others.',
		target: () => '.handbar .hand',
		next: true,
	},
	{
		key: 'keep',
		title: 'Keep it or swap it',
		body: 'Before the first round you may swap any cards you don’t like, once. This is a good hand, so keep all of it.',
		target: () => '.tray.prompt button.primary',
		done: (g) => g.phase !== 'setup',
		todo: 'Tap “Keep this hand”',
	},
	{
		key: 'ready',
		title: 'You’re ready!',
		body: 'That is the whole table: a villain, his plan, you and your cards. The guided first turn is coming next. Until then, play on by yourself if you like: cards that glow green can be played.',
		target: () => '.handbar .hand',
		back: toHand,
		next: true,
	},
]
