// Where the laptop backend lives. The shared API client and socket (src/shared, verbatim web copies) call relative
// /api and ws paths; the sync script routes them through backendFetch() / backendLocation() here.
// Set from the Settings screen (persisted in AsyncStorage by src/settings/SettingsProvider.tsx).

/** Build-time default: EXPO_PUBLIC_API_URL (e.g. http://192.168.1.10:8000), else the Android emulator's host alias. */
export const DEFAULT_API_URL = normalizeBaseUrl(process.env.EXPO_PUBLIC_API_URL ?? '') || 'http://localhost:8000' // real phone: adb reverse tcp:8000 tcp:8000 (emulator: http://10.0.2.2:8000)

let baseUrl = DEFAULT_API_URL

/** `" 192.168.1.10:8000/ "` -> `"http://192.168.1.10:8000"`; '' if empty. */
export function normalizeBaseUrl(input: string): string {
  let s = input.trim().replace(/\/+$/, '')
  if (!s) return ''
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`
  return s.replace(/\/api$/i, '')
}

export function setBackendBaseUrl(url: string): void {
  baseUrl = normalizeBaseUrl(url) || DEFAULT_API_URL
}

export function getBackendBaseUrl(): string {
  return baseUrl
}

/** Relative `/api/...` -> absolute on the configured backend; absolute URLs pass through. */
export function apiUrl(path: string): string {
  return path.startsWith('/') ? `${baseUrl}${path}` : path
}

/** `{protocol: 'http:', host: '192.168.1.10:8000'}` of the backend (RN's URL has no protocol/host getters). */
export function backendLocation(): { protocol: string; host: string } {
  const m = /^(https?:)\/\/([^/?#]+)/i.exec(baseUrl)
  return m ? { protocol: m[1].toLowerCase(), host: m[2] } : { protocol: 'http:', host: 'localhost:8000' }
}

/** A request that hangs longer than this (Wi-Fi gone, wrong IP) fails as "backend not reachable" instead. */
export const REQUEST_TIMEOUT_MS = 15_000
/** POST /api/cases/{id}/assistant waits for the backend's LLM (its own timeout is 30 s, then rules answer). */
const ASSISTANT_TIMEOUT_MS = 60_000

/**
 * fetch() for the shared API client: absolute backend URL + timeout. A timeout rejects with a TypeError (like a
 * network failure), so the client reports ApiError(0, 'Backend not reachable'); the caller's own abort stays an
 * AbortError.
 */
export function backendFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const ctrl = new AbortController()
  const outer = init.signal
  const onAbort = () => ctrl.abort()
  if (outer?.aborted) ctrl.abort()
  else outer?.addEventListener('abort', onAbort)
  const ms = /\/assistant$/.test(url.split('?')[0]) ? ASSISTANT_TIMEOUT_MS : REQUEST_TIMEOUT_MS
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      ctrl.abort()
      reject(new TypeError('Network request timed out'))
    }, ms)
  })
  return Promise.race([fetch(apiUrl(url), { ...init, signal: ctrl.signal }), timeout]).finally(() => {
    clearTimeout(timer)
    outer?.removeEventListener('abort', onAbort)
  })
}
