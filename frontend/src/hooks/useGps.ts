import { useEffect, useState } from 'react'
import type { LatLng } from '../lib/geo'

export type Gps = { state: 'off' | 'waiting' | 'denied' | 'unavailable' } | { state: 'live'; pos: LatLng; accuracyM: number }

/** The device's position while `on`; the browser asks the crew's permission the first time. */
export function useGps(on: boolean): Gps {
  const [last, setLast] = useState<Gps | null>(null)
  useEffect(() => {
    if (!on || !('geolocation' in navigator)) return
    const id = navigator.geolocation.watchPosition(
      (p) => setLast({ state: 'live', pos: [p.coords.latitude, p.coords.longitude], accuracyM: p.coords.accuracy }),
      // A lost signal (a tunnel) keeps the last fix; only a refusal drops it.
      (e) => setLast((prev) => (e.code === e.PERMISSION_DENIED ? { state: 'denied' } : prev?.state === 'live' ? prev : { state: 'unavailable' })),
      { enableHighAccuracy: true, maximumAge: 5000 },
    )
    return () => {
      navigator.geolocation.clearWatch(id)
      setLast(null)
    }
  }, [on])
  if (!on) return { state: 'off' }
  if (!('geolocation' in navigator)) return { state: 'unavailable' }
  return last ?? { state: 'waiting' }
}
