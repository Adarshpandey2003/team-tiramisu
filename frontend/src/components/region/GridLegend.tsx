import { Text } from '@astryxdesign/core/Text'
import { STRATEGY_PLAIN } from '../../lib/format'
import { CELL_COLORS, type GridScale } from './gridStyle'

function Swatches({ color, opacities }: { color: string; opacities: number[] }) {
  return (
    <span aria-hidden className="mt-1 inline-flex w-11 shrink-0 gap-0.5">
      {opacities.map((o) => (
        <span key={o} className="inline-block size-3 rounded-xs" style={{ background: color, opacity: o }} />
      ))}
    </span>
  )
}

const range = (r: [number, number] | null) =>
  r ? (Math.round(r[0]) === Math.round(r[1]) ? `${Math.round(r[0])}` : `${Math.round(r[0])}–${Math.round(r[1])}`) : null

/** What the colours and shades of the squares mean (shades are relative to the current map). */
export function GridLegend({ scale }: { scale: GridScale }) {
  const saved = range(scale.saved)
  const needle = range(scale.needle)
  const rows = [
    {
      color: CELL_COLORS.mothership,
      opacities: [0.3, 0.57, 0.85],
      title: STRATEGY_PLAIN.mothership,
      detail: `Darker: thrombectomy sooner by more${saved ? ` (${saved} min)` : ''}`,
    },
    {
      color: CELL_COLORS.drip_and_ship,
      opacities: [0.2, 0.42, 0.65],
      title: STRATEGY_PLAIN.drip_and_ship,
      detail: `Darker: lysis sooner by more${needle ? ` (${needle} min)` : ''}`,
    },
    { color: CELL_COLORS.same, opacities: [0.22], title: 'Same hospital either way', detail: 'The nearest stroke unit does thrombectomy too' },
  ]
  return (
    <ul className="flex flex-col gap-2.5">
      {rows.map((r) => (
        <li key={r.title} className="flex items-start gap-2.5">
          <Swatches color={r.color} opacities={r.opacities} />
          <span className="flex flex-col">
            <Text type="supporting" weight="semibold">
              {r.title}
            </Text>
            <Text type="supporting" color="secondary" hasTabularNumbers>
              {r.detail}
            </Text>
          </span>
        </li>
      ))}
    </ul>
  )
}
