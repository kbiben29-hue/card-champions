// The tutorial's ninth chapter, "Winning and losing": both ways to lose, seen close up, and Rhino beaten twice.
// It starts in round 3 of a fight nearly lost: 4 hit points left, 5 of 7 threat, and Rhino (I) 2 damage from falling.
// His stage II searches for Breakin' & Takin' and shuffles his deck, so the seed was picked for what comes after it:
// a boost card of 2 and a Hydra Bomber among the two encounter cards.
import { card } from '../data/data'
import { apply, payFor, playProblem, stat, threshold, thwartTargets, type Game } from '../engine/engine'
import { held, inHand, me, onTop, rhino, stackHand, tile, type LessonStep } from './lesson'

const KICK = '01005'
const JUSTICE = '01060'
const GENIUS = '01089'
const HAZARD = '01107'
const BOMBER = '01110'
const TOUGH = '01105'
const ALARM = '01112'
// Genius comes first, so it pays for For Justice!; Strength and Energy are left for the kick
export const LAST_HAND = [GENIUS, JUSTICE, '01090', '01088', KICK]
// First Aid, Heroic Intuition, Aunt May, Web-Shooter and a second kick; Surveillance Team from Spider-Sense
const DRAWS = ['01064', '01086', '01065', '01006', '01008', KICK]
// Crowd Control, Hydra Bomber, False Alarm, Shocker, Bomb Scare, False Alarm: all that is left of Rhino's deck
const LEFT = ['01108', BOMBER, ALARM, '01103', '01109', ALARM]

export function winLoseSetup(g: Game): Game {
	const ar = () => g.areas[0]
	stackHand(g, ['01091', '01092', '01007', '01063', '01093', '01064'])
	g.players[0].deck = onTop(g, g.players[0].deck, ['01063', '01064', '01059'])
	// twice no boost; I'm Tough and False Alarm, both taken off again below
	ar().encDeck = onTop(g, ar().encDeck, ['01187', TOUGH, '01187', ALARM])
	g = apply(g, { t: 'mulligan', player: 0, cards: [] })
	g = apply(g, { t: 'flip', player: 0 })
	while (g.round < 3) {
		g = apply(g, { t: 'endTurn', player: 0, discard: [] })
		while (g.queue[0]) g = apply(g, { t: 'answer', player: 0, value: null }) // takes the hit
	}
	me(g).dmg = 6
	rhino(g).dmg = 12
	rhino(g).tough = 0
	me(g).conf = 0
	g.insts[ar().main].thr = 5
	stackHand(g, LAST_HAND)
	g.players[0].deck = onTop(g, g.players[0].deck, DRAWS)
	const enc = onTop(g, [...ar().encDeck, ...ar().encDiscard], LEFT)
	ar().encDeck = enc.slice(0, LEFT.length)
	ar().encDiscard = enc.slice(LEFT.length)
	for (const u of ar().encDeck) g.insts[u].zone = 'encDeck'
	for (const u of ar().encDiscard) g.insts[u].zone = 'encDiscard'
	return g
}

const mine = (g: Game) => g.phase === 'player' && g.round === 3
const after = (g: Game) => g.phase === 'player' && g.round > 3
export const won = (g: Game) => g.phase === 'over' && g.winner === 'heroes'
const main = (g: Game) => g.insts[g.areas[0].main]
const second = (g: Game) => g.areas[0].vStage > 0
const left = (g: Game) => stat(g, rhino(g).uid, 'hp') - rhino(g).dmg
const hp = (g: Game) => stat(g, me(g).uid, 'hp') - me(g).dmg
const room = (g: Game) => threshold(g, 0) - main(g).thr
const there = (g: Game, code: string) => Object.values(g.insts).find((x) => x.code === code && ['engaged', 'side'].includes(x.zone))
const asks = (g: Game, code: string) => g.insts[(g.queue[0] as { card?: number } | undefined)?.card ?? -1]?.code === code
const can = (g: Game, code: string) => {
	const u = held(g, code)
	return u !== undefined && !g.queue[0] && !playProblem(g, 0, u)
}
const pays = (g: Game, code: string) => {
	const u = held(g, code)
	if (u === undefined || g.queue[0]) return 'Now pick who gets it.'
	return `Paying now: ${(payFor(g, 0, u) ?? []).map((x) => card(g.insts[x].code).n).join(', ')}.`
}
const points = (n: number) => `${n} hit point${n === 1 ? '' : 's'}`

/** Everything there is to do, in order. */
const TODO: [string, (g: Game) => boolean][] = [
	['justice', (g) => mine(g) && ((can(g, JUSTICE) && thwartTargets(g, 0).length > 0) || (g.queue[0]?.kind === 'target' && asks(g, JUSTICE)))],
	['brain', (g) => mine(g) && g.queue[0]?.kind === 'choose' && asks(g, JUSTICE)],
	['small', (g) => mine(g) && !second(g) && g.players[0].form === 'hero' && !me(g).ex],
	['kick', (g) => mine(g) && second(g) && (can(g, KICK) || asks(g, KICK))],
	['end', mine],
	['defend', (g) => g.round === 3 && g.queue[0]?.kind === 'defend'],
	['bomber', (g) => g.round === 3 && asks(g, BOMBER)],
	['finish', (g) => after(g) && second(g) && left(g) <= 8 && (can(g, KICK) || asks(g, KICK))],
	// off the main path, and after a defeat, until Rhino is beaten
	['free', (g) => !won(g)],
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

export const WIN_LOSE: LessonStep[] = [
	{
		key: 'story',
		title: 'The last stand',
		body: 'Round 3. Rhino is nearly down, but so are you. To win, beat him twice: Rhino I, then Rhino II. You can lose in two ways. Here they are.',
		next: true,
	},
	{
		key: 'hearts',
		title: 'Danger 1: your hit points',
		body: (g) => `You have ${points(hp(g))} left. At 0 the game is over, right then. Rhino hits for ${stat(g, rhino(g).uid, 'atk')}, and a boost card often adds 1 or 2.`,
		target: (g) => tile(me(g).uid),
		next: true,
	},
	{
		key: 'plan',
		title: 'Danger 2: his plan',
		body: (g) => `${main(g).thr} threat, and at ${threshold(g, 0)} you lose, right then. It grows by 1 every round, so it takes just one bad card more.`,
		target: (g) => tile(main(g).uid),
		next: true,
	},
	{
		key: 'justice',
		title: 'Get out of danger first',
		body: (g) => `For Justice! clears 3 threat, or 4 with a brain symbol. ${pays(g, JUSTICE)}`,
		target: (g) => (asks(g, JUSTICE) ? tile(main(g).uid) : inHand(g, JUSTICE)),
		back: undone('justice'),
		done: (g) => !open('justice')(g),
		todo: 'Drag For Justice! up onto the table',
	},
	{
		key: 'brain',
		title: 'A brain symbol?',
		body: (g) => (g.players[0].discard.some((u) => g.insts[u].code === GENIUS) ? 'Genius paid for it, and has the brain symbol. So the answer is yes: 4 threat gone.' : 'With a brain symbol it clears 4 threat, without one 3.'),
		target: () => '.tray.prompt',
		back: undone('brain'),
		done: (g) => !open('brain')(g),
		todo: 'Tap your answer',
	},
	{
		key: 'small',
		title: 'Just enough',
		body: (g) => `Rhino has ${points(left(g))} left. Damage that is left over doesn’t count against the next Rhino. So use your free attack for ${stat(g, me(g).uid, 'atk')}, and save the kick.`,
		target: () => '.handbar [data-act="attack"]',
		aim: (g) => tile(rhino(g).uid),
		back: undone('small'),
		done: (g) => !open('small')(g),
		todo: 'Tap “Attack”',
	},
	{
		key: 'stage',
		title: 'Rhino II steps up',
		body: (g) => `One down! But the new Rhino is fresh: ${card(rhino(g).code).hp} hit points, and he hits for ${card(rhino(g).code).atk}. This is the last one. Beat him and you win.`,
		target: (g) => tile(rhino(g).uid),
		back: undone('kick'),
		skip: (g) => !mine(g) || !second(g),
		next: true,
	},
	{
		key: 'arrives',
		title: 'And he brings trouble',
		body: 'A new stage often does something as it arrives. Rhino II fetches this side scheme: HAZARD, one more encounter card every round.',
		target: (g) => tile(there(g, HAZARD)?.uid),
		back: undone('kick'),
		skip: (g) => !mine(g),
		next: true,
	},
	{
		key: 'kick',
		title: 'Now the big one',
		body: (g) => `8 damage, and none of it wasted. ${pays(g, KICK)}`,
		target: (g) => (asks(g, KICK) ? tile(rhino(g).uid) : inHand(g, KICK)),
		aim: (g) => tile(rhino(g).uid),
		back: undone('kick'),
		done: (g) => !open('kick')(g),
		todo: 'Drag the kick up onto the table',
	},
	{
		key: 'end',
		title: 'Count before you end',
		body: (g) => `Can he beat you this round? His plan needs ${room(g)} more threat. He hits for ${stat(g, rhino(g).uid, 'atk')} plus a boost, and you have ${points(hp(g))}. Look out for that hit!`,
		target: () => '.handbar .acts .end',
		back: undone('end'),
		done: (g) => !mine(g),
		todo: 'Tap “End turn”, then once more',
	},
	{
		key: 'defend',
		title: 'This one could end it',
		body: (g) => `He hits for ${stat(g, rhino(g).uid, 'atk')}, the boost comes on top, and you have ${points(hp(g))}. Defending blocks ${stat(g, me(g).uid, 'def')}. Being tired next turn beats being out.`,
		target: () => '.tray.prompt',
		back: undone('defend'),
		done: (g) => !open('defend')(g),
		todo: 'Tap “Defend with Spider-Man”',
	},
	{
		key: 'bomber',
		title: 'Which can you spare?',
		body: (g) => `2 damage, or 1 threat? You have ${points(hp(g))} left, and his plan has room for ${room(g)} more threat. ${hp(g) <= 2 ? 'The damage would finish you!' : 'Take the one that is further from its end.'}`,
		target: () => '.tray.prompt',
		back: undone('bomber'),
		done: (g) => !open('bomber')(g),
		todo: 'Tap your answer',
	},
	{
		key: 'finish',
		title: 'Finish it!',
		body: (g) => `Rhino has ${points(left(g))} left, the kick does 8. If you can win now, win! ${pays(g, KICK)}`,
		target: (g) => (asks(g, KICK) ? tile(rhino(g).uid) : inHand(g, KICK)),
		aim: (g) => tile(rhino(g).uid),
		back: undone('finish'),
		done: (g) => !open('finish')(g),
		todo: 'Drag the kick up, then tap Rhino',
	},
	{
		// only if he went another way: he plays on by himself
		key: 'free',
		title: 'Bring it home',
		body: (g) => `Rhino${second(g) ? '' : ' I'} has ${points(Math.max(0, left(g)))} left. You have ${Math.max(0, hp(g))}, and his plan has room for ${Math.max(0, room(g))} more threat. Fix whichever is closest to its end, then hit him.`,
		target: (g) => (g.queue[0] ? '.tray.prompt' : tile(rhino(g).uid)),
		back: undone('free'),
		done: won,
		todo: 'Play on until Rhino is beaten',
	},
	{
		key: 'won',
		title: 'You beat Rhino!',
		body: 'It ends the moment his last stage falls, whatever else is on the table. In Expert mode you skip Rhino I and face II and III.',
		back: undone('over'),
		next: true,
	},
	{
		key: 'others',
		title: 'Other villains',
		body: 'Some plans have more stages: you lose when the last one is finished. Some villains add a rule of their own, so read the main scheme first.',
		back: undone('over'),
		next: true,
	},
	{
		key: 'recap',
		title: 'Two numbers, every turn',
		body: 'Your hit points, and the room left on his plan. If one can run out this round, fix that first. If not, hit him with all you have.',
		back: undone('over'),
		next: true,
	},
]
