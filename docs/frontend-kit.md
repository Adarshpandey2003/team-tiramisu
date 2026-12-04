# Frontend kit (shared components, hooks, API client)

Owner: frontend foundation. Page agents import from here; please don't fork these files. If something is missing,
add it inside your own `components/<page>/` folder, or ask for a kit change.

Stack: React 19, Vite 8, TypeScript 7, Tailwind v4 (`@tailwindcss/vite`, tokens live in `src/index.css`),
react-router-dom 7, @tanstack/react-query 5, leaflet + react-leaflet 5, libsodium-wrappers.

```
src/
  main.tsx            QueryClientProvider + BrowserRouter + self-hosted fonts
  App.tsx             AppShell + lazy routes  / /dispatch /ambulance/:unitId /hospital/:hospitalId /region
  index.css           Tailwind v4 @theme tokens, leaflet css, base styles, utilities (num, tabular, eyebrow)
  api/types.ts        CONTRACT (do not edit)
  api/client.ts       fetch wrapper + one function per endpoint + local types + queryKeys
  hooks/              useSocket, useNow, useHospitals (+ useUnits, useScenarios, maps), useLlmHealth (+ useApiHealth)
  lib/                crypto.ts (sealed-box open), format.ts (minutes/clock/cx), geo.ts (bounds, polylines)
  components/*.tsx    shared kit (flat). Page-specific components go in components/<page>/
  pages/*.tsx         one default-exported page per route (placeholders until the page agents replace them)
```

Pages must `export default` their component (App.tsx lazy-loads them). The content area (`<main>`) is
`flex-1 min-h-0 overflow-auto` under a 48 px top bar, so `h-full` on your page root fills the viewport.

Type-check: `cd frontend && npx tsc -p tsconfig.app.json --noEmit`. Dev server: `npx vite` (port 5173, proxies `/api` + `/ws` to `:8000`).

> A second Vite on a spare port shares `frontend/node_modules/.vite` (dep cache + lock) with the main dev server.
> Do not use `--bypass-lock` with a different config: the second server re-optimizes and replaces the main server's
> `deps/`, so the main tab breaks until that server is restarted. Give QA harnesses their own `cacheDir`.

---

## Design tokens (`src/index.css`)

Tailwind classes are generated from the `@theme` tokens:

| Token | Value | Use |
|---|---|---|
| `ink` / `ink-soft` / `ink-muted` | `#0F172A` / `#475569` / `#94A3B8` | text: primary / secondary / tertiary |
| `canvas` / `surface` | `#FFFFFF` / `#F8FAFC` | page background / subtle panels, table headers |
| `line` / `line-strong` | `#E2E8F0` / `#CBD5E1` | 1 px borders / dividers |
| `primary` (`-strong`, `-tint`) | `#2563EB` | actions, recommended strategy, mothership route |
| `critical` (`-strong`, `-tint`) | `#DC2626` | LVO suspected, RACE ≥ 5, lysis window closed, incident pin |
| `secure` (`-strong`, `-tint`) | `#15803D` | encrypted/verified, local model, lysis possible |
| `warn` (`-strong`, `-tint`) | `#D97706` | cloud model (dev only), lysis window closing |
| `drip` / `mother` | `#64748B` / `#2563EB` | strategy colors (map lines, legends) |
| `rounded-card` | 8 px | cards, buttons, inputs |
| `font-sans` / `font-mono` | Inter Variable / JetBrains Mono Variable | body / headings, labels, numbers |

Examples: `text-ink-soft`, `bg-critical-tint`, `border-line`, `border-primary/30`, `rounded-card`, `font-mono`.

Utilities:
- `num`: mono + tabular figures. Use it on every number that updates (clocks, minutes, scores).
- `tabular`: tabular figures only, keeps the current font.
- `eyebrow`: 11 px mono uppercase tracked label (the `<Eyebrow>` component uses it).
- `tib-pulse`: pulsing halo animation (honours `prefers-reduced-motion`).

Headings `h1–h4` are mono by default. Body text is 14 px Inter.

**Fonts are self-hosted** via `@fontsource-variable/inter` and `@fontsource-variable/jetbrains-mono` (imported in
`main.tsx`, bundled as woff2). There is no Google Fonts CDN: German courts (LG München I, 3 O 17493/20, Jan 2022)
ruled that embedding Google Fonts remotely leaks visitor IPs to Google without consent, which breaches GDPR. The
only third-party request the app makes is for map tiles (see MapView). `index.html` sets
`referrer=strict-origin-when-cross-origin`, so tile servers only see the origin and never paths that contain case
or hospital ids.

---

## API client (`src/api/client.ts`)

All functions return typed promises and throw `ApiError {status, message, detail}` on non-2xx. Network failure
gives `status === 0` and the message "Backend not reachable". Paths are relative (`/api/...`), so the Vite proxy
handles them. **Never log request bodies or transcripts.**

```ts
import { createCase, decide, queryKeys, ApiError } from '../api/client'
```

| Function | Endpoint | Returns |
|---|---|---|
| `request<T>(method, path, {query?, body?, signal?})` | low-level | `T` |
| `getHealth(signal?)` | GET /api/health | `ApiHealth` |
| `getLlmHealth(probe = false, signal?)` | GET /api/llm/health[?probe=1] | `LlmHealth` |
| `setLlmProvider(provider: 'deepseek'\|'ollama'\|'mock')` | POST /api/llm/provider | `LlmHealth` |
| `getHospitals(signal?)` | GET /api/hospitals | `Hospital[]` |
| `getUnits(signal?)` | GET /api/hospitals/units | `Unit[]` |
| `decide(req: DecideRequest, signal?)` | POST /api/routing/decide | `Decision` |
| `getGeometry(q: GeometryQuery, signal?)` | GET /api/routing/geometry | `RouteFeature` (GeoJSON LineString feature) |
| `getRegionGrid(q: RegionGridQuery = {}, signal?)` | GET /api/region/grid | `RegionGrid` (FeatureCollection + `cell_size_deg`) |
| `getScenarios(signal?)` | GET /api/region/scenarios | `Scenario[]` |
| `extract(req: ExtractRequest, signal?)` | POST /api/triage/extract | `ExtractResponse` |
| `listCases(signal?)` | GET /api/cases | `Case[]` |
| `getCase(caseId, signal?)` | GET /api/cases/{id} | `Case` |
| `createCase(req: CreateCaseRequest)` | POST /api/cases | `Case` |
| `dispatchCase(caseId, unitId)` | POST /api/cases/{id}/dispatch | `Case` |
| `submitRace(caseId, req: RaceRequest)` | POST /api/cases/{id}/race | `Case` |
| `sendPrealert(caseId, hospitalId?)` | POST /api/cases/{id}/prealert | `RelayRecord` |
| `postStatus(caseId, event: StatusEvent, at?)` | POST /api/cases/{id}/status | `Case` |
| `deleteCase(caseId)` | DELETE /api/cases/{id} | `DeleteResult` |
| `listPrealerts(hospitalId?, signal?)` | GET /api/prealerts[?hospital_id=] | `RelayRecord[]` |
| `getPubkeys(signal?)` | GET /api/prealerts/pubkeys | `PubkeyMap` (`{hospital_id: pk_b64}`) |
| `getLedger(signal?)` | GET /api/prealerts/ledger | `LedgerEntry[]` |

Local types exported from `client.ts` (they are not in the contract file): `ApiHealth`, `Unit {id, name, base_lat, base_lng}`,
`Scenario {id, name, description, lat, lng, race, lkw_minutes_ago, anticoagulants}`, `LedgerEvent`,
`LedgerEntry {event, digest, ts}`, `DeleteResult {deleted, case_id, erased: {case, relay_rows, salts}}`,
`LlmProviderName`, `RouteProps`, `RouteFeature`, `GeometryQuery`
(`{from_lat, from_lng, to}` | `{from_hospital, to}`), `RegionGrid`, `RegionGridQuery {race?, lkw_minutes_ago?, anticoagulants?}`, `PubkeyMap`.

Shared react-query keys (use these so invalidation works across pages):

```ts
queryKeys.health | llmHealth | hospitals | units | scenarios | cases | pubkeys | ledger
queryKeys.case(id)              // ['cases', id]: invalidating queryKeys.cases also hits these
queryKeys.prealerts(hospitalId) // ['prealerts', id ?? 'all']
queryKeys.regionGrid(q)         // ['region-grid', q]
```

```tsx
const qc = useQueryClient()
const cases = useQuery({ queryKey: queryKeys.cases, queryFn: ({ signal }) => listCases(signal) })
const create = useMutation({
  mutationFn: createCase,
  onSuccess: (c) => {
    qc.setQueryData(queryKeys.case(c.id), c)
    qc.invalidateQueries({ queryKey: queryKeys.cases })
  },
})
// errors: (create.error as ApiError | null)?.message
```

Global QueryClient defaults (`main.tsx`): `retry: 1`, `refetchOnWindowFocus: false`, `staleTime: 10 s`.

---

## Hooks (`src/hooks/`)

### `useSocket(role, id, onEvent): SocketInfo` (`useSocket.ts`)
```ts
function useSocket(role: Role, id: string | null | undefined, onEvent: (e: WsEvent) => void): SocketInfo
interface SocketInfo { state: 'idle' | 'connecting' | 'open' | 'reconnecting'; lastEventAt: number | null; retries: number }
function socketUrl(role: Role, id: string): string // ws(s)://<location.host>/ws/{role}/{id}
```
- Connects to `/ws/{role}/{id}` on the current host (ws or wss), so it goes through the Vite proxy.
- Reconnects automatically with backoff 0.5 → 1 → 2 → 4 → 8 → 10 s. `onEvent` can change between renders without
  reconnecting. Pass `id = null` or `''` to stay disconnected (`state: 'idle'`).
- `onEvent` also gets the initial `{type: 'hello'}`. Events sent while you were offline are **not** replayed, so
  refetch on `hello`:

```tsx
const qc = useQueryClient()
const ws = useSocket('dispatch', 'main', (e) => {
  if (e.type === 'hello') qc.invalidateQueries({ queryKey: queryKeys.cases })
  else if (e.data.case) qc.setQueryData(queryKeys.case(e.case_id!), e.data.case as Case)
})
<StatusDot state={ws.state === 'open' ? 'ok' : 'warn'} label={ws.state === 'open' ? 'Live' : 'Reconnecting'} pulse={ws.state !== 'open'} />
```

### `useNow(intervalMs = 1000): number`
Returns `Date.now()` and re-renders every `intervalMs`. `0` freezes it. Share one instance with several clocks via
their `now` prop.

### `useHospitals.ts`
| Hook | Returns |
|---|---|
| `useHospitals()` | `UseQueryResult<Hospital[]>` (cached forever) |
| `useHospitalMap()` | `Record<string, Hospital>` (`{}` while loading) |
| `useUnits()` | `UseQueryResult<Unit[]>` |
| `useUnitMap()` | `Record<string, Unit>` |
| `useScenarios()` | `UseQueryResult<Scenario[]>` (Salzwedel pitch scenario first) |

### `useLlmHealth.ts`
| Hook | Returns |
|---|---|
| `useLlmHealth()` | `UseQueryResult<LlmHealth>`, refreshed every 60 s, no retry |
| `useSetLlmProvider()` | mutation `(provider: LlmProviderName) => LlmHealth`; updates the badge cache on success |
| `useApiHealth()` | `UseQueryResult<ApiHealth>`, polled every 15 s; `isError` means the backend is down |

---

## lib

### `lib/format.ts`
| Function | Example |
|---|---|
| `fmtMinutes(min)` | `38` → `"38 min"`, `72` → `"1:12 h"`, `null` → `"–"`, negative values get `−` |
| `fmtDeltaMinutes(min)` | `"+12 min"`, `"−41 min"`, `"±0 min"` |
| `fmtMinNumber(min)` | `"38"` (rounded, no unit) |
| `fmtClock(t)` | `"14:03:27"` (local time) |
| `fmtTime(t)` | `"14:03"`; null → `"–"` |
| `fmtElapsed(ms)` | `"01:12:05"` (hours not capped) |
| `fmtElapsedShort(ms)` | `"+01:12"` |
| `fmtCountdown(target, now?)` | `"04:59"` / `"1:04:59"`, clamped at `00:00` |
| `minutesSince(t, now?)` | minutes as float, or null |
| `fmtRelative(t, now?)` | `"just now"`, `"3 min ago"`, `"in 5 min"`, `"2 h ago"` |
| `fmtKm(km)` | `"12.4 km"` |
| `truncateMiddle(s, head = 10, tail = 6)` | `"3f9a1c0b2e…a7e7d5"` (ciphertexts, digests) |
| `fmtStrategy(key)` | `"Drip-and-ship"` / `"Mothership"` |
| `fmtStatus(status)` | `"on_scene"` → `"On scene"` |
| `toMs(t)` | Date / epoch / ISO → epoch ms |
| `caseTimelineStep(case)` | `TimelineStepKey` for `<Timeline active>` |
| `TIMELINE_STEPS`, `type TimelineStepKey` | `'onset' \| 'call' \| 'on_scene' \| 'routing' \| 'door' \| 'treatment'` |
| `cx(...classes)` | joins truthy class names |

`t` accepts `Date | number | string(ISO)`.

### `lib/geo.ts`
Leaflet uses `[lat, lng]` and GeoJSON uses `[lng, lat]`. The helpers below convert between them for you.
- `type LatLng = [number, number]`, `type LatLngBoundsTuple = [LatLng, LatLng]`
- `SAXONY_ANHALT_BOUNDS`, `SAXONY_ANHALT_CENTER`, `PLACES.{magdeburg, halle, salzwedel, wernigerode, dessau, stendal}`
- `haversineKm(a, b)`, `inBounds(p, bounds?)`, `parseLatLng("52.12, 11.63")`, `fmtLatLng(p, digits = 4)`
- `boundsOf(points, padDeg = 0)`: bounds for `MapView fitBounds`
- `geoJsonToPolylines(geojson)`: `LatLng[][]` from any LineString/MultiLineString/Feature/FeatureCollection
- `interface MapRoute { id; strategy: StrategyKey; lines: LatLng[][]; recommended? }`
- `routesFromDecision(decision, hospitalMap, incident)`: `MapRoute[]` for both strategies. Uses
  `strategy.geometry` when present (`include_geometry: true`); otherwise it draws straight segments
  incident → first hospital → thrombectomy center.

### `lib/crypto.ts` (Hospital page)
The secret key never leaves the tab. It is kept in `sessionStorage` under `tib.sk.<hospitalId>`, is never sent to
the server, and is never logged.
```ts
sodiumReady(): Promise<typeof sodium>
loadSecretKey(b64: string): Promise<KeyPair>          // KeyPair {secretKey, publicKey, publicKeyB64}; pk = crypto_scalarmult_base(sk)
readKeyFile(file: File): Promise<KeyPair>             // contents of backend/keys/<ID>.key (base64; JSON {secret_key} also accepted)
parseSecretKeyText(text): Uint8Array                  // throws on anything that is not 32 bytes
storeSecretKey(hospitalId, pair) / hasStoredSecretKey(id) / clearStoredSecretKey(id)
loadStoredKeyPair(hospitalId): Promise<KeyPair | null>
keyMatchesPublished(pair, pubkeysMap[hospitalId]): boolean  // guards against loading the wrong key file
openSealed(ciphertext_b64, publicKey, secretKey): Promise<PrealertPayload | null> // null = addressed to another hospital
openSealedBytes(...): Promise<Uint8Array | null>
b64encode(bytes) / b64decode(str)                     // standard or URL-safe base64
```
```tsx
const pair = await readKeyFile(file)
if (!keyMatchesPublished(pair, pubkeys[hospitalId])) throw new Error('Key does not belong to this hospital')
storeSecretKey(hospitalId, pair)
const payload = await openSealed(record.ciphertext_b64, pair.publicKey, pair.secretKey) // PrealertPayload | null
```
Interop is verified: ciphertext from PyNaCl `SealedBox(pk).encrypt()` opens with `openSealed`, and a foreign key
returns `null`.

---

## Components (`src/components/`, named exports)

### `AppShell` / `TopBarSlot` (`AppShell.tsx`)
`AppShell` is already mounted in `App.tsx`; pages don't render it. The top bar holds the brand, role nav
(Dispatch, Ambulance (last unit), Hospital (last hospital), Region), a page slot, `ModelBadge` and the API status dot.
`TopBarSlot` portals page content into the top bar slot (right-aligned):
```tsx
<TopBarSlot>
  <Chip tone="neutral">{caseId}</Chip>
  <LkwClock lkwIso={c.lkw_iso} size="sm" bare />
</TopBarSlot>
```

### `Card`
```ts
props: { eyebrow?: ReactNode; index?: number | string; title?: ReactNode; actions?: ReactNode;
         tone?: 'default'|'subtle'|'primary'|'critical'|'secure'|'warn'; padding?: 'none'|'sm'|'md'|'lg'; ...HTMLAttributes<section> }
```
```tsx
<Card index={2} eyebrow="Routing decision" title="Mothership recommended" actions={<Chip tone="primary">live</Chip>}>…</Card>
```

### `Eyebrow`
`{ index?: number | string; children; className? }` renders `· 02 · ROUTING DECISION` (zero-padded index).
Without `index` it renders `· LABEL`.

### `Chip`
`{ tone?: 'neutral'|'primary'|'critical'|'secure'|'warn'; variant?: 'soft'|'solid'; size?: 'sm'|'md'; dot?; icon?; title?; className?; children }`
```tsx
<Chip tone="critical" variant="solid" dot>LVO-Verdacht</Chip>  <Chip tone="secure" icon="🔒">Sealed</Chip>
```

### `Button`
`{ variant?: 'primary'|'secondary'|'ghost'|'critical'|'secure'|'danger-outline'; size?: 'sm'|'md'|'lg'|'xl'; loading?; icon?; block?; ...ButtonHTMLAttributes }`.
`type` defaults to `"button"`. `xl` (64 px) is for tablet touch targets in the ambulance view. `loading` shows a
spinner and disables the button.
```tsx
<Button variant="critical" size="xl" block loading={m.isPending} onClick={send}>Send pre-alert</Button>
```

### `Segmented<T>`
`{ options: {value: T; label: string; tone?; title?}[]; value: T | undefined; onChange(v: T); size?: 'sm'|'md'|'lg'; label?; disabled?; block?; className? }`
is a radio group (RACE items 0/1/2, yes/no/unknown).
- `size`: `sm` 32 px, `md` 40 px (default), `lg` 56 px touch targets.
- `value={undefined}` shows every segment in the neutral unselected look (nothing pre-chosen).
- Option `tone` sets the selected look: `primary` (default), `critical`, `secure`, `warn`, `neutral` (solid ink), or
  `muted` (quiet grey fill, darker border). Use `muted` for answers that should not draw the eye, such as "Unknown".
- `block` = full width with equal-width segments and tight padding, so RACE 0–9 fits a 340 px sidebar at any size.
```tsx
<Segmented label="Arm motor" size="lg" value={items.arm_motor}
  options={[{value: 0, label: '0'}, {value: 1, label: '1'}, {value: 2, label: '2', tone: 'critical'}]}
  onChange={(v) => setItems({ ...items, arm_motor: v })} />
<Segmented label="Anticoagulants" value={ac} onChange={setAc}
  options={[{value: 'yes', label: 'Yes', tone: 'warn'}, {value: 'no', label: 'No'}, {value: 'unknown', label: 'Unknown', tone: 'muted'}]} />
<Segmented label="RACE score" block size="sm" value={race} onChange={setRace}
  options={Array.from({ length: 10 }, (_, i) => ({ value: i, label: String(i), tone: i >= 5 ? 'critical' : undefined }))} />
```

### `Toggle` (`Toggle.tsx`)
`{ checked: boolean; onChange(checked: boolean); label: string; hint?; tone?: 'warn'|'primary'|'secure'|'critical'; disabled?; className? }`
is a full-width card row with label, optional hint and an on/off switch on the right (`role="switch"`). When on, the
row is tinted in `tone` (default `warn`, for what-if overrides).
```tsx
<Toggle checked={closed} onChange={setClosed} label="Close the A14" hint="What-if: road closure near Magdeburg" />
```

### `InlineError` (`InlineError.tsx`) + `errorText` (`errorText.ts`)
`InlineError { error: unknown; action?: ReactNode; tone?: 'critical'|'warn'; className? }` is a small inline
`role="alert"` row (never a crash, never a modal). A string `error` is shown as-is; anything else goes through
`errorText(err)`, which turns network failures and proxy 502/503/504 into "Backend not reachable. Check the
connection and try again." and otherwise keeps the `ApiError` / `Error` message.
```tsx
import { InlineError } from '../components/InlineError'
import { errorText } from '../components/errorText'
{q.isError && <InlineError error={q.error} action={<Button size="sm" variant="secondary" onClick={() => q.refetch()}>Retry</Button>} />}
<InlineError tone="warn" error="Hospital list unavailable: names show as ids." />
```

### `StatusDot`
`{ state: 'ok'|'warn'|'error'|'idle'|'busy'; label?; pulse?; className? }`

### `EmptyState`
`{ icon?; title; hint?; action?; className? }` is a dashed centered placeholder.

### `Timeline`
`{ active: TimelineStepKey; times?: Partial<Record<TimelineStepKey, string|null>>; labels?: Partial<Record<…, string>>; compact?; className? }`
renders Onset → Call → On scene → Routing → Door → Treatment. Steps before `active` show as done (ink), the
active step is blue, and later steps are grey.
```tsx
<Timeline active={caseTimelineStep(c)} times={{ onset: c.lkw_iso, call: c.timestamps.call, on_scene: c.timestamps.on_scene,
  routing: c.timestamps.prealert, door: c.timestamps.arrived, treatment: c.timestamps.needle ?? c.timestamps.groin }} />
```

### `ModelBadge`
`{ health?: {model, is_local, ok?, latency_ms?, provider?}; showLatency?; className? }`. It is green
("gemma3n:e4b · local") for a local model, amber ("deepseek-chat · cloud · dev only") for a cloud model, and red
when the health check fails. Without `health` it uses `useLlmHealth()`. Pass an `ExtractResponse` to show the
model that actually answered:
`<ModelBadge health={res} showLatency />`.

### `LkwClock`
`{ lkwIso: string|null|undefined; size?: 'sm'|'md'|'lg'|'xl'; label?; windowMin? = 270; bare?; now?; className? }`
shows a big `HH:MM:SS` since last-known-well plus a bar towards the 4.5 h lysis window (ticks every hour).
The color is ink normally, amber in the last 90 min of the window, and red once the window has closed. An
unknown LKW shows `--:--:--` with a hint to ask. `bare` drops the label, bar and caption (use it for top bars).
```tsx
<LkwClock lkwIso={c.lkw_iso} size="xl" />
```

### `RaceGauge`
`{ score: number|null|undefined; size? = 140; threshold? = 5; showLabel? = true; className? }` is a 0–9 ring:
blue below the threshold, red at ≥ 5 with a "LVO-Verdacht" chip, grey "not assessed" when null.
```tsx
<RaceGauge score={raceTotal(items)} size={180} />
```

### `StrategyCompare`
`{ decision: Decision|null|undefined; hospitals?: Record<string, Hospital>; compact?; layout?: 'auto'|'columns'|'stacked'; hideSaved?; loading?; className? }`
- Chips for LVO suspected / lysis possible.
- A big "−N min to thrombectomy vs. nearest-hospital rule (baseline)" figure from `minutes_saved_groin`, plus a
  thrombolysis earlier/later note from `minutes_saved_needle`.
- Two columns, Drip-and-ship | Mothership. The recommended column is highlighted blue with a "Recommended" chip.
  Rows: drive to first hospital, transfer drive, to needle, to groin, onset → needle, onset → groin. The best
  value in each comparable row is bold, and rows that are null for both strategies are hidden.
- The deterministic "Why" list (`decision.explanation`) plus the constants version and routing provider.
- `compact` drops the onset rows and the Why list (preliminary dispatch view). `decision == null` renders an `EmptyState`.
- `layout` (default `auto`): `columns` is the side-by-side table above. `stacked` is for 340–400 px sidebars: one
  block per strategy (route swatch, name, "Recommended" chip, **full** hospital route, never truncated), then a
  compact table with the rows and two narrow value columns. `auto` measures its own width and stacks below
  520 px. `compact` and `layout` are independent. Strategy names never wrap mid-word in either layout.
```tsx
<StrategyCompare decision={c.decision} loading={decideQuery.isFetching} />
<StrategyCompare decision={d} hideSaved layout="stacked" />   {/* force the sidebar look */}
```

### `MapView` (+ `HospitalLayer`, `IncidentMarker`, `RouteLayer`, `MapLegend`, `hospitalIcon`)
```ts
MapViewProps {
  hospitals?: Hospital[]            // default: all from useHospitals(); [] hides them
  highlightHospitalIds?: string[]   // blue ring (e.g. recommended target)
  onHospitalClick?: (h: Hospital) => void
  incident?: LatLng | {lat, lng} | null   // red pulsing pin
  incidentLabel?: string
  routes?: MapRoute[]               // from routesFromDecision(); mothership = solid blue, drip-and-ship = dashed slate; recommended thicker
  onClick?: (lat, lng) => void      // crosshair cursor
  initialBounds?: LatLngBoundsTuple // default SAXONY_ANHALT_BOUNDS
  fitBounds?: LatLngBoundsTuple | null // re-fits whenever the value changes (deep compare)
  fitPadding?: number | [x, y]      // px padding for initialBounds (default 8) and fitBounds (default 32); 0–4 for small cards
  scrollWheelZoom?: boolean = true
  className?: string
  children?: ReactNode              // any react-leaflet layer (GeoJSON heatmap, Circle, Rectangle, …)
}
```
- Hospital markers: thrombectomy center = blue square, stroke unit = white circle with ink border, other = small
  grey dot. Hovering shows the name as a tooltip.
- All markers use `divIcon`, so the bundler never breaks the default PNG icons. A plain `<Marker>` without an
  `icon` gets a small ink dot.
- Fractional zoom: `zoomSnap 0.25`, `zoomDelta 0.5` (+/- buttons), gentler wheel steps. Fits therefore land on
  quarter levels, so Saxony-Anhalt fills small map cards tightly (combine with `fitPadding={4}`). `fitBounds` is
  still capped at zoom 11.
- The wrapper is `relative isolate h-full min-h-60 rounded-card border`. Give the parent a height. To overlay a
  legend, put `<MapLegend />` (absolutely positioned bottom-left) in the same `relative` parent.
- Tiles: CARTO Positron now returns an "API KEY REQUIRED" watermark for keyless requests (verified Dec 2026). The
  default is therefore **Stadia "Alidade Smooth"**, which looks the same as Positron and works keyless on
  localhost. Override it with `VITE_MAP_TILE_URL` / `VITE_MAP_TILE_ATTRIBUTION`. After 4 tile errors the map
  switches to greyscale OSM tiles.
```tsx
const hmap = useHospitalMap()
const incident: LatLng = [c.location.lat, c.location.lng]
<div className="relative h-full">
  <MapView incident={incident} routes={routesFromDecision(c.decision, hmap, incident)}
    highlightHospitalIds={c.decision ? [c.decision.recommended_hospital_id] : []}
    onClick={(lat, lng) => setLoc({ lat, lng })}>
    <GeoJSON data={grid} style={…} />   {/* react-leaflet children */}
  </MapView>
  <MapLegend />
</div>
```

---

## Routes and placeholders
| Path | Page file | Notes |
|---|---|---|
| `/` | `pages/Home.tsx` | role picker |
| `/dispatch` | `pages/Dispatch.tsx` | |
| `/ambulance/:unitId` | `pages/Ambulance.tsx` | `/ambulance` redirects to `/ambulance/RTW-MD-1` |
| `/hospital/:hospitalId` | `pages/Hospital.tsx` | |
| `/region` | `pages/Region.tsx` | |
| `*` | NotFound (App.tsx) | |

The nav remembers the last unit and hospital in `localStorage` (`tib.lastUnit`, `tib.lastHospital`). Ids only, no
case data.
