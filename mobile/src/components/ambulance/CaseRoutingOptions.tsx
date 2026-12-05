// RN rebuild of team-tiramisu/frontend/src/components/ambulance/CaseRoutingOptions.tsx (same logic).
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { View } from 'react-native'
import { patchCase } from '../../shared/api/client'
import type { Case } from '../../shared/api/types'
import { upsertCase } from '../../shared/components/ambulance/caseCache'
import { InlineError } from '../../shared/components/ambulance/InlineError'
import { Spinner } from '../../ui/Misc'
import { Text } from '../../ui/Text'
import { RoutingOptionsControl, fromCaseOptions, toCaseOptions, type RoutingChoice } from '../RoutingOptionsControl'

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
    <View style={{ gap: 8 }}>
      <RoutingOptionsControl
        compact
        value={value}
        isDisabled={closed}
        onChange={(next) => {
          setDraft(next)
          mutation.mutate(next)
        }}
      />
      {mutation.isPending && (
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <Spinner label="Updating the route" />
          <Text type="supporting" color="secondary">
            Updating the route
          </Text>
        </View>
      )}
      {mutation.isError && <InlineError error={mutation.error} />}
    </View>
  )
}
