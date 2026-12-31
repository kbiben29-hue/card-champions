// The tutorial's third chapter, "Hero or alter-ego": Spider-Man is badly hurt, so Peter Parker rests, asks Aunt May for help, and pays for it in threat.
// It starts in round 2, after a first turn and an attack played out in `setup`.
import { card } from '../data/data'
import { actionsFor, apply, handSize, payFor, playProblem, stat, thwartTargets, threshold, type Game } from '../engine/engine'
import { held, inHand, me, onTop, rhino, stackHand, tile, type LessonStep } from './lesson'

const KICK = '01005'
const MAY = '01006'
const JUSTICE = '01060'
const GENIUS = '01089'
/** What the first turn is played with: the kick and the two cards that pay for it. */
const BEFORE = [KICK, '01090', '01065', '01008', '01087', '01006']
// Aunt May, For Justice!, Genius (pays for it), Haymaker, Jessica Jones, Helicarrier: nothing that interrupts Rhino
export const HAND = [MAY, JUSTICE, GENIUS, '01087', '01059', '01092']
// Black Cat, Energy, Interrogation Room, Surveillance Team, Web-Shooter, Daredevil: the same goes for these
const DRAWS = ['01002', '01088', '01063', '01064', '01008', '01058']
// Charge (boost 2), Hard to Keep Down; Shocker (boost 2), Hard to Keep Down
const ENCOUNTERS = ['01099', '01104', '01103', '01104']
/** Hurt this badly when the chapter starts: resting and Aunt May heal exactly this much. */
const HURT = 7

export function changeFormSetup(g: Game): Game {
	stackHand(g, BEFORE)
	g.areas[0].encDeck = onTop(g, g.areas[0].encDeck, ENCOUNTERS)
	g = apply(g, { t: 'mulligan', player: 0, cards: [] })
	g = apply(g, { t: 'flip', player: 0 })
	g = apply(g, { t: 'play', player: 0, uid: held(g, KICK)!, pay: [] })
	g = apply(g, { t: 'endTurn', player: 0, discard: [] })
	g = apply(g, { t: 'answer', player: 0, value: null })
	stackHand(g, HAND)
	g.players[0].deck = onTop(g, g.players[0].deck, DRAWS)
	me(g).dmg = HURT
	return g
}

const threat = (g: Game) => g.insts[g.areas[0].main].thr
const left = (g: Game) => stat(g, me(g).uid, 'hp') - me(g).dmg
const turn = (g: Game, round: number) => g.phase === 'player' && g.round === round
const peter = (g: Game) => g.players[0].form === 'alter'
const may = (g: Game) => Object.values(g.insts).find((x) => x.code === MAY && x.zone === 'play')
const can = (g: Game, code: string) => {
	const u = held(g, code)
	return u !== undefined && !playProblem(g, 0, u)
}
/** The second turn, with Peter at home. */
const resting = (g: Game) => turn(g, 2) && peter(g)
/** Rhino has schemed against Peter, and it's the player's turn again. */
const later = (g: Game) => turn(g, 3)
/** Peter's own resource is still to be had this round. */
const clever = (g: Game) => actionsFor(g, 0, me(g).uid).some((a) => a.intent.t === 'ability' && !a.why)
const paid = (g: Game, code: string) => (payFor(g, 0, held(g, code)!) ?? []).map((u) => card(g.insts[u].code).n).join(' and ')

/** Undone back to before the change to Peter. */
const toFlip = (g: Game) => (turn(g, 2) && !peter(g) ? 'flip' : null)
/** … or to before the villain's turn. */
const toEnd = (g: Game) => toFlip(g) ?? (resting(g) ? 'end' : null)
/** … or to before suiting up again. */
const toSuit = (g: Game) => toEnd(g) ?? (later(g) && peter(g) && !g.players[0].flippedThisRound ? 'suit' : null)
/** Spider-Man can still play For Justice!, and there is something to clear. */
const canClear = (g: Game) => later(g) && !peter(g) && can(g, JUSTICE) && thwartTargets(g, 0).length > 0
const toJustice = (g: Game) => toSuit(g) ?? (canClear(g) ? 'justice' : null)
/** For Justice! is asking what paid for it. */
const asking = (g: Game) => g.queue[0]?.kind === 'choose' && g.insts[g.queue[0].card ?? -1]?.code === JUSTICE
const brainy = (g: Game) => g.players[0].discard.some((u) => g.insts[u].code === GENIUS)

export const CHANGE_FORM: LessonStep[] = [
	{
		key: 'story',
		title: 'A rough fight',
		body: 'Round 2. Rhino has been hitting hard, and it’s your turn. Every turn starts with the same question: Spider-Man or Peter Parker?',
		next: true,
	},
	{
		key: 'hurt',
		title: 'First look: your health',
		body: (g) => `Only ${left(g)} hit points left! Rhino hits for ${stat(g, rhino(g).uid, 'atk')}, and a boost card can add 2. One bad hit could knock you out.`,
		target: (g) => tile(me(g).uid),
		skip: (g) => !turn(g, 2) || peter(g),
		next: true,
	},
	{
		key: 'room',
		title: 'Second look: his plan',
		body: (g) => `Just ${threat(g)} threat of ${threshold(g, 0)}. There is room for a little more. Low health and low threat: a good time to go home.`,
		target: (g) => tile(g.areas[0].main),
		skip: (g) => !turn(g, 2) || peter(g),
		next: true,
	},
	{
		key: 'flip',
		title: 'Go home, Peter',
		body: 'You may change form once a turn. Don’t attack or thwart first: then Peter comes home too tired to rest.',
		target: () => '.handbar [data-act="flip"]',
		done: (g) => !turn(g, 2) || peter(g),
		todo: 'Tap “Flip to Peter Parker”',
	},
	{
		key: 'recover',
		title: 'Take a rest',
		body: (g) => `Peter can’t attack or thwart, but he can recover. It heals his REC, ${stat(g, me(g).uid, 'rec')} hit points, and exhausts him.`,
		target: () => '.handbar [data-act="recover"]',
		back: toFlip,
		done: (g) => !resting(g) || me(g).ex,
		todo: 'Tap “Recover (3)”',
	},
	{
		key: 'clever',
		title: 'Clever Peter',
		body: 'Once a round, Peter’s Scientist power makes 1 resource. That pays for a cheap card, so you keep the others.',
		target: () => '.handbar [data-act="ability"]',
		back: toFlip,
		done: (g) => !resting(g) || !clever(g) || !can(g, MAY),
		todo: 'Tap “Resource ability”',
	},
	{
		key: 'may',
		title: 'Call Aunt May',
		body: 'Some cards help only Peter, and Aunt May is one. She costs 1: just what Peter made. Played without it, a card from your hand pays.',
		target: (g) => inHand(g, MAY),
		back: (g) => toFlip(g) ?? (resting(g) && clever(g) && can(g, MAY) ? 'clever' : null),
		done: (g) => !resting(g) || !can(g, MAY),
		todo: 'Drag Aunt May up onto the table',
	},
	{
		key: 'care',
		title: 'A hot meal',
		body: 'She stays on the table. Exhaust her to heal 4 damage from Peter. She is ready again every round, but she only helps while you are Peter.',
		target: (g) => tile(may(g)?.uid),
		back: (g) => toFlip(g) ?? (resting(g) && can(g, MAY) ? 'may' : null),
		done: (g) => !resting(g) || !may(g) || may(g)!.ex || !me(g).dmg,
		todo: 'Tap Aunt May, then her power',
	},
	{
		key: 'better',
		title: 'Much better!',
		body: (g) => `Peter is back to ${left(g)} hit points. And while you are Peter, Rhino won’t attack you.`,
		target: (g) => tile(me(g).uid),
		back: (g) => toFlip(g) ?? (resting(g) && !me(g).ex ? 'recover' : resting(g) && may(g) && !may(g)!.ex && me(g).dmg ? 'care' : null),
		skip: (g) => !resting(g),
		next: true,
	},
	{
		key: 'end',
		title: 'A bigger hand',
		body: (g) => `End your turn as Peter and you draw up to ${handSize(g, 0)} cards. Spider-Man gets only 5.${held(g, JUSTICE) === undefined ? '' : ' Keep For Justice! and Genius: you’ll need them.'}`,
		target: () => '.handbar .acts .end',
		back: toFlip,
		done: (g) => !turn(g, 2),
		todo: 'Tap “End turn”, then once more',
	},
	{
		key: 'price',
		title: 'The price',
		body: (g) => `Nobody was there to stop Rhino, so he schemed. The threat went from 1 to ${threat(g)}: 1 as always, 1 for his SCH and 2 for a boost card.`,
		target: (g) => tile(g.areas[0].main),
		back: toEnd,
		skip: (g) => !later(g) || !peter(g) || threat(g) !== 5,
		next: true,
	},
	{
		key: 'danger',
		title: 'One more day off?',
		body: (g) => `Better not. Another turn like that adds up to 4, and at ${threshold(g, 0)} he wins. You are healthy now and the plan is close: time for Spider-Man.`,
		target: (g) => tile(g.areas[0].main),
		back: toEnd,
		skip: (g) => !later(g) || !peter(g) || threat(g) + 4 < threshold(g, 0),
		next: true,
	},
	{
		key: 'suit',
		title: 'Back in the suit',
		body: 'A new turn, so you may change form again.',
		target: () => '.handbar [data-act="flip"]',
		back: toEnd,
		done: (g) => !later(g) || !peter(g),
		todo: 'Tap “Flip to Spider-Man”',
	},
	{
		key: 'justice',
		title: 'Clean up',
		body: (g) => `Other cards work only for the hero, like For Justice!. It clears 3 threat, or 4 if a card with the brain symbol helps pay. Paying now: ${paid(g, JUSTICE)}.`,
		target: (g) => inHand(g, JUSTICE),
		back: toSuit,
		done: (g) => !canClear(g),
		todo: 'Drag For Justice! up onto the table',
	},
	{
		key: 'brain',
		title: 'What did you pay with?',
		body: (g) => (brainy(g) ? 'Genius has the brain symbol, so the answer is yes: 4 threat gone.' : 'The card wants to know if a brain symbol helped pay for it. Then it clears 4 threat instead of 3.'),
		target: () => '.tray.prompt',
		back: toJustice,
		done: (g) => !asking(g),
		todo: 'Tap your answer',
	},
	{
		key: 'both',
		title: 'Now you know both sides',
		body: (g) =>
			g.phase === 'over'
				? 'This time it went wrong. Undo and try the other side, or start this chapter again.'
				: 'Badly hurt and little threat? Be Peter and heal. Plenty of threat, or feeling fit? Be Spider-Man. Look at both numbers at the start of every turn.',
		back: toJustice,
		next: true,
	},
]
