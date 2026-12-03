import { CELL_COLORS, type GridScale } from './gridStyle'

function Swatches({ color, opacities }: { color: string; opacities: number[] }) {
  return (
    <span aria-hidden className="mt-0.5 inline-flex w-10 shrink-0 gap-0.5">
      {opacities.map((o) => (
        <span key={o} className="inline-block size-3 rounded-xs" style={{ background: color, opacity: o }} />
      ))}
    </span>
  )
}

const range = (r: [number, number] | null) =>
  r ? (Math.round(r[0]) === Math.round(r[1]) ? `${Math.round(r[0])}` : `${Math.round(r[0])}–${Math.round(r[1])}`) : null

/** Heatmap legend: what the colours and (grid-relative) intensities of the squares mean. */
export function GridLegend({ scale }: { scale: GridScale }) {
  const saved = range(scale.saved)
  const needle = range(scale.needle)
  return (
    <ul className="space-y-2.5 text-xs text-ink-soft">
      <li className="flex items-start gap-2.5">
        <Swatches color={CELL_COLORS.mothership} opacities={[0.3, 0.57, 0.85]} />
        <span>
          <span className="font-semibold text-ink">Mothership</span>: go direct to a thrombectomy center. Darker =
          more time saved to groin
          {saved && (
            <>
              {' '}
              (<span className="num">{saved} min</span> on this map)
            </>
          )}
          .
        </span>
      </li>
      <li className="flex items-start gap-2.5">
        <Swatches color={CELL_COLORS.drip_and_ship} opacities={[0.2, 0.42, 0.65]} />
        <span>
          <span className="font-semibold text-ink">Drip-and-ship</span>: nearest stroke unit first. Darker = longer
          extra drive if going direct
          {needle && (
            <>
              {' '}
              (<span className="num">{needle} min</span>)
            </>
          )}
          .
        </span>
      </li>
      <li className="flex items-start gap-2.5">
        <Swatches color={CELL_COLORS.same} opacities={[0.22]} />
        <span>Nearest stroke unit already does thrombectomy: both rules agree.</span>
      </li>
    </ul>
  )
}
