import { useEffect, useRef, type ReactNode } from 'react'
import type { TranscriptSegment } from '../../hooks/useSpeech'
import { cx } from '../../lib/format'
import { SPEAKER_LABEL_DE, type Speaker } from '../../stt'
import { EmptyState } from '../EmptyState'

export interface Highlight {
  text: string
  tone: 'primary' | 'critical'
}

export interface TranscriptViewProps {
  segments: TranscriptSegment[]
  interim: { text: string; speaker?: Speaker; atMs: number } | null
  /** Phrases the model extracted (age, LKW, location): marked inside the transcript. */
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

/** Returns a function that wraps every highlight phrase in `text` with a coloured <mark>. */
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
            'rounded-sm px-0.5',
            toneOf(p) === 'critical' ? 'bg-critical-tint text-critical' : 'bg-primary-tint text-primary',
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

function SpeakerLabel({ speaker }: { speaker?: Speaker }) {
  if (!speaker) return null
  return (
    <span className={cx('font-semibold', speaker === 'caller' ? 'text-primary' : 'text-ink')}>
      {SPEAKER_LABEL_DE[speaker]}:{' '}
    </span>
  )
}

/** Live call transcript: final segments with call-time offsets, the current interim hypothesis in grey italics. */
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
      <div className={cx('p-4', className)}>
        <EmptyState
          icon="☎"
          title={emptyTitle ?? 'No call yet'}
          hint={emptyHint ?? 'Start the microphone or a scripted replay. The transcript appears here live.'}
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
      className={cx('overflow-y-auto px-4 py-3', className)}
      aria-live="polite"
      aria-label="Call transcript"
    >
      <ol className="space-y-3">
        {segments.map((s) => (
          <li key={s.id} className="flex gap-3 leading-relaxed">
            <span className="num w-10 shrink-0 pt-0.5 text-xs text-ink-muted">{fmtOffset(s.atMs)}</span>
            <p className="min-w-0 text-[15px] text-ink">
              <SpeakerLabel speaker={s.speaker} />
              {highlight(s.text)}
            </p>
          </li>
        ))}
        {interim && (
          <li className="flex gap-3 leading-relaxed">
            <span className="num w-10 shrink-0 pt-0.5 text-xs text-ink-muted">{fmtOffset(interim.atMs)}</span>
            <p className="min-w-0 text-[15px] italic text-ink-muted">
              <SpeakerLabel speaker={interim.speaker} />
              {interim.text}…
            </p>
          </li>
        )}
      </ol>
    </div>
  )
}
