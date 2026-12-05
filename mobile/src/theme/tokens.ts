// The web app's "tib" Astryx theme (team-tiramisu/frontend/src/themes/tib/tib.css), as React Native values.
// Light/dark pairs are the CSS light-dark() values; names follow the CSS variables without the --color- prefix.
import { createContext, useContext } from 'react'
import { useColorScheme, type TextStyle } from 'react-native'

const pair = <T extends Record<string, [string, string]>>(p: T) => p

const PALETTE = pair({
  body: ['#f1f1f1', '#1b1b1b'],
  surface: ['#ffffff', '#262626'],
  card: ['#ffffff', '#1b1b1b'],
  muted: ['#f1f1f1', '#1b1b1b'],
  accentBg: ['#1b1b1b', '#f1f1f1'],
  onAccent: ['#ffffff', '#111111'],
  textPrimary: ['#000000', '#ffffff'],
  textSecondary: ['#474747', '#c6c6c6'],
  textDisabled: ['#919191', '#525252'],
  border: ['#00000014', '#ffffff1A'],
  borderStrong: ['#d4d4d4', '#525252'],
  overlay: ['#00000080', '#000000CC'],
  info: ['#0074e2', '#6d9cfe'],
  infoMuted: ['#b9d7ff', '#253c5a'],
  onInfoMuted: ['#003978', '#a1caff'],
  success: ['#198100', '#64af4c'],
  successMuted: ['#bce0bb', '#2b422b'],
  onSuccessMuted: ['#00490b', '#90ca90'],
  warning: ['#ffce2f', '#ffce2f'],
  warningMuted: ['#fae19e', '#453a1c'],
  onWarningMuted: ['#4b3900', '#eec448'],
  error: ['#c9303a', '#ff705d'],
  errorMuted: ['#ffc4be', '#5b2b28'],
  onErrorMuted: ['#76000c', '#ffaea7'],
  textError: ['#c0262c', '#ffaea7'],
  textBlue: ['#003978', '#a1caff'],
  grayVivid: ['#6a6a6a', '#9e9e9e'],
})

export type ColorName = keyof typeof PALETTE
export type Colors = Record<ColorName, string>

const pick = (i: 0 | 1): Colors => Object.fromEntries(Object.entries(PALETTE).map(([k, v]) => [k, v[i]])) as Colors

export const LIGHT = pick(0)
export const DARK = pick(1)

/** Figtree (body/heading) and JetBrains Mono (code), as in tib.css; loaded in src/app/_layout.tsx. */
export const FONTS = {
  regular: 'Figtree_400Regular',
  medium: 'Figtree_500Medium',
  semibold: 'Figtree_600SemiBold',
  bold: 'Figtree_700Bold',
  mono: 'JetBrainsMono_400Regular',
  monoSemibold: 'JetBrainsMono_600SemiBold',
} as const

/** True once expo-font has loaded the families above. Until then (or if loading fails, e.g. a slow tunnel in Expo
 * Go) the UI renders at once in the system font: fonts never block the first screen. */
export const FontsReady = createContext(false)

type FontKey = keyof typeof FONTS
const SYSTEM_WEIGHT: Record<FontKey, TextStyle['fontWeight']> = { regular: '400', medium: '500', semibold: '600', bold: '700', mono: '400', monoSemibold: '600' }

/** `{fontFamily}` when loaded, else the system font at the same weight (monospace for the mono keys). */
export function useFont(key: FontKey): Pick<TextStyle, 'fontFamily' | 'fontWeight'> {
  const ready = useContext(FontsReady)
  if (ready) return { fontFamily: FONTS[key] }
  return { fontFamily: key.startsWith('mono') ? 'monospace' : undefined, fontWeight: SYSTEM_WEIGHT[key] }
}

/** Astryx radii: inner 6, element 10, container 12. */
export const RADIUS = { inner: 6, element: 10, container: 12, full: 9999 } as const

/** Minimum touch target: gloved hands in a moving vehicle (PRODUCT.md). */
export const TOUCH = { min: 48, large: 56 } as const

export interface Theme {
  dark: boolean
  c: Colors
}

export function useTheme(): Theme {
  const dark = useColorScheme() === 'dark'
  return { dark, c: dark ? DARK : LIGHT }
}
