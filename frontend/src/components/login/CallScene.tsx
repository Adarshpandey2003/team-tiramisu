// Call desk scene: a 112 call as it happens. The voice scrolls past, the transcript fills in word by word, and the
// stroke signs light up as the caller names them, until the nearest ambulance is on its way.
// The call is the Salzwedel demo call (src/stt/scripts/01-salzwedel-lvo.json), shortened and in English.
import { Icon } from '@astryxdesign/core/Icon'
import { StatusDot } from '@astryxdesign/core/StatusDot'
import { Text } from '@astryxdesign/core/Text'
import { Ambulance } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { seeded } from './neurons'
import { cue, reducedMotion, storyboard } from './motion'

type Sign = 'face' | 'arm' | 'speech' | 'onset' | 'place'
type Who = 'Caller' | 'Dispatcher'

const SCRIPT: { who: Who; text: string; signs?: Record<string, Sign> }[] = [
  { who: 'Dispatcher', text: '112, fire and rescue. Where are you?' },
  { who: 'Caller', text: 'Altperverstraße 14 in Salzwedel. My father is not right.', signs: { Altperverstraße: 'place' } },
  { who: 'Dispatcher', text: 'What do you see?' },
  { who: 'Caller', text: 'He can’t find his words, his face droops and his right arm falls.', signs: { words: 'speech', face: 'face', arm: 'arm' } },
  { who: 'Dispatcher', text: 'Since when?' },
  { who: 'Caller', text: 'Forty minutes ago, at the coffee table.', signs: { Forty: 'onset' } },
  { who: 'Dispatcher', text: 'The ambulance is on its way.' },
]

const CHIPS: { sign: Sign; label: string; heard: string }[] = [
  { sign: 'face', label: 'Face', heard: 'Face droops' },
  { sign: 'arm', label: 'Arm', heard: 'Arm falls' },
  { sign: 'speech', label: 'Speech', heard: 'Can’t find words' },
  { sign: 'onset', label: 'Onset', heard: 'Onset 40 min ago' },
  { sign: 'place', label: 'Address', heard: 'Altperverstraße 14' },
]

const WORD_MS = 300
const TURN_MS = 550
const LEAD_MS = 800
const bare = (w: string) => w.replace(/[^\p{L}\d]/gu, '')

let clock = LEAD_MS
const LINES = SCRIPT.map((line) => {
  const words = line.text.split(' ')
  const start = clock
  clock += words.length * WORD_MS + TURN_MS
  return { ...line, words, start, end: start + words.length * WORD_MS }
})
const PERIOD = clock + 3400
/** The unit is alarmed as the dispatcher says so. */
const SENT_AT = LINES[LINES.length - 1].start
/** When each sign is first heard: the moment its word appears. */
const HEARD = Object.fromEntries(
  LINES.flatMap((l) =>
    l.words.flatMap((w, i) => {
      const sign = l.signs?.[bare(w)]
      return sign ? [[sign, l.start + i * WORD_MS] as const] : []
    }),
  ),
) as Record<Sign, number>

const BAR_MS = 70
const PX_PER_MS = 0.1
const WAVE_H = 112

/** Speech-like bars, one per BAR_MS: a swell per word, the caller louder than the dispatcher. */
function waveform(): Record<Who, string> {
  const rand = seeded(112)
  const out: Record<Who, string> = { Caller: '', Dispatcher: '' }
  for (const l of LINES) {
    const loud = l.who === 'Caller' ? 1 : 0.65
    const peaks = l.words.map(() => 0.45 + rand() * 0.55)
    for (let at = l.start; at < l.end; at += BAR_MS) {
      const u = ((at - l.start) % WORD_MS) / WORD_MS
      const amp = 0.06 + loud * peaks[Math.floor((at - l.start) / WORD_MS)] * Math.sin(Math.PI * u) ** 0.7 * (0.7 + rand() * 0.3)
      const h = Math.max(2, (amp * WAVE_H) / 2)
      out[l.who] += `M${Math.round(at * PX_PER_MS)} ${WAVE_H / 2 - h}V${WAVE_H / 2 + h}`
    }
  }
  return out
}

const WAVE = waveform()

const mmss = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

export function CallScene() {
  const ref = useRef<HTMLDivElement>(null)
  const [t, setT] = useState(() => (reducedMotion() ? PERIOD - 1500 : 0))

  useEffect(
    () =>
      storyboard(ref.current, (root) => {
        cue(root, PERIOD, [[0, { opacity: 0 }], [500, { opacity: 1 }], [PERIOD - 500, { opacity: 1 }], [PERIOD, { opacity: 0 }]])
        root.querySelector('[data-wave]')!.animate([{ transform: 'translateX(0)' }, { transform: `translateX(${-PERIOD * PX_PER_MS}px)` }], {
          duration: PERIOD,
          iterations: Infinity,
        })
        const start = performance.now()
        const id = window.setInterval(() => setT((performance.now() - start) % PERIOD), 100)
        return () => window.clearInterval(id)
      }),
    [],
  )

  const shown = LINES.filter((l) => l.start <= t).slice(-2)
  return (
    <div ref={ref} className="flex size-full flex-col justify-center gap-7 px-12" aria-hidden>
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-2">
          <StatusDot variant="error" isPulsing label="Live call" />
          <Text type="supporting" weight="medium" hasTabularNumbers>
            Live call {mmss(t - LEAD_MS)}
          </Text>
        </span>
        <Text type="code" size="sm" color="secondary">
          112
        </Text>
      </div>

      <div className="relative overflow-hidden mask-l-from-60%" style={{ height: WAVE_H }}>
        <svg
          data-wave
          width={PERIOD * PX_PER_MS}
          height={WAVE_H}
          className="absolute top-0 left-full text-primary"
          style={{ transform: `translateX(${-t * PX_PER_MS}px)` }}
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
        >
          <path d={`M0 ${WAVE_H / 2}H${PERIOD * PX_PER_MS}`} strokeWidth={1} opacity={0.2} />
          <path d={WAVE.Dispatcher} strokeWidth={3.2} opacity={0.35} />
          <path d={WAVE.Caller} strokeWidth={3.2} opacity={0.85} />
        </svg>
      </div>

      <div className="flex h-36 flex-col justify-end gap-3 overflow-hidden">
        {shown.map((l, i) => (
          <div key={l.start} className={`flex flex-col gap-1 transition-opacity duration-300 ${i < shown.length - 1 ? 'opacity-45' : ''}`}>
            <Text type="supporting" color="secondary">
              {l.who}
            </Text>
            <Text as="p" type="large">
              {l.words.map((w, k) => {
                // Underline the sign word itself, not the comma or space after it.
                const [, word, tail] = w.match(/^(.*?)([.,?!]*)$/)!
                return (
                  <span key={k} className={`transition-opacity duration-200 ${l.start + k * WORD_MS <= t ? '' : 'opacity-0'}`}>
                    {l.signs?.[bare(w)] ? <span className="font-semibold underline decoration-2 underline-offset-4">{word}</span> : word}
                    {tail}{' '}
                  </span>
                )
              })}
            </Text>
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap gap-2">
          {CHIPS.map((c) => {
            const lit = HEARD[c.sign] <= t
            return (
              <span
                key={c.sign}
                className={`inline-flex rounded-full border px-3 py-1 transition-colors duration-300 ${lit ? 'border-transparent bg-accent-bg text-on-accent' : 'border-border text-secondary'}`}
              >
                <Text type="supporting" color="inherit" weight={lit ? 'medium' : 'normal'}>
                  {lit ? c.heard : c.label}
                </Text>
              </span>
            )
          })}
        </div>
        <span className={`inline-flex items-center gap-2 transition-opacity duration-500 ${t >= SENT_AT ? '' : 'opacity-0'}`}>
          <Icon icon={Ambulance} size="sm" />
          <Text weight="medium">Suspected stroke: RTW-SAW-1 sent, 8 min away</Text>
        </span>
      </div>
    </div>
  )
}
