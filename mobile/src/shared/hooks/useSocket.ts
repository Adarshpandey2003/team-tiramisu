// GENERATED COPY of team-tiramisu/frontend/src/hooks/useSocket.ts by scripts/sync-shared.mjs — do not edit here.
// Edit it in team-tiramisu/frontend, then run `npm run sync-shared`. RN patch: backend URL from src/config/backend.ts.
import { backendLocation } from '../../config/backend'
import { useEffect, useRef, useState } from 'react'
import type { Role, WsEvent } from '../api/types'

export type SocketState = 'idle' | 'connecting' | 'open' | 'reconnecting'

export interface SocketInfo {
  /** `idle` when no id was given (hook disabled). */
  state: SocketState
  /** Epoch ms of the last received event (including `hello`), or null. */
  lastEventAt: number | null
  /** Number of reconnect attempts since the last successful open. */
  retries: number
}

const BACKOFF_MS = [500, 1000, 2000, 4000, 8000, 10000]

/** `ws(s)://<current host>/ws/{role}/{id}` — goes through the Vite proxy in dev. */
export function socketUrl(role: Role, id: string): string {
  const proto = backendLocation().protocol === 'https:' ? 'wss' : 'ws'
  return `${proto}://${backendLocation().host}/ws/${role}/${encodeURIComponent(id)}`
}

/**
 * Subscribe to the WebSocket fan-out for `role`/`id` with automatic reconnect (exponential backoff, max 10 s).
 * `onEvent` receives every parsed `WsEvent` (including the initial `{type: "hello"}`); it may change between
 * renders without reconnecting. Pass `id = null/undefined/''` to stay disconnected.
 * Tip: after a reconnect, refetch your react-query data — events sent while offline are not replayed.
 */
export function useSocket(
  role: Role,
  id: string | null | undefined,
  onEvent: (event: WsEvent) => void,
): SocketInfo {
  const handler = useRef(onEvent)
  useEffect(() => {
    handler.current = onEvent
  }, [onEvent])

  const [info, setInfo] = useState<SocketInfo>({ state: 'idle', lastEventAt: null, retries: 0 })

  useEffect(() => {
    if (!id) {
      setInfo({ state: 'idle', lastEventAt: null, retries: 0 })
      return
    }
    let disposed = false
    let ws: WebSocket | null = null
    let timer: number | undefined
    let attempt = 0

    const connect = () => {
      if (disposed) return
      setInfo((s) => ({ ...s, state: attempt === 0 ? 'connecting' : 'reconnecting', retries: attempt }))
      ws = new WebSocket(socketUrl(role, id))
      ws.onopen = () => {
        attempt = 0
        if (!disposed) setInfo((s) => ({ ...s, state: 'open', retries: 0 }))
      }
      ws.onmessage = (msg) => {
        if (disposed) return
        let event: WsEvent
        try {
          event = JSON.parse(String(msg.data)) as WsEvent
        } catch {
          return // ignore malformed frames; never log payloads
        }
        if (!event || typeof event.type !== 'string') return
        setInfo((s) => ({ ...s, lastEventAt: Date.now() }))
        handler.current(event)
      }
      ws.onclose = () => {
        ws = null
        if (disposed) return
        const delay = BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)]
        attempt += 1
        setInfo((s) => ({ ...s, state: 'reconnecting', retries: attempt }))
        timer = window.setTimeout(connect, delay)
      }
      ws.onerror = () => {
        // onclose follows and schedules the reconnect
      }
    }

    connect()
    return () => {
      disposed = true
      window.clearTimeout(timer)
      if (ws) {
        ws.onclose = null
        ws.onmessage = null
        // closing a CONNECTING socket logs a browser warning; close once it opens instead
        if (ws.readyState === WebSocket.CONNECTING) {
          const pending = ws
          pending.onopen = () => pending.close()
        } else {
          ws.close()
        }
      }
    }
  }, [role, id])

  return info
}
