// Who is signed in, per browser tab (sessionStorage): one tab can be the call desk, another the ambulance.
// Prototype sign-in: there are no accounts or passwords. Hospitals prove who they are with their key file,
// which is checked against the published public key and never leaves the tab (see lib/crypto.ts).
import { useSyncExternalStore } from 'react'
import type { Role } from '../api/types'

export interface Session {
  role: Role
  /** dispatch centre id, unit id, hospital id, or 'region' */
  id: string
  /** Display name, e.g. "RTW Magdeburg 1" */
  name: string
  since: string
}

const KEY = 'tib.session'
const EVENT = 'tib-session'

/** The call desk has a single dispatch channel (WS dispatch/main) in this prototype. */
export const DISPATCH_IDENTITY = { role: 'dispatch', id: 'ILS-MD', name: 'Leitstelle Magdeburg' } as const
export const REGION_IDENTITY = { role: 'region', id: 'region', name: 'Region view' } as const

let cachedRaw: string | null | undefined
let cached: Session | null = null

function read(): Session | null {
  let raw: string | null = null
  try {
    raw = sessionStorage.getItem(KEY)
  } catch {
    raw = null
  }
  if (raw === cachedRaw) return cached
  cachedRaw = raw
  try {
    const s = raw ? (JSON.parse(raw) as Session) : null
    cached = s && typeof s.role === 'string' && typeof s.id === 'string' ? s : null
  } catch {
    cached = null
  }
  return cached
}

function write(s: Session | null) {
  try {
    if (s) sessionStorage.setItem(KEY, JSON.stringify(s))
    else sessionStorage.removeItem(KEY)
  } catch {
    // storage blocked: the session lives until reload
  }
  window.dispatchEvent(new Event(EVENT))
}

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb)
  return () => window.removeEventListener(EVENT, cb)
}

export function useSession() {
  const session = useSyncExternalStore(subscribe, read, () => null)
  return {
    session,
    signIn: (s: Omit<Session, 'since'>) => write({ ...s, since: new Date().toISOString() }),
    signOut: () => {
      // Signing out also forgets this tab's hospital key and checklist ticks: all the app keeps in sessionStorage.
      try {
        sessionStorage.clear()
      } catch {
        // storage blocked: nothing was stored
      }
      write(null)
    },
  }
}

/** The one page a session may open. */
export function workspacePath(s: Pick<Session, 'role' | 'id'>): string {
  switch (s.role) {
    case 'dispatch':
      return '/dispatch'
    case 'ambulance':
      return `/ambulance/${encodeURIComponent(s.id)}`
    case 'hospital':
      return `/hospital/${encodeURIComponent(s.id)}`
    case 'region':
      return '/region'
  }
}

/** Inverse of workspacePath, for "sign in to open this link". */
export function identityFromPath(path: string | null): { role: Role; id: string } | null {
  if (!path) return null
  const m = path.match(/^\/(dispatch|region|ambulance|hospital)(?:\/([^/?#]+))?/)
  if (!m) return null
  const role = m[1] as Role
  if (role === 'dispatch') return { role, id: DISPATCH_IDENTITY.id }
  if (role === 'region') return { role, id: REGION_IDENTITY.id }
  return m[2] ? { role, id: decodeURIComponent(m[2]) } : null
}
