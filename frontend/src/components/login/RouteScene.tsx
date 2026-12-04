// Ambulance scene: the crew's map. RACE 7 on scene means a large clot is likely, so the crew passes the nearest stroke
// unit when it cannot remove the clot, sends the pre-alert ahead and drives straight to a thrombectomy centre.
// The hospitals are the real ones from the API; towns and roads are drawn around them, not routed.
import { Text } from '@astryxdesign/core/Text'
import { Ambulance } from 'lucide-react'
import { useEffect, useId, useMemo, useRef } from 'react'
import { DEMO_UNITS } from '../../auth/identities'
import { useHospitals, useUnits } from '../../hooks/useHospitals'
import { labelSide, planTrip, tripMap, type Box, type Rect } from './map'
import { cue, drawFrames, endOf, legFrames, show, storyboard } from './motion'
import type { Pt } from './neurons'

const PERIOD = 16000
const DRIVE: [number, number] = [6800, 13600]
const CAPTIONS = [600, 3400, 6400, 9800, PERIOD]
/** Where the trip is fitted in the 800 x 640 view, and where the legend and captions sit over the map. */
const BOX: Box = { x0: 90, y0: 140, x1: 710, y1: 500 }
const TAKEN: Rect[] = [
  [0, 0, 340, 120],
  [380, 540, 800, 640],
]
const MUTED = 'var(--color-background-muted)'

/** A stroke unit (ring) or a thrombectomy centre (filled), with a cross. */
export function HospitalMark({ at, tc, r = 7 }: { at: Pt; tc: boolean; r?: number }) {
  const c = r * 0.5
  return (
    <g transform={`translate(${at.x} ${at.y})`}>
      <circle r={r} fill={tc ? 'currentColor' : MUTED} stroke="currentColor" strokeWidth={1.5} />
      <path d={`M${-c} 0H${c}M0 ${-c}V${c}`} stroke={tc ? MUTED : 'currentColor'} strokeWidth={1.6} />
    </g>
  )
}

/** A map label with a halo, so roads never cut through it. */
function Label({ at, side, title, sub }: { at: Pt; side: 'start' | 'end'; title: string; sub?: string }) {
  const x = at.x + (side === 'start' ? 15 : -15)
  return (
    <text x={x} y={at.y} textAnchor={side} fill="currentColor" stroke={MUTED} strokeWidth={4} strokeLinejoin="round" paintOrder="stroke">
      <tspan fontSize={15} fontWeight={600} dy={sub ? '-0.2em' : '0.35em'}>
        {title}
      </tspan>
      {sub && (
        <tspan x={x} dy="1.3em" fontSize={12} fillOpacity={0.65}>
          {sub}
        </tspan>
      )}
    </text>
  )
}

/** The pre-alert's way: over the air, an arc bowed upwards. */
function arc(a: Pt, b: Pt): string {
  const k = 0.28 * Math.sign(b.x - a.x || 1)
  return `M${a.x} ${a.y}Q${(a.x + b.x) / 2 + (b.y - a.y) * k} ${(a.y + b.y) / 2 - (b.x - a.x) * k} ${b.x} ${b.y}`
}

const centred = { transformBox: 'fill-box', transformOrigin: 'center' } as const

export function RouteScene({ unitId }: { unitId: string }) {
  const units = useUnits().data ?? DEMO_UNITS
  const hospitals = useHospitals().data
  const unit = units.find((u) => u.id === unitId)
  const trip = useMemo(() => (unit && hospitals ? planTrip({ lat: unit.base_lat, lng: unit.base_lng }, hospitals) : null), [unit, hospitals])
  const map = useMemo(() => (trip && hospitals ? tripMap(trip, hospitals, BOX, TAKEN) : null), [trip, hospitals])
  const ref = useRef<HTMLDivElement>(null)
  const mask = `tib-reveal-${useId().replace(/[^\w-]/g, '')}`

  useEffect(
    () =>
      storyboard(ref.current, (root) => {
        if (!map) return
        const P = PERIOD
        const one = <T extends Element>(s: string) => root.querySelector<T>(s)!
        cue(one('[data-scene]'), P, [[0, { opacity: 0 }], [600, { opacity: 1 }], [P - 600, { opacity: 1 }], [P, { opacity: 0 }]])

        // The nearest stroke unit first, dotted, then set aside.
        const reveal = root.querySelector<SVGPathElement>('[data-reveal]')
        if (reveal) {
          const len = reveal.getTotalLength()
          reveal.style.strokeDasharray = `${len} ${len}`
          cue(reveal, P, [[0, { strokeDashoffset: `${len}px` }], ...drawFrames(len, 1000, 2400), [P, { strokeDashoffset: '0px' }]])
          const dim = { opacity: 0.22 }
          cue(one('[data-su-route]'), P, [[0, { opacity: 0.6 }], [3000, { opacity: 0.6, easing: 'ease-in-out' }], [3400, dim], [P, dim]])
        }

        // The way to thrombectomy: drawn, then used up behind the ambulance.
        const route = one<SVGPathElement>('[data-route]')
        const len = route.getTotalLength()
        route.style.strokeDasharray = `${len} ${len}`
        const gone = { strokeDashoffset: `${-len}px` }
        cue(route, P, [[0, { strokeDashoffset: `${len}px` }], ...drawFrames(len, 3800, 5200), ...drawFrames(len, ...DRIVE, false, -len), [P, gone]])
        cue(one('[data-ambulance]'), P, [[0, endOf(route, false)], ...legFrames(route, ...DRIVE), [P, endOf(route, true)]])
        // Blue lights: a double flash.
        one('[data-blink]').animate(
          [{ opacity: 0 }, { opacity: 0.24, offset: 0.06 }, { opacity: 0, offset: 0.18 }, { opacity: 0.24, offset: 0.26 }, { opacity: 0, offset: 0.4 }, { opacity: 0 }],
          { duration: 1100, iterations: Infinity },
        )

        // The pre-alert goes ahead over the air; the centre answers until the patient is in.
        const air = one<SVGPathElement>('[data-arc]')
        const airLen = air.getTotalLength()
        air.style.strokeDasharray = `${airLen} ${airLen}`
        cue(air, P, [[0, { strokeDashoffset: `${airLen}px` }], ...drawFrames(airLen, 5400, 6400), [P, { strokeDashoffset: '0px' }]])
        show(air, P, 5300, 7000, 0.5, 200)
        const message = one('[data-message]')
        cue(message, P, [[0, endOf(air, false)], ...legFrames(air, 5400, 6400), [P, endOf(air, true)]])
        show(message, P, 5300, 6600, 1, 150)
        for (const el of root.querySelectorAll('[data-ripple]')) {
          el.animate([{ transform: 'scale(1)', opacity: 0.55 }, { transform: 'scale(3.2)', opacity: 0 }], { duration: 1600, iterations: Infinity, easing: 'ease-out' })
        }
        show(one('[data-waiting]'), P, 0, DRIVE[0] + 300, 1, 300)
        show(one('[data-ready]'), P, 6400, DRIVE[1] + 300, 1, 300)

        root.querySelectorAll('[data-caption]').forEach((el, i) => show(el, P, CAPTIONS[i], CAPTIONS[i + 1]))
      }),
    [map],
  )

  if (!trip || !map) return null
  const story = trip.su
    ? [
        'RACE 7: a large clot is likely',
        `${trip.su.city} is nearer, but cannot remove the clot`,
        `Pre-alert sent ahead to ${trip.tc.name}`,
        'Straight to thrombectomy: the team is waiting',
      ]
    : [
        'RACE 7: a large clot is likely',
        `The nearest stroke unit, in ${trip.tc.city}, can remove it`,
        `Pre-alert sent ahead to ${trip.tc.name}`,
        'The team is waiting at the door',
      ]

  return (
    <div ref={ref} className="relative size-full" aria-hidden>
      <svg
        data-scene
        viewBox="0 0 800 640"
        preserveAspectRatio="xMidYMid meet"
        className="absolute inset-0 size-full text-primary mask-t-from-90% mask-b-from-85% mask-l-from-90% mask-r-from-90%"
      >
        {map.toSu && (
          <defs>
            <mask id={mask} maskUnits="userSpaceOnUse">
              <path data-reveal d={map.toSu} fill="none" stroke="white" strokeWidth={10} strokeLinecap="round" />
            </mask>
          </defs>
        )}
        <g fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
          <g opacity={0.16} strokeWidth={1.3}>
            {map.roads.map((d) => (
              <path key={d} d={d} />
            ))}
          </g>
          {map.toSu && <path data-su-route d={map.toSu} mask={`url(#${mask})`} strokeWidth={2.6} strokeDasharray="0.1 6" opacity={0.6} />}
          <path data-route d={map.toTc} strokeWidth={3} />
          <path data-arc d={arc(map.patient, map.tc)} strokeWidth={1.4} opacity={0} />
        </g>

        <g fill="currentColor" opacity={0.4}>
          {map.towns.map((p, i) => (
            <circle key={i} cx={p.x} cy={p.y} r={2.2} />
          ))}
        </g>
        <g fontSize={12} fill="currentColor" fillOpacity={0.55} stroke={MUTED} strokeWidth={3} strokeLinejoin="round" paintOrder="stroke">
          {map.labels.map((l) => {
            const side = labelSide(l.at, BOX)
            return (
              <text key={l.name} x={l.at.x + (side === 'start' ? 7 : -7)} y={l.at.y + 4} textAnchor={side}>
                {l.name}
              </text>
            )
          })}
        </g>
        {map.hospitals.map((h, i) => (
          <HospitalMark key={i} at={h.at} tc={h.tc} r={5.5} />
        ))}

        <g transform={`translate(${map.tc.x} ${map.tc.y})`}>
          <g data-ready opacity={0}>
            <circle data-ripple r={9} fill="none" stroke="currentColor" strokeWidth={1.5} vectorEffect="non-scaling-stroke" style={centred} />
          </g>
        </g>
        <HospitalMark at={map.tc} tc r={8.5} />
        {map.su && <HospitalMark at={map.su} tc={false} r={8.5} />}
        <g transform={`translate(${map.patient.x} ${map.patient.y})`}>
          <g data-waiting opacity={0}>
            <circle data-ripple r={9} fill="none" stroke="currentColor" strokeWidth={1.5} vectorEffect="non-scaling-stroke" style={centred} />
          </g>
          <circle r={4.5} fill="currentColor" />
        </g>
        <Label at={map.patient} side={map.sides.patient} title={trip.patient.name || 'Patient'} sub={trip.patient.name ? 'Patient' : undefined} />
        {map.su && trip.su && <Label at={map.su} side={map.sides.su} title={trip.su.city} sub="Stroke unit" />}
        <Label at={map.tc} side={map.sides.tc} title={trip.tc.city} sub="Thrombectomy" />

        <circle data-message r={4.5} fill="currentColor" opacity={0} />
        <g data-ambulance transform={`translate(${map.patient.x} ${map.patient.y})`}>
          <circle data-blink r={19} fill="currentColor" opacity={0} />
          <circle r={12.5} fill={MUTED} stroke="currentColor" strokeWidth={1.6} />
          <Ambulance x={-8} y={-8} size={16} strokeWidth={2} />
        </g>
      </svg>

      <div className="absolute top-6 left-8 flex flex-col gap-2">
        <Text type="code" size="sm" color="secondary">
          {unitId}, stroke alarm
        </Text>
        <span className="flex gap-4 text-primary">
          {(
            [
              [false, 'Stroke unit'],
              [true, 'Thrombectomy centre'],
            ] as const
          ).map(([tc, label]) => (
            <span key={label} className="inline-flex items-center gap-1.5">
              <svg viewBox="-9 -9 18 18" className="size-4">
                <HospitalMark at={{ x: 0, y: 0 }} tc={tc} />
              </svg>
              <Text type="supporting" color="secondary">
                {label}
              </Text>
            </span>
          ))}
        </span>
      </div>
      <span className="absolute right-8 bottom-6 grid max-w-[50%] text-right">
        {story.map((s, i) => (
          <span key={s} data-caption className={`col-start-1 row-start-1 ${i ? 'opacity-0' : ''}`}>
            <Text weight="medium">{s}</Text>
          </span>
        ))}
      </span>
    </div>
  )
}
