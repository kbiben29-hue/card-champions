// Heroes by general popularity (most famous first) and how much of each hero's card text is still unread.
//   tsx tools/popular.ts        → the ordered list with unread counts
//   tsx tools/popular.ts <set>  → that hero's unread sentences (short)
import { CARDS, heroes } from '../src/data/data'
import { parse } from '../src/engine/text'
import '../src/engine/engine'

export const POPULARITY = [
	'spider_man', 'iron_man', 'captain_america', 'hulk', 'thor', 'wolverine', 'black_widow', 'black_panther', 'deadpool',
	'doctor_strange', 'captain_marvel', 'spider_man_morales', 'hawkeye', 'scw', 'vnm', 'groot', 'rocket', 'stld', 'gam',
	'drax', 'storm', 'cyclops', 'phoenix', 'ant', 'daredevil', 'vision', 'falcon', 'winter_soldier', 'ms_marvel', 'she_hulk',
	'nick_fury', 'gambit', 'rogue', 'magneto', 'nightcrawler', 'ghost_spider', 'wsp', 'qsv', 'nebu', 'valk', 'warm',
	'iceman', 'colossus', 'cable', 'psylocke', 'jubilee', 'x23', 'shadowcat', 'angel', 'elektra', 'luke_cage', 'jessica_jones',
	'iron_fist', 'warlock', 'nova', 'spider_woman', 'black_panther_shuri', 'silk', 'ironheart', 'hercules', 'bishop', 'domino',
	'magik', 'spectrum', 'maria_hill', 'tigra', 'hulkling', 'wonder_man', 'echo', 'spiderham', 'spdr',
]

const all = heroes()
const order = [...POPULARITY.filter((s) => all.some((h) => h.set === s)), ...all.map((h) => h.set).filter((s) => !POPULARITY.includes(s))]
const unread = (set: string) => {
	const out: string[] = []
	let total = 0
	for (const c of CARDS.filter((c) => c.st === set))
		for (const a of parse(c).abilities) {
			total++
			for (const s of a.steps) if (s.k === 'manual') out.push(`${c.n}: ${(s as { text: string }).text}`)
		}
	return { out, total }
}
// only when run directly (tools/todo.ts imports the order)
if (process.argv[1]?.endsWith('popular.ts')) {
	const want = process.argv[2]
	if (want) for (const l of unread(want).out) console.log(l.slice(0, 160))
	else
		order.forEach((s, i) => {
			const u = unread(s)
			console.log(`${String(i + 1).padStart(2)} ${s.padEnd(20)} ${u.out.length} unread / ${u.total}`)
		})
}
