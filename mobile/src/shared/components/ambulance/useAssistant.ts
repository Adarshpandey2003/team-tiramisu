// GENERATED COPY of team-tiramisu/frontend/src/components/ambulance/useAssistant.ts by scripts/sync-shared.mjs — do not edit here.
// Edit it in team-tiramisu/frontend, then run `npm run sync-shared`.
import { useEffect, useRef, useState } from 'react'
import { askAssistant } from '../../api/client'
import type { AssistantReply, AssistantTurn, VitalSigns } from '../../api/types'
import { errorText } from './InlineError'

export interface Turn extends AssistantTurn {
  id: number
  /** Epoch ms. */
  at: number
  /** Assistant turns: follow-up questions to tap. */
  suggestions?: string[]
}

/**
 * The crew's conversation with the case assistant (POST /api/cases/{id}/assistant). Each question goes with the whole
 * conversation and the tablet's vitals. Memory only, never stored or logged: call it in a component keyed by case id,
 * so a new patient starts a new conversation.
 */
export function useAssistant(caseId: string, vitals: VitalSigns) {
  const [turns, setTurns] = useState<Turn[]>([])
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [answeredBy, setAnsweredBy] = useState<Pick<AssistantReply, 'provider' | 'model' | 'is_local'> | null>(null)
  const nextId = useRef(0)
  const inFlight = useRef<AbortController | null>(null)
  useEffect(() => () => inFlight.current?.abort(), [])

  const send = async (convo: Turn[]) => {
    inFlight.current?.abort()
    const ctrl = (inFlight.current = new AbortController())
    setPending(true)
    setError(null)
    try {
      const r = await askAssistant(caseId, { messages: convo.map(({ role, content }) => ({ role, content })), vitals }, ctrl.signal)
      setTurns([...convo, { id: nextId.current++, role: 'assistant', content: r.reply, at: Date.now(), suggestions: r.suggestions }])
      setAnsweredBy({ provider: r.provider, model: r.model, is_local: r.is_local })
    } catch (err) {
      if (!ctrl.signal.aborted) setError(errorText(err))
    } finally {
      if (inFlight.current === ctrl) {
        inFlight.current = null
        setPending(false)
      }
    }
  }

  return {
    turns,
    pending,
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
    },
  }
}
