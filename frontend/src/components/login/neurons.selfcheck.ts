// Self-check for the tissue generator: `node src/components/login/neurons.selfcheck.ts` (Node 22.18+ strips the types).
import { FIELD, generateTissue } from './neurons.ts'

function check(ok: boolean, what: string) {
  if (!ok) throw new Error(`neurons self-check failed: ${what}`)
}

const numbers = (d: string) => d.split(/[MLCZ ]+/).filter(Boolean)

const t0 = performance.now()
const tissue = generateTissue(20061)
const ms = performance.now() - t0
const json = JSON.stringify(tissue)

check(json === JSON.stringify(generateTissue(20061)), 'the same seed draws the same tissue')
check(json !== JSON.stringify(generateTissue(7)), 'another seed draws other tissue')
check(!/NaN|Infinity|undefined/.test(json), 'no NaN, Infinity or undefined in the drawing')
check(tissue.near.length === 10 && tissue.far.length === 14, 'ten foreground and fourteen background cells')
check(
  tissue.near.every((n) => n.x >= 0 && n.x <= FIELD.width && n.y >= 0 && n.y <= FIELD.height),
  'every foreground soma inside the field',
)

const synapses = tissue.near.flatMap((n, i) => (n.target ? [{ i, n, j: n.target.index, route: n.target.route }] : []))
check(synapses.length >= 4, 'enough synapses to pass spikes on')
for (const { i, n, j, route } of synapses) {
  check(j !== i && j >= 0 && j < tissue.near.length, `cell ${i} synapses on another foreground cell`)
  // The spike crossing the synapse must carry on from where the axon ended, and end in the target's soma.
  check(numbers(n.axonRoute).slice(-2).join() === numbers(route).slice(0, 2).join(), `cell ${i}: dendrite route starts at the synapse`)
  const end = numbers(route).slice(-2).map(Number)
  const t = tissue.near[j]
  check(Math.hypot(end[0] - t.x, end[1] - t.y) < 0.2, `cell ${i}: dendrite route ends in the target soma`)
}

console.log(`ok: ${synapses.length} synapses, ${Math.round(json.length / 1024)} KB of paths, generated in ${ms.toFixed(1)} ms`)
