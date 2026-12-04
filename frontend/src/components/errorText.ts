import { ApiError } from '../api/client'

/**
 * Human message for any thrown value. Network failures and proxy gateway errors (Vite answers 502/503/504
 * when nothing listens on the backend port) become "Backend not reachable…"; ApiErrors keep the server's
 * message. Never includes request bodies.
 */
export function errorText(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 0 || err.status === 502 || err.status === 503 || err.status === 504) {
      return 'Backend not reachable. Check the connection and try again.'
    }
    return err.message
  }
  if (err instanceof Error && err.message) return err.message
  return 'Something went wrong.'
}
