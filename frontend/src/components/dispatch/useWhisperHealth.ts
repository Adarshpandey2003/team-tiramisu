import { useQuery } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import { queryKeys, sttHealth, type SttHealth } from '../../api/client'
import { whisperStats, type WhisperStats } from '../../stt'

export type WhisperState = 'checking' | 'offline' | 'unavailable' | 'loading' | 'ready'

export interface WhisperHealthView {
  state: WhisperState
  health: SttHealth | undefined
  /** Can the call taker press "Start recording"? (Also while the model loads: the first phrase waits for it.) */
  canStart: boolean
}

export function whisperState(health: SttHealth | undefined, isError: boolean): WhisperState {
  if (!health) return isError ? 'offline' : 'checking'
  if (!health.available) return 'unavailable'
  return health.loaded ? 'ready' : 'loading'
}

/**
 * GET /api/stt/health, polled every 3 s until the model is loaded (then every 30 s). Shared query key, so the
 * badge and the call input make one request. `enabled` = only while the Whisper mode is selected.
 */
export function useWhisperHealth(enabled: boolean): WhisperHealthView {
  const q = useQuery({
    queryKey: queryKeys.sttHealth,
    queryFn: ({ signal }) => sttHealth(signal),
    enabled,
    retry: false,
    refetchInterval: (query) => (query.state.data?.loaded ? 30_000 : 3_000),
  })
  // A failed poll after a good one (backend restarted) counts as offline, not "still ready".
  const health = q.isError ? undefined : q.data
  const state = whisperState(health, q.isError)
  return { state, health, canStart: state === 'ready' || state === 'loading' }
}

/** Last phrase latency / device from the running Whisper session. */
export function useWhisperStats(): WhisperStats {
  return useSyncExternalStore(whisperStats.subscribe, whisperStats.get, whisperStats.get)
}

/** "large-v3-turbo" from a faster-whisper name or a local model path. */
export function shortModelName(model: string | null | undefined): string {
  if (!model) return 'large-v3-turbo'
  const last = model.split(/[\\/]/).filter(Boolean).pop() ?? model
  return last.replace(/^faster-whisper-/, '').replace(/-ct2$/, '')
}
