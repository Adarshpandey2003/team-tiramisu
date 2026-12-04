import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { FileInput } from '@astryxdesign/core/FileInput'
import { Icon } from '@astryxdesign/core/Icon'
import { Text } from '@astryxdesign/core/Text'
import { KeyRound } from 'lucide-react'
import { useState } from 'react'
import { getDemoKey } from '../../api/client'
import { useApiHealth } from '../../hooks/useLlmHealth'
import type { HospitalKey } from './useHospitalKey'

/**
 * Choose the hospital's key file (or, on the mock backend, its demo key). The derived public key must match the
 * published one; the secret key stays in this tab's sessionStorage and is never uploaded.
 */
export function KeyPicker({ hospitalId, keyState: key }: { hospitalId: string; keyState: HospitalKey }) {
  const demo = useApiHealth().data?.demo === true
  const [file, setFile] = useState<File | null>(null)

  const status = key.error
    ? { type: 'error' as const, message: key.error }
    : key.status === 'mismatch'
      ? { type: 'error' as const, message: `This key belongs to another hospital, not ${hospitalId}` }
      : key.status === 'match'
      ? { type: 'success' as const, message: `Matches the published key of ${hospitalId}` }
      : key.status === 'unverified'
        ? { type: 'warning' as const, message: 'Loaded, but not checked: the published keys are unavailable' }
        : key.status === 'unpublished'
          ? { type: 'warning' as const, message: `${hospitalId} has no published key yet` }
          : undefined

  if (key.pair && !file && key.status !== 'mismatch') {
    return (
      <Banner
        status="success"
        title="Key loaded in this tab"
        description="Pre-alerts addressed to you will open here."
        endContent={<Button size="sm" variant="ghost" label="Use another key" onClick={key.clear} />}
      />
    )
  }

  return (
    <div className="flex flex-col gap-2">
      <FileInput
        mode="dropzone"
        label="Hospital key file"
        description={`${hospitalId}.key from your IT team. It never leaves this browser tab.`}
        accept=".key,.txt,.json"
        placeholder="Drop the key file or choose it"
        value={file}
        isLoading={key.busy && !!file}
        status={status}
        onChange={(f) => {
          const one = Array.isArray(f) ? (f[0] ?? null) : f
          setFile(one)
          if (one) void key.load(one)
        }}
      />
      {demo && !key.pair && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            label="Use demo key"
            icon={<Icon icon={KeyRound} size="sm" />}
            clickAction={async () => {
              const k = await getDemoKey(hospitalId)
              const demoFile = new File([k.secret_key_b64], `${hospitalId}.key`, { type: 'text/plain' })
              setFile(demoFile)
              await key.load(demoFile)
            }}
          />
          <Text type="supporting" color="secondary">
            Mock backend only
          </Text>
        </div>
      )}
    </div>
  )
}
