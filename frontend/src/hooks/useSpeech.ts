// React binding for the plug-and-play STT providers (src/stt). Collects final segments + the current interim text.
// Transcript text stays in memory (React state) only: never logged, never persisted.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  SPEAKER_LABEL,
  SttError,
  createSttProvider,
  type CreateSttOptions,
  type Speaker,
  type SttProvider,
  type SttProviderId,
  type SttText,
} from '../stt'

export interface TranscriptSegment {
  id: number
  text: string
  speaker?: Speaker
  /** ms since the call started (first `start()` after `reset()`). */
  atMs: number
}

export type SpeechStatus = 'idle' | 'starting' | 'listening' | 'error'

export interface UseSpeech {
  status: SpeechStatus
  providerId: SttProviderId | null
  providerName: string | null
  /** From the active (or last) provider; null before the first start. */
  isLocal: boolean | null
  segments: TranscriptSegment[]
  interim: { text: string; speaker?: Speaker; atMs: number } | null
  error: string | null
  /** Epoch ms of the call start (first start after reset), null before. */
  startedAt: number | null
  /** Final segments joined as `Dispatcher: …` / `Caller: …` lines (what the backend gets). */
  transcript: string
  start: (id: SttProviderId, opts?: CreateSttOptions) => Promise<void>
  stop: () => void
  /** Stop and clear the transcript (new call). */
  reset: () => void
}

export function segmentsToTranscript(segments: Pick<TranscriptSegment, 'text' | 'speaker'>[]): string {
  return segments.map((s) => (s.speaker ? `${SPEAKER_LABEL[s.speaker]}: ${s.text}` : s.text)).join('\n')
}

/** Hard stop for a provider we no longer listen to (new call, switch, unmount): drop its pending work. */
function hardStop(p: SttProvider | null) {
  if (!p) return
  if (p.abort) p.abort()
  else p.stop()
}

export function useSpeech(): UseSpeech {
  const [status, setStatus] = useState<SpeechStatus>('idle')
  const [providerId, setProviderId] = useState<SttProviderId | null>(null)
  const [providerName, setProviderName] = useState<string | null>(null)
  const [isLocal, setIsLocal] = useState<boolean | null>(null)
  const [segments, setSegments] = useState<TranscriptSegment[]>([])
  const [interim, setInterim] = useState<UseSpeech['interim']>(null)
  const [error, setError] = useState<string | null>(null)
  const [startedAt, setStartedAt] = useState<number | null>(null)

  const providerRef = useRef<SttProvider | null>(null)
  const startedAtRef = useRef<number | null>(null)
  const nextId = useRef(1)

  const stop = useCallback(() => {
    providerRef.current?.stop()
  }, [])

  const reset = useCallback(() => {
    const p = providerRef.current
    providerRef.current = null // ignore any late callbacks from the old provider
    hardStop(p)
    startedAtRef.current = null
    setStartedAt(null)
    setSegments([])
    setInterim(null)
    setError(null)
    setStatus('idle')
  }, [])

  const start = useCallback(async (id: SttProviderId, opts?: CreateSttOptions) => {
    const old = providerRef.current
    providerRef.current = null
    hardStop(old)

    let provider: SttProvider
    try {
      provider = createSttProvider(id, opts)
    } catch (e) {
      setError((e as Error).message)
      setStatus('error')
      return
    }
    providerRef.current = provider
    setProviderId(provider.id)
    setProviderName(provider.name)
    setIsLocal(provider.isLocal)
    setError(null)
    setInterim(null)
    setStatus('starting')
    if (startedAtRef.current === null) {
      startedAtRef.current = Date.now()
      setStartedAt(startedAtRef.current)
    }

    const isCurrent = () => providerRef.current === provider
    const elapsed = () => Date.now() - (startedAtRef.current ?? Date.now())

    const onText = (t: SttText) => {
      if (!isCurrent()) return
      if (t.final) {
        const text = t.text.trim()
        setInterim(null)
        if (text) setSegments((prev) => [...prev, { id: nextId.current++, text, speaker: t.speaker, atMs: elapsed() }])
      } else {
        setInterim((prev) => (t.text ? { text: t.text, speaker: t.speaker, atMs: prev?.atMs ?? elapsed() } : null))
      }
    }

    try {
      await provider.start(onText, {
        onError: (err) => {
          if (!isCurrent()) return
          setError(err.message)
          setStatus('error')
        },
        onEnd: () => {
          if (!isCurrent()) return
          setInterim(null)
          setStatus((s) => (s === 'error' ? s : 'idle'))
        },
      })
      if (!isCurrent()) return
      setIsLocal(provider.isLocal) // browser speech decides on-device vs cloud during start()
      setStatus((s) => (s === 'starting' ? 'listening' : s))
    } catch (e) {
      if (!isCurrent()) return
      providerRef.current = null
      setError(e instanceof SttError || e instanceof Error ? e.message : 'Speech recognition failed to start')
      setStatus('error')
    }
  }, [])

  useEffect(
    () => () => {
      const p = providerRef.current
      providerRef.current = null
      hardStop(p)
    },
    [],
  )

  const transcript = useMemo(() => segmentsToTranscript(segments), [segments])

  return { status, providerId, providerName, isLocal, segments, interim, error, startedAt, transcript, start, stop, reset }
}
