// The on-device assistant prompt and reply parsing: a port of backend/app/assistant/service.py (build_messages,
// _cap, _suggestions) and app/llm/openai_compat.py (parse_json_text). The facts and the prompt text come from the
// backend (POST /api/cases/{id}/assistant/context); nothing clinical is computed here.
import type { AssistantContext } from '../api/assistantContext'
import type { AssistantTurn } from '../shared/api/types'

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

/** Facts that change every minute (clock, windows) or with the crew's input go last, so llama.cpp can reuse the
 * cached prompt prefix (system prompt + stable facts) for the next question instead of re-reading everything. */
const VOLATILE_LAST = ['prealert', 'vitals', 'last_known_well', 'windows_by_the_clock', 'now_local']

export function orderFacts(facts: Record<string, unknown>): Record<string, unknown> {
  const keys = Object.keys(facts)
  const stable = keys.filter((k) => !VOLATILE_LAST.includes(k))
  const volatile = VOLATILE_LAST.filter((k) => k in facts)
  return Object.fromEntries([...stable, ...volatile].map((k) => [k, facts[k]]))
}

/**
 * (system, user) as the backend builds them: the same system prompt, template, facts and last turns (each capped).
 * Two on-device differences, both to cut the phone's prompt-processing time: the facts JSON is compact (the backend
 * indents it; same content, ~25 % fewer tokens) and volatile facts are moved last (see VOLATILE_LAST).
 */
export function buildMessages(ctx: AssistantContext, turns: AssistantTurn[]): ChatMessage[] {
  const recent = turns.slice(-ctx.context_turns).map((t) => ({ role: t.role, content: t.content.trim().slice(0, ctx.context_turn_chars) }))
  const facts = JSON.stringify(orderFacts(ctx.facts))
  const convo = JSON.stringify(recent, null, 1)
  // split/join, not replace(): a `$` in the facts must stay literal
  const user = ctx.user_template.split('{{facts}}').join(facts).split('{{conversation}}').join(convo)
  return [
    { role: 'system', content: ctx.system_prompt },
    { role: 'user', content: user },
  ]
}

/** JSON schema for grammar-constrained sampling (llama.cpp turns it into a GBNF grammar). */
export const REPLY_SCHEMA = {
  type: 'object',
  properties: {
    reply: { type: 'string', minLength: 1 },
    suggestions: { type: 'array', items: { type: 'string' }, maxItems: 3 },
  },
  required: ['reply', 'suggestions'],
} as const

const FENCE = /^```(?:json)?\s*([\s\S]*?)\s*```$/i

/** parse_json_text: tolerate ```json fences and prose around one object. Throws on no/invalid JSON. */
export function parseJsonText(text: string | null | undefined): unknown {
  if (!text || !text.trim()) throw new Error('empty answer (no JSON)')
  let s = text.trim()
  const m = FENCE.exec(s)
  if (m) s = m[1].trim()
  try {
    return JSON.parse(s)
  } catch {
    const start = s.indexOf('{')
    const end = s.lastIndexOf('}')
    if (start !== -1 && end > start) return JSON.parse(s.slice(start, end + 1))
    throw new Error('no JSON object found')
  }
}

/** _cap: cut at a line/word boundary and add an ellipsis. */
export function cap(text: string, limit: number): string {
  const t = text.trim()
  if (t.length <= limit) return t
  let cut = t.slice(0, limit - 1)
  const at = Math.max(cut.lastIndexOf('\n'), cut.lastIndexOf(' '))
  if (at > 0) cut = cut.slice(0, at)
  return `${cut.trimEnd()}…`
}

/** _suggestions: short, deduplicated, not already asked; else the seed questions not asked yet. */
export function cleanSuggestions(raw: unknown, turns: AssistantTurn[], ctx: AssistantContext): string[] {
  const asked = new Set(turns.filter((t) => t.role === 'user').map((t) => t.content.trim().toLowerCase()))
  const out: string[] = []
  for (const r of Array.isArray(raw) ? raw : []) {
    const s = String(r).split(/\s+/).join(' ').trim()
    if (s && s.length <= ctx.max_suggestion_chars && !asked.has(s.toLowerCase()) && !out.some((o) => o.toLowerCase() === s.toLowerCase())) out.push(s)
  }
  const kept = out.slice(0, ctx.max_suggestions)
  return kept.length ? kept : ctx.suggestions_seed.filter((s) => !asked.has(s.toLowerCase())).slice(0, 2)
}

/** The model's `{reply, suggestions}` -> validated reply. Throws if it is not usable (the caller retries/falls back). */
export function parseReply(text: string, turns: AssistantTurn[], ctx: AssistantContext): { reply: string; suggestions: string[] } {
  const data = parseJsonText(text) as { reply?: unknown; suggestions?: unknown } | null
  const reply = typeof data?.reply === 'string' ? cap(data.reply, ctx.max_reply_chars) : ''
  if (!reply) throw new Error('empty reply')
  return { reply, suggestions: cleanSuggestions(data?.suggestions, turns, ctx) }
}
