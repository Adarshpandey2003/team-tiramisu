// Procedural cortical tissue in the manner of Cajal's drawings: pyramidal and stellate neurons with tapered,
// spiny dendrites, thin axons and synaptic boutons. Pure and seeded: the same seed always draws the same tissue.

export interface Pt {
  x: number
  y: number
}

export interface Neuron {
  x: number
  y: number
  /** Soma outline (filled); also the shape that lights up when the cell fires. */
  soma: string
  /** Every dendrite as a tapered filled ribbon, in one path. */
  dendrites: string
  /** Dendritic spines (stroked, very thin). Empty for the faint background cells. */
  spines: string
  /** Axon and its collaterals (stroked). */
  axon: string
  axonWidth: number
  boutons: Pt[]
  /** Centreline a spike runs along: out of the soma, down the axon. */
  axonRoute: string
  /** Centreline up the apical dendrite (pyramidal cells only), for the back-propagating spike. */
  apicalRoute: string | null
  /** The cell this axon synapses on, and the dendrite route from that synapse into its soma. */
  target: { index: number; route: string } | null
}

export interface Tissue {
  /** Foreground cells: drawn darker, fire, connect, and can die. */
  near: Neuron[]
  /** Background cells: faint and still, for depth. */
  far: Neuron[]
}

/** Drawing size in viewBox units; the field is scaled to cover its box. */
export const FIELD = { width: 800, height: 640 }

export type Rand = () => number

/** Small, fast, seeded PRNG (mulberry32). */
export function seeded(seed: number): Rand {
  let s = seed | 0
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const n1 = (v: number) => Math.round(v * 10) / 10
const xy = (p: Pt) => `${n1(p.x)} ${n1(p.y)}`
export const polyline = (pts: Pt[]) => `M${pts.map(xy).join('L')}`
const heading = (pts: Pt[]) => {
  const a = pts[pts.length - 2]
  const b = pts[pts.length - 1]
  return Math.atan2(b.y - a.y, b.x - a.x)
}

/** A wandering centreline: fixed steps, the direction drifting and then easing back towards the heading. */
function walk(rand: Rand, from: Pt, angle: number, length: number, wobble: number, step = 5): Pt[] {
  const out = [from]
  let a = angle
  let turn = 0
  let { x, y } = from
  const n = Math.max(2, Math.round(length / step))
  for (let i = 0; i < n; i++) {
    turn = turn * 0.6 + (rand() - 0.5) * wobble
    a += turn + (angle - a) * 0.1
    x += Math.cos(a) * step
    y += Math.sin(a) * step
    out.push({ x, y })
  }
  return out
}

/** Unit normal of a polyline at point i. */
function normalAt(pts: Pt[], i: number): Pt {
  const a = pts[Math.max(0, i - 1)]
  const b = pts[Math.min(pts.length - 1, i + 1)]
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1
  return { x: -(b.y - a.y) / len, y: (b.x - a.x) / len }
}

/** A centreline widened into a filled ribbon tapering from w0 to w1. */
function ribbon(pts: Pt[], w0: number, w1: number): string {
  const left: Pt[] = []
  const right: Pt[] = []
  pts.forEach((p, i) => {
    const nrm = normalAt(pts, i)
    const h = (w0 + (w1 - w0) * (i / (pts.length - 1))) / 2
    left.push({ x: p.x + nrm.x * h, y: p.y + nrm.y * h })
    right.push({ x: p.x - nrm.x * h, y: p.y - nrm.y * h })
  })
  return `${polyline([...left, ...right.reverse()])}Z`
}

/** Closed Catmull-Rom spline through the points, as cubic Béziers. */
export function closedSpline(pts: Pt[]): string {
  const n = pts.length
  let d = `M${xy(pts[0])}`
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n]
    const p1 = pts[i]
    const p2 = pts[(i + 1) % n]
    const p3 = pts[(i + 2) % n]
    const c1 = { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 }
    const c2 = { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 }
    d += `C${xy(c1)} ${xy(c2)} ${xy(p2)}`
  }
  return `${d}Z`
}

interface Growth {
  rand: Rand
  scale: number
  withSpines: boolean
  ribbons: string[]
  spines: string[]
  /** For every dendrite tip: the route from the soma centre out to it. */
  tips: Pt[][]
}

/** Spines along a branch: short ticks on alternating sides, leaning outwards. */
function addSpines(g: Growth, pts: Pt[], w0: number, w1: number) {
  for (let i = 2; i < pts.length - 1; i += 2) {
    if (g.rand() < 0.3) continue
    const nrm = normalAt(pts, i)
    const side = i % 4 === 0 ? 1 : -1
    const half = (w0 + (w1 - w0) * (i / (pts.length - 1))) / 2
    const len = (2 + g.rand() * 1.8) * g.scale
    const tx = -nrm.y * side
    const ty = nrm.x * side
    const sx = pts[i].x + nrm.x * half * side
    const sy = pts[i].y + nrm.y * half * side
    g.spines.push(`M${n1(sx)} ${n1(sy)}l${n1((nrm.x * side + tx * 0.35) * len)} ${n1((nrm.y * side + ty * 0.35) * len)}`)
  }
}

/** Grow a dendrite branch from the end of `route`; it may fork, recursively, thinning as it goes. */
function grow(g: Growth, route: Pt[], angle: number, length: number, width: number, order: number, maxOrder: number) {
  const pts = walk(g.rand, route[route.length - 1], angle, length, 0.22)
  const split = order < maxOrder && length > 14
  const end = split ? width * 0.7 : 0.45 * g.scale
  g.ribbons.push(ribbon(pts, width, end))
  if (g.withSpines) addSpines(g, pts, width, end)
  const here = [...route, ...pts.slice(1)]
  if (!split) {
    g.tips.push(here)
    return
  }
  const a = heading(pts)
  if (g.rand() < 0.65) {
    const spread = 0.3 + g.rand() * 0.4
    grow(g, here, a - spread, length * (0.6 + g.rand() * 0.2), end, order + 1, maxOrder)
    grow(g, here, a + spread, length * (0.6 + g.rand() * 0.2), end, order + 1, maxOrder)
  } else {
    grow(g, here, a + (g.rand() - 0.5) * 0.5, length * (0.7 + g.rand() * 0.2), end, order + 1, maxOrder)
  }
}

interface Cell {
  c: Pt
  soma: string
  dendrites: string
  spines: string
  /** Bottom of the soma, where the axon leaves. */
  hillock: Pt
  apical: Pt[] | null
  /** Routes from the soma to the tips an incoming axon may synapse on. */
  inputs: Pt[][]
}

const PYRAMID: [number, number][] = [
  [0, -1.6],
  [0.6, -0.55],
  [1, 0.5],
  [0.35, 0.92],
  [-0.35, 0.92],
  [-1, 0.5],
  [-0.6, -0.55],
]

function buildCell(rand: Rand, c: Pt, scale: number, pyramidal: boolean, withSpines: boolean): Cell {
  const r = (7.5 + rand() * 2.5) * scale
  const tilt = (rand() - 0.5) * 0.35
  const cos = Math.cos(tilt)
  const sin = Math.sin(tilt)
  const place = ([px, py]: [number, number]): Pt => ({ x: c.x + (px * cos - py * sin) * r, y: c.y + (px * sin + py * cos) * r })
  const outline = pyramidal
    ? PYRAMID.map(([px, py]) => place([px + (rand() - 0.5) * 0.14, py + (rand() - 0.5) * 0.14]))
    : Array.from({ length: 7 }, (_, i) => {
        const a = (i / 7) * Math.PI * 2
        const k = 0.85 + rand() * 0.3
        return place([Math.cos(a) * k, Math.sin(a) * k])
      })

  const g: Growth = { rand, scale, withSpines, ribbons: [], spines: [], tips: [] }
  let apical: Pt[] | null = null

  if (pyramidal) {
    // The apical dendrite climbs towards the surface, with oblique branches and a tuft at the top.
    const up = -Math.PI / 2 + tilt
    const shaft = walk(rand, outline[0], up, (130 + rand() * 90) * scale, 0.08, 6)
    g.ribbons.push(ribbon(shaft, 3.4 * scale, 1.4 * scale))
    if (withSpines) addSpines(g, shaft, 3.4 * scale, 1.4 * scale)
    apical = [c, ...shaft]
    const obliques = 2 + Math.floor(rand() * 3)
    for (let k = 0; k < obliques; k++) {
      const i = Math.floor((0.25 + rand() * 0.55) * (shaft.length - 1))
      const side = rand() < 0.5 ? -1 : 1
      grow(g, [c, ...shaft.slice(0, i + 1)], up + side * (0.8 + rand() * 0.5), (22 + rand() * 30) * scale, 1.3 * scale, 1, 2)
    }
    const tuft = 2 + Math.floor(rand() * 2)
    for (let k = 0; k < tuft; k++) {
      grow(g, apical, up + (k - (tuft - 1) / 2) * (0.55 + rand() * 0.3), (30 + rand() * 35) * scale, 1.4 * scale, 1, 3)
    }
  }

  // Basal dendrites fan out around the base (pyramidal), or all round (stellate). These take the input synapses.
  const firstInput = g.tips.length
  const count = pyramidal ? 4 + Math.floor(rand() * 3) : 5 + Math.floor(rand() * 3)
  const offset = rand() * Math.PI * 2
  for (let k = 0; k < count; k++) {
    const slot = (k + 0.5 + (rand() - 0.5) * 0.5) / count
    const a = pyramidal ? Math.PI * (-0.08 + 1.16 * slot) + tilt : offset + slot * Math.PI * 2
    const from = { x: c.x + Math.cos(a) * r * 0.9, y: c.y + Math.sin(a) * r * 0.8 }
    grow(g, [c, from], a, (32 + rand() * 40) * scale, (pyramidal ? 2.3 : 2.1) * scale, 0, 2)
  }

  return {
    c,
    soma: closedSpline(outline),
    dendrites: g.ribbons.join(''),
    spines: g.spines.join(''),
    hillock: place([0, 0.95]),
    apical,
    inputs: g.tips.slice(firstInput),
  }
}

/** Best-candidate sampling: each new point is the candidate farthest from those already placed. */
function scatter(rand: Rand, count: number, box: { x0: number; x1: number; y0: number; y1: number }): Pt[] {
  const pts: Pt[] = []
  for (let i = 0; i < count; i++) {
    let best: Pt = { x: 0, y: 0 }
    let bestD = -1
    for (let k = 0; k < 24; k++) {
      const p = { x: box.x0 + rand() * (box.x1 - box.x0), y: box.y0 + rand() * (box.y1 - box.y0) }
      const d = pts.reduce((m, q) => Math.min(m, Math.hypot(p.x - q.x, p.y - q.y)), Infinity)
      if (d > bestD) {
        bestD = d
        best = p
      }
    }
    pts.push(best)
  }
  return pts
}

const bezier = (p0: Pt, p1: Pt, p2: Pt, p3: Pt, t: number): Pt => {
  const u = 1 - t
  return {
    x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
    y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
  }
}

/** The axon: down out of the hillock, then curving in to synapse on a tip, with one or two short collaterals. */
function wire(rand: Rand, cell: Cell, scale: number, tip: Pt | null, from: Pt | null) {
  const boutons: Pt[] = []
  let d: string
  let pts: Pt[]
  if (tip && from) {
    // Leave the hillock downwards but leaning towards the target, so the axon sweeps round in one wide arc.
    const dist = Math.hypot(tip.x - cell.hillock.x, tip.y - cell.hillock.y)
    const lean = ((tip.x - cell.hillock.x) / dist) * 0.8 + (rand() - 0.5) * 0.2
    const reach = (dist * (0.4 + rand() * 0.1)) / Math.hypot(lean, 1)
    const p1 = { x: cell.hillock.x + lean * reach, y: cell.hillock.y + reach }
    const out = Math.atan2(tip.y - from.y, tip.x - from.x)
    const p2 = { x: tip.x + Math.cos(out) * 50, y: tip.y + Math.sin(out) * 50 }
    d = `M${xy(cell.hillock)}C${xy(p1)} ${xy(p2)} ${xy(tip)}`
    pts = Array.from({ length: 24 }, (_, i) => bezier(cell.hillock, p1, p2, tip, i / 23))
    boutons.push(tip)
  } else {
    pts = walk(rand, cell.hillock, Math.PI / 2 + (rand() - 0.5) * 0.3, (60 + rand() * 60) * scale + (tip ? 0 : FIELD.height), 0.06, 8)
    d = polyline(pts)
  }
  const route = d
  const collaterals = 1 + Math.floor(rand() * 2)
  for (let k = 0; k < collaterals; k++) {
    const i = Math.floor((0.3 + rand() * 0.35) * (pts.length - 1))
    const side = rand() < 0.5 ? -1 : 1
    const branch = walk(rand, pts[i], heading(pts.slice(0, i + 2)) + side * (0.9 + rand() * 0.5), (16 + rand() * 22) * scale, 0.15, 4)
    d += polyline(branch)
    boutons.push(branch[branch.length - 1])
  }
  return { d, route, boutons }
}

/** Ten connected foreground neurons over fourteen faint background ones. */
export function generateTissue(seed: number): Tissue {
  const rand = seeded(seed)
  const nearAt = scatter(rand, 10, { x0: 60, x1: 740, y0: 250, y1: 590 })
  const farAt = scatter(rand, 14, { x0: 10, x1: 790, y0: 150, y1: 640 })
  const near = nearAt.map((c) => buildCell(rand, c, 0.9 + rand() * 0.2, rand() < 0.75, true))
  const far = farAt.map((c) => buildCell(rand, c, 0.55 + rand() * 0.2, rand() < 0.7, false))

  const nearNeurons: Neuron[] = near.map((cell, i) => {
    // Synapse on a nearby cell, on the input tip closest to this one; distant or lonely cells project out of view.
    const options = near
      .map((other, j) => ({ j, d: Math.hypot(other.c.x - cell.c.x, other.c.y - cell.c.y) }))
      .filter((o) => o.j !== i && o.d > 110 && o.d < 360)
      .sort((a, b) => a.d - b.d)
      .slice(0, 3)
    const pick = options.length ? options[Math.floor(rand() * options.length)] : null
    const input = pick
      ? near[pick.j].inputs.reduce((best, route) => {
          const t = route[route.length - 1]
          const b = best[best.length - 1]
          return Math.hypot(t.x - cell.c.x, t.y - cell.c.y) < Math.hypot(b.x - cell.c.x, b.y - cell.c.y) ? route : best
        })
      : null
    const tip = input ? input[input.length - 1] : null
    const axon = wire(rand, cell, 1, tip, pick ? near[pick.j].c : null)
    return {
      x: cell.c.x,
      y: cell.c.y,
      soma: cell.soma,
      dendrites: cell.dendrites,
      spines: cell.spines,
      axon: axon.d,
      axonWidth: 1,
      boutons: axon.boutons,
      axonRoute: axon.route,
      apicalRoute: cell.apical ? polyline(cell.apical) : null,
      target: pick && input ? { index: pick.j, route: polyline([...input].reverse()) } : null,
    }
  })

  const farNeurons: Neuron[] = far.map((cell) => {
    const axon = wire(rand, cell, 0.6, null, null)
    return {
      x: cell.c.x,
      y: cell.c.y,
      soma: cell.soma,
      dendrites: cell.dendrites,
      spines: '',
      axon: axon.d,
      axonWidth: 0.7,
      boutons: axon.boutons,
      axonRoute: axon.route,
      apicalRoute: null,
      target: null,
    }
  })

  return { near: nearNeurons, far: farNeurons }
}
