// Typed REST client — one function per endpoint in docs/api-contract.md.
// All calls go to relative /api/... paths (Vite proxies them to the backend on :8000).
// Never log request bodies here: transcripts and case data must not end up in the console.

import type {
  AssistantReply,
  AssistantRequest,
  Case,
  CreateCaseRequest,
  DecideRequest,
  Decision,
  ExtractRequest,
  ExtractResponse,
  Hospital,
  LlmHealth,
  RaceRequest,
  RegionCellProps,
  RelayRecord,
  StatusEvent,
} from './types'

// ---------- local types (not in the contract file types.ts) ----------

export interface ApiHealth {
  status: string
  time: string
  llm_provider: string
  routing_provider: string
  relay_store: string
  /** Only the dev mock sets this (npm run dev:mock): demo hospital keys can be fetched. */
  demo?: boolean
}

export interface Unit {
  id: string
  name: string
  base_lat: number
  base_lng: number
}

export interface Scenario {
  id: string
  name: string
  description: string
  lat: number
  lng: number
  race: number
  lkw_minutes_ago: number
  anticoagulants: boolean
}

export type LedgerEvent = 'alarm' | 'routing' | 'prealert' | 'arrival' | 'needle' | 'groin'

export interface LedgerEntry {
  event: LedgerEvent
  digest: string
  ts: string
}

export interface DeleteResult {
  deleted: boolean
  case_id: string
  erased: { case: boolean; relay_rows: number; salts: number }
}

export type LlmProviderName = 'deepseek' | 'ollama' | 'mock'

export interface RouteProps {
  source: 'osrm' | 'straight'
  duration_min: number
  distance_km: number
}
export type RouteFeature = GeoJSON.Feature<GeoJSON.LineString, RouteProps>

export type GeometryQuery =
  | { from_lat: number; from_lng: number; to: string }
  | { from_hospital: string; to: string }

export type RegionGrid = GeoJSON.FeatureCollection<GeoJSON.Point, RegionCellProps> & {
  cell_size_deg: number
}

export interface RegionGridQuery {
  race?: number
  lkw_minutes_ago?: number | null
  anticoagulants?: boolean | null
}

/** `{hospital_id: public_key_b64}` */
export type PubkeyMap = Record<string, string>

// ---------- fetch wrapper ----------

export class ApiError extends Error {
  readonly status: number
  readonly detail: unknown

  constructor(status: number, message: string, detail: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.detail = detail
  }
}

type QueryValue = string | number | boolean | null | undefined

export interface RequestOptions {
  query?: Record<string, QueryValue>
  body?: unknown
  signal?: AbortSignal
}

function buildUrl(path: string, query?: Record<string, QueryValue>): string {
  if (!query) return path
  const params = new URLSearchParams()
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null) continue
    params.set(k, String(v))
  }
  const qs = params.toString()
  return qs ? `${path}?${qs}` : path
}

function errorMessage(status: number, detail: unknown): string {
  if (typeof detail === 'string' && detail) return detail
  if (detail && typeof detail === 'object' && 'detail' in detail) {
    const d = (detail as { detail: unknown }).detail
    if (typeof d === 'string') return d
    // FastAPI validation errors: [{loc, msg, type}]
    if (Array.isArray(d) && d.length && typeof d[0]?.msg === 'string') {
      return d.map((e: { msg: string }) => e.msg).join('; ')
    }
  }
  return `HTTP ${status}`
}

/** Low-level typed fetch. Throws `ApiError` on non-2xx, returns parsed JSON (or `undefined` for 204). */
export async function request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
  const init: RequestInit = { method, signal: opts.signal, headers: { Accept: 'application/json' } }
  if (opts.body !== undefined) {
    init.headers = { ...init.headers, 'Content-Type': 'application/json' }
    init.body = JSON.stringify(opts.body)
  }
  let res: Response
  try {
    res = await fetch(buildUrl(path, opts.query), init)
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err
    throw new ApiError(0, 'Backend not reachable', null)
  }
  const text = await res.text()
  let data: unknown = undefined
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = text
    }
  }
  if (!res.ok) throw new ApiError(res.status, errorMessage(res.status, data), data)
  return data as T
}

const enc = encodeURIComponent

// ---------- health / model ----------

export const getHealth = (signal?: AbortSignal) => request<ApiHealth>('GET', '/api/health', { signal })

export const getLlmHealth = (probe = false, signal?: AbortSignal) =>
  request<LlmHealth>('GET', '/api/llm/health', { query: { probe: probe ? 1 : undefined }, signal })

export const setLlmProvider = (provider: LlmProviderName) =>
  request<LlmHealth>('POST', '/api/llm/provider', { body: { provider } })

// ---------- hospitals / units ----------

export const getHospitals = (signal?: AbortSignal) => request<Hospital[]>('GET', '/api/hospitals', { signal })

export const getUnits = (signal?: AbortSignal) => request<Unit[]>('GET', '/api/hospitals/units', { signal })

// ---------- routing / region ----------

export const decide = (req: DecideRequest, signal?: AbortSignal) =>
  request<Decision>('POST', '/api/routing/decide', { body: req, signal })

export const getGeometry = (q: GeometryQuery, signal?: AbortSignal) =>
  request<RouteFeature>('GET', '/api/routing/geometry', { query: { ...q }, signal })

export const getRegionGrid = (q: RegionGridQuery = {}, signal?: AbortSignal) =>
  request<RegionGrid>('GET', '/api/region/grid', { query: { ...q }, signal })

export const getScenarios = (signal?: AbortSignal) => request<Scenario[]>('GET', '/api/region/scenarios', { signal })

// ---------- triage ----------

export const extract = (req: ExtractRequest, signal?: AbortSignal) =>
  request<ExtractResponse>('POST', '/api/triage/extract', { body: req, signal })

// ---------- cases ----------

export const listCases = (signal?: AbortSignal) => request<Case[]>('GET', '/api/cases', { signal })

export const getCase = (caseId: string, signal?: AbortSignal) =>
  request<Case>('GET', `/api/cases/${enc(caseId)}`, { signal })

export const createCase = (req: CreateCaseRequest) => request<Case>('POST', '/api/cases', { body: req })

export const dispatchCase = (caseId: string, unitId: string) =>
  request<Case>('POST', `/api/cases/${enc(caseId)}/dispatch`, { body: { unit_id: unitId } })

export const submitRace = (caseId: string, req: RaceRequest) =>
  request<Case>('POST', `/api/cases/${enc(caseId)}/race`, { body: req })

/** Seal the pre-alert for `hospitalId` (default: the case's recommended hospital). Replaces older relay rows. */
export const sendPrealert = (caseId: string, hospitalId?: string | null) =>
  request<RelayRecord>('POST', `/api/cases/${enc(caseId)}/prealert`, {
    body: hospitalId ? { hospital_id: hospitalId } : {},
  })

export const postStatus = (caseId: string, event: StatusEvent, at?: string | null) =>
  request<Case>('POST', `/api/cases/${enc(caseId)}/status`, { body: at ? { event, at } : { event } })

/** The crew's question about this case, with the conversation so far. Explains the routing; never changes it. */
export const askAssistant = (caseId: string, req: AssistantRequest, signal?: AbortSignal) =>
  request<AssistantReply>('POST', `/api/cases/${enc(caseId)}/assistant`, { body: req, signal })

/** GDPR erasure: removes the case, its relay ciphertexts and digest salts. */
export const deleteCase = (caseId: string) => request<DeleteResult>('DELETE', `/api/cases/${enc(caseId)}`)

// ---------- pre-alerts / privacy ----------

export const listPrealerts = (hospitalId?: string | null, signal?: AbortSignal) =>
  request<RelayRecord[]>('GET', '/api/prealerts', { query: { hospital_id: hospitalId ?? undefined }, signal })

export const getPubkeys = (signal?: AbortSignal) => request<PubkeyMap>('GET', '/api/prealerts/pubkeys', { signal })

export const getLedger = (signal?: AbortSignal) => request<LedgerEntry[]>('GET', '/api/prealerts/ledger', { signal })

/** Dev mock only (health.demo): the demo secret key of a hospital. A real backend never serves secret keys. */
export const getDemoKey = (hospitalId: string) =>
  request<{ hospital_id: string; secret_key_b64: string }>('GET', `/api/dev/demo-key/${enc(hospitalId)}`)

// ---------- react-query keys (shared so invalidation works across pages) ----------

export const queryKeys = {
  health: ['health'] as const,
  llmHealth: ['llm-health'] as const,
  hospitals: ['hospitals'] as const,
  units: ['units'] as const,
  scenarios: ['scenarios'] as const,
  cases: ['cases'] as const,
  case: (id: string) => ['cases', id] as const,
  prealerts: (hospitalId?: string | null) => ['prealerts', hospitalId ?? 'all'] as const,
  pubkeys: ['pubkeys'] as const,
  ledger: ['ledger'] as const,
  regionGrid: (q: RegionGridQuery) => ['region-grid', q] as const,
}
