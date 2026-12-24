import { z } from 'zod'
import { PLUGIN_VERSION } from './version.js'
import type { LogLevel } from './logging.js'

/** Bounded in-memory log capture used by the local Host/Client process. */
export const DIAGNOSTIC_ENTRY_LIMIT = 2_000
export const DIAGNOSTIC_STORE_MAX_CHARS = 512 * 1024
export const DIAGNOSTIC_MESSAGE_MAX_CHARS = 4_000
export const DIAGNOSTIC_BATCH_ENTRIES = 200
export const DIAGNOSTIC_BATCH_MAX_CHARS = 64 * 1024
/** Developer-owned HTTPS collector endpoint; optional bearer token for a private collector. */
export interface DiagnosticsUploadSettings {
  uploadUrl?: string
  uploadToken?: string
}

export type DiagnosticLevel = LogLevel

export interface DiagnosticEntry {
  seq: number
  t: string
  level: DiagnosticLevel
  source: string
  message: string
}

export interface DiagnosticsUploadStatus {
  configured: boolean
  lastAttemptAt?: string
  lastSuccessAt?: string
  lastErrorCode?: string
  pending: number
  buffered: number
  dropped: number
}

/**
 * Collectors must be developer-controlled HTTPS endpoints. Cleartext HTTP is
 * accepted only for loopback development collectors, never for LAN/public
 * destinations where client diagnostics would travel unencrypted.
 */
export function isAllowedDiagnosticsUploadUrl(value: string): boolean {
  try {
    const url = new URL(value)
    if (url.username !== '' || url.password !== '' || url.hash !== '') return false
    if (url.protocol === 'https:') return true
    if (url.protocol === 'http:') return url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]'
    return false
  } catch {
    return false
  }
}

const sourceSchema = z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9._-]+$/)
const levelSchema = z.enum(['debug', 'info', 'warn', 'error'])
const browserEntrySchema = z.object({
  t: z.string().max(64).optional(),
  level: levelSchema,
  source: sourceSchema,
  message: z.string().min(1),
}).strict()
const browserIngestSchema = z.object({ entries: z.array(browserEntrySchema).max(DIAGNOSTIC_BATCH_ENTRIES) }).strict()

/** In-memory ring buffer shared by Host/Client SafeLogger output and browser-forwarded entries. */
export class DiagnosticStore {
  private entries: DiagnosticEntry[] = []
  private totalChars = 0
  private nextSeq = 1
  private droppedEntries = 0

  constructor(
    private readonly maxEntries = DIAGNOSTIC_ENTRY_LIMIT,
    private readonly maxChars = DIAGNOSTIC_STORE_MAX_CHARS,
  ) {}

  record(source: string, level: DiagnosticLevel, message: string, at: string = new Date().toISOString()): DiagnosticEntry | undefined {
    const text = normalizeMessage(message)
    if (text === '') return undefined
    const entry: DiagnosticEntry = {
      seq: this.nextSeq++,
      t: normalizeTime(at),
      level,
      source: normalizeSource(source),
      message: text,
    }
    this.entries.push(entry)
    this.totalChars += text.length
    while (this.entries.length > this.maxEntries || this.totalChars > this.maxChars) {
      const removed = this.entries.shift()
      if (removed === undefined) break
      this.totalChars -= removed.message.length
      this.droppedEntries += 1
    }
    return entry
  }

  ingestBrowser(payload: unknown): { accepted: number } {
    const parsed = browserIngestSchema.parse(payload)
    const now = new Date().toISOString()
    let accepted = 0
    for (const item of parsed.entries) {
      if (this.record(item.source, item.level, item.message, item.t ?? now) !== undefined) accepted += 1
    }
    return { accepted }
  }

  pendingAfter(cursor: number, maxEntries = DIAGNOSTIC_BATCH_ENTRIES, maxChars = DIAGNOSTIC_BATCH_MAX_CHARS): DiagnosticEntry[] {
    const batch: DiagnosticEntry[] = []
    let chars = 0
    for (const entry of this.entries) {
      if (entry.seq <= cursor) continue
      if (batch.length >= maxEntries) break
      if (batch.length > 0 && chars + entry.message.length > maxChars) break
      batch.push(entry)
      chars += entry.message.length
    }
    return batch
  }

  snapshot(): DiagnosticEntry[] { return this.entries.map(entry => ({ ...entry })) }

  /** Most recent bounded entries for a feedback package (oldest-to-newest). */
  recentEntries(maxEntries = DIAGNOSTIC_BATCH_ENTRIES, maxChars = DIAGNOSTIC_BATCH_MAX_CHARS): DiagnosticEntry[] {
    const selected: DiagnosticEntry[] = []
    let chars = 0
    for (let index = this.entries.length - 1; index >= 0; index -= 1) {
      const entry = this.entries[index]
      if (selected.length >= maxEntries) break
      if (selected.length > 0 && chars + entry.message.length > maxChars) break
      selected.push(entry)
      chars += entry.message.length
    }
    return selected.reverse()
  }

  stats(): { buffered: number; dropped: number; nextSeq: number } {
    return { buffered: this.entries.length, dropped: this.droppedEntries, nextSeq: this.nextSeq }
  }

  clear(): void {
    this.droppedEntries += this.entries.length
    this.entries = []
    this.totalChars = 0
  }
}

function normalizeMessage(message: string): string {
  const collapsed = message.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]+/g, ' ').trim()
  return collapsed.length > DIAGNOSTIC_MESSAGE_MAX_CHARS
    ? `${collapsed.slice(0, DIAGNOSTIC_MESSAGE_MAX_CHARS - 1)}…`
    : collapsed
}

function normalizeTime(value: string): string {
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : new Date().toISOString()
}

function normalizeSource(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 64) || 'unknown'
}

/**
 * Uploads new, already-redacted diagnostic entries directly to the developer's
 * configured HTTPS collector. Nothing is sent to the paired Remote Host.
 * Uploads happen only when the user clicks the manual upload action. A failed
 * attempt keeps the cursor so the next click retries the same entries;
 * changing collector URL/token resets the cursor so the new receiver gets the
 * current bounded buffer.
 */
export class DiagnosticsUploader {
  private cursor = 0
  private settings: DiagnosticsUploadSettings
  private targetKey = ''
  private inFlight = false
  private feedbackInFlight = false
  private lastAttemptAt?: string
  private lastSuccessAt?: string
  private lastErrorCode?: string
  private readonly fetchImpl: typeof fetch

  constructor(
    private readonly store: DiagnosticStore,
    settings: DiagnosticsUploadSettings,
    private readonly clientVersion = PLUGIN_VERSION,
    private readonly platform = process.platform,
    fetchImpl?: typeof fetch,
  ) {
    this.settings = { ...settings }
    this.targetKey = uploadTargetKey(this.settings)
    this.fetchImpl = fetchImpl ?? globalThis.fetch.bind(globalThis)
  }

  configure(settings: DiagnosticsUploadSettings): void {
    this.settings = { ...settings }
    const nextKey = uploadTargetKey(this.settings)
    if (nextKey !== this.targetKey) {
      this.targetKey = nextKey
      this.cursor = 0
      this.lastErrorCode = undefined
    }
  }

  async flush(): Promise<{ ok: boolean; entries: number; error?: string }> {
    const config = this.settings
    const url = config.uploadUrl?.trim()
    if (url === undefined || url === '' || !isAllowedDiagnosticsUploadUrl(url)) {
      this.lastErrorCode = 'NOT_CONFIGURED'
      return { ok: false, entries: 0, error: 'NOT_CONFIGURED' }
    }
    if (this.inFlight) return { ok: false, entries: 0, error: 'BUSY' }
    const batch = this.store.pendingAfter(this.cursor)
    if (batch.length === 0) return { ok: true, entries: 0 }
    this.inFlight = true
    this.lastAttemptAt = new Date().toISOString()
    try {
      const response = await this.fetchImpl(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(config.uploadToken ? { authorization: `Bearer ${config.uploadToken}` } : {}),
        },
        body: JSON.stringify({
          schemaVersion: 1,
          pluginVersion: this.clientVersion,
          clientVersion: this.clientVersion,
          platform: this.platform,
          entries: batch.map(({ t, level, source, message }) => ({ t, level, source, message })),
        }),
        // A redirect could forward the bearer token to an unrelated origin.
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      })
      if (!response.ok) {
        this.lastErrorCode = `HTTP_${response.status}`
        return { ok: false, entries: 0, error: this.lastErrorCode }
      }
      this.cursor = batch[batch.length - 1]!.seq
      this.lastSuccessAt = new Date().toISOString()
      this.lastErrorCode = undefined
      return { ok: true, entries: batch.length }
    } catch (error) {
      this.lastErrorCode = errorCode(error)
      return { ok: false, entries: 0, error: this.lastErrorCode }
    } finally {
      this.inFlight = false
    }
  }

  /** Upload every pending batch for one explicit manual action. */
  async drain(maxBatches = 20): Promise<{ ok: boolean; entries: number; batches: number; error?: string }> {
    let entries = 0
    let batches = 0
    for (let index = 0; index < maxBatches; index += 1) {
      const result = await this.flush()
      if (!result.ok) return { ok: false, entries, batches, error: result.error }
      if (result.entries === 0) return { ok: true, entries, batches }
      entries += result.entries
      batches += 1
    }
    return { ok: true, entries, batches }
  }

  /** Submit user feedback with an optional bounded snapshot of recent diagnostics. */
  async submitFeedback(
    message: string,
    includeDiagnostics: boolean,
  ): Promise<{ ok: boolean; diagnosticCount: number; error?: string }> {
    const url = this.settings.uploadUrl?.trim()
    if (url === undefined || url === '' || !isAllowedDiagnosticsUploadUrl(url)) {
      return { ok: false, diagnosticCount: 0, error: 'NOT_CONFIGURED' }
    }
    const text = message.trim()
    if (text === '' || text.length > DIAGNOSTIC_MESSAGE_MAX_CHARS) {
      return { ok: false, diagnosticCount: 0, error: 'INVALID_MESSAGE' }
    }
    const feedbackUrl = feedbackEndpoint(url)
    if (feedbackUrl === undefined) return { ok: false, diagnosticCount: 0, error: 'INVALID_CONFIGURATION' }
    if (this.feedbackInFlight) return { ok: false, diagnosticCount: 0, error: 'BUSY' }
    const entries = includeDiagnostics ? this.store.recentEntries() : []
    this.feedbackInFlight = true
    try {
      const response = await this.fetchImpl(feedbackUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(this.settings.uploadToken ? { authorization: `Bearer ${this.settings.uploadToken}` } : {}),
        },
        body: JSON.stringify({
          schemaVersion: 1,
          pluginVersion: this.clientVersion,
          platform: this.platform,
          message: text,
          includeDiagnostics,
          entries: entries.map(({ t, level, source, message: entryMessage }) => ({ t, level, source, message: entryMessage })),
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      })
      if (!response.ok) return { ok: false, diagnosticCount: 0, error: `HTTP_${response.status}` }
      return { ok: true, diagnosticCount: entries.length }
    } catch (error) {
      return { ok: false, diagnosticCount: 0, error: errorCode(error) }
    } finally {
      this.feedbackInFlight = false
    }
  }

  status(): DiagnosticsUploadStatus {
    const { buffered, dropped } = this.store.stats()
    const url = this.settings.uploadUrl?.trim()
    return {
      configured: url !== undefined && url !== '' && isAllowedDiagnosticsUploadUrl(url),
      ...(this.lastAttemptAt === undefined ? {} : { lastAttemptAt: this.lastAttemptAt }),
      ...(this.lastSuccessAt === undefined ? {} : { lastSuccessAt: this.lastSuccessAt }),
      ...(this.lastErrorCode === undefined ? {} : { lastErrorCode: this.lastErrorCode }),
      pending: this.store.pendingAfter(this.cursor).length,
      buffered,
      dropped,
    }
  }

}

function feedbackEndpoint(uploadUrl: string): string | undefined {
  try {
    const url = new URL(uploadUrl)
    if (url.pathname.endsWith('/upload')) {
      url.pathname = `${url.pathname.slice(0, -'/upload'.length)}/feedback`
    } else {
      url.pathname = `${url.pathname.replace(/\/+$/, '')}/feedback`
    }
    return url.toString()
  } catch {
    return undefined
  }
}

function uploadTargetKey(settings: DiagnosticsUploadSettings): string {
  // Only used for equality, never logged. Hashing avoids retaining a second
  // plaintext copy of a signed upload URL/token in the comparison key.
  const value = `${settings.uploadUrl ?? ''}\u0000${settings.uploadToken ?? ''}`
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return `${value.length}:${hash >>> 0}`
}

function errorCode(error: unknown): string {
  if (typeof error !== 'object' || error === null) return 'INTERNAL_ERROR'
  const code = (error as { code?: unknown }).code
  if (typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(code)) return code
  const name = (error as { name?: unknown }).name
  return name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK_ERROR'
}
