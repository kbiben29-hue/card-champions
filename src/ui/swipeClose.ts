/**
 * Swipe right ("back") on a big window to close it, for when it covers its own close button (iPhone / iPad).
 * The window follows the finger; letting go past the line, or a quick flick, presses the window's own close
 * button, so closing always does exactly what the button does. A new window only needs a line in WINDOWS.
 */

/** window → its close button ('' = tapping the window itself closes it). A nested window closes first. */
const WINDOWS: [win: string, close: string][] = [
	['.ask-win', '.ask-close'],
	['.pv-big', ''], // one card, big, over the pile
	['.pile-view', '.pv-close'],
	['.manual-pop-wrap', '.mp-acts button:not(.primary)'], // "Use the table", never "Done"
	['.tray.prompt', '.tray-head .hide'], // the show button brings it back
	['.modal.sheet', ''],
	['.viewer', '.close'],
	['.reference', '.close'],
	['.log.floating', '.close'],
]
const EDGE = 28 // px: where Safari's own "back" swipe starts

function findWindow(target: EventTarget | null): { win: HTMLElement; close: HTMLElement } | null {
	for (let el = target as HTMLElement | null; el && el !== document.body; el = el.parentElement) {
		for (const [sel, btn] of WINDOWS) {
			if (!el.matches(sel)) continue
			const close = btn ? el.querySelector<HTMLElement>(btn) : el
			if (close) return { win: el, close }
		}
	}
	return null
}

export function installSwipeClose() {
	if (typeof window === 'undefined' || !('ontouchstart' in window)) return

	document.addEventListener(
		'touchstart',
		(e) => {
			const target = e.target as HTMLElement
			if (e.touches.length !== 1 || document.body.classList.contains('dragging')) return
			if (target.closest('input:not([type="checkbox"],[type="radio"]),textarea,select,[contenteditable="true"]')) return
			const found = findWindow(target)
			if (!found) return
			const { win, close } = found
			// something scrolled sideways under the finger scrolls back first
			for (let el: HTMLElement | null = target; el && el !== win.parentElement; el = el.parentElement) if (el.scrollLeft > 0) return

			const { clientX: x0, clientY: y0 } = e.touches[0]
			// keep Safari from leaving the game while a window is open
			if (x0 < EDGE && !target.closest('button,a,label,input') && e.cancelable) e.preventDefault()

			const width = win.getBoundingClientRect().width
			const scale = width / win.offsetWidth || 1 // the stage is scaled to fit the screen
			const line = Math.min(110, width * 0.3)
			let swiping = false
			let dx = 0
			let lastX = x0
			let lastT = e.timeStamp
			let speed = 0

			const stop = () => {
				window.removeEventListener('touchmove', move)
				window.removeEventListener('touchend', end)
				window.removeEventListener('touchcancel', cancel)
			}
			const back = () => {
				win.style.transition = 'translate .18s ease, opacity .18s ease'
				win.style.translate = ''
				win.style.opacity = ''
				setTimeout(() => (win.style.transition = ''), 200)
			}
			const move = (ev: TouchEvent) => {
				if (ev.touches.length !== 1) {
					stop()
					if (swiping) back()
					return
				}
				const t = ev.touches[0]
				dx = t.clientX - x0
				const dy = t.clientY - y0
				if (!swiping) {
					if (Math.hypot(dx, dy) < 10) return
					// up, down or left is scrolling, not a swipe back
					if (dx < Math.abs(dy) * 1.3) return stop()
					swiping = true
					win.style.transition = 'none'
				}
				if (ev.cancelable) ev.preventDefault()
				speed = (t.clientX - lastX) / Math.max(1, ev.timeStamp - lastT)
				lastX = t.clientX
				lastT = ev.timeStamp
				const d = Math.max(0, dx)
				win.style.translate = `${d / scale}px 0`
				win.style.opacity = String(1 - Math.min(0.6, (d / width) * 0.8))
			}
			const end = (ev: TouchEvent) => {
				stop()
				if (!swiping) return
				if (ev.cancelable) ev.preventDefault() // no tap on what was under the finger
				const flick = dx > 40 && speed > 0.5 && ev.timeStamp - lastT < 80
				if (dx < line && !flick) return back()
				win.style.transition = 'translate .16s ease-in, opacity .16s ease-in'
				win.style.translate = `${window.innerWidth / scale}px 0`
				win.style.opacity = '0'
				setTimeout(() => {
					if (close.isConnected) close.click()
					// if the window is still there (or used again), show it normally
					setTimeout(() => {
						win.style.transition = win.style.translate = win.style.opacity = ''
					}, 60)
				}, 150)
			}
			const cancel = () => {
				stop()
				if (swiping) back()
			}
			window.addEventListener('touchmove', move, { passive: false })
			window.addEventListener('touchend', end, { passive: false })
			window.addEventListener('touchcancel', cancel)
		},
		{ passive: false },
	)
}
