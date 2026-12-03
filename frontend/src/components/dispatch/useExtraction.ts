// Debounced POST /api/triage/extract for the live call transcript.
// - fires ~400 ms after each new final segment, otherwise after `debounceMs` of no changes (typing)
// - at most one request in flight; the newest transcript is queued and sent when the current one returns,
//   so a slow model is never starved by a fast speaker
// - the last good result stays visible while a newer one is loading
// The transcript is only sent to our backend; it is never logged.

import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, extract } from '../../api/client'
import type { ExtractResponse } from '../../api/types'

export interface ExtractionState {
  data: ExtractResponse | null
  error: string | null
  /** A request is in flight. */
  loading: boolean
  /** Transcript changed and a request is scheduled / queued. */
  pending: boolean
  /** Epoch ms of the last successful extraction. */
  updatedAt: number | null
  /** Send now (skips the debounce). */
  runNow: () => void
  /** Forget the result and cancel everything (new call). */
  reset: () => void
}

const MIN_CHARS = 12
const FINAL_DELAY_MS = 400

export function useExtraction(transcript: string, finalCount: number, debounceMs = 3500): ExtractionState {
  const [data, setData] = useState<ExtractResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [pending, setPending] = useState(false)
  const [updatedAt, setUpdatedAt] = useState<number | null>(null)

  const gen = useRef(0) // bumped on reset: late responses from an older call are dropped
  const inFlight = useRef<AbortController | null>(null)
  const queued = useRef<string | null>(null)
  const lastSent = useRef<string | null>(null)
  const latest = useRef(transcript)
  const prevFinalCount = useRef(finalCount)

  useEffect(() => {
    latest.current = transcript
  }, [transcript])

  // Named function expression: the queued follow-up request calls it recursively.
  const send = useCallback(function sendTranscript(text: string) {
    const t = text.trim()
    if (t.length < MIN_CHARS || t === lastSent.current) {
      if (!inFlight.current) setPending(false)
      return
    }
    if (inFlight.current) {
      queued.current = t
      setPending(true)
      return
    }
    const myGen = gen.current
    const ctrl = new AbortController()
    inFlight.current = ctrl
    lastSent.current = t
    queued.current = null
    setLoading(true)
    setPending(false)
    extract({ transcript: t, now_iso: new Date().toISOString() }, ctrl.signal)
      .then((res) => {
        if (gen.current !== myGen) return
        setData(res)
        setError(null)
        setUpdatedAt(Date.now())
      })
      .catch((e: unknown) => {
        if (gen.current !== myGen || (e as Error)?.name === 'AbortError') return
        lastSent.current = null // allow a retry with the same text
        setError(e instanceof ApiError ? e.message : 'Extraction failed')
      })
      .finally(() => {
        if (gen.current !== myGen) return
        inFlight.current = null
        setLoading(false)
        const next = queued.current
        queued.current = null
        if (next && next !== lastSent.current) sendTranscript(next)
      })
  }, [])

  useEffect(() => {
    const newFinal = finalCount > prevFinalCount.current
    prevFinalCount.current = finalCount
    const t = transcript.trim()
    if (t.length < MIN_CHARS || t === lastSent.current) return
    setPending(true)
    const timer = window.setTimeout(() => send(transcript), newFinal ? FINAL_DELAY_MS : debounceMs)
    return () => window.clearTimeout(timer)
  }, [transcript, finalCount, debounceMs, send])

  const runNow = useCallback(() => {
    lastSent.current = null
    send(latest.current)
  }, [send])

  const reset = useCallback(() => {
    gen.current += 1
    inFlight.current?.abort()
    inFlight.current = null
    queued.current = null
    lastSent.current = null
    prevFinalCount.current = 0
    setData(null)
    setError(null)
    setLoading(false)
    setPending(false)
    setUpdatedAt(null)
  }, [])

  useEffect(
    () => () => {
      gen.current += 1
      inFlight.current?.abort()
    },
    [],
  )

  return { data, error, loading, pending, updatedAt, runNow, reset }
}
