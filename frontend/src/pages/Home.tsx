// Home: role picker for the demo (Dispatch, Ambulance + unit, Hospital + stroke unit, Region).
import { useMemo, useState } from 'react'
import type { Unit } from '../api/client'
import type { Hospital } from '../api/types'
import { Eyebrow } from '../components/Eyebrow'
import { Timeline } from '../components/Timeline'
import { AmbulanceIcon, HeadsetIcon, HospitalIcon, MapIcon } from '../components/home/icons'
import { Picker, RoleCard } from '../components/home/RoleCard'
import { StatusFooter } from '../components/home/StatusFooter'
import { errorText } from '../components/errorText'
import { useHospitals, useUnits } from '../hooks/useHospitals'

// Same keys the AppShell nav uses to remember the last unit / hospital (ids only).
const LAST_UNIT_KEY = 'tib.lastUnit'
const LAST_HOSPITAL_KEY = 'tib.lastHospital'

/** Demo unit ids from the API contract, offered when the backend is down so the routes stay reachable. */
const DEMO_UNITS: Unit[] = [
  { id: 'RTW-MD-1', name: 'RTW Magdeburg 1', base_lat: 52.12, base_lng: 11.63 },
  { id: 'RTW-SAW-1', name: 'RTW Salzwedel 1', base_lat: 52.85, base_lng: 11.15 },
  { id: 'RTW-HAL-1', name: 'RTW Halle 1', base_lat: 51.48, base_lng: 11.97 },
  { id: 'RTW-WR-1', name: 'RTW Wernigerode 1', base_lat: 51.84, base_lng: 10.78 },
]

const readStored = (key: string): string | null => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

/** First of `candidates` that exists in `items`, else the first item's id ('' while empty). */
function pickDefault<T extends { id: string }>(items: T[], ...candidates: (string | null | undefined)[]): string {
  return candidates.find((c) => c && items.some((i) => i.id === c)) ?? items[0]?.id ?? ''
}

const errText = (e: unknown, what: string) => `${what} unavailable: ${errorText(e)}`

export default function HomePage() {
  const unitsQ = useUnits()
  const hospitalsQ = useHospitals()

  const units = unitsQ.data ?? (unitsQ.isError ? DEMO_UNITS : undefined)
  const strokeUnits = useMemo(
    () =>
      (hospitalsQ.data ?? [])
        .filter((h) => h.stroke_unit)
        .sort((a, b) => Number(b.thrombectomy) - Number(a.thrombectomy) || a.name.localeCompare(b.name, 'de')),
    [hospitalsQ.data],
  )

  const [unitChoice, setUnitChoice] = useState<string | null>(null)
  const [hospitalChoice, setHospitalChoice] = useState<string | null>(null)
  const unitId = unitChoice ?? pickDefault(units ?? [], readStored(LAST_UNIT_KEY))
  // default: last opened hospital, else the first thrombectomy center in data order (UKMD in the demo data)
  const hospitalId =
    hospitalChoice ??
    pickDefault(strokeUnits, readStored(LAST_HOSPITAL_KEY), hospitalsQ.data?.find((h) => h.thrombectomy && h.stroke_unit)?.id)

  return (
    <div className="flex min-h-full flex-col">
      <div className="mx-auto w-full max-w-7xl flex-1 px-6 py-10 lg:px-10">
        <header>
          <Eyebrow>University Medicine Magdeburg · MedTech &amp; More Hackathon</Eyebrow>
          <h1 className="mt-3 text-5xl font-bold tracking-tight text-ink md:text-6xl">Time Is Brain</h1>
          <p className="mt-3 max-w-2xl text-lg text-ink-soft">
            Which routing gets the patient to the right treatment fastest?
          </p>
        </header>

        <Timeline
          className="mt-12"
          active="routing"
          labels={{ call: 'Emergency call', routing: 'Routing decision', door: 'Hospital door' }}
        />

        <div className="mt-12 grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">
          <RoleCard
            index={1}
            title="Dispatch"
            subtitle="control room"
            icon={<HeadsetIcon />}
            description="Live call transcript, AI field extraction, preliminary routing and unit dispatch."
            to="/dispatch"
          />
          <RoleCard
            index={2}
            title="Ambulance"
            subtitle="paramedics"
            icon={<AmbulanceIcon />}
            description="RACE score, live routing recommendation and the encrypted pre-alert."
            to={unitId ? `/ambulance/${encodeURIComponent(unitId)}` : null}
          >
            <Picker
              label="Unit"
              items={units}
              value={unitId}
              onChange={setUnitChoice}
              render={(u) => u.name.replace(/\s*\(.*\)\s*$/, '')}
              loading={unitsQ.isPending}
              error={unitsQ.isError ? errText(unitsQ.error, 'Units') + ' (showing demo ids)' : null}
            />
          </RoleCard>
          <RoleCard
            index={3}
            title="Hospital"
            subtitle="stroke unit"
            icon={<HospitalIcon />}
            description="Incoming pre-alerts. Only this hospital's key can decrypt alerts addressed to it."
            to={hospitalId ? `/hospital/${encodeURIComponent(hospitalId)}` : null}
          >
            <Picker
              label="Stroke unit"
              items={strokeUnits}
              value={hospitalId}
              onChange={setHospitalChoice}
              render={(h: Hospital) => `${h.name} (${h.city})`}
              group={(h: Hospital) => (h.thrombectomy ? 'Thrombectomy centers' : 'Stroke units')}
              loading={hospitalsQ.isPending}
              error={hospitalsQ.isError ? errText(hospitalsQ.error, 'Hospitals') : null}
            />
          </RoleCard>
          <RoleCard
            index={4}
            title="Region"
            subtitle="for judges"
            icon={<MapIcon />}
            description="Heatmap: drip-and-ship vs mothership for every location in Saxony-Anhalt. Click anywhere to compare."
            to="/region"
          />
        </div>

        <div className="mt-12">
          <StatusFooter />
        </div>
      </div>

      <footer className="border-t border-line bg-surface">
        <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-2 px-6 py-4 text-xs text-ink-soft lg:px-10">
          <span>Time Is Brain · Saxony-Anhalt prehospital stroke chain · decision aid prototype, not a medical device</span>
          <span className="font-mono">deterministic routing · LLM extracts only</span>
        </div>
      </footer>
    </div>
  )
}
