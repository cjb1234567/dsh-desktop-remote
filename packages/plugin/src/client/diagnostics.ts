export type BrowserDiagnosticLevel = 'debug' | 'info' | 'warn' | 'error'

export interface BrowserDiagnosticEntry {
  t: string
  level: BrowserDiagnosticLevel
  source: string
  message: string
}

export interface BrowserConnectionStateSourceLike {
  getSnapshot(): string | undefined
  subscribe(listener: () => void): () => void
}

/**
 * Browser-side bounded capture. Only prefixed DSH connection warnings and
 * explicit plugin records are captured; arbitrary console output is never
 * exported or uploaded. Entries are forwarded to the local Host loopback
 * control endpoint, which owns the persistent report and remote upload.
 */
export class BrowserDiagnostics {
  private entries: Array<BrowserDiagnosticEntry & { sent: boolean }> = []
  private flushTimer?: ReturnType<typeof setTimeout>
  private interval?: ReturnType<typeof setInterval>
  private flushing = false
  private stopped = false
  private restoreConsole?: () => void
  private unsubscribeState?: () => void

  constructor(
    private readonly send: (entries: BrowserDiagnosticEntry[]) => Promise<void>,
    private readonly maxEntries = 500,
  ) {}

  start(state?: BrowserConnectionStateSourceLike): () => void {
    this.stopped = false
    if (this.interval === undefined) {
      this.interval = setInterval(() => { void this.flush() }, 5_000)
    }
    if (this.restoreConsole === undefined) this.installConnectionWarningCapture()
    if (state !== undefined && this.unsubscribeState === undefined) this.subscribeConnectionState(state)
    return () => this.stop()
  }

  stop(): void {
    this.stopped = true
    if (this.interval !== undefined) {
      clearInterval(this.interval)
      this.interval = undefined
    }
    if (this.flushTimer !== undefined) {
      clearTimeout(this.flushTimer)
      this.flushTimer = undefined
    }
    this.restoreConsole?.()
    this.restoreConsole = undefined
    this.unsubscribeState?.()
    this.unsubscribeState = undefined
  }

  record(source: string, level: BrowserDiagnosticLevel, message: string, at: string = new Date().toISOString()): void {
    const text = normalize(message)
    if (text === '') return
    while (this.entries.length >= this.maxEntries) this.entries.shift()
    this.entries.push({ t: at, level, source: normalizeSource(source), message: text, sent: false })
    this.scheduleFlush()
  }

  /** Entries not yet acknowledged by the local Host; used as an export fallback. */
  unsent(): BrowserDiagnosticEntry[] {
    return this.entries.filter(entry => !entry.sent).map(({ t, level, source, message }) => ({ t, level, source, message }))
  }

  async flush(): Promise<void> {
    if (this.flushing || this.stopped) return
    const batch = this.entries.filter(entry => !entry.sent).slice(0, 100)
    if (batch.length === 0) return
    this.flushing = true
    try {
      await this.send(batch.map(({ t, level, source, message }) => ({ t, level, source, message })))
      const delivered = new Set(batch)
      for (const entry of batch) entry.sent = true
      this.entries = this.entries.filter(entry => !delivered.has(entry))
    } catch {
      // Keep the batch queued; the local Host may be restarting. Next timer retries.
    } finally {
      this.flushing = false
    }
  }

  private scheduleFlush(): void {
    if (this.stopped || this.flushTimer !== undefined) return
    this.flushTimer = setTimeout(() => {
      this.flushTimer = undefined
      void this.flush()
    }, 750)
  }

  private installConnectionWarningCapture(): void {
    const originalWarn = console.warn
    const originalError = console.error
    const capture = (level: 'warn' | 'error', original: (...args: unknown[]) => void) => (...args: unknown[]): void => {
      if (typeof args[0] === 'string' && args[0].startsWith('[connection]')) {
        const text = args.map(value => typeof value === 'string' ? value : safeString(value)).join(' ')
        this.record('browser.connection', level, text)
      }
      original.apply(console, args)
    }
    const warnCapture = capture('warn', originalWarn)
    const errorCapture = capture('error', originalError)
    console.warn = warnCapture
    console.error = errorCapture
    this.restoreConsole = () => {
      if (console.warn === warnCapture) console.warn = originalWarn
      if (console.error === errorCapture) console.error = originalError
    }
  }

  private subscribeConnectionState(state: BrowserConnectionStateSourceLike): void {
    let last = state.getSnapshot()
    const publish = (): void => {
      const next = state.getSnapshot()
      if (next === last) return
      const previous = last
      last = next
      this.record(
        'browser.connection',
        next === 'connected' ? 'info' : 'warn',
        `DSH connection state: ${previous ?? 'initial'} -> ${next ?? 'unknown'}`,
      )
    }
    if (last !== undefined) {
      this.record('browser.connection', last === 'connected' ? 'info' : 'warn', `DSH connection state: ${last}`)
    }
    try {
      this.unsubscribeState = state.subscribe(publish)
    } catch {
      this.unsubscribeState = undefined
    }
  }
}

function normalize(value: string): string {
  const collapsed = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]+/g, ' ').trim()
  return collapsed.length > 4_000 ? `${collapsed.slice(0, 3_999)}…` : collapsed
}

function normalizeSource(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 64) || 'browser'
}

function safeString(value: unknown): string {
  if (value instanceof Error) return value.message
  try { return JSON.stringify(value) } catch { return String(value) }
}
