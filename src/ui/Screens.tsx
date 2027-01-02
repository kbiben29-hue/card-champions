// Home and the new-game wizard:
//   1. How to play  (solo · two-handed solo · co-op · 1v1)
//   2. Heroes       (hero, then deck: box deck / starter deck / MarvelCDB)
//   3. Villain      (by expansion or all villains; 1v1: the two leaders)
//   4. Ready        (difficulty, modular sets, summary → start)
import { useMemo, useState } from 'react'
import { ASPECT_NAME, ASPECTS, card, heroes, modularSets, PACKS, packInfo, pictureOf, scenarioPicture, scenarios, setInfo, type Scenario } from '../data/data'
import { deckCodes, deckSize, fromMarvelCdb, packAspect, PRECONS, preconDeck, type DeckList } from '../engine/decks'
import type { PlayerSetup, Setup } from '../engine/engine'
import { CardImg } from './Card'
import { chapterNo, CHAPTERS, chaptersDone, type Chapter } from './chapters'
import { FIRST_GAME, FIRST_GAME_STEPS, FIRST_HEROES, FIRST_VILLAINS } from './firstGame'
import { RULES } from './rules'
import { GameGuide } from './spotlight'

export type Mode = 'solo' | 'two' | 'coop' | 'pvp'

const COLL = 'champions.collection'
export function loadCollection(): Set<string> | null {
	try {
		const v = localStorage.getItem(COLL)
		return v ? new Set(JSON.parse(v) as string[]) : null
	} catch {
		return null
	}
}
function saveCollection(s: Set<string> | null) {
	try {
		if (s) localStorage.setItem(COLL, JSON.stringify([...s]))
		else localStorage.removeItem(COLL)
	} catch {}
}

export function Home({ onNew, onResume, resumeLabel, onJoin, onLearn }: { onLearn: () => void; onNew: () => void; onResume?: () => void; resumeLabel?: string; onJoin: () => void }) {
	return (
		<div className="screen home">
			<div className="logo">
				<span className="logo-a">MARVEL</span>
				<span className="logo-b">CHAMPIONS</span>
				<small>an unofficial table for Marvel Champions: The Card Game</small>
			</div>
			<div className="home-buttons">
				{onResume && (
					<button className="mode-card resume" onClick={onResume}>
						<span className="faces n1">
							<Face code="01019a" />
						</span>
						<b>{resumeLabel ?? 'Continue'}</b>
						<span>Pick up where you left off.</span>
					</button>
				)}
				<button className="mode-card solo" onClick={onNew}>
					<span className="faces n3">
						<Face code="01001a" />
						<Face code="01010a" />
						<Face code="01040a" />
					</span>
					<b>New game</b>
					<span>Solo, two-handed, co-op against the villain — or 1 v 1.</span>
				</button>
				<button className="mode-card learn" onClick={onLearn}>
					<span className="faces n1">
						<Face code="01001a" />
					</span>
					<b>Learn to play</b>
					<span>Never played? Learn by doing, one small step at a time, with Spider-Man.</span>
				</button>
				<button className="mode-card join" onClick={onJoin}>
					<span className="faces n2">
						<Face code="03001a" />
						<Face code="01029a" />
					</span>
					<b>Play with a friend</b>
					<span>Host a game (with a code and QR code for your friend), or join theirs.</span>
				</button>
			</div>
			<p className="fine">Card data and pictures from MarvelCDB. Fan project — not affiliated with Fantasy Flight Games or Marvel.</p>
		</div>
	)
}

/** The tutorial's chapters. */
export function Learn({ onBack, onStart, onFirstGame, going, onGoOn }: { onFirstGame: () => void; onBack: () => void; onStart: (c: Chapter) => void; /** The chapter whose practice game is saved. */ going?: Chapter; onGoOn: () => void }) {
	const done = chaptersDone()
	return (
		<div className="screen home learn-screen">
			<h2>Learn to play</h2>
			<div className="home-buttons">
				{going && (
					<button className="mode-card resume" onClick={onGoOn}>
						<span className="faces n1">
							<Face code={going.face} />
						</span>
						<b>Go on</b>
						<span>
							Chapter {chapterNo(going)}, {going.title}: back to where you were.
						</span>
					</button>
				)}
				{CHAPTERS.map((c) => (
					<button key={c.key} className="mode-card learn" onClick={() => onStart(c)}>
						<span className="faces n1">
							<Face code={c.face} />
						</span>
						<b>
							{chapterNo(c)}. {c.title}
							{done.includes(c.key) ? ' ✓' : ''}
						</b>
						<span>
							{c.about}
							{c.key === going?.key ? ' Starts again from the beginning.' : ''}
						</span>
					</button>
				))}
				<button className="mode-card learn" onClick={onFirstGame}>
					<span className="faces n1">
						<Face code={FIRST_GAME.face} />
					</span>
					<b>
						{CHAPTERS.length + 1}. {FIRST_GAME.title}
						{done.includes(FIRST_GAME.key) ? ' ✓' : ''}
					</b>
					<span>{FIRST_GAME.about}</span>
				</button>
			</div>
			<p className="fine">Practice games have their own save, so a game you are playing stays safe.</p>
			<button onClick={onBack}>Back</button>
		</div>
	)
}

// ───────── the wizard ─────────

type DeckKind = 'pre' | 'cdb'
interface Seat {
	name: string
	hero: string
	kind: DeckKind
	aspect: string
	cdb: DeckList | null
	cdbText: string
	cdbMsg?: string
}

const DEF_HEROES = ['spider_man', 'captain_marvel', 'she_hulk', 'iron_man']

export interface SetupResult {
	setup: Setup
	online?: 'host'
}

const MODES: { id: Mode; title: string; text: string; faces: string[] }[] = [
	{ id: 'solo', title: 'Solo', text: 'One hero against the villain.', faces: ['01001a'] },
	{ id: 'two', title: 'Two-handed solo', text: 'You play two heroes side by side.', faces: ['01010a', '01019a'] },
	{ id: 'coop', title: 'Co-op', text: '2–4 players: pass this device around, or play online with a friend.', faces: ['01040a', '03001a', '06001a'] },
	{ id: 'pvp', title: '1 v 1', text: 'Civil War competitive: Registration vs Resistance, each racing to beat the other’s leader.', faces: ['01029a', '03001a'] },
]

/** A hero's portrait cut from the art on their card. */
export function Face({ code, className = '' }: { code: string; className?: string }) {
	return (
		<span className={`face ${className}`}>
			<CardImg code={code} />
		</span>
	)
}

export function NewGame({
	onStart,
	onBack,
	guestMode,
	onGuest,
	hostOnline,
	guide,
	replaces,
}: {
	onStart: (r: SetupResult) => void
	onBack: () => void
	guestMode?: Mode
	onGuest?: (p: PlayerSetup) => void
	hostOnline?: boolean
	/** The tutorial's guided New game (firstGame.ts). */
	guide?: boolean
	/** A game is saved that this one takes the place of. */
	replaces?: boolean
}) {
	const guest = !!onGuest
	const [step, setStep] = useState(guest ? 1 : 0)
	const [mode, setMode] = useState<Mode>(guestMode ?? (hostOnline ? 'coop' : 'solo'))
	const [online, setOnline] = useState(!!hostOnline)
	const [count, setCount] = useState(2)
	const [coll, setColl] = useState<Set<string> | null>(() => loadCollection())
	const [showColl, setShowColl] = useState(false)
	const [seats, setSeats] = useState<Seat[]>(() =>
		[0, 1, 2, 3].map((k) => {
			const hero = DEF_HEROES[(k + (onGuest ? 1 : 0)) % 4]
			return { name: `Player ${k + 1}`, hero, kind: 'pre' as DeckKind, aspect: packAspect(hero), cdb: null, cdbText: '' }
		}),
	)
	const [editing, setEditing] = useState(0)
	const allScs = useMemo(() => scenarios(), [])
	const [scenario, setScenario] = useState('rhino')
	const [regLeader, setRegLeader] = useState('iron_man_leader')
	const [resLeader, setResLeader] = useState('captain_america_leader')
	const [modular, setModular] = useState<string[] | null>(null)
	const [expert, setExpert] = useState(false)
	const [gk, setGk] = useState(guide ? 0 : FIRST_GAME_STEPS.length)
	const guiding = gk < FIRST_GAME_STEPS.length
	const [pickedHero, setPickedHero] = useState(false)
	const [pickedVillain, setPickedVillain] = useState(false)
	const owned = (pack: string) => !coll || coll.has(pack)

	const nSeats = guest ? 1 : mode === 'solo' ? 1 : mode === 'two' ? 2 : mode === 'pvp' ? (online ? 1 : 2) : online ? 1 : count
	const shown = seats.slice(0, nSeats)
	const upd = (k: number, f: Partial<Seat>) => setSeats((s) => s.map((x, i) => (i === k ? { ...x, ...f } : x)))
	const deckOf = (s: Seat): DeckList => (s.kind === 'cdb' && s.cdb ? s.cdb : preconDeck(s.hero))
	const sc: Scenario = allScs.find((s) => s.id === scenario) ?? allScs[0]
	const mods = modular ?? sc.modular.slice(0, Math.max(1, sc.modularCount))

	const steps = guest ? ['Your deck'] : ['How to play', 'Decks', mode === 'pvp' ? 'Leaders' : 'Villain', 'Ready']
	const seatName = (k: number) => (mode === 'pvp' ? (k === 0 ? 'Registration' : 'Resistance') : mode === 'two' ? `Hero ${k + 1}` : seats[k].name)

	const start = () => {
		const players: PlayerSetup[] = shown.map((s, i) => ({ name: mode === 'pvp' ? seatName(i) : mode === 'two' ? card(heroes().find((h) => h.set === s.hero)!.code).n : s.name || `Player ${i + 1}`, hero: s.hero, deck: deckCodes(deckOf(s)), area: mode === 'pvp' ? i : 0 }))
		if (onGuest) return onGuest(players[0])
		const seed = (Date.now() ^ (Math.random() * 1e9)) | 0
		if (mode === 'pvp') {
			const sReg = allScs.find((s) => s.id === regLeader)!
			const sRes = allScs.find((s) => s.id === resLeader)!
			return onStart({
				setup: {
					mode: 'pvp',
					seed,
					players,
					areas: [
						{ scenario: sRes.id, modular: sRes.modular.slice(0, 2), expert },
						{ scenario: sReg.id, modular: sReg.modular.slice(0, 2), expert },
					],
				},
				online: online ? 'host' : undefined,
			})
		}
		onStart({ setup: { mode: 'coop', seed, players, areas: [{ scenario: sc.id, modular: mods, expert }] }, online: online ? 'host' : undefined })
	}

	const last = steps.length - 1
	const next = () => (step >= last ? start() : setStep(step + 1))
	const back = () => (step === 0 || (guest && step === 1) ? onBack() : setStep(step - 1))

	return (
		<div className={`screen wizard ${guide ? 'guided' : ''}`}>
			<div className="wiz-head">
				<button onClick={back}>← {step > 0 && !guest ? 'Back' : guide ? 'Lessons' : 'Home'}</button>
				<div className="wiz-steps">
					{steps.map((s, k) => {
						const idx = guest ? 1 : k
						return (
							<button key={s} className={`wiz-step ${idx === step ? 'on' : ''} ${idx < step ? 'done' : ''}`} disabled={idx > step} onClick={() => setStep(idx)}>
								<span>{k + 1}</span> <em className="wiz-step-name">{s}</em>
							</button>
						)
					})}
				</div>
				<button className="coll-btn" onClick={() => setShowColl(true)}>
					{coll ? `My packs (${coll.size})` : 'My packs: all'}
				</button>
			</div>

			<div className="wiz-body">
				{step === 0 && (
					<>
						<h2>{hostOnline ? 'Host a game: co-op or 1 v 1?' : 'How do you want to play?'}</h2>
						{hostOnline && <p className="sub">Pick the mode, then your hero and the villain. At the end you get a game code and a QR code for your friend.</p>}
						<div className="mode-grid">
							{MODES.filter((m) => !hostOnline || m.id === 'coop' || m.id === 'pvp').map((m) => (
								<button key={m.id} className={`mode-card m-${m.id} ${mode === m.id ? 'picked' : ''}`} onClick={() => setMode(m.id)}>
									<span className={`faces n${m.faces.length}`}>
										{m.faces.map((f, k) => (
											<Face key={f} code={f} className={m.id === 'pvp' && k === 1 ? 'vs' : ''} />
										))}
										{m.id === 'pvp' && <em className="vs-burst">VS</em>}
									</span>
									<b>{m.title}</b>
									<span>{m.text}</span>
								</button>
							))}
						</div>
						{(mode === 'coop' || mode === 'pvp') && (
							<div className="panel opts-row">
								<div className="seg">
									<button className={!online ? 'on' : ''} onClick={() => setOnline(false)}>
										On this device
									</button>
									<button className={online ? 'on' : ''} onClick={() => setOnline(true)}>
										Online with a friend
									</button>
								</div>
								{mode === 'coop' && !online && (
									<div className="seg">
										Players:
										{[2, 3, 4].map((n) => (
											<button key={n} className={count === n ? 'on' : ''} onClick={() => setCount(n)}>
												{n}
											</button>
										))}
									</div>
								)}
								{online && <small>You pick your own hero and {mode === 'pvp' ? 'the leaders' : 'the villain'}; your friend picks their hero when they join.</small>}
							</div>
						)}
						<details className="manual-guide">
							<summary>New to Marvel Champions? How a game goes</summary>
							{(mode === 'pvp' ? ['pvp', 'round', 'turn', 'villainPhase'] : ['round', 'turn', 'pay', 'forms', 'villainPhase', 'stage']).map((k) => (
								<div key={k} className="ref-rule">
									<b>{RULES[k].title}</b>
									<p>{RULES[k].text}</p>
								</div>
							))}
						</details>
					</>
				)}

				{step === 1 && (
					<>
						<h2>{guest ? 'Choose your deck' : nSeats > 1 ? 'Choose a deck for each hero' : 'Choose your deck'}</h2>
						{nSeats > 1 && (
							<div className="seat-tabs">
								{shown.map((s, k) => (
									<button key={k} className={editing === k ? 'on' : ''} onClick={() => setEditing(k)}>
										<CardImg code={pictureOf(heroes().find((h) => h.set === s.hero)!.code, heroes().find((h) => h.set === s.hero)!.alter)} className="tab-img" />
										<span>
											<small>{seatName(k)}</small>
											<b>{heroes().find((h) => h.set === s.hero)!.name}</b>
										</span>
									</button>
								))}
							</div>
						)}
						{(() => {
							const k = Math.min(editing, nSeats - 1)
							const s = seats[k]
							const pick = (set: string) => {
								setPickedHero(true)
								upd(k, { kind: 'pre', hero: set, aspect: packAspect(set), cdb: null })
							}
							return (
								<div className="seat-editor2">
									{guide && (
										<div className="first-picks">
											{Object.keys(FIRST_HEROES).map((set) => (
												<DeckTile key={set} set={set} on={s.hero === set} owned={owned} onPick={pick} />
											))}
										</div>
									)}
									{mode === 'coop' && !online && (
										<div className="row">
											<label>
												Name <input className="seat-name" value={s.name} onChange={(e) => upd(k, { name: e.target.value })} aria-label="Player name" />
											</label>
										</div>
									)}
									<div className="seg wide">
										<button className={s.kind === 'pre' ? 'on' : ''} onClick={() => upd(k, { kind: 'pre' })}>
											Premade decks
										</button>
										<button className={s.kind === 'cdb' ? 'on' : ''} onClick={() => upd(k, { kind: 'cdb' })}>
											Upload from MarvelCDB
										</button>
									</div>
									{s.kind === 'pre' ? (
										<DeckGallery value={s.hero} owned={owned} onPick={pick} />
									) : (
										<CdbImport seat={s} onChange={(f) => upd(k, f)} onLoaded={(dl) => (setPickedHero(true), upd(k, { cdb: dl, hero: dl.hero, aspect: dl.aspect }))} />
									)}
									<div className="chosen">
										<CardImg code={pictureOf(heroes().find((x) => x.set === s.hero)!.code, heroes().find((x) => x.set === s.hero)!.alter)} className="sum-img" />
										<span>
											<b>{deckOf(s).name}</b>
											<br />
											<small>{deckSize(deckOf(s))} cards</small>
										</span>
										<DeckPeek d={deckOf(s)} />
									</div>
								</div>
							)
						})()}
					</>
				)}

				{step === 2 && mode !== 'pvp' && (
					<VillainPicker
						scs={allScs}
						value={scenario}
						owned={owned}
						first={guide}
						onPick={(id) => {
							setPickedVillain(true)
							setScenario(id)
							setModular(null)
						}}
					/>
				)}
				{step === 2 && mode === 'pvp' && (
					<>
						<h2>Choose the leaders</h2>
						<p className="sub">Each team picks its leader. You play against the other team’s leader, its main schemes and its encounter deck — first team to beat the enemy leader wins.</p>
						<div className="leaders">
							{(['registration', 'resistance'] as const).map((side) => (
								<div key={side} className={`panel leader-col ${side}`}>
									<h3>{side === 'registration' ? 'Registration' : 'Resistance'} leader</h3>
									<div className="leader-grid">
										{allScs
											.filter((s) => s.pvp === side)
											.map((s) => {
												const on = (side === 'registration' ? regLeader : resLeader) === s.id
												return (
													<button key={s.id} className={`villain-tile ${on ? 'picked' : ''}`} onClick={() => (side === 'registration' ? setRegLeader(s.id) : setResLeader(s.id))}>
														<CardImg code={scenarioPicture(s)} />
														<b>{s.villainName}</b>
													</button>
												)
											})}
									</div>
								</div>
							))}
						</div>
					</>
				)}

				{step === 3 && (
					<>
						<h2>Ready?</h2>
						<div className="ready-grid">
							<div className="panel">
								<h3>{mode === 'pvp' ? 'Teams' : 'Heroes'}</h3>
								{shown.map((s, k) => {
									const h = heroes().find((x) => x.set === s.hero)!
									return (
										<div key={k} className="sum-row">
											<CardImg code={pictureOf(h.code, h.alter)} className="sum-img" />
											<span>
												<b>{h.name}</b> <small>{seatName(k)}</small>
												<br />
												<small>
													{deckOf(s).name} · {deckSize(deckOf(s))} cards
												</small>
											</span>
										</div>
									)
								})}
								{online && <p className="sub">+ your friend’s hero (they choose it when they join)</p>}
							</div>
							<div className="panel">
								<h3>Difficulty</h3>
								<div className="seg difficulty">
									<button className={!expert ? 'on' : ''} onClick={() => setExpert(false)}>
										Standard
									</button>
									<button className={expert ? 'on' : ''} onClick={() => setExpert(true)}>
										Expert
									</button>
								</div>
								{mode !== 'pvp' && (
									<>
										<div className="sum-row">
											<CardImg code={scenarioPicture(sc)} className="sum-img" />
											<span>
												<b>{sc.villainName}</b> — {sc.name}
												<br />
												<small>{packInfo(sc.pack)?.name}</small>
											</span>
										</div>
										{sc.special && <p className="warn">{sc.special}</p>}
										<h3>Modular sets</h3>
										<div className="chips mods">
											{mods.map((m) => (
												<span className="chip" key={m}>
													{setInfo(m)?.name}
													<button className="x" aria-label="remove" onClick={() => setModular(mods.filter((x) => x !== m))}>
														×
													</button>
												</span>
											))}
										</div>
										<select value="" onChange={(e) => e.target.value && setModular([...mods, e.target.value])}>
											<option value="">+ add a modular set</option>
											{modularSets()
												.filter((m) => !mods.includes(m.code))
												.map((m) => (
													<option key={m.code} value={m.code}>
														{m.name}
													</option>
												))}
										</select>
									</>
								)}
							</div>
						</div>
					</>
				)}
			</div>

			<div className="wiz-foot">
				<button onClick={back}>Back</button>
				<span className="grow" />
				<button className="primary big" onClick={next} disabled={guiding && mode !== 'solo'}>
					{guest ? 'Join the game' : step < last ? 'Next →' : online ? 'Invite my friend' : 'Start the game'}
				</button>
			</div>

			{guiding && <GameGuide k={gk} setK={setGk} w={{ page: step, mode, hero: shown[0].hero, scenario: sc.id, mods, pickedHero, pickedVillain, replaces: !!replaces }} />}
			{showColl && (
				<Collection
					coll={coll}
					onChange={(c) => {
						setColl(c)
						saveCollection(c)
					}}
					onClose={() => setShowColl(false)}
				/>
			)}
		</div>
	)
}

function CdbImport({ seat, onChange, onLoaded }: { seat: Seat; onChange: (f: Partial<Seat>) => void; onLoaded: (d: DeckList) => void }) {
	const load = async () => {
		const t = seat.cdbText.trim()
		const m = t.match(/(decklist|deck)\/(?:view\/)?(\d+)/) ?? t.match(/^(\d+)$/)
		if (!m) return onChange({ cdbMsg: 'Paste a MarvelCDB deck link (marvelcdb.com/decklist/view/…) or just its number.' })
		const id = m[2] ?? m[1]
		const first = /\/deck\//.test(t) ? 'deck' : 'decklist'
		onChange({ cdbMsg: 'Loading…' })
		for (const kind of [first, first === 'deck' ? 'decklist' : 'deck']) {
			try {
				const r = await fetch(`https://marvelcdb.com/api/public/${kind}/${id}`)
				if (!r.ok) continue
				const d = fromMarvelCdb(await r.json())
				if (d) {
					onLoaded(d)
					return onChange({ cdbMsg: `Loaded “${d.name}” — ${deckSize(d)} cards.` })
				}
			} catch {
				/* try the other kind */
			}
		}
		onChange({ cdbMsg: 'Couldn’t load that deck. On MarvelCDB a deck must be published, or set to public sharing, to load here.' })
	}
	return (
		<div className="cdb">
			<p className="sub">Paste the link of any public deck on marvelcdb.com — the hero comes with it.</p>
			<div className="row">
				<input placeholder="marvelcdb.com/decklist/view/12345" value={seat.cdbText} onChange={(e) => onChange({ cdbText: e.target.value })} />
				<button className="primary" onClick={load}>
					Load
				</button>
			</div>
			{seat.cdbMsg && <small>{seat.cdbMsg}</small>}
		</div>
	)
}

function VillainPicker({ scs, value, onPick, owned, first }: { /** Show the good first villains on top. */ first?: boolean; scs: Scenario[]; value: string; onPick: (id: string) => void; owned: (p: string) => boolean }) {
	const packs = PACKS.filter((p) => scs.some((s) => s.pack === p.code))
	const [pack, setPack] = useState<string | null>(null)
	const [q, setQ] = useState('')
	const found = q ? scs.filter((s) => (s.villainName + ' ' + s.name).toLowerCase().includes(q.toLowerCase())) : null
	if (pack === null && !found)
		return (
			<>
				{first && (
					<>
						<h2>Choose a villain</h2>
						<div className="first-picks">
							{Object.entries(FIRST_VILLAINS).map(([id, f]) => {
								const s = scs.find((x) => x.id === id)!
								return (
									<button key={id} className={`deck-tile ${value === id ? 'picked' : ''} ${owned(s.pack) ? '' : 'unowned'}`} onClick={() => onPick(id)}>
										<CardImg code={scenarioPicture(s)} />
										<b>{s.villainName}</b>
										<small>{f.level}</small>
									</button>
								)
							})}
						</div>
					</>
				)}
				<h2>{first ? 'Or choose an expansion' : 'Choose an expansion'}</h2>
				<div className="filters">
					<input className="search" placeholder="…or search for a villain" value={q} onChange={(e) => setQ(e.target.value)} />
				</div>
				<div className="exp-grid">
					{packs.map((p) => {
						const list = scs.filter((s) => s.pack === p.code)
						const cur = list.some((s) => s.id === value)
						return (
							<button key={p.code} className={`exp-tile ${cur ? 'picked' : ''} ${owned(p.code) ? '' : 'unowned'}`} onClick={() => setPack(p.code)}>
								<CardImg code={pictureOf(...list.map(scenarioPicture))} />
								<b>{p.name}</b>
								<small className="count">
									{list.length} scenario{list.length > 1 ? 's' : ''}
									{p.date ? ` · ${p.date.slice(0, 4)}` : ''}
								</small>
							</button>
						)
					})}
				</div>
			</>
		)
	const list = found ?? scs.filter((s) => s.pack === pack)
	return (
		<>
			<div className="crumb">
				<button onClick={() => (setPack(null), setQ(''))}>← All expansions</button>
				<h2 className="grow">{found ? `Villains matching “${q}”` : packInfo(pack!)?.name}</h2>
			</div>
			<div className="villain-grid">
				{list.map((s) => (
					<button key={s.id} className={`villain-tile ${value === s.id ? 'picked' : ''} ${owned(s.pack) ? '' : 'unowned'}`} onClick={() => onPick(s.id)}>
						<CardImg code={scenarioPicture(s)} />
						<b>{s.villainName}</b>
						<small>{s.name}</small>
						{s.special && <em className="partial">partly automatic</em>}
					</button>
				))}
			</div>
		</>
	)
}

/** A hero with their premade deck, to tap. */
function DeckTile({ set, on, owned, onPick }: { set: string; on: boolean; owned: (p: string) => boolean; onPick: (heroSet: string) => void }) {
	const h = heroes().find((x) => x.set === set)!
	const d = preconDeck(set)
	return (
		<button className={`deck-tile ${on ? 'picked' : ''} ${owned(h.pack) ? '' : 'unowned'}`} onClick={() => onPick(set)}>
			<span className={`asp-band ${d.aspect}`} />
			<CardImg code={pictureOf(h.code, h.alter)} />
			<b>{h.name}</b>
			<small>
				{ASPECT_NAME[d.aspect] ?? d.aspect}
				<span className="from"> · {packInfo(h.pack)?.name}</span>
			</small>
		</button>
	)
}

function DeckGallery({ value, owned, onPick }: { value: string; owned: (p: string) => boolean; onPick: (heroSet: string) => void }) {
	const [q, setQ] = useState('')
	const [asp, setAsp] = useState<string | null>(null)
	const [onlyOwned, setOnlyOwned] = useState(false)
	const list = PRECONS.map((p) => ({ p, h: heroes().find((x) => x.set === p.set), d: preconDeck(p.set) }))
		.filter(({ h }) => !!h)
		.filter(({ p, h, d }) => (!q || (p.name + ' ' + card(h!.alter).n + ' ' + (packInfo(h!.pack)?.name ?? '')).toLowerCase().includes(q.toLowerCase())) && (!asp || d.aspect === asp) && (!onlyOwned || owned(h!.pack)))
	return (
		<>
			<div className="filters">
				<input placeholder="Search heroes" value={q} onChange={(e) => setQ(e.target.value)} />
				{ASPECTS.map((a) => (
					<button key={a} className={`asp asp-${a} ${asp === a ? 'on' : ''}`} onClick={() => setAsp(asp === a ? null : a)}>
						{ASPECT_NAME[a]}
					</button>
				))}
				<label className="nowrap">
					<input type="checkbox" checked={onlyOwned} onChange={(e) => setOnlyOwned(e.target.checked)} /> Owned only
				</label>
			</div>
			<div className="deck-grid">
				{list.map(({ p }) => (
					<DeckTile key={p.set} set={p.set} on={value === p.set} owned={owned} onPick={onPick} />
				))}
			</div>
		</>
	)
}

function DeckPeek({ d }: { d: DeckList }) {
	const [open, setOpen] = useState(false)
	const codes = deckCodes(d)
	const counts = new Map<string, number>()
	for (const c of codes) counts.set(c, (counts.get(c) ?? 0) + 1)
	const byType = new Map<string, [string, number][]>()
	for (const [c, n] of counts) {
		const t = card(c).t
		byType.set(t, [...(byType.get(t) ?? []), [c, n]])
	}
	return (
		<div className="deck-peek">
			<button className="link" onClick={() => setOpen(!open)}>
				{open ? 'Hide the deck list' : `See the deck list (${codes.length} cards)`}
			</button>
			{open && (
				<div className="decklist">
					{[...byType].map(([t, list]) => (
						<div key={t}>
							<h4>
								{t.replace(/_/g, ' ')} ({list.reduce((a, [, n]) => a + n, 0)})
							</h4>
							{list.map(([c, n]) => (
								<div key={c}>
									{n}× {card(c).n}
								</div>
							))}
						</div>
					))}
				</div>
			)}
		</div>
	)
}

function Collection({ coll, onChange, onClose }: { coll: Set<string> | null; onChange: (c: Set<string> | null) => void; onClose: () => void }) {
	const has = (p: string) => !coll || coll.has(p)
	const toggle = (p: string) => {
		const s = new Set(coll ?? PACKS.map((x) => x.code))
		if (s.has(p)) s.delete(p)
		else s.add(p)
		onChange(s.size === PACKS.length ? null : s)
	}
	const groups: [string, string][] = [
		['core', 'Core'],
		['story', 'Campaign boxes'],
		['hero', 'Hero packs'],
		['scenario', 'Scenario packs'],
		['encounter', 'Other'],
	]
	return (
		<div className="modal sheet" onClick={onClose}>
			<div className="modal-box wide" onClick={(e) => e.stopPropagation()}>
				<div className="row sticky">
					<h3 className="grow">My collection</h3>
					<button onClick={() => onChange(null)}>Everything</button>
					<button onClick={() => onChange(new Set(['core']))}>Core only</button>
					<button className="primary" onClick={onClose}>
						Done
					</button>
				</div>
				<p className="sub">Box decks and aspect decks only use cards from packs you own, and unowned heroes and villains are dimmed. Saved on this device.</p>
				{groups.map(([t, label]) => {
					const ps = PACKS.filter((p) => p.type === t)
					if (!ps.length) return null
					return (
						<div key={t}>
							<h4>{label}</h4>
							<div className="pack-grid">
								{ps.map((p) => (
									<label key={p.code} className={has(p.code) ? 'on' : ''}>
										<input type="checkbox" checked={has(p.code)} onChange={() => toggle(p.code)} /> {p.name}
									</label>
								))}
							</div>
						</div>
					)
				})}
			</div>
		</div>
	)
}

export function JoinScreen({ onJoin, onBack, onHost, initial }: { onJoin: (code: string) => void; onBack: () => void; onHost?: () => void; initial?: string }) {
	const [code, setCode] = useState(initial ?? '')
	return (
		<div className="screen wizard">
			<div className="wiz-head">
				<button onClick={onBack}>← Home</button>
			</div>
			<div className="wiz-body">
				<h2>Play with a friend</h2>
				{onHost && (
					<div className="panel friend-choice">
						<h3>Host a game</h3>
						<p>You pick the mode (co-op or 1 v 1), your hero and the villain. Then you get a game code and a QR code to show your friend.</p>
						<button className="primary" onClick={onHost}>
							Host a game
						</button>
					</div>
				)}
				<div className="panel friend-choice">
					<h3>Join your friend's game</h3>
					<p>
						<b>Sitting together?</b> Open your phone's <b>Camera app</b> and point it at the QR code on your friend's screen, then tap the link. That opens their game straight away.
					</p>
					<p>Or type the game code they see on their screen:</p>
					<div className="row">
						<input value={code} onChange={(e) => setCode(e.target.value.trim().toLowerCase())} placeholder="game code" autoCapitalize="none" autoCorrect="off" />
						<button className="primary" disabled={code.length < 4} onClick={() => onJoin(code)}>
							Join
						</button>
					</div>
				</div>
			</div>
		</div>
	)
}
