import { Icon } from '@astryxdesign/core/Icon'
import { Ambulance, Headset, Hospital, Map } from 'lucide-react'
import type { Role } from '../api/types'

/** Brain outline after Lucide's "brain" (ISC licence), without its inner folds; the last path is the clock hands. */
const BRAND_PATHS = [
  'M17.707 6.294A3 3 0 1 0 12 5a3 3 0 1 0-5.707 1.294',
  'M17.996 5.125a4 4 0 0 1 2.526 5.77',
  'M18 18a4 4 0 0 0 2-7.465',
  'M19.967 17.482a4 4 0 1 1-7.967.517 4 4 0 1 1-7.967-.517',
  'M6 18a4 4 0 0 1-2-7.465',
  'M6.004 5.125a4 4 0 0 0-2.526 5.77',
  'M12 8v4l3 2',
]

/** The brand: a brain whose outline is a clock face, hands at the centre (time is brain). Drawn in currentColor. */
export function BrandMark({ size = 24 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {BRAND_PATHS.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  )
}

export const ROLE_ICON = { dispatch: Headset, ambulance: Ambulance, hospital: Hospital, region: Map } as const

export const ROLE_LABEL: Record<Role, string> = {
  dispatch: 'Call desk',
  ambulance: 'Ambulance crew',
  hospital: 'Hospital',
  region: 'Region view',
}

/** Role glyph on a quiet square tile; `strong` inverts it for the identity that is selected or signed in. */
export function RoleTile({ role, size = 'md', strong = false }: { role: Role; size?: 'sm' | 'md' | 'lg'; strong?: boolean }) {
  const box = { sm: 'size-7 rounded-sm', md: 'size-9 rounded-md', lg: 'size-12 rounded-lg' }[size]
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center ${box} ${strong ? 'bg-accent-bg text-on-accent' : 'bg-muted text-primary'}`}
      aria-hidden
    >
      <Icon icon={ROLE_ICON[role]} size={size === 'lg' ? 'lg' : 'sm'} />
    </span>
  )
}
