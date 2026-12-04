import { Button } from '@astryxdesign/core/Button'
import { Center } from '@astryxdesign/core/Center'
import { EmptyState } from '@astryxdesign/core/EmptyState'
import { Spinner } from '@astryxdesign/core/Spinner'
import { lazy, Suspense } from 'react'
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { identityFromPath, useSession, workspacePath } from './auth/session'
import { WorkspaceShell } from './components/shell/WorkspaceShell'

// Each page is its own chunk; pages must `export default`.
const Login = lazy(() => import('./pages/Login'))
const Dispatch = lazy(() => import('./pages/Dispatch'))
const Ambulance = lazy(() => import('./pages/Ambulance'))
const Hospital = lazy(() => import('./pages/Hospital'))
const Region = lazy(() => import('./pages/Region'))

function PageLoading() {
  return (
    <Center axis="both" height="100%">
      <Spinner size="lg" aria-label="Loading" />
    </Center>
  )
}

/** A tab opens exactly the workspace it signed in to; anything else goes through the sign-in, pre-filled. */
function SignedInWorkspace() {
  const { session } = useSession()
  const { pathname } = useLocation()
  const wanted = identityFromPath(pathname)
  if (!session || !wanted || session.role !== wanted.role || session.id !== wanted.id) {
    return <Navigate to={`/login?next=${encodeURIComponent(pathname)}`} replace />
  }
  return (
    <WorkspaceShell session={session}>
      <Suspense fallback={<PageLoading />}>
        <Outlet />
      </Suspense>
    </WorkspaceShell>
  )
}

function Home() {
  const { session } = useSession()
  return <Navigate to={session ? workspacePath(session) : '/login'} replace />
}

function NotFound() {
  return (
    <Center axis="both" height="100%" padding={6}>
      <EmptyState
        headingLevel={1}
        title="This page does not exist"
        description="Sign in to open your workspace."
        actions={<Button label="Go to sign-in" variant="primary" href="/login" />}
      />
    </Center>
  )
}

export default function App() {
  return (
    <Suspense fallback={<PageLoading />}>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/login" element={<Login />} />
        <Route path="/ambulance" element={<Home />} />
        <Route element={<SignedInWorkspace />}>
          <Route path="/dispatch" element={<Dispatch />} />
          <Route path="/ambulance/:unitId" element={<Ambulance />} />
          <Route path="/hospital/:hospitalId" element={<Hospital />} />
          <Route path="/region" element={<Region />} />
        </Route>
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Suspense>
  )
}
