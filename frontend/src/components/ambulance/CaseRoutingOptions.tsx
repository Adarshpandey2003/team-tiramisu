import { Spinner } from '@astryxdesign/core/Spinner'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { patchCase } from '../../api/client'
import type { Case } from '../../api/types'
import { RoutingOptionsControl, fromCaseOptions, toCaseOptions, type RoutingChoice } from '../RoutingOptionsControl'
import { upsertCase } from './caseCache'
import { InlineError } from './InlineError'

/**
 * Helicopter / time profile / decision mode for this case. Each change is PATCHed as case routing options
 * (helicopter_available, time_profile, decision_mode); the server re-decides and the route updates.
 */
export function CaseRoutingOptions({ c }: { c: Case }) {
  const qc = useQueryClient()
  // Optimistic: show the choice at once, the server's stored options take over once the reply is in.
  const [draft, setDraft] = useState<RoutingChoice | null>(null)
  const mutation = useMutation({
    mutationFn: (next: RoutingChoice) => patchCase(c.id, toCaseOptions(next)),
    onSuccess: (updated) => {
      upsertCase(qc, updated)
      setDraft(null)
    },
  })
  const closed = c.status === 'closed' || c.status === 'treated'
  const value = draft ?? fromCaseOptions(c)

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        <RoutingOptionsControl
          compact
          value={value}
          isDisabled={closed}
          onChange={(next) => {
            setDraft(next)
            mutation.mutate(next)
          }}
        />
        {mutation.isPending && <Spinner size="sm" aria-label="Updating the route" />}
      </div>
      {mutation.isError && <InlineError error={mutation.error} />}
    </div>
  )
}
