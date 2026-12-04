// Dev-only mock backend, served by Vite itself (`npm run dev:mock`). Implements docs/api-contract.md in memory:
// REST under /api, WebSocket fan-out under /ws, sealed pre-alerts with demo hospital keys.
// Never used in a build. Synthetic data only; nothing is logged.
import { createHash, randomBytes, randomInt } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import sodium from 'libsodium-wrappers'
import type { Plugin } from 'vite'
import { WebSocketServer, type WebSocket } from 'ws'
import type { LedgerEntry, LedgerEvent } from '../src/api/client.ts'
import {
  raceTotal,
  type Case,
  type CaseStatus,
  type CreateCaseRequest,
  type Hospital,
  type PrealertPayload,
  type RaceItems,
  type RelayRecord,
  type Role,
  type StatusEvent,
  type WsEventType,
} from '../src/api/types.ts'
import { assistantReply } from './assistant.ts'
import { HOSPITALS, SCENARIOS, UNITS } from './data.ts'
import { C, decide, driveMin, haversineKm, regionGrid } from './engine.ts'
import { extractTriage } from './triage.ts'

class HttpError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const STATUS_EVENTS: StatusEvent[] = ['on_scene', 'transporting', 'arrived', 'needle', 'groin', 'closed']
const ROLES: Role[] = ['dispatch', 'ambulance', 'hospital', 'region']
const ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const MIN = 60_000

const iso = (msAgo = 0) => new Date(Date.now() - msAgo).toISOString()
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const minutesSince = (at: string | null) => (at ? Math.max(0, (Date.now() - Date.parse(at)) / MIN) : null)
const hospital = (id: string | null | undefined): Hospital | undefined => HOSPITALS.find((h) => h.id === id)

function ageBand(age: number | null): string | null {
  if (age == null) return null
  const lo = Math.floor(age / 10) * 10
  return `${lo}–${lo + 9}`
}

function readScript(file: string): { transcript: string; location: { lat: number; lng: number; text: string } } {
  const raw = JSON.parse(readFileSync(new URL(`../src/stt/scripts/${file}`, import.meta.url), 'utf8')) as {
    location: { lat: number; lng: number; text: string }
    segments: { speaker: 'dispatcher' | 'caller'; text: string }[]
  }
  const label = { dispatcher: 'Leitstelle', caller: 'Anrufer' }
  return { location: raw.location, transcript: raw.segments.map((s) => `${label[s.speaker]}: ${s.text}`).join('\n') }
}

function createBackend() {
  const cases = new Map<string, Case>()
  const relay = new Map<string, RelayRecord>() // one row per case: a reroute replaces it
  const salts = new Map<string, Buffer>()
  const ledger: LedgerEntry[] = []
  const clients = new Set<{ ws: WebSocket; role: Role; id: string }>()
  const keys = new Map<string, { pk: Uint8Array; skB64: string }>()
  let llmProvider = 'mock'

  // Deterministic demo keys, so a key file stays valid across restarts. Demo only: anyone can derive them.
  for (const h of HOSPITALS) {
    const sk = createHash('sha256').update(`tib-demo-key-v1:${h.id}`).digest()
    keys.set(h.id, { pk: sodium.crypto_scalarmult_base(new Uint8Array(sk)), skB64: sk.toString('base64') })
  }

  // ---------- realtime ----------
  function send(ws: WebSocket, type: WsEventType, caseId: string | null, data: Record<string, unknown>) {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type, case_id: caseId, data, ts: iso() }))
  }

  /** dispatch + region: everything; ambulance: only its own unit's cases. */
  function emitCase(type: WsEventType, c: Case, extra: Record<string, unknown> = {}) {
    for (const cl of clients) {
      if (cl.role === 'dispatch' || cl.role === 'region') send(cl.ws, type, c.id, { ...extra, case: c })
      else if (cl.role === 'ambulance' && c.unit_id === cl.id) send(cl.ws, type, c.id, { ...extra, case: c })
    }
  }

  /** hospitals: ciphertext and status only, never case data. */
  function emitHospitals(type: WsEventType, caseId: string, data: Record<string, unknown>) {
    for (const cl of clients) if (cl.role === 'hospital') send(cl.ws, type, caseId, data)
  }

  // ---------- ledger ----------
  function digest(caseId: string, event: LedgerEvent, ts: string): string {
    let salt = salts.get(caseId)
    if (!salt) {
      salt = randomBytes(16)
      salts.set(caseId, salt)
    }
    const d = createHash('sha256').update(salt).update(JSON.stringify({ case_id: caseId, event, ts })).digest('hex')
    ledger.push({ event, digest: d, ts })
    return d
  }

  // ---------- case operations (also used to seed) ----------
  function redecide(c: Case, phase: 'dispatch' | 'scene') {
    c.decision = decide({
      lat: c.location.lat,
      lng: c.location.lng,
      race: c.race_score,
      lkw_minutes_ago: minutesSince(c.lkw_iso),
      anticoagulants: c.anticoagulants,
      phase,
    })
  }

  function getCase(id: string): Case {
    const c = cases.get(id)
    if (!c) throw new HttpError(404, `Case ${id} not found`)
    return c
  }

  function createCase(body: CreateCaseRequest, at = iso()): Case {
    const loc = body?.location
    if (!loc || typeof loc.lat !== 'number' || typeof loc.lng !== 'number')
      throw new HttpError(422, 'location.lat and location.lng are required')
    let id = ''
    do id = 'TIB-' + Array.from({ length: 6 }, () => ID_ALPHABET[randomInt(ID_ALPHABET.length)]).join('')
    while (cases.has(id))
    const c: Case = {
      id,
      status: 'new',
      location: { lat: loc.lat, lng: loc.lng, text: loc.text ?? null },
      address_text: body.address_text ?? null,
      callback_number: body.callback_number ?? null,
      extraction: body.extraction ?? null,
      lkw_iso: body.lkw_iso ?? null,
      anticoagulants: body.anticoagulants ?? body.extraction?.anticoagulants ?? null,
      age: body.age ?? body.extraction?.age ?? null,
      race_items: null,
      race_score: null,
      unit_id: null,
      decision: null,
      target_hospital_id: null,
      timestamps: { call: at, dispatched: null, on_scene: null, prealert: null, arrived: null, needle: null, groin: null },
    }
    redecide(c, 'dispatch')
    cases.set(id, c)
    digest(id, 'alarm', at)
    emitCase('case.created', c)
    return c
  }

  function dispatchCase(c: Case, unitId: unknown, at = iso()): Case {
    if (typeof unitId !== 'string' || !UNITS.some((u) => u.id === unitId)) throw new HttpError(422, `Unknown unit ${String(unitId)}`)
    c.unit_id = unitId
    c.status = 'dispatched'
    c.timestamps.dispatched = at
    emitCase('case.dispatched', c)
    return c
  }

  function scoreRace(c: Case, body: { items?: RaceItems; lkw_iso?: string | null; anticoagulants?: boolean | null }, at = iso()): Case {
    const it = body?.items
    const ok = (v: unknown, max: number) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max
    if (
      !it ||
      !ok(it.facial_palsy, 2) ||
      !ok(it.arm_motor, 2) ||
      !ok(it.leg_motor, 2) ||
      !ok(it.head_gaze_deviation, 1) ||
      !ok(it.aphasia_or_agnosia, 2) ||
      ![null, 'left', 'right'].includes(it.hemiparesis_side ?? null)
    )
      throw new HttpError(422, 'items: facial_palsy, arm_motor, leg_motor, aphasia_or_agnosia 0–2; head_gaze_deviation 0–1')
    c.race_items = { ...it, hemiparesis_side: it.hemiparesis_side ?? null }
    c.race_score = raceTotal(it)
    if (body.lkw_iso !== undefined) c.lkw_iso = body.lkw_iso
    if (body.anticoagulants !== undefined) c.anticoagulants = body.anticoagulants
    redecide(c, 'scene')
    digest(c.id, 'routing', at)
    emitCase('case.updated', c)
    return c
  }

  function sendPrealert(c: Case, hospitalId: unknown, at = iso()): RelayRecord {
    const target = hospital(typeof hospitalId === 'string' ? hospitalId : (c.target_hospital_id ?? c.decision?.recommended_hospital_id))
    if (!target) throw new HttpError(422, 'Unknown hospital')
    const old = relay.get(c.id)
    if (old) emitHospitals('prealert.deleted', c.id, { record: old })
    const driving = driveMin(haversineKm(c.location.lat, c.location.lng, target.lat, target.lng))
    const leaving = c.status === 'transporting' ? 0 : C.remainingOnSceneMin
    const payload: PrealertPayload = {
      case_id: c.id,
      race: c.race_score,
      lvo_suspected: c.decision?.lvo_suspected ?? false,
      last_known_well: c.lkw_iso,
      anticoagulants: c.anticoagulants,
      age_band: ageBand(c.age),
      eta_iso: new Date(Date.parse(at) + (driving + leaving) * MIN).toISOString(),
      strategy: c.decision?.recommended ?? 'drip_and_ship',
      unit_id: c.unit_id,
    }
    const sealed = sodium.crypto_box_seal(new TextEncoder().encode(JSON.stringify(payload)), keys.get(target.id)!.pk)
    const record: RelayRecord = {
      case_id: c.id,
      target_hospital_id: target.id,
      ciphertext_b64: Buffer.from(sealed).toString('base64'),
      created_at: at,
      expires_at: new Date(Date.parse(at) + 24 * 60 * MIN).toISOString(),
      digest: digest(c.id, 'prealert', at),
    }
    relay.set(c.id, record)
    c.target_hospital_id = target.id
    c.timestamps.prealert = at
    emitHospitals('prealert.new', c.id, { record })
    emitCase('case.updated', c)
    return record
  }

  function setStatus(c: Case, event: unknown, at = iso()): Case {
    if (!STATUS_EVENTS.includes(event as StatusEvent)) throw new HttpError(422, `event must be one of ${STATUS_EVENTS.join(', ')}`)
    const e = event as StatusEvent
    const next: Record<StatusEvent, CaseStatus> = {
      on_scene: 'on_scene',
      transporting: 'transporting',
      arrived: 'arrived',
      needle: 'treated',
      groin: 'treated',
      closed: 'closed',
    }
    c.status = next[e]
    if (e === 'on_scene' || e === 'arrived' || e === 'needle' || e === 'groin') c.timestamps[e] = at
    if (e === 'arrived') digest(c.id, 'arrival', at)
    if (e === 'needle' || e === 'groin') digest(c.id, e, at)
    emitCase('status.changed', c, { event: e, at })
    emitHospitals('status.changed', c.id, { event: e, at })
    return c
  }

  function eraseCase(c: Case) {
    const row = relay.get(c.id)
    cases.delete(c.id)
    const relayRows = relay.delete(c.id) ? 1 : 0
    const saltCount = salts.delete(c.id) ? 1 : 0
    if (row) emitHospitals('prealert.deleted', c.id, { record: row })
    emitCase('case.deleted', c)
    emitHospitals('case.deleted', c.id, {})
    return { deleted: true, case_id: c.id, erased: { case: true, relay_rows: relayRows, salts: saltCount } }
  }

  // ---------- seed: three live cases so every screen has something to show ----------
  function seed() {
    const schoenebeck = createCase(
      {
        location: { lat: 52.0189, lng: 11.7372, text: 'Friedrichstraße 22, Schönebeck (Elbe)' },
        address_text: 'Friedrichstraße 22, Schönebeck (Elbe), 1. OG',
        callback_number: '+49 3928 555 0142',
        extraction: extractTriage(
          'Anrufer: Schönebeck, Friedrichstraße 22. Mein Mann ist 69 Jahre alt. Er spricht ganz undeutlich und der rechte Arm ist schlaff. Der Mundwinkel hängt rechts herunter. Das fing vor 25 Minuten an, wir saßen beim Mittagessen. Er nimmt keine Blutverdünner.',
          iso(34 * MIN),
        ).extraction,
        lkw_iso: iso(58 * MIN),
        anticoagulants: false,
        age: 69,
      },
      iso(34 * MIN),
    )
    dispatchCase(schoenebeck, 'RTW-MD-1', iso(33 * MIN))
    setStatus(schoenebeck, 'on_scene', iso(21 * MIN))
    scoreRace(schoenebeck, { items: { facial_palsy: 1, arm_motor: 2, leg_motor: 1, head_gaze_deviation: 1, aphasia_or_agnosia: 1, hemiparesis_side: 'right' } }, iso(12 * MIN))
    setStatus(schoenebeck, 'transporting', iso(6 * MIN))
    sendPrealert(schoenebeck, null, iso(5 * MIN))

    const saw = readScript('01-salzwedel-lvo.json')
    const salzwedel = createCase(
      {
        location: saw.location,
        address_text: `${saw.location.text}, Erdgeschoss`,
        callback_number: '+49 3901 555 0187',
        extraction: extractTriage(saw.transcript, iso(24 * MIN)).extraction,
        lkw_iso: iso(64 * MIN),
        anticoagulants: false,
        age: 78,
      },
      iso(24 * MIN),
    )
    dispatchCase(salzwedel, 'RTW-SAW-1', iso(23 * MIN))
    setStatus(salzwedel, 'on_scene', iso(9 * MIN))
    scoreRace(salzwedel, { items: { facial_palsy: 1, arm_motor: 2, leg_motor: 1, head_gaze_deviation: 1, aphasia_or_agnosia: 2, hemiparesis_side: 'right' } }, iso(4 * MIN))
    sendPrealert(salzwedel, null, iso(3 * MIN))

    const wr = readScript('02-harz-wernigerode.json')
    const ex = extractTriage(wr.transcript, iso(3 * MIN))
    const harz = createCase(
      {
        location: wr.location,
        address_text: `${wr.location.text}, 2. OG`,
        callback_number: '+49 3943 555 0119',
        extraction: ex.extraction,
        lkw_iso: ex.lkw_iso,
        anticoagulants: true,
        age: 66,
      },
      iso(3 * MIN),
    )
    dispatchCase(harz, 'RTW-WR-1', iso(2 * MIN))
  }

  // ---------- HTTP ----------
  async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const text = Buffer.concat(chunks).toString('utf8')
    if (!text) return {}
    try {
      return JSON.parse(text)
    } catch {
      throw new HttpError(400, 'Invalid JSON body')
    }
  }

  function llmHealth() {
    return {
      provider: llmProvider,
      model: llmProvider === 'mock' ? 'rules-de (mock)' : `${llmProvider}, simulated by the mock`,
      is_local: llmProvider !== 'deepseek',
      ok: true,
      latency_ms: 40,
      error: null,
    }
  }

  async function route(req: IncomingMessage): Promise<[number, unknown]> {
    const url = new URL(req.url ?? '/', 'http://mock')
    const p = url.pathname.replace(/\/+$/, '')
    const q = url.searchParams
    const method = req.method ?? 'GET'
    const num = (k: string) => (q.get(k) == null || q.get(k) === '' ? null : Number(q.get(k)))

    if (method === 'GET' && p === '/api/health')
      return [200, { status: 'ok', time: iso(), llm_provider: llmProvider, routing_provider: 'haversine (mock)', relay_store: 'memory (mock)', demo: true }]
    if (method === 'GET' && p === '/api/llm/health') return [200, llmHealth()]
    if (method === 'POST' && p === '/api/llm/provider') {
      const body = await readJson(req)
      if (!['deepseek', 'ollama', 'mock'].includes(String(body.provider))) throw new HttpError(422, 'provider must be deepseek, ollama or mock')
      llmProvider = String(body.provider)
      return [200, llmHealth()]
    }
    if (method === 'GET' && p === '/api/hospitals') return [200, HOSPITALS]
    if (method === 'GET' && p === '/api/hospitals/units') return [200, UNITS]
    if (method === 'GET' && p === '/api/region/scenarios') return [200, SCENARIOS]
    if (method === 'GET' && p === '/api/region/grid') {
      const anti = q.get('anticoagulants')
      return [200, regionGrid(num('race') ?? 7, num('lkw_minutes_ago'), anti == null ? null : anti === 'true')]
    }
    if (method === 'POST' && p === '/api/routing/decide') {
      const body = await readJson(req)
      if (typeof body.lat !== 'number' || typeof body.lng !== 'number') throw new HttpError(422, 'lat and lng are required')
      return [200, decide(body as never)]
    }
    if (method === 'GET' && p === '/api/routing/geometry') {
      const to = hospital(q.get('to'))
      const fromH = hospital(q.get('from_hospital'))
      const from = fromH ? [fromH.lat, fromH.lng] : [num('from_lat'), num('from_lng')]
      if (!to || from[0] == null || from[1] == null) throw new HttpError(422, 'Need to and from_lat/from_lng or from_hospital')
      const km = haversineKm(from[0], from[1], to.lat, to.lng)
      return [
        200,
        {
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: [[from[1], from[0]], [to.lng, to.lat]] },
          properties: { source: 'straight', duration_min: Math.round(driveMin(km)), distance_km: Math.round(km * C.detour) },
        },
      ]
    }
    if (method === 'POST' && p === '/api/triage/extract') {
      const body = await readJson(req)
      if (typeof body.transcript !== 'string') throw new HttpError(422, 'transcript is required')
      await sleep(250 + Math.random() * 450)
      const res = extractTriage(body.transcript, typeof body.now_iso === 'string' ? body.now_iso : null)
      return [200, { ...res, provider: llmProvider, latency_ms: Math.round(300 + Math.random() * 400) }]
    }
    if (method === 'GET' && p === '/api/cases')
      return [200, [...cases.values()].sort((a, b) => b.timestamps.call.localeCompare(a.timestamps.call))]
    if (method === 'POST' && p === '/api/cases') return [200, createCase((await readJson(req)) as unknown as CreateCaseRequest)]

    const m = p.match(/^\/api\/cases\/([^/]+)(?:\/(dispatch|race|prealert|status|assistant))?$/)
    if (m) {
      const c = getCase(decodeURIComponent(m[1]))
      if (!m[2] && method === 'GET') return [200, c]
      if (!m[2] && method === 'DELETE') return [200, eraseCase(c)]
      if (method === 'POST') {
        const body = await readJson(req)
        if (m[2] === 'dispatch') return [200, dispatchCase(c, body.unit_id)]
        if (m[2] === 'race') return [200, scoreRace(c, body as never)]
        if (m[2] === 'prealert') return [200, sendPrealert(c, body.hospital_id)]
        if (m[2] === 'status') return [200, setStatus(c, body.event, typeof body.at === 'string' ? body.at : iso())]
        if (m[2] === 'assistant') {
          const msgs = body.messages
          const ok =
            Array.isArray(msgs) &&
            msgs.length > 0 &&
            msgs.every((t) => (t?.role === 'user' || t?.role === 'assistant') && typeof t.content === 'string' && t.content.length <= 2000) &&
            msgs.at(-1).role === 'user'
          if (!ok) throw new HttpError(422, 'messages must be {role, content} turns ending with the crew’s question')
          // Only numbers: the vitals are used for this answer and kept nowhere.
          const raw = (body.vitals ?? {}) as Record<string, unknown>
          const vitals = Object.fromEntries(
            (['sugar', 'spo2', 'sys', 'dia'] as const).filter((k) => typeof raw[k] === 'number' && Number.isFinite(raw[k])).map((k) => [k, raw[k] as number]),
          )
          await sleep(500 + Math.random() * 700)
          const { provider, model, is_local } = llmHealth()
          return [200, { ...assistantReply(c, msgs, vitals), provider, model, is_local }]
        }
      }
    }
    if (method === 'GET' && p === '/api/prealerts') return [200, [...relay.values()]]
    if (method === 'GET' && p === '/api/prealerts/pubkeys')
      return [200, Object.fromEntries([...keys].map(([id, k]) => [id, Buffer.from(k.pk).toString('base64')]))]
    if (method === 'GET' && p === '/api/prealerts/ledger') return [200, ledger]
    const key = p.match(/^\/api\/dev\/demo-key\/([^/]+)$/)
    if (method === 'GET' && key) {
      const k = keys.get(decodeURIComponent(key[1]))
      if (!k) throw new HttpError(404, 'Unknown hospital')
      return [200, { hospital_id: decodeURIComponent(key[1]), secret_key_b64: k.skB64, note: 'Demo key from the mock backend.' }]
    }
    throw new HttpError(404, `No mock route for ${method} ${p}`)
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    let status = 200
    let body: unknown
    try {
      ;[status, body] = await route(req)
    } catch (e) {
      status = e instanceof HttpError ? e.status : 500
      body = { detail: e instanceof Error ? e.message : 'Mock error' }
    }
    res.statusCode = status
    res.setHeader('Content-Type', 'application/json')
    res.setHeader('Cache-Control', 'no-store')
    res.end(JSON.stringify(body))
  }

  function connect(ws: WebSocket, role: Role, id: string) {
    const client = { ws, role, id }
    clients.add(client)
    ws.on('close', () => clients.delete(client))
    ws.on('error', () => clients.delete(client))
    send(ws, 'hello', null, { role, id })
  }

  if (process.env.TIB_MOCK_SEED !== '0') seed()
  return { handle, connect }
}

export function mockBackend(): Plugin {
  return {
    name: 'tib-mock-backend',
    apply: 'serve',
    async configureServer(server) {
      await sodium.ready
      const backend = createBackend()
      server.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith('/api/')) return next()
        void backend.handle(req, res)
      })
      const wss = new WebSocketServer({ noServer: true })
      server.httpServer?.on('upgrade', (req, socket, head) => {
        const m = req.url?.match(/^\/ws\/([a-z]+)\/([^/?#]+)/)
        if (!m || !ROLES.includes(m[1] as Role)) return // anything else (Vite HMR) is not ours
        wss.handleUpgrade(req, socket, head, (ws) => backend.connect(ws, m[1] as Role, decodeURIComponent(m[2])))
      })
      server.config.logger.info('  ➜  Mock backend: /api and /ws served in memory (synthetic data)')
    },
  }
}
