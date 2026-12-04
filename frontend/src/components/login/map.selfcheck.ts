// Self-check for the map scenes' geometry, on the mock data: `node src/components/login/map.selfcheck.ts`.
import { HOSPITALS, UNITS } from '../../../mock/data.ts'
import { regionGrid } from '../../../mock/engine.ts'
import { km, planTrip, regionMap, tripMap, type Box } from './map.ts'

function check(ok: unknown, what: string): asserts ok {
  if (!ok) throw new Error(`map self-check failed: ${what}`)
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

const BOX: Box = { x0: 90, y0: 140, x1: 710, y1: 500 }
const finite = (d: string) => d.length > 0 && !/NaN|Infinity|undefined/.test(d)
const ends = (d: string) => {
  const pts = d.slice(1).split('L')
  return [pts[0], pts[pts.length - 1]]
}
const xy = (p: { x: number; y: number }) => `${Math.round(p.x * 10) / 10} ${Math.round(p.y * 10) / 10}`

for (const u of UNITS) {
  const base = { lat: u.base_lat, lng: u.base_lng }
  const trip = planTrip(base, HOSPITALS)
  check(trip, `${u.id}: a trip`)
  check(trip.tc.thrombectomy, `${u.id}: ends at a thrombectomy centre`)
  check(km(base, trip.patient) < 40, `${u.id}: patient in the unit's area`)
  if (trip.su) {
    check(!trip.su.thrombectomy, `${u.id}: the unit passed by cannot remove the clot`)
    check(km(trip.patient, trip.su) < km(trip.patient, trip.tc), `${u.id}: and it is the nearer one`)
  }
  const map = tripMap(trip, HOSPITALS, BOX, [])
  for (const d of [map.toTc, ...(map.toSu ? [map.toSu] : []), ...map.roads]) check(finite(d), `${u.id}: finite path`)
  check(same(ends(map.toTc), [xy(map.patient), xy(map.tc)]), `${u.id}: route runs patient to centre`)
  if (map.toSu && map.su) check(same(ends(map.toSu), [xy(map.patient), xy(map.su)]), `${u.id}: route runs patient to unit`)
  for (const p of [map.patient, map.tc, ...(map.su ? [map.su] : [])]) {
    check(p.x >= BOX.x0 - 1 && p.x <= BOX.x1 + 1 && p.y >= BOX.y0 - 1 && p.y <= BOX.y1 + 1, `${u.id}: trip in view`)
  }
  check(same(tripMap(trip, HOSPITALS, BOX, []), map), `${u.id}: deterministic`)
  console.log(`${u.id}: ${trip.patient.name || 'base'} -> ${trip.su?.id ?? '(direct)'} / ${trip.tc.id}, ${map.labels.length} town labels`)
}

const saw = planTrip({ lat: 52.85, lng: 11.15 }, HOSPITALS)
check(saw?.su?.id === 'GA', 'Salzwedel: nearest stroke unit is Gardelegen')
check(saw?.tc.id === 'KMD', 'Salzwedel: nearest thrombectomy is Klinikum Magdeburg')
check(planTrip({ lat: 52, lng: 11 }, HOSPITALS.filter((h) => !h.thrombectomy)) === null, 'no centre, no trip')

const grid = regionGrid(7, 60, false)
const region = regionMap(grid, HOSPITALS, { x0: 40, y0: 60, x1: 500, y1: 590 })
check(region, 'region map')
check(region.groups.reduce((n, g) => n + g.d.split('M').length - 1, 0) === grid.features.length, 'one dot per cell')
check(region.groups.every((g) => finite(g.d)), 'finite dots')
check(region.dot > 1 && region.reach > 0 && region.centres.length > 0, 'dot size, reach, centres')
check(region.pins.length > 0 && region.pins.every((p) => p.minutes >= 0 && p.town), 'pins')
console.log(`region: ${grid.features.length} cells, ${region.bands} bands, pins ${region.pins.map((p) => `${p.town} ${p.minutes}`).join(', ')}`)
console.log('map self-check ok')
