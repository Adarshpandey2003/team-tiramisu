// Whisper upload provider (P2, not enabled in this build).
// Planned: record mic chunks with MediaRecorder and POST them to /api/stt/transcribe, where the backend runs
// faster-whisper (language="de") locally, so no audio leaves the dispatch center. The backend endpoint does not
// exist yet, so this provider refuses to start instead of silently doing nothing.

import { SttError, type SttProvider } from './types'

export class WhisperUploadProvider implements SttProvider {
  readonly id = 'whisper' as const
  readonly name = 'Whisper (local server)'
  readonly isLocal = true

  async start(): Promise<void> {
    throw new SttError('not-enabled', 'Whisper upload is not enabled in this build (P2). Use browser speech or scripted replay.')
  }

  stop(): void {
    // nothing is ever started
  }
}
