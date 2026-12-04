import { Heading } from '@astryxdesign/core/Heading'
import { VStack } from '@astryxdesign/core/Layout'
import { Text } from '@astryxdesign/core/Text'
import { useEffect, useState, type ReactNode } from 'react'
import type { Identity } from '../../auth/identities'
import { useHospitals } from '../../hooks/useHospitals'
import { CallScene } from './CallScene'
import { NeuronField } from './NeuronField'
import { RegionScene } from './RegionScene'
import { RouteScene } from './RouteScene'
import { VesselScene } from './VesselScene'

/** Saver JL. Time is brain, quantified. Stroke 2006;37:263–266: about 1.9 million neurons per minute. */
const NEURONS_PER_MS = 1_900_000 / 60_000
const fmt = new Intl.NumberFormat('en-US')

function useNeuronsSinceMount(): number {
  const [start] = useState(() => performance.now())
  const [n, setN] = useState(0)
  useEffect(() => {
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const id = window.setInterval(() => setN(Math.floor((performance.now() - start) * NEURONS_PER_MS)), calm ? 1000 : 125)
    return () => window.clearInterval(id)
  }, [start])
  return n
}

type Scene = 'brain' | 'dispatch' | 'ambulance' | 'thrombectomy' | 'lysis' | 'region'

const WORDS: Record<Scene, { title: string; note: string }> = {
  brain: {
    title: 'Every minute a large stroke goes untreated, the brain loses about 1.9 million neurons.',
    note: 'Saver, Stroke 2006',
  },
  dispatch: {
    title: 'Every stroke starts with a call.',
    note: 'The stroke signs are picked out while the caller speaks, and the nearest ambulance goes from the same screen.',
  },
  ambulance: {
    title: 'The right hospital first, not just the nearest.',
    note: 'With signs of a large clot, the crew can drive straight to thrombectomy. The sealed pre-alert goes ahead.',
  },
  thrombectomy: {
    title: 'The team is ready before the doors open.',
    note: 'The pre-alert arrives while the patient is on the road, so the scanner, the angiography suite and the interventionalist are waiting.',
  },
  lysis: {
    title: 'Lysis can start at the door.',
    note: 'The pre-alert arrives while the patient is on the road, so the scanner and the clot-dissolving drug are ready.',
  },
  region: {
    title: 'Where should the ambulance go first?',
    note: 'For every place in Saxony-Anhalt: the nearest stroke unit, or straight to thrombectomy.',
  },
}

/** The sign-in page's other half: living tissue until a workspace is chosen, then a scene from that role's work. */
export function NeuronPanel({ identity }: { identity: Identity | null }) {
  const neurons = useNeuronsSinceMount()
  const hospitals = useHospitals().data
  const scene: Scene = !identity
    ? 'brain'
    : identity.role === 'hospital'
      ? hospitals?.find((h) => h.id === identity.id)?.thrombectomy === false
        ? 'lysis'
        : 'thrombectomy'
      : identity.role

  const visual: Record<Scene, () => ReactNode> = {
    brain: () => <NeuronField className="absolute inset-0 size-full text-primary mask-t-from-85% mask-b-from-75%" />,
    dispatch: () => <CallScene />,
    ambulance: () => <RouteScene unitId={identity?.id ?? ''} />,
    thrombectomy: () => <VesselScene treatment="thrombectomy" />,
    lysis: () => <VesselScene treatment="lysis" />,
    region: () => <RegionScene />,
  }
  const words = WORDS[scene]

  return (
    <aside aria-label="Why minutes matter" className="hidden min-h-0 flex-col bg-muted lg:flex">
      <div className="relative min-h-0 flex-1">
        <div key={`${scene}:${identity?.id ?? ''}`} className="tib-scene-in absolute inset-0">
          {visual[scene]()}
        </div>
      </div>
      <VStack gap={5} width="100%" maxWidth={580} className="px-12 pb-12">
        <VStack key={scene} gap={2} className="tib-scene-in">
          <Heading level={2} type="display-3" textWrap="balance">
            {words.title}
          </Heading>
          <Text type="supporting" color="secondary">
            {words.note}
          </Text>
        </VStack>
        <VStack gap={1}>
          <Text type="display-2" hasTabularNumbers>
            {fmt.format(neurons)}
          </Text>
          <Text type="supporting" color="secondary">
            neurons an untreated patient has lost since this page opened
          </Text>
        </VStack>
      </VStack>
    </aside>
  )
}
