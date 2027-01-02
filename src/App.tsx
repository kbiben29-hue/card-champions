import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { apply, newGame, type Game, type Intent, type PlayerSetup, type Setup } from './engine/engine'
import { AskGemini } from './ui/AskGemini'
import { Board } from './ui/Board'
import { Home, JoinScreen, Learn, NewGame, type SetupResult } from './ui/Screens'
import { chapterOf, markDone, practiceGame, savePlace, type Chapter } from './ui/chapters'
import { setCoach } from './ui/coach'
import { FIRST_GAME } from './ui/firstGame'
import { hostGame, joinGame, newGameCode, type Conn, type Host } from './net/transport'
import { JoinQr } from './ui/Qr'
import { FxDemo } from './ui/fx'
import { clearJoinFromUrl, isGuestMsg, isHostMsg, joinCodeFromUrl, joinLink, type HostMsg } from './net/online'

/** Phones (touch, short side under 600px) get the compact "pocket" table; iPads and computers the full one. */
const isPhone = () => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches && Math.min(window.innerWidth, window.innerHeight) < 600
const SAVE = 'champions.save.v1'
/** The tutorial's practice game: its own save, so a lesson never touches the game in progress. */
const LESSON_SAVE = 'champions.lesson.v1'

interface Session {
	history: Game[]
	online?: { role: 'host' | 'guest'; code: string; seat: number }
	hotseat: boolean
	/** A lesson: the chapter's key (chapters.ts). */
	chapter?: string
}

function loadSave(key = SAVE): Session | null {
	try {
		const raw = localStorage.getItem(key)
		return raw ? (JSON.parse(raw) as Session) : null
	} catch {
		return null
	}
}
function writeSave(s: Session) {
	try {
		localStorage.setItem(s.chapter ? LESSON_SAVE : SAVE, JSON.stringify({ ...s, history: s.history.slice(-12) }))
	} catch {
		/* storage full: keep playing */
	}
}

/** The table is a fixed-width stage (1440, or 960 on phones) scaled to fill the safe area; its height follows the screen's shape. */
function useFit(wrap: RefObject<HTMLDivElement | null>, active: boolean) {
	const [fit, setFit] = useState({ scale: 1, left: 0, top: 0, w: 1440, h: 900, phone: false, portrait: false })
	useLayoutEffect(() => {
		const f = () => {
			const r = wrap.current?.getBoundingClientRect()
			const vw = r?.width || window.innerWidth
			const vh = r?.height || window.innerHeight
			const phone = isPhone()
			// upright screens get a narrower, taller page; sideways ones the wide table
			const portrait = vh > vw * 1.05
			const w = portrait ? (phone ? 640 : 1080) : phone ? 960 : 1440
			const h = Math.round(Math.min(portrait ? 2400 : phone ? 1100 : 2000, Math.max(portrait ? 900 : phone ? 430 : 800, (w * vh) / vw)))
			const scale = Math.min(vw / w, vh / h)
			setFit({ scale, left: (vw - w * scale) / 2, top: (vh - h * scale) / 2, w, h, phone, portrait })
		}
		f()
		const t = setTimeout(f, 300)
		window.addEventListener('resize', f)
		window.addEventListener('orientationchange', f)
		return () => (clearTimeout(t), window.removeEventListener('resize', f), window.removeEventListener('orientationchange', f))
	}, [active, wrap])
	return fit
}

/** Who should be looking at the device: whoever must answer, else whoever's turn it is. */
const actor = (g: Game) => (g.queue[0] ? g.queue[0].who : g.active)

export default function App() {
	if (typeof location !== 'undefined' && location.search.includes('fxdemo')) return <FxDemo />
	return <TheApp />
}

function TheApp() {
	const [session, setSession] = useState<Session | null>(null)
	const [screen, setScreen] = useState<{ k: 'home' } | { k: 'learn' } | { k: 'new'; host?: boolean; guide?: boolean } | { k: 'join'; code?: string } | { k: 'lobby' }>(() => {
		const j = joinCodeFromUrl()
		return j ? { k: 'join', code: j } : { k: 'home' }
	})
	const [viewer, setViewer] = useState(0)
	const [cover, setCover] = useState<number | null>(null)
	const [lobby, setLobby] = useState<{ code: string; status: string; role: 'host' | 'guest'; error?: string } | null>(null)
	const hostRef = useRef<Host | null>(null)
	const connRef = useRef<Conn | null>(null)
	const pendingSetup = useRef<Setup | null>(null)
	const wrapRef = useRef<HTMLDivElement>(null)
	const fit = useFit(wrapRef, !!session)
	const g = session?.history[session.history.length - 1] ?? null
	// the Ask window: which team has it open (null = closed), so it closes when the device changes hands in 1 v 1
	const [askArea, setAskArea] = useState<number | null>(null)

	// keep the last game when you go back to the menu or close the page, so Continue can pick it up
	useEffect(() => {
		if (session) writeSave(session)
	}, [session])

	// hot-seat: follow whoever has to act; cover the screen when it changes hands in a competitive game
	const lastActor = useRef<number | null>(null)
	useEffect(() => {
		if (!g || session?.online) return
		const a = actor(g)
		if (a === lastActor.current) return
		const prev = lastActor.current
		lastActor.current = a
		setViewer(a)
		if (g.mode === 'pvp' && prev !== null && g.players[prev]?.area !== g.players[a]?.area) {
			setCover(a)
			setAskArea(null)
		}
	}, [g, session?.online])

	const dispatch = useCallback(
		(it: Intent): string | null => {
			if (!session || !g) return 'no game'
			if (session.online?.role === 'guest') {
				try {
					apply(g, it) // check locally first
				} catch (e) {
					return (e as Error).message
				}
				connRef.current?.send({ type: 'intent', intent: it })
				return null
			}
			try {
				const n = apply(g, it)
				setSession({ ...session, history: [...session.history.slice(-30), n] })
				if (session.online?.role === 'host') connRef.current?.send({ type: 'state', state: n } satisfies HostMsg)
				return null
			} catch (e) {
				return (e as Error).message
			}
		},
		[session, g],
	)

	// host: apply the guest's intents
	const sessionRef = useRef(session)
	sessionRef.current = session
	const hostApply = (it: Intent) => {
		const s = sessionRef.current
		if (!s) return
		const cur = s.history[s.history.length - 1]
		try {
			const n = apply(cur, it)
			const ns = { ...s, history: [...s.history.slice(-30), n] }
			sessionRef.current = ns
			setSession(ns)
			connRef.current?.send({ type: 'state', state: n } satisfies HostMsg)
		} catch (e) {
			connRef.current?.send({ type: 'error', message: (e as Error).message } satisfies HostMsg)
		}
	}

	const closeNet = () => {
		connRef.current?.close()
		connRef.current = null
		hostRef.current?.destroy()
		hostRef.current = null
	}

	const openHost = async (code: string, setup: Setup | null) => {
		setLobby({ code, status: 'Opening the game…', role: 'host' })
		setScreen({ k: 'lobby' })
		try {
			const h = await hostGame(code)
			hostRef.current = h
			setLobby({ code, status: 'Waiting for your friend to join…', role: 'host' })
			h.onConnection((c) => {
				connRef.current = c
				c.onMessage((m) => {
					if (!isGuestMsg(m)) return
					if (m.type === 'hello') {
						const cur = sessionRef.current
						if (cur?.online?.role === 'host') {
							c.send({ type: 'start', state: cur.history[cur.history.length - 1], seat: 1 } satisfies HostMsg)
							return
						}
						const st = setup ?? pendingSetup.current
						if (!st) return
						const guest: PlayerSetup = { ...m.player, area: st.mode === 'pvp' ? 1 : 0, name: st.mode === 'pvp' ? 'Resistance' : m.player.name === st.players[0].name ? 'Friend' : m.player.name }
						const full: Setup = { ...st, players: [st.players[0], guest] }
						const game = newGame(full)
						const ns: Session = { history: [game], online: { role: 'host', code, seat: 0 }, hotseat: false }
						sessionRef.current = ns
						setSession(ns)
						setViewer(0)
						setLobby(null)
						c.send({ type: 'start', state: game, seat: 1 } satisfies HostMsg)
					}
					if (m.type === 'intent') hostApply(m.intent)
				})
				c.onClose(() => setLobby((l) => l))
			})
			h.onError((e) => setLobby((l) => (l ? { ...l, error: e } : l)))
		} catch (e) {
			setLobby({ code, status: '', role: 'host', error: (e as Error).message })
		}
	}

	const openGuest = async (code: string, player: PlayerSetup) => {
		setLobby({ code, status: 'Connecting…', role: 'guest' })
		setScreen({ k: 'lobby' })
		try {
			const c = await joinGame(code)
			connRef.current = c
			setLobby({ code, status: 'Connected — waiting for the game to start…', role: 'guest' })
			c.onMessage((m) => {
				if (!isHostMsg(m)) return
				if (m.type === 'start') {
					clearJoinFromUrl()
					setSession({ history: [m.state], online: { role: 'guest', code, seat: m.seat }, hotseat: false })
					setViewer(m.seat)
					setLobby(null)
				}
				if (m.type === 'state') setSession((s) => (s ? { ...s, history: [...s.history.slice(-5), m.state] } : s))
			})
			c.send({ type: 'hello', player })
		} catch (e) {
			setLobby({ code, status: '', role: 'guest', error: (e as Error).message })
		}
	}

	const start = (r: SetupResult) => {
		if (r.online === 'host') {
			pendingSetup.current = r.setup
			void openHost(newGameCode(), r.setup)
			return
		}
		const game = newGame(r.setup)
		lastActor.current = null
		setSession({ history: [game], hotseat: true })
		setViewer(0)
	}

	const startChapter = (c: Chapter) => {
		lastActor.current = null
		savePlace(c.steps, 0)
		setSession({ history: [practiceGame(c)], hotseat: true, chapter: c.key })
		setViewer(0)
	}

	const saved0 = !session ? loadSave() : null
	// a finished game (won or lost) isn't something to continue
	const saved = saved0 && saved0.history[saved0.history.length - 1]?.phase !== 'over' ? saved0 : null

	if (!session || !g) {
		if (screen.k === 'lobby' && lobby)
			return (
				<div className="screen setup">
					<div className="panel lobby">
						<h2>{lobby.role === 'host' ? 'Invite a friend' : 'Joining your friend'}</h2>
						{lobby.role === 'host' && (
							<>
								<p>
									Game code: <b className="code">{lobby.code}</b>
								</p>
								<div className="nearby">
									<JoinQr text={joinLink(lobby.code)} />
									<p className="sub">Sitting together? Your friend points their phone's camera at this code, or you AirDrop the link.</p>
								</div>
								{typeof navigator !== 'undefined' && 'share' in navigator && (
									<button className="primary" onClick={() => void navigator.share({ title: 'Marvel Champions', text: `Join my Marvel Champions game (code ${lobby.code})`, url: joinLink(lobby.code) }).catch(() => {})}>
										Share the link (AirDrop, Messages…)
									</button>
								)}
								<p>
									Or send this link: <input readOnly value={joinLink(lobby.code)} onFocus={(e) => e.target.select()} />
								</p>
								<button onClick={() => navigator.clipboard?.writeText(joinLink(lobby.code))}>Copy the link</button>
							</>
						)}
						<p>{lobby.status}</p>
						{lobby.error && <p className="warn">{lobby.error}</p>}
						<button onClick={() => (closeNet(), setLobby(null), setScreen({ k: 'home' }))}>Cancel</button>
					</div>
				</div>
			)
		if (screen.k === 'learn') {
			const l = loadSave(LESSON_SAVE)
			const c = l && l.history[l.history.length - 1]?.phase !== 'over' ? chapterOf(l.chapter) : undefined
			return <Learn onBack={() => setScreen({ k: 'home' })} onStart={startChapter} onFirstGame={() => setScreen({ k: 'new', guide: true })} going={c} onGoOn={() => ((lastActor.current = null), setSession(l))} />
		}
		if (screen.k === 'new') return (
				<NewGame
					onStart={(r) => {
						if (screen.guide) {
							markDone(FIRST_GAME)
							setCoach(true) // the first real game comes with the coach
						}
						start(r)
					}}
					onBack={() => setScreen({ k: screen.guide ? 'learn' : 'home' })}
					hostOnline={screen.host}
					guide={screen.guide}
					replaces={!!saved}
				/>
			)
		if (screen.k === 'join')
			return screen.code ? (
				<NewGame onStart={() => {}} onBack={() => setScreen({ k: 'home' })} onGuest={(p) => openGuest(screen.code!, { ...p, name: 'Friend' })} />
			) : (
				<JoinScreen onBack={() => setScreen({ k: 'home' })} onJoin={(code) => setScreen({ k: 'join', code })} onHost={() => setScreen({ k: 'new', host: true })} />
			)
		return (
			<Home
				onNew={() => setScreen({ k: 'new' })}
				onJoin={() => setScreen({ k: 'join' })}
				onLearn={() => setScreen({ k: 'learn' })}
				onResume={
					saved
						? () => {
								if (saved.online?.role === 'host') {
									setSession(saved)
									setViewer(saved.online.seat)
									void openHost(saved.online.code, null)
									setScreen({ k: 'home' })
									return
								}
								lastActor.current = null
								setSession(saved)
							}
						: undefined
				}
				resumeLabel={saved ? `Continue (round ${saved.history[saved.history.length - 1]?.round ?? 1})` : undefined}
			/>
		)
	}

	const seat = session.online?.seat
	const canControl = (p: number) => (seat === undefined ? true : p === seat)
	const me = seat ?? viewer
	const area = g.players[me].area
	const ask = g.areas.map((a) => <AskGemini key={a.id} show={askArea === a.id && area === a.id && cover === null} close={() => setAskArea(null)} g={g} me={me} canControl={canControl} />)
	const consoleLayout = g.mode === 'pvp' && !fit.phone && !fit.portrait
	const board = (
		<Board
			key={session.chapter ?? 'game'}
			g={g}
			chapter={chapterOf(session.chapter)}
			onChapter={startChapter}
			onFirstGame={() => (setSession(null), setScreen({ k: 'new', guide: true }))}
			viewer={me}
			setViewer={(p) => (seat === undefined ? setViewer(p) : undefined)}
			layout={consoleLayout ? 'console' : 'table'}
			dispatch={dispatch}
			canControl={canControl}
			onAsk={() => setAskArea(area)}
			onMenu={() => {
				setAskArea(null)
				if (session.online) closeNet()
				setSession(null)
				setScreen({ k: 'home' })
			}}
			onUndo={!session.online && session.history.length > 1 ? () => setSession({ ...session, history: session.history.slice(0, -1) }) : undefined}
			netBadge={session.online ? <span className="net">Online · {session.online.code}</span> : undefined}
			tall={!fit.phone && fit.h >= 960}
		/>
	)
	const handoff = cover !== null && (
		<div className="handoff" onClick={() => setCover(null)}>
			<div>
				<h2>Pass the device to {g.players[cover].name}</h2>
				<p>Tap when you're ready — your hand is hidden until then.</p>
			</div>
		</div>
	)
	// the tabletop is a normal responsive page (like Earthborne Rangers); the 1 v 1 console is a scaled stage
	if (!consoleLayout)
		return (
			<div className="tt-wrap" ref={wrapRef}>
				{board}
				{handoff}
				{ask}
			</div>
		)
	return (
		<div className="stage-wrap" ref={wrapRef}>
			<div className="stage" style={{ width: fit.w, height: fit.h, transform: `translate(${fit.left}px, ${fit.top}px) scale(${fit.scale})` }}>
				{board}
				{handoff}
			</div>
			{ask}
		</div>
	)
}
