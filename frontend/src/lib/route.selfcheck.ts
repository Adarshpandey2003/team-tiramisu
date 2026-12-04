// Self-check for the road helpers: `node src/lib/route.selfcheck.ts`.
import type { LatLng } from './geo.ts'
import { ahead, fetchRoad, locate, track } from './route.ts'

function check(ok: unknown, what: string): asserts ok {
  if (!ok) throw new Error(`route self-check failed: ${what}`)
}
const close = (a: number, b: number, tol: number) => Math.abs(a - b) < tol

// East about 6.85 km, then north about 11.12 km.
const line: LatLng[] = [
  [52, 11],
  [52, 11.1],
  [52.1, 11.1],
]
const t = track(line)
check(close(t.at[1], 6.846, 0.01) && close(t.km, 6.846 + 11.12, 0.01), `lengths ${t.at[1]} and ${t.km}`)

const p = locate(t, [52.001, 11.05])
check(close(p.km, t.at[1] / 2, 0.01) && close(p.offKm, 0.111, 0.002), `a point beside the first leg lies half way along it, 111 m off (${JSON.stringify(p)})`)
const rest = ahead(t, p.km)
check(rest.length === 3 && close(rest[0][1], 11.05, 1e-3) && rest[2] === line[2], 'what is ahead starts beside the point and keeps the rest of the line')

for (const f of [0, 0.25, 0.5, 0.9]) {
  const here = ahead(t, t.km * f)[0]
  const back = locate(t, here)
  check(close(back.km, t.km * f, 1e-6) && back.offKm < 1e-6, `a point put at ${f} of the way is found there again`)
}
check(ahead(t, t.km + 1).length === 1 && ahead(t, -1) === line, 'past either end')
check(locate(track([line[0], line[0]]), line[1]).km === 0, 'a line of zero length')

// What the routing server sends is checked before it reaches the map.
const answer = (body: unknown) => (globalThis.fetch = async () => new Response(JSON.stringify(body)))
answer({ code: 'Ok', routes: [{ duration: 600, geometry: { coordinates: [[11, 52], [11.1, 52.1]] } }] })
const road = await fetchRoad(line[0], line[2])
check(road.min === 10 && road.line[1][0] === 52.1 && road.source === 'osrm', 'a good answer, flipped to [lat, lng]')
for (const bad of [{ routes: [] }, { routes: [{ duration: 600, geometry: { coordinates: [[11, 52], ['x', 52]] } }] }, { routes: [{ geometry: { coordinates: [[11, 52], [11.1, 52.1]] } }] }]) {
  answer(bad)
  check(await fetchRoad(line[0], line[2]).then(() => false, () => true), `refused ${JSON.stringify(bad)}`)
}
console.log(`route self-check ok: ${t.km.toFixed(2)} km test line`)
