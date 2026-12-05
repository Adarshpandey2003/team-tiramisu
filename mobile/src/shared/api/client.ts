// GENERATED COPY of team-tiramisu/frontend/src/api/client.ts by scripts/sync-shared.mjs — do not edit here.
// Edit it in team-tiramisu/frontend, then run `npm run sync-shared`. RN patch: backend URL from src/config/backend.ts.
import { backendFetch } from '../../config/backend'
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
  GeoSearchResponse,
  Hospital,
  HospitalStatusEvent,
  HospitalStatusResponse,
  ListCasesQuery,
  LlmHealth,
  RaceRequest,
  RegionGrid,
  RelayRecord,
  Scenario,
  StatusEvent,
  TimeProfile,
  DecisionMode,
  UpdateCaseRequest,
} from './types'

// Moved to the contract file; re-exported so `import type { RegionGrid, Scenario } from './client'` keeps working.
export type { RegionGrid, Scenario } from './types'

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

export interface RegionGridQuery {
  race?: number
  lkw_minutes_ago?: number | null
  anticoagulants?: boolean | null
  /** Time profile; omitted = server default (realistic). The grid is always ground transport, rule mode. */
  profile?: TimeProfile | null
}

export interface ScenarioQuery {
  /** true = all 208 handout cases instead of the 8 SHOW cases. */
  all?: boolean
  profile?: TimeProfile | null
}

export interface ScenarioDecisionQuery {
  profile?: TimeProfile | null
  mode?: DecisionMode | null
  /** false = ignore the case's helicopter availability. */
  helicopter?: boolean
}

/** GET /api/stt/health — local faster-whisper status (never triggers a model load). */
export interface SttHealth {
  available: boolean
  loaded: boolean
  model: string
  device: 'cuda' | 'cpu' | null
  compute_type: string | null
  language: string
  error: string | null
}

export interface SttTranscribeOptions {
  /** 'en' | 'de' | 'auto'; omitted = server default. */
  language?: string
  /** Tail (≤ 200 chars) of the transcript so far: context for Whisper. */
  prompt?: string
  /** Comma-separated extra hotwords (place names …). */
  hotwords?: string
}

export interface SttTranscribeResponse {
  text: string
  segments: { start: number; end: number; text: string }[]
  language: string
  duration_s: number
  latency_ms: number
  model: string
  device: string
  is_local: boolean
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
  return send<T>(buildUrl(path, opts.query), init)
}

async function send<T>(url: string, init: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await backendFetch(url, init)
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

// ---------- speech-to-text (local Whisper) ----------

export const sttHealth = (signal?: AbortSignal) => request<SttHealth>('GET', '/api/stt/health', { signal })

/**
 * Transcribe one audio chunk (16 kHz mono PCM16 WAV) on the local Whisper server. Multipart, so it bypasses the
 * JSON `request()` but throws the same `ApiError` (status 0 = backend not reachable, 503 = model unavailable).
 * Audio and transcript are never logged.
 */
export async function sttTranscribe(
  audio: Blob,
  opts: SttTranscribeOptions = {},
  signal?: AbortSignal,
): Promise<SttTranscribeResponse> {
  const form = new FormData()
  form.append('file', audio, 'chunk.wav')
  if (opts.language) form.append('language', opts.language)
  if (opts.prompt) form.append('prompt', opts.prompt)
  if (opts.hotwords) form.append('hotwords', opts.hotwords)
  return send<SttTranscribeResponse>('/api/stt/transcribe', {
    method: 'POST',
    body: form,
    signal,
    headers: { Accept: 'application/json' },
  })
}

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

/** The 8 handout SHOW cases (or all 208 with `{all: true}`). `lkw_minutes_ago` is at the scene decision point. */
export const getScenarios = (q: ScenarioQuery = {}, signal?: AbortSignal) =>
  request<Scenario[]>('GET', '/api/region/scenarios', { query: { all: q.all ? 1 : undefined, profile: q.profile }, signal })

/** All 208 handout cases (`showcase` true = only SHOW, false = only SYN). */
export const getAllScenarios = (q: { showcase?: boolean; profile?: TimeProfile | null } = {}, signal?: AbortSignal) =>
  request<Scenario[]>('GET', '/api/scenarios', { query: { ...q }, signal })

export const getScenario = (caseId: string, profile?: TimeProfile | null, signal?: AbortSignal) =>
  request<Scenario>('GET', `/api/scenarios/${enc(caseId)}`, { query: { profile }, signal })

/** Engine decision for one handout case at the scene decision point. */
export const getScenarioDecision = (caseId: string, q: ScenarioDecisionQuery = {}, signal?: AbortSignal) =>
  request<Decision>('GET', `/api/scenarios/${enc(caseId)}/decision`, { query: { ...q }, signal })

// ---------- triage ----------

export const extract = (req: ExtractRequest, signal?: AbortSignal) =>
  request<ExtractResponse>('POST', '/api/triage/extract', { body: req, signal })

// ---------- geocoding ----------

/**
 * Address search (Saxony-Anhalt). Candidates come back best first; `precision` says whether the pin is the exact
 * house, only the street or only the town. The query text is a call address, so it is never logged here either.
 */
export const geoSearch = (q: string, limit = 5, signal?: AbortSignal) =>
  request<GeoSearchResponse>('GET', '/api/geo/search', { query: { q, limit }, signal })

// ---------- cases ----------

/**
 * Dispatch: `listCases(signal)` -> every case. Ambulance: `listCases({ unit_id }, signal)` -> only that
 * unit's cases (server-side filter, so other crews' addresses/callback numbers never reach the page).
 */
export function listCases(signal?: AbortSignal): Promise<Case[]>
export function listCases(params?: ListCasesQuery, signal?: AbortSignal): Promise<Case[]>
export function listCases(a?: ListCasesQuery | AbortSignal, b?: AbortSignal): Promise<Case[]> {
  const isSignal = typeof AbortSignal !== 'undefined' && a instanceof AbortSignal
  const params = isSignal ? undefined : (a as ListCasesQuery | undefined)
  const signal = isSignal ? (a as AbortSignal) : b
  return request<Case[]>('GET', '/api/cases', { query: { unit_id: params?.unit_id ?? undefined }, signal })
}

export const getCase = (caseId: string, signal?: AbortSignal) =>
  request<Case>('GET', `/api/cases/${enc(caseId)}`, { signal })

export const createCase = (req: CreateCaseRequest) => request<Case>('POST', '/api/cases', { body: req })

/**
 * Correct LKW / anticoagulants / age / location / routing options. `null` resets a fact to unknown (or a routing
 * option to the server default); omitted keys stay. The server re-decides and emits `case.updated`.
 */
export const patchCase = (caseId: string, body: UpdateCaseRequest) =>
  request<Case>('PATCH', `/api/cases/${enc(caseId)}`, { body })

export const dispatchCase = (caseId: string, unitId: string) =>
  request<Case>('POST', `/api/cases/${enc(caseId)}/dispatch`, { body: { unit_id: unitId } })

export const submitRace = (caseId: string, req: RaceRequest) =>
  request<Case>('POST', `/api/cases/${enc(caseId)}/race`, { body: req })

/** Seal the pre-alert for `hospitalId` (default: the case's recommended hospital). Replaces older relay rows. */
export const sendPrealert = (caseId: string, hospitalId?: string | null) =>
  request<RelayRecord>('POST', `/api/cases/${enc(caseId)}/prealert`, {
    body: hospitalId ? { hospital_id: hospitalId } : {},
  })

/** Crew / dispatch status event. Returns the full Case — do NOT use from the hospital page (see hospitalStatus). */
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

/**
 * Hospital milestone (arrived / needle / groin). 403 unless `hospitalId` is the pre-alerted hospital.
 * Returns only `{case_id, event, at, digest}` — the hospital browser never receives the Case.
 */
export const hospitalStatus = (caseId: string, hospitalId: string, event: HospitalStatusEvent, at?: string | null) =>
  request<HospitalStatusResponse>('POST', `/api/prealerts/${enc(caseId)}/status`, {
    body: at ? { hospital_id: hospitalId, event, at } : { hospital_id: hospitalId, event },
  })

/** Dev mock only (health.demo): the demo secret key of a hospital. A real backend never serves secret keys. */
export const getDemoKey = (hospitalId: string) =>
  request<{ hospital_id: string; secret_key_b64: string }>('GET', `/api/dev/demo-key/${enc(hospitalId)}`)

// ---------- react-query keys (shared so invalidation works across pages) ----------

export const queryKeys = {
  health: ['health'] as const,
  llmHealth: ['llm-health'] as const,
  sttHealth: ['stt-health'] as const,
  hospitals: ['hospitals'] as const,
  units: ['units'] as const,
  scenarios: (q: ScenarioQuery = {}) => ['scenarios', q] as const,
  cases: ['cases'] as const,
  case: (id: string) => ['cases', id] as const,
  unitCases: (unitId: string) => ['cases', 'unit', unitId] as const,
  prealerts: (hospitalId?: string | null) => ['prealerts', hospitalId ?? 'all'] as const,
  pubkeys: ['pubkeys'] as const,
  ledger: ['ledger'] as const,
  regionGrid: (q: RegionGridQuery) => ['region-grid', q] as const,
  geoSearch: (q: string, limit = 5) => ['geo-search', q, limit] as const,
}
