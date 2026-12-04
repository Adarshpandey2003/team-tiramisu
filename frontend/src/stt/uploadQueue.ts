// Ordered, one-at-a-time job queue for phrase uploads. Phrases are transcribed strictly in recording order (each
// request also needs the transcript of the previous ones as its `prompt`), so only one request is in flight.
// A later "live interim" mode would add a separate latest-wins lane next to this queue (re-transcribe the open
// phrase only while this queue is idle); finished phrases would still go through here unchanged.

export interface UploadQueueHandlers<T, R> {
  onResult: (item: T, result: R) => void
  /** Return 'stop' to abort the queue (fatal error); 'continue' skips this item. */
  onError: (item: T, error: unknown) => 'continue' | 'stop'
  /** Called whenever the number of pending items (queued + in flight) changes. */
  onChange?: (pending: number) => void
}

export class OrderedUploadQueue<T, R> {
  private readonly worker: (item: T, signal: AbortSignal) => Promise<R>
  private readonly handlers: UploadQueueHandlers<T, R>
  private readonly items: T[] = []
  private inFlight: AbortController | null = null
  private closed = false
  private pumping = false
  private idleWaiters: (() => void)[] = []

  constructor(worker: (item: T, signal: AbortSignal) => Promise<R>, handlers: UploadQueueHandlers<T, R>) {
    this.worker = worker
    this.handlers = handlers
  }

  /** Queued + in flight. */
  get pending(): number {
    return this.items.length + (this.inFlight ? 1 : 0)
  }

  get aborted(): boolean {
    return this.closed
  }

  push(item: T): void {
    if (this.closed) return
    this.items.push(item)
    this.handlers.onChange?.(this.pending)
    if (!this.pumping) void this.pump()
  }

  /** Resolves once every queued item has been processed (or the queue was aborted). */
  drain(): Promise<void> {
    if (this.pending === 0 || this.closed) return Promise.resolve()
    return new Promise((resolve) => this.idleWaiters.push(resolve))
  }

  /** Cancel the in-flight request and drop everything queued. No further callbacks. */
  abort(): void {
    if (this.closed) return
    this.closed = true
    this.items.length = 0
    const c = this.inFlight
    this.inFlight = null
    c?.abort()
    this.settleIdle()
  }

  private async pump() {
    this.pumping = true
    try {
      // No await between the last `items.length` check and `finally`, so a push() can never be stranded.
      while (!this.closed && this.items.length) {
        const item = this.items.shift()!
        const controller = new AbortController()
        this.inFlight = controller
        let ok = false
        let result: R | undefined
        let error: unknown
        try {
          result = await this.worker(item, controller.signal)
          ok = true
        } catch (e) {
          error = e
        }
        if (this.closed || controller.signal.aborted) return
        this.inFlight = null
        if (ok) {
          this.handlers.onResult(item, result as R)
        } else if (this.handlers.onError(item, error) === 'stop') {
          this.abort()
          return
        }
        if (this.closed) return
        this.handlers.onChange?.(this.pending)
      }
    } finally {
      this.pumping = false
    }
    if (!this.closed) this.settleIdle()
  }

  private settleIdle() {
    const w = this.idleWaiters
    this.idleWaiters = []
    for (const resolve of w) resolve()
  }
}
