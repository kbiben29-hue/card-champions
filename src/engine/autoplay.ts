// A very simple player used by the tests and `npm run sim`: plays whatever it can afford,
// thwarts when the main scheme is getting full, otherwise attacks, and answers every question
// with the first sensible option. It is not a good player — it's there to shake out rule bugs.
import { actionsFor, allies, asIfInHand, attackTargets, banned, canAct, limited, otherForms, playProblem, thwartTargets, threshold, toonsToPlay, type Game, type Intent } from './engine'

export function autoIntent(g: Game): Intent | null {
	const q = g.queue[0]
	if (q) {
		const p = q.who
		switch (q.kind) {
			case 'mulligan':
				return { t: 'mulligan', player: p, cards: [] }
			case 'target':
			case 'searchPick':
				return { t: 'answer', player: p, value: q.options[0] ?? null }
			case 'defend':
				return { t: 'answer', player: p, value: q.options[0] ?? null }
			case 'choose':
			case 'window':
				return { t: 'answer', player: p, value: 0 }
			case 'allyLimit': {
				return { t: 'answer', player: p, value: (q.options ?? limited(g, p))[0] ?? null }
			}
			default:
				return { t: 'answer', player: p, value: 1 }
		}
	}
	if (g.phase !== 'player') return null
	const p = g.active
	if (!canAct(g, p)) return null
	const pl = g.players[p]
	for (const u of [...pl.hand, ...asIfInHand(g, p)]) if (!playProblem(g, p, u)) return { t: 'play', player: p, uid: u, pay: [] }
	for (const u of pl.hand) {
		const a = actionsFor(g, p, u).find((a) => a.intent.t === 'play' && !a.why)
		if (a) return a.intent
	}
	// Spider-Ham: set just enough counters aside for a card that needs them, then it is played above
	for (const u of pl.hand) {
		const n = toonsToPlay(g, p, u)
		if (n) return { t: 'counters', player: p, n: (pl.toons ?? 0) + n }
	}
	const h = g.insts[pl.ident]
	// something keeps the hero from it: do something else
	const can = (label: RegExp) => actionsFor(g, p, pl.ident).some((a) => label.test(a.label) && !a.why)
	if (!h.ex) {
		if (pl.form === 'alter' && !pl.flippedThisRound && h.dmg < 6) {
			const sides = otherForms(g, p)
			return { t: 'flip', player: p, to: sides[g.round % sides.length] }
		}
		if (pl.form === 'alter' && can(/^Recover/)) return { t: 'basic', player: p, power: 'recover' }
		const main = g.insts[g.areas[pl.area].main]
		const th = pl.form === 'hero' && can(/^Thwart/) ? thwartTargets(g, p) : []
		const at = pl.form === 'hero' && can(/^Attack/) ? attackTargets(g, p) : []
		if (th.length && (main.thr * 2 >= threshold(g, pl.area) || !at.length)) return { t: 'basic', player: p, power: 'thwart', target: th[0] }
		if (at.length) return { t: 'basic', player: p, power: 'attack', target: at[at.length - 1] }
	}
	for (const a of allies(g, p)) {
		if (a.ex || a.dmg || banned(g, 'attack', a.uid)) continue
		const at = attackTargets(g, p, a.uid)
		if (at.length) return { t: 'ally', player: p, uid: a.uid, power: 'attack', target: at[at.length - 1] }
	}
	return { t: 'endTurn', player: p }
}
