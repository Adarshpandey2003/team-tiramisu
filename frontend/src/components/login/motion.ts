// Storyboards for the sign-in scenes. Every animation in a scene loops on one shared period, so the whole scene stays
// in step without timers. Keyframes are placed on that timeline in milliseconds.

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

export type Frame = [ms: number, keyframe: Keyframe]

/** Loops `frames` (ms on a timeline of `period`, the first at 0 and the last at `period`) on `el`. */
export function cue(el: Element, period: number, frames: Frame[]): Animation {
  return el.animate(
    frames.map(([ms, k]) => ({ easing: 'linear', ...k, offset: Math.min(1, Math.max(0, ms / period)) })),
    { duration: period, iterations: Infinity },
  )
}

/** Shown at `to` opacity from `on` to `off` ms, fading in and out over `fade` ms. */
export function show(el: Element, period: number, on: number, off: number, to = 1, fade = 400): Animation {
  const ease = { easing: 'ease-in-out' }
  return cue(el, period, [
    [0, { opacity: 0 }],
    [on, { opacity: 0, ...ease }],
    [on + fade, { opacity: to }],
    [off - fade, { opacity: to, ...ease }],
    [off, { opacity: 0 }],
    [period, { opacity: 0 }],
  ])
}

const place = (p: DOMPoint): Keyframe => ({ transform: `translate(${p.x}px, ${p.y}px)` })

/** Keyframes that carry an element (drawn around 0,0) along `path` from `from` to `to` ms, easing off and in. */
export function legFrames(path: SVGGeometryElement, from: number, to: number, reverse = false): Frame[] {
  const len = path.getTotalLength()
  const n = Math.max(8, Math.round(len / 10))
  return Array.from({ length: n + 1 }, (_, i) => {
    const u = i / n
    const eased = u * u * (3 - 2 * u)
    return [from + ((to - from) * i) / n, place(path.getPointAtLength((reverse ? 1 - eased : eased) * len))]
  })
}

/** Keyframes that draw a stroked path on from its start (or, reversed, take it back) between `from` and `to` ms,
 * eased like legFrames so a marker moving along the path stays on its end. Needs dasharray `${len} ${len}`.
 * A `shift` of -len instead uses the path up from its start, behind a marker driving along it. */
export function drawFrames(len: number, from: number, to: number, reverse = false, shift = 0): Frame[] {
  const n = Math.max(8, Math.round(len / 10))
  return Array.from({ length: n + 1 }, (_, i) => {
    const u = i / n
    const eased = u * u * (3 - 2 * u)
    return [from + ((to - from) * i) / n, { strokeDashoffset: `${len * (reverse ? eased : 1 - eased) + shift}px` }]
  })
}

/** Where a path starts or ends, as a keyframe. */
export const endOf = (path: SVGGeometryElement, end: boolean): Keyframe => place(path.getPointAtLength(end ? path.getTotalLength() : 0))

/** Starts a scene's storyboard on `root` unless motion is reduced; returns the cleanup for useEffect.
 * `build` may return its own cleanup (a timer, say). */
export function storyboard(root: Element | null, build: (root: Element) => void | (() => void)): (() => void) | undefined {
  if (!root || reducedMotion()) return
  const stop = build(root)
  return () => {
    stop?.()
    root.getAnimations({ subtree: true }).forEach((a) => a.cancel())
  }
}
