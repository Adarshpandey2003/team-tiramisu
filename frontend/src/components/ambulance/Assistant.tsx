import { Button } from '@astryxdesign/core/Button'
import {
  ChatComposer,
  ChatComposerInput,
  ChatDictationButton,
  ChatLayout,
  ChatMessage,
  ChatMessageBubble,
  ChatMessageList,
  ChatMessageMetadata,
  ChatSystemMessage,
  useChatDictation,
  type ChatComposerInputHandle,
} from '@astryxdesign/core/Chat'
import { Icon } from '@astryxdesign/core/Icon'
import { Markdown } from '@astryxdesign/core/Markdown'
import { Text } from '@astryxdesign/core/Text'
import { Tooltip } from '@astryxdesign/core/Tooltip'
import { BotMessageSquare, ChevronRight, Clock, Gauge, HeartPulse, Hospital, Megaphone, TriangleAlert, X } from 'lucide-react'
import { useEffect, useRef, useState, type RefObject } from 'react'
import type { Case, VitalSigns } from '../../api/types'
import { useHospitalMap } from '../../hooks/useHospitals'
import { useNow } from '../../hooks/useNow'
import { cx, fmtMinutes, fmtTime, toMs } from '../../lib/format'
import { ModelBadge } from '../ModelBadge'
import { useAssistant } from './useAssistant'

/** The questions a crew asks first on scene, in that order. Four fit above the composer in a 1536×733 window. */
const STARTERS = [
  { icon: Clock, text: 'Is thrombolysis still possible?' },
  { icon: Hospital, text: 'Why this hospital?' },
  { icon: Megaphone, text: 'What should I tell the hospital?' },
  { icon: HeartPulse, text: 'Which blood pressure is too high for lysis?' },
]

/** The launcher's icon on its tile: the same mark heads the panel and every answer. */
function Mark({ size }: { size: 'sm' | 'md' }) {
  return (
    <span aria-hidden className={cx('flex shrink-0 items-center justify-center bg-accent-bg text-on-accent', size === 'md' ? 'size-10 rounded-xl' : 'size-7 rounded-lg')}>
      <Icon icon={BotMessageSquare} size={size} color="inherit" />
    </span>
  )
}

/**
 * The round button at the right end of the crew's action bar: it opens the case assistant, which unfolds from it,
 * and closes it again (its icon turns into a cross while the panel is open).
 */
export function AssistantButton({ buttonRef, panelId, isOpen, onToggle }: { buttonRef: RefObject<HTMLButtonElement | null>; panelId: string; isOpen: boolean; onToggle: () => void }) {
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={isOpen ? 'Close the case assistant' : 'Open the case assistant'}
        aria-expanded={isOpen}
        aria-controls={panelId}
        data-open={isOpen}
        onClick={onToggle}
        className="tib-assistant-launcher relative flex size-14 shrink-0 cursor-pointer items-center justify-center rounded-full bg-accent-bg text-on-accent hover:bg-accent-bg/85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <span aria-hidden data-icon="open" className="tib-launcher-icon">
          <Icon icon={BotMessageSquare} size="lg" color="inherit" />
        </span>
        <span aria-hidden data-icon="close" className="tib-launcher-icon">
          <Icon icon={X} size="lg" color="inherit" />
        </span>
      </button>
      {!isOpen && <Tooltip anchorRef={buttonRef} content="Case assistant" placement="above" />}
    </>
  )
}

/**
 * The crew's case assistant: a side panel over the map and the case (full width on a phone), opened by AssistantButton.
 * It answers about this case and the stroke protocol, spoken or typed, and explains the routing without deciding it.
 * Key it by case id, so each patient starts a new conversation.
 */
export function AssistantPanel({ id, c, vitals, isOpen, onClose }: { id: string; c: Case; vitals: VitalSigns; isOpen: boolean; onClose: () => void }) {
  const a = useAssistant(c.id, vitals)
  const title = useRef<HTMLHeadingElement>(null)
  const input = useRef<ChatComposerInputHandle>(null)
  const [micIssue, setMicIssue] = useState<string | null>(null)
  const dictation = useChatDictation({
    inputRef: input,
    onStart: () => setMicIssue(null),
    onError: (e) =>
      setMicIssue(e.error === 'not-allowed' || e.error === 'service-not-allowed' ? 'The microphone is blocked. Allow it in the browser, or type.' : 'Nothing was heard. Try again, or type.'),
  })
  // Focus goes to the panel's title, not the text box: on a tablet the keyboard would cover the answers.
  useEffect(() => {
    if (isOpen) title.current?.focus()
  }, [isOpen])
  // However the panel closes (its cross, Escape or the button), the microphone stops listening.
  const { abort } = dictation
  useEffect(() => {
    if (!isOpen) abort()
  }, [isOpen, abort])

  const last = a.turns.at(-1)
  const followUps = !a.pending && !a.error && last?.role === 'assistant' ? (last.suggestions ?? []) : []
  const rows = [
    ...a.turns.map((t) =>
      t.role === 'user' ? (
        <ChatMessage key={t.id} sender="user">
          <ChatMessageBubble>{t.content}</ChatMessageBubble>
        </ChatMessage>
      ) : (
        <ChatMessage
          key={t.id}
          sender="assistant"
          avatar={<Mark size="sm" />}
          metadata={
            <>
              <ChatMessageMetadata timestamp={fmtTime(t.at)} />
              {/* Under the answer they follow: they scroll with it, so they never sit over its text. */}
              {t === last && followUps.length > 0 && (
                <div role="group" aria-label="Suggested follow-up questions" className="mt-3 flex flex-wrap gap-2">
                  {followUps.map((q) => (
                    <Button key={q} label={q} onClick={() => a.ask(q)} />
                  ))}
                </div>
              )}
            </>
          }
        >
          <ChatMessageBubble variant="ghost" width="100%">
            <Markdown density="compact">{t.content}</Markdown>
          </ChatMessageBubble>
        </ChatMessage>
      ),
    ),
    ...(a.pending ? [<Thinking key="thinking" />] : []),
    ...(a.error
      ? [
          <ChatSystemMessage key="error" icon={<Icon icon={TriangleAlert} size="sm" color="error" />}>
            <span className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
              <Text type="supporting">No answer: {a.error}</Text>
              <Button size="sm" label="Try again" onClick={a.retry} />
            </span>
          </ChatSystemMessage>,
        ]
      : []),
  ]

  return (
    <aside
      id={id}
      aria-labelledby={`${id}-title`}
      inert={!isOpen}
      data-open={isOpen}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          onClose()
        }
      }}
      className="tib-assistant absolute inset-y-0 right-0 z-30 flex w-full flex-col border-l border-border bg-surface shadow-2xl sm:w-105"
    >
      <header className="flex items-center gap-3 px-5 py-3">
        <Mark size="md" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 ref={title} id={`${id}-title`} tabIndex={-1} className="outline-none">
            <Text type="large" weight="semibold">
              Case assistant
            </Text>
          </h2>
          <ModelBadge health={a.answeredBy ?? undefined} />
        </span>
        <Button variant="ghost" isIconOnly icon={<Icon icon={X} />} label="Close the assistant" onClick={onClose} />
      </header>
      <CaseFacts c={c} vitals={vitals} />

      {/* The kit's chat shell: it scrolls the newest answer into view and docks the composer. */}
      <ChatLayout
        density="compact"
        className="min-h-0 flex-1"
        emptyState={<Welcome onAsk={a.ask} />}
        // Answers are short: the newest stays in view without the button, and its row would cost the panel 44 px.
        scrollButton={null}
        composer={
          <div className="flex flex-col gap-2">
            <ChatComposer
              density="compact"
              elevation="none"
              onSubmit={a.ask}
              isStopShown={a.pending}
              onStop={a.stop}
              input={<ChatComposerInput handleRef={input} label="Question for the assistant" placeholder={dictation.isListening ? 'Listening…' : 'Ask about this case'} />}
              sendActions={<ChatDictationButton dictation={dictation} label={dictation.isListening ? 'Stop listening' : 'Speak your question'} />}
              status={micIssue ? { type: 'warning', message: micIssue } : undefined}
            />
            <Text type="supporting" color="secondary" className="text-center">
              Explains, never decides. Follow your protocol.
            </Text>
          </div>
        }
      >
        {rows.length > 0 && <ChatMessageList isStreaming={a.pending}>{rows}</ChatMessageList>}
      </ChatLayout>
    </aside>
  )
}

/** What the answers rest on, read from the case and the tablet, so the crew can check them. */
function CaseFacts({ c, vitals }: { c: Case; vitals: VitalSigns }) {
  const now = useNow(30_000)
  const hmap = useHospitalMap()
  const lkw = c.lkw_iso ? toMs(c.lkw_iso) : NaN
  // Where the crew is heading, as on the map: the pre-alerted hospital, else the current recommendation.
  const target = c.prealert_hospital_id ?? c.target_hospital_id ?? c.decision?.recommended_hospital_id
  const taken = Object.values(vitals).filter((v) => v !== undefined).length
  const facts = [
    { icon: Clock, label: 'Last known well', value: Number.isFinite(lkw) ? `${fmtMinutes((now - lkw) / 60000)} ago` : 'Unknown' },
    { icon: Gauge, label: 'RACE', value: c.race_score === null ? 'Not scored' : `${c.race_score} of 9` },
    { icon: Hospital, label: 'Hospital', value: target ? (hmap[target]?.name ?? target) : 'Not chosen yet' },
    { icon: HeartPulse, label: 'Vitals', value: taken ? `${taken} of 4 taken` : 'None yet' },
  ]
  return (
    <dl aria-label="What the assistant knows" className="grid grid-cols-2 gap-x-4 gap-y-2 border-y border-border bg-muted px-5 py-2.5">
      {facts.map((f) => (
        <div key={f.label} className="flex min-w-0 flex-col">
          <dt className="flex items-center gap-1.5 text-secondary">
            <Icon icon={f.icon} size="xsm" color="inherit" />
            <Text type="supporting" color="inherit">
              {f.label}
            </Text>
          </dt>
          <dd className="truncate" title={f.value}>
            <Text type="supporting" weight="semibold" hasTabularNumbers>
              {f.value}
            </Text>
          </dd>
        </div>
      ))}
    </dl>
  )
}

function Welcome({ onAsk }: { onAsk: (q: string) => void }) {
  return (
    <div className="flex w-full flex-col gap-2 px-4">
      <Text weight="semibold">Ask about this patient</Text>
      <ul aria-label="Suggested questions" className="tib-starters flex flex-col gap-1.5">
        {STARTERS.map((s) => (
          <li key={s.text}>
            <button
              type="button"
              onClick={() => onAsk(s.text)}
              className="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-lg border border-border-strong bg-surface px-4 py-2 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <Icon icon={s.icon} size="sm" color="secondary" />
              <Text weight="medium" className="min-w-0 flex-1">
                {s.text}
              </Text>
              <Icon icon={ChevronRight} size="sm" color="secondary" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** While the answer is on its way: three dots breathing in turn (see .tib-thinking). */
function Thinking() {
  return (
    <ChatMessage sender="assistant" avatar={<Mark size="sm" />}>
      <ChatMessageBubble variant="ghost">
        <span role="status" className="flex items-center gap-2">
          <span aria-hidden className="tib-thinking flex items-center gap-1">
            <span className="size-1.5 rounded-full bg-secondary" />
            <span className="size-1.5 rounded-full bg-secondary" />
            <span className="size-1.5 rounded-full bg-secondary" />
          </span>
          <Text type="supporting" color="secondary">
            Reading the case
          </Text>
        </span>
      </ChatMessageBubble>
    </ChatMessage>
  )
}
