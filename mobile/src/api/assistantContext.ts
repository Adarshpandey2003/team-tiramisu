// GET/POST /api/cases/{id}/assistant/context — added for this app (see team-tiramisu/docs/api-contract.md).
// Not in the web client (src/shared/api/client.ts is a verbatim copy), so it lives here, on the same request().
import { request } from '../shared/api/client'
import type { VitalSigns } from '../shared/api/types'

/** Mirrors backend/app/assistant/models.py AssistantContext. */
export interface AssistantContext {
  prompt_version: string
  system_prompt: string
  /** Contains `{{facts}}` and `{{conversation}}`. */
  user_template: string
  /** Minimised deterministic facts (no address, callback number, coordinates, exact age). */
  facts: Record<string, unknown>
  suggestions_seed: string[]
  context_turns: number
  context_turn_chars: number
  max_reply_chars: number
  max_suggestions: number
  max_suggestion_chars: number
}

/** Vitals go in the POST body, never in the URL (they would end up in access logs). */
export const getAssistantContext = (caseId: string, vitals: VitalSigns, signal?: AbortSignal) =>
  request<AssistantContext>('POST', `/api/cases/${encodeURIComponent(caseId)}/assistant/context`, { body: { vitals }, signal })
