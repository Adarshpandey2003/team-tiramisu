import { Heading } from '@astryxdesign/core/Heading'
import { VStack } from '@astryxdesign/core/Layout'
import { Text } from '@astryxdesign/core/Text'
import { useEffect, useState } from 'react'
import { NeuronField } from './NeuronField'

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

/** The sign-in page's other half: living tissue, and why every minute of the chain matters. */
export function NeuronPanel() {
  const neurons = useNeuronsSinceMount()
  return (
    <aside aria-label="Why minutes matter" className="hidden min-h-0 flex-col bg-muted lg:flex">
      <div className="relative min-h-0 flex-1">
        <NeuronField className="absolute inset-0 size-full text-primary mask-t-from-85% mask-b-from-75%" />
      </div>
      <VStack gap={5} width="100%" maxWidth={580} className="px-12 pb-12">
        <VStack gap={2}>
          <Heading level={2} type="display-3" textWrap="balance">
            Every minute a large stroke goes untreated, the brain loses about 1.9 million neurons.
          </Heading>
          <Text type="supporting" color="secondary">
            Saver, Stroke 2006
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
