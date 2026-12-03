import { useId, useRef, useState, type DragEvent } from 'react'
import { Button } from '../Button'
import { Card } from '../Card'
import { Chip } from '../Chip'
import { cx, truncateMiddle } from '../../lib/format'
import type { HospitalKey } from './useHospitalKey'

export interface KeyLoaderProps {
  hospitalId: string
  hospitalName: string
  keyState: HospitalKey
  /** Pubkeys request state: undefined while loading, false if the backend is unreachable. */
  pubkeysOk: boolean | undefined
  className?: string
  /** Id of the file input, so other components can open the picker. */
  inputId?: string
}

/** Loads the hospital's X25519 secret key (file or paste) and shows whether it matches the published key. */
export function KeyLoader({ hospitalId, hospitalName, keyState, pubkeysOk, className, inputId }: KeyLoaderProps) {
  const fallbackId = useId()
  const fileId = inputId ?? fallbackId
  const fileRef = useRef<HTMLInputElement>(null)
  const [pasteOpen, setPasteOpen] = useState(false)
  const [pasted, setPasted] = useState('')
  const [dragging, setDragging] = useState(false)
  const { pair, status, busy, error } = keyState

  const onFiles = async (files: FileList | null) => {
    const file = files?.[0]
    if (!file) return
    await keyState.load(file)
    if (fileRef.current) fileRef.current.value = '' // allow re-selecting the same file
  }

  const onPasteSubmit = async () => {
    if (await keyState.load(pasted)) {
      setPasted('')
      setPasteOpen(false)
    }
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragging(false)
    void onFiles(e.dataTransfer.files)
  }

  const statusChip =
    status === 'match' ? (
      <Chip tone="secure" icon="✓">
        Key matches {hospitalId}
      </Chip>
    ) : status === 'mismatch' ? (
      <Chip tone="critical" variant="solid" icon="✕">
        Key mismatch
      </Chip>
    ) : status === 'unverified' ? (
      <Chip tone="warn" title="Published keys not reachable">
        Not verified
      </Chip>
    ) : status === 'unpublished' ? (
      <Chip tone="warn">No published key</Chip>
    ) : (
      <Chip tone="neutral" icon="🔒">
        No key loaded
      </Chip>
    )

  return (
    <Card
      eyebrow="Hospital key"
      title={pair ? 'Private key loaded · this tab only' : 'Load the private key to read pre-alerts'}
      actions={statusChip}
      tone={status === 'mismatch' ? 'critical' : 'default'}
      className={className}
    >
      <input
        ref={fileRef}
        id={fileId}
        type="file"
        accept=".key,.txt,text/plain,application/json"
        className="sr-only"
        onChange={(e) => void onFiles(e.target.files)}
      />

      {pair ? (
        <div className="space-y-2">
          {status === 'match' && (
            <p className="text-sm text-secure">
              The public key derived from this secret key matches the one published for{' '}
              <span className="font-semibold">{hospitalName}</span>. Alerts sealed for {hospitalId} open in this browser.
            </p>
          )}
          {status === 'mismatch' && (
            <p className="text-sm text-critical">
              This key does not belong to {hospitalId}. Alerts addressed to {hospitalId} cannot be opened with it. Clear it
              and load <span className="font-mono">{hospitalId}.key</span>.
            </p>
          )}
          {status === 'unverified' && (
            <p className="text-sm text-warn-strong">
              The published keys could not be fetched (backend offline), so the key could not be checked yet. It will be
              checked automatically once the backend is reachable.
            </p>
          )}
          {status === 'unpublished' && (
            <p className="text-sm text-warn-strong">The server publishes no public key for {hospitalId}.</p>
          )}
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
            <dt className="eyebrow self-center">Derived public key</dt>
            <dd className="num truncate text-ink-soft" title={pair.publicKeyB64}>
              {truncateMiddle(pair.publicKeyB64, 14, 8)}
            </dd>
          </dl>
          <div className="flex flex-wrap gap-2 pt-1">
            <Button variant="secondary" size="sm" onClick={() => fileRef.current?.click()} disabled={busy}>
              Replace key
            </Button>
            <Button variant="danger-outline" size="sm" onClick={keyState.clear}>
              Clear key
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <label
            htmlFor={fileId}
            onDragOver={(e) => {
              e.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            className={cx(
              'flex cursor-pointer flex-col items-center gap-1 rounded-card border border-dashed px-4 py-4 text-center transition-colors',
              dragging ? 'border-primary bg-primary-tint' : 'border-line-strong hover:border-primary hover:bg-surface',
            )}
          >
            <span className="font-mono text-sm font-semibold text-ink">
              {busy ? 'Reading key…' : `Choose or drop ${hospitalId}.key`}
            </span>
            <span className="text-xs text-ink-soft">
              One base64 line from <span className="font-mono">backend/keys/{hospitalId}.key</span>
            </span>
          </label>

          {pasteOpen ? (
            <div className="space-y-2">
              <label className="eyebrow block" htmlFor={`${fileId}-paste`}>
                Paste secret key (base64)
              </label>
              <textarea
                id={`${fileId}-paste`}
                value={pasted}
                onChange={(e) => setPasted(e.target.value)}
                rows={2}
                spellCheck={false}
                autoComplete="off"
                className="num w-full resize-none rounded-card border border-line bg-canvas px-3 py-2 text-xs focus:border-primary focus:outline-none"
                placeholder="e.g. 3q2+7w…="
              />
              <div className="flex gap-2">
                <Button size="sm" onClick={onPasteSubmit} disabled={!pasted.trim()} loading={busy}>
                  Load pasted key
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setPasteOpen(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="font-mono text-xs text-primary hover:underline"
              onClick={() => setPasteOpen(true)}
            >
              or paste the key instead
            </button>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="mt-3 rounded-card border border-critical/30 bg-critical-tint px-3 py-2 text-sm text-critical">
          {error}
        </p>
      )}
      {pubkeysOk === false && !pair && (
        <p className="mt-3 text-xs text-warn-strong">
          Published keys unavailable (backend offline): the key can be loaded but not verified yet.
        </p>
      )}

      <p className="mt-3 border-t border-line pt-3 text-xs leading-relaxed text-ink-soft">
        <span className="font-semibold text-ink">The server never had this key.</span> Pre-alerts are sealed with{' '}
        {hospitalId}'s public key (X25519 sealed box) and decrypted here in the browser. The secret key stays in this
        tab's sessionStorage, is never uploaded, and is gone when the tab closes.
      </p>
    </Card>
  )
}
