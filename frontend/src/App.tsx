import { lazy, Suspense } from 'react'
import { Link, Navigate, Route, Routes } from 'react-router-dom'
import { AppShell } from './components/AppShell'
import { EmptyState } from './components/EmptyState'

// Each page is its own chunk; pages must `export default`.
const Home = lazy(() => import('./pages/Home'))
const Dispatch = lazy(() => import('./pages/Dispatch'))
const Ambulance = lazy(() => import('./pages/Ambulance'))
const Hospital = lazy(() => import('./pages/Hospital'))
const Region = lazy(() => import('./pages/Region'))

function Loading() {
  return <div className="p-6 font-mono text-xs text-ink-muted">Loading…</div>
}

function NotFound() {
  return (
    <div className="p-6">
      <EmptyState
        title="Page not found"
        hint="Pick a role on the start page."
        action={
          <Link to="/" className="font-mono text-sm text-primary underline">
            Go to start
          </Link>
        }
      />
    </div>
  )
}

export default function App() {
  return (
    <AppShell>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/dispatch" element={<Dispatch />} />
          <Route path="/ambulance" element={<Navigate to="/ambulance/RTW-MD-1" replace />} />
          <Route path="/ambulance/:unitId" element={<Ambulance />} />
          <Route path="/hospital/:hospitalId" element={<Hospital />} />
          <Route path="/region" element={<Region />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
    </AppShell>
  )
}
