// A cerebral angiogram, frontal view of a left carotid injection: the internal carotid artery climbing through its
// siphon, the anterior cerebral artery up the midline and the middle cerebral artery fanning over the hemisphere,
// with a clot in the middle cerebral artery's first segment. Main trunks are placed by hand, smaller branches grow.
// Pure and seeded: the same seed always draws the same vessels.
import { closedSpline, polyline, seeded, type Pt, type Rand } from './neurons.ts'

export interface Vessel {
  d: string
  width: number
  /** Past the clot: no blood (and no contrast) reaches it until the clot is gone. */
  beyond: boolean
  /** Branch generation past the clot, for the refill wave (0 = the rest of the first segment). */
  depth: number
}

export interface Angiogram {
  vessels: Vessel[]
  /** Faint outline of the hemisphere. */
  outline: string
  /** Capillary blush as stipple (zero-length segments drawn with round caps): the anterior cerebral territory,
   * and the middle cerebral territory in three bands outwards from the clot, for the refill wave. */
  blush: { open: string; beyond: string[] }
  /** The clot (centre, direction of the vessel) and the stent retriever, both drawn around 0,0. */
  clot: { x: number; y: number; d: string; stent: string }
  /** From the neck up to the clot: the catheter's way in and the clot's way out. */
  access: string
  /** How far the clot sits along `access`, so flow past it can stay in step with the flow up to it. */
  clotDistance: number
  /** Flow that never meets the clot: the anterior cerebral branches (from the neck). */
  open: string[]
  /** Flow past the clot into the middle cerebral branches (from the clot). */
  blocked: string[]
}

// Hand-placed centrelines in the 800 × 640 drawing.
const ICA: Pt[] = [
  { x: 290, y: 700 },
  { x: 296, y: 600 },
  { x: 300, y: 520 },
  { x: 286, y: 490 },
  { x: 276, y: 462 },
  { x: 281, y: 430 },
  { x: 300, y: 410 },
  { x: 318, y: 396 },
  { x: 314, y: 372 },
  { x: 322, y: 355 },
]
const M1: Pt[] = [
  { x: 322, y: 355 },
  { x: 360, y: 358 },
  { x: 400, y: 354 },
  { x: 440, y: 347 },
  { x: 468, y: 339 },
]
const ACA: Pt[] = [
  { x: 322, y: 355 },
  { x: 303, y: 344 },
  { x: 284, y: 331 },
  { x: 270, y: 316 },
  { x: 262, y: 280 },
  { x: 258, y: 230 },
  { x: 260, y: 180 },
  { x: 268, y: 135 },
  { x: 284, y: 96 },
]

/** Frontal outline of the left hemisphere: midline on the left, convexity over the top, temporal lobe below. */
const HEMISPHERE: Pt[] = [
  { x: 262, y: 84 },
  { x: 360, y: 58 },
  { x: 470, y: 66 },
  { x: 582, y: 106 },
  { x: 668, y: 172 },
  { x: 724, y: 258 },
  { x: 746, y: 350 },
  { x: 728, y: 440 },
  { x: 668, y: 504 },
  { x: 578, y: 520 },
  { x: 506, y: 474 },
  { x: 432, y: 420 },
  { x: 350, y: 402 },
  { x: 268, y: 392 },
  { x: 254, y: 300 },
  { x: 252, y: 180 },
]

/** Even-odd point-in-polygon test. */
function inside(p: Pt, poly: Pt[]): boolean {
  let hit = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]
    const b = poly[j]
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit
  }
  return hit
}

const dots = (pts: Pt[]) => pts.map((p) => `M${Math.round(p.x * 10) / 10} ${Math.round(p.y * 10) / 10}h0`).join('')

/** Open Catmull-Rom spline through the points, sampled `steps` times per segment. */
export function smooth(pts: Pt[], steps = 8): Pt[] {
  const out = [pts[0]]
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)]
    const p1 = pts[i]
    const p2 = pts[i + 1]
    const p3 = pts[Math.min(pts.length - 1, i + 2)]
    for (let k = 1; k <= steps; k++) {
      const t = k / steps
      const f = (a: number, b: number, c: number, d: number) =>
        0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t)
      out.push({ x: f(p0.x, p1.x, p2.x, p3.x), y: f(p0.y, p1.y, p2.y, p3.y) })
    }
  }
  return out
}

const lengthOf = (pts: Pt[]) => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p.x - pts[i].x, p.y - pts[i].y), 0)

/** A centreline whose heading turns smoothly from a0 to a1, with a little tortuosity. */
function bend(rand: Rand, from: Pt, a0: number, a1: number, length: number, step = 6): Pt[] {
  const out = [from]
  let { x, y } = from
  let wobble = 0
  const n = Math.max(2, Math.round(length / step))
  for (let i = 1; i <= n; i++) {
    wobble = wobble * 0.7 + (rand() - 0.5) * 0.16
    const a = a0 + ((a1 - a0) * i) / n + wobble
    x += Math.cos(a) * step
    y += Math.sin(a) * step
    out.push({ x, y })
  }
  return out
}

interface Growth {
  rand: Rand
  vessels: Vessel[]
  /** Route from the neck to every branch end, with its generation. */
  routes: { pts: Pt[]; depth: number; beyond: boolean }[]
  /** Points along every vessel, to tell which territory a patch of tissue belongs to. */
  samples: (Pt & { beyond: boolean })[]
}

function addVessel(g: Growth, pts: Pt[], width: number, beyond: boolean, depth: number) {
  g.vessels.push({ d: polyline(pts), width, beyond, depth })
  for (const p of pts) g.samples.push({ ...p, beyond })
}

/** A branch that keeps curving the way it started, with small side twigs, splitting in two until it is thin
 * (diameters roughly by Murray's law). */
function branch(g: Growth, route: Pt[], a0: number, a1: number, length: number, width: number, depth: number, beyond: boolean, maxDepth: number) {
  const pts = bend(g.rand, route[route.length - 1], a0, a1, length)
  const here = [...route, ...pts.slice(1)]
  addVessel(g, pts, width, beyond, depth)
  g.routes.push({ pts: here, depth, beyond })
  if (depth >= 2 && width > 1.2) {
    for (let t = 1 + Math.floor(g.rand() * 2); t > 0; t--) {
      const i = Math.floor((0.3 + g.rand() * 0.5) * (pts.length - 1))
      const side = g.rand() < 0.5 ? -1 : 1
      const a = Math.atan2(pts[i + 1].y - pts[i].y, pts[i + 1].x - pts[i].x) + side * (0.7 + g.rand() * 0.5)
      addVessel(g, bend(g.rand, pts[i], a, a + side * 0.3, length * (0.25 + g.rand() * 0.2), 5), Math.max(0.8, width * 0.45), beyond, depth + 1)
    }
  }
  if (depth >= maxDepth || width < 1.1) return
  const turn = (a1 - a0) * 0.4
  const spread = 0.28 + g.rand() * 0.24
  branch(g, here, a1 - spread, a1 - spread + turn, length * (0.66 + g.rand() * 0.12), width * 0.78, depth + 1, beyond, maxDepth)
  branch(g, here, a1 + spread, a1 + spread + turn, length * (0.58 + g.rand() * 0.14), width * 0.68, depth + 1, beyond, maxDepth)
}

export function generateAngiogram(seed: number): Angiogram {
  const rand = seeded(seed)
  const ica = smooth(ICA)
  const m1 = smooth(M1)
  const aca = smooth(ACA)
  const g: Growth = { rand, vessels: [], routes: [], samples: [] }

  // The clot sits a third of the way along the first segment of the middle cerebral artery.
  const k = Math.round((m1.length - 1) * 0.36)
  const at = m1[k]
  const angle = Math.atan2(m1[k + 1].y - m1[k - 1].y, m1[k + 1].x - m1[k - 1].x)
  const toClot = [...ica, ...m1.slice(1, k + 1)]
  const toFork = [...toClot, ...m1.slice(k + 1)]

  addVessel(g, ica, 8.4, false, 0)
  addVessel(g, aca, 3.9, false, 0)
  addVessel(g, m1.slice(0, k + 1), 5.4, false, 0)
  addVessel(g, m1.slice(k), 5.4, true, 0)

  // Ophthalmic artery off the siphon, and the tiny lenticulostriate perforators rising from the first segment.
  addVessel(g, bend(rand, ica[ica.length - 17], -2.5, -2.9, 46, 5), 1.3, false, 0)
  for (let i = 0; i < 6; i++) {
    const idx = Math.round((0.12 + i * 0.14 + rand() * 0.04) * (m1.length - 1))
    const a0 = -Math.PI / 2 + (rand() - 0.5) * 0.5
    addVessel(g, bend(rand, m1[idx], a0, a0 + (rand() - 0.5) * 0.9, 32 + rand() * 30, 5), 1, idx > k, 1)
  }

  // Middle cerebral artery: the anterior temporal branch, then the superior and inferior divisions at the fork.
  branch(g, toFork.slice(0, toFork.length - 6), 0.95, 0.5, 96, 2.3, 1, true, 4)
  branch(g, toFork, -0.55, -1.15, 112, 3.9, 1, true, 5)
  branch(g, toFork, 0.28, -0.18, 104, 3.6, 1, true, 5)

  // Anterior cerebral artery: branches up the medial surface, and over the top of the hemisphere.
  const acaRoute = [...ica, ...aca.slice(1)]
  for (const f of [0.3, 0.5, 0.68, 0.85]) {
    const idx = Math.round(f * (aca.length - 1))
    branch(g, [...ica, ...aca.slice(1, idx + 1)], -0.8 - rand() * 0.3, -1.4, 52 + rand() * 30, 1.9, 2, false, 3)
  }
  branch(g, [...ica, ...aca.slice(1, Math.round(aca.length * 0.8))], -0.75, -0.05, 120, 2.4, 2, false, 4)

  // Capillary blush: jittered stipple inside the hemisphere, each dot belonging to the territory of its nearest vessel.
  const blushOpen: Pt[] = []
  const blushBeyond: Pt[][] = [[], [], []]
  for (let y = 66; y < 520; y += 13) {
    for (let x = 256; x < 748; x += 13) {
      const p = { x: x + (rand() - 0.5) * 10, y: y + (rand() - 0.5) * 10 }
      if (!inside(p, HEMISPHERE)) continue
      let best = g.samples[0]
      let bestD = Infinity
      for (const s of g.samples) {
        const d = (s.x - p.x) ** 2 + (s.y - p.y) ** 2
        if (d < bestD) {
          bestD = d
          best = s
        }
      }
      if (!best.beyond) blushOpen.push(p)
      else blushBeyond[Math.min(2, Math.floor(Math.hypot(p.x - at.x, p.y - at.y) / 120))].push(p)
    }
  }

  const clot = Array.from({ length: 10 }, (_, i) => {
    const a = (i / 10) * Math.PI * 2
    const r = 0.85 + rand() * 0.3
    const lx = Math.cos(a) * 9.5 * r
    const ly = Math.sin(a) * 4.8 * r
    return { x: lx * Math.cos(angle) - ly * Math.sin(angle), y: lx * Math.sin(angle) + ly * Math.cos(angle) }
  })
  const stent = Array.from({ length: 11 }, (_, i) => {
    const lx = -17 + i * 3.4
    const ly = i % 2 ? 4.4 : -4.4
    return { x: lx * Math.cos(angle) - ly * Math.sin(angle), y: lx * Math.sin(angle) + ly * Math.cos(angle) }
  })

  const pick = (depth: number, beyond: boolean) => g.routes.filter((r) => r.depth === depth && r.beyond === beyond)
  return {
    vessels: g.vessels,
    outline: closedSpline(HEMISPHERE),
    blush: { open: dots(blushOpen), beyond: blushBeyond.map(dots) },
    clot: { x: at.x, y: at.y, d: closedSpline(clot), stent: polyline(stent) },
    access: polyline(toClot),
    clotDistance: lengthOf(toClot),
    open: [acaRoute, ...pick(2, false).map((r) => r.pts)].map((pts) => polyline(pts)),
    blocked: [...pick(2, true), ...pick(3, true).filter((_, i) => i % 2 === 0)].map((r) => polyline(r.pts.slice(toClot.length - 1))),
  }
}
