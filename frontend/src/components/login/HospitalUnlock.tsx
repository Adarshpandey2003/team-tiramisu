import { Button } from '@astryxdesign/core/Button'
import { VStack } from '@astryxdesign/core/Layout'
import { useQuery } from '@tanstack/react-query'
import { getPubkeys, queryKeys } from '../../api/client'
import { KeyPicker } from '../hospital/KeyLoader'
import { useHospitalKey } from '../hospital/useHospitalKey'

/**
 * The hospital's sign-in: its key file. The derived public key must match the one the server publishes,
 * so only the receiving hospital can open its pre-alerts. The key stays in this tab (sessionStorage).
 */
export function HospitalUnlock({ hospitalId, onContinue }: { hospitalId: string; onContinue: () => void }) {
  const pubkeys = useQuery({ queryKey: queryKeys.pubkeys, queryFn: ({ signal }) => getPubkeys(signal) })
  const key = useHospitalKey(hospitalId, pubkeys.data)
  const ready = key.status === 'match' || key.status === 'unverified' || key.status === 'unpublished'

  return (
    <VStack gap={4}>
      <KeyPicker hospitalId={hospitalId} keyState={key} />
      <VStack gap={2}>
        <Button
          label="Open pre-alert inbox"
          variant="primary"
          size="lg"
          width="100%"
          isDisabled={!ready}
          onClick={onContinue}
        />
        {!ready && (
          <Button
            label="Continue without a key"
            variant="ghost"
            width="100%"
            tooltip="You will see that pre-alerts arrive, but not what is in them."
            onClick={onContinue}
          />
        )}
      </VStack>
    </VStack>
  )
}
