// Living cortical tissue for the sign-in panel. Spikes leave the soma, run down the axon, cross the synapse and
// make the next cell fire; meanwhile a few cells go dark for good, as they do in an untreated stroke.
// Decorative only (aria-hidden); with reduced motion it is a still drawing.
import { useEffect, useMemo, useRef } from 'react'
import { FIELD, generateTissue, type Neuron } from './neurons'

const SEED = 20061
/** Spike speeds in drawing units per ms. Axons conduct faster than dendrites (stylised: real spikes are far faster). */
const AXON_SPEED = 0.26
const BACKPROP_SPEED = 0.2
const DENDRITE_SPEED = 0.14
const REFRACTORY_MS = 2600
/** Chance that a spike reaching a synapse makes the next cell fire. */
const HOP_P = 0.62
const NEAR_OPACITY = 0.5
const FAR_OPACITY = 0.15
const DEAD_OPACITY = 0.1
/** At most this share of the foreground cells dies: the first after a few seconds, then one every 8 s. */
const MAX_DEAD = 0.4
/** A travelling spike: a faint tail behind a bright head with a soft glow. */
const STREAK = [
  { dash: 90, width: 2.2, opacity: 0.25 },
  { dash: 22, width: 11, opacity: 0.16 },
  { dash: 22, width: 3.2, opacity: 1 },
]

function Ink({ n }: { n: Neuron }) {
  return (
    <>
      <path d={n.dendrites} />
      <path d={n.soma} />
      {n.spines && <path d={n.spines} fill="none" stroke="currentColor" strokeWidth={0.8} strokeLinecap="round" />}
      <path d={n.axon} fill="none" stroke="currentColor" strokeWidth={n.axonWidth} strokeLinecap="round" strokeLinejoin="round" />
      {n.boutons.map((b, k) => (
        <circle key={k} cx={b.x} cy={b.y} r={1.6} />
      ))}
    </>
  )
}

function Spike({ id, d, opacity }: { id: string; d: string; opacity: number }) {
  return (
    <g data-spike={id} opacity={opacity}>
      {STREAK.map((s) => (
        <path key={s.dash * 10 + s.width} d={d} strokeWidth={s.width} strokeOpacity={s.opacity} data-dash={s.dash} />
      ))}
    </g>
  )
}

/** Starts the activity on a rendered field; returns the cleanup. */
function animate(svg: SVGSVGElement, near: Neuron[]): () => void {
  const layer = svg.querySelector<SVGGElement>('[data-spikes]')!
  const cells = [...svg.querySelectorAll<SVGGElement>('[data-cell]')]
  const flashes = [...svg.querySelectorAll<SVGPathElement>('[data-flash]')]
  const spikes = new Map<string, { paths: { el: SVGPathElement; dash: number }[]; length: number; running: Animation[] }>()
  for (const g of layer.querySelectorAll<SVGGElement>('[data-spike]')) {
    const paths = [...g.querySelectorAll('path')].map((el) => ({ el, dash: Number(el.dataset.dash) }))
    const length = paths[0].el.getTotalLength()
    // One dash per path, parked just before the start; moving the offset slides it along and off the end.
    for (const { el, dash } of paths) {
      el.style.strokeDasharray = `${dash} ${length + dash + 2}`
      el.style.strokeDashoffset = `${dash + 1}`
    }
    spikes.set(g.dataset.spike!, { paths, length, running: [] })
  }
  layer.style.visibility = 'visible'

  let stopped = false
  const dead = new Set<number>()
  const lastFired = near.map(() => -Infinity)
  const alive = () => near.map((_, i) => i).filter((i) => !dead.has(i))
  const anyOf = (xs: number[]) => xs[Math.floor(Math.random() * xs.length)]

  const run = (id: string, speed: number, then?: () => void) => {
    const s = spikes.get(id)
    if (!s) return
    s.running.forEach((a) => a.cancel())
    // Same speed for every part of the streak, so the head and the tail stay together.
    s.running = s.paths.map(({ el, dash }) =>
      el.animate([{ strokeDashoffset: `${dash + 1}px` }, { strokeDashoffset: `${-s.length - 1}px` }], {
        duration: (s.length + dash + 2) / speed,
        easing: 'linear',
      }),
    )
    if (then)
      s.running[s.running.length - 1].onfinish = () => {
        if (!stopped) then()
      }
  }

  const fire = (i: number) => {
    const now = performance.now()
    if (stopped || dead.has(i) || now - lastFired[i] < REFRACTORY_MS) return
    lastFired[i] = now
    flashes[i].animate([{ opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 0 }], { duration: 900, easing: 'ease-out' })
    run(`p${i}`, BACKPROP_SPEED)
    run(`a${i}`, AXON_SPEED, () => {
      const t = near[i].target
      if (t && !dead.has(t.index) && Math.random() < HOP_P) run(`d${i}`, DENDRITE_SPEED, () => fire(t.index))
    })
  }

  let spontaneous = window.setTimeout(function tick() {
    if (!document.hidden) fire(anyOf(alive()))
    spontaneous = window.setTimeout(tick, 900 + Math.random() * 1300)
  }, 300)

  let dying = window.setTimeout(function die() {
    const i = anyOf(alive())
    fire(i) // one last discharge before it goes quiet
    dead.add(i)
    cells[i].animate([{ opacity: NEAR_OPACITY }, { opacity: DEAD_OPACITY }], { duration: 5000, delay: 600, easing: 'ease-in', fill: 'forwards' })
    if (dead.size < Math.round(near.length * MAX_DEAD)) dying = window.setTimeout(die, 8000)
  }, 7000)

  // Moving the pointer through the tissue fires the cell under it.
  const onMove = (e: PointerEvent) => {
    const m = svg.getScreenCTM()
    if (!m) return
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse())
    let best = -1
    let bestD = 70
    near.forEach((n, i) => {
      const d = Math.hypot(n.x - p.x, n.y - p.y)
      if (d < bestD && !dead.has(i)) {
        best = i
        bestD = d
      }
    })
    if (best >= 0) fire(best)
  }
  svg.addEventListener('pointermove', onMove)

  return () => {
    stopped = true
    window.clearTimeout(spontaneous)
    window.clearTimeout(dying)
    svg.removeEventListener('pointermove', onMove)
    svg.getAnimations({ subtree: true }).forEach((a) => a.cancel())
    layer.style.visibility = ''
  }
}

/** Cortical neurons drawn in ink (currentColor), firing and passing spikes on. Covers its box. */
export function NeuronField({ className }: { className?: string }) {
  const tissue = useMemo(() => generateTissue(SEED), [])
  const ref = useRef<SVGSVGElement>(null)

  useEffect(() => {
    if (!ref.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    return animate(ref.current, tissue.near)
  }, [tissue])

  return (
    <svg
      ref={ref}
      viewBox={`0 0 ${FIELD.width} ${FIELD.height}`}
      preserveAspectRatio="xMidYMid slice"
      aria-hidden
      className={className}
    >
      <g opacity={FAR_OPACITY} fill="currentColor">
        {tissue.far.map((n, i) => (
          <Ink key={i} n={n} />
        ))}
      </g>
      {tissue.near.map((n, i) => (
        <g key={i} data-cell={i} opacity={NEAR_OPACITY} fill="currentColor">
          <Ink n={n} />
        </g>
      ))}
      <g data-spikes="" visibility="hidden" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        {tissue.near.map((n, i) => (
          <g key={i}>
            {n.apicalRoute && <Spike id={`p${i}`} d={n.apicalRoute} opacity={0.45} />}
            <Spike id={`a${i}`} d={n.axonRoute} opacity={1} />
            {n.target && <Spike id={`d${i}`} d={n.target.route} opacity={0.75} />}
          </g>
        ))}
        {tissue.near.map((n, i) => (
          <path key={i} data-flash={i} d={n.soma} opacity={0} fill="currentColor" strokeWidth={18} strokeOpacity={0.14} />
        ))}
      </g>
    </svg>
  )
}
