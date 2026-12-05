// The crew's conversation with the case assistant, on-device first. Same shape and behaviour as the web's
// useAssistant (src/shared/components/ambulance/useAssistant.ts, verbatim copy), plus:
//   1. facts + prompt from POST /api/cases/{id}/assistant/context (deterministic, computed by the backend)
//   2. MedGemma runs on the phone (llama.rn) and its {reply, suggestions} JSON is parsed like the backend does
//   3. model not loaded / invalid output twice / error -> POST /api/cases/{id}/assistant (backend LLM or rules)
// If the backend is unreachable, the last facts fetched in this session are reused for the on-device answer.
// Memory only: the chat is never stored or logged. Call it in a component keyed by case id.
import { useEffect, useRef, useState } from 'react'
import { getAssistantContext, type AssistantContext } from '../api/assistantContext'
import { useLlm } from '../llm/LlmProvider'
import { buildMessages, parseReply } from '../llm/prompt'
import { askAssistant } from '../shared/api/client'
import type { VitalSigns } from '../shared/api/types'
import { errorText } from '../shared/components/ambulance/InlineError'
import type { Turn } from '../shared/components/ambulance/useAssistant'

export type { Turn }

export type AnswerSource = 'device' | 'backend' | 'rules'

export interface AnsweredBy {
  source: AnswerSource
  model: string
  /** Backend answers: whether the backend's LLM is local. */
  is_local: boolean
  /** On-device answers built on facts fetched earlier because the backend was unreachable. */
  staleFactsAt?: number
  /** Why the phone's model did not answer (shown under backend answers). */
  fallbackReason?: string
  ms?: number
}

export interface CrewTurn extends Turn {
  by?: AnsweredBy
}

export function useCrewAssistant(caseId: string, vitals: VitalSigns) {
  const llm = useLlm()
  const [turns, setTurns] = useState<CrewTurn[]>([])
  const [pending, setPending] = useState(false)
  const [tokens, setTokens] = useState(0)
  const [phase, setPhase] = useState<'facts' | 'device' | 'backend' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [answeredBy, setAnsweredBy] = useState<AnsweredBy | null>(null)
  const nextId = useRef(0)
  const inFlight = useRef<AbortController | null>(null)
  const lastContext = useRef<{ ctx: AssistantContext; at: number } | null>(null)
  useEffect(() => () => inFlight.current?.abort(), [])

  const onDevice = async (convo: CrewTurn[], signal: AbortSignal): Promise<{ reply: string; suggestions: string[]; by: AnsweredBy }> => {
    setPhase('facts')
    let ctx: AssistantContext
    let staleFactsAt: number | undefined
    try {
      ctx = await getAssistantContext(caseId, vitals, signal)
      lastContext.current = { ctx, at: Date.now() }
    } catch (err) {
      if (signal.aborted || !lastContext.current) throw err
      ctx = lastContext.current.ctx
      staleFactsAt = lastContext.current.at
    }
    const plain = convo.map(({ role, content }) => ({ role, content }))
    const messages = buildMessages(ctx, plain)
    setPhase('device')
    const t0 = Date.now()
    let lastErr: unknown
    for (let attempt = 1; attempt <= 2; attempt++) {
      setTokens(0)
      try {
        const text = await llm.generate(messages, { signal, onToken: setTokens })
        const out = parseReply(text, plain, ctx)
        return { ...out, by: { source: 'device', model: llm.name, is_local: true, staleFactsAt, ms: Date.now() - t0 } }
      } catch (err) {
        if (signal.aborted) throw err
        lastErr = err
      }
    }
    throw lastErr
  }

  const send = async (convo: CrewTurn[]) => {
    inFlight.current?.abort()
    const ctrl = (inFlight.current = new AbortController())
    setPending(true)
    setError(null)
    const add = (reply: string, suggestions: string[], by: AnsweredBy) => {
      setTurns([...convo, { id: nextId.current++, role: 'assistant', content: reply, at: Date.now(), suggestions, by }])
      setAnsweredBy(by)
    }
    try {
      let fallbackReason: string | undefined
      if (llm.status === 'ready') {
        try {
          const r = await onDevice(convo, ctrl.signal)
          add(r.reply, r.suggestions, r.by)
          return
        } catch (err) {
          if (ctrl.signal.aborted) return
          fallbackReason = `On-device model failed (${errorText(err)}); the backend answered.`
        }
      } else {
        fallbackReason =
          llm.status === 'unsupported'
            ? 'The on-device model needs the dev build (Expo Go has no llama.cpp).'
            : llm.status === 'loading'
              ? 'MedGemma is still loading on this phone.'
              : 'MedGemma is not loaded on this phone.'
      }
      setPhase('backend')
      const t0 = Date.now()
      const r = await askAssistant(caseId, { messages: convo.map(({ role, content }) => ({ role, content })), vitals }, ctrl.signal)
      add(r.reply, r.suggestions, { source: r.provider === 'rules' ? 'rules' : 'backend', model: r.model, is_local: r.is_local, fallbackReason, ms: Date.now() - t0 })
    } catch (err) {
      if (!ctrl.signal.aborted) setError(errorText(err))
    } finally {
      if (inFlight.current === ctrl) {
        inFlight.current = null
        setPending(false)
        setPhase(null)
      }
    }
  }

  return {
    turns,
    pending,
    phase,
    tokens,
    error,
    answeredBy,
    ask: (text: string) => {
      const q = text.trim()
      if (!q || pending) return
      const convo = [...turns, { id: nextId.current++, role: 'user' as const, content: q, at: Date.now() }]
      setTurns(convo)
      void send(convo)
    },
    /** After an error the unanswered question is still the last turn: send the same conversation again. */
    retry: () => void send(turns),
    stop: () => {
      inFlight.current?.abort()
      inFlight.current = null
      setPending(false)
      setPhase(null)
    },
  }
}

export type CrewAssistant = ReturnType<typeof useCrewAssistant>
