// The tutorial's last lesson of part 4: a guided New game. Not a chapter on the table: its steps point at the wizard
// (NewGame in Screens.tsx) and wait for the player's taps there. Same steps and captions as the chapters (lesson.ts).
import { card, heroes, scenarioById, setInfo } from '../data/data'
import type { LessonStep } from './lesson'

/** Saved with the ticks: never change it. */
export const FIRST_GAME = { key: 'first-game', title: 'Your first real game', about: 'Pick a hero, a villain and how hard it gets, then play for real.', face: '01010a' }

/** What the wizard shows right now. */
export interface Wiz {
	/** 0 how to play, 1 decks, 2 villain, 3 ready. */
	page: number
	mode: string
	hero: string
	scenario: string
	mods: string[]
	/** The player tapped a hero or a villain (there is always one picked already). */
	pickedHero: boolean
	pickedVillain: boolean
	/** A saved game that the new one takes the place of. */
	replaces: boolean
}
type Step = LessonStep<Wiz, null>

/** Easy to start with, one for each aspect. */
export const FIRST_HEROES: Record<string, string> = {
	spider_man: 'You know him already: he draws a card whenever the villain attacks him. His Justice cards are good at clearing threat.',
	captain_marvel: 'She is good at everything: 12 hit points, and 2 for both attack and thwart. Her Leadership cards bring allies.',
	she_hulk: 'She takes the most, 15 hit points, and hits the hardest, for 3. Her price: as a hero she only draws up to 4 cards.',
	black_panther: 'Whoever attacks him takes 1 damage back. His Protection cards make defending even better.',
}
/** The core set's three, easiest first. */
export const FIRST_VILLAINS: Record<string, { level: string; about: string }> = {
	rhino: { level: 'Easy', about: 'You know him already: few tricks, he just hits hard. The best first fight.' },
	klaw: { level: 'Harder', about: 'He starts with a minion at his side, and turns up two boost cards when he attacks.' },
	ultron: { level: 'Hard', about: 'He turns cards from your own deck into drones that fight you. Save him for later if you can!' },
}

const NEXT = '.wiz-foot .primary'
const heroName = (w: Wiz) => heroes().find((h) => h.set === w.hero)!.name
const villain = (w: Wiz) => scenarioById(w.scenario)!
const names = (l: string[]) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`)

/** Where a player who went back a page picks it up again. */
const ON_PAGE = ['solo', 'deck', 'fight']
const on = (page: number) => ({
	back: (w: Wiz) => (w.page < page ? ON_PAGE[w.page] : null),
	skip: (w: Wiz) => w.page > page,
})

export const FIRST_GAME_STEPS: Step[] = [
	{
		key: 'hello',
		title: 'Your turn to choose',
		body: 'Time for a real game, with nothing set up in advance. It takes four quick pages, and you can always go back one.',
		...on(0),
		next: true,
	},
	{
		key: 'ways',
		title: 'Ways to play',
		body: 'Solo is you against the villain. Later you can run two heroes, team up with friends (co-op), or race another team (1 v 1).',
		target: () => '.mode-card.m-solo',
		...on(0),
		next: true,
	},
	{
		key: 'solo',
		title: 'Solo first',
		body: (w) => (w.mode === 'solo' ? 'Solo is picked already, and it plays just like the lessons.' : 'A good one for later! It is easier to start with one hero, so take Solo this time.'),
		target: (w) => (w.mode === 'solo' ? NEXT : '.mode-card.m-solo'),
		done: (w) => w.page > 0,
		todo: (w) => (w.mode === 'solo' ? 'Tap “Next”' : 'Tap “Solo”'),
	},
	{
		key: 'heroes',
		title: 'Good first heroes',
		body: 'These four are kind to beginners, and each has a deck that is ready to play. Every other hero is further down the page.',
		target: () => '.first-picks',
		...on(1),
		next: true,
	},
	{
		key: 'aspects',
		title: 'The four aspects',
		body: 'The word under a hero is the deck’s style. Aggression: fighting. Justice: clearing threat. Leadership: allies. Protection: defending.',
		target: () => '.first-picks',
		...on(1),
		next: true,
	},
	{
		key: 'hero',
		title: 'Who will you be?',
		body: 'Take the one you like best. There is no wrong answer here.',
		target: () => '.first-picks',
		...on(1),
		done: (w) => w.pickedHero || w.page > 1,
		todo: 'Tap a hero',
	},
	{
		key: 'deck',
		title: (w) => `${heroName(w)} it is!`,
		body: (w) => FIRST_HEROES[w.hero] ?? 'This deck is ready to play too. Some heroes need more practice than others, so don’t worry if it feels hard at first.',
		target: () => NEXT,
		back: on(1).back,
		done: (w) => w.page > 1,
		todo: 'Tap “Next”, or another hero',
	},
	{
		key: 'villains',
		title: 'Good first villains',
		body: 'These three go from easy to hard. Each villain has his own plans and his own deck of cards. The other boxes are further down.',
		target: () => '.first-picks',
		...on(2),
		next: true,
	},
	{
		key: 'villain',
		title: 'Who will you fight?',
		body: 'Rhino is a fine choice: you know his tricks, but this time nobody has arranged the cards.',
		target: () => '.first-picks',
		...on(2),
		done: (w) => w.pickedVillain || w.page > 2,
		todo: 'Tap a villain',
	},
	{
		key: 'fight',
		title: (w) => `${villain(w).villainName}!`,
		body: (w) => FIRST_VILLAINS[w.scenario]?.about ?? (villain(w).special ? 'Part of this fight is done by hand. For a first game, one of the three at the top is easier.' : 'A new face! For a first game, one of the three at the top is easier.'),
		target: () => NEXT,
		back: on(2).back,
		done: (w) => w.page > 2,
		todo: 'Tap “Next”, or another villain',
	},
	{
		key: 'level',
		title: 'How hard?',
		body: (w) => {
			const s = villain(w)
			const stages = s.standard.map((c) => card(c).stage).join() === 'I,II' && s.expert.map((c) => card(c).stage).join() === 'II,III'
			return `${stages ? `Standard is ${s.villainName} I, then II. Expert is II, then III, with three nasty cards more in the deck.` : 'Expert makes the fight harder, with three nasty cards more in the deck.'} Stay on Standard until you have won.`
		},
		target: () => '.wiz-body .difficulty',
		...on(3),
		next: true,
	},
	{
		key: 'modular',
		title: 'A little extra',
		body: (w) => `Modular sets are small packs of cards mixed into the villain’s deck. Here: ${names(w.mods.map((m) => setInfo(m)?.name ?? m))}. Swap them another day, and the same villain feels new.`,
		target: (w) => (w.mods.length ? '.wiz-body .mods' : null),
		...on(3),
		next: true,
	},
	{
		key: 'start',
		title: 'You are ready!',
		body: (w) => `${w.replaces ? 'This takes the place of the game you have saved. ' : ''}Losing a first game is normal. A coach suggests a move whenever it is up to you. “Coach” at the top turns that off and on.`,
		target: () => NEXT,
		back: on(3).back,
		done: () => false,
		todo: 'Tap “Start the game”',
	},
]
