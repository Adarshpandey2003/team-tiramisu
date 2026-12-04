import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import { Selector } from '@astryxdesign/core/Selector'
import { StatusDot } from '@astryxdesign/core/StatusDot'
import { Text } from '@astryxdesign/core/Text'
import { TextArea } from '@astryxdesign/core/TextArea'
import { AudioLines, Keyboard, Mic, Play, Square } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { UseSpeech } from '../../hooks/useSpeech'
import { cx } from '../../lib/format'
import {
  installOnDevice,
  isBrowserSpeechSupported,
  isMicCaptureSupported,
  probeOnDevice,
  type CallInputMode,
  type CallScript,
  type OnDeviceStatus,
} from '../../stt'
import { TranscriptView, type Highlight } from './TranscriptView'
import { shortModelName, useWhisperHealth, type WhisperHealthView } from './useWhisperHealth'

const SPEEDS = ['1', '2', '4']

/** Short names for the synthetic demo calls. */
const SCRIPT_LABEL: Record<string, { label: string; description: string }> = {
  'salzwedel-lvo': { label: 'Salzwedel, man, 78', description: 'Severe signs: speech, right side, gaze' },
  'harz-wernigerode': { label: 'Wernigerode, woman, 66', description: 'Slurred speech, weak left arm, on Eliquis' },
  'magdeburg-hypoglycaemia': { label: 'Magdeburg, woman, 71', description: 'Confused, diabetic: maybe low sugar' },
  'halle-wake-up': { label: 'Halle, man, 83', description: 'Woke up with symptoms, on Marcumar' },
}
export const scriptLabel = (s: CallScript) => SCRIPT_LABEL[s.id]?.label ?? s.title

export interface CallInputProps {
  mode: CallInputMode
  onModeChange: (mode: CallInputMode) => void
  speech: UseSpeech
  scripts: CallScript[]
  scriptId: string
  onScriptChange: (id: string) => void
  speed: number
  onSpeedChange: (speed: number) => void
  /** Start the selected demo call as a new call (the page resets state and sets the incident location). */
  onStartReplay: () => void
  onStartMic: () => void
  typed: string
  onTypedChange: (text: string) => void
  /** Run the extraction immediately (skip the debounce). */
  onAnalyseNow: () => void
  analysing?: boolean
  highlights?: Highlight[]
  className?: string
}

const ON_DEVICE_TEXT: Record<OnDeviceStatus, string> = {
  available: 'English speech recognition is installed in this browser. Audio stays on this computer.',
  downloadable: 'English can be installed for on-device recognition. Until then audio goes to the browser cloud.',
  downloading: 'Installing English speech recognition…',
  unavailable: 'No on-device English in this browser. Audio goes to the browser cloud: synthetic calls only.',
  unsupported: 'This browser cannot recognise speech on the device. Audio goes to its cloud: synthetic calls only.',
}

function OnDeviceHint() {
  const [status, setStatus] = useState<OnDeviceStatus | null>(null)
  useEffect(() => {
    let alive = true
    probeOnDevice().then((s) => alive && setStatus(s))
    return () => {
      alive = false
    }
  }, [])
  if (!status) return null
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="flex min-w-0 items-start gap-2">
        <span className="pt-1">
          <StatusDot variant={status === 'available' ? 'success' : 'warning'} label={status === 'available' ? 'On device' : 'Cloud'} />
        </span>
        <Text type="supporting" color="secondary">
          {ON_DEVICE_TEXT[status]}
        </Text>
      </span>
      {status === 'downloadable' && (
        <Button
          size="sm"
          label="Install English"
          clickAction={async () => {
            await installOnDevice()
            setStatus(await probeOnDevice())
          }}
        />
      )}
    </div>
  )
}

function WhisperHint({ whisper }: { whisper: WhisperHealthView }) {
  const { state, health } = whisper
  const model = shortModelName(health?.model)
  if (!isMicCaptureSupported()) {
    return <Banner status="warning" title="No microphone access" description="Recording needs localhost or https." />
  }
  const text: Record<typeof state, string> = {
    checking: 'Checking the local Whisper server…',
    offline: 'The backend is not reachable. Start it to use local Whisper, or play a demo call.',
    unavailable: `Local Whisper is unavailable${health?.error ? `: ${health.error}` : '.'}`,
    loading: `Loading Whisper ${model}. You can start already: the first phrase waits for the model.`,
    ready: `Whisper ${model} on ${health?.device ?? '?'}${health?.compute_type ? ` (${health.compute_type})` : ''}, language ${
      health?.language ?? 'en'
    }. Audio stays on this computer; each phrase appears after a short pause.`,
  }
  const variant = state === 'ready' ? 'success' : state === 'loading' || state === 'checking' ? 'neutral' : 'warning'
  return (
    <span className="flex min-w-0 items-start gap-2">
      <span className="pt-1">
        <StatusDot variant={variant} isPulsing={state === 'loading'} label={state} />
      </span>
      <Text type="supporting" color="secondary">
        {text[state]}
        {state === 'ready' && health?.error ? ` ${health.error}` : ''}
      </Text>
    </span>
  )
}

/** How the call comes in: microphone (Web Speech API or local Whisper), a synthetic demo call, or typing. */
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
  const whisper = useWhisperHealth(mode === 'whisper')
  const micSupported = mode === 'whisper' ? isMicCaptureSupported() && whisper.canStart : isBrowserSpeechSupported()
  const running = speech.status === 'listening' || speech.status === 'starting'
  const script = scripts.find((s) => s.id === scriptId)
  const words = typed.trim() ? typed.trim().split(/\s+/).length : 0

  return (
    <div className={cx('flex min-h-0 flex-col', className)}>
      <div className="flex flex-col gap-3 px-5 pb-4">
        <SegmentedControl label="How the call comes in" value={mode} onChange={(v) => onModeChange(v as CallInputMode)} layout="fill">
          <SegmentedControlItem value="browser" label="Microphone" icon={<Icon icon={Mic} size="sm" />} />
          <SegmentedControlItem value="whisper" label="Whisper" icon={<Icon icon={AudioLines} size="sm" />} />
          <SegmentedControlItem value="replay" label="Demo call" icon={<Icon icon={Play} size="sm" />} />
          <SegmentedControlItem value="text" label="Type" icon={<Icon icon={Keyboard} size="sm" />} />
        </SegmentedControl>

        {mode === 'replay' && (
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-0 flex-1 basis-56">
              <Selector
                label="Demo call"
                options={scripts.map((s) => ({ value: s.id, label: scriptLabel(s), description: SCRIPT_LABEL[s.id]?.description }))}
                value={scriptId}
                onChange={(v) => v && onScriptChange(v)}
                isDisabled={running}
                disabledMessage="Stop the running call first"
                width="100%"
              />
            </div>
            <SegmentedControl label="Replay speed" value={String(speed)} onChange={(v) => onSpeedChange(Number(v))} isDisabled={running}>
              {SPEEDS.map((s) => (
                <SegmentedControlItem key={s} value={s} label={`${s}×`} />
              ))}
            </SegmentedControl>
          </div>
        )}
        {mode === 'whisper' && <WhisperHint whisper={whisper} />}
        {mode === 'browser' &&
          (micSupported ? (
            <OnDeviceHint />
          ) : (
            <Banner status="warning" title="This browser cannot recognise speech" description="Use Chrome or Edge, local Whisper, or play a demo call." />
          ))}
      </div>

      <div className="flex min-h-[320px] flex-1 flex-col border-t border-border">
        {mode === 'text' ? (
          <div className="flex min-h-0 flex-1 flex-col gap-2 p-5">
            <TextArea
              label="Call transcript"
              description="Fields update a few seconds after you stop typing."
              value={typed}
              onChange={onTypedChange}
              hasSpellCheck={false}
              rows={12}
              width="100%"
              placeholder={'Dispatcher: Emergency 112, where is the emergency?\nCaller: In Stendal, Bahnhofstraße 3. My husband suddenly sounds really slurred …'}
            />
          </div>
        ) : (
          <TranscriptView
            className="min-h-0 flex-1"
            segments={speech.segments}
            interim={speech.interim}
            highlights={highlights}
            emptyHint={
              mode === 'replay'
                ? `Play ${script ? scriptLabel(script) : 'a demo call'} to hear a synthetic 112 call, word by word.`
                : mode === 'whisper'
                  ? 'Start recording and speak English. Each phrase appears after a short pause, transcribed on this computer by Whisper.'
                  : 'Start recording and speak English. Words appear grey while they are still being recognised.'
            }
          />
        )}
      </div>

      {speech.error && mode !== 'text' && (
        <div className="px-5 pb-3">
          <Banner status="error" title="Speech recognition stopped" description={speech.error} />
        </div>
      )}

      <div className="flex min-h-16 items-center justify-between gap-3 border-t border-border px-5 py-3">
        <div className="min-w-0">
          {mode === 'text' ? (
            <Text type="supporting" color="secondary">
              {words ? `${words} words` : 'Type or paste the call'}
            </Text>
          ) : running ? (
            <span className="inline-flex items-center gap-2">
              <StatusDot variant="error" isPulsing label="Live" />
              <Text type="supporting" weight="medium">
                {speech.status === 'starting' ? 'Starting' : mode === 'replay' ? 'Demo call playing' : 'Listening'}
              </Text>
            </span>
          ) : (
            <Text type="supporting" color="secondary">
              {speech.segments.length ? `${speech.segments.length} lines, stopped` : mode === 'replay' ? `${scripts.length} demo calls` : 'Microphone off'}
            </Text>
          )}
        </div>
        {mode === 'text' ? (
          <Button label="Analyse now" isLoading={analysing} isDisabled={!typed.trim()} onClick={onAnalyseNow} />
        ) : running ? (
          <Button label={mode === 'replay' ? 'Stop demo call' : 'Stop recording'} icon={<Icon icon={Square} size="sm" />} onClick={speech.stop} />
        ) : mode === 'replay' ? (
          <Button label="Play demo call" variant="primary" icon={<Icon icon={Play} size="sm" />} isDisabled={!script} onClick={onStartReplay} />
        ) : (
          <Button
            label={speech.segments.length ? 'Resume recording' : 'Start recording'}
            variant="primary"
            icon={<Icon icon={Mic} size="sm" />}
            isDisabled={!micSupported}
            onClick={onStartMic}
          />
        )}
      </div>
    </div>
  )
}
