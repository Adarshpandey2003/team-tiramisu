import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { useHospitals } from '../hooks/useHospitals'
import { useApiHealth } from '../hooks/useLlmHealth'
import { cx } from '../lib/format'
import { ModelBadge } from './ModelBadge'
import { StatusDot } from './StatusDot'

const DEFAULT_UNIT = 'RTW-MD-1'
const LAST_UNIT_KEY = 'tib.lastUnit'
const LAST_HOSPITAL_KEY = 'tib.lastHospital'

const SlotContext = createContext<HTMLElement | null>(null)

/** Renders its children into the AppShell top bar (between nav and status), e.g. case id chip + LKW clock. */
export function TopBarSlot({ children }: { children: ReactNode }) {
  const el = useContext(SlotContext)
  return el ? createPortal(children, el) : null
}

function BrandMark() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden className="shrink-0">
      <circle cx="12" cy="12" r="10" fill="none" stroke="#2563EB" strokeWidth="2" />
      <path d="M12 6v6l4 2" fill="none" stroke="#0F172A" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

function ApiStatus() {
  const { isSuccess, isError, isPending } = useApiHealth()
  const state = isSuccess ? 'ok' : isError ? 'error' : 'idle'
  const label = isSuccess ? 'API online' : isError ? 'API offline' : 'API …'
  return <StatusDot state={state} label={label} pulse={isPending} />
}

function useRememberedIds() {
  const { pathname } = useLocation()
  const { data: hospitals } = useHospitals()
  const [unit, setUnit] = useState(() => localStorage.getItem(LAST_UNIT_KEY) ?? DEFAULT_UNIT)
  const [hospital, setHospital] = useState(() => localStorage.getItem(LAST_HOSPITAL_KEY))

  useEffect(() => {
    const m = pathname.match(/^\/(ambulance|hospital)\/([^/]+)/)
    if (!m) return
    const id = decodeURIComponent(m[2])
    if (m[1] === 'ambulance') {
      localStorage.setItem(LAST_UNIT_KEY, id)
      setUnit(id)
    } else {
      localStorage.setItem(LAST_HOSPITAL_KEY, id)
      setHospital(id)
    }
  }, [pathname])

  const fallbackHospital = hospitals?.find((h) => h.thrombectomy)?.id ?? hospitals?.[0]?.id ?? null
  return { unit, hospital: hospital ?? fallbackHospital }
}

const navClass = ({ isActive }: { isActive: boolean }) =>
  cx(
    'flex h-12 items-center border-b-2 px-3 font-mono text-xs font-semibold uppercase tracking-wider transition-colors',
    isActive ? 'border-primary text-primary' : 'border-transparent text-ink-soft hover:text-ink',
  )

/** Full-height app frame: top bar (brand, role nav, page slot, model badge, API dot) + scrollable content. */
export function AppShell({ children }: { children: ReactNode }) {
  const [slotEl, setSlotEl] = useState<HTMLElement | null>(null)
  const { unit, hospital } = useRememberedIds()

  return (
    <SlotContext.Provider value={slotEl}>
      <div className="flex h-dvh flex-col bg-canvas text-ink">
        <header className="z-1000 flex h-12 shrink-0 items-center gap-4 border-b border-line bg-canvas px-4">
          <Link to="/" className="flex items-center gap-2" aria-label="Time Is Brain — home">
            <BrandMark />
            <span className="font-mono text-sm font-bold tracking-tight whitespace-nowrap">Time Is Brain</span>
          </Link>
          <nav className="flex items-center" aria-label="Roles">
            <NavLink to="/dispatch" className={navClass}>
              Dispatch
            </NavLink>
            <NavLink to={`/ambulance/${encodeURIComponent(unit)}`} className={navClass}>
              Ambulance
            </NavLink>
            {hospital ? (
              <NavLink to={`/hospital/${encodeURIComponent(hospital)}`} className={navClass}>
                Hospital
              </NavLink>
            ) : (
              <NavLink to="/" className={() => navClass({ isActive: false })}>
                Hospital
              </NavLink>
            )}
            <NavLink to="/region" className={navClass}>
              Region
            </NavLink>
          </nav>
          <div ref={setSlotEl} className="flex min-w-0 flex-1 items-center justify-end gap-3" />
          <div className="flex shrink-0 items-center gap-3">
            <ModelBadge />
            <ApiStatus />
          </div>
        </header>
        <main className="relative min-h-0 flex-1 overflow-auto">{children}</main>
      </div>
    </SlotContext.Provider>
  )
}
