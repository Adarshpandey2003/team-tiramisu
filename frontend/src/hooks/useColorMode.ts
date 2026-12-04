// Light / dark / system, remembered per device (the ambulance tablet runs dark at night).
import { useSyncExternalStore } from 'react'

export type ColorMode = 'system' | 'light' | 'dark'

const KEY = 'tib.colorMode'
const EVENT = 'tib-color-mode'
const DARK = '(prefers-color-scheme: dark)'

function readMode(): ColorMode {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'light' || v === 'dark' ? v : 'system'
  } catch {
    return 'system'
  }
}

function subscribe(cb: () => void) {
  const mq = window.matchMedia(DARK)
  window.addEventListener(EVENT, cb)
  mq.addEventListener('change', cb)
  return () => {
    window.removeEventListener(EVENT, cb)
    mq.removeEventListener('change', cb)
  }
}

const readResolved = (): 'light' | 'dark' => {
  const m = readMode()
  return m === 'system' ? (window.matchMedia(DARK).matches ? 'dark' : 'light') : m
}

export function useColorMode() {
  const mode = useSyncExternalStore(subscribe, readMode, () => 'system' as ColorMode)
  const resolved = useSyncExternalStore(subscribe, readResolved, () => 'light' as const)
  const setMode = (m: ColorMode) => {
    try {
      if (m === 'system') localStorage.removeItem(KEY)
      else localStorage.setItem(KEY, m)
    } catch {
      // storage blocked: mode resets on reload
    }
    window.dispatchEvent(new Event(EVENT))
  }
  return { mode, resolved, setMode }
}
