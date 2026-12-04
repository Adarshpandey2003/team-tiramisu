// Region scene: the state as dots, one per place, each toned by where a RACE 7 patient there should go first. The dots
// come in outward from the thrombectomy centres, then pins pick out where the choice matters most. It is the real grid,
// in the same cache entry the Region page opens with.
import { Text } from '@astryxdesign/core/Text'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useRef } from 'react'
import { getRegionGrid, queryKeys, type RegionGridQuery } from '../../api/client'
import { useHospitals } from '../../hooks/useHospitals'
import type { CellKind } from '../region/gridStyle'
import { regionMap, type Box } from './map'
import { cue, show, storyboard } from './motion'
import { HospitalMark } from './RouteScene'

/** The Region page's opening settings, so both share one request. */
const Q: RegionGridQuery = { race: 7, lkw_minutes_ago: 60, anticoagulants: false }
const PERIOD = 14000
const REVEAL: [number, number] = [600, 4200]
/** The map keeps to the left of the 800 x 640 view; the legend and captions sit on the right. */
const BOX: Box = { x0: 40, y0: 60, x1: 500, y1: 590 }
const MUTED = 'var(--color-background-muted)'
const TONE: Record<CellKind, number> = { mothership: 0.78, same: 0.42, drip_and_ship: 0.16 }
const LEGEND: [CellKind, string][] = [
  ['mothership', 'Straight to thrombectomy'],
  ['drip_and_ship', 'Nearest stroke unit first'],
  ['same', 'Nearest stroke unit does thrombectomy'],
]
const centred = { transformBox: 'fill-box', transformOrigin: 'center' } as const

/** Caption times: the first while the dots come in, the rest evenly after. */
const cues = (n: number) => [REVEAL[0], ...Array.from({ length: n }, (_, i) => (n === 1 ? PERIOD : REVEAL[1] + 200 + ((PERIOD - REVEAL[1] - 200) * i) / (n - 1)))]

export function RegionScene() {
  const grid = useQuery({ queryKey: queryKeys.regionGrid(Q), queryFn: ({ signal }) => getRegionGrid(Q, signal), staleTime: Infinity }).data
  const hospitals = useHospitals().data
  const map = useMemo(() => (grid && hospitals ? regionMap(grid, hospitals, BOX) : null), [grid, hospitals])
  const ref = useRef<HTMLDivElement>(null)
  const captions = map
    ? [
        'Each dot is a place in Saxony-Anhalt',
        ...map.pins.map((p) =>
          p.kind === 'mothership'
            ? `Near ${p.town}: straight to thrombectomy saves ${p.minutes} min`
            : `Near ${p.town}: lysis ${p.minutes} min sooner at the stroke unit`,
        ),
        ...(map.share === null ? [] : [`Straight to thrombectomy is best for ${Math.round(map.share * 100)}% of places`]),
      ]
    : []

  useEffect(
    () =>
      storyboard(ref.current, (root) => {
        if (!map) return
        const P = PERIOD
        cue(root.querySelector('[data-scene]')!, P, [[0, { opacity: 0 }], [600, { opacity: 1 }], [P - 600, { opacity: 1 }], [P, { opacity: 0 }]])
        // Each band of dots arrives as the wave from the centres reaches it.
        const step = (REVEAL[1] - REVEAL[0]) / map.bands
        for (const el of root.querySelectorAll<SVGPathElement>('[data-band]')) {
          const t = REVEAL[0] + Number(el.dataset.band) * step
          const to = TONE[el.dataset.kind as CellKind]
          cue(el, P, [[0, { opacity: 0 }], [t, { opacity: 0, easing: 'ease-out' }], [t + 500, { opacity: to }], [P, { opacity: to }]])
        }
        const start = { transform: 'scale(0)', opacity: 0.5 }
        const end = { transform: 'scale(1)', opacity: 0 }
        for (const el of root.querySelectorAll('[data-wave]')) cue(el, P, [[0, start], [REVEAL[0], start], [REVEAL[1], end], [P, end]])
        const at = cues(captions.length)
        root.querySelectorAll('[data-caption]').forEach((el, i) => show(el, P, at[i], at[i + 1]))
        root.querySelectorAll('[data-pin]').forEach((el, i) => show(el, P, at[i + 1], at[i + 2]))
      }),
    [map, captions.length],
  )

  if (!map) return null
  return (
    <div ref={ref} className="relative size-full" aria-hidden>
      <svg data-scene viewBox="0 0 800 640" preserveAspectRatio="xMidYMid meet" className="absolute inset-0 size-full text-primary mask-b-from-85%">
        <g stroke="currentColor" strokeWidth={map.dot} strokeLinecap="round">
          {map.groups.map((g) => (
            <path key={`${g.band}:${g.kind}`} d={g.d} data-band={g.band} data-kind={g.kind} opacity={TONE[g.kind]} />
          ))}
        </g>
        <g fill="none" stroke="currentColor" strokeWidth={1.5}>
          {map.centres.map((c) => (
            <circle key={c.name} data-wave cx={c.at.x} cy={c.at.y} r={map.reach} opacity={0} vectorEffect="non-scaling-stroke" style={centred} />
          ))}
        </g>
        {map.hospitals.map((h, i) => (
          <HospitalMark key={i} at={h.at} tc={h.tc} r={h.tc ? 6.5 : 5} />
        ))}
        <g fontSize={12} fill="currentColor" fillOpacity={0.7} stroke={MUTED} strokeWidth={3} strokeLinejoin="round" paintOrder="stroke">
          {map.centres.map((c) => (
            <text key={c.name} x={c.at.x + 11} y={c.at.y + 4}>
              {c.name}
            </text>
          ))}
        </g>
        {map.pins.map((p) => (
          <g key={p.kind} data-pin opacity={0} transform={`translate(${p.at.x} ${p.at.y})`}>
            <circle r={13} fill="none" stroke="currentColor" strokeWidth={2} />
            <circle r={3.5} fill="currentColor" />
            <text x={19} y={5} fontSize={15} fontWeight={600} fill="currentColor" stroke={MUTED} strokeWidth={4} strokeLinejoin="round" paintOrder="stroke">
              {p.town}
            </text>
          </g>
        ))}
      </svg>

      <div className="absolute top-6 right-8 flex flex-col items-end gap-2 text-right">
        <Text type="code" size="sm" color="secondary">
          RACE 7, last seen well 60 min ago
        </Text>
        {LEGEND.map(([kind, label]) => (
          <span key={kind} className="inline-flex items-center gap-2">
            <Text type="supporting" color="secondary">
              {label}
            </Text>
            <span className="size-2.5 rounded-full bg-current text-primary" style={{ opacity: TONE[kind] }} />
          </span>
        ))}
      </div>
      <span className="absolute right-8 bottom-6 grid max-w-[50%] text-right">
        {captions.map((s, i) => (
          <span key={s} data-caption className={`col-start-1 row-start-1 ${i ? 'opacity-0' : ''}`}>
            <Text weight="medium">{s}</Text>
          </span>
        ))}
      </span>
    </div>
  )
}
