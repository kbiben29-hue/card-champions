// The card-automation checklist (CARD-TODO.md). It measures the cards itself, so ticks and counts stay honest.
//   npm run todo                  → the next job(s): just the cards and lines to fix (~25 at a time)
//   npm run todo -- R3            → one job by its number (add --all for every line)
//   npm run todo -- done [R3 …]   → recount, cross off finished jobs, rewrite CARD-TODO.md
// Card jobs cross themselves off when nothing is left. Rule jobs (R…) are ticked by naming them after `done`;
// whatever the checker still finds for a ticked rule moves to the card jobs, so nothing gets lost. Teach the checker
// what the engine now does: LIVE_WINDOWS, LIVE_TRIGGERS and LIVE_TEXT below.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { CARDS, heroes, packInfo, PACKS, scenarios, setInfo, type CardData } from '../src/data/data'
import { ARMOUR, momentOf, parse, type Ability, type Cost } from '../src/engine/text'
import '../src/engine/engine'
import { POPULARITY } from './popular'

const FILE = new URL('../CARD-TODO.md', import.meta.url)

/** Cards that are finished although the checker can't tell (special code in the engine, or truly a by-hand card): code → why. */
const HANDLED: Record<string, string> = {
	'16045': 'hitFoe(): +1 excess damage on your hero\'s attacks, used by itself',
	'31001b': 'flipSuit(): turns into the SP//dr upgrade and swaps ready / exhausted with the identity',
	'31002a': 'newGame() puts the inactive Suit into play; the action works by itself',
	'31002b': 'flipSuit(): turns back into the inactive Suit',
	'31027': 'run(): damage for resources generated (generated())',
	'30002': 'the silly action (high five, voice, tongue) can only be done by hand; the rest works by itself',
	'30004': 'same',
	'30005': 'same',
	'30006': 'same',
	'29001b': 'newGame() starts her as Version 1; the version step swaps in the others',
	'52028': 'silkTuck() puts player-card tucks under it; the limit step offers to discard it',
	'52031': 'silkDrop() deals the 2 damage when a player card discards it',
	'64026': 'bump() puts chi headed for Iron Fist on the obligation; When Revealed is the takeCounters step',
	'63001a': 'heroBoost(): a boost card for each basic power, Killer Instinct used by itself',
	'63002': 'ninjaBoost() and stepActivate(): the Ninja boost abilities',
	'63003': 'same',
	'63004': 'same',
	'01140': 'defeated() puts a Drone back in its owner\'s discard pile',
	'50032': 'facedown minions are 1/1/1 already; defeated() adds the threat for a Controlled one',
	'26031': 'same',
	'40081a': 'checkState(): the villain deck of Morlock Siege',
	'40081b': 'same',
	'43031': 'discard() shuffles the minion back; the attachment case digs for a minion when Lady Deathstrike is away',
	'41025': 'flipPsi(): Psi-Katana stays as it is while Body Swapped is in front of you',
}

// ───────── shared rules: one engine change covers many cards ─────────
// `on`: the kind of problem; `re`: which texts belong to the job (first match wins, in this order).
type Kind = 'trigger' | 'cost' | 'constant'
interface Rule { id: string; on: Kind; re: RegExp; title: string; hint: string }
const RULES: Rule[] = [
	{ id: 'R1', on: 'trigger', re: /\b(villain|player|hero|encounter|this) phase\b|\bphase (begins|ends)|\bround\b|\bturn\b|\bstep (one|two|three|four|\d)/i, title: 'Start / end of phases, rounds and turns', hint: 'fire at the matching points of stepVillainPhase, nextTurn, endRound' },
	{ id: 'R2', on: 'trigger', re: /chang\w+ (to|form|from)|flips? |\bform\b|recover/i, title: 'Changing form and recovering', hint: 'fire from the flip and recover intents' },
	{ id: 'R3', on: 'trigger', re: /\bdefend/i, title: 'Defending', hint: 'fire in stepActivate when a defender is declared and after the attack' },
	{ id: 'R4', on: 'trigger', re: /defeat|leaves? play|last (threat|counter)/i, title: 'Something is defeated or leaves play', hint: 'fire from the defeat / discard-from-play code; includes "would be defeated"' },
	{ id: 'R5', on: 'trigger', re: /^(?!.*(\btakes?\b.*damage|you spend this card|deals 3 or more damage))(?=.).*?(?:\b(you|your hero|your identity|your allies|an ally|attached (ally|character|hero)|a friendly character|you control)\b[^,]*\b(attacks?|thwarts?|basic|activates?)\b(?![^,]*against you)|uses? (a|his|her|its|their) basic|attacks or thwarts)/i, title: 'Your hero or ally attacks, thwarts or uses a basic power', hint: 'afterAttack() in engine.ts is an empty stub today' },
	{ id: 'R6', on: 'trigger', re: /attack|scheme(s|\b.*activat)|activat/i, title: 'An enemy attacks, schemes or activates', hint: 'foeMoment() in text.ts, stepActivate() in engine.ts' },
	{ id: 'R7', on: 'trigger', re: /damage|\bheal|stun|confus|tough|status/i, title: 'Damage, healing and status cards', hint: 'in damage(), heal() and setStatus()' },
	{ id: 'R8', on: 'trigger', re: /threat|scheme/i, title: 'Threat placed on or removed from a scheme', hint: 'in placeThreat / removeThreat; the threatPlaced window exists but is never opened' },
	{ id: 'R9', on: 'trigger', re: /\bplay|spend|draw|discard|reveal|boost|enters?|engage|resolve|generat|pay|search|shuffl|ready|exhaust|attach|counter|put |deal|dealt/i, title: 'Cards played, spent, drawn, discarded, revealed, engaged, counters…', hint: 'also fix: "After you play <another kind of card>" currently fires when this card itself is played' },
	{ id: 'R10', on: 'cost', re: /./, title: 'Costs before the "→" that are not charged', hint: 'readCosts() in costs.ts; canPay(), use() and stepCost() in engine.ts' },
	{ id: 'R11', on: 'constant', re: /\b(action|interrupt|response|resource|when revealed|when defeated|preparation|special)\b\s*(\([^)]*\))?\s*:/i, title: 'Abilities the reader misses because of how they are printed', hint: 'named abilities ("Healing Factor - Response:"), "When Revealed (Name):", a missing colon, abilities given to another card' },
	{ id: 'R12', on: 'constant', re: /^(play (only|this)|max \d+ per (?!deck)|requirement|spend this card only|limit)/i, title: 'Who may play it, and how many', hint: 'Play only if…, Max 1 per player / enemy / ally, Requirement (…): playProblem()' },
	{ id: 'R13', on: 'constant', re: /double the number|reduce the (resource )?cost|increase the (resource )?cost|costs? \d|additional cost|generates?\b/i, title: 'Cheaper cards and doubled resources', hint: 'The Power of Justice etc.: resourcesOf / affordable / autoPay / spend need to know the card being paid for' },
	{ id: 'R14', on: 'constant', re: /\b(gets?|gains?|has|have) [+-–−]\s?(\d|X)|\b(gets?) |hit points?\b.*\+|hand size|ally limit|increase your/i, title: 'Stat bonuses that depend on something', hint: '"+1 ATK for each…", "while you have…", "each enemy gets…", "-1 ATK": stat(), handSize(), ally limit' },
	{ id: 'R15', on: 'constant', re: /\bgains?\b|^(teamwork|retaliate|vulnerable|hinder|victory)/i, title: 'Keywords and traits gained', hint: '"attacks gain piercing / overkill", "gains the Aerial trait", "while … gains guard", Teamwork: kw() and hasTrait()' },
	{ id: 'R16', on: 'constant', re: /cannot|can't|can only|must\b/i, title: '"Cannot", "can only" and "must" rules', hint: 'cannot take damage / be defeated / ready / leave play, must defend…' },
	{ id: 'R17', on: 'constant', re: /\breduce\b|ignores?\b|\btreat\b|counts? as|is considered|does not count|instead/i, title: 'Damage reduction, ignoring guard or crisis, "treat as"', hint: 'damage(), thwartTargets(), attackTargets()' },
]

// ───────── things the card checker can't see: found by playing every scenario (Dec 2026). Ticked by naming them after `done` ─────────
const FIXES: { id: string; title: string; hint: string }[] = [
	{ id: 'F1', title: 'Some villains are shuffled up with another box\'s cards of the same name', hint: 'setsNamed() in data.ts matches by name only: Loki also gets the whole Enchantress villain set (Trickster Takeover), Sinister Six gets Fear No Evil\'s Electro set, Enchantress also gets The Mad Titan\'s Shadow\'s Enchantress modular. Own-pack sets first; "named" villains in Contents are not sets. Test the sets of these three and that no other scenario changed' },
	{ id: 'F2', title: 'Several villains at once, and the active counter: Four Horsemen', hint: 'done: `Area.villains` is the row, `villain` holds the counter, the players win only when all are down (docs/engine.md)' },
	{ id: 'F6', title: 'Several villains: Wrecking Crew', hint: '07001a/b on `Area.villains`: all four with their side schemes and encounter decks, counter to the villain whose scheme has the most threat, each schemes on his own side scheme, what defeating one does' },
	{ id: 'F7', title: 'Several villains: Sinister Six', hint: '1 per player + 1 in play, the rest set aside; Ambush!, their counter-moving responses and When Defeated, winning only by escaping (27102b)' },
	{ id: 'F8', title: 'Several villains: Tower Defense', hint: 'Proxima Midnight and Corvus Glaive both in play, each with stages, neither defeated while the other has hit points (schemes need F3)' },
	{ id: 'F3', title: '"When this scheme would be completed, … instead"', hint: 'the `completing` event exists; Tower Defense never triggers and the rest are partly by hand: 21098b, 21099b, 39002b, 40121b, 50104b (55033b with God of Lies)' },
	{ id: 'F4', title: 'Check how each villain sets up, wins and loses', hint: 'one table-driven test per scenario: villain(s), schemes, starting threat, cards put into play by Setup. Start with the ones the autoplayer loses by round 2-3: Kingpin, Stryfe, Spiral, Mojo. It plays badly, so a fast loss is a clue, not proof' },
	{ id: 'F5', title: 'Old saved games still load', hint: 'no test covers this: keep a small saved game from an older version as a fixture, load it and play on' },
]

/** Triggered abilities that already fire in the engine. Windows: those openWindow() is called with, or played directly. */
const LIVE_WINDOWS = new Set(['villainAttacksYou', 'attackDamage', 'treachery'])
/** Grow these as the shared rules get done (first: the trigger text; second: constant text). */
const LIVE_TRIGGERS: RegExp[] = [/^when you play a card from your hand$/i, /^when a \[*sense\]* upgrade would leave play$/i] // cheaper() in engine.ts: offered on the card itself; moveTo(): Daredevil's Sense deck
const LIVE_TEXT: RegExp[] = [/^Cloak loses each \[acceleration\] icon\.$/i, /^If Cloak is in play, Dagger takes -1 consequential damage/i, /takes -\d+ consequential damage(?: \(\[cost\]\))? after (?:it|he) (?:thwarts a side scheme or )?attacks (?:a minion|a confused enemy)\.$/i, /^attached ally takes \+\d+ consequential damage after it attacks\.$/i, /divide damage from .+'s attack among each enemy/i, /Wonder Man gets \+1 ATK for each card tucked under Ionic Physiology/i, /^max 3 cards tucked here/i, /^energy form\.?$/i, /begins the game with a \[*labor\]* deck and a \[*gift\]* deck/i, /^If there are more than 4 tucked cards here/i, /Morlun gets \+1 SCH and \+1 ATK for each encounter card tucked/i, /(ATK|THW)\) can be divided among (enemies|schemes) as you choose/i, /^during the player phase, play with the top card of the encounter deck faceup/i, /may play \[*\w+\]* events attached to this card as if they were in your hand/i, /^otherwise, attach to the villain/i, /begins the game with an? \[*(Invocation|Weather|Sense|Ninja)\]* deck/i, /begins the game with \d+ Frostbite upgrades set aside/i, /considered to control none/i, /takes -1 consequential damage .*after it attacks an enemy with Frostbite attached/i, /attacks deal indirect damage/i, /^each attack from an? .+ enemy deals indirect damage/i] // newGame(): SPECIAL_DECKS; asideCopy(), stepPower(), dealsIndirect() in engine.ts
const fires = (c: CardData, a: Ability) => {
	if (momentOf(c, a)) return true // emit() in engine.ts announces it
	if (ARMOUR.test(a.text)) return true // armour: damage() in engine.ts
	if (a.window) return LIVE_WINDOWS.has(a.window)
	return LIVE_TRIGGERS.some((r) => r.test(a.trigger ?? ''))
}
/** Text that needs no code: deck-building rules, set lists, and things the engine already follows. */
const FINE = /^(max \d+ (copies )?per deck|uses \(|permanent|setup|restricted|contents|give (this )?to|expert mode|standard mode|unit cost|linked|hero form only|alter-ego form only|team-up|play under any|attach to|counts? toward|\(|when completed: advance|if this (stage|scheme) is completed|the players? (win|lose)|advance to|one |two |three |[\w ,.'&-]+ encounter (set|deck)s?)|deck-?building|equal number of cards from those aspects|you may include|include more than|each player is eliminated|^\W*$/i

// ───────── what is still wrong with a card ─────────
interface Problem { card: CardData; text: string; rule?: string }
const deepManual = (x: unknown, out: string[] = []): string[] => {
	if (Array.isArray(x)) x.forEach((y) => deepManual(y, out))
	else if (x && typeof x === 'object') {
		const o = x as { k?: string; text?: string }
		if (o.k === 'manual') out.push(o.text ?? '')
		else Object.values(x).forEach((y) => deepManual(y, out))
	}
	return out
}
const ruleFor = (on: Kind, text: string) => RULES.find((r) => r.on === on && r.re.test(text))?.id
function problems(c: CardData): Problem[] {
	if (HANDLED[c.c]) return []
	const out: Problem[] = []
	const p = parse(c)
	for (const a of [...p.abilities, ...(p.gives ?? []).map((q) => q.ability)]) {
		for (const t of deepManual(a.steps)) out.push({ card: c, text: `by hand: ${t}` })
		if (/response|interrupt/i.test(a.timing) && !fires(c, a)) {
			const t = a.trigger ?? a.text
			out.push({ card: c, text: `never triggers: ${t}`, rule: ruleFor('trigger', t) })
		}
		// two triggers in one: the enemy's activation works, the other half waits for its own rule
		const half = momentOf(c, a)?.foe && a.trigger?.match(/ activates or (is defeated)/i)
		if (half) out.push({ card: c, text: `never triggers: when it ${half[1]} (the other half works)` })
		// costs the reader can't charge are asked for by hand ("First: …")
		const byHand = (q: Cost): string[] => (q.k === 'other' ? [q.text] : q.k === 'or' ? q.options.flatMap((o) => o.cost.flatMap(byHand)) : [])
		for (const t of a.cost.flatMap(byHand)) out.push({ card: c, text: `cost by hand: ${t}`, rule: ruleFor('cost', t) })
	}
	// the A side of a main scheme only lists the setup, which newGame() follows
	if (!(c.t === 'main_scheme' && /contents/i.test(c.x ?? ''))) for (const n of p.notes) if (!FINE.test(n.trim()) && !LIVE_TEXT.some((r) => r.test(n))) out.push({ card: c, text: `ignored: ${n}`, rule: ruleFor('constant', n) })
	return out
}

// ───────── the jobs ─────────
const old = existsSync(FILE) ? readFileSync(FILE, 'utf8') : ''
const args = process.argv.slice(2)
const finishing = args[0] === 'done'
/** shared rules that are crossed off */
const ticked = new Set([...old.matchAll(/^- \[x\] \*\*([RF]\d+)\*\*/gm)].map((m) => m[1]))
if (finishing) for (const id of args.slice(1)) if ([...RULES, ...FIXES].some((r) => r.id === id.toUpperCase())) ticked.add(id.toUpperCase())
interface Job { id: string; part: string; title: string; hint?: string; list: Problem[]; rule?: boolean; fix?: boolean; waits: string[] }
const seen = new Set<string>()
const ALL = CARDS.filter((c) => {
	const k = `${c.t}|${c.n}|${c.st ?? c.f}|${c.x ?? ''}` // the same card in two packs is one job
	return !seen.has(k) && !!seen.add(k)
})
const found = new Map(ALL.map((c) => [c.c, problems(c)]))
const ofCards = (cs: CardData[]) => cs.flatMap((c) => found.get(c.c)!)
const loose = (p: Problem) => !p.rule || ticked.has(p.rule)
const jobs: Job[] = RULES.map((r) => {
	return { id: r.id, part: 'R', title: r.title, hint: r.hint, list: [...found.values()].flat().filter((p) => p.rule === r.id), rule: true, waits: [] }
})
for (const f of FIXES) jobs.push({ ...f, part: 'F', list: [], fix: true, waits: [] })
const used = new Set<string>()
const add = (id: string, part: string, title: string, cards: CardData[]) => {
	const cs = cards.filter((c) => !used.has(c.c))
	if (!cs.length) return
	cs.forEach((c) => used.add(c.c))
	const ps = ofCards(cs)
	const waits = RULES.map((r) => r.id).filter((id) => !ticked.has(id) && ps.some((p) => p.rule === id))
	jobs.push({ id, part, title, list: ps.filter(loose), waits })
}
const inSets = (...sets: string[]) => ALL.filter((c) => c.st && sets.includes(c.st))
// heroes: kit, obligation, nemesis and special deck, most famous first (Kris's order)
const hs = heroes()
for (const h of [...POPULARITY.flatMap((s) => hs.find((h) => h.set === s) ?? []), ...hs.filter((h) => !POPULARITY.includes(h.set))])
	add(`H-${h.set}`, 'H', `${h.name} (${h.alterName})`, ALL.filter((c) => c.st === h.set || c.st === h.nemesis || (c.st?.startsWith(h.set + '_') && setInfo(c.st)?.type === 'hero_special')))
// aspect and basic cards, split by first letter
const SPLIT = ['A-C', 'D-H', 'I-P', 'Q-S', 'T-Z']
const letter = (c: CardData) => (c.n.replace(/^the /i, '').match(/[a-z]/i)?.[0] ?? 'a').toUpperCase()
// basic cards before Leadership and Protection: every deck has them
for (const f of ['aggression', 'justice', 'basic', 'leadership', 'protection', 'pool'])
	for (const s of f === 'pool' ? ['A-Z'] : SPLIT)
		add(`A-${f}-${s.toLowerCase()}`, 'A', `${f === 'pool' ? "'Pool" : f[0].toUpperCase() + f.slice(1)} ${s}`, ALL.filter((c) => !c.st && c.f === f && letter(c) >= s[0] && letter(c) <= s[2]))
add('S-standard', 'S', 'Standard and Expert sets', ALL.filter((c) => ['standard', 'expert'].includes(setInfo(c.st ?? '')?.type ?? '')))
// each villain with its recommended modular sets, so a finished job is a finished game; never another villain's own set
// (F1). The Civil War leaders have too many sets for that. God of Lies needs several groups of players: last.
const LAST = 'god_of_lies'
const all = scenarios()
for (const s of [...all.filter((s) => s.id !== LAST), ...all.filter((s) => s.id === LAST)]) {
	const own = s.sets.filter((x) => x === s.id || (setInfo(x)?.type !== 'modular' && !all.some((o) => o.id === x)))
	add(`S-${s.id}`, 'S', `${s.name} (${packInfo(s.pack)?.name ?? s.pack})`, inSets(...own, ...(/_leader$/.test(s.id) ? [] : s.modular)))
}
for (const p of PACKS) add(`M-${p.code}`, 'M', p.name, ALL.filter((c) => c.p === p.code))

// ───────── the file ─────────
if (finishing)
	for (const id of args.slice(1)) {
		const j = jobs.find((j) => j.id.toLowerCase() === id.toLowerCase())
		if (!j) throw new Error(`No job called ${id}`)
		if (j.rule) {
			if (j.list.length) console.log(`${j.id}: the checker still finds ${j.list.length} line(s); they now count under their cards.`)
		} else if (j.list.length) console.log(`${j.id} still has ${j.list.length} line(s) left, so it stays open (npm run todo -- ${j.id}).`)
	}
const isDone = (j: Job) => (j.fix ? ticked.has(j.id) : j.rule ? ticked.has(j.id) || !j.list.length : !j.list.length && !j.waits.length)
const PARTS: [string, string, string][] = [
	['R', '1. Shared rules', 'One engine change each, and every card that uses the rule starts working. The number is how many card lines it covers.'],
	['F', 'Fixes first', 'Found by playing every villain, not by reading cards. These come before more cards.'],
	['H', '2. Heroes', 'Most famous first. Each one covers the hero, their cards, obligation and nemesis.'],
	['A', '3. Aspect and basic cards', 'The cards any hero can put in a deck.'],
	['S', '4. Villains', 'In release order, each with the sets it always uses and its recommended modular sets.'],
	['M', '5. Modular sets and everything else', 'By the box they came in: whatever no villain above already covers.'],
]
const open = ALL.filter((c) => found.get(c.c)!.length).length
function render() {
	const o = [
		'# Card automation to-do list',
		'',
		'Tell Claude: **"go down the card to-do list"**. It does the next open job, crosses it off and stops. How many jobs at a time is whatever uses the fewest tokens.',
		'',
		'The numbers are how many lines of card text are left in that job.',
		'',
		`**${jobs.filter(isDone).length} of ${jobs.length} jobs done. ${ALL.length - open} of ${ALL.length} cards (${Math.round((100 * (ALL.length - open)) / ALL.length)}%) need nothing more.** Kris's goal for now is 75%: ${Math.max(0, Math.ceil(ALL.length * 0.75) - (ALL.length - open))} cards to go.`,
		'',
		'For Claude, each time:',
		'',
		'1. `npm run todo` prints the next job with only the lines to fix. Don\'t read the card data or this whole file.',
		'2. Fix them in `src/engine/text.ts` / `engine.ts`, preferring a general pattern over one card\'s wording. Add a test.',
		'3. `npm test`, then `npm run sim -- 60` (must finish without errors).',
		'4. `npm run todo -- done` (add the number for a shared rule or a fix: `-- done R3`, `-- done F1`). It recounts and crosses off. Never tick by hand.',
		'5. Commit this file with the code and push.',
		'6. How many per go (Kris\'s request): whatever is cheapest in tokens. Do jobs together when they touch the same code or text (say which and why); do a single one when the next needs different code to be read.',
		'',
		'- A card that works through special code, or can only be done by hand, goes in `HANDLED` in `tools/todo.ts` with the reason.',
		'- When a shared rule works, teach the checker in the same commit (`LIVE_…` lists in `tools/todo.ts`), then cross it off. Odd cards it doesn\'t cover move to their own card\'s job.',
		'- A shared rule too big for one go: do the most common wordings first (they are listed first), update the checker and leave it open with the smaller number.',
		'- The checker sees text the game skips. It can\'t see text that is read wrongly, so the tests matter.',
		'- When a villain is finished, also check it sets up, wins and loses as its cards say.',
	]
	for (const [p, title, sub] of PARTS) {
		const js = jobs.filter((j) => j.part === p)
		o.push('', `## ${title} (${js.filter(isDone).length}/${js.length})`, '', sub, '')
		for (const j of js) {
			const d = isDone(j)
			const t = d ? `~~${j.title}~~` : j.title
			o.push(`- [${d ? 'x' : ' '}] **${j.id}** ${t}${d ? '' : j.list.length ? ` · ${j.list.length}` : ' · only needs the shared rules'}`.replace(j.fix ? / · only needs the shared rules$/ : /$^/, ''))
			if (j.hint && !d) o.push(`  - ${j.hint}`)
		}
	}
	return o.join('\n') + '\n'
}
function show(j: Job, max: number) {
	console.log(`\n${j.id} ${j.title} ${j.fix ? '' : `(${j.list.length} to fix)`}${j.hint ? `\n  ${j.hint}` : ''}`)
	if (j.rule) {
		// many cards share a wording: show each wording once with a count
		const by = new Map<string, { n: number; code: string }>()
		for (const p of j.list) {
			const k = p.text.split(p.card.n).join('<this>').replace(/^[a-z ]+: /, '').replace(/\s+/g, ' ')
			by.set(k, { n: (by.get(k)?.n ?? 0) + 1, code: by.get(k)?.code ?? p.card.c })
		}
		const l = [...by].sort((a, b) => b[1].n - a[1].n)
		for (const [k, v] of l.slice(0, max)) console.log(`  ${v.n}× ${k.slice(0, 170)} [${v.code}]`)
		if (l.length > max) console.log(`  … ${l.length - max} more wordings (npm run todo -- ${j.id} --all)`)
	} else {
		for (const p of j.list.slice(0, max)) console.log(`  ${p.card.c} ${p.card.n}: ${p.text.replace(/\s+/g, ' ').slice(0, 260)}`)
		if (j.list.length > max) console.log(`  … ${j.list.length - max} more (npm run todo -- ${j.id} --all)`)
	}
}
if (finishing) {
	writeFileSync(FILE, render())
	const next = jobs.find((j) => !isDone(j) && (j.fix || j.list.length))
	console.log(`CARD-TODO.md: ${jobs.filter(isDone).length}/${jobs.length} jobs done. Next: ${next ? `${next.id} ${next.title}` : 'nothing, all done!'}`)
} else if (args[0] && !args[0].startsWith('--')) {
	const j = jobs.find((j) => j.id.toLowerCase() === args[0].toLowerCase())
	if (!j) throw new Error(`No job called ${args[0]}`)
	show(j, args.includes('--all') ? Infinity : 40)
} else {
	let n = 0
	for (const j of jobs) {
		if (isDone(j) || (!j.fix && !j.list.length)) continue
		if (n && (j.rule || j.fix || n + j.list.length > 25)) break
		show(j, 40)
		n += j.list.length || 1
		if (j.rule || j.fix) break
	}
	if (!n) console.log('All done!')
}
