// Self-check for the angiogram generator: `node src/components/login/vessels.selfcheck.ts`.
import { generateAngiogram } from './vessels.ts'

function check(ok: unknown, what: string): asserts ok {
  if (!ok) throw new Error(`vessels self-check failed: ${what}`)
}

const points = (d: string) => d.slice(1).split('L').map((s) => s.split(' ').map(Number))
const near = (p: number[], x: number, y: number) => Math.hypot(p[0] - x, p[1] - y) < 0.2
const length = (d: string) => points(d).reduce((s, p, i, a) => (i ? s + Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1]) : 0), 0)

const a = generateAngiogram(7)
const json = JSON.stringify(a)
check(json === JSON.stringify(generateAngiogram(7)), 'the same seed draws the same angiogram')
check(!/NaN|Infinity|undefined/.test(json), 'no NaN, Infinity or undefined in the drawing')
check(a.vessels.some((v) => v.beyond) && a.vessels.some((v) => !v.beyond), 'vessels on both sides of the clot')
check(near(points(a.access).at(-1)!, a.clot.x, a.clot.y), 'the catheter route ends at the clot')
check(Math.abs(length(a.access) - a.clotDistance) < 1, 'clotDistance is how far along the route the clot sits')
check(a.blocked.length > 0 && a.blocked.every((d) => near(points(d)[0], a.clot.x, a.clot.y)), 'blocked flow starts at the clot')
check(a.open.length > 0 && a.blush.beyond.length === 3, 'open streams and three blush bands')
const xs = points(a.outline.replace(/Z$/, '')).map((p) => p[0])
check(Math.abs(Math.min(...xs) + Math.max(...xs) - 800) < 1, 'the right hemisphere mirrors the left about the midline')
const dots = [a.blush.open, ...a.blush.beyond].join('').split('M').filter(Boolean)
check(dots.length > 0 && dots.every((s) => Number(s.split(' ')[0]) > 400), 'the blush stays in the injected, left hemisphere')
console.log(`vessels self-check ok: ${a.vessels.length} vessels, ${a.open.length} open and ${a.blocked.length} blocked streams`)
