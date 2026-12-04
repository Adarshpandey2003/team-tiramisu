// STT registry: pick a provider by id. Default comes from VITE_STT_PROVIDER (browser | replay | text | whisper).

import { BrowserSpeechProvider, isBrowserSpeechSupported } from './browserSpeech'
import { ScriptedReplayProvider, type ReplayOptions } from './scriptedReplay'
import type { CallScript, Speaker, SttProvider, SttProviderId } from './types'
import { WhisperUploadProvider } from './whisperUpload'

export * from './types'
export { BrowserSpeechProvider, installOnDevice, isBrowserSpeechSupported, probeOnDevice, SPEECH_LANG } from './browserSpeech'
export type { OnDeviceStatus } from './browserSpeech'
export { ScriptedReplayProvider, scriptDurationMs, wordDelayMs } from './scriptedReplay'
export type { ReplayOptions } from './scriptedReplay'
export {
  INTERIM_LISTENING,
  INTERIM_TRANSCRIBING,
  WHISPER_PROVIDER_NAME,
  WhisperUploadProvider,
  whisperStats,
} from './whisperUpload'
export type { WhisperStats, WhisperUploadOptions } from './whisperUpload'
export { isMicCaptureSupported } from './micCapture'

/** Input modes in the Dispatch UI: browser speech, local Whisper, scripted replay, plus a plain text box. */
export type CallInputMode = SttProviderId | 'text'

export function isCallScript(x: unknown): x is CallScript {
  if (!x || typeof x !== 'object') return false
  const s = x as Partial<CallScript>
  return (
    typeof s.id === 'string' &&
    typeof s.title === 'string' &&
    !!s.location &&
    typeof s.location.lat === 'number' &&
    typeof s.location.lng === 'number' &&
    Array.isArray(s.segments) &&
    s.segments.every((g) => (g.speaker === 'caller' || g.speaker === 'dispatcher') && typeof g.text === 'string')
  )
}

const scriptModules = import.meta.glob('./scripts/*.json', { eager: true, import: 'default' })

/** Synthetic call scripts, ordered by file name (01-…, 02-…). Invalid files are skipped. */
export const CALL_SCRIPTS: CallScript[] = Object.keys(scriptModules)
  .sort()
  .map((k) => scriptModules[k])
  .filter(isCallScript)

export function getScript(id: string): CallScript | undefined {
  return CALL_SCRIPTS.find((s) => s.id === id)
}

export interface CreateSttOptions {
  /** Required for `replay`. */
  script?: CallScript
  replay?: ReplayOptions
}

export function createSttProvider(id: SttProviderId, opts: CreateSttOptions = {}): SttProvider {
  switch (id) {
    case 'browser':
      return new BrowserSpeechProvider()
    case 'replay': {
      const script = opts.script ?? CALL_SCRIPTS[0]
      if (!script) throw new Error('No call scripts found in src/stt/scripts')
      return new ScriptedReplayProvider(script, opts.replay)
    }
    case 'whisper':
      return new WhisperUploadProvider()
  }
}

const MODES: CallInputMode[] = ['browser', 'whisper', 'replay', 'text']

/** Initial Dispatch input mode: `VITE_STT_PROVIDER`, else browser speech when supported, else scripted replay. */
export function defaultCallInputMode(): CallInputMode {
  const env = (import.meta.env.VITE_STT_PROVIDER as string | undefined)?.trim().toLowerCase()
  if (MODES.includes(env as CallInputMode)) return env as CallInputMode
  return isBrowserSpeechSupported() ? 'browser' : 'replay'
}

export const SPEAKER_LABEL: Record<Speaker, string> = { dispatcher: 'Dispatcher', caller: 'Caller' }
