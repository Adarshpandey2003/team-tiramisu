// CONTRACT — mirrors backend/app/{triage/schema.py, routing/models.py, cases/models.py}.
// Change both sides together. snake_case is kept on purpose (1:1 with the JSON on the wire).

// ---------- triage ----------
export interface StrokeSigns {
  face: boolean | null
  arm: boolean | null
  leg: boolean | null
  speech: boolean | null
  gaze: boolean | null
  vision: boolean | null
  neglect: boolean | null
}

export interface TriageExtraction {
  stroke_signs: StrokeSigns
  last_known_well: string | null
  onset_witnessed: boolean | null
  wake_up_stroke: boolean | null
  age: number | null
  anticoagulants: boolean | null
  stroke_mimic_hints: string[]
  location_text: string | null
  location_query?: string | null
  suggested_next_question: string | null
}

export interface AskNextItem {
  field: string
  question: string
  priority: number
}

export interface ExtractRequest {
  transcript: string
  now_iso?: string | null
}

export interface ExtractResponse {
  extraction: TriageExtraction
  lkw_iso: string | null
  ask_next: AskNextItem[]
  fast_positive: boolean
  provider: string
  model: string
  is_local: boolean
  latency_ms: number
}

export interface RaceItems {
  facial_palsy: 0 | 1 | 2
  arm_motor: 0 | 1 | 2
  leg_motor: 0 | 1 | 2
  head_gaze_deviation: 0 | 1
  aphasia_or_agnosia: 0 | 1 | 2
  hemiparesis_side: 'left' | 'right' | null
}

export const raceTotal = (r: RaceItems): number =>
  r.facial_palsy + r.arm_motor + r.leg_motor + r.head_gaze_deviation + r.aphasia_or_agnosia

// ---------- routing ----------
export type StrategyKey = 'drip_and_ship' | 'mothership'

export interface Hospital {
  id: string
  name: string
  city: string
  state: string
  lat: number
  lng: number
  stroke_unit: boolean
  thrombectomy: boolean
  level: string
  verified: boolean
  source: string | null
}

export interface DecideRequest {
  lat: number
  lng: number
  race?: number | null
  lkw_minutes_ago?: number | null
  anticoagulants?: boolean | null
  phase?: 'dispatch' | 'scene'
  include_geometry?: boolean
}

export interface StrategyResult {
  key: StrategyKey
  label: string
  first_hospital_id: string
  thrombectomy_hospital_id: string
  drive_to_first_min: number
  transfer_drive_min: number | null
  needle_min: number | null
  groin_min: number
  onset_to_needle_min: number | null
  onset_to_groin_min: number | null
  geometry: GeoJSON.FeatureCollection | null
}

export interface Decision {
  recommended: StrategyKey
  recommended_hospital_id: string
  lvo_suspected: boolean
  lysis_possible: boolean
  nearest_stroke_unit_id: string
  nearest_thrombectomy_id: string
  strategies: StrategyResult[]
  baseline_hospital_id: string
  minutes_saved_groin: number
  minutes_saved_needle: number
  explanation: string[]
  constants_version: string
  routing_provider: string
}

export interface RegionCellProps {
  best: StrategyKey
  minutes_saved_groin: number
  needle_delay_min: number
  nearest_su_id: string
  nearest_tc_id: string
}

/** GET /api/region/grid — GeoJSON grid plus top-level metadata. */
export type RegionGrid = GeoJSON.FeatureCollection<GeoJSON.Point, RegionCellProps> & {
  cell_size_deg: number // latitude step of one cell
  cell_size_lng_deg?: number // longitude step (cells are ~square in km, so wider in degrees)
  routing_provider?: string // 'matrix' | 'haversine'
  constants_version?: string
  params?: { race: number | null; lkw_minutes_ago: number | null; anticoagulants: boolean | null }
}

// ---------- cases ----------
export type CaseStatus = 'new' | 'dispatched' | 'on_scene' | 'transporting' | 'arrived' | 'treated' | 'closed'
export type Role = 'dispatch' | 'ambulance' | 'hospital' | 'region'

export interface Location {
  lat: number
  lng: number
  text?: string | null
}

export interface CaseTimestamps {
  call: string
  dispatched: string | null
  on_scene: string | null
  prealert: string | null
  arrived: string | null
  needle: string | null
  groin: string | null
}

export interface Case {
  id: string
  status: CaseStatus
  location: Location
  address_text: string | null
  callback_number: string | null
  extraction: TriageExtraction | null
  lkw_iso: string | null
  anticoagulants: boolean | null
  age: number | null
  race_items: RaceItems | null
  race_score: number | null
  unit_id: string | null
  decision: Decision | null
  target_hospital_id: string | null // current recommendation; follows every re-decide
  prealert_hospital_id: string | null // hospital the pre-alert was sealed for; only (re)pre-alert changes it
  timestamps: CaseTimestamps
}

/** GET /api/cases?unit_id= — ambulance pages pass their unit so other crews' cases never reach them. */
export interface ListCasesQuery {
  unit_id?: string | null
}

/**
 * PATCH /api/cases/{id}. Omitted key = unchanged, explicit `null` = reset to unknown
 * (`location` cannot be null). The server re-decides and emits `case.updated`.
 */
export interface UpdateCaseRequest {
  lkw_iso?: string | null
  anticoagulants?: boolean | null
  age?: number | null
  location?: Location
}

export interface CreateCaseRequest {
  location: Location
  address_text?: string | null
  callback_number?: string | null
  extraction?: TriageExtraction | null
  lkw_iso?: string | null
  anticoagulants?: boolean | null
  age?: number | null
}

export interface RaceRequest {
  items: RaceItems
  lkw_iso?: string | null
  anticoagulants?: boolean | null
}

export type StatusEvent = 'on_scene' | 'transporting' | 'arrived' | 'needle' | 'groin' | 'closed'

/** Events the receiving hospital may report via POST /api/prealerts/{case_id}/status. */
export type HospitalStatusEvent = 'arrived' | 'needle' | 'groin'

export interface HospitalStatusRequest {
  hospital_id: string
  event: HospitalStatusEvent
  at?: string | null
}

/** Minimal acknowledgement: the hospital browser never receives the Case (no address/callback). */
export interface HospitalStatusResponse {
  case_id: string
  event: HospitalStatusEvent
  at: string
  digest: string // ledger digest of this milestone
}

export interface PrealertPayload {
  case_id: string
  race: number | null
  lvo_suspected: boolean
  last_known_well: string | null
  anticoagulants: boolean | null
  age_band: string | null
  eta_iso: string | null
  strategy: string
  unit_id: string | null
}

export interface RelayRecord {
  case_id: string
  target_hospital_id: string
  ciphertext_b64: string
  created_at: string
  expires_at: string
  digest: string | null
}

export type WsEventType =
  | 'case.created' | 'case.dispatched' | 'case.updated' | 'prealert.new'
  | 'prealert.deleted' | 'status.changed' | 'case.deleted' | 'hello'

export interface WsEvent {
  type: WsEventType
  case_id: string | null
  data: Record<string, unknown>
  ts: string
}

export interface LlmHealth {
  provider: string
  model: string
  is_local: boolean
  ok: boolean
  latency_ms: number | null
  error?: string | null
}

// ---------- geocoding ----------
export type GeoPrecision = 'exact' | 'street' | 'town'

export interface GeoCandidate {
  label: string
  lat: number
  lng: number
  precision: GeoPrecision
  source: 'photon' | 'nominatim' | 'gazetteer'
  score: number
}

export interface GeoSearchResponse {
  query: string
  candidates: GeoCandidate[]
}
