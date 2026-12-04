// Hospital scene: a carotid angiogram over a coronal section of the brain. A clot blocks the middle cerebral artery and
// the tissue beyond it gets no blood; then a thrombectomy pulls the clot out (or, at a stroke unit, lysis dissolves
// it) and the branches refill.
import { Text } from '@astryxdesign/core/Text'
import { useEffect, useId, useMemo, useRef } from 'react'
import { cue, drawFrames, endOf, legFrames, show, storyboard } from './motion'
import { generateAngiogram } from './vessels'

const PERIOD = 16000
/** One bolus of blood per heartbeat (70 a minute), boluses SPACING units apart. */
const BEAT = 860
const BOLUS = 10
const SPACING = 150
const VESSEL = 0.72
const GHOST = 0.1
const BLUSH = 0.24
const NO_BLUSH = 0.04

export type Treatment = 'thrombectomy' | 'lysis'

const STORY: Record<Treatment, { reflow: number; refill: number; fix: string }> = {
  thrombectomy: { reflow: 8600, refill: 8800, fix: 'Thrombectomy: a stent retriever pulls the clot out' },
  lysis: { reflow: 8400, refill: 8600, fix: 'Lysis: the drug dissolves the clot' },
}

export function VesselScene({ treatment }: { treatment: Treatment }) {
  const a = useMemo(() => generateAngiogram(7), [])
  const ref = useRef<HTMLDivElement>(null)
  const clip = `tib-hemisphere-${useId().replace(/[^\w-]/g, '')}`
  const depths = [...new Set(a.vessels.filter((v) => v.beyond).map((v) => v.depth))]
  const [acaFlow, ...branchFlows] = a.open
  const story = STORY[treatment]

  useEffect(
    () =>
      storyboard(ref.current, (root) => {
        const P = PERIOD
        const one = <T extends Element>(s: string) => root.querySelector<T>(s)!
        const all = <T extends Element>(s: string) => [...root.querySelectorAll<T>(s)]
        cue(one('[data-scene]'), P, [[0, { opacity: 0 }], [600, { opacity: 1 }], [P - 600, { opacity: 1 }], [P, { opacity: 0 }]])

        // Blood: a bolus every heartbeat, in step across every branch (each stream starts at its own distance).
        one<SVGGElement>('[data-flow]').style.visibility = 'visible'
        for (const el of all<SVGPathElement>('[data-from]')) {
          const from = Number(el.dataset.from)
          el.style.strokeDasharray = `${BOLUS} ${SPACING - BOLUS}`
          el.animate([{ strokeDashoffset: `${from}px` }, { strokeDashoffset: `${from - SPACING}px` }], { duration: BEAT, iterations: Infinity })
        }
        cue(one('[data-flow-beyond]'), P, [[0, { opacity: 0 }], [story.reflow, { opacity: 0, easing: 'ease-in' }], [story.reflow + 900, { opacity: 1 }], [P, { opacity: 1 }]])
        for (const el of all<SVGGElement>('[data-refill]')) {
          const t = story.refill + Number(el.dataset.refill) * 220
          cue(el, P, [[0, { opacity: GHOST }], [t, { opacity: GHOST, easing: 'ease-out' }], [t + 600, { opacity: VESSEL }], [P, { opacity: VESSEL }]])
        }
        for (const el of all<SVGPathElement>('[data-blush]')) {
          const t = story.refill + 700 + Number(el.dataset.blush) * 350
          cue(el, P, [[0, { opacity: NO_BLUSH }], [t, { opacity: NO_BLUSH, easing: 'ease-out' }], [t + 900, { opacity: BLUSH }], [P, { opacity: BLUSH }]])
        }

        const access = one<SVGPathElement>('[data-catheter]')
        if (treatment === 'thrombectomy') {
          // The catheter climbs to the clot, the stent opens in it, and both come back out with the clot.
          const len = access.getTotalLength()
          access.style.strokeDasharray = `${len} ${len}`
          access.style.visibility = 'visible'
          const hidden = { strokeDashoffset: `${len}px` }
          cue(access, P, [[0, hidden], ...drawFrames(len, 4800, 7000), ...drawFrames(len, 8000, 10200, true), [P, hidden]])
          const tip = one<SVGCircleElement>('[data-tip]')
          tip.style.visibility = 'visible'
          const start = endOf(access, false)
          cue(tip, P, [[0, start], ...legFrames(access, 4800, 7000), ...legFrames(access, 8000, 10200, true), [P, start]])
          cue(one('[data-stent]'), P, [[0, { opacity: 0 }], [7000, { opacity: 0 }], [7500, { opacity: 1 }], [10200, { opacity: 1 }], [10200, { opacity: 0 }], [P, { opacity: 0 }]])
          const atClot = endOf(access, true)
          cue(one('[data-clot]'), P, [[0, atClot], [8000, atClot], ...legFrames(access, 8000, 10200, true), [P, start]])
        } else {
          const whole = { transform: 'scale(1)', opacity: 1 }
          const gone = { transform: 'scale(0.25)', opacity: 0 }
          cue(one('[data-clot-body]'), P, [[0, whole], [4800, { ...whole, easing: 'ease-in' }], [10000, gone], [P, gone]])
        }

        const [problem, fix, done] = all('[data-caption]')
        show(problem, P, 600, 4800)
        show(fix, P, 4800, 10400)
        show(done, P, 10400, P)
      }),
    [a, treatment, story],
  )

  const stroke = (v: { d: string; width: number }) => <path key={v.d} d={v.d} strokeWidth={v.width} />
  return (
    <div ref={ref} className="relative size-full" aria-hidden>
      {/* The neck fades out above the caption's height: the left carotid runs right of centre, under the captions. */}
      <svg data-scene viewBox="0 0 800 640" preserveAspectRatio="xMidYMid meet" className="absolute inset-0 size-full text-primary mask-b-from-78% mask-b-to-90%">
        <defs>
          <clipPath id={clip}>
            <path d={a.hemisphere} />
          </clipPath>
        </defs>
        <g fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
          <path d={a.outline} strokeWidth={1.4} opacity={0.3} />
          <path d={a.folds} strokeWidth={1.1} opacity={0.2} />
        </g>
        {/* Radiological convention: the patient's left on the viewer's right. */}
        <g fontSize={13} fill="currentColor" fillOpacity={0.5} textAnchor="middle">
          <text x={92} y={296}>R</text>
          <text x={708} y={296}>L</text>
        </g>
        <g stroke="currentColor" strokeWidth={2.2} strokeLinecap="round">
          <path d={a.blush.open} opacity={BLUSH} />
          {a.blush.beyond.map((d, k) => (
            <path key={k} d={d} data-blush={k} opacity={NO_BLUSH} />
          ))}
        </g>
        <g fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
          <g opacity={VESSEL}>{a.vessels.filter((v) => !v.beyond && v.depth === 0).map(stroke)}</g>
          <g clipPath={`url(#${clip})`}>
            <g opacity={VESSEL}>{a.vessels.filter((v) => !v.beyond && v.depth > 0).map(stroke)}</g>
            {depths.map((k) => (
              <g key={k} data-refill={k} opacity={GHOST}>
                {a.vessels.filter((v) => v.beyond && v.depth === k).map(stroke)}
              </g>
            ))}
          </g>
          <g data-flow visibility="hidden" strokeWidth={2}>
            <path d={a.access} data-from={0} />
            <path d={acaFlow} data-from={0} />
            {/* Branches can grow past the hemisphere's edge; their streams are clipped as their vessels are. */}
            <g clipPath={`url(#${clip})`}>
              {branchFlows.map((d) => (
                <path key={d} d={d} data-from={0} />
              ))}
              <g data-flow-beyond opacity={0}>
                {a.blocked.map((d) => (
                  <path key={d} d={d} data-from={a.clotDistance} />
                ))}
              </g>
            </g>
          </g>
          <path d={a.access} data-catheter visibility="hidden" stroke="var(--color-background-muted)" strokeWidth={1.6} />
          <circle data-tip r={2.8} fill="currentColor" stroke="none" visibility="hidden" />
          <g data-clot transform={`translate(${a.clot.x} ${a.clot.y})`}>
            <path data-clot-body d={a.clot.d} fill="currentColor" stroke="none" style={{ transformBox: 'fill-box', transformOrigin: 'center' }} />
            <path data-stent d={a.clot.stent} strokeWidth={1} opacity={0} />
          </g>
        </g>
      </svg>
      <span className="absolute top-6 left-8">
        <Text type="code" size="sm" color="secondary">
          Coronal view, left carotid angiogram
        </Text>
      </span>
      <span className="absolute right-8 bottom-6 grid max-w-[50%] text-right">
        <span data-caption className="col-start-1 row-start-1">
          <Text weight="medium">Clot in the middle cerebral artery: no blood gets past it</Text>
        </span>
        <span data-caption className="col-start-1 row-start-1 opacity-0">
          <Text weight="medium">{story.fix}</Text>
        </span>
        <span data-caption className="col-start-1 row-start-1 opacity-0">
          <Text weight="medium">Blood flows again</Text>
        </span>
      </span>
    </div>
  )
}
