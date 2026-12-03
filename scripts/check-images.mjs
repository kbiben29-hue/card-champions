// Checks which card pictures MarvelCDB has: writes src/data/images.json
//   { missing: codes with no picture, jpg: codes whose picture is only a .jpg }
// so the game can prefer a known format and the downloader can find missing scans.
//   node scripts/check-images.mjs
import fs from 'node:fs'
import path from 'node:path'

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..')
const manifest = path.join(root, 'src/data/images.json')
const previous = JSON.parse(fs.readFileSync(manifest, 'utf8'))
const local = previous.local ?? []
const previousMissing = new Set(previous.missing)
const previousJpg = new Set(previous.jpg)
const cards = JSON.parse(fs.readFileSync(path.join(root, 'src/data/cards.json'), 'utf8'))
const codes = [...new Set(cards.map((c) => c.img ?? c.c))]
const base = 'https://marvelcdb.com/bundles/cards/'
const ok = async (url) => {
	for (let attempt = 0; attempt < 3; attempt++) {
		try {
			const r = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(12000) })
			if (r.ok && r.headers.get('content-type')?.startsWith('image/')) return true
			if (r.status === 404) return false
		} catch {
			/* retry */
		}
		await new Promise((res) => setTimeout(res, 500 * (attempt + 1)))
	}
	return undefined
}
const missing = []
const jpg = []
let unknown = 0
let i = 0
async function worker() {
	while (i < codes.length) {
		const code = codes[i++]
		const png = await ok(`${base}${code}.png`)
		if (png) continue
		const jpeg = await ok(`${base}${code}.jpg`)
		if (jpeg) jpg.push(code)
		else if (png === false && jpeg === false) missing.push(code)
		else {
			unknown++
			if (previousMissing.has(code)) missing.push(code)
			if (previousJpg.has(code)) jpg.push(code)
		}
	}
}
await Promise.all(Array.from({ length: 24 }, worker))
missing.sort()
jpg.sort()
if (unknown) console.warn(`Could not verify ${unknown} card images. Kept their previous index entries.`)
fs.writeFileSync(manifest, JSON.stringify({ missing, jpg, local }))
console.log(`${codes.length} cards: ${missing.length} without a picture, ${jpg.length} jpg only`)
