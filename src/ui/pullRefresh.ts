/**
 * Pull down to reload (iPhone / iPad). The page turns off the browser's own pull-to-refresh
 * (`overscroll-behavior: none`) and a home-screen app has none, so this adds one: drag a finger
 * down from the top of the screen and let go past the line to reload — handy when card pictures
 * stall. The game autosaves after every change, so the table comes straight back.
 *
 * It stays out of the way of the game: no pull starts on cards (they are dragged, `touch-action: none`),
 * on inputs/sliders, while a card drag is on, or inside anything that is scrolled down.
 */

const THRESHOLD = 110 // px of finger travel before letting go reloads
const MAX = 160

export function installPullToRefresh() {
	if (typeof window === 'undefined' || !('ontouchstart' in window)) return

	const tip = document.createElement('div')
	tip.className = 'pull-refresh'
	tip.innerHTML = '<span class="pr-arrow">⟳</span><span class="pr-text"></span>'
	const text = tip.querySelector('.pr-text') as HTMLElement
	const arrow = tip.querySelector('.pr-arrow') as HTMLElement
	document.body.appendChild(tip)

	let startX = 0
	let startY = 0
	let pull = 0
	let tracking = false
	let reloading = false

	const show = (d: number) => {
		const p = Math.min(d, MAX)
		const ready = d >= THRESHOLD
		tip.style.opacity = String(Math.min(1, p / 50))
		tip.style.transform = `translate(-50%, ${p * 0.6 - 60}px)`
		arrow.style.transform = `rotate(${Math.round((p / THRESHOLD) * 300)}deg)`
		tip.classList.toggle('ready', ready)
		text.textContent = ready ? 'Let go to reload!' : 'Pull to reload'
	}
	const hide = () => {
		tip.style.transition = 'transform .2s ease, opacity .2s ease'
		tip.style.opacity = '0'
		tip.style.transform = 'translate(-50%, -60px)'
		setTimeout(() => (tip.style.transition = ''), 220)
	}

	/** True if this touch may start a pull: nothing under it is scrolled down or wants the gesture. */
	const canStart = (target: EventTarget | null) => {
		if (reloading || document.body.classList.contains('dragging')) return false
		const se = document.scrollingElement
		if (se && se.scrollTop > 0) return false
		for (let el = target as HTMLElement | null; el && el !== document.body; el = el.parentElement) {
			if (el.matches('input,textarea,select,[contenteditable="true"],.pile-view,.ask-back')) return false
			const cs = getComputedStyle(el)
			if (cs.touchAction === 'none') return false // cards and other draggables
			if (el.scrollTop > 0 && /(auto|scroll)/.test(cs.overflowY)) return false
		}
		return true
	}

	window.addEventListener(
		'touchstart',
		(e) => {
			tracking = e.touches.length === 1 && canStart(e.target)
			pull = 0
			if (!tracking) return
			startX = e.touches[0].clientX
			startY = e.touches[0].clientY
		},
		{ passive: true },
	)

	window.addEventListener(
		'touchmove',
		(e) => {
			if (!tracking) return
			if (e.touches.length !== 1 || document.body.classList.contains('dragging')) {
				tracking = false
				if (pull > 0) hide()
				return
			}
			const dx = e.touches[0].clientX - startX
			const dy = e.touches[0].clientY - startY
			// sideways swipes and upward scrolls aren't pulls
			if (dy <= 0 || (pull === 0 && Math.abs(dx) > dy)) {
				if (dy < -10 || Math.abs(dx) > 30) {
					tracking = false
					if (pull > 0) hide()
				}
				return
			}
			pull = dy
			show(dy)
		},
		{ passive: true },
	)

	const end = () => {
		if (!tracking) return
		tracking = false
		if (pull >= THRESHOLD) {
			reloading = true
			tip.classList.add('ready')
			text.textContent = 'Reloading…'
			arrow.classList.add('spin')
			tip.style.transform = `translate(-50%, ${THRESHOLD * 0.6 - 60}px)`
			// give the autosave a frame to land, then reload
			setTimeout(() => location.reload(), 120)
		} else if (pull > 0) hide()
		pull = 0
	}
	window.addEventListener('touchend', end, { passive: true })
	window.addEventListener('touchcancel', end, { passive: true })
}
