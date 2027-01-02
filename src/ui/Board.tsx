// The table. Two layouts from the same pieces:
//  • 'table' (solo / team-up): villain and schemes across the top, your minions, your hero mat and
//    your fanned hand at the bottom. Prompts float in a tray; tap a card for its actions.
//  • 'console' (Civil War, hero vs hero): the same table on the left with the other team's game area
//    across the top, and a side column (status, prompt, card viewer, log) on the right.
// Drag a hand card onto the table to play it, drag your hero or an ally onto an enemy to attack or
// onto a scheme to thwart. Everything also works by tapping.
import type * as React from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { BigBanner, flashScreen, flipCard, type Floater, Floaters, GameOver, Intro, jolt, lunge } from './show'
import { animateArrival, effectsOn, type Fx, FxLayer, HERO_FX, heroFx, setEffects } from './fx'
import { card, has } from '../data/data'
import {
	actionsFor, encTopShown,
	topSpell,
	topShown,
	allies,
	attachments,
	attackTargets,
	costOf,
	face,
	limited,
	payFor,
	canAct,
	engaged,
	formCard,
	handSize,
	inZone,
	minions,
	nameOf,
	playArea,
	asIfInHand,
	playProblem,
	toonsLeft,
	forcedLeft,
	pileCards,
	peekLimit,
	sides,
	stat,
	thwartTargets,
	threshold,
	type Game,
	type Inst,
	type Intent,
	type Prompt,
	kw,
	shownUnder,
} from '../engine/engine'
import { parse } from '../engine/text'
import { adviceFor, coachOn, setCoach, type Advice } from './coach'
import { loadPlace, savePlace, type Chapter } from './chapters'
import { Lesson } from './spotlight'
import { CardImg, isLandscape, RulesText, cardTitle } from './Card'
import { RULES, ruleForPrompt, rulesForText, setTips, tipForLog, tipsOn, type Rule } from './rules'

export type Layout = 'table' | 'console'
type Dispatch = (it: Intent) => string | null

interface Aim {
	label: string
	options: number[]
	make: (t: number) => Intent
}

export function Board({
	g,
	viewer,
	setViewer,
	layout,
	dispatch,
	onMenu,
	onUndo,
	onAsk,
	canControl,
	chapter,
	onChapter,
	onFirstGame,
	netBadge,
	pocket = false,
	tall = false,
	portrait = false,
}: {
	g: Game
	viewer: number
	setViewer: (p: number) => void
	layout: Layout
	dispatch: Dispatch
	onMenu: () => void
	onUndo?: () => void
	/** Opens the Ask window (questions to Gemini, AskGemini.tsx). */
	onAsk: () => void
	canControl: (p: number) => boolean
	/** A lesson (chapters.ts), and how to start another one. */
	chapter?: Chapter
	onChapter?: (c: Chapter) => void
	onFirstGame?: () => void
	netBadge?: React.ReactNode
	pocket?: boolean
	tall?: boolean
	portrait?: boolean
}) {
	// the guided lesson: its step, saved so it is still there after a reload
	const [lk, setLkRaw] = useState(() => (chapter ? loadPlace(chapter.steps) : 0))
	// what was opened since the step began, for the steps that wait for it
	const [seen, setSeen] = useState<string[]>([])
	const setLk = (n: number) => {
		setLkRaw(n)
		setSeen([])
		if (chapter) savePlace(chapter.steps, n)
	}
	const lessonOn = !!chapter && lk < chapter.steps.length
	// the victory screen was closed, to see the lesson's last steps
	const [endSeen, setEndSeen] = useState(false)
	useEffect(() => {
		if (g.phase !== 'over') setEndSeen(false)
	}, [g.phase])
	const [sel, setSel] = useState<number | null>(null)
	const [aim, setAim] = useState<Aim | null>(null)
	const [err, setErr] = useState<string | null>(null)
	const [showLog, setShowLog] = useState(false)
	const [showRef, setShowRef] = useState(false)
	const [ending, setEnding] = useState(false)
	const [marked, setMarked] = useState<number[]>([])
	const [hidePrompt, setHidePrompt] = useState(false)
	const [openPile, setOpenPile] = useState<PileName | null>(null)
	const [tips, setTipsState] = useState(tipsOn)
	const [tip, setTip] = useState<Rule | null>(null)
	// the coach (coach.ts): on after a lesson, or switched on in a normal game
	const [coach, setCoachState] = useState(() => coachOn(!!chapter))
	const switchCoach = (on: boolean) => (setCoach(on), setCoachState(on))
	const seenTips = useRef<Set<string>>(new Set())
	const logSeen = useRef(0)
	useEffect(() => {
		const start = logSeen.current
		logSeen.current = g.log.length
		// (a lesson explains things itself)
		if (!tips || lessonOn || start > g.log.length) return
		for (const l of g.log.slice(start)) {
			const k = tipForLog(l.t)
			if (k && !seenTips.current.has(k) && RULES[k]) {
				seenTips.current.add(k)
				setTip(RULES[k])
				break
			}
		}
	}, [g.log.length, tips])
	const me = viewer
	const pl = g.players[me]
	useEffect(() => {
		if (!lessonOn) return
		const now = [sel !== null && 'card', sel !== null && pl.hand.includes(sel) && 'hand', openPile && 'pile', showLog && 'log', showRef && 'rules'].filter((x): x is string => !!x)
		if (now.length) setSeen((o) => [...o, ...now])
	}, [sel, openPile, showLog, showRef])
	const area = pl.area
	const ar = g.areas[area]
	const head: Prompt | undefined = g.queue[0]
	const myPrompt = head && head.who === me && canControl(me) ? head : undefined
	const myTurn = canAct(g, me) && canControl(me)

	useEffect(() => {
		if (!err) return
		const t = setTimeout(() => setErr(null), 3200)
		return () => clearTimeout(t)
	}, [err])
	useEffect(() => {
		setMarked([])
		setHidePrompt(false)
	}, [head?.kind, head?.who, g.queue.length])
	useEffect(() => {
		if (!myTurn) setEnding(false)
	}, [myTurn])

	const canCoach = g.mode === 'coop' && g.players.every((p) => canControl(p.id))
	const advice = useMemo(() => {
		if (!coach || !canCoach || lessonOn || !canControl(me)) return null
		try {
			return adviceFor(g, me)
		} catch {
			return null // a card the coach trips over: no advice, and the game goes on
		}
	}, [g, me, coach, canCoach, lessonOn])
	const coached = (u: number) => !!advice?.uids.includes(u)
	const coachAct = (k: string) => (advice?.act === k ? 'coach' : '')
	/** What the coach would answer: undefined when it has nothing to say. */
	const coachAnswer = advice?.intent?.t === 'answer' ? (advice.intent.value as number | null) : undefined

	const send = (it: Intent) => {
		const e = dispatch(it)
		if (e) setErr(e)
		else {
			setAim(null)
			// table tools: the card's box stays up until you tap Done, so you can make several changes in a row
			if (it.t !== 'tool' && it.t !== 'draw') setSel(null)
		}
		return e
	}

	// cards that glow: prompt options or aim options
	const glow = new Set<number>()
	if (myPrompt && (myPrompt.kind === 'target' || myPrompt.kind === 'defend' || myPrompt.kind === 'searchPick')) myPrompt.options.forEach((u) => glow.add(u))
	if (myPrompt?.kind === 'allyLimit') (myPrompt.options ?? limited(g, me)).forEach((u) => glow.add(u))
	if (aim) aim.options.forEach((u) => glow.add(u))

	const tapCard = (uid: number) => {
		if (myPrompt && (myPrompt.kind === 'target' || myPrompt.kind === 'defend') && myPrompt.options.includes(uid)) {
			send({ t: 'answer', player: me, value: uid })
			return
		}
		if (myPrompt?.kind === 'allyLimit' && (myPrompt.options ?? limited(g, me)).includes(uid)) {
			send({ t: 'answer', player: me, value: uid })
			return
		}
		if (aim && aim.options.includes(uid)) {
			send(aim.make(uid))
			return
		}
		if (myPrompt?.kind === 'mulligan' && pl.hand.includes(uid)) {
			setMarked((m) => (m.includes(uid) ? m.filter((x) => x !== uid) : [...m, uid]))
			return
		}
		if (ending && pl.hand.includes(uid)) {
			setMarked((m) => (m.includes(uid) ? m.filter((x) => x !== uid) : [...m, uid]))
			return
		}
		setAim(null)
		setSel(uid === sel ? null : uid)
	}

	// ── what an action needs: pick a target first
	const startAim = (it: Intent) => {
		if (it.t === 'basic' && it.power !== 'recover') {
			const opts = it.power === 'attack' ? attackTargets(g, me) : thwartTargets(g, me)
			if (!opts.length) return setErr(it.power === 'attack' ? 'No enemy you can attack.' : 'No scheme you can thwart.')
			if (opts.length === 1) return send({ ...it, target: opts[0] })
			setSel(null)
			return setAim({ label: it.power === 'attack' ? 'Attack: tap an enemy' : 'Thwart: tap a scheme', options: opts, make: (t) => ({ ...it, target: t }) })
		}
		if (it.t === 'ally') {
			const opts = it.power === 'attack' ? attackTargets(g, me, it.uid) : thwartTargets(g, me, it.uid)
			if (!opts.length) return setErr('Nothing to target.')
			if (opts.length === 1) return send({ ...it, target: opts[0] })
			setSel(null)
			return setAim({ label: `${nameOf(g, it.uid)}: tap a target`, options: opts, make: (t) => ({ ...it, target: t }) })
		}
		send(it)
	}

	// ── drag and drop. Listeners live on the window for the whole drag, so a card that re-renders or a
	// browser that steals the touch (scrolling, a lost pointer capture) can't leave a frozen ghost behind.
	const drag = useRef<{ uid: number; x: number; y: number; ox: number; oy: number; ghost?: HTMLElement; moved: boolean; from?: HTMLElement; hot?: HTMLElement | null; stop?: () => void } | null>(null)
	const endDrag = () => {
		const d = drag.current
		drag.current = null
		if (!d) return
		d.stop?.()
		d.ghost?.remove()
		d.from?.classList.remove('lifted')
		d.hot?.classList.remove('drop-hot')
		document.body.classList.remove('dragging')
		for (const el of document.querySelectorAll('.drag-ghost')) el.remove()
	}
	useEffect(() => endDrag, [])
	/** what's under the finger: a card (by uid), and whether that's the table rather than the hand */
	const dropAt = (cx: number, cy: number) => {
		const el = document.elementFromPoint(cx, cy) as HTMLElement | null
		const tEl = el?.closest('[data-uid]') as HTMLElement | null
		const blocked = !el || !!el.closest('.hand, .trays, .viewer, .log-sheet, .statusbar, header, .modal')
		return { el, tEl, target: tEl ? Number(tEl.dataset.uid) : undefined, onTable: !blocked }
	}
	const onDown = (uid: number, e: React.PointerEvent) => {
		if (e.button !== 0) return
		endDrag()
		const from = e.currentTarget as HTMLElement
		const r = from.getBoundingClientRect()
		const d: NonNullable<typeof drag.current> = { uid, x: e.clientX, y: e.clientY, ox: e.clientX - r.left, oy: e.clientY - r.top, moved: false, from }
		drag.current = d
		const move = (ev: PointerEvent) => {
			const dx = ev.clientX - d.x
			const dy = ev.clientY - d.y
			if (!d.moved && Math.hypot(dx, dy) > 10) {
				d.moved = true
				const src = from.querySelector('img,.textcard,.drone-back') as HTMLElement | null
				const ghost = document.createElement('div')
				ghost.className = 'drag-ghost'
				ghost.style.width = `${r.width}px`
				ghost.style.height = `${r.height}px`
				if (src) ghost.appendChild(src.cloneNode(true))
				document.body.appendChild(ghost)
				d.ghost = ghost
				from.classList.add('lifted')
				document.body.classList.add('dragging')
			}
			if (!d.ghost) return
			ev.preventDefault()
			d.ghost.style.transform = `translate(${ev.clientX - r.width / 2}px, ${ev.clientY - r.height / 2}px) rotate(${Math.max(-12, Math.min(12, (ev.movementX ?? 0) * 0.8))}deg) scale(1.08)`
			// light up where it would land
			const { tEl, onTable, el } = dropAt(ev.clientX, ev.clientY)
			const hot = (tEl && tEl !== from && !tEl.closest('.hand') ? tEl : onTable ? (el?.closest('.felt2, .felt, .handbar .dock') as HTMLElement | null) : null) ?? null
			if (hot !== d.hot) {
				d.hot?.classList.remove('drop-hot')
				hot?.classList.add('drop-hot')
				d.hot = hot
			}
		}
		const up = (ev: PointerEvent) => {
			const moved = d.moved
			endDrag()
			if (!moved) return tapCard(uid)
			drop(uid, ev.clientX, ev.clientY)
		}
		const cancel = () => endDrag()
		const noScroll = (ev: TouchEvent) => d.moved && ev.preventDefault()
		window.addEventListener('pointermove', move, { passive: false })
		window.addEventListener('pointerup', up)
		window.addEventListener('pointercancel', cancel)
		window.addEventListener('blur', cancel)
		window.addEventListener('touchmove', noScroll, { passive: false })
		d.stop = () => {
			window.removeEventListener('pointermove', move)
			window.removeEventListener('pointerup', up)
			window.removeEventListener('pointercancel', cancel)
			window.removeEventListener('blur', cancel)
			window.removeEventListener('touchmove', noScroll)
		}
	}
	/** your hand, then what you can play "as if it were in your hand" (Hawkeye's Quiver) */
	const hand = [...pl.hand, ...asIfInHand(g, me)]
	const drop = (uid: number, cx: number, cy: number) => {
		const { target, onTable } = dropAt(cx, cy)
		const x = g.insts[uid]
		if (!x) return
		if (hand.includes(uid)) {
			if (!onTable) return
			const why = playProblem(g, me, uid)
			if (why) return setErr(why)
			slamAt.current = { uid, x: cx, y: cy, t: performance.now() }
			return send({ t: 'play', player: me, uid, pay: [], target: target === uid ? undefined : target })
		}
		if (target === undefined) return
		const by = x.zone === 'play' && face(x).t === 'ally' ? uid : undefined
		const isEnemy = attackTargets(g, me, by).includes(target)
		const isScheme = thwartTargets(g, me, by).includes(target)
		if (x.zone === 'identity') {
			if (isEnemy) return send({ t: 'basic', player: me, power: 'attack', target })
			if (isScheme) return send({ t: 'basic', player: me, power: 'thwart', target })
		}
		if (x.zone === 'play' && face(x).t === 'ally') {
			if (isEnemy) return send({ t: 'ally', player: me, uid, power: 'attack', target })
			if (isScheme) return send({ t: 'ally', player: me, uid, power: 'thwart', target })
		}
	}
	const dragProps = (uid: number, mine: boolean) =>
		mine && canControl(me) ? { onPointerDown: (e: React.PointerEvent) => onDown(uid, e) } : { onClick: () => tapCard(uid) }

	// ── the show: floating numbers, the villain lunging, hero flips, new villain stages
	const [floaters, setFloaters] = useState<Floater[]>([])
	const prevShow = useRef(g)
	useEffect(() => {
		const before = prevShow.current
		prevShow.current = g
		if (before === g || matchMedia('(prefers-reduced-motion: reduce)').matches) return
		const el = (u: number) => document.querySelector(`.board [data-uid="${u}"]:not(.hcard)`) as HTMLElement | null
		const items: Floater[] = []
		const now = performance.now()
		const at = (u: number, text: string, kind: Floater['kind'], big = false) => {
			const e = el(u)
			if (!e) return
			const r = e.getBoundingClientRect()
			if (r.bottom < 0 || r.top > window.innerHeight) return
			items.push({ key: `${u}-${kind}-${now}-${items.length}`, x: r.left + r.width / 2 + (items.length % 2 ? 14 : -14), y: r.top + r.height * 0.4, text, kind, big })
		}
		for (const x of Object.values(g.insts)) {
			const b = before.insts[x.uid]
			if (!b) continue
			const on = ['villain', 'engaged', 'identity', 'play', 'main', 'side'].includes(x.zone)
			if (on && b.zone === x.zone) {
				if (x.dmg > b.dmg) at(x.uid, `-${x.dmg - b.dmg}`, 'dmg', x.dmg - b.dmg >= 5)
				if (x.dmg < b.dmg) at(x.uid, `+${b.dmg - x.dmg}♥`, 'heal')
				if (x.thr > b.thr) at(x.uid, `+${x.thr - b.thr}⚠`, 'thr', x.thr - b.thr >= 4)
				if (x.thr < b.thr) at(x.uid, `-${b.thr - x.thr}⚠`, 'thw')
				if (x.stun > b.stun) at(x.uid, 'STUNNED!', 'word')
				if (x.conf > b.conf) at(x.uid, 'CONFUSED!', 'word')
				if (x.tough > b.tough) at(x.uid, 'TOUGH!', 'word')
			}
			// a minion knocked out
			if (b.zone === 'engaged' && (x.zone === 'encDiscard' || x.zone === 'discard')) {
				const e = el(x.uid)
				if (!e) {
					// it's gone from the table already: show the KO where the engaged zone is
					const z = document.querySelector('.board .along') as HTMLElement | null
					if (z) {
						const r = z.getBoundingClientRect()
						items.push({ key: `ko-${x.uid}-${now}`, x: r.left + r.width / 2, y: r.top + r.height / 2, text: 'K.O.!', kind: 'ko', big: true })
					}
				}
			}
		}
		if (items.length) {
			setFloaters((f) => [...f, ...items].slice(-14))
			setTimeout(() => setFloaters((f) => f.filter((z) => !items.includes(z))), 1500)
		}
		if (!effectsOn()) return
		// the villain (or a minion) lunges at the hero it attacks
		if (g.banner && g.banner !== before.banner && /attacks!$/.test(g.banner)) {
			const name = g.banner.replace(/ attacks!$/, '')
			const attacker = Object.values(g.insts).find((x) => (x.zone === 'villain' || x.zone === 'engaged') && card(x.code).n === name)
			const target = g.players[me] ? el(g.players[me].ident) : null
			if (attacker) requestAnimationFrame(() => lunge(el(attacker.uid), target))
		}
		// a hero flips: the identity card turns over
		for (const p of g.players) {
			const b = before.players[p.id]
			if (b && (b.form !== p.form || b.hero !== p.hero)) requestAnimationFrame(() => flipCard(el(p.ident)))
		}
		// a new villain stage: flash and a jolt
		for (const a of g.areas) {
			const b = before.areas[a.id]
			if (b && g.insts[a.villain] && before.insts[a.villain] && g.insts[a.villain].code !== before.insts[a.villain].code) {
				flashScreen('white')
				requestAnimationFrame(() => jolt(el(a.villain), 14))
			}
		}
		if (g.phase === 'over' && before.phase !== 'over') flashScreen(g.winner === 'heroes' ? 'gold' : 'red')
	}, [g, me])

	// ── the intro splash, once per game
	const introKey = `champions.intro.${g.areas.map((a) => a.main).join('-')}.${g.players.map((p) => p.set).join('-')}.${g.rng % 9973}`
	const [intro, setIntro] = useState(() => {
		try {
			return g.round === 1 && g.phase !== 'over' && effectsOn() && !sessionStorage.getItem(introKey)
		} catch {
			return false
		}
	})
	const endIntro = useCallback(() => {
		setIntro(false)
		try {
			sessionStorage.setItem(introKey, '1')
		} catch {
			/* private mode */
		}
	}, [introKey])

	// ── cards landing on the table and heroes hitting enemies, each in their own style (see fx.tsx)
	const slamAt = useRef<{ uid: number; x: number; y: number; t: number } | null>(null)
	const [fxs, setFxs] = useState<Fx[]>([])
	const prevG = useRef(g)
	useEffect(() => {
		const before = prevG.current
		prevG.current = g
		if (before === g || !effectsOn() || matchMedia('(prefers-reduced-motion: reduce)').matches) return
		const LAND = ['play', 'engaged', 'side', 'attached', 'env']
		const fresh = Object.values(g.insts).filter((x) => LAND.includes(x.zone) && (!before.insts[x.uid] || !LAND.includes(before.insts[x.uid].zone)))
		// enemies my side just hurt (or whose scheme lost threat) during my turn
		const myTurnNow = g.phase === 'player' && g.active === me && before.active === me
		const hurt = myTurnNow
			? Object.values(g.insts).filter((x) => x.area === area && (x.zone === 'villain' || x.zone === 'engaged') && before.insts[x.uid] && (x.dmg > before.insts[x.uid].dmg || (before.insts[x.uid].tough > 0 && x.tough === 0)))
			: []
		const thwarted = myTurnNow ? Object.values(g.insts).filter((x) => x.area === area && (x.zone === 'main' || x.zone === 'side') && before.insts[x.uid] && x.thr < before.insts[x.uid].thr) : []
		if (!fresh.length && !hurt.length && !thwarted.length) return
		const setOf = (p: number) => (g.players[p] ? card(g.players[p].hero).st : undefined)
		requestAnimationFrame(() => {
			const add: Fx[] = []
			const rect = (u: number) => (document.querySelector(`.board [data-uid="${u}"]:not(.hcard)`) as HTMLElement | null)?.getBoundingClientRect() ?? null
			const deck = (document.querySelector('.board .pile-back.mine') as HTMLElement | null)?.getBoundingClientRect() ?? null
			const shakeBoard = () => {
				const felt = document.querySelector('.board') as HTMLElement | null
				felt?.classList.remove('shake')
				void felt?.offsetWidth
				felt?.classList.add('shake')
				setTimeout(() => felt?.classList.remove('shake'), 450)
			}
			let shake = false
			for (const x of fresh.slice(0, 4)) {
				const el = document.querySelector(`.board [data-uid="${x.uid}"]:not(.hcard)`) as HTMLElement | null
				if (!el) continue
				if (x.ctrl === me) el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
				const c = card(x.code)
				const enemy = c.f === 'encounter' || x.owner < 0
				const hf = heroFx(c.st && HERO_FX[c.st] ? c.st : setOf(x.ctrl), enemy)
				const r = el.getBoundingClientRect()
				const big = (c.cost ?? 0) >= 3 || c.t === 'minion' || hf.land === 'slam'
				const delay = animateArrival(el, enemy ? 'drop' : hf.arrive, deck)
				const item: Fx = {
					key: `${x.uid}-${performance.now()}`,
					kind: hf.land,
					x: r.left + r.width / 2,
					y: r.top + r.height / 2,
					w: r.width,
					h: r.height,
					color: hf.color,
					color2: hf.color2,
					word: !enemy && x.ctrl === me && ((c.cost ?? 0) >= 2 || c.t === 'ally') ? hf.word : undefined,
					big,
					seed: x.uid,
				}
				const hardLanding = hf.land === 'slam' && big
				if (delay) {
					setTimeout(() => {
						if (!el.isConnected || !effectsOn() || matchMedia('(prefers-reduced-motion: reduce)').matches) return
						setFxs((s) => [...s, item])
						if (hardLanding) shakeBoard()
						setTimeout(() => setFxs((s) => s.filter((z) => z !== item)), 1300)
					}, delay)
				} else {
					add.push(item)
					shake ||= hardLanding
				}
			}
			// my hits: Cyclops' optic blast from his card to the enemy, Wolverine's claws on it, webs, lightning…
			const mineEl = () => rect(g.players[me]?.ident ?? -1)
			const hf = heroFx(setOf(me))
			for (const x of [...hurt, ...thwarted].slice(0, 3)) {
				;(document.querySelector(`.board [data-uid="${x.uid}"]:not(.hcard)`) as HTMLElement | null)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
				const r = rect(x.uid)
				if (!r) continue
				const isThwart = thwarted.includes(x)
				const kind = isThwart ? (hf.hit === 'beam' || hf.hit === 'lightning' ? hf.hit : 'rings') : hf.hit
				add.push({
					key: `hit-${x.uid}-${performance.now()}`,
					kind,
					x: r.left + r.width / 2,
					y: r.top + r.height / 2,
					w: r.width,
					h: r.height,
					color: hf.color === '#ffffff' && kind !== 'web' ? (hf.color2 ?? '#ffd23f') : hf.color,
					color2: hf.color2,
					fx: mineEl() ? mineEl()!.left + mineEl()!.width / 2 : undefined,
					fy: mineEl() ? mineEl()!.top + mineEl()!.height * 0.3 : undefined,
					word: isThwart ? undefined : hf.word,
					big: true,
					seed: x.uid + g.round * 7,
				})
				if (kind === 'slam') shake = true
			}
			slamAt.current = null
			if (add.length) {
				setFxs((s) => [...s, ...add])
				setTimeout(() => setFxs((s) => s.filter((z) => !add.includes(z))), 1300)
			}
			if (shake) shakeBoard()
		})
	}, [g, me, area])

	// Doctor Strange: the top card of the Invocation deck lies faceup; tap it to use it (Storm: her Weather deck)
	const spellTop = topSpell(g, me)
	// Elektra: her Ninja deck stays facedown, with the boost cards waiting for her next basic power beside it
	const heldBoosts = Object.values(g.insts).filter((x) => x.waiting && x.host === pl.ident).length
	const spell = pl.special?.hidden ? (
		<>
			<Pile label={`${pl.special.name} (${pl.special.deck.length})`} n={pl.special.deck.length} back mine />
			{heldBoosts > 0 && <Pile label="Boost cards" n={heldBoosts} back />}
		</>
	) : (
		pl.special && spellTop !== undefined && <Pile label={pl.special.name} n={pl.special.deck.length} code={g.insts[spellTop].code} onTap={() => tapCard(spellTop)} />
	)
	const tile = (x: Inst, opts: { size?: 'v' | 'm' | 's' | 'land' | 'land-s'; mine?: boolean; showHp?: boolean; label?: boolean } = {}) => (
		<Tile key={x.uid} g={g} x={x} size={opts.size ?? 'm'} label={opts.label} glow={glow.has(x.uid)} selected={sel === x.uid} marked={marked.includes(x.uid)} coach={coached(x.uid)} {...dragProps(x.uid, !!opts.mine)} />
	)

	const villain = g.insts[ar.villain]
	const main = g.insts[ar.main]
	const enc = ar.encDeck.length
	// Falcon sees the top card during the player phase; tap it to read it
	const encUp = encTopShown(g, area)
	// discard piles open any time; decks only while you do a card by hand
	const look = (k: PileName) => (pileCards(g, me, k)?.length && (canControl(me) || k === 'discard' || k === 'encDiscard') ? () => setOpenPile(k) : undefined)
	// Magik plays with her top card faceup: tap it to read it
	const deckUp = topShown(g, me)
	const deckPile = (mine?: boolean) => (deckUp !== undefined && !look('deck') ? <Pile label="Deck" n={pl.deck.length} mine={mine} code={g.insts[deckUp].code} onTap={() => tapCard(deckUp)} /> : <Pile label="Deck" n={pl.deck.length} back mine={mine} onTap={look('deck')} />)
	const pileBox = openPile && pileCards(g, me, openPile) && <PileView key={openPile} g={g} me={me} pile={openPile} take={myPrompt?.kind === 'manual'} send={send} onClose={() => setOpenPile(null)} />
	const encPile = (label: string) => (encUp !== undefined && !look('encDeck') ? <Pile label={label} n={enc} code={g.insts[encUp].code} onTap={() => tapCard(encUp)} /> : <Pile label={label} n={enc} back onTap={look('encDeck')} />)
	const encTop = ar.encDiscard[ar.encDiscard.length - 1]
	const others = ar.players.filter((p) => p !== me)
	const boostCards = Object.values(g.insts).filter((x) => x.zone === 'boost' && x.area === area && x.host !== undefined)

	const playable = (u: number) => myTurn && !playProblem(g, me, u)

	const dealt = Object.values(g.insts).filter((x) => x.zone === 'dealt' && x.ctrl === me)
	const attachedElsewhere = Object.values(g.insts).filter((x) => x.zone === 'play' && x.ctrl === me && x.host !== undefined && g.insts[x.host] && g.insts[x.host].zone !== 'play')
	const villainCard = villain ? card(villain.code) : null
	const table = (
		<div className={`felt page ${layout} ${others.length ? 'with-team' : ''}`}>
			{g.mode === 'pvp' && (
				<section className="cpanel p-enemy">
					<EnemyStrip g={g} area={1 - area} />
				</section>
			)}
			<section className="cpanel p-villain">
				<Caption>{villainCard ? `${villainCard.n}${villainCard.stage ? ` · ${villainCard.stage}` : ''}` : 'The villain'}</Caption>
				<div className="villain-slot">
					{villain && (
						<>
							{tile(villain, { size: 'v' })}
							<div className="attach-row">{attachments(g, villain.uid).map((a) => tile(a, { size: 's' }))}</div>
							{boostCards.length > 0 && (
								<div className="boosts">
									{boostCards.map((b) => (
										<div key={b.uid} className="facedown small" title="Boost card">
											✹
										</div>
									))}
								</div>
							)}
						</>
					)}
				</div>
			</section>
			<section className="cpanel p-scheme">
				<Caption>The scheme</Caption>
				<div className="scheme-slot">
					{main && tile(main, { size: 'land' })}
					<div className="side-row">{sides(g, area).map((s) => tile(s, { size: 'land-s' }))}</div>
				</div>
			</section>
			<section className="cpanel p-enc">
				<Caption>Encounter</Caption>
				<div className="env-slot">
					{inZone(g, area, 'env').map((x) => tile(x, { size: 's' }))}
					<div className="piles">
						{encPile('Deck')}
						<Pile name="encDiscard" label="Discard" n={ar.encDiscard.length} code={encTop !== undefined ? g.insts[encTop]?.code : undefined} onTap={look('encDiscard')} />
					</div>
				</div>
			</section>
			<section className="cpanel p-minions">
				<Caption>Engaged with {formCard(g, me).n}</Caption>
				<div className="minion-row">
					{engaged(g, me).map((m) => (
						<div className="with-attach" key={m.uid}>
							{tile(m, { size: 'm' })}
							{attachments(g, m.uid).map((a) => tile(a, { size: 's' }))}
						</div>
					))}
					{dealt.map((x) => (
						<div key={x.uid} className="facedown" title="Encounter card dealt to you">
							?
						</div>
					))}
					{!engaged(g, me).length && !dealt.length && <div className="empty">No minions — all clear!</div>}
				</div>
			</section>
			{others.length > 0 && (
				<section className="cpanel p-team">
					<Caption>The team</Caption>
					<div className="others">
						{others.map((p) => (
							<OtherHero key={p} g={g} p={p} onView={() => setViewer(p)} active={g.active === p} />
						))}
					</div>
				</section>
			)}
			<section className={`cpanel p-hero ${pl.form}`}>
				<Caption>{pl.form === 'hero' ? 'Hero form' : 'Alter-ego form'}</Caption>
				<div className="ident-slot">
					{tile(g.insts[pl.ident], { size: 'v', mine: true })}
					<div className="ident-info">
						<b>{formCard(g, me).n}</b>
						<span>{pl.name}</span>
						{pl.pool && <span className="pool">Resources ready: {pl.pool.length}</span>}
						{pl.over && <span className="pool">Overpay ready: {pl.over.length}</span>}
					</div>
				</div>
			</section>
			<section className="cpanel p-play">
				<Caption>In play</Caption>
				<div className="play-row">
					{playArea(g, me).map((x) => (
						<div className="with-attach" key={x.uid}>
							{tile(x, { size: 'm', mine: true })}
							{attachments(g, x.uid).map((a) => tile(a, { size: 's' }))}
						</div>
					))}
					{shownUnder(g, me).map((x) => (
						<div className="attached-note" key={x.uid}>
							{tile(x, { size: 's' })}
							<small>tucked</small>
						</div>
					))}
					{attachedElsewhere.map((x) => (
						<div className="attached-note" key={x.uid}>
							{tile(x, { size: 's', mine: true })}
							<small>on {nameOf(g, x.host!)}</small>
						</div>
					))}
					{!playArea(g, me).length && !attachedElsewhere.length && !shownUnder(g, me).length && <div className="empty">Drag cards from your hand up here</div>}
				</div>
			</section>
			<section className="cpanel p-deck">
				<Caption>Your deck</Caption>
				<div className="piles mine">
					{deckPile()}
					<Pile name="discard" label="Discard" n={pl.discard.length} code={pl.discard.length ? g.insts[pl.discard[pl.discard.length - 1]].code : undefined} onTap={look('discard')} />
					{spell}
				</div>
			</section>
			<section className="cpanel p-hand">
				<Caption>
					Your hand · {pl.hand.length}
					{myTurn ? ' · glowing cards can be played' : ''}
				</Caption>
				<div className="hand" data-anchor="hand" style={{ ['--n' as string]: Math.max(1, hand.length) }}>
					{hand.map((u, k) => {
						const n = hand.length
						const mid = (n - 1) / 2
						const rot = (k - mid) * Math.min(portrait ? 2.5 : 4, 22 / Math.max(1, n))
						const lift = Math.abs(k - mid) * Math.abs(k - mid) * 1.2
						return (
							<div
								key={u}
								data-uid={u}
								className={`hand-card ${playable(u) ? 'playable' : ''} ${sel === u ? 'selected' : ''} ${marked.includes(u) ? 'marked' : ''} ${glow.has(u) ? 'glow' : ''} ${coached(u) ? 'coach' : ''}`}
								style={{ transform: `translateY(${lift}px) rotate(${rot}deg)`, zIndex: sel === u ? 50 : k }}
								{...dragProps(u, true)}
							>
								<CardImg code={g.insts[u].code} />
								{(card(g.insts[u].code).res?.length ?? 0) > 0 && <span className="res-count">{card(g.insts[u].code).res!.length}</span>}
								{g.insts[u].zone !== 'hand' && <span className="from-tag">{g.insts[u].zone === 'deck' ? 'Top of deck' : g.insts[u].zone === 'spDeck' ? `${pl.special?.name} deck` : g.insts[u].host === undefined ? 'Set aside' : nameOf(g, g.insts[u].host!)}</span>}
							</div>
						)
					})}
					{!hand.length && <div className="empty">No cards in hand</div>}
				</div>
			</section>
		</div>
	)

	const statusBar = (
		<div className="topbar">
			<button onClick={onMenu} title="Menu" data-tool="menu">
				☰<span className="wide-only"> Menu</span>
			</button>
			{onUndo && (
				<button onClick={() => (setSeen((o) => [...o, 'undo']), onUndo())} title="Undo" data-tool="undo">
					↶<span className="wide-only"> Undo</span>
				</button>
			)}
			{layout === 'console' && (
				<button className="ask-btn" onClick={onAsk}>
					Ask
				</button>
			)}
			<span className="phase">
				Round {g.round} · {g.phase === 'player' ? `${g.players[g.active].name}'s turn` : g.phase === 'villain' ? 'Villain phase' : g.phase === 'over' ? 'Game over' : 'Setting up'}
			</span>
			{g.mode === 'coop' && ar.players.length > 1 && (
				<span className="tabs">
					{ar.players.map((p) => (
						<button key={p} className={p === me ? 'on' : ''} onClick={() => setViewer(p)}>
							{g.players[p].name}
							{g.active === p && g.phase === 'player' ? ' ●' : ''}
						</button>
					))}
				</span>
			)}
			{netBadge}
			<span className="grow" />
			{canCoach && !lessonOn && (
				<button data-tool="coach" className={coach ? 'on' : ''} aria-pressed={coach} title={coach ? 'Turn the coach off' : 'Turn the coach on: one suggested move, with the reason'} onClick={() => switchCoach(!coach)}>
					Coach
				</button>
			)}
			<button data-tool="rules" className={showRef ? 'on' : ''} onClick={() => setShowRef(!showRef)}>
				Rules
			</button>
			<button data-tool="log" className={showLog ? 'on' : ''} onClick={() => setShowLog(!showLog)}>
				Log
			</button>
		</div>
	)

	// a gentle warning: in hero form with little health left, the villain will attack you
	const hp0 = g.insts[pl.ident] ? stat(g, pl.ident, 'hp') - g.insts[pl.ident].dmg : 0
	const lowHp = myTurn && !lessonOn && !advice && pl.form === 'hero' && !pl.flippedThisRound && hp0 <= Math.max(3, Math.ceil(stat(g, pl.ident, 'hp') * 0.4))
	const mustDo = myTurn ? forcedLeft(g, me).map((o) => nameOf(g, o.uid)) : []
	const forcedNote = mustDo.length > 0 && <span className="hint warn">Forced Action still to use: {mustDo.join(', ')}. Use it when it suits you, or it happens before the player phase ends.</span>
	const actionBar = myTurn && !aim && (
		<div className="action-bar">
			{ending ? (
				<>
					{forcedNote}
					<span>Tap any cards to discard before you draw back up ({handSize(g, me)}), then:</span>
					<button className="primary" onClick={() => (send({ t: 'endTurn', player: me, discard: marked }), setEnding(false), setMarked([]))}>
						End turn{marked.length ? ` (discard ${marked.length})` : ''}
					</button>
					<button onClick={() => (setEnding(false), setMarked([]))}>Back</button>
				</>
			) : (
				<button className="primary" onClick={() => setEnding(true)}>
					End turn
				</button>
			)}
		</div>
	)

	// an explanation in the lesson may point at what the question would cover: it waits
	const lessonHolds = lessonOn && !!chapter.steps[lk].next
	const prompt = myPrompt && !hidePrompt && !lessonHolds && <PromptBox g={g} p={myPrompt} me={me} marked={marked} coach={coachAnswer} send={send} onHide={() => setHidePrompt(true)} onPile={setOpenPile} onAsk={onAsk} />
	const waiting = head && !myPrompt && <div className="tray waiting">Waiting for {g.players[head.who]?.name}…</div>
	const aimBox = aim && (
		<div className="tray aim">
			<b>{aim.label}</b>
			<button onClick={() => setAim(null)}>Cancel</button>
		</div>
	)
	// the question you put aside to look at the table
	const comeBack = (
		<>
			{myPrompt && hidePrompt && myPrompt.kind === 'manual' && (
				<div className="manual-banner" role="status">
					<b>Your move:</b> {myPrompt.card !== undefined && g.insts[myPrompt.card] ? nameOf(g, myPrompt.card) : 'card text'} — fix the table, then
					<button className="primary" onClick={() => (send({ t: 'answer', player: me, value: 1 }), setHidePrompt(false))}>
						Done
					</button>
					<button onClick={() => setHidePrompt(false)}>What was it?</button>
				</div>
			)}
			{myPrompt && hidePrompt && myPrompt.kind !== 'manual' && (
				<button className="show-prompt" onClick={() => setHidePrompt(false)}>
					Show the question
				</button>
			)}
		</>
	)
	const viewerBox = sel !== null && g.insts[sel] && (
		<Viewer
			g={g}
			uid={sel}
			me={me}
			canControl={canControl(me)}
			onClose={() => setSel(null)}
			act={(it) => (it.t === 'basic' || it.t === 'ally' ? startAim(it) : send(it))}
			play={(it) => send(it)}
			send={send}
			startAim={(a) => (setSel(null), setAim(a))}
		/>
	)
	const over = g.phase === 'over' && !(lessonOn && endSeen) && <GameOver g={g} me={me} onMenu={onMenu} onGoOn={lessonOn ? () => setEndSeen(true) : undefined} onTakeBack={lessonOn ? onUndo : undefined} />

	if (layout === 'console')
		return (
			<div className={`board console ${tall ? 'tall' : ''}`}>
				{statusBar}
				<div className="console-main">
					{table}
					<div className="side-col">
						<StatusPanel g={g} area={area} />
						{prompt}
						{waiting}
						{aimBox}
						{actionBar}
						{viewerBox ?? <div className="viewer empty">Tap a card to see it here.</div>}
						<LogPanel g={g} />
					</div>
				</div>
				{comeBack}
				{pileBox}
				{showRef && <Reference onClose={() => setShowRef(false)} tips={tips} setTips={(v) => (setTips(v), setTipsState(v))} />}
				{err && <div className="toast">{err}</div>}
				{tip && (
					<div className="tip-box">
						<b>{tip.title}</b>
						<p>{tip.text}</p>
						<div className="row">
							<button className="primary" onClick={() => setTip(null)}>
								Got it
							</button>
							<button
								onClick={() => {
									setTips(false)
									setTipsState(false)
									setTip(null)
								}}
							>
								No more tips
							</button>
						</div>
					</div>
				)}
				{g.banner && g.phase !== 'over' && <BigBanner key={g.log.length} text={g.banner} />}
				{over}
				{createPortal(
					<>
						<FxLayer items={fxs} />
						<Floaters items={floaters} />
						{intro && <Intro g={g} me={me} onDone={endIntro} />}
					</>,
					document.body,
				)}
			</div>
		)
	const idAct = canControl(me) ? actionsFor(g, me, pl.ident) : []
	const hpMax = stat(g, pl.ident, 'hp')
	const ident = g.insts[pl.ident]
	const tabletop = (
		<main
			className="felt2"
			onClick={(e) => {
				if (e.target === e.currentTarget) setSel(null)
			}}
		>
			{g.mode === 'pvp' && <EnemyStrip g={g} area={1 - area} />}
			<section className="sky">
				<div className="group villain-group">
					{ar.villains ? (
						<div className="villain-row">
							{ar.villains.map((u) => (
								<div key={u} className={`villain-seat ${u === ar.villain ? 'active' : ''}`}>
									{tile(g.insts[u], { size: 'm', label: true })}
									<div className="attach-row">{attachments(g, u).map((a) => tile(a, { size: 's' }))}</div>
								</div>
							))}
						</div>
					) : (
						<>
							{villain && tile(villain, { size: 'v', label: true })}
							{villain && attachments(g, villain.uid).length > 0 && <div className="attach-col">{attachments(g, villain.uid).map((a) => tile(a, { size: 's' }))}</div>}
						</>
					)}
					{boostCards.length > 0 && (
						<div className="boosts">
							{boostCards.map((b) => (
								<div key={b.uid} className="facedown small" title="Boost card">
									✹
								</div>
							))}
						</div>
					)}
				</div>
				<div className="group scheme-group">
					{main && tile(main, { size: 'land', label: true })}
					{sides(g, area).map((x) => tile(x, { size: 'land-s', label: true }))}
				</div>
				{inZone(g, area, 'env').length > 0 && <div className="group">{inZone(g, area, 'env').map((x) => tile(x, { size: 's', label: true }))}</div>}
			</section>
			<section className="piles-row">
				{encPile('Encounter')}
				<Pile name="encDiscard" label="Discard" n={ar.encDiscard.length} code={encTop !== undefined ? g.insts[encTop]?.code : undefined} onTap={look('encDiscard')} />
			</section>
			<section className="along">
				<span className="zone-label">Engaged with {formCard(g, me).n}</span>
				<div className="row center">
					{engaged(g, me).map((m) => (
						<div className="with-attach" key={m.uid}>
							{tile(m, { size: 'm', label: true })}
							{attachments(g, m.uid).map((a) => tile(a, { size: 's' }))}
						</div>
					))}
					{dealt.map((x) => (
						<div key={x.uid} className="facedown" title="Encounter card dealt to you">
							?
						</div>
					))}
					{!engaged(g, me).length && !dealt.length && <span className="quiet">no minions — the coast is clear</span>}
				</div>
			</section>
			<section className="mats">
				<div className={`mat me ${pl.form}`}>
					<div className="mat-head">
						<span className="chip name">{pl.name}</span>
						<span className="chip form">{pl.form === 'hero' ? formCard(g, me).n : `${formCard(g, me).n} (alter ego)`}</span>
						<span className="stat hp">
							{Math.max(0, hpMax - ident.dmg)}
							<small>HP</small>
						</span>
						{pl.form === 'hero' ? (
							<>
								<span className="stat thw">
									{stat(g, pl.ident, 'thw')}
									<small>THW</small>
								</span>
								<span className="stat atk">
									{stat(g, pl.ident, 'atk')}
									<small>ATK</small>
								</span>
								<span className="stat def">
									{stat(g, pl.ident, 'def')}
									<small>DEF</small>
								</span>
							</>
						) : (
							<span className="stat rec">
								{stat(g, pl.ident, 'rec')}
								<small>REC</small>
							</span>
						)}
						{pl.pool && <span className="chip pool">+{pl.pool.length} resources</span>}
						{pl.over && <span className="chip pool">+{pl.over.length} overpay</span>}
					</div>
					<div className="mat-body">
						<div className="ident">{tile(ident, { size: 'v', mine: true })}</div>
						<div className="reach">
							{playArea(g, me).map((x) => (
								<div className="with-attach" key={x.uid}>
									{tile(x, { size: 'm', mine: true, label: true })}
									{attachments(g, x.uid).map((a) => tile(a, { size: 's' }))}
								</div>
							))}
							{shownUnder(g, me).map((x) => (
								<div className="attached-note" key={x.uid}>
									{tile(x, { size: 's' })}
									<small>tucked</small>
								</div>
							))}
							{attachedElsewhere.map((x) => (
								<div className="attached-note" key={x.uid}>
									{tile(x, { size: 's', mine: true })}
									<small>on {nameOf(g, x.host!)}</small>
								</div>
							))}
							{!playArea(g, me).length && !attachedElsewhere.length && !shownUnder(g, me).length && <span className="zone-label">in play — drag cards up here</span>}
						</div>
						<div className="piles small">
							{deckPile(true)}
							<Pile name="discard" label="Discard" n={pl.discard.length} code={pl.discard.length ? g.insts[pl.discard[pl.discard.length - 1]].code : undefined} onTap={look('discard')} />
							{spell}
						</div>
					</div>
				</div>
				{others.map((p) => (
					<OtherHero key={p} g={g} p={p} onView={() => setViewer(p)} active={g.active === p} />
				))}
			</section>
		</main>
	)
	// the advice stands on the hand bar, in the page, so it never lies over the table; with a question, right under it
	const coachBox = advice && !aim && !ending && <CoachBox a={advice} />
	const handbar = (
		<section className="handbar">
			{!head && coachBox}
			<div className="dock">
				<button className="ask-btn" onClick={onAsk} title="Ask about the game">
					Ask
				</button>
				{canControl(me) && !head && <Counters g={g} me={me} send={send} />}
				{myTurn && !aim && !ending && (
					<span className="acts">
						{idAct.map((a, k) => (
							<button key={k} className={`act act-${k} ${coachAct(a.intent.t === 'basic' ? a.intent.power : a.intent.t)}`} data-act={a.intent.t === 'basic' ? a.intent.power : a.intent.t} disabled={!!a.why} title={a.why ? `${a.label} — ${a.why}` : a.label} onClick={() => startAim(a.intent)}>
								{a.intent.t === 'ability' ? `${a.label.split(':')[0]} ability` : a.intent.t === 'flip' && a.intent.to ? <span className="form-card"><CardImg code={a.intent.to} /></span> : a.label}
							</button>
						))}
						{lowHp && <span className="hint warn">Low on health: flip to {card(g.players[me].alter).n} and Recover before you end your turn.</span>}
						<button className={`primary end ${coachAct('end')}`} onClick={() => setEnding(true)}>
							End turn
						</button>
					</span>
				)}
				{myTurn && ending && (
					<span className="acts">
						{forcedNote}
						<span className="hint">Tap cards to discard before drawing up to {handSize(g, me)}</span>
						<button className={`primary end ${coachAct('end')}`} onClick={() => (send({ t: 'endTurn', player: me, discard: marked }), setEnding(false), setMarked([]))}>
							End turn{marked.length ? ` (discard ${marked.length})` : ''}
						</button>
						<button onClick={() => (setEnding(false), setMarked([]))}>Back</button>
					</span>
				)}
				{!myTurn && !head && g.phase === 'player' && <span className="hint">{g.players[g.active].name} is taking their turn…</span>}
			</div>
			<div className="hand fan" data-anchor="hand">
				{hand.map((u, k) => {
					const n = hand.length
					const mid = (n - 1) / 2
					return (
						<div
							key={u}
							data-uid={u}
							className={`hcard ${playable(u) ? 'playable' : ''} ${sel === u ? 'selected' : ''} ${marked.includes(u) ? 'marked' : ''} ${glow.has(u) ? 'glow' : ''} ${coached(u) ? 'coach' : ''}`}
							style={{ ['--r' as string]: `${(k - mid) * Math.min(4, 24 / n)}deg`, ['--y' as string]: `${Math.abs(k - mid) ** 1.6 * 2}px`, zIndex: sel === u ? 50 : k }}
							{...dragProps(u, true)}
						>
							<CardImg code={g.insts[u].code} />
							{(card(g.insts[u].code).res?.length ?? 0) > 0 && <span className="res-count">{card(g.insts[u].code).res!.length}</span>}
								{g.insts[u].zone !== 'hand' && <span className="from-tag">{g.insts[u].zone === 'deck' ? 'Top of deck' : g.insts[u].zone === 'spDeck' ? `${pl.special?.name} deck` : g.insts[u].host === undefined ? 'Set aside' : nameOf(g, g.insts[u].host!)}</span>}
						</div>
					)
				})}
				{!hand.length && <span className="quiet">no cards in hand</span>}
			</div>
		</section>
	)
	return (
		<div className="board tabletop">
			{statusBar}
			{tabletop}
			{handbar}
			{createPortal(
				<>
					<FxLayer items={fxs} />
					<Floaters items={floaters} />
					{intro && <Intro g={g} me={me} onDone={endIntro} />}
				</>,
				document.body,
			)}
			{lessonOn && !intro && <Lesson chapter={chapter} g={g} ui={{ aiming: !!aim, ending, seen }} k={lk} setK={setLk} onHome={onMenu} onChapter={(c) => onChapter?.(c)} onFirstGame={() => onFirstGame?.()} />}
			<div className="trays">
				{prompt}
				{prompt && coachBox}
				{waiting}
				{aimBox}
			</div>
			{comeBack}
			{pileBox}
			{viewerBox}
			{showLog && <LogPanel g={g} floating onClose={() => setShowLog(false)} />}
			{showRef && <Reference onClose={() => setShowRef(false)} tips={tips} setTips={(v) => (setTips(v), setTipsState(v))} />}
			{err && <div className="toast">{err}</div>}
			{tip && (
				<div className="tip-box">
					<b>{tip.title}</b>
					<p>{tip.text}</p>
					<div className="row">
						<button className="primary" onClick={() => setTip(null)}>
							Got it
						</button>
						<button
							onClick={() => {
								setTips(false)
								setTipsState(false)
								setTip(null)
							}}
						>
							No more tips
						</button>
					</div>
				</div>
			)}
			{g.banner && g.phase !== 'over' && <BigBanner key={g.log.length} text={g.banner} />}
			{g.spotlight !== undefined && g.insts[g.spotlight] && <Spotlight code={g.insts[g.spotlight].code} />}
			{over}
		</div>
	)
}

/** The coach's one suggestion and its reason. Sideways on a phone only the move shows; a tap opens the reason. */
function CoachBox({ a }: { a: Advice }) {
	const [open, setOpen] = useState(() => !matchMedia('(max-height: 500px)').matches)
	return (
		<button className={`coach-box ${open ? 'open' : ''}`} aria-expanded={open} onClick={() => setOpen(!open)}>
			<b>
				<i>Coach</i> {a.what}
			</b>
			{open ? <span>{a.why}</span> : <small>Why?</small>}
		</button>
	)
}

/** A comic caption box: the label in the corner of each panel. */
function Caption({ children }: { children: React.ReactNode }) {
	return <div className="caption">{children}</div>
}

function Spotlight({ code }: { code: string }) {
	return (
		<div className={`spotlight ${isLandscape(code) ? 'land' : ''}`}>
			<CardImg code={code} />
		</div>
	)
}

function Tile({ g, x, size, glow, selected, marked, coach, label, ...rest }: { g: Game; x: Inst; size: string; glow: boolean; selected: boolean; marked: boolean; coach?: boolean; label?: boolean } & React.HTMLAttributes<HTMLDivElement>) {
	const c = card(x.code)
	const hp = c.hp !== undefined || x.zone === 'identity' ? stat(g, x.uid, 'hp') : undefined
	const isScheme = x.zone === 'main' || x.zone === 'side'
	const thrMax = x.zone === 'main' ? threshold(g, x.area) : undefined
	const land = isLandscape(x.code) && x.zone !== 'play'
	const pr = parse(c)
	// Spectrum's facedown energy forms show their card, greyed out
	const energy = /^energy form\./i.test(c.x ?? '')
	return (
		<div
			data-uid={x.uid}
			className={`tile size-${size} ${land ? 'land' : ''} ${x.ex ? 'exhausted' : ''} ${glow ? 'glow' : ''} ${selected ? 'selected' : ''} ${marked ? 'marked' : ''} ${coach ? 'coach' : ''} ${x.facedown && energy ? 'form-off' : ''} zone-${x.zone}`}
			title={cardTitle(x.code)}
			style={{ ['--tilt' as string]: `${((x.uid * 37) % 7) - 3}deg` }}
			{...rest}
		>
			{x.facedown && !energy ? <div className="drone-back">{x.controlled ? 'CONTROLLED' : 'DRONE'}</div> : <CardImg code={x.code} />}
			{label && <span className="tile-name">{!x.facedown ? c.n : energy ? `${c.n} (off)` : x.controlled ? 'Controlled' : 'Drone'}</span>}
			<div className="badges">
				{hp !== undefined && !isScheme && (
					<span className="badge hp" title="Hit points left">
						♥ {Math.max(0, hp - x.dmg)}
						<small>/{hp}</small>
					</span>
				)}
				{x.dmg > 0 && hp === undefined && <span className="badge dmg">✖ {x.dmg}</span>}
				{(isScheme || x.thr > 0) && (
					<span className="badge thr" title="Threat">
						⚠ {x.thr}
						{thrMax ? <small>/{thrMax}</small> : null}
					</span>
				)}
				{x.ctr > 0 && <span className="badge ctr">● {x.ctr}</span>}
				{x.zone === 'main' && x.ctr > 0 && <span className="badge acc">» {x.ctr}</span>}
				{(x.acc ?? 0) > 0 && <span className="badge acc">» {x.acc}</span>}
				{x.zone === 'main' && (x.mctr ?? 0) > 0 && <span className="badge ctr">● {x.mctr}</span>}
				{x.stun > 0 && <span className="badge st stun">STUN{x.stun > 1 ? ` ×${x.stun}` : ''}</span>}
				{x.conf > 0 && <span className="badge st conf">CONF{x.conf > 1 ? ` ×${x.conf}` : ''}</span>}
				{x.tough > 0 && <span className="badge st tough">TOUGH{x.tough > 1 ? ` ×${x.tough}` : ''}</span>}
				{(pr.keywords.guard || (x.zone === 'engaged' && kw(g, x.uid, 'guard') > 0)) && <span className="badge kw">GUARD</span>}
				{(pr.keywords.patrol || (x.zone === 'engaged' && kw(g, x.uid, 'patrol') > 0)) && <span className="badge kw">PATROL</span>}
				{(c.ic?.cri ?? 0) > 0 && <span className="badge kw crisis">CRISIS</span>}
				{(c.ic?.haz ?? 0) > 0 && <span className="badge kw">HAZARD</span>}
				{(c.ic?.acc ?? 0) > 0 && <span className="badge kw">ACCEL</span>}
				{has(c, 'perm') && null}
			</div>
		</div>
	)
}

function Pile({ name, label, n, back, code, mine, onTap }: { /** for the lesson to point at */ name?: PileName; label: string; n: number; back?: boolean; code?: string; mine?: boolean; onTap?: () => void }) {
	return (
		<div className={`pile ${onTap ? 'tap' : ''}`} data-pile={name} onClick={onTap} role={onTap ? 'button' : undefined}>
			{back || !code ? <div className={`pile-back ${mine ? 'mine' : ''} ${n ? '' : 'none'}`}>{n}</div> : <CardImg code={code} />}
			<small>
				{label} {code ? `(${n})` : ''}
			</small>
		</div>
	)
}

function OtherHero({ g, p, onView, active }: { g: Game; p: number; onView: () => void; active: boolean }) {
	const pl = g.players[p]
	const h = g.insts[pl.ident]
	const hp = stat(g, pl.ident, 'hp')
	return (
		<button className={`other ${active ? 'active' : ''} ${pl.out ? 'out' : ''}`} onClick={onView}>
			<CardImg code={h.code} />
			<span>
				<b>{pl.name}</b> {formCard(g, p).n}
				<br />♥ {Math.max(0, hp - h.dmg)}/{hp} · {pl.hand.length} cards · {engaged(g, p).length} minions · {allies(g, p).length} allies
			</span>
		</button>
	)
}

function EnemyStrip({ g, area }: { g: Game; area: number }) {
	const ar = g.areas[area]
	if (!ar) return null
	const v = g.insts[ar.villain]
	const m = g.insts[ar.main]
	return (
		<div className="enemy-strip">
			<b>{area === 0 ? 'Registration' : 'Resistance'}</b>
			{ar.players.map((p) => {
				const pl = g.players[p]
				const h = g.insts[pl.ident]
				const hp = stat(g, pl.ident, 'hp')
				return (
					<span key={p} className="es-item">
						<CardImg code={h.code} className="es-img" /> {pl.name} ({formCard(g, p).n}) ♥ {Math.max(0, hp - h.dmg)}/{hp} · ✋ {pl.hand.length}
					</span>
				)
			})}
			{v && (
				<span className="es-item">
					vs <CardImg code={v.code} className="es-img" /> {nameOf(g, v.uid)} {card(v.code).stage} ♥ {Math.max(0, stat(g, v.uid, 'hp') - v.dmg)}
				</span>
			)}
			{m && (
				<span className="es-item">
					⚠ {m.thr}/{threshold(g, area)} on {nameOf(g, m.uid)}
				</span>
			)}
			<span className="es-item">
				{minions(g, area).length} minions · {sides(g, area).length} side schemes
			</span>
		</div>
	)
}

function StatusPanel({ g, area, floating }: { g: Game; area: number; floating?: boolean }) {
	const ar = g.areas[area]
	const v = g.insts[ar.villain]
	const m = g.insts[ar.main]
	if (floating) return null
	return (
		<div className="status-panel">
			<div>
				Round {g.round} · {g.phase === 'player' ? `${g.players[g.active].name}'s turn` : g.phase}
			</div>
			{v && (
				<div>
					{nameOf(g, v.uid)} ({card(v.code).stage}) ♥ {Math.max(0, stat(g, v.uid, 'hp') - v.dmg)}/{stat(g, v.uid, 'hp')}
				</div>
			)}
			{m && (
				<div>
					Main scheme ⚠ {m.thr}/{threshold(g, area)}
				</div>
			)}
		</div>
	)
}

function LogPanel({ g, floating, onClose }: { g: Game; floating?: boolean; onClose?: () => void }) {
	const ref = useRef<HTMLDivElement>(null)
	useEffect(() => {
		ref.current?.scrollTo(0, 1e9)
	}, [g.log.length])
	return (
		<div className={`log ${floating ? 'floating' : ''}`}>
			{onClose && (
				<button className="close" onClick={onClose}>
					×
				</button>
			)}
			<div className="log-lines" ref={ref}>
				{g.log.slice(-120).map((l, k) => (
					<div key={k} className={l.t.startsWith('—') ? 'turn' : ''}>
						{l.t}
					</div>
				))}
			</div>
		</div>
	)
}

/** Spider-Ham's toon counters: tap one to set it aside as a wild resource, tap it again to put it back. */
function Counters({ g, me, send }: { g: Game; me: number; send: Dispatch }) {
	const out = g.players[me].toons ?? 0
	const all = out + toonsLeft(g, me)
	if (!all) return null
	return (
		<div className="toons">
			{Array.from({ length: all }, (_, k) => (
				<button key={k} className={`toon ${k < out ? 'on' : ''}`} aria-pressed={k < out} aria-label={k < out ? 'Put this toon counter back' : 'Spend this toon counter'} onClick={() => send({ t: 'counters', player: me, n: k < out ? out - 1 : out + 1 })}>
					✱
				</button>
			))}
			<small>{out ? `${out} ready to spend · tap to put back` : 'Toon counters · tap to spend'}</small>
		</div>
	)
}

function PromptBox({ g, p, me, marked, coach, send, onHide, onPile, onAsk }: { onAsk: () => void; onPile: (k: PileName) => void; g: Game; p: Prompt; me: number; marked: number[]; /** the coach's answer */ coach?: number | null; send: Dispatch; onHide: () => void }) {
	const ring = (v: number | null) => (coach !== undefined && coach === v ? 'coach' : '')
	const nm = (u: number) => (g.insts[u] ? nameOf(g, u) : '?')
	const body = (() => {
		switch (p.kind) {
			case 'mulligan':
				return (
					<>
						<p>Tap any cards in your hand you want to put back, then draw back up to {handSize(g, me)}.</p>
						<button className="primary" onClick={() => send({ t: 'mulligan', player: me, cards: marked })}>
							{marked.length ? `Mulligan ${marked.length}` : 'Keep this hand'}
						</button>
					</>
				)
			case 'target':
				return (
					<>
						<p>Tap a glowing card, or pick:</p>
						<div className="opts">
							{p.options.map((u) => (
								<button key={u} className={ring(u)} onClick={() => send({ t: 'answer', player: me, value: u })}>
									{nm(u)}
								</button>
							))}
							{p.skip !== false && (
								<button className="link" onClick={() => send({ t: 'answer', player: me, value: null })}>
									{p.why === 'cost' ? 'Done' : 'Skip'}
								</button>
							)}
						</div>
					</>
				)
			case 'defend':
				return (
					<div className="opts">
						{p.options.map((u) => (
							<button key={u} className={`primary ${ring(u)}`} onClick={() => send({ t: 'answer', player: me, value: u })}>
								{g.insts[u].zone === 'identity' ? `Defend with ${nm(u)} (DEF ${stat(g, u, 'def')})` : `${nm(u)} defends (takes the hit)`}
							</button>
						))}
						{!p.must && <button className={ring(null)} onClick={() => send({ t: 'answer', player: me, value: null })}>Don't defend</button>}
					</div>
				)
			case 'choose':
				return (
					<div className="opts col">
						{p.options.map((o, k) => (
							<button key={k} className={ring(k)} onClick={() => send({ t: 'answer', player: me, value: k })}>
								{o}
							</button>
						))}
					</div>
				)
			case 'window':
				return (
					<div className="opts col">
						{p.options.map((o, k) => (
							<button key={k} className={`primary ${ring(k)}`} onClick={() => send({ t: 'answer', player: me, value: k })}>
								{o.label}
							</button>
						))}
						<button className={ring(null)} onClick={() => send({ t: 'answer', player: me, value: null })}>No</button>
					</div>
				)
			case 'manual':
				return (
					<>
						<div className="manual-lines">
							{p.lines.map((l, k) => (
								<div key={k}>• {l}</div>
							))}
						</div>
						<p className="sub">Tap any card on the table to change its damage, threat, status or zone. Then tap Done.</p>
						<div className="opts">
							<button className="primary" onClick={() => send({ t: 'answer', player: me, value: 1 })}>
								Done
							</button>
							<button onClick={onHide}>Hide to use the table</button>
						</div>
					</>
				)
			case 'searchPick':
				return (
					<div className="pick-cards">
						{p.options.map((u, k) => (
							<button key={u} className={ring(u)} onClick={() => send({ t: 'answer', player: me, value: u })}>
								{p.down ? <div className="textcard facedown">{p.down[k]}</div> : <CardImg code={g.insts[u].code} />}
							</button>
						))}
						{p.skip && (
							<button className="primary" onClick={() => send({ t: 'answer', player: me, value: null })}>
								Done
							</button>
						)}
					</div>
				)
			case 'allyLimit':
				// the cards themselves: on a phone held sideways this window lies over the ones on the table
				return (
					<div className="pick-cards">
						{(p.options ?? limited(g, me)).map((u) => (
							<button key={u} className={ring(u)} aria-label={`Discard ${nm(u)}`} onClick={() => send({ t: 'answer', player: me, value: u })}>
								<CardImg code={g.insts[u].code} />
								{face(g.insts[u]).t === 'ally' && <small>♥ {stat(g, u, 'hp') - g.insts[u].dmg} left</small>}
							</button>
						))}
					</div>
				)
			case 'discardDown':
				return null
		}
	})()
	const rule = ruleForPrompt(p.kind, p.text)
	if (p.kind === 'manual') return <ManualPop g={g} p={p} me={me} send={send} onHide={onHide} onPile={onPile} onAsk={onAsk} />
	return (
		<div className={`tray prompt k-${p.kind}`}>
			<div className="tray-head">
				{p.card !== undefined && g.insts[p.card] && <CardImg code={g.insts[p.card].code} className="tray-card" />}
				<b>{p.text}</b>
				<button className="link hide" onClick={onHide}>
					hide
				</button>
			</div>
			{(p.kind === 'window' || p.kind === 'choose') && <Counters g={g} me={me} send={send} />}
			{body}
			{rule && <RuleNote r={rule} />}
		</div>
	)
}

/** "Your move!": the game can't do this card text by itself yet, so the player does it with the table tools. */
function ManualPop({ g, p, me, send, onHide, onPile, onAsk }: { onAsk: () => void; onPile: (k: PileName) => void; g: Game; p: Extract<Prompt, { kind: 'manual' }>; me: number; send: Dispatch; onHide: () => void }) {
	const c = p.card !== undefined && g.insts[p.card] ? g.insts[p.card] : undefined
	const name = c ? nameOf(g, c.uid) : (p.text ?? '').split(':')[0]
	// the card talks about a deck or discard pile: put those piles right here
	const says = p.lines.join(' ')
	const enc = /encounter (deck|discard|card)/i.test(says)
	const own = /\b(deck|discard pile)s?\b/i.test(says.replace(/encounter (deck|discard pile)( (and|or) discard pile)?/gi, ''))
	const piles = ([...(own ? ['deck', 'discard'] : []), ...(enc ? ['encDeck', 'encDiscard'] : [])] as PileName[]).filter((k) => pileCards(g, me, k)?.length)
	return createPortal(
		<div className="manual-pop-wrap" role="dialog" aria-modal="true" aria-label="Your move">
			<div className="manual-pop">
				<div className="mp-burst">YOUR MOVE!</div>
				<div className="mp-body">
					{c && <CardImg code={c.code} className="mp-card" />}
					<div className="mp-text">
						<p className="mp-lead">
							The game can't do this part of <b>{name}</b> by itself yet. Please do it yourself:
						</p>
						<ol className="mp-lines">
							{p.lines.map((l, k) => (
								<li key={k}>{l.replace(/^★\s*/, '')}</li>
							))}
						</ol>
						{piles.length > 0 && (
							<div className="mp-piles">
								{piles.map((k) => {
									const l = pileCards(g, me, k)!
									const up = k === 'discard' || k === 'encDiscard'
									return <Pile key={k} label={PILE_NAME[k]} n={up ? l.length : k === 'deck' ? g.players[me].deck.length : g.areas[g.players[me].area].encDeck.length} back={!up} mine={k === 'deck'} code={up ? g.insts[l[0]].code : undefined} onTap={() => onPile(k)} />
								})}
							</div>
						)}
						<p className="mp-how">
							{piles.length > 0 && <>Tap a pile above to look through it and take a card. </>}
							<b>How:</b> tap <b>Use the table</b>, then tap any card to change its damage, threat, status or where it is. Come back and tap <b>Done</b>. If it doesn't apply right now, just tap <b>Done</b>.
						</p>
					</div>
				</div>
				<div className="mp-acts">
					<button className="primary" onClick={() => send({ t: 'answer', player: me, value: 1 })}>
						Done
					</button>
					<button onClick={onHide}>Use the table</button>
					<button className="ask-btn" onClick={onAsk}>
						Ask
					</button>
				</div>
			</div>
		</div>,
		document.body,
	)
}

type PileName = 'deck' | 'discard' | 'encDeck' | 'encDiscard'
const PILE_NAME: Record<PileName, string> = { deck: 'Your deck', discard: 'Your discard', encDeck: 'Encounter deck', encDiscard: 'Encounter discard' }

/** Look through a pile. Tap a card to see it big; while you do a card by hand you can also take it from here. */
function PileView({ g, me, pile, take, send, onClose }: { g: Game; me: number; pile: PileName; take: boolean; send: Dispatch; onClose: () => void }) {
	const [pick, setPick] = useState<number | null>(null)
	const [did, setDid] = useState('')
	const cards = pileCards(g, me, pile) ?? []
	const q = g.queue[0]
	const isDeck = pile === 'deck' || pile === 'encDeck'
	const limit = isDeck && q?.kind === 'manual' ? peekLimit(q.lines, pile) : undefined
	const x = pick !== null && cards.includes(pick) ? g.insts[pick] : undefined
	const c = x && card(x.code)
	const mine = !!x && x.owner >= 0
	const go = (op: Extract<Intent, { t: 'tool' }>['op'], done: string) => {
		if (!x) return
		const err = send({ t: 'tool', player: me, uid: x.uid, op })
		setDid(err ?? `${nameOf(g, x.uid)} ${done}`)
		setPick(null)
	}
	const hint = !take ? 'Tap a card to see it bigger.' : limit !== undefined ? `The top ${limit === 1 ? 'card' : `${limit} cards`}, top card first. Tap one to take it.` : isDeck ? 'Tap a card to take it. The deck is shuffled when you are done.' : 'Tap a card to take it.'
	return createPortal(
		<div className="pile-view" role="dialog" aria-modal="true" aria-label={PILE_NAME[pile]}>
			<header>
				<h2>
					{PILE_NAME[pile]} <small>({cards.length})</small>
				</h2>
				<button className="pv-close" onClick={onClose} aria-label="Close">
					×
				</button>
			</header>
			<p className="pv-hint" aria-live="polite">
				{did ? <b>{did}. </b> : null}
				{cards.length ? hint : 'No cards left to look at here.'}
			</p>
			<div className="pv-grid">
				{cards.map((u) => (
					<button key={u} className={isLandscape(g.insts[u].code) ? 'land' : ''} onClick={() => setPick(u)} aria-label={nameOf(g, u)}>
						<CardImg code={g.insts[u].code} />
					</button>
				))}
			</div>
			{x && c && (
				<div className="pv-big" onClick={() => setPick(null)}>
					<div className="pv-card" onClick={(e) => e.stopPropagation()}>
						<div className={`pv-img ${isLandscape(x.code) ? 'land' : ''}`}>
							<CardImg code={x.code} />
						</div>
						<div className="pv-acts">
							{take && mine && (
								<button className="primary" onClick={() => go('hand', 'is in your hand')}>
									To my hand
								</button>
							)}
							{take && mine && ['ally', 'upgrade', 'support', 'player_side_scheme'].includes(c.t) && <button onClick={() => go('enter', 'is in play')}>Put into play</button>}
							{take && mine && pile === 'discard' && <button onClick={() => go('deck', 'is shuffled into your deck')}>Shuffle into deck</button>}
							{take && !mine && (
								<button className="primary" onClick={() => go('reveal', 'will be revealed when you tap Done')}>
									Reveal it
								</button>
							)}
							{take && !mine && ['minion', 'side_scheme', 'attachment', 'environment'].includes(c.t) && <button onClick={() => go('enter', 'is in play')}>Put into play</button>}
							{take && isDeck && <button onClick={() => go('discard', 'is discarded')}>Discard</button>}
							<button onClick={() => setPick(null)}>Back</button>
						</div>
					</div>
				</div>
			)}
		</div>,
		document.body,
	)
}

function RuleNote({ r }: { r: Rule }) {
	return (
		<details className="rule-note">
			<summary>{r.title}</summary>
			<p>{r.text}</p>
		</details>
	)
}

function Viewer({
	g,
	uid,
	me,
	canControl,
	onClose,
	act,
	play,
	send,
	startAim,
}: {
	send: Dispatch
	g: Game
	uid: number
	me: number
	canControl: boolean
	onClose: () => void
	act: (it: Intent) => void
	play: (it: Intent) => void
	startAim: (a: Aim) => void
}) {
	const x = g.insts[uid]
	const c = card(x.code)
	const pl = g.players[me]
	const [tools, setTools] = useState(false)
	const inHand = pl.hand.includes(uid) || asIfInHand(g, me).includes(uid)
	const why = inHand ? playProblem(g, me, uid) : null
	const acts = useMemo(() => (canControl ? actionsFor(g, me, uid) : []), [g, me, uid, canControl])
	const pr = parse(c)
	const needsTarget = inHand && (pr.attach || pr.abilities[0]?.steps.some((s) => 'to' in s || 'from' in s))
	const backCode = c.back
	const [flip, setFlip] = useState(false)
	// what the table tools have done so far (the box can cover the card itself)
	const gone = x.zone === 'discard' || x.zone === 'spDiscard' || x.zone === 'encDiscard'
	const now = [
		gone ? 'in the discard pile' : x.zone === 'hand' ? 'in hand' : '',
		`${x.dmg} damage`,
		`${x.thr} threat`,
		x.ctr ? `${x.ctr} counter${x.ctr === 1 ? '' : 's'}` : '',
		x.ex ? 'exhausted' : '',
		x.stun ? 'stunned' : '',
		x.conf ? 'confused' : '',
		x.tough ? (x.tough > 1 ? `tough ×${x.tough}` : 'tough') : '',
	]
		.filter(Boolean)
		.join(' · ')
	const shown = flip && backCode ? backCode : x.code
	const price = inHand ? costOf(g, me, uid) : 0
	const payInfo = inHand ? payFor(g, me, uid) : null
	return (
		<div className="viewer">
			<button className="close" onClick={onClose}>
				×
			</button>
			<div className={`viewer-img ${isLandscape(shown) ? 'land' : ''}`}>
				<CardImg code={shown} />
			</div>
			<div className="viewer-body">
				<h3>{cardTitle(shown)}</h3>
				<small>
					{card(shown).t.replace(/_/g, ' ')}
					{card(shown).tr ? ` · ${card(shown).tr}` : ''}
				</small>
				<RulesText text={card(shown).x} />
				{rulesForText(card(shown).x, card(shown).t).map((r) => (
					<RuleNote key={r.title} r={r} />
				))}
				{backCode && (
					<button className="link" onClick={() => setFlip(!flip)}>
						{flip ? 'Show the front' : 'Show the other side'}
					</button>
				)}
				{inHand && canControl && (
					<div className="acts">
						<button className="primary" disabled={!!why} onClick={() => play({ t: 'play', player: me, uid, pay: [] })}>
							Play {c.cost || price ? `(cost ${price}${price !== (c.cost ?? 0) ? `, printed ${c.cost ?? 0}` : ''})` : ''}
						</button>
						{why && <small className="why">{why}</small>}
						{!why && payInfo && payInfo.length > 0 && <small>Pays with: {payInfo.map((u) => nameOf(g, u)).join(', ')}</small>}
						<Counters g={g} me={me} send={send} />
						{needsTarget && !why && <small>Tip: drag it onto the card you want it to hit.</small>}
					</div>
				)}
				{acts.length > 0 && (
					<div className="acts">
						{acts.map((a, k) => (
							<button key={k} disabled={!!a.why} title={a.why} onClick={() => act(a.intent)}>
								{a.intent.t === 'flip' && a.intent.to ? <span className="form-card" title={a.label}><CardImg code={a.intent.to} /></span> : a.label}
								{a.why ? <small> — {a.why}</small> : null}
							</button>
						))}
					</div>
				)}
				{canControl && (
					<details open={tools} onToggle={(e) => setTools((e.target as HTMLDetailsElement).open)}>
						<summary>Table tools (fix by hand)</summary>
						<div className="tools-now" aria-live="polite">
							<b>Now:</b> {now}
						</div>
						<div className="tools">
							{(
								[
									['dmg+', '+1 damage'],
									['dmg-', '−1 damage'],
									['thr+', '+1 threat'],
									['thr-', '−1 threat'],
									['ctr+', '+1 counter'],
									['ctr-', '−1 counter'],
									[x.ex ? 'ready' : 'exhaust', x.ex ? 'Ready' : 'Exhaust'],
									['stun', x.stun ? 'Remove stun' : 'Stun'],
									['conf', x.conf ? 'Remove confused' : 'Confuse'],
									['tough', x.tough ? 'Remove tough' : 'Tough'],
									...(x.zone === 'engaged' ? [['defeat', 'Defeat']] : []),
									...(x.zone !== 'identity' && x.zone !== 'villain' && x.zone !== 'main' && !gone ? [['discard', 'Discard']] : []),
									...(x.owner >= 0 && x.zone !== 'hand' && x.zone !== 'identity' && x.zone !== 'spDeck' && x.zone !== 'spDiscard' ? [['hand', 'To hand']] : []),
								] as [string, string][]
							).map(([op, l]) => (
								<button key={op} onClick={() => play({ t: 'tool', player: me, uid, op: op as never })}>
									{l}
								</button>
							))}
							<button onClick={() => play({ t: 'draw', player: me })}>Draw a card</button>
						</div>
						<button className="primary tools-done" onClick={onClose}>
							Done
						</button>
					</details>
				)}
				{void startAim}
			</div>
		</div>
	)
}

function Reference({ onClose, tips, setTips }: { onClose: () => void; tips: boolean; setTips: (v: boolean) => void }) {
	const [fxOn, setFxOn] = useState(effectsOn())
	const [q, setQ] = useState('')
	const order = ['round', 'turn', 'pay', 'forms', 'handsize', 'villainPhase', 'activation', 'defend', 'boost', 'encounter', 'threat', 'stage']
	const rest = Object.keys(RULES).filter((k) => !order.includes(k))
	const list = [...order, ...rest].map((k) => RULES[k]).filter((r) => !q || (r.title + ' ' + r.text).toLowerCase().includes(q.toLowerCase()))
	return (
		<div className="reference">
			<button className="close" onClick={onClose}>
				×
			</button>
			<h3>How to play</h3>
			<div className="row">
				<input placeholder="Search the rules" value={q} onChange={(e) => setQ(e.target.value)} />
				<label className="nowrap">
					<input type="checkbox" checked={tips} onChange={(e) => setTips(e.target.checked)} /> Tips during play
				</label>
				<label className="nowrap">
					<input type="checkbox" checked={fxOn} onChange={(e) => (setEffects(e.target.checked), setFxOn(e.target.checked))} /> Character effects
				</label>
			</div>
			{list.map((r) => (
				<div key={r.title} className="ref-rule">
					<b>{r.title}</b>
					<p>{r.text}</p>
				</div>
			))}
			<p className="sub">Rules explained in our own words, following the official Marvel Champions Rules Reference.</p>
		</div>
	)
}

export const _unused = { inZone }
