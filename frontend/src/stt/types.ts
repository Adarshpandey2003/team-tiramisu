// Speech-to-text, plug-and-play (PLAN.md §2 "Speech-to-text").
// The backend only ever receives TEXT. Every provider turns audio (or a prepared script) into text chunks.

export type SttProviderId = 'browser' | 'replay' | 'whisper'

export type Speaker = 'caller' | 'dispatcher'

/** One chunk of recognised text. `final: false` = interim hypothesis (replaces the previous interim). */
export interface SttText {
  text: string
  final: boolean
  /** Known for scripted replay; unknown for a single-mic browser recognition. */
  speaker?: Speaker
}

export interface SttHandlers {
  /** Fatal error: the provider has stopped. */
  onError?: (error: SttError) => void
  /** The provider stopped (user stop, end of script or after a fatal error). Called once per start. */
  onEnd?: () => void
}

export interface SttProvider {
  readonly id: SttProviderId
  readonly name: string
  /** True when no audio/transcript leaves the device (on-device recognition, scripted replay, local whisper). */
  readonly isLocal: boolean
  start(onText: (t: SttText) => void, handlers?: SttHandlers): Promise<void>
  /** Graceful stop: may still deliver final text (e.g. phrases already recorded) before `onEnd`. */
  stop(): void
  /** Hard stop: drop pending work immediately (new call / unmount). Defaults to `stop()` when absent. */
  abort?(): void
}

export type SttErrorCode =
  | 'unsupported'
  | 'not-allowed'
  | 'audio-capture'
  | 'network'
  | 'language-not-supported'
  | 'not-enabled'
  /** The local STT service exists but cannot transcribe (model missing / failed to load / disabled). */
  | 'unavailable'
  | 'aborted'
  | 'unknown'

export class SttError extends Error {
  readonly code: SttErrorCode

  constructor(code: SttErrorCode, message: string) {
    super(message)
    this.name = 'SttError'
    this.code = code
  }
}

/** Synthetic English emergency call used by the scripted replay (`stt/scripts/*.json`). */
export interface CallScript {
  id: string
  title: string
  location: { lat: number; lng: number; text: string }
  segments: { speaker: Speaker; text: string }[]
}
