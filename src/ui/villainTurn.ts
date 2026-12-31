// The tutorial's second chapter, "The villain's turn": Rhino's phase against Spider-Man, then the same phase against Peter Parker.
// It starts at the end of the first turn, with the kick and the thwart of chapter 1 already made.
import { card } from '../data/data'
import { apply, stat, threshold, type Game } from '../engine/engine'
import { firstTurnSetup, held, me, onTop, rhino, stackHand, tile, type LessonStep } from './lesson'

const KICK = '01005'
const HORN = '01100'
// the kick, the two cards that pay for it, then Web-Shooter, Haymaker and Aunt May: nothing that interrupts Rhino
const HAND = [KICK, '01090', '01065', '01008', '01087', '01006']
// Black Cat, Energy, Jessica Jones, For Justice!, Helicarrier, Genius, Interrogation Room, Surveillance Team: the same goes for these
const DRAWS = ['01002', '01088', '01059', '01060', '01092', '01089', '01063', '01064']
// Charge (boost 2), Hard to Keep Down; Hydra Mercenary (boost 1), Enhanced Ivory Horn
const ENCOUNTERS = ['01099', '01104', '01101', HORN]

export function villainTurnSetup(start: Game): Game {
	let g = firstTurnSetup(start)
	stackHand(g, HAND)
	g.players[0].deck = onTop(g, g.players[0].deck, DRAWS)
	g.areas[0].encDeck = onTop(g, g.areas[0].encDeck, ENCOUNTERS)
	g = apply(g, { t: 'mulligan', player: 0, cards: [] })
	g = apply(g, { t: 'flip', player: 0 })
	g = apply(g, { t: 'play', player: 0, uid: held(g, KICK)!, pay: [] })
	return apply(g, { t: 'basic', player: 0, power: 'thwart', target: g.areas[0].main })
}

const threat = (g: Game) => g.insts[g.areas[0].main].thr
const left = (g: Game) => stat(g, rhino(g).uid, 'hp') - rhino(g).dmg
const turn = (g: Game, round: number) => g.phase === 'player' && g.round === round
/** Rhino is attacking: the question whether to defend is open. */
const asked = (g: Game) => g.queue[0]?.kind === 'defend'
const horn = (g: Game) => Object.values(g.insts).find((x) => x.code === HORN && x.zone !== 'encDeck' && x.zone !== 'encDiscard')

/** Undone back to before the first villain phase, or to Rhino's attack in it. */
const toEnd = (g: Game) => (turn(g, 1) ? 'end' : null)
const toDefend = (g: Game) => toEnd(g) ?? (g.round === 1 && asked(g) ? 'defend' : null)
/** … or to the second turn. */
const toPeter = (g: Game) => toDefend(g) ?? (turn(g, 2) ? (g.players[0].form === 'hero' ? 'peter' : 'again') : null)
/** Only while Spider-Man still stands there as the attack left him. */
const justHit = (g: Game) => turn(g, 2) && g.players[0].form === 'hero'
/** Rhino has just had his turn against Peter. */
const schemed = (g: Game) => turn(g, 3) && g.players[0].form === 'alter'

export const VILLAIN_TURN: LessonStep[] = [
	{
		key: 'story',
		title: 'The story so far',
		body: 'You kicked Rhino for 8 and cleared the threat from his plan. Now the villain gets a turn, always in the same order.',
		next: true,
	},
	{
		key: 'end',
		title: 'Let him come',
		body: 'Hold on to your cards this time. End your turn, and Rhino starts his.',
		target: () => '.handbar .acts .end',
		done: (g) => !turn(g, 1),
		todo: 'Tap “End turn”, then once more',
	},
	{
		key: 'threat',
		title: 'First, his plan grows',
		body: (g) => `The main scheme gets 1 threat at the start of every villain turn, whatever you do. It has ${threat(g)} now, and at ${threshold(g, 0)} you lose.`,
		target: (g) => tile(g.areas[0].main),
		back: toEnd,
		skip: (g) => g.round !== 1 || !asked(g),
		next: true,
	},
	{
		key: 'attack',
		title: 'Then he attacks',
		body: (g) => `Rhino swings at Spider-Man. His ATK is ${stat(g, rhino(g).uid, 'atk')}. His facedown boost card may add more: you see it after you choose.`,
		target: (g) => tile(rhino(g).uid),
		back: toEnd,
		skip: (g) => g.round !== 1 || !asked(g),
		next: true,
	},
	{
		key: 'defend',
		title: 'Defend, or take it?',
		body: (g) => `Defending blocks ${stat(g, me(g).uid, 'def')} damage, but Spider-Man stays exhausted through your next turn. Take the hit, and he can still act.`,
		target: () => '.tray.prompt',
		back: toEnd,
		done: (g) => !(g.round === 1 && asked(g)),
		todo: 'Tap your answer',
	},
	{
		key: 'boost',
		title: 'The boost card',
		body: (g) =>
			`Charge has 2 boost symbols: 2 more damage, so 4 in all. ${me(g).dmg < 4 ? `You blocked 3 and lost only ${me(g).dmg}. But Spider-Man is tired.` : `You took all ${me(g).dmg}, but Spider-Man didn’t tire himself out.`}`,
		target: (g) => tile(me(g).uid),
		back: toDefend,
		skip: (g) => !justHit(g),
		next: true,
	},
	{
		key: 'encounter',
		title: 'Last, an encounter card',
		body: (g) => `Every villain turn ends with a card from his deck. This was Hard to Keep Down: Rhino healed 4, so he has ${left(g)} hit points left.`,
		target: () => '.board [data-pile="encDiscard"]',
		back: toDefend,
		skip: (g) => !justHit(g),
		next: true,
	},
	{
		key: 'peter',
		title: 'Now try it as Peter',
		body: 'It’s your turn again. What does Rhino do when he can’t find Spider-Man? Change back to Peter Parker and see.',
		target: () => '.handbar [data-act="flip"]',
		back: toDefend,
		done: (g) => !turn(g, 2) || g.players[0].form === 'alter',
		todo: 'Tap “Flip to Peter Parker”',
	},
	{
		key: 'again',
		title: 'End your turn',
		body: 'Play a card first if you like. Peter holds 6 cards, one more than Spider-Man. When you’re ready, let Rhino have his turn.',
		target: () => '.handbar .acts .end',
		back: (g) => toDefend(g) ?? (turn(g, 2) && g.players[0].form === 'hero' ? 'peter' : null),
		done: (g) => !turn(g, 2),
		todo: 'Tap “End turn”, then once more',
	},
	{
		key: 'schemes',
		title: 'No fight, more plan',
		body: (g) => `Rhino doesn’t attack Peter: he schemes. The usual 1 threat, his SCH of 1, and 1 for a boost card. That makes ${threat(g)} of ${threshold(g, 0)}.`,
		target: (g) => tile(g.areas[0].main),
		back: toPeter,
		skip: (g) => !schemed(g),
		next: true,
	},
	{
		key: 'horn',
		title: 'This card stays',
		body: (g) => `${card(HORN).n} is stuck to Rhino: +1 ATK, so he now hits for ${stat(g, rhino(g).uid, 'atk')}. Tap it to read how to get rid of it.`,
		target: (g) => tile(horn(g)?.uid),
		back: toPeter,
		skip: (g) => !schemed(g),
		next: true,
	},
	{
		key: 'order',
		title: 'That’s the villain’s turn!',
		body: 'Threat goes up, the villain acts, then an encounter card. He attacks Spider-Man. Against Peter he schemes, so the plan grows faster.',
		back: toPeter,
		next: true,
	},
]
