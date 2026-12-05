// The arrow for an OSRM maneuver (type + modifier), as in car navigation. Germany drives on the right, so roundabouts
// turn anticlockwise.
import { ArrowUp, ArrowUpLeft, ArrowUpRight, CornerUpLeft, CornerUpRight, Flag, Merge, Navigation2, RotateCcw, Undo2, type LucideIcon } from 'lucide-react-native'
import type { NavStep } from '../../nav/route'

export function maneuverIcon(step: Pick<NavStep, 'type' | 'modifier'> | null): LucideIcon {
  if (!step) return Navigation2
  const { type, modifier: m } = step
  if (type === 'arrive') return Flag
  if (type === 'depart') return Navigation2
  if (type === 'roundabout' || type === 'rotary' || type === 'roundabout turn' || type === 'exit roundabout' || type === 'exit rotary') return RotateCcw
  if (m === 'uturn') return Undo2
  if (type === 'merge') return Merge
  if (m === 'right' || m === 'sharp right') return CornerUpRight
  if (m === 'left' || m === 'sharp left') return CornerUpLeft
  if (m === 'slight right') return ArrowUpRight
  if (m === 'slight left') return ArrowUpLeft
  return ArrowUp
}

export function ManeuverIcon({ step, size, color }: { step: Pick<NavStep, 'type' | 'modifier'> | null; size: number; color: string }) {
  const I = maneuverIcon(step)
  return <I size={size} color={color} strokeWidth={2.6} />
}
