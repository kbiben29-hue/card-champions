import { useEffect, useRef, useState } from 'react'
import { card, imageUrls, maybeCard, type CardData } from '../data/data'

const ok = new Map<string, string>() // code → picture that loaded

export const LANDSCAPE = new Set(['main_scheme', 'side_scheme', 'player_side_scheme'])
export const isLandscape = (code: string) => LANDSCAPE.has(maybeCard(code)?.t ?? '')

/** A card picture from MarvelCDB; if no picture loads, a readable text card instead. */
export function CardImg({ code, className = '', alt }: { code: string; className?: string; alt?: string }) {
	const c = maybeCard(code)
	if (!c) return <div className={`textcard ${className}`}>?</div>
	return <CardPicture key={code} c={c} className={className} alt={alt} />
}

function CardPicture({ c, className, alt }: { c: CardData; className: string; alt?: string }) {
	const [urls] = useState(() => {
		const available = imageUrls(c)
		const known = ok.get(c.c)
		return known ? [known, ...available.filter((url) => url !== known)] : available
	})
	const [index, setIndex] = useState(0)
	const [retry, setRetry] = useState(false)
	const timeout = useRef<ReturnType<typeof setTimeout> | null>(null)
	useEffect(() => () => {
		if (timeout.current !== null) clearTimeout(timeout.current)
	}, [])

	const src = urls[index]
	if (!src) return <TextCard c={c} className={className} />
	return (
		<img
			key={`${src}#${retry}`}
			className={`cimg ${className}`}
			src={retry ? `${src}?r=1` : src}
			alt={alt ?? c.n}
			draggable={false}
			decoding="async"
			onLoad={() => ok.set(c.c, src)}
			onError={() => {
				if (ok.get(c.c) === src) ok.delete(c.c)
				if (index + 1 < urls.length || retry) {
					setIndex(index + 1)
					return
				}
				// Retry once after trying the alternate format. Future mounts can try again.
				if (timeout.current === null) {
					timeout.current = setTimeout(() => {
						setIndex(0)
						setRetry(true)
					}, 700)
				}
			}}
		/>
	)
}

const ASPECT_CLASS: Record<string, string> = {
	aggression: 'f-agg',
	justice: 'f-jus',
	leadership: 'f-lea',
	protection: 'f-pro',
	basic: 'f-bas',
	hero: 'f-hero',
	encounter: 'f-enc',
	pool: 'f-pool',
	campaign: 'f-enc',
}

export function TextCard({ c, className = '' }: { c: CardData; className?: string }) {
	const stats: [string, number | string][] = []
	if (c.cost !== undefined) stats.push(['COST', c.cost])
	if (c.thw !== undefined) stats.push(['THW', c.thw])
	if (c.atk !== undefined) stats.push(['ATK', c.atk])
	if (c.def !== undefined) stats.push(['DEF', c.def])
	if (c.rec !== undefined) stats.push(['REC', c.rec])
	if (c.sch !== undefined) stats.push(['SCH', c.sch])
	if (c.hp !== undefined) stats.push(['HP', c.hp])
	if (c.thr !== undefined) stats.push(['THREAT', c.thr])
	else if (c.bt !== undefined) stats.push(['THREAT', c.bt])
	return (
		<div className={`textcard ${ASPECT_CLASS[c.f] ?? ''} t-${c.t} ${LANDSCAPE.has(c.t) ? 'land' : ''} ${className}`}>
			<div className="tc-head">
				<div className="tc-name">
					{c.u ? '◆ ' : ''}
					{c.n}
				</div>
				<div className="tc-type">
					{c.t.replace(/_/g, ' ')}
					{c.stage ? ` · ${c.stage}` : ''}
					{c.tr ? ` · ${c.tr}` : ''}
				</div>
			</div>
			{stats.length > 0 && (
				<div className="tc-stats">
					{stats.map(([k, v]) => (
						<span key={k}>
							<b>{v}</b>
							{k}
						</span>
					))}
				</div>
			)}
			<div className="tc-text">
				<RulesText text={c.x} />
			</div>
			{c.res && <div className="tc-res">{c.res.split('').map((r, i) => <Res key={i} r={r} />)}</div>}
		</div>
	)
}

export function Res({ r }: { r: string }) {
	return <span className={`res res-${r}`}>{{ m: '🧠', e: '⚡', p: '✊', w: '✱' }[r] ?? r}</span>
}

const ICONS: Record<string, string> = {
	mental: '<span class="res res-m">🧠</span>',
	energy: '<span class="res res-e">⚡</span>',
	physical: '<span class="res res-p">✊</span>',
	wild: '<span class="res res-w">✱</span>',
	per_hero: '<span class="ic-per">👤</span>',
	star: '★',
	boost: '<span class="ic-boost">✹</span>',
	crisis: '<span class="ic-crisis">⚠</span>',
	acceleration: '<span class="ic-acc">»</span>',
	hazard: '<span class="ic-haz">☢</span>',
	amplify: '<span class="ic-amp">⧉</span>',
	cost: '◎',
	unique: '◆',
}

export function RulesText({ text }: { text?: string }) {
	if (!text) return null
	const html = text
		.replace(/&/g, '&amp;')
		.replace(/<(\/?)(b|i|em|strong|u)>/g, '\u0001$1$2\u0002')
		.replace(/<hr\s*\/?>/g, '\u0003')
		.replace(/<[^>]*>/g, '')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/\u0001(\/?)(\w+)\u0002/g, '<$1$2>')
		.replace(/\u0003/g, '<hr/>')
		.replace(/\[\[([^\]]+)\]\]/g, '<em class="trait">$1</em>')
		.replace(/\[(\w+)\]/g, (m, k) => ICONS[k] ?? m)
		.replace(/\n/g, '<br/>')
	return <div className="rules" dangerouslySetInnerHTML={{ __html: html }} />
}

export const cardTitle = (code: string) => {
	const c = card(code)
	return c.s ? `${c.n} — ${c.s}` : c.n
}
