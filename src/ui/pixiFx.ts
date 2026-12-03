import { Application, Graphics, Sprite, Texture } from 'pixi.js'
import type { Fx } from './fx'

const DURATION = 1050
const TAU = Math.PI * 2

function makeGlow() {
	const canvas = document.createElement('canvas')
	canvas.width = canvas.height = 128
	const ctx = canvas.getContext('2d')!
	const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
	gradient.addColorStop(0, 'white')
	gradient.addColorStop(0.22, 'rgba(255,255,255,.7)')
	gradient.addColorStop(0.55, 'rgba(255,255,255,.16)')
	gradient.addColorStop(1, 'rgba(255,255,255,0)')
	ctx.fillStyle = gradient
	ctx.fillRect(0, 0, 128, 128)
	return Texture.from(canvas)
}

function createBurst(fx: Fx, texture: Texture) {
	const { x, y, kind, color, color2 } = fx
	const size = Math.min(170, Math.max(28, Math.max(fx.w, fx.h))) * (fx.big ? 1 : 0.72)
	const accent = color === '#111111' ? (color2 ?? '#a57cff') : color
	const sourceX = fx.fx ?? (kind === 'beam' ? x - fx.w * 0.35 : x)
	const sourceY = fx.fy ?? -20
	const glow = new Sprite(texture)
	glow.anchor.set(0.5)
	glow.position.set(x, y)
	glow.tint = accent
	glow.blendMode = 'add'
	const ink = new Graphics()
	ink.blendMode = 'add'

	let seed = fx.seed >>> 0
	const random = () => {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
		return seed / 4294967296
	}
	const count = fx.big ? 44 : 22
	const sparks = Array.from({ length: count }, (_, i) => ({
		angle: TAU * (i + random()) / count,
		speed: (0.32 + random() ** 2 * 1.65) * size,
		length: (0.03 + random() * 0.13) * size,
		life: 0.36 + random() * 0.64,
		color: i % 5 === 0 ? '#ffffff' : i % 3 === 0 ? (color2 ?? accent) : accent,
	}))
	const shock = kind === 'slam' || kind === 'shield'
	const magic = kind === 'sigil' || kind === 'rings'
	const beam = kind === 'beam' || kind === 'lightning'
	const rising = kind === 'fire' || kind === 'smoke' || kind === 'symbiote'

	function draw(progress: number) {
		ink.clear()
		const impact = beam ? 0.1 : 0
		const t = Math.max(0, (progress - impact) / (1 - impact))
		const expansion = 1 - (1 - t) ** 2
		glow.alpha = (1 - t) ** 4 * (progress < impact ? 0 : 0.75)
		glow.width = glow.height = size * (1.35 + expansion * 2.4)

		if (beam && progress < 0.4) {
			const reach = Math.min(1, progress / impact)
			const fade = (1 - Math.max(0, (progress - impact) / 0.3)) ** 2
			const dx = x - sourceX
			const dy = y - sourceY
			const length = Math.hypot(dx, dy) || 1
			const spine = [sourceX, sourceY]
			const steps = 14
			for (let i = 1; i < steps; i++) {
				const ratio = i / steps
				const offset = Math.sin(i * (kind === 'lightning' ? 2.4 : 0.7) + progress * 36) * size * (kind === 'lightning' ? 0.16 : 0.028) * Math.sin(Math.PI * ratio)
				spine.push(sourceX + dx * reach * ratio - dy / length * offset, sourceY + dy * reach * ratio + dx / length * offset)
			}
			spine.push(sourceX + dx * reach, sourceY + dy * reach)
			for (const width of [0.38, 0.29, 0.21]) {
				ink.poly(spine, false).stroke({ color: accent, width: size * width, alpha: fade * 0.095, cap: 'round', join: 'round' })
			}
			ink.poly(spine, false).stroke({ color: accent, width: size * 0.13, alpha: fade * 0.64, cap: 'round', join: 'round' })
			ink.poly(spine, false).stroke({ color: '#ffffff', width: size * 0.028, alpha: fade * 0.9, cap: 'round', join: 'round' })
		}

		if (progress < impact) return
		for (let wave = 0; wave < (shock || magic ? 3 : 2); wave++) {
			const age = Math.max(0, t - wave * 0.09)
			if (age === 0) continue
			const radius = size * (0.18 + (1 - (1 - age) ** 3) * (shock ? 1.45 : 0.92))
			const alpha = (1 - age) ** 3 * (wave === 0 ? 0.52 : 0.27)
			ink.ellipse(x, y, radius, radius * (kind === 'slam' ? 0.56 : 0.88))
				.stroke({ color: wave === 0 ? accent : (color2 ?? '#ffffff'), width: Math.max(1, size * 0.024 * (1 - age)), alpha })
		}

		for (const spark of sparks) {
			if (t >= spark.life) continue
			const age = t / spark.life
			const drift = spark.angle + (magic ? expansion * 1.5 : 0)
			const dx = Math.cos(drift)
			const dy = Math.sin(drift)
			const travel = (1 - (1 - age) ** 2) * spark.speed
			const px = x + dx * travel
			const py = y + dy * travel * (shock ? 0.68 : 1) + age ** 2 * size * (rising ? -0.9 : 0.27)
			const tail = spark.length * (1 - age)
			const alpha = Math.sin(Math.PI * Math.min(0.5, age * 8)) * (1 - age) ** 1.4
			ink.moveTo(px - dx * tail, py - dy * tail).lineTo(px, py)
				.stroke({ color: spark.color, alpha, width: Math.max(1, size * 0.018 * (1 - age)), cap: 'round' })
		}
	}

	return { glow, ink, draw }
}

export async function createPixiFx(host: HTMLElement) {
	const app = new Application()
	await app.init({
		preference: 'webgl',
		preferWebGLVersion: 2,
		backgroundAlpha: 0,
		autoStart: false,
		antialias: true,
		autoDensity: true,
		resolution: Math.min(window.devicePixelRatio || 1, 1.5),
		width: window.innerWidth,
		height: window.innerHeight,
	})
	const texture = makeGlow()
	const active = new Map<string, ReturnType<typeof createBurst> & { start: number }>()
	let frame = 0
	let lost = false
	const seen = new Set<string>()

	function remove(key: string) {
		const burst = active.get(key)
		if (!burst) return
		app.stage.removeChild(burst.glow, burst.ink)
		burst.glow.destroy()
		burst.ink.destroy()
		active.delete(key)
	}

	function tick(now: number) {
		frame = 0
		for (const [key, burst] of active) {
			const progress = Math.max(0, (now - burst.start) / DURATION)
			if (progress >= 1) remove(key)
			else burst.draw(progress)
		}
		app.render()
		if (active.size) frame = requestAnimationFrame(tick)
	}

	const resize = () => app.renderer.resize(window.innerWidth, window.innerHeight)
	const loseContext = () => {
		lost = true
		cancelAnimationFrame(frame)
		frame = 0
		for (const key of active.keys()) remove(key)
		app.canvas.hidden = true
	}
	window.addEventListener('resize', resize)
	app.canvas.addEventListener('webglcontextlost', loseContext)
	host.append(app.canvas)
	app.canvas.classList.add('fx-pixi-ready')

	return {
		sync(items: readonly Fx[]) {
			if (lost) return
			const keys = new Set(items.map((item) => item.key))
			for (const key of seen) {
				if (keys.has(key)) continue
				seen.delete(key)
				remove(key)
			}
			const start = performance.now()
			for (const item of items) {
				if (seen.has(item.key)) continue
				seen.add(item.key)
				// Bound the cost if several game actions land in the same frame.
				if (active.size >= 8) remove(active.keys().next().value!)
				const burst = createBurst(item, texture)
				app.stage.addChild(burst.glow, burst.ink)
				active.set(item.key, { ...burst, start })
			}
			if (frame || active.size) {
				cancelAnimationFrame(frame)
				frame = requestAnimationFrame(tick)
			}
		},
		destroy() {
			cancelAnimationFrame(frame)
			window.removeEventListener('resize', resize)
			app.canvas.removeEventListener('webglcontextlost', loseContext)
			app.destroy({ removeView: true }, { children: true })
			texture.destroy(true)
		},
	}
}
