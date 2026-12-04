import L from 'leaflet'
import { useEffect, useRef } from 'react'
import { useMap } from 'react-leaflet'
import type { RegionGrid } from '../../api/client'
import type { Hospital } from '../../api/types'
import { buildCellIndex, CELL_COLORS, cellKind, cellOpacity, gridScale, gridSteps } from './gridStyle'

const PANE = 'tib-grid'
/** Fraction of the lattice step a square covers (the rest is the gap between squares). */
const CELL_FILL = 0.86

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

export interface GridLayerProps {
  grid: RegionGrid | undefined
  /** For hover tooltip names (nearest SU / TC). */
  hospitals?: Record<string, Hospital>
}

/**
 * Heatmap squares (one per ~3 km lattice node) drawn on ONE shared canvas renderer in a pane below the
 * route lines and markers. ~2,500 cells redraw in a single frame; a single moving tooltip shows the cell
 * under the cursor (O(1) lattice lookup, no per-cell event handlers). Must be a child of `<MapView>`.
 */
export function GridLayer({ grid, hospitals }: GridLayerProps) {
  const map = useMap()
  const rendererRef = useRef<L.Canvas | null>(null)
  const hospitalsRef = useRef(hospitals)
  useEffect(() => {
    hospitalsRef.current = hospitals
  }, [hospitals])

  // pane + canvas renderer, once per map
  useEffect(() => {
    if (!map.getPane(PANE)) {
      const pane = map.createPane(PANE)
      pane.style.zIndex = '350' // tiles 200 < grid 350 < overlay (routes) 400 < markers 600
      pane.style.pointerEvents = 'none'
    }
    const renderer = L.canvas({ pane: PANE, padding: 0.3 })
    rendererRef.current = renderer
    return () => {
      renderer.remove()
      rendererRef.current = null
    }
  }, [map])

  // cells: rebuild the whole group when the grid changes, swap in one step (no flicker)
  useEffect(() => {
    const renderer = rendererRef.current
    if (!grid || !renderer || grid.features.length === 0) return
    const { dlat, dlng } = gridSteps(grid)
    const hl = (dlat * CELL_FILL) / 2
    const hg = (dlng * CELL_FILL) / 2
    const scale = gridScale(grid)
    const group = L.layerGroup()
    for (const f of grid.features) {
      const [lng, lat] = f.geometry.coordinates
      const kind = cellKind(f.properties)
      L.rectangle(
        [
          [lat - hl, lng - hg],
          [lat + hl, lng + hg],
        ],
        {
          renderer,
          pane: PANE,
          stroke: false,
          fillColor: CELL_COLORS[kind],
          fillOpacity: cellOpacity(f.properties, kind, scale),
          interactive: false,
        },
      ).addTo(group)
    }
    group.addTo(map)
    return () => {
      group.remove()
    }
  }, [map, grid])

  // hover readout: one tooltip moved to the cell under the cursor
  useEffect(() => {
    if (!grid || grid.features.length === 0) return
    const index = buildCellIndex(grid)
    const { dlat } = gridSteps(grid)
    const tip = L.tooltip({ className: 'tib-tooltip', direction: 'top', offset: [0, -6], opacity: 0.97 })
    let current: string | null = null

    const name = (id: string) => esc(hospitalsRef.current?.[id]?.name ?? id)
    const onMove = (e: L.LeafletMouseEvent) => {
      const cell = index.lookup(e.latlng.lat, e.latlng.lng)
      if (!cell) {
        if (current) map.closeTooltip(tip)
        current = null
        return
      }
      const key = `${cell.lat}:${cell.lng}`
      if (key === current) return
      current = key
      const p = cell.props
      const kind = cellKind(p)
      const headline =
        kind === 'same'
          ? '<b>Same hospital either way</b>: the nearest stroke unit does thrombectomy too'
          : kind === 'mothership'
            ? `<b>Go direct</b>: thrombectomy ${Math.round(p.minutes_saved_groin)} min sooner`
            : `<b>Nearest stroke unit first</b>: lysis ${Math.round(p.needle_delay_min)} min sooner`
      tip
        .setLatLng([cell.lat + dlat / 2, cell.lng])
        .setContent(
          `<div style="line-height:1.45">${headline}<br/><span style="color:var(--color-text-secondary)">Stroke unit: ${name(p.nearest_su_id)}` +
            (kind === 'same' ? '' : `<br/>Thrombectomy centre: ${name(p.nearest_tc_id)}`) +
            `</span></div>`,
        )
      if (!map.hasLayer(tip)) map.openTooltip(tip)
    }
    const onOut = () => {
      current = null
      map.closeTooltip(tip)
    }
    map.on('mousemove', onMove)
    map.on('mouseout', onOut)
    return () => {
      map.off('mousemove', onMove)
      map.off('mouseout', onOut)
      map.closeTooltip(tip)
    }
  }, [map, grid])

  return null
}
