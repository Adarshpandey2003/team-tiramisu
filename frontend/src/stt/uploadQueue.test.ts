import { describe, expect, it } from 'vitest'
import { OrderedUploadQueue } from './uploadQueue'

interface Deferred<T> {
  promise: Promise<T>
  resolve: (v: T) => void
  reject: (e: unknown) => void
}
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}
const tick = () => new Promise((r) => setTimeout(r, 0))

/** Fake transport: each call parks until the test answers it; records concurrency and abort signals. */
function fakeWorker() {
  const calls: { item: string; d: Deferred<string>; signal: AbortSignal }[] = []
  let inFlight = 0
  let maxInFlight = 0
  const worker = async (item: string, signal: AbortSignal) => {
    inFlight++
    maxInFlight = Math.max(maxInFlight, inFlight)
    const d = deferred<string>()
    calls.push({ item, d, signal })
    try {
      return await d.promise
    } finally {
      inFlight--
    }
  }
  return { worker, calls, maxInFlight: () => maxInFlight }
}

describe('OrderedUploadQueue', () => {
  it('runs one request at a time and delivers results in push order', async () => {
    const f = fakeWorker()
    const results: string[] = []
    const pendings: number[] = []
    const q = new OrderedUploadQueue<string, string>(f.worker, {
      onResult: (item, r) => results.push(`${item}=${r}`),
      onError: () => 'continue',
      onChange: (p) => pendings.push(p),
    })
    q.push('a')
    q.push('b')
    q.push('c')
    await tick()
    expect(f.calls.map((c) => c.item)).toEqual(['a']) // b and c wait
    expect(q.pending).toBe(3)

    f.calls[0].d.resolve('A')
    await tick()
    expect(f.calls.map((c) => c.item)).toEqual(['a', 'b'])
    f.calls[1].d.resolve('B')
    await tick()
    f.calls[2].d.resolve('C')
    await q.drain()

    expect(results).toEqual(['a=A', 'b=B', 'c=C'])
    expect(f.maxInFlight()).toBe(1)
    expect(q.pending).toBe(0)
    expect(pendings.at(-1)).toBe(0)
  })

  it('accepts new items while one is in flight and after going idle', async () => {
    const f = fakeWorker()
    const results: string[] = []
    const q = new OrderedUploadQueue<string, string>(f.worker, { onResult: (_i, r) => results.push(r), onError: () => 'continue' })
    q.push('a')
    await tick()
    q.push('b')
    f.calls[0].d.resolve('A')
    await tick()
    f.calls[1].d.resolve('B')
    await q.drain()
    q.push('c')
    await tick()
    f.calls[2].d.resolve('C')
    await q.drain()
    expect(results).toEqual(['A', 'B', 'C'])
  })

  it("skips a failed item on 'continue' and keeps the order", async () => {
    const f = fakeWorker()
    const results: string[] = []
    const errors: string[] = []
    const q = new OrderedUploadQueue<string, string>(f.worker, {
      onResult: (_i, r) => results.push(r),
      onError: (item) => {
        errors.push(item)
        return 'continue'
      },
    })
    q.push('a')
    q.push('b')
    q.push('c')
    await tick()
    f.calls[0].d.reject(new Error('bad chunk'))
    await tick()
    f.calls[1].d.resolve('B')
    await tick()
    f.calls[2].d.resolve('C')
    await q.drain()
    expect(errors).toEqual(['a'])
    expect(results).toEqual(['B', 'C'])
  })

  it("drops everything after a 'stop' error", async () => {
    const f = fakeWorker()
    const results: string[] = []
    const q = new OrderedUploadQueue<string, string>(f.worker, { onResult: (_i, r) => results.push(r), onError: () => 'stop' })
    q.push('a')
    q.push('b')
    await tick()
    f.calls[0].d.reject(new Error('503'))
    await q.drain()
    expect(q.aborted).toBe(true)
    expect(f.calls).toHaveLength(1)
    q.push('c')
    await tick()
    expect(f.calls).toHaveLength(1)
    expect(results).toEqual([])
  })

  it('abort() cancels the request in flight, drops the queue and fires no callbacks', async () => {
    const f = fakeWorker()
    const results: string[] = []
    const q = new OrderedUploadQueue<string, string>(f.worker, { onResult: (_i, r) => results.push(r), onError: () => 'continue' })
    q.push('a')
    q.push('b')
    await tick()
    const drained = q.drain()
    q.abort()
    expect(f.calls[0].signal.aborted).toBe(true)
    f.calls[0].d.resolve('late')
    await drained
    await tick()
    expect(results).toEqual([])
    expect(f.calls).toHaveLength(1)
    expect(q.pending).toBe(0)
  })
})
