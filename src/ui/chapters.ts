// The tutorial's chapters, and what they share: starting one, finding the step a lesson is at, saving the place, and
// which chapters are done. Each chapter has its own steps and stacked decks (lesson.ts is the first).
import { scenarioById } from '../data/data'
import { deckCodes, preconDeck } from '../engine/decks'
import { newGame, type Game } from '../engine/engine'
import { ALLIES, alliesSetup } from './allies'
import { AROUND_APP, aroundSetup } from './aroundApp'
import { CARD_KINDS, cardKindsSetup } from './cardKinds'
import { CHANGE_FORM, changeFormSetup } from './changeForm'
import { FIRST_TURN, firstTurnSetup, type LessonStep, type LessonUI } from './lesson'
import { SIDE_TROUBLE, sideTroubleSetup } from './sideTrouble'
import { STATUSES, statusesSetup } from './statuses'
import { SURPRISES, surprisesSetup } from './surprises'
import { VILLAIN_TURN, villainTurnSetup } from './villainTurn'
import { WIN_LOSE, winLoseSetup } from './winLose'

export interface Chapter {
	/** Saved with the practice game and the ticks: never change it. */
	key: string
	title: string
	/** What you learn, in a few words. */
	about: string
	/** The card whose picture it gets. */
	face: string
	/** With the seed and `setup` the game always goes the same way. */
	seed: number
	setup: (g: Game) => Game
	steps: LessonStep[]
	/** Only its opening is written: it isn't ticked off yet. */
	unfinished?: boolean
}

/** In the order they are played. */
export const CHAPTERS: Chapter[] = [
	{
		key: 'first-turn',
		title: 'Your first turn',
		about: 'Suit up, kick Rhino, stop his plan, end your turn.',
		face: '01001a',
		seed: 20261230,
		setup: firstTurnSetup,
		steps: FIRST_TURN,
	},
	{
		key: 'villain-turn',
		title: 'The villain’s turn',
		about: 'Rhino hits back: defend or take it, then dodge him as Peter.',
		face: '01094',
		seed: 20261231,
		setup: villainTurnSetup,
		steps: VILLAIN_TURN,
	},
	{
		key: 'change-form',
		title: 'Hero or alter-ego',
		about: 'When to rest as Peter, who helps him, and what it costs you.',
		face: '01001b',
		seed: 20270101,
		setup: changeFormSetup,
		steps: CHANGE_FORM,
	},
	{
		key: 'card-kinds',
		title: 'Kinds of cards',
		about: 'Friends, gear and tricks: what each card is for, and when to use it.',
		face: '01002',
		seed: 20270102,
		setup: cardKindsSetup,
		steps: CARD_KINDS,
	},
	{
		key: 'allies',
		title: 'Allies',
		about: 'Friends who fight, stop plans and take a hit for you.',
		face: '01058',
		seed: 20270103,
		setup: alliesSetup,
		steps: ALLIES,
	},
	{
		key: 'statuses',
		title: 'Stunned, confused, tough',
		about: 'What each one stops, and how to shake it off cheaply.',
		face: '01083',
		seed: 20270104,
		setup: statusesSetup,
		steps: STATUSES,
	},
	{
		key: 'side-trouble',
		title: 'Minions and side schemes',
		about: 'Rhino’s helpers and extra plans, and what to deal with first.',
		face: '01101',
		seed: 20270105,
		setup: sideTroubleSetup,
		steps: SIDE_TROUBLE,
	},
	{
		key: 'surprises',
		title: 'Nasty surprises',
		about: 'Gear for Rhino, trouble at home, an old enemy and an empty deck.',
		face: '01167',
		seed: 20270107,
		setup: surprisesSetup,
		steps: SURPRISES,
	},
	{
		key: 'win-lose',
		title: 'Winning and losing',
		about: 'Both ways to lose, how close they are, and how to finish Rhino.',
		face: '01095',
		seed: 20270109,
		setup: winLoseSetup,
		steps: WIN_LOSE,
	},
	{
		key: 'around-app',
		title: 'Getting around the app',
		about: 'Read cards, look back, undo a slip, and help a card along.',
		face: '01084',
		seed: 20270110,
		setup: aroundSetup,
		steps: AROUND_APP,
	},
]

export const chapterOf = (key?: string): Chapter | undefined => CHAPTERS.find((c) => c.key === key)
export const chapterNo = (c: Chapter) => CHAPTERS.indexOf(c) + 1
export const chapterAfter = (c: Chapter, all = CHAPTERS): Chapter | undefined => all[all.indexOf(c) + 1]

/** The practice game: Spider-Man's core starter deck against Rhino, standard. */
export function practiceGame(c: Chapter): Game {
	return c.setup(
		newGame({
			mode: 'coop',
			seed: c.seed,
			players: [{ name: 'Spider-Man', hero: 'spider_man', deck: deckCodes(preconDeck('spider_man')), area: 0 }],
			areas: [{ scenario: 'rhino', modular: scenarioById('rhino')!.modular, expert: false }],
		}),
	)
}

// ------------------------------------------------------------------ which chapters are done

const DONE = 'champions.chapters'
/** Reads what was saved, whatever state it is in. */
export function doneFrom(raw: string | null): string[] {
	try {
		const x = JSON.parse(raw ?? '[]')
		return Array.isArray(x) ? x.filter((k) => typeof k === 'string') : []
	} catch {
		return []
	}
}
export function chaptersDone(): string[] {
	try {
		return doneFrom(localStorage.getItem(DONE))
	} catch {
		return []
	}
}
export function markDone(c: Pick<Chapter, 'key' | 'unfinished'>) {
	const done = chaptersDone()
	if (c.unfinished || done.includes(c.key)) return
	try {
		localStorage.setItem(DONE, JSON.stringify([...done, c.key]))
	} catch {}
}

// ------------------------------------------------------------------ the place in a chapter

const PLACE = 'champions.lesson.place'
/** Past the last step, or skipped. No step may use this key. */
const OVER = 'over'
/** Saved as the step's key, so adding or moving steps never moves a player. */
export const placeKey = (steps: LessonStep[], k: number) => steps[k]?.key ?? OVER
export function placeFrom(steps: LessonStep[], saved: string | null): number {
	if (saved === null) return 0
	const k = steps.findIndex((s) => s.key === saved)
	return k < 0 ? steps.length : k
}
export function loadPlace(steps: LessonStep[]): number {
	try {
		return placeFrom(steps, localStorage.getItem(PLACE))
	} catch {
		return 0
	}
}
export function savePlace(steps: LessonStep[], k: number) {
	try {
		localStorage.setItem(PLACE, placeKey(steps, k))
	} catch {}
}

/** Where the lesson is now, from where it was: on past what the player did and what no longer applies, back if they undid it. */
export function lessonAt<G = Game, U = LessonUI>(steps: LessonStep<G, U>[], g: G, k: number, ui: U): number {
	let i = k
	for (let n = 0; n < 2 * steps.length && i < steps.length; n++) {
		const s = steps[i]
		const to = s.back?.(g, ui)
		if (to) {
			i = steps.findIndex((x) => x.key === to)
			continue
		}
		if (!(s.done?.(g, ui) || s.skip?.(g) || (s.next && s.target?.(g) === null))) break
		i++
	}
	return i
}

/** The explanation before step `k` that still makes sense (not something already done), or -1. */
export function stepBefore<G = Game, U = LessonUI>(steps: LessonStep<G, U>[], g: G, k: number, ui: U): number {
	let i = k - 1
	while (i >= 0 && !(steps[i].next && lessonAt(steps, g, i, ui) === i)) i--
	return i
}
