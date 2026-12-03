import { ApiError } from '../../api/client'

/**
 * Short human message for a failed request. Network failures and proxy gateway errors (Vite answers
 * 502/503/504 when nothing listens on :8000) become "backend not reachable"; everything else keeps the
 * server's message.
 */
export function errorText(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 0 || err.status === 502 || err.status === 503 || err.status === 504) {
      return 'backend not reachable'
    }
    return err.message
  }
  return err instanceof Error && err.message ? err.message : 'request failed'
}
