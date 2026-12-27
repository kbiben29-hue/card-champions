// The table in words, for the Ask window (AskGemini.tsx). Pure: it reads the game and changes nothing.
// Only what the player can see goes in: never a facedown card's name, what is in a deck or its order, the RNG,
// or the other team's hands. The log goes as the Log window shows it to everyone.
import { card, has, scenarioById, type CardData } from '../data/data'
import {
	actionsFor,
	allies,
	allyLimit,
	asIfInHand,
	attachments,
	canAct,
	costOf,
	encTopShown,
	engaged,
	face,
	forcedLeft,
	formCard,
	handSize,
	inZone,
	kw,
	limited,
	nameOf,
	pileCards,
	playArea,
	playProblem,
	sides,
	silkUnder,
	stat,
	threshold,
	topShown,
	topSpell,
	type Game,
	type Inst,
	type Prompt,
} from '../engine/engine'

export interface SnapshotOptions {
	/** The player on screen. */
	me: number
	/** Whose choices are made on this device (online: only yours). */
	canControl?: (p: number) => boolean
	/** Log lines to send. */
	lines?: number
}

const plain = (s?: string) =>
	(s ?? '')
		.replace(/<[^>]+>/g, ' ')
		.replace(/\[\[([^\]]+)\]\]/g, '$1')
		.replace(/\s+/g, ' ')
		.trim()
const join = (l: (string | number | false | undefined)[], by = '; ') => l.filter(Boolean).join(by)
const RES: Record<string, string> = { m: 'mental', e: 'energy', p: 'physical', w: 'wild' }
const ICON: Record<string, string> = { acc: 'acceleration', haz: 'hazard', cri: 'crisis', amp: 'amplify' }
const PHASE: Record<Game['phase'], string> = { setup: 'setting up', player: 'player phase', villain: 'villain phase', over: 'the game is over' }
const KEYWORDS = ['guard', 'patrol', 'retaliate', 'steady', 'stalwart', 'villainous', 'quickstrike']

/** What is printed on a card, for one that isn't on the table. */
function printed(c: CardData): string {
	return `${c.n}${c.s ? ` (${c.s})` : ''} [${join([
		c.t.replace(/_/g, ' '),
		c.tr && `traits ${plain(c.tr)}`,
		c.cost !== undefined && `cost ${c.cost}`,
		c.res && `gives ${[...c.res].map((r) => RES[r] ?? r).join(' + ')}`,
		c.thw !== undefined && `THW ${c.thw}`,
		c.atk !== undefined && `ATK ${c.atk}`,
		c.hp !== undefined && c.t !== 'hero' && c.t !== 'alter_ego' && `${c.hp} hit points`,
		has(c, 'perm') && 'permanent',
	])}]. Text: ${plain(c.x) || 'none'}`
}

export function snapshot(g: Game, { me, canControl = () => true, lines = 30 }: SnapshotOptions): string {
	const out: string[] = []
	const pl = g.players[me]
	const area = pl.area
	const who = (p: number) => g.players[p]?.name ?? 'a player'
	/** Spectrum's facedown energy forms are known cards; other facedown ones aren't. */
	const secret = (x: Inst) => !!x.facedown && !/^energy form\./i.test(card(x.code).x ?? '')
	const nameIn = (uid: number) => {
		const x = g.insts[uid]
		return !x ? 'a card that left' : secret(x) ? `${x.controlled ? 'Controlled' : 'Drone'} minion #${uid}` : `${nameOf(g, uid)} #${uid}`
	}

	const show = (x: Inst, deep = 0) => {
		const pad = `${'  '.repeat(deep)}- `
		const c = face(x)
		const enemy = ['villain', 'leader', 'minion'].includes(c.t) || x.zone === 'villain' || x.zone === 'engaged'
		const person = x.zone === 'identity'
		const scheme = x.zone === 'main' || x.zone === 'side'
		const num = (s: 'atk' | 'thw' | 'def' | 'sch' | 'rec') => `${s.toUpperCase()} ${stat(g, x.uid, s)}`
		const hp = enemy || person || c.t === 'ally' ? stat(g, x.uid, 'hp') : undefined
		const hero = person && g.players[x.owner]?.form === 'hero'
		const bits = [
			x.facedown ? 'facedown' : c.t.replace(/_/g, ' '),
			!secret(x) && c.stage && `stage ${c.stage}`,
			!secret(x) && c.tr && `traits ${plain(c.tr)}`,
			enemy && join([num('atk'), num('sch')], ', '),
			person && (hero ? join([num('thw'), num('atk'), num('def')], ', ') : num('rec')),
			!enemy && c.t === 'ally' && join([num('thw'), num('atk')], ', '),
			!enemy && c.t === 'ally' && `takes ${c.ac ?? 0} damage for attacking, ${c.tc ?? 0} for thwarting`,
			hp !== undefined && `${Math.max(0, hp - x.dmg)} of ${hp} hit points left`,
			hp === undefined && x.dmg > 0 && `${x.dmg} damage`,
			scheme ? `${x.thr}${x.zone === 'main' ? ` of ${threshold(g, x.area)}` : ''} threat` : x.thr > 0 && `${x.thr} threat`,
			x.ctr > 0 && `${x.ctr} ${x.zone === 'main' ? 'acceleration tokens' : 'counters'}`,
			(x.acc ?? 0) > 0 && `${x.acc} acceleration tokens`,
			(x.mctr ?? 0) > 0 && `${x.mctr} counters`,
			...Object.entries(c.ic ?? {}).map(([k, n]) => n && `${n} ${ICON[k]} icon`),
			...(enemy || person || c.t === 'ally' ? KEYWORDS.map((k) => kw(g, x.uid, k) > 0 && (k === 'retaliate' ? `retaliate ${kw(g, x.uid, k)}` : k)) : []),
			x.stun > 0 && 'stunned',
			x.conf > 0 && 'confused',
			x.tough > 0 && `tough${x.tough > 1 ? ` x${x.tough}` : ''}`,
			x.fdBoost && `${x.fdBoost} facedown boost cards waiting`,
			x.blank && 'its text is blank for now',
			(x.zone === 'play' || person) && (x.ex ? 'exhausted' : 'ready'),
		]
		out.push(`${pad}${nameIn(x.uid)} (${join(bits)})${secret(x) ? '. A facedown player card: nobody knows which' : `. Text: ${plain(c.x) || 'none'}`}`)
		const on = attachments(g, x.uid)
		if (on.length) out.push(`${'  '.repeat(deep + 1)}Attached to it:`)
		for (const a of on) show(a, deep + 1)
	}
	const section = (title: string, list: (Inst | undefined)[]) => {
		out.push('', `${title}:`)
		const l = list.filter((x) => x !== undefined)
		if (l.length) l.forEach((x) => show(x))
		else out.push('- none')
	}
	const names = (uids: number[]) => uids.map((u) => nameOf(g, u)).join(', ')

	const ar = g.areas[area]
	out.push(
		`${g.mode === 'pvp' ? 'Civil War: hero team against hero team' : ar.players.length > 1 ? `Team game with ${ar.players.length} heroes` : 'Solo game'}, scenario ${scenarioById(ar.scenario)?.name ?? ar.scenario}, ${ar.expert ? 'expert' : 'standard'}.`,
		`Round ${g.round}, ${PHASE[g.phase]}.${g.phase === 'player' ? ` It is ${who(g.active)}'s turn.` : ''} First player: ${who(ar.players[ar.first] ?? me)}. The player asking is ${pl.name}.`,
	)
	if (g.phase === 'over') out.push(`Result: ${ar.result === 'win' ? 'the players won' : ar.result === 'lose' ? 'the players lost' : (g.winner ?? 'over')}.`)

	// your own table first
	tableOf(area)
	for (const a of g.areas) if (a.id !== area) tableOf(a.id)

	function tableOf(id: number) {
		const a = g.areas[id]
		const t = id === area ? '' : "The other team's table: "
		section(`${t}Villain${a.villainSeq.length ? ` (stage ${a.vStage + 1} of ${a.villainSeq.length} in this game)` : ''}`, [g.insts[a.villain]])
		const boosts = inZone(g, id, 'boost').filter((x) => x.host !== undefined).length
		if (boosts) out.push(`Facedown boost cards on the active enemy: ${boosts}`)
		section(`${t}Main scheme (stage ${a.mStage + 1} of ${a.schemeSeq.length})`, [g.insts[a.main]])
		section(`${t}Side schemes`, sides(g, id))
		section(`${t}Environments`, inZone(g, id, 'env'))
		out.push(`${t}Encounter deck ${a.encDeck.length} cards, encounter discard ${a.encDiscard.length}${a.encDiscard.length ? ` (oldest first: ${names(a.encDiscard)})` : ''}.`)
		const top = encTopShown(g, id)
		if (top !== undefined && id === area) out.push(`Top card of the encounter deck, faceup: ${printed(card(g.insts[top].code))}`)
		const order = [...a.players].sort((p, q) => Number(q === me) - Number(p === me))
		for (const p of order) playerOf(p, id === area)
	}

	function playerOf(p: number, ours: boolean) {
		const P = g.players[p]
		const whose = p === me ? `${P.name} (the player asking)` : P.name
		const other = card(P.form === 'hero' ? P.alter : P.hero)
		const dealt = Object.values(g.insts).filter((x) => x.zone === 'dealt' && x.ctrl === p).length
		const held = Object.values(g.insts).filter((x) => x.waiting && x.host === P.ident).length
		section(`${whose}, in ${P.form === 'hero' ? 'hero' : 'alter-ego'} form as ${formCard(g, p).n}${P.out ? ', defeated' : ''}`, [g.insts[P.ident]])
		if (ours) out.push(`Other side: ${printed(other)}`)
		out.push(
			`${P.flippedThisRound ? 'Already changed form this round' : 'Has not changed form this round'}. Hand ${P.hand.length} cards, hand size ${handSize(g, p)}. Deck ${P.deck.length} cards. Allies ${allies(g, p).length} of ${allyLimit(g, p)}.` +
				`${dealt ? ` Facedown encounter cards dealt to them: ${dealt}.` : ''}${held ? ` Facedown boost cards kept: ${held}.` : ''}${P.pool ? ` Resources ready to spend: ${[...P.pool].map((r) => RES[r] ?? r).join(', ')}.` : ''}`,
		)
		section(`Minions engaged with ${P.name}`, engaged(g, p))
		section(`${P.name}'s cards in play`, playArea(g, p))
		const tucked = silkUnder(g, p)
		if (tucked.length) out.push(`Tucked under the identity: ${names(tucked.map((x) => x.uid))}`)
		if (P.special) {
			const top = topSpell(g, p)
			out.push(`${P.special.name} deck: ${P.special.deck.length} cards${P.special.hidden || top === undefined ? '' : `; faceup on top: ${printed(card(g.insts[top].code))}`}`)
		}
		if (P.discard.length) out.push(`${P.name}'s discard, oldest first: ${names(P.discard)}`)
		if (!ours) {
			out.push(`${P.name}'s hand: not visible to the player`)
			return
		}
		const up = topShown(g, p)
		if (up !== undefined) out.push(`Top card of ${P.name}'s deck, faceup: ${printed(card(g.insts[up].code))}`)
		out.push('', `${P.name}'s hand:`)
		const acting = p === me && canAct(g, p) && canControl(p)
		const cardIn = (u: number, extra = '') => {
			const why = acting ? playProblem(g, p, u) : null
			const c = card(g.insts[u].code)
			const cost = c.cost !== undefined && costOf(g, p, u) !== c.cost ? ` Costs ${costOf(g, p, u)} now.` : ''
			out.push(`- ${nameIn(u)}${extra}: ${printed(c)}.${cost}${acting ? (why ? ` Can't be played now: ${why}.` : ' Can be played now.') : ''}`)
		}
		P.hand.forEach((u) => cardIn(u))
		asIfInHand(g, p).forEach((u) => cardIn(u, ' (not in hand, but may be played)'))
		if (!P.hand.length) out.push('- empty')
		if (acting) {
			out.push('', `What ${P.name} can do besides playing cards:`)
			for (const x of [g.insts[P.ident], ...playArea(g, p), ...Object.values(g.insts).filter((x) => x.owner < 0 && x.area === area && ['main', 'side', 'env', 'attached', 'villain', 'engaged'].includes(x.zone))])
				for (const a of x ? actionsFor(g, p, x.uid) : []) out.push(`- ${nameIn(x.uid)}: ${plain(a.label)}${a.why ? ` (not now: ${a.why})` : ''}`)
			out.push('- end the turn')
			const must = forcedLeft(g, p)
			if (must.length) out.push(`Forced Actions still to use before the player phase ends: ${names(must.map((m) => m.uid))}`)
		}
	}

	for (const j of g.jobs)
		if (j.k === 'activate' && j.area === area && g.insts[j.enemy]) {
			out.push('', `Going on now: ${nameIn(j.enemy)} ${j.mode === 'attack' ? 'attacks' : 'schemes against'} ${who(j.target)}${j.defender !== undefined && g.insts[j.defender] ? `; ${nameIn(j.defender)} defends` : ''}.`)
		}

	out.push('', 'The choice the game is waiting for:')
	const p = g.queue[0]
	if (!p) out.push(g.phase === 'player' ? `- none: ${who(g.active)} may play cards, use powers and abilities, or end the turn` : '- none')
	else if (g.players[p.who]?.area !== area || !canControl(p.who)) out.push(`- ${who(p.who)} is choosing something; the player can't see what`)
	else out.push(...pending(g, p, nameIn))

	out.push('', 'Recent log, oldest first:', ...g.log.slice(-lines).map((l) => `- ${plain(l.t)}`))
	return out.join('\n')
}

/** The open question, with the same words and cards its box shows. */
function pending(g: Game, p: Prompt, nameIn: (uid: number) => string): string[] {
	const out = [`- ${g.players[p.who].name}: ${plain(p.text)}`]
	const opt = (s: string) => out.push(`  option: ${s}`)
	if (p.card !== undefined && g.insts[p.card]) out.push(`  It comes from this card: ${printed(card(g.insts[p.card].code))}`)
	switch (p.kind) {
		case 'mulligan':
			out.push('  Keep the opening hand, or put any of its cards back and draw that many again.')
			break
		case 'target':
			p.options.forEach((u) => opt(nameIn(u)))
			if (p.skip !== false) opt(p.why === 'cost' ? 'done' : 'skip')
			break
		case 'defend': {
			out.push(`  ${nameIn(p.attacker)} is attacking.`)
			p.options.forEach((u) => opt(g.insts[u]?.zone === 'identity' ? `defend with ${nameIn(u)}, DEF ${stat(g, u, 'def')}` : `${nameIn(u)} defends and takes the damage`))
			if (!p.must) opt("don't defend")
			break
		}
		case 'choose':
			p.options.forEach((o) => opt(plain(o)))
			break
		case 'window':
			p.options.forEach((o) => opt(plain(o.label)))
			opt('no')
			break
		case 'manual':
			out.push('  The game can’t do this part by itself. The player does it by hand on the table, then taps Done:')
			p.lines.forEach((l) => out.push(`  ${plain(l)}`))
			for (const [k, name, re] of [
				['deck', 'their deck', /(your|their|player's|his or her) deck/i],
				['encDeck', 'the encounter deck', /encounter deck/i],
			] as const) {
				const l = re.test(p.lines.join(' ')) ? pileCards(g, p.who, k) : null
				if (l?.length) out.push(`  Cards of ${name} the player may look through now: ${[...new Set(l.map((u) => nameOf(g, u)))].join(', ')}`)
			}
			break
		case 'searchPick':
			p.options.forEach((u, k) => opt(p.down ? `a facedown card (${plain(p.down[k])})` : printed(card(g.insts[u].code))))
			if (p.skip) opt('done')
			break
		case 'allyLimit':
			out.push('  Over a limit: choose one to discard.')
			;(p.options ?? limited(g, p.who)).forEach((u) => opt(nameIn(u)))
			break
		case 'discardDown':
			out.push(`  Discard down to ${p.n} cards.`)
	}
	return out
}
