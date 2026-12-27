// The Ask window: questions about the game on the table, answered by Google's Gemini with the player's own key.
// Ported from earthborne-rangers.
// It only reads the game (snapshot.ts). The conversation lives here, so closing the window keeps it; leaving the table drops it.
// App.tsx renders it beside the board (one per team in 1 v 1, so neither reads the other's questions).
import type * as React from 'react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Game } from '../engine/types'
import { AskError, askGemini, loadKey, MESSAGES, otherKey, saveKey, type Turn } from './gemini'
import { snapshot } from './snapshot'

const STARTERS = ['What are my options right now?', 'What does this choice mean?', 'What just happened?', 'What should I worry about most?']

interface Entry extends Turn {
	id: number
	state: 'waiting' | 'done' | 'failed'
	/** Why there is no (full) answer. */
	why?: string
}

export function AskGemini({ show, close, g, me, canControl }: { show: boolean; close: () => void; g: Game; /** The player on screen. */ me: number; canControl: (p: number) => boolean }) {
	const [key, setKey] = useState(loadKey)
	const [editKey, setEditKey] = useState(false)
	const [keyNote, setKeyNote] = useState('')
	const [talk, setTalk] = useState<Entry[]>([])
	const [text, setText] = useState('')
	const ctrl = useRef<AbortController | null>(null)
	const count = useRef(0)
	const list = useRef<HTMLDivElement>(null)
	const busy = talk.at(-1)?.state === 'waiting'
	useEffect(() => () => ctrl.current?.abort(), [])
	useEffect(() => {
		if (list.current) list.current.scrollTop = list.current.scrollHeight
	}, [talk, show])

	const change = (id: number, p: Partial<Entry>) => setTalk((t) => t.map((e) => (e.id === id ? { ...e, ...p } : e)))
	const send = async (q: string) => {
		q = q.trim()
		if (!q || busy || !key) return
		const id = ++count.current
		const c = (ctrl.current = new AbortController())
		const past = talk.filter((e) => e.state === 'done').map(({ q, a }) => ({ q, a }))
		setTalk((t) => [...t, { id, q, a: '', state: 'waiting' }])
		setText('')
		try {
			const a = await askGemini({ key, question: q, past, table: snapshot(g, { me, canControl }), signal: c.signal, onText: (a) => change(id, { a }) })
			change(id, { a, state: 'done' })
		} catch (e) {
			const code = e instanceof AskError ? e.code : 'failed'
			change(id, { state: 'failed', why: MESSAGES[code] })
			if (code === 'bad-key') {
				setKeyNote(MESSAGES[code])
				setEditKey(true)
			}
			setText((t) => t || q)
		}
	}
	const clear = () => {
		ctrl.current?.abort()
		setTalk([])
	}
	const useKey = (k: string) => {
		setKeyNote(saveKey(k) ? '' : 'This browser won’t store the key, so you’ll need it again next time.')
		setKey(k)
		setEditKey(!k)
	}

	if (!show) return null
	const setup = !key || editKey
	return createPortal(
		<div className="ask-back" role="dialog" aria-modal="true" aria-label="Ask" onClick={close}>
			<AskSheet>
				<header className="ask-head">
					<button className="ask-close" onClick={close}>
						Close
					</button>
					{!setup && talk.length > 0 && (
						<button onClick={clear}>
							Clear
						</button>
					)}
					{key && (
						<button
							onClick={() => {
								setKeyNote('')
								setEditKey(!editKey)
							}}
						>
							{editKey ? 'Back' : 'Key'}
						</button>
					)}
				</header>
				{setup ? (
					<KeyForm current={key} note={keyNote} use={useKey} />
				) : (
					<>
						<div className="ask-talk" ref={list}>
							{keyNote && <p className="sub">{keyNote}</p>}
							{!talk.length && (
								<>
									<p>Ask about the table, a card or a choice. Google’s Gemini sees what you can see, not facedown cards or what’s coming in a deck. It can be wrong, and it can’t make moves.</p>
									<div className="ask-starters">
										{STARTERS.map((s) => (
											<button key={s} onClick={() => send(s)}>
												{s}
											</button>
										))}
									</div>
								</>
							)}
							{talk.map((e) => (
								<div key={e.id} className="ask-turn">
									<p className="ask-q">{e.q}</p>
									{e.a && <p className="ask-a selectable">{e.a}</p>}
									{e.state === 'waiting' && <p className="sub">{e.a ? 'Writing…' : 'Looking at the table…'}</p>}
									{e.why && (
										<p className="ask-why" role="alert">
											{e.why}
										</p>
									)}
								</div>
							))}
						</div>
						<form
							className="ask-form"
							onSubmit={(e) => {
								e.preventDefault()
								send(text)
							}}
						>
							{busy ? (
								<button type="button" onClick={() => ctrl.current?.abort()}>
									Cancel
								</button>
							) : (
								<button className="primary" disabled={!text.trim()}>
									Ask
								</button>
							)}
							<textarea
								value={text}
								rows={1}
								maxLength={1000}
								enterKeyHint="send"
								aria-label="Your question"
								placeholder={talk.length ? 'Ask a follow-up…' : 'Ask a question…'}
								onChange={(e) => setText(e.target.value)}
								onKeyDown={(e) => {
									if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
									e.preventDefault()
									send(text)
								}}
							/>
						</form>
					</>
				)}
			</AskSheet>
		</div>,
		document.body,
	)
}

/** The window itself, kept in the part of the screen the phone's keyboard leaves free (iOS lays the keyboard over the page). */
function AskSheet({ children }: { children: React.ReactNode }) {
	const ref = useRef<HTMLDivElement>(null)
	useEffect(() => {
		const v = window.visualViewport
		if (!v) return
		const fit = () => {
			const el = ref.current
			if (!el) return
			const keys = v.scale < 1.05 && window.innerHeight - v.height > 100
			el.classList.toggle('typing', keys)
			el.style.height = keys ? `${v.height}px` : ''
			el.style.marginTop = keys ? `${v.offsetTop}px` : ''
		}
		fit()
		v.addEventListener('resize', fit)
		v.addEventListener('scroll', fit)
		return () => {
			v.removeEventListener('resize', fit)
			v.removeEventListener('scroll', fit)
		}
	}, [])
	return (
		<div ref={ref} className="ask-win" onClick={(e) => e.stopPropagation()}>
			{children}
		</div>
	)
}

function KeyForm({ current, note, use }: { current: string; note: string; use: (key: string) => void }) {
	const [k, setK] = useState('')
	const other = otherKey()
	return (
		<form
			className="ask-key"
			onSubmit={(e) => {
				e.preventDefault()
				if (k.trim()) use(k.trim())
			}}
		>
			<h3>{current ? 'Your Gemini key' : 'Add a free Gemini key'}</h3>
			{note && (
				<p className="ask-why" role="alert">
					{note}
				</p>
			)}
			<p>
				Get one at{' '}
				<a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">
					aistudio.google.com/apikey
				</a>
				, then paste it here.
			</p>
			{other && other.key !== current && (
				<button type="button" className="ask-btn" onClick={() => use(other.key)}>
					Use my {other.from} key
				</button>
			)}
			<input type="password" autoComplete="off" autoCapitalize="off" spellCheck={false} aria-label="Gemini API key" placeholder={current ? 'Paste a new key' : 'Paste your key'} value={k} onChange={(e) => setK(e.target.value)} />
			<div className="ask-keys">
				<button className="primary" disabled={!k.trim()}>
					Save key
				</button>
				{current && (
					<button type="button" onClick={() => use('')}>
						Remove key
					</button>
				)}
			</div>
			<p className="sub">Your questions and what’s on the table go to Google. On the free tier, Google may use them to improve its products. The key stays in this browser and is sent only to Google.</p>
		</form>
	)
}
