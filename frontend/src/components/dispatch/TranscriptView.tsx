import { Text } from '@astryxdesign/core/Text'
import { Phone } from '@lucasmarkes/hairline/react'
import { useEffect, useRef, type ReactNode } from 'react'
import type { TranscriptSegment } from '../../hooks/useSpeech'
import { cx } from '../../lib/format'
import { SPEAKER_LABEL_DE, type Speaker } from '../../stt'
import { FigureState } from '../ui/Pane'

export interface Highlight {
  text: string
  tone: 'primary' | 'critical'
}

export interface TranscriptViewProps {
  segments: TranscriptSegment[]
  interim: { text: string; speaker?: Speaker; atMs: number } | null
  /** Phrases the model extracted (age, last known well, location): marked like a highlighter pen. */
  highlights?: Highlight[]
  emptyTitle?: string
  emptyHint?: string
  className?: string
}

const fmtOffset = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Returns a function that wraps every highlight phrase in `text` with a <mark>. */
function makeHighlighter(highlights: Highlight[] | undefined): (text: string) => ReactNode {
  const terms = (highlights ?? [])
    .map((h) => ({ ...h, text: h.text.trim() }))
    .filter((h) => h.text.length >= 2)
    .sort((a, b) => b.text.length - a.text.length)
  if (!terms.length) return (text: string): ReactNode => text
  const re = new RegExp(`(?<![\\wäöüß])(${terms.map((t) => escapeRe(t.text)).join('|')})(?![\\wäöüß])`, 'gi')
  const toneOf = (m: string) => terms.find((t) => t.text.toLowerCase() === m.toLowerCase())?.tone ?? 'primary'
  return (text: string): ReactNode => {
    const parts = text.split(re)
    if (parts.length === 1) return text
    return parts.map((p, i) =>
      i % 2 === 1 ? (
        <mark
          key={i}
          className={cx(
            'rounded-xs bg-warning-muted px-0.5 text-on-warning-muted',
            toneOf(p) === 'critical' && 'font-medium underline decoration-1 underline-offset-2',
          )}
        >
          {p}
        </mark>
      ) : (
        p
      ),
    )
  }
}

function Line({ atMs, speaker, interim, children }: { atMs: number; speaker?: Speaker; interim?: boolean; children: ReactNode }) {
  return (
    <li className="grid grid-cols-[3rem_minmax(0,1fr)] gap-3">
      <Text type="supporting" color="secondary" hasTabularNumbers>
        {fmtOffset(atMs)}
      </Text>
      <p lang="de" className={cx('leading-relaxed', interim ? 'text-secondary italic' : 'text-primary')}>
        {speaker && (
          <span className={cx('font-semibold', speaker === 'caller' ? 'text-primary' : 'text-secondary')}>
            {SPEAKER_LABEL_DE[speaker]}:{' '}
          </span>
        )}
        {children}
      </p>
    </li>
  )
}

/** Live call transcript: final lines with call-time offsets, the current guess in grey italics. */
export function TranscriptView({ segments, interim, highlights, emptyTitle, emptyHint, className }: TranscriptViewProps) {
  const highlight = makeHighlighter(highlights)
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true)

  // Follow the live text unless the user scrolled up to re-read something.
  useEffect(() => {
    const el = scroller.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [segments.length, interim?.text])

  if (!segments.length && !interim) {
    return (
      <div className={cx('flex items-center justify-center p-6', className)}>
        <FigureState
          figure={Phone}
          title={emptyTitle ?? 'Waiting for a call'}
          description={emptyHint ?? 'Start the microphone or a demo call. The words appear here as they are spoken.'}
        />
      </div>
    )
  }

  return (
    <div
      ref={scroller}
      onScroll={(e) => {
        const el = e.currentTarget
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
      }}
      className={cx('overflow-y-auto px-5 py-4', className)}
      role="log"
      aria-live="polite"
      aria-label="Call transcript"
    >
      <ol className="flex flex-col gap-3">
        {segments.map((s) => (
          <Line key={s.id} atMs={s.atMs} speaker={s.speaker}>
            {highlight(s.text)}
          </Line>
        ))}
        {interim && (
          <Line atMs={interim.atMs} speaker={interim.speaker} interim>
            {interim.text}…
          </Line>
        )}
      </ol>
    </div>
  )
}
