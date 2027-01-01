// The guided lesson on the table: dims everything except one thing (a CSS selector), rings it, and puts a comic caption
// beside it, never on it. Touches go through the dimmed part, so the player makes the moves on the real table.
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Game } from '../engine/engine'
import { chapterAfter, chapterNo, lessonAt, markDone, stepBefore, type Chapter } from './chapters'
import type { LessonUI } from './lesson'

/** The window without the notch, status bar and home bar (--sat … --sal in styles.css), at least 8px from each edge. */
function safeBox() {
	const st = getComputedStyle(document.documentElement)
	const px = (k: string) => Math.max(8, parseFloat(st.getPropertyValue(k)) || 0)
	return { left: px('--sal'), top: px('--sat'), right: window.innerWidth - px('--sar'), bottom: window.innerHeight - px('--sab') }
}

/** Between the target and its ring, and between the ring and the caption. */
const PAD = 5
const GAP = 14

export function Lesson({ chapter, g, ui, k, setK, onHome, onChapter }: { chapter: Chapter; g: Game; ui: LessonUI; k: number; setK: (n: number) => void; onHome: () => void; onChapter: (c: Chapter) => void }) {
	const { steps } = chapter
	const at = Math.min(lessonAt(steps, g, k, ui), steps.length - 1)
	const s = steps[at]
	const last = at === steps.length - 1
	const target = (ui.aiming ? s.aim?.(g) : null) ?? s.target?.(g) ?? null
	useEffect(() => {
		if (at !== k) setK(at)
	}, [at, k])
	useEffect(() => {
		if (last || (g.phase === 'over' && g.winner === 'heroes')) markDone(chapter)
	}, [last, chapter, g.phase, g.winner])

	const box = useRef<HTMLDivElement>(null)
	const [rect, setRect] = useState<DOMRect | null>(null)
	const [size, setSize] = useState({ w: 360, h: 180 })
	// bring the target into view
	useEffect(() => {
		const t = window.setTimeout(() => {
			const el = target ? document.querySelector<HTMLElement>(target) : null
			if (!el || el.closest('.handbar, .trays')) return
			const r = el.getBoundingClientRect()
			const top = document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0
			const bottom = document.querySelector('.handbar')?.getBoundingClientRect().top ?? window.innerHeight
			if (r.top < top + PAD || r.bottom > bottom - PAD) el.scrollIntoView({ block: 'center', behavior: 'smooth' })
		}, 120)
		return () => window.clearTimeout(t)
	}, [at, target])
	// follow it on screen
	useEffect(() => {
		let raf = 0
		const tick = () => {
			const r = target ? document.querySelector(target)?.getBoundingClientRect() : null
			const on = r && r.width > 0 ? r : null
			setRect((o) => (on && o && Math.abs(o.left - on.left) < 1 && Math.abs(o.top - on.top) < 1 && Math.abs(o.width - on.width) < 1 && Math.abs(o.height - on.height) < 1 ? o : on))
			const c = box.current
			if (c?.offsetHeight) setSize((o) => (o.w === c.offsetWidth && o.h === c.offsetHeight ? o : { w: c.offsetWidth, h: c.offsetHeight }))
			raf = requestAnimationFrame(tick)
		}
		tick()
		return () => cancelAnimationFrame(raf)
	}, [target])

	const b = safeBox()
	const { w, h } = size
	const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(lo, v), Math.max(lo, hi))
	let pos = { left: (b.left + b.right - w) / 2, top: clamp((b.top + b.bottom) * 0.55 - h / 2, b.top, b.bottom - h) }
	if (rect) {
		const cx = clamp(rect.left + rect.width / 2 - w / 2, b.left, b.right - w)
		const cy = clamp(rect.top + rect.height / 2 - h / 2, b.top, b.bottom - h)
		const spots = [
			{ left: cx, top: rect.bottom + GAP },
			{ left: cx, top: rect.top - GAP - h },
			{ left: rect.left - GAP - w, top: cy },
			{ left: rect.right + GAP, top: cy },
		]
		pos = spots.find((p) => p.left >= b.left && p.top >= b.top && p.left + w <= b.right && p.top + h <= b.bottom) ?? { left: cx, top: rect.top + rect.height / 2 < window.innerHeight / 2 ? b.bottom - h : b.top }
	}
	const before = stepBefore(steps, g, at, ui)
	const next = chapterAfter(chapter)
	const leave = () => setK(steps.length)
	return createPortal(
		<div className={`lesson at-${s.key}`}>
			{rect ? <div className="lesson-spot" style={{ left: rect.left - PAD, top: rect.top - PAD, width: rect.width + PAD * 2, height: rect.height + PAD * 2 }} /> : <div className="lesson-dim" />}
			<div className="lesson-card" ref={box} style={pos} role="dialog" aria-label={s.title}>
				<small>
					Chapter {chapterNo(chapter)} · {at + 1} / {steps.length}
				</small>
				<h3>{s.title}</h3>
				<p>{typeof s.body === 'string' ? s.body : s.body(g)}</p>
				{s.todo && <p className="lesson-todo">{s.todo}</p>}
				{/* the main button first, on the left: the left thumb gets there */}
				<div className="btns">
					{last ? (
						<>
							{next && (
								<button className="primary" onClick={() => onChapter(next)}>
									Next chapter
								</button>
							)}
							{g.phase !== 'over' && (
								<button className={next ? '' : 'primary'} onClick={leave}>
									Keep playing
								</button>
							)}
							<button className={next || g.phase !== 'over' ? '' : 'primary'} onClick={() => (leave(), onHome())}>Home</button>
						</>
					) : (
						s.next && (
							<button className="primary" onClick={() => setK(at + 1)}>
								Next
							</button>
						)
					)}
					{before >= 0 && s.next && <button onClick={() => setK(before)}>Back</button>}
					{!last && (
						<button className="link" onClick={leave}>
							Skip lesson
						</button>
					)}
				</div>
			</div>
		</div>,
		document.body,
	)
}
