// Sign-in: type who you are (unit, hospital, dispatch centre) and the matching workspace opens.
// Prototype: no passwords. Hospitals unlock with their key file (checked against the published key).
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { EmptyState } from '@astryxdesign/core/EmptyState'
import { Heading } from '@astryxdesign/core/Heading'
import { Icon } from '@astryxdesign/core/Icon'
import { Kbd } from '@astryxdesign/core/Kbd'
import { HStack, VStack } from '@astryxdesign/core/Layout'
import { List, ListItem } from '@astryxdesign/core/List'
import { Spinner } from '@astryxdesign/core/Spinner'
import { StatusDot } from '@astryxdesign/core/StatusDot'
import { Text } from '@astryxdesign/core/Text'
import { TextInput } from '@astryxdesign/core/TextInput'
import { ArrowLeft, ChevronRight } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import type { Role } from '../api/types'
import {
  buildDirectory,
  DEMO_UNITS,
  identityKey,
  quickStart,
  searchDirectory,
  type Identity,
} from '../auth/identities'
import { identityFromPath, useSession, workspacePath } from '../auth/session'
import { BrandMark, ROLE_LABEL, RoleTile } from '../components/brand'
import { HospitalUnlock } from '../components/login/HospitalUnlock'
import { NeuronPanel } from '../components/login/NeuronPanel'
import { useHospitals, useUnits } from '../hooks/useHospitals'
import { useApiHealth } from '../hooks/useLlmHealth'

const LAST = { ambulance: 'tib.lastUnit', hospital: 'tib.lastHospital' } as const

const readLast = (k: string) => {
  try {
    return localStorage.getItem(k)
  } catch {
    return null
  }
}

const STEPS: Record<Role, string[]> = {
  dispatch: [
    'Take the 112 call: the transcript and stroke signs fill in as the caller speaks',
    'Confirm the location and what is still unknown',
    'Send the nearest ambulance with one press',
  ],
  ambulance: [
    'Receive the case with address and callback number',
    'Score RACE on scene: the route updates as you tap',
    'Send the encrypted pre-alert to the hospital',
  ],
  hospital: [
    'See pre-alerts arrive, sealed so only your hospital can read them',
    'Open them with your key, in this browser tab only',
    'Get the team ready before the patient arrives',
  ],
  region: [
    'See which route wins for every place in Saxony-Anhalt',
    'Change the stroke severity and the time since onset',
    'Click any place to compare both strategies',
  ],
}

const CTA: Record<Role, (i: Identity) => string> = {
  dispatch: () => 'Open call desk',
  ambulance: (i) => `Start shift on ${i.id}`,
  hospital: () => 'Open pre-alert inbox',
  region: () => 'Open region view',
}

const GROUPS: { role: Role; title: string }[] = [
  { role: 'dispatch', title: 'Call desk' },
  { role: 'ambulance', title: 'Ambulance crews' },
  { role: 'hospital', title: 'Hospitals with a stroke unit' },
  { role: 'region', title: 'Region' },
]

function IdentityRow({ identity, onChoose }: { identity: Identity; onChoose: (i: Identity) => void }) {
  const showId = identity.role === 'ambulance' || identity.role === 'hospital'
  return (
    <ListItem
      label={identity.name}
      description={identity.detail}
      startContent={<RoleTile role={identity.role} />}
      endContent={
        <HStack gap={2} vAlign="center">
          {showId && (
            <Text type="code" size="sm" color="secondary">
              {identity.id}
            </Text>
          )}
          <Icon icon={ChevronRight} size="sm" color="secondary" />
        </HStack>
      }
      onClick={() => onChoose(identity)}
    />
  )
}

function SearchStep({
  dir,
  loading,
  initialQuery,
  onChoose,
}: {
  dir: Identity[]
  loading: boolean
  initialQuery: string
  onChoose: (i: Identity) => void
}) {
  const [query, setQuery] = useState(initialQuery)
  const [showAll, setShowAll] = useState(false)
  const results = useMemo(() => searchDirectory(dir, query).slice(0, 8), [dir, query])
  const quick = useMemo(() => quickStart(dir, readLast(LAST.ambulance), readLast(LAST.hospital)), [dir])
  const top = results[0]

  return (
    <VStack gap={6}>
      <VStack gap={2}>
        <Heading level={1} type="display-2">
          Sign in
        </Heading>
        <Text color="secondary">Type your unit, hospital or dispatch centre. The matching workspace opens.</Text>
      </VStack>

      <VStack gap={2}>
        <TextInput
          label="Unit, hospital or dispatch centre"
          size="lg"
          startIcon="search"
          placeholder="RTW-MD-1, UKMD or Magdeburg"
          value={query}
          onChange={setQuery}
          onEnter={() => top && onChoose(top)}
          autoComplete="off"
          hasSpellCheck={false}
          enterKeyHint="go"
          hasAutoFocus
          hasClear
        />
        {top && (
          <HStack gap={1.5} vAlign="center">
            <Kbd keys="Enter" />
            <Text type="supporting" color="secondary">
              continues as {top.name}
            </Text>
          </HStack>
        )}
      </VStack>

      {query.trim() ? (
        results.length ? (
          <List hasDividers edge="outset" header={<Text type="label" color="secondary">Matches</Text>}>
            {results.map((i) => (
              <IdentityRow key={identityKey(i)} identity={i} onChoose={onChoose} />
            ))}
          </List>
        ) : (
          <EmptyState
            isCompact
            title={`Nothing matches “${query.trim()}”`}
            description={
              loading
                ? 'Still loading units and hospitals.'
                : 'Try a unit like RTW-SAW-1, a hospital code like UKMD, a city, or “Leitstelle”.'
            }
          />
        )
      ) : showAll ? (
        <VStack gap={5}>
          {GROUPS.map((g) => {
            const members = dir.filter((i) => i.role === g.role)
            return members.length ? (
              <List key={g.role} hasDividers edge="outset" header={<Text type="label" color="secondary">{g.title}</Text>}>
                {members.map((i) => (
                  <IdentityRow key={identityKey(i)} identity={i} onChoose={onChoose} />
                ))}
              </List>
            ) : null
          })}
        </VStack>
      ) : (
        <VStack gap={2}>
          <List hasDividers edge="outset" header={<Text type="label" color="secondary">Quick start</Text>}>
            {quick.map((i) => (
              <IdentityRow key={identityKey(i)} identity={i} onChoose={onChoose} />
            ))}
          </List>
          {loading ? (
            <HStack gap={2} vAlign="center">
              <Spinner size="sm" aria-label="Loading" />
              <Text type="supporting" color="secondary">
                Loading units and hospitals
              </Text>
            </HStack>
          ) : (
            dir.length > quick.length && (
              <HStack>
                <Button variant="ghost" size="sm" label={`Show all ${dir.length} workspaces`} onClick={() => setShowAll(true)} />
              </HStack>
            )
          )}
        </VStack>
      )}
    </VStack>
  )
}

function ConfirmStep({ identity, onBack, onEnter }: { identity: Identity; onBack: () => void; onEnter: () => void }) {
  const cta = useRef<HTMLButtonElement>(null)
  useEffect(() => cta.current?.focus(), [])
  const showId = identity.role === 'ambulance' || identity.role === 'hospital'
  return (
    <VStack gap={6}>
      <HStack>
        <Button variant="ghost" size="sm" label="Choose another workspace" icon={<Icon icon={ArrowLeft} size="sm" />} onClick={onBack} />
      </HStack>
      <HStack gap={4} vAlign="center">
        <RoleTile role={identity.role} size="lg" strong />
        <VStack gap={0.5}>
          <Heading level={1} type="display-3" textWrap="balance">
            {identity.name}
          </Heading>
          <Text color="secondary">
            {ROLE_LABEL[identity.role]}
            {showId ? `, ${identity.id}` : ''}
          </Text>
        </VStack>
      </HStack>
      <List listStyle="decimal" density="compact" header={<Text type="label" color="secondary">What you do here</Text>}>
        {STEPS[identity.role].map((s) => (
          <ListItem key={s} label={<Text>{s}</Text>} />
        ))}
      </List>
      {identity.role === 'hospital' ? (
        <HospitalUnlock hospitalId={identity.id} onContinue={onEnter} />
      ) : (
        <Button ref={cta} label={CTA[identity.role](identity)} variant="primary" size="lg" width="100%" onClick={onEnter} />
      )}
    </VStack>
  )
}

function BackendLine() {
  const health = useApiHealth()
  const state = health.isSuccess ? 'success' : health.isError ? 'error' : 'neutral'
  const text = health.isSuccess
    ? health.data?.demo
      ? 'Connected to the mock backend, synthetic data'
      : 'Connected to the backend'
    : health.isError
      ? 'Backend not reachable. The call desk and ambulances still open with demo units.'
      : 'Connecting to the backend'
  return (
    <HStack gap={2} vAlign="center">
      <StatusDot variant={state} isPulsing={health.isPending} label={text} />
      <Text type="supporting" color="secondary">
        {text}
      </Text>
    </HStack>
  )
}

export default function LoginPage() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { session, signIn } = useSession()
  const units = useUnits()
  const hospitals = useHospitals()
  const loading = units.isPending || hospitals.isPending

  const dir = useMemo(
    () => buildDirectory(units.data ?? (units.isError ? DEMO_UNITS : undefined), hospitals.data),
    [units.data, units.isError, hospitals.data],
  )

  // ?next=/ambulance/RTW-SAW-1 (a link opened in a tab that is not signed in) pre-selects that workspace.
  const wanted = identityFromPath(params.get('next'))
  const [choice, setChoice] = useState<string | null | undefined>(undefined)
  const selectedKey = choice === undefined ? (wanted ? identityKey(wanted) : null) : choice
  const selected = selectedKey ? (dir.find((i) => identityKey(i) === selectedKey) ?? null) : null
  const waiting = choice === undefined && !!wanted && !selected && loading

  const enter = (i: Identity) => {
    signIn({ role: i.role, id: i.id, name: i.name })
    if (i.role === 'ambulance' || i.role === 'hospital') {
      try {
        localStorage.setItem(LAST[i.role], i.id)
      } catch {
        // remembering the last choice is optional
      }
    }
    navigate(workspacePath(i), { replace: true })
  }

  return (
    <main className="grid min-h-dvh bg-surface lg:grid-cols-2">
      <section className="flex min-h-dvh flex-col gap-10 px-6 py-8 sm:px-12 xl:px-20">
        <HStack gap={2} vAlign="center">
          <BrandMark size={26} />
          <Text type="large" weight="semibold">
            Time is Brain
          </Text>
        </HStack>

        <VStack gap={6} width="100%" maxWidth={460} className="flex-1 justify-center">
          {session && !selected && (
            <Banner
              status="info"
              title={`This tab is signed in as ${session.name}`}
              endContent={
                <Button size="sm" variant="secondary" label="Back to workspace" onClick={() => navigate(workspacePath(session))} />
              }
            />
          )}
          {waiting ? (
            <HStack gap={2} vAlign="center">
              <Spinner size="sm" aria-label="Loading" />
              <Text color="secondary">Finding your workspace</Text>
            </HStack>
          ) : selected ? (
            <ConfirmStep key={identityKey(selected)} identity={selected} onBack={() => setChoice(null)} onEnter={() => enter(selected)} />
          ) : (
            <SearchStep
              dir={dir}
              loading={loading}
              initialQuery={choice === undefined && wanted && !selected ? wanted.id : ''}
              onChoose={(i) => setChoice(identityKey(i))}
            />
          )}
        </VStack>

        <VStack gap={1.5}>
          <BackendLine />
          <Text type="supporting" color="secondary">
            Hackathon prototype with synthetic data only. Not a medical device.
          </Text>
        </VStack>
      </section>
      <NeuronPanel identity={selected} />
    </main>
  )
}
