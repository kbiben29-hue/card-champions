// Reads what stands before the "→": what an ability or event costs. Simple costs are charged at once, the others become
// `cost` steps that run before the effect (engine.ts: canPay(), charge(), stepCost()). What can't be read is asked for by hand.
import { effect, NAMES, whoOf, type Cost, type Match, type Step } from './text'

const norm = (s: string) => s.toLowerCase().replace(/[.’']/g, '').trim()
const RES: Record<string, string> = { energy: 'e', mental: 'm', physical: 'p', wild: 'w' }
const KINDS: Record<string, string> = { allies: 'ally', ally: 'ally', supports: 'support', support: 'support', upgrades: 'upgrade', upgrade: 'upgrade', events: 'event', event: 'event', resource: 'resource', cards: 'card', card: 'card', characters: 'character', character: 'character', hero: 'hero', identity: 'identity', minion: 'minion' }
const ASPECTS = ['aggression', 'justice', 'leadership', 'protection', 'basic', 'pool']

/** "up to 3 S.H.I.E.L.D. cards", "an ally or persona support", "another Avenger ally": null when a word is unknown */
export function matchOf(text: string): Match[] | null {
	let s = text.toLowerCase().replace(/\s+(?:you control|your control|in play)$/, '').replace(/^(?:an?|1|one|the) /, '').trim()
	const base: Match = { kind: 'card' }
	const take = (re: RegExp, f: (m: RegExpMatchArray) => void) => {
		const m = s.match(re)
		if (m) {
			f(m)
			s = s.replace(re, '').trim()
		}
	}
	take(/ that shares? a trait with your (?:hero|identity)$/, () => (base.shares = true))
	take(/ you control$/, () => {})
	take(/ with a printed \[(\w+)\] resource$/, (m) => (base.res = RES[m[1]]))
	take(/ with an? ([\w-]+) upgrade attached$/, (m) => (base.hosting = m[1]))
	take(/ you control$/, () => {})
	take(/^(?:other|another|different) /, () => (base.other = true))
	take(/^highest-cost /, () => (base.top = true))
	take(/^friendly /, () => {})
	let m = s.match(/^\[(\w+)\] resource$/)
	if (m) return [{ ...base, res: RES[m[1]] }]
	s = s.replace(/ on your (?:hero|identity)$/, '').replace(/^(resource|event) card$/, '$1')
	if ((m = s.match(/^copy of ((?!.* from ).+)$/))) return [{ ...base, name: m[1] }]
	const out: Match[] = []
	let before: string[] = []
	for (const alt of s.split(/ and\/or | or /)) {
		const words = alt.trim().split(/\s+/)
		const kind = KINDS[words[words.length - 1]]
		if (!kind) return null
		let rest = words.slice(0, -1).join(' ')
		const q: Match = { ...base, kind }
		if (rest === 'identity-specific') {
			q.own = true
			rest = ''
		}
		if (ASPECTS.includes(rest)) {
			q.aspect = rest
			rest = ''
		}
		if (rest && NAMES.traits.has(norm(rest))) q.traits = [norm(rest)]
		else if (rest && NAMES.identities.has(rest)) q.own = true
		else if (rest) return null
		if (!rest && before.length && / and\/or /.test(s)) q.traits = before
		before = q.traits ?? []
		out.push(q)
	}
	return out
}

const VERB = '(?:then )?(?:exhausts?|discard|spend|remove|take|takes|deal|choose|return|heal|put|place|reveal|shuffle|give|tuck|flip|look|resolve|search|draw|change|defeat|ready|pay)\\b'
const SPLIT = new RegExp(`,? and (?=${VERB}|⟪)|, (?=${VERB})`, 'i')

/** `pron`: who "him" / "her" is on this card */
export function readCosts(text: string, names: string[], pron: 'this card' | 'your hero'): Cost[] {
	// "exhaust Lucky and Good" is one card
	for (const n of names) if (/ and |, /.test(n)) text = text.split(n).join('this card')
	let all: RegExpMatchArray | null
	let s = text
		.trim()
		.replace(/\.$/, '')
		.replace(/\ben (?=attack)/i, 'an ')
		.replace(/\bdeal your hero (\d+) damage/i, 'deal $1 damage to your hero')
		.replace(/(cards from the )(encounter deck until)/i, '$1top of the $2')
		.replace(/until a (\w+ card) is discarded$/i, 'until you discard a $1')
		.replace(/\bchoose and discard\b/gi, 'discard')
		.replace(/\bdiscard X cards\b/i, 'discard any number of cards')
		.replace(/\bexhaust and discard (.+)$/i, 'exhaust $1 and discard $1')
		.replace(/\b(to|from|return) (?:him|her)\b/gi, `$1 ${pron}`)
		.replace(/^(exhaust your identity and discard a \w+ status card from) it$/i, '$1 your identity')
	if (!s) return []
	if ((all = s.match(/^each player exhausts their identity and takes (\d+) damage$/i))) return [{ k: 'do', text: s, steps: [{ k: 'forEachPlayer', steps: [{ k: 'exhaust', who: 'hero' }, { k: 'dmg', n: Number(all[1]), to: 'hero' }] }] }]
	const either = s.match(/^choose to either (.+?) or ((?:exhaust|discard|spend|take|remove|deal) .+)$/i) ?? s.match(/^(exhaust [^,]+?) or (spend (?:\[\w+\]\s*)+)$/i) ?? s.match(/^(spend .+?) or ((?:exhaust |\d+ (?:\w+ )?resources|\[).+)$/i) ?? s.match(/^(exhaust [^,]+?) or (⟪cost .+⟫)$/i)
	if (either) {
		const b = /^(\d|\[)/.test(either[2]) ? `spend ${either[2]}` : either[2].replace(/^(spend (?:\[\w+\]\s*)+)$/i, (x) => `${x.trim()} resources`)
		const a = /^spend (?:\[\w+\]\s*)+$/i.test(either[1]) ? `${either[1].trim()} resources` : either[1]
		return [{ k: 'or', options: [a, b].map((t) => {
			const cost = readCosts(t, names, pron)
			// a cost already written as ⟪cost …⟫ is named by its own words
			const said = t.startsWith('⟪') && cost[0]?.k === 'do' ? cost[0].text : t
			return { label: said[0].toUpperCase() + said.slice(1), cost }
		}) }]
	}
	// one idea in several words
	if (/^(search |discard cards from)/i.test(s)) {
		const st = effect(s, names, [])
		return [clean(st) ? { k: 'do', text: s, steps: st } : { k: 'other', text: s }]
	}
	// "exhaust an avenger character and a guardian character"
	s = s.replace(new RegExp(`\\b(exhaust|choose) ([^,]+?) and (?!${VERB})(?=(?:an?|your|any|up to|[A-Z]))`, 'i'), '$1 $2 and $1 ')
	const out: Cost[] = []
	const cond = s.match(/^if ([^,]+)(?:, (.+))?$/i)
	if (cond) {
		out.push({ k: 'if', text: cond[1] })
		if (!cond[2]) return out
		s = cond[2]
	}
	for (const part of s.split(SPLIT)) out.push(...one(part.trim().replace(/^then /i, '').replace(/\.$/, ''), names))
	return out
}

const clean = (st: Step[]) => st.length > 0 && !/"k":"(manual|choose|branch)"|⟪/.test(JSON.stringify(st))
const count = (w: string) => (/^\d+$/.test(w) ? Number(w) : 1)

function one(p: string, names: string[]): Cost[] {
	let m: RegExpMatchArray | null
	const event = names[0] === '\u0000'
	// what known1() already understood
	if ((m = p.match(/^⟪cost (.+)⟫$/))) return [JSON.parse(m[1]) as Cost]
	if ((m = p.match(/^⟪do (.+)⟫$/))) return [{ k: 'do', text: p, steps: [JSON.parse(m[1]) as Step] }]
	if ((m = p.match(/^discard (?:a copy of (.+) from an enemy|a minion with (.+) attached)$/i)) && NAMES.cards.has((m[1] ?? m[2]).toLowerCase())) return [{ k: 'do', text: p, steps: [{ k: 'dropOff', name: (m[1] ?? m[2]).toLowerCase(), what: m[1] ? 'card' : 'host' }] }]
	const isThis = (w: string) => whoOf(w, names) === 'thisCard' || /^this (?:card|ally|upgrade|support)$/i.test(w) || (!!names[2] && names[2].length > 3 && norm(w).startsWith(norm(names[2])))
	const isHero = (w: string) => whoOf(w, names) === 'hero'
	const onHero = event ? { hero: true as const } : {}
	// Peni's "Exhaust SP//dr Suit" is the other card in play, not her own identity
	if (/^exhaust sp\/\/dr suit$/i.test(p)) return [{ k: 'cards', act: 'exhaust', from: 'play', what: [{ kind: 'card', name: 'sp//dr suit' }], n: 1, text: p }]
	if ((m = p.match(/^exhaust (.+)$/i))) {
		if (isThis(m[1])) return [{ k: 'exhaust' }]
		if (isHero(m[1])) return [{ k: 'exhaust', ...onHero }]
	}
	// counters and threat
	if ((m = p.match(/^(?:remove|discard) (\d+|an?) [\w -]*?counters? (?:from (.+)|here)$/i)) && (!m[2] || isThis(m[2]) || isHero(m[2]) || /^(here|it|this)$/i.test(m[2]))) return [{ k: 'counter', n: count(m[1]), ...(m[2] && !isThis(m[2]) && isHero(m[2]) ? onHero : {}) }]
	if ((m = p.match(/^(?:remove|discard) (up to \d+|any number of|each) ([\w -]*?)(counters?|threat) (?:from )?(.+)$/i)) && (isThis(m[4]) || isHero(m[4]) || /^(here|it|this)$/i.test(m[4])))
		return [{ k: 'drain', of: /threat/i.test(m[3]) ? 'thr' : 'ctr', ...(/^each/i.test(m[1]) ? { all: true as const } : /\d/.test(m[1]) ? { max: Number(m[1].match(/\d+/)![0]) } : {}), ...(!isThis(m[4]) && isHero(m[4]) ? onHero : {}) }]
	// Nick Fury
	if ((m = p.match(/^remove (?:1|up to (\d+)) threat from your suit form upgrade$/i))) return [{ k: 'drain', of: 'thr', max: Number(m[1] ?? 1), suit: true }]
	// resources
	if ((m = p.match(/^spend (\d+|an?|one|x|up to \d+)?\s*((?:\[\w+\]\s*)*)(printed )?resources?( of any type| of the same type| of different types)?$/i))) {
		const r = [...m[2].matchAll(/\[(\w+)\]/g)].map((x) => RES[x[1].toLowerCase()] ?? '').join('')
		const c: Cost = { k: 'res', n: r ? Math.max(r.length, count(m[1] ?? '1')) : count(m[1] ?? '1') }
		if (r) c.r = r.length < c.n ? r.repeat(c.n) : r
		if (m[3]) c.printed = true
		if (/same/i.test(m[4] ?? '')) c.how = 'same'
		if (/different/i.test(m[4] ?? '')) c.how = 'diff'
		if (/^x$/i.test(m[1] ?? '')) c.max = 'X'
		if (/^up to/i.test(m[1] ?? '')) c.max = Number(m[1].match(/\d+/)![0])
		return [c]
	}
	// Doctor Strange: there has to be a card to use
	if (/^pay the (?:printed )?cost of the top card of the invocation deck$/i.test(p)) return [{ k: 'if', text: 'there is an invocation card' }, { k: 'res', n: 0, per: 'cost of the top invocation card' }]
	if ((m = p.match(/^spend (\d+) different resources$/i))) return [{ k: 'res', n: Number(m[1]), how: 'diff' }]
	if ((m = p.match(/^spend X resources of any type, where X is the number of (.+)$/i))) return [{ k: 'res', n: 0, per: m[1] }]
	if ((m = p.match(/^discard (.+)$/i)) && isThis(m[1])) return [{ k: 'discardThis' }]
	// your deck
	if ((m = p.match(/^discard up to (\d+) cards? from the top of your deck$/i))) return [{ k: 'deck', max: Number(m[1]) }]
	// damage you may choose the size of
	if ((m = p.match(/^take (?:any amount of|up to (\d+)) damage(?: up to your remaining hit points)?$/i))) return [{ k: 'hurt', ...(m[1] ? { max: Number(m[1]) } : {}) }]
	// "deal 1 damage to a Web-Warrior character you control"
	if ((m = p.match(/^deal (\d+) damage to (an?(?:other)? .*(?:character|ally).*)$/i))) {
		const w = matchOf(m[2])
		if (w) return [{ k: 'cards', act: 'choose', from: 'play', what: w, n: 1, text: p }, { k: 'do', text: p, steps: [{ k: 'dmg', n: Number(m[1]), to: 'that' }] }]
	}
	// cards from your hand, your discard pile or play
	if ((m = p.match(/^(exhaust|discard|choose) (up to (?:\d+ )?|any number of )?(\d+ )?(random )?(.+)$/i))) {
		const act = m[1].toLowerCase() as 'exhaust' | 'discard' | 'choose'
		let w = m[5]
		let from: 'hand' | 'discard' | 'play' = 'play'
		const random = !!m[4] || / at random/i.test(w)
		w = w.replace(/ at random/i, '')
		const rest = w.match(/^(.+?) (from|in) your (hand|discard pile)(.*)$/i)
		if (rest) {
			from = /hand/i.test(rest[3]) ? 'hand' : 'discard'
			w = rest[1] + rest[4]
		}
		const upTo = !!m[2]
		const n = /\d/.test(m[2] ?? '') ? Number(m[2].match(/\d+/)![0]) : upTo ? 99 : m[3] ? Number(m[3]) : 1
		const what = matchOf(w)
		// "choose an enemy", "choose a player" are read below
		if (what && (act !== 'choose' || from !== 'play' || !whoOf(w, names) || what.some((q) => q.traits || q.shares || q.hosting))) return [{ k: 'cards', act, from, what, n, text: p, ...(upTo ? { upTo: true as const } : {}), ...(random ? { random: true as const } : {}) }]
	}
	const steps = (...st: Step[]): Cost[] => [{ k: 'do', text: p, steps: st }]
	if (/^deal (?:a player 1 facedown encounter card|1 facedown encounter card to a player)$/i.test(p)) return steps({ k: 'choosePlayer' }, { k: 'dealEncounter', each: false })
	if (/^deal the first player 1 encounter card$/i.test(p)) return steps({ k: 'dealEncounter', each: false, first: true })
	if (/^choose an enemy with the highest ATK$/i.test(p)) return steps({ k: 'topFoe' })
	if (/^take damage equal to its printed cost$/i.test(p)) return steps({ k: 'dmg', n: { expr: 'its printed cost' }, to: 'hero' })
	if ((m = p.match(/^discard 1 card from the top of your deck for each (.+)$/i))) return steps({ k: 'mill', n: { mul: 1, count: m[1] } })
	if (/^remove a confused or stunned status card from attached enemy$/i.test(p)) return steps({ k: 'clearStatus', who: 'attached' })
	// nothing to do on this table
	if (/^remove it from the campaign log$/i.test(p)) return []
	if (/^(choose|discard|exhaust) /i.test(p) && !/^exhaust /i.test(p) && !/^choose an? (enemy|scheme|player|minion|side scheme(?: in play)?)$|status card|^discard the top /i.test(p)) return [{ k: 'other', text: p }]
	if (/^change to hero form$/i.test(p)) return [{ k: 'if', text: 'you are in alter-ego form' }, { k: 'do', text: p, steps: [{ k: 'flip' }] }]
	const st = effect(p, names, [])
	if (clean(st)) return [{ k: 'do', text: p, steps: st }]
	return [{ k: 'other', text: p }]
}
