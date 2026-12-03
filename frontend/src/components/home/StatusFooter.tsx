import { Chip, type ChipTone } from '../Chip'
import { ModelBadge } from '../ModelBadge'
import { useApiHealth } from '../../hooks/useLlmHealth'

const ROUTING_LABEL: Record<string, { text: string; tone: ChipTone }> = {
  matrix: { text: 'precomputed OSRM matrix · offline', tone: 'secure' },
  haversine: { text: 'straight-line estimate · offline', tone: 'secure' },
  osrm_public: { text: 'public OSRM server · online', tone: 'warn' },
}

/** Home footer chips: API liveness, active LLM, routing provider and the synthetic-data notice. */
export function StatusFooter() {
  const health = useApiHealth()
  const routing = health.data ? (ROUTING_LABEL[health.data.routing_provider] ?? { text: health.data.routing_provider, tone: 'neutral' as const }) : null

  return (
    <div className="flex flex-wrap items-center gap-2">
      {health.isSuccess ? (
        <Chip tone="secure" dot>
          API online
        </Chip>
      ) : health.isError ? (
        <Chip tone="critical" dot title="Start the backend: uvicorn app.main:app --port 8000">
          API offline
        </Chip>
      ) : (
        <Chip tone="neutral" dot>
          API …
        </Chip>
      )}
      <ModelBadge />
      {routing && (
        <Chip tone={routing.tone} title="Routing provider used for drive times">
          Routing: {routing.text}
        </Chip>
      )}
      <Chip tone="neutral" title="No real patient data is used anywhere in this prototype">
        Synthetic data only
      </Chip>
    </div>
  )
}
