// GENERATED COPY of team-tiramisu/frontend/src/api/types.ts by scripts/sync-shared.mjs — do not edit here.
// Edit it in team-tiramisu/frontend, then run `npm run sync-shared`.
// CONTRACT — mirrors backend/app/{triage/schema.py, routing/models.py, cases/models.py, geo/models.py, api/*.py}.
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
  /** As heard (speech-to-text spelling). */
  location_text: string | null
  /** LLM's best guess of the real German address for geocoding (null if no location). */
  location_query?: string | null
  suggested_next_question: string | null
}

export interface AskNextItem {
  field: string
  /** Deterministic English fallback question. */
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
  // optional, additive (handout centers.csv)
  short_name?: string | null
  su_level?: string | null
  dsg_certified?: boolean | null
  comprehensive_certificate?: boolean | null
  thrombectomy_basis?: string | null
  monitoring_beds?: number | null
  verified_note?: string | null
  extension?: boolean
}

export type TimeProfile = 'target' | 'realistic'
export type DecisionMode = 'rule' | 'expected'
export type TransportMode = 'ground' | 'air'
export type ThrombectomyWindow = 'standard' | 'late' | 'closed'

export interface DecideRequest {
  lat: number
  lng: number
  race?: number | null
  lkw_minutes_ago?: number | null
  anticoagulants?: boolean | null
  phase?: 'dispatch' | 'scene'
  include_geometry?: boolean
  // optional, additive
  /** call -> ambulance on scene (phase="dispatch" only); null = profile default. */
  response_min?: number | null
  helicopter_available?: boolean
  profile?: TimeProfile | null
  decision_mode?: DecisionMode | null
  /** false = wake-up / unwitnessed: lkw_minutes_ago is the last-known-well. */
  onset_known?: boolean | null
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
  // optional, additive
  /** First leg; drive_to_first_min is in this mode. */
  transport_mode?: TransportMode | null
  /** Stroke unit -> thrombectomy centre leg (drip-and-ship with transfer only). */
  transfer_mode?: TransportMode | null
  /** Road time of the first leg, for comparison with a helicopter leg. */
  ground_drive_to_first_min?: number | null
  /** p_lvo*groin + (1-p_lvo)*needle (needs RACE). */
  expected_treatment_min?: number | null
  thrombectomy_window?: ThrombectomyWindow | null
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
  // optional, additive
  /** LVO probability 0–1 from RACE; null without RACE. */
  p_lvo?: number | null
  decision_mode?: DecisionMode | null
  time_profile?: string | null
  helicopter_available?: boolean | null
  recommended_transport_mode?: TransportMode | null
  /** e.g. late_window_requires_advanced_imaging, lysis_window_closed, anticoagulated_no_lysis */
  flags?: string[]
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
  time_profile?: string
  params?: { race: number | null; lkw_minutes_ago: number | null; anticoagulants: boolean | null }
}

/** RACE items of a handout scenario (GET /api/region/scenarios). */
export interface ScenarioRaceItems {
  facial: number
  arm: number
  leg: number
  gaze: number
  aphasia: number
  agnosia: number
}

/** Handout case (SHOW-01..08 / SYN-001..200). Never carries ground truth. */
export interface Scenario {
  id: string
  /** "SHOW-01: <title>" */
  name: string
  description: string
  lat: number
  lng: number
  race: number
  /** Minutes since last-known-well at the scene decision point (send with phase="scene"). */
  lkw_minutes_ago: number
  /** Not in the handout: always null (unknown). */
  anticoagulants: boolean | null
  // optional, additive (handout scenarios.csv)
  showcase?: boolean
  helicopter_available?: boolean | null
  daylight?: boolean | null
  weather?: string | null
  response_min?: number | null
  /** Local time of the call (HH:MM). */
  call_time?: string | null
  /** false = wake-up / unwitnessed. */
  onset_known?: boolean | null
  onset_to_call_min?: number | null
  lkw_to_call_min?: number | null
  race_items?: Partial<ScenarioRaceItems> | null
  weak_side?: string | null
  nearest_town?: string | null
  phase?: 'scene'
  time_profile?: string | null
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

/**
 * Per-case routing inputs (optional, additive). null = server default (no helicopter, TIME_PROFILE,
 * DECISION_MODE, profile response time). Stored on the case and passed to every re-decide.
 */
export interface RoutingOptions {
  helicopter_available?: boolean | null
  time_profile?: TimeProfile | null
  decision_mode?: DecisionMode | null
  /** call -> ambulance on scene (dispatch phase only), >= 0. */
  response_min?: number | null
}

export interface Case extends RoutingOptions {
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
  /** Current recommendation; follows every re-decide. */
  target_hospital_id: string | null
  /** Hospital the pre-alert was sealed for; only (re)pre-alert changes it. */
  prealert_hospital_id: string | null
  timestamps: CaseTimestamps
}

/** GET /api/cases?unit_id= — ambulance pages pass their unit so other crews' cases never reach them. */
export interface ListCasesQuery {
  unit_id?: string | null
}

/**
 * PATCH /api/cases/{id}. Omitted key = unchanged, explicit `null` = reset to unknown / server default
 * (`location` cannot be null). The server re-decides and emits `case.updated`.
 */
export interface UpdateCaseRequest extends RoutingOptions {
  lkw_iso?: string | null
  anticoagulants?: boolean | null
  age?: number | null
  location?: Location
}

export interface CreateCaseRequest extends RoutingOptions {
  location: Location
  address_text?: string | null
  callback_number?: string | null
  extraction?: TriageExtraction | null
  lkw_iso?: string | null
  anticoagulants?: boolean | null
  age?: number | null
}

/** Routing options sent here (non-null) replace the case's stored values; omitted/null = unchanged. */
export interface RaceRequest extends RoutingOptions {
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
  /** Ledger digest of this milestone. */
  digest: string
}

export interface PrealertPayload {
  case_id: string
  race: number | null
  lvo_suspected: boolean
  last_known_well: string | null
  anticoagulants: boolean | null
  /** Always null since 2026-12-04 (no age in the pre-alert, privacy by design); kept for compatibility. */
  age_band?: string | null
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

/** Vitals typed on the crew's tablet: blood sugar (mg/dL), SpO₂ (%), systolic and diastolic pressure (mmHg). A missing field was not taken. */
export type VitalSigns = Partial<Record<'sugar' | 'spo2' | 'sys' | 'dia', number>>

export interface AssistantTurn {
  role: 'user' | 'assistant'
  content: string
}

export interface AssistantRequest {
  /** The conversation so far, oldest first; the last turn is the crew's question. */
  messages: AssistantTurn[]
  /** Used for this answer only: the case does not store vitals. */
  vitals?: VitalSigns
}

export interface AssistantReply {
  /** Markdown. */
  reply: string
  /** Follow-up questions the crew can tap. */
  suggestions: string[]
  provider: string
  model: string
  is_local: boolean
}

// ---------- geocoding ----------
export type GeoPrecision = 'exact' | 'street' | 'town'

export interface GeoCandidate {
  label: string
  lat: number
  lng: number
  precision: GeoPrecision
  source: 'photon' | 'nominatim' | 'gazetteer'
  /** 0..1, higher = better; < ~0.6 = uncertain, let the dispatcher confirm. */
  score: number
}

export interface GeoSearchResponse {
  query: string
  candidates: GeoCandidate[]
}
