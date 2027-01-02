// The tutorial's first chapter, "Your first turn" (chapters.ts lists them all), and what a lesson step is.
// The decks are stacked (firstTurnSetup) so the same things happen every time; each step points at one part of the
// table, explains it in our own words and, if it has `done`, waits for the player to do it.
import { card } from '../data/data'
import { handSize, payFor, playProblem, stat, thwartTargets, type Game } from '../engine/engine'

/** What the player has open or half done on the table (Board.tsx). */
export interface LessonUI {
	/** Choosing a target for an attack, a thwart or a card. */
	aiming: boolean
	/** "End turn" was tapped once: choosing cards to discard. */
	ending: boolean
	/** What was opened or tapped since this step began: card, hand (a card in hand), pile, log, rules, undo. */
	seen?: string[]
}
/** `G` is what a step looks at: the game, or the new-game wizard (firstGame.ts). */
export interface LessonStep<G = Game, U = LessonUI> {
	/** The saved place: never change it. */
	key: string
	title: string | ((g: G) => string)
	body: string | ((g: G) => string)
	/** CSS selector of what to point at (null: it isn't there, so an explanation of it is passed over). */
	target?: (g: G) => string | null
	/** What to point at instead while the player picks a target on the table (after “Thwart”, say). */
	aim?: (g: G) => string | null
	/** Show a "Next" button (otherwise the step waits for `done`). */
	next?: boolean
	done?: (g: G, ui: U) => boolean
	/** What to do, in a few words. */
	todo?: string | ((g: G) => string)
	/** The player undid what this step needs: the key of the step to go back to. */
	back?: (g: G, ui: U) => string | null
	/** This step's moment has passed (or never came): go on without it. */
	skip?: (g: G) => boolean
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

const KICK = '01005'
const TRACER = '01007'
const BACKFLIP = '01003'
// Swinging Web Kick, Strength, Heroic Intuition, Web-Shooter, Spider-Tracer, Backflip.
// The game pays for the kick with exactly Strength and Heroic Intuition; Spider-Tracer has no minion to go on.
export const FIRST_HAND = [KICK, '01090', '01065', '01008', TRACER, BACKFLIP]
// Black Cat, Haymaker, Aunt May, Energy, Mockingbird: nothing here interrupts the start of Rhino's turn
const FIRST_DRAWS = ['01002', '01087', '01006', '01088', '01083']

export function firstTurnSetup(g: Game): Game {
	stackHand(g, FIRST_HAND)
	g.players[0].deck = onTop(g, g.players[0].deck, FIRST_DRAWS)
	// a head start for Rhino, so there is something to thwart on the first turn
	g.insts[g.areas[0].main].thr = 1
	return g
}

/** This card in hand. */
export const held = (g: Game, code: string) => g.players[0].hand.find((u) => g.insts[u].code === code)
export const inHand = (g: Game, code: string) => {
	const u = held(g, code)
	return u === undefined ? null : `.handbar .hand [data-uid="${u}"]`
}
export const me = (g: Game) => g.insts[g.players[0].ident]
export const rhino = (g: Game) => g.insts[g.areas[0].villain]
/** Still in the turn this chapter is about. */
const firstTurn = (g: Game) => g.phase === 'player' && g.round === 1
/** Undone back to before the first turn. */
const toHand = (g: Game) => (g.phase === 'setup' ? 'keep' : null)
/** … or to before suiting up. */
const toFlip = (g: Game) => toHand(g) ?? (firstTurn(g) && g.players[0].form === 'alter' ? 'ready' : null)
/** The kick can be played now (not swapped away, and the cards to pay for it are still there). */
const canKick = (g: Game) => {
	const u = held(g, KICK)
	return firstTurn(g) && u !== undefined && !playProblem(g, 0, u)
}
const paysKick = (g: Game) => (payFor(g, 0, held(g, KICK)!) ?? []).map((u) => card(g.insts[u].code).n).join(' and ')
const kicked = (g: Game) => rhino(g).dmg >= 8
const toKick = (g: Game) => toFlip(g) ?? (canKick(g) && !kicked(g) ? 'kick' : null)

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
		body: 'This is the main scheme, what Rhino is trying to do. He has a head start here: 1 threat. More comes every round, and at 7 he pulls it off and you lose.',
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
		title: 'Suit up!',
		body: 'It’s your turn. Peter Parker can’t fight Rhino, but Spider-Man can. You may change form once in each of your turns.',
		target: () => '.handbar [data-act="flip"]',
		back: toHand,
		done: (g) => !firstTurn(g) || g.players[0].form === 'hero',
		todo: 'Tap “Flip to Spider-Man”',
	},
	{
		key: 'powers',
		title: 'What you can do',
		body: 'THW is how much threat you clear when you thwart. ATK is how hard you hit. DEF is how much of a hit you block when you defend.',
		target: () => '.mat.me .mat-head',
		back: toFlip,
		skip: (g) => !firstTurn(g),
		next: true,
	},
	{
		key: 'cost',
		title: 'What a card costs',
		body: 'Top left is the price: this kick costs 3. You pay with other cards from your hand. The symbols at a card’s bottom left are what it pays: most give 1, Strength gives 2.',
		target: (g) => inHand(g, KICK),
		back: toFlip,
		skip: (g) => !canKick(g) || kicked(g),
		next: true,
	},
	{
		key: 'kick',
		title: 'Kick him!',
		body: (g) => `Swinging Web Kick deals 8 damage. The game picks the cards that pay for it: ${paysKick(g)}. Want to check first? Tap the kick to read it.`,
		target: (g) => inHand(g, KICK),
		back: toFlip,
		done: (g) => !canKick(g) || kicked(g),
		todo: 'Drag the kick up onto the table',
	},
	{
		key: 'hit',
		title: 'What a hit!',
		body: (g) => `Rhino has ${stat(g, rhino(g).uid, 'hp') - rhino(g).dmg} hit points left. The kick and the cards that paid for it are in your discard pile. When your deck runs out, they are shuffled into a new one.`,
		target: (g) => tile(rhino(g).uid),
		back: toKick,
		skip: (g) => !firstTurn(g) || !kicked(g),
		next: true,
	},
	{
		key: 'thwart',
		title: 'Now stop his plan',
		body: 'Spider-Man can also act without a card: attack for 2, or thwart to clear 1 threat. Either one tires him out, so he only gets to pick one. Clear that threat!',
		target: () => '.handbar [data-act="thwart"]',
		back: toKick,
		done: (g) => !firstTurn(g) || me(g).ex,
		skip: (g) => !thwartTargets(g, 0).length,
		todo: 'Tap “Thwart (1)”',
	},
	{
		key: 'tired',
		title: 'Tired out',
		body: 'Spider-Man’s card is turned sideways. That is called exhausted: he can’t attack or thwart again now. He is ready again when your turn ends.',
		target: (g) => tile(me(g).uid),
		back: (g) => toFlip(g) ?? (firstTurn(g) && !me(g).ex && thwartTargets(g, 0).length ? 'thwart' : null),
		skip: (g) => !firstTurn(g) || !me(g).ex,
		next: true,
	},
	{
		key: 'end',
		title: 'Enough for one turn',
		body: (g) => `You may play as many cards as you can pay for.${held(g, BACKFLIP) === undefined ? '' : ' But keep Backflip: it stops all the damage of one attack in Rhino’s turn.'}`,
		target: () => '.handbar .acts .end',
		back: toFlip,
		done: (g, ui) => ui.ending || !firstTurn(g),
		todo: 'Tap “End turn”',
	},
	{
		key: 'swap',
		title: 'Out with the old',
		body: (g) => `You are about to draw back up to ${handSize(g, 0)} cards. First, throw away any you don’t want.${held(g, TRACER) === undefined ? '' : ' Spider-Tracer goes on a minion, and there is none here: a good one to lose.'}`,
		target: () => '.handbar',
		back: (g, ui) => toFlip(g) ?? (firstTurn(g) && !ui.ending ? 'end' : null),
		done: (g) => !firstTurn(g),
		todo: 'Tap the cards to lose, then “End turn”',
	},
	{
		key: 'drawn',
		title: 'Your first turn is done!',
		body: (g) => `You drew back up to ${handSize(g, 0)} cards and Spider-Man is ready again.${g.players[0].hand.length > handSize(g, 0) ? ' Rhino is already charging, and Spider-Sense drew you one card more!' : ''} Now it’s the villain’s turn, and that is the next chapter.`,
		target: () => '.handbar .hand',
		back: (g) => toFlip(g) ?? (firstTurn(g) ? 'end' : null),
		next: true,
	},
]
