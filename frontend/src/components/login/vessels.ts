// A coronal section of the brain through the basal ganglia, under a left carotid angiogram in frontal view. The left
// hemisphere is drawn on the right, as radiology shows it: the internal carotid artery climbs through its siphon, the
// anterior cerebral artery runs up the midline, and the middle cerebral artery runs out to the insula and over the
// convexity, with a clot in its first segment. Anatomy and main trunks are placed by hand; sulci and smaller branches
// grow. Pure and seeded: the same seed always draws the same brain.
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
  /** Outline of the section: both hemispheres, the longitudinal fissure between them down to the corpus callosum. */
  outline: string
  /** The left hemisphere alone, closed along the midline: the injected side, which its vessels must stay in. */
  hemisphere: string
  /** Sulci, Sylvian fissures and deep structures: lateral ventricles, caudate and lentiform nuclei, claustrum. */
  folds: string
  /** Capillary blush as stipple (zero-length segments drawn with round caps) over the left hemisphere's grey matter:
   * the anterior cerebral territory, and the middle cerebral territory in three bands outwards from the clot, for the
   * refill wave. */
  blush: { open: string; beyond: string[] }
  /** The clot (centre, direction of the vessel) and the stent retriever, both drawn around 0,0. */
  clot: { x: number; y: number; d: string; stent: string }
  /** From the neck up to the clot: the catheter's way in and the clot's way out. */
  access: string
  /** How far the clot sits along `access`, so flow past it can stay in step with the flow up to it. */
  clotDistance: number
  /** Flow that never meets the clot, from the neck: up the anterior cerebral artery, then into each of its branches. */
  open: string[]
  /** Flow past the clot into the middle cerebral branches (from the clot). */
  blocked: string[]
}

/** The midline. The left hemisphere is placed by hand to the right of it; the right hemisphere mirrors it. */
const MID = 400
const mirror = (pts: Pt[]) => pts.map((p) => ({ x: 2 * MID - p.x, y: p.y }))

// Hand-placed in the 800 × 640 drawing, for the left hemisphere.
/** Its surface: from the callosal sulcus up the medial side of the fissure, over the convexity, past the Sylvian
 * fissure, round the temporal lobe and along the base to the midline. */
const SURFACE: Pt[] = [
  { x: 434, y: 210 },
  { x: 420, y: 202 },
  { x: 408, y: 193 },
  { x: 403, y: 178 },
  { x: 403, y: 150 },
  { x: 403, y: 120 },
  { x: 404, y: 90 },
  { x: 408, y: 66 },
  { x: 418, y: 52 },
  { x: 436, y: 45 },
  { x: 462, y: 42 },
  { x: 500, y: 44 },
  { x: 540, y: 54 },
  { x: 580, y: 72 },
  { x: 616, y: 98 },
  { x: 645, y: 130 },
  { x: 666, y: 168 },
  { x: 679, y: 210 },
  { x: 684, y: 250 },
  { x: 682, y: 276 },
  { x: 674, y: 292 },
  { x: 682, y: 312 },
  { x: 686, y: 342 },
  { x: 680, y: 378 },
  { x: 664, y: 410 },
  { x: 640, y: 436 },
  { x: 608, y: 452 },
  { x: 570, y: 458 },
  { x: 532, y: 452 },
  { x: 504, y: 440 },
  { x: 488, y: 422 },
  { x: 480, y: 398 },
  { x: 482, y: 378 },
  { x: 472, y: 364 },
  { x: 456, y: 356 },
  { x: 436, y: 356 },
  { x: 418, y: 360 },
  { x: 406, y: 364 },
  { x: MID, y: 365 },
]
/** Sulci: where they leave the surface (an index into SURFACE), how deep they go, and how far they lean off square. */
const SULCI: [at: number, depth: number, lean: number][] = [
  [4, 44, 0], // cingulate
  [5.8, 28, 0.1],
  [10.5, 62, 0.15], // superior frontal
  [12.6, 28, 0],
  [13.9, 36, 0.1],
  [16.2, 56, 0.15], // inferior frontal
  [18.2, 26, 0],
  [22, 46, 0.15], // superior temporal
  [24, 38, -0.25], // inferior temporal
  [26.6, 32, 0], // occipitotemporal
  [28.6, 32, 0.25], // collateral
]
/** The Sylvian fissure: its stem in from the lateral surface, the cleft over the insula, and its deep part at the
 * base, where the middle cerebral artery comes in. */
const SYLVIAN: Pt[][] = [
  [
    { x: 674, y: 292 },
    { x: 640, y: 294 },
    { x: 600, y: 294 },
    { x: 568, y: 292 },
    { x: 558, y: 290 },
  ],
  [
    { x: 545, y: 226 },
    { x: 553, y: 238 },
    { x: 558, y: 256 },
    { x: 560, y: 278 },
    { x: 558, y: 300 },
    { x: 552, y: 320 },
    { x: 542, y: 336 },
  ],
  [
    { x: 472, y: 364 },
    { x: 488, y: 355 },
    { x: 506, y: 348 },
  ],
]
/** Frontal horn of the lateral ventricle, roofed by the corpus callosum, walled off from its twin by the septum. */
const VENTRICLE: Pt[] = [
  { x: 404, y: 224 },
  { x: 420, y: 222 },
  { x: 436, y: 225 },
  { x: 450, y: 232 },
  { x: 443, y: 241 },
  { x: 431, y: 251 },
  { x: 419, y: 262 },
  { x: 408, y: 271 },
  { x: 404, y: 258 },
  { x: 404, y: 240 },
]
/** Head of the caudate nucleus, bulging into the ventricle. */
const CAUDATE: Pt[] = [
  { x: 453, y: 235 },
  { x: 467, y: 243 },
  { x: 473, y: 259 },
  { x: 466, y: 276 },
  { x: 451, y: 285 },
  { x: 433, y: 285 },
  { x: 420, y: 277 },
  { x: 423, y: 266 },
  { x: 435, y: 254 },
  { x: 447, y: 244 },
]
/** Lentiform nucleus, across the internal capsule from the caudate. */
const LENTIFORM: Pt[] = [
  { x: 510, y: 236 },
  { x: 522, y: 256 },
  { x: 527, y: 282 },
  { x: 523, y: 306 },
  { x: 512, y: 328 },
  { x: 492, y: 330 },
  { x: 470, y: 308 },
  { x: 480, y: 276 },
  { x: 496, y: 250 },
]
const TEMPORAL_HORN: Pt[] = [
  { x: 500, y: 393 },
  { x: 514, y: 386 },
  { x: 529, y: 389 },
  { x: 515, y: 396 },
]
/** Open lines: the medullary lamina between putamen and pallidum, and the claustrum. */
const LINES: Pt[][] = [
  [
    { x: 499, y: 248 },
    { x: 507, y: 286 },
    { x: 499, y: 329 },
  ],
  [
    { x: 535, y: 238 },
    { x: 540, y: 266 },
    { x: 540, y: 292 },
    { x: 535, y: 318 },
  ],
]

// Vessel centrelines.
const ICA: Pt[] = [
  { x: 476, y: 713 },
  { x: 472, y: 613 },
  { x: 468, y: 540 },
  { x: 452, y: 512 },
  { x: 442, y: 486 },
  { x: 446, y: 456 },
  { x: 462, y: 436 },
  { x: 474, y: 416 },
  { x: 466, y: 392 },
  { x: 456, y: 370 },
]
/** Out along the base to the limen of the insula. */
const M1: Pt[] = [
  { x: 456, y: 370 },
  { x: 472, y: 363 },
  { x: 489, y: 356 },
  { x: 506, y: 349 },
  { x: 523, y: 342 },
  { x: 540, y: 336 },
]
/** The superior division climbing the insula. */
const M2: Pt[] = [
  { x: 540, y: 336 },
  { x: 554, y: 321 },
  { x: 561, y: 300 },
  { x: 563, y: 277 },
  { x: 560, y: 255 },
  { x: 554, y: 236 },
  { x: 548, y: 224 },
]
/** In to the midline, then up it: in front of the septum and in the fissure over the corpus callosum. */
const ACA: Pt[] = [
  { x: 456, y: 370 },
  { x: 440, y: 364 },
  { x: 424, y: 357 },
  { x: 410, y: 348 },
  { x: 403, y: 330 },
  { x: 401, y: 300 },
  { x: 401, y: 260 },
  { x: 401, y: 220 },
  { x: 401, y: 180 },
  { x: 401, y: 140 },
  { x: 402, y: 100 },
  { x: 405, y: 70 },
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

/** The hemisphere's surface, dipping where each sulcus starts, and the sulci folding in from there. */
function folded(rand: Rand): { surface: Pt[]; sulci: Pt[][] } {
  const surface = smooth(SURFACE)
  const sulci = SULCI.map(([at, depth, lean]) => {
    const i = Math.round(at * 8) // smooth() puts 8 steps between hand-placed points
    // Square to the surface, into the hemisphere (the surface runs clockwise, so inwards is to its right).
    const a = Math.atan2(surface[i + 1].y - surface[i - 1].y, surface[i + 1].x - surface[i - 1].x) + Math.PI / 2
    for (let j = -3; j <= 3; j++) {
      const dip = 5 * Math.exp((-j * j) / 3)
      surface[i + j] = { x: surface[i + j].x + Math.cos(a) * dip, y: surface[i + j].y + Math.sin(a) * dip }
    }
    return bend(rand, surface[i], a + lean, a + lean + (rand() - 0.5), depth * (0.85 + rand() * 0.3), 4)
  })
  return { surface, sulci }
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

  // The section: two hemispheres folded alike but not quite the same, joined across the top of the corpus callosum
  // (at the bottom of the fissure, from one callosal sulcus to the other).
  const left = folded(rand)
  const right = folded(rand)
  const [start] = SURFACE
  const callosum = { x: MID, y: 203 }
  const rim = [...left.surface, ...mirror(right.surface).reverse(), ...smooth([...mirror([start]), callosum, start]).slice(1, -1)]
  const hemisphere = [...left.surface, callosum]
  const sylvian = SYLVIAN.map((pts) => smooth(pts))
  const lines = [...sylvian, ...LINES.map((pts) => smooth(pts))]
  const folds =
    [...left.sulci, ...right.sulci.map(mirror), ...lines, ...lines.map(mirror)].map(polyline).join('') +
    [VENTRICLE, CAUDATE, LENTIFORM, TEMPORAL_HORN].flatMap((pts) => [closedSpline(pts), closedSpline(mirror(pts))]).join('')

  const ica = smooth(ICA)
  const m1 = smooth(M1)
  const m2 = smooth(M2)
  const aca = smooth(ACA)
  const g: Growth = { rand, vessels: [], routes: [], samples: [] }

  // The clot sits a third of the way along the first segment of the middle cerebral artery.
  const k = Math.round((m1.length - 1) * 0.36)
  const at = m1[k]
  const angle = Math.atan2(m1[k + 1].y - m1[k - 1].y, m1[k + 1].x - m1[k - 1].x)
  const toClot = [...ica, ...m1.slice(1, k + 1)]
  const toLimen = [...toClot, ...m1.slice(k + 1)]
  const toInsulaTop = [...toLimen, ...m2.slice(1)]

  addVessel(g, ica, 8.4, false, 0)
  addVessel(g, aca, 3.9, false, 0)
  addVessel(g, m1.slice(0, k + 1), 5.4, false, 0)
  addVessel(g, m1.slice(k), 5.4, true, 0)
  addVessel(g, m2, 3.6, true, 1)

  // The lenticulostriate perforators, rising from the first segment into the basal ganglia, bowing to the midline.
  for (let i = 0; i < 6; i++) {
    const idx = Math.round((0.12 + i * 0.14 + rand() * 0.04) * (m1.length - 1))
    const a0 = -Math.PI / 2 + (rand() - 0.5) * 0.4
    addVessel(g, bend(rand, m1[idx], a0, a0 - 0.2 - rand() * 0.5, 56 + rand() * 30, 5), 1, idx > k, 1)
  }

  // Middle cerebral artery: three branches off the insula, fanning up over the frontal and parietal convexity, the
  // inferior division down over the temporal lobe, and the anterior temporal branch off the first segment.
  const upInsula = (f: number) => toInsulaTop.slice(0, toLimen.length + Math.round(f * (m2.length - 1)))
  branch(g, toInsulaTop, -1.4, -1.7, 80, 2.6, 2, true, 4)
  branch(g, upInsula(0.8), -0.5, -1.6, 120, 2.8, 2, true, 5)
  branch(g, upInsula(0.45), 0.1, -1, 130, 2.8, 2, true, 5)
  branch(g, toLimen, 0.5, 1.4, 110, 3.1, 1, true, 5)
  branch(g, toLimen.slice(0, toLimen.length - 10), 1.1, 1.9, 70, 2, 1, true, 4)

  // Anterior cerebral artery: branches up the medial surface, and one arching over the top of the hemisphere.
  const acaRoute = [...ica, ...aca.slice(1)]
  const upAca = (f: number) => [...ica, ...aca.slice(1, Math.round(f * (aca.length - 1)) + 1)]
  for (const f of [0.74, 0.84, 0.94]) branch(g, upAca(f), -0.7 - rand() * 0.3, -1.3, 50 + rand() * 25, 1.9, 2, false, 3)
  branch(g, upAca(0.88), -1.1, 0.1, 110, 2.4, 2, false, 3)

  // Capillary blush: jittered stipple over the left hemisphere's grey matter (the cortex along its surface and
  // folds, the caudate and the lentiform nucleus), each dot in the territory of its nearest vessel.
  const cortex = [...left.surface, ...left.sulci.flat(), ...sylvian.flat()]
  // Every other point along the vessels is plenty to tell territories apart, at half the cost.
  const along = g.samples.filter((_, i) => i % 2 === 0)
  const blushOpen: Pt[] = []
  const blushBeyond: Pt[][] = [[], [], []]
  for (let y = 40; y < 462; y += 5) {
    for (let x = MID; x < 690; x += 5) {
      const p = { x: x + (rand() - 0.5) * 4, y: y + (rand() - 0.5) * 4 }
      if (!inside(p, hemisphere)) continue
      const grey = cortex.some((c) => (c.x - p.x) ** 2 + (c.y - p.y) ** 2 < 121) || inside(p, CAUDATE) || inside(p, LENTIFORM)
      if (!grey) continue
      let best = along[0]
      let bestD = Infinity
      for (const s of along) {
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
    outline: `${polyline(rim)}Z`,
    hemisphere: `${polyline(hemisphere)}Z`,
    folds,
    blush: { open: dots(blushOpen), beyond: blushBeyond.map(dots) },
    clot: { x: at.x, y: at.y, d: closedSpline(clot), stent: polyline(stent) },
    access: polyline(toClot),
    clotDistance: lengthOf(toClot),
    open: [acaRoute, ...pick(2, false).map((r) => r.pts)].map((pts) => polyline(pts)),
    blocked: [...pick(2, true), ...pick(3, true).filter((_, i) => i % 2 === 0)].map((r) => polyline(r.pts.slice(toClot.length - 1))),
  }
}
