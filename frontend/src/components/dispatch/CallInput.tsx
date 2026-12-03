import { useEffect, useState } from 'react'
import type { UseSpeech } from '../../hooks/useSpeech'
import { cx } from '../../lib/format'
import {
  installOnDevice,
  isBrowserSpeechSupported,
  probeOnDevice,
  type CallInputMode,
  type CallScript,
  type OnDeviceStatus,
} from '../../stt'
import { Button } from '../Button'
import { Segmented } from '../Segmented'
import { StatusDot } from '../StatusDot'
import { TranscriptView, type Highlight } from './TranscriptView'

const TABS: { mode: CallInputMode; icon: string; label: string }[] = [
  { mode: 'browser', icon: '🎤', label: 'Microphone' },
  { mode: 'replay', icon: '▶', label: 'Scripted replay' },
  { mode: 'text', icon: '⌨', label: 'Text' },
]

const SPEEDS = [
  { value: 1, label: '1×' },
  { value: 2, label: '2×' },
  { value: 4, label: '4×' },
]

export interface CallInputProps {
  mode: CallInputMode
  onModeChange: (mode: CallInputMode) => void
  speech: UseSpeech
  scripts: CallScript[]
  scriptId: string
  onScriptChange: (id: string) => void
  speed: number
  onSpeedChange: (speed: number) => void
  /** Start the selected replay as a new call (page resets state and sets the incident location). */
  onStartReplay: () => void
  onStartMic: () => void
  typed: string
  onTypedChange: (text: string) => void
  /** Run the extraction immediately (skip debounce). */
  onAnalyseNow: () => void
  analysing?: boolean
  highlights?: Highlight[]
  className?: string
}

const ON_DEVICE_TEXT: Record<OnDeviceStatus, string> = {
  available: 'On-device German installed: audio stays on this machine.',
  downloadable: 'On-device German can be installed: until then audio goes to the browser cloud (dev only).',
  downloading: 'On-device German is downloading…',
  unavailable: 'No on-device German in this browser: audio goes to the browser cloud (dev only, synthetic calls).',
  unsupported: 'This browser has no on-device option: audio goes to the browser cloud (dev only, synthetic calls).',
}

function OnDeviceHint() {
  const [status, setStatus] = useState<OnDeviceStatus | null>(null)
  const [installing, setInstalling] = useState(false)
  useEffect(() => {
    let alive = true
    probeOnDevice().then((s) => alive && setStatus(s))
    return () => {
      alive = false
    }
  }, [])
  if (!status) return null
  return (
    <div className="flex items-center justify-between gap-3 text-xs text-ink-soft">
      <span>
        <StatusDot state={status === 'available' ? 'ok' : 'warn'} className="mr-1.5 align-middle" />
        {ON_DEVICE_TEXT[status]}
      </span>
      {status === 'downloadable' && (
        <Button
          size="sm"
          variant="secondary"
          loading={installing}
          onClick={async () => {
            setInstalling(true)
            await installOnDevice()
            setStatus(await probeOnDevice())
            setInstalling(false)
          }}
        >
          Install
        </Button>
      )}
    </div>
  )
}

/** Call capture: microphone (Web Speech API), scripted replay of a synthetic call, or a plain text box. */
export function CallInput({
  mode,
  onModeChange,
  speech,
  scripts,
  scriptId,
  onScriptChange,
  speed,
  onSpeedChange,
  onStartReplay,
  onStartMic,
  typed,
  onTypedChange,
  onAnalyseNow,
  analysing,
  highlights,
  className,
}: CallInputProps) {
  const micSupported = isBrowserSpeechSupported()
  const running = speech.status === 'listening' || speech.status === 'starting'
  const script = scripts.find((s) => s.id === scriptId)

  return (
    <div className={cx('flex min-h-0 flex-col', className)}>
      {/* mode tabs */}
      <div role="tablist" aria-label="Call input" className="flex gap-1 border-b border-line px-3 py-2">
        {[...TABS, ...(mode === 'whisper' ? [{ mode: 'whisper' as const, icon: '🎙', label: 'Whisper (P2)' }] : [])].map((t) => {
          const selected = t.mode === mode
          return (
            <button
              key={t.mode}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => onModeChange(t.mode)}
              className={cx(
                'inline-flex h-9 items-center gap-1.5 rounded-card border px-3 text-sm transition-colors',
                selected
                  ? 'border-primary/30 bg-primary-tint font-medium text-primary'
                  : 'border-transparent text-ink-soft hover:bg-surface hover:text-ink',
              )}
            >
              <span aria-hidden>{t.icon}</span>
              {t.label}
            </button>
          )
        })}
      </div>

      {/* mode-specific controls */}
      {mode === 'browser' && (
        <div className="border-b border-line px-4 py-2.5">
          {micSupported ? (
            <OnDeviceHint />
          ) : (
            <p className="text-xs text-warn-strong">
              The Web Speech API is not available in this browser. Use Chrome or Edge on localhost, or switch to scripted
              replay.
            </p>
          )}
        </div>
      )}
      {mode === 'replay' && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
          <label className="sr-only" htmlFor="tib-script">
            Synthetic call
          </label>
          <select
            id="tib-script"
            value={scriptId}
            disabled={running}
            onChange={(e) => onScriptChange(e.target.value)}
            className="h-8 min-w-0 flex-1 rounded-card border border-line bg-canvas px-2 text-sm text-ink disabled:opacity-60"
          >
            {scripts.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
          <Segmented size="sm" label="Replay speed" options={SPEEDS} value={speed} onChange={onSpeedChange} disabled={running} />
        </div>
      )}

      {/* body */}
      {mode === 'text' ? (
        <div className="flex min-h-0 flex-1 flex-col gap-2 p-4">
          <label htmlFor="tib-typed" className="eyebrow text-ink-muted">
            Transcript (German, synthetic)
          </label>
          <textarea
            id="tib-typed"
            value={typed}
            onChange={(e) => onTypedChange(e.target.value)}
            spellCheck={false}
            placeholder={'Leitstelle: Notruf 112, wo ist der Notfallort?\nAnrufer: In Stendal, Bahnhofstraße 3. Mein Mann spricht plötzlich ganz verwaschen …'}
            className="min-h-48 flex-1 resize-none rounded-card border border-line bg-canvas p-3 text-[15px] leading-relaxed text-ink outline-none focus:border-primary"
          />
          <p className="text-xs text-ink-muted">Fields update 3.5 s after you stop typing.</p>
        </div>
      ) : (
        <TranscriptView
          className="min-h-56 flex-1"
          segments={speech.segments}
          interim={speech.interim}
          highlights={highlights}
          emptyHint={
            mode === 'replay'
              ? `Press "Play call" to stream ${script ? `"${script.title}"` : 'a synthetic call'} word by word.`
              : 'Press "Start recording" and speak German. Interim text appears in grey, final text in black.'
          }
        />
      )}

      {speech.error && mode !== 'text' && (
        <p role="alert" className="mx-4 mb-2 rounded-card border border-critical/30 bg-critical-tint px-3 py-2 text-xs text-critical">
          {speech.error}
        </p>
      )}

      {/* footer */}
      <div className="flex items-center justify-between gap-3 border-t border-line bg-surface px-4 py-3">
        <div className="min-w-0 font-mono text-xs text-ink-soft">
          {mode === 'text' ? (
            <span>{typed.trim() ? `${typed.trim().split(/\s+/).length} words` : 'Type or paste the call'}</span>
          ) : running ? (
            <StatusDot
              state="error"
              pulse
              label={
                speech.status === 'starting'
                  ? 'Starting…'
                  : `LIVE · ${speech.providerName ?? ''}${speech.providerId === 'browser' ? ' · de-DE' : ''}`
              }
            />
          ) : (
            <span>
              {speech.segments.length
                ? `${speech.segments.length} segments · stopped`
                : mode === 'replay'
                  ? `${scripts.length} synthetic calls`
                  : 'Mic off'}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {mode === 'text' ? (
            <Button size="sm" variant="secondary" loading={analysing} disabled={!typed.trim()} onClick={onAnalyseNow}>
              Analyse now
            </Button>
          ) : running ? (
            <Button size="sm" variant="critical" icon="■" onClick={speech.stop}>
              {mode === 'replay' ? 'Stop replay' : 'Stop recording'}
            </Button>
          ) : mode === 'replay' ? (
            <Button size="sm" icon="▶" disabled={!script} onClick={onStartReplay}>
              Play call
            </Button>
          ) : (
            <Button size="sm" icon="🎤" disabled={!micSupported} onClick={onStartMic}>
              {speech.segments.length ? 'Resume recording' : 'Start recording'}
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
