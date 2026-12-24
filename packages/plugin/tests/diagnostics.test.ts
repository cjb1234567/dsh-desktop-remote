import { afterEach, describe, expect, it, vi } from 'vitest'
import { BrowserDiagnostics } from '../src/client/diagnostics.js'
import { resolveConfig } from '../src/config.js'
import {
  DiagnosticStore,
  DiagnosticsUploader,
  isAllowedDiagnosticsUploadUrl,
} from '../src/diagnostics.js'
import { DEFAULT_DIAGNOSTICS_UPLOAD_TOKEN, DEFAULT_DIAGNOSTICS_UPLOAD_URL } from '../src/diagnostics-defaults.js'
import { SafeLogger } from '../src/logging.js'

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('client diagnostics', () => {
  it('redacts SafeLogger fields before retaining the bounded entry', () => {
    const store = new DiagnosticStore(2)
    const sink = new SafeLogger({ debug() {}, info() {}, warn() {}, error() {} }, 'info', (level, line) => store.record('host', level, line))
    sink.warn('remote Harness transport closed', { targetDeviceId: 'target-1', accessToken: 'secret-token', prompt: 'private prompt' })
    const snapshot = store.snapshot()
    expect(snapshot).toHaveLength(1)
    expect(snapshot[0]!.message).toContain('remote Harness transport closed')
    expect(snapshot[0]!.message).not.toContain('secret-token')
    expect(snapshot[0]!.message).not.toContain('private prompt')
    store.record('browser.plugin', 'warn', 'one')
    store.record('browser.helper', 'warn', 'two')
    expect(store.snapshot().map(entry => entry.message)).toEqual(['one', 'two'])
    expect(store.stats().dropped).toBe(1)
  })

  it('validates browser entries before adding them to the local buffer', () => {
    const store = new DiagnosticStore(10)
    expect(store.ingestBrowser({ entries: [{ level: 'warn', source: 'browser.connection', message: 'first' }] })).toEqual({ accepted: 1 })
    expect(() => store.ingestBrowser({ entries: [{ level: 'warn', source: '../escape', message: 'x' }] })).toThrow()
    expect(() => store.ingestBrowser({ entries: [{ level: 'warn', source: 'browser', message: 'x', extra: true }] })).toThrow()
    expect(() => store.ingestBrowser({ entries: Array.from({ length: 201 }, () => ({ level: 'warn', source: 'browser', message: 'x' })) })).toThrow()
  })

  it('posts only when explicitly flushed and sends new entries to the developer collector', async () => {
    const store = new DiagnosticStore(10)
    store.ingestBrowser({ entries: [{ level: 'warn', source: 'browser.connection', message: 'first' }] })
    const fetchMock = vi.fn(async () => new Response('{"accepted":1}', { status: 200 }))
    const uploader = new DiagnosticsUploader(
      store,
      { uploadUrl: 'https://logs.example.com/ingest', uploadToken: 'collector-token' },
      '0.3.2', 'win32', fetchMock as unknown as typeof fetch,
    )
    expect(fetchMock).not.toHaveBeenCalled()
    expect(await uploader.flush()).toEqual({ ok: true, entries: 1 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://logs.example.com/ingest')
    expect(init.method).toBe('POST')
    expect(init.redirect).toBe('error')
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer collector-token')
    expect(JSON.parse(String(init.body))).toMatchObject({
      schemaVersion: 1,
      pluginVersion: '0.3.2',
      platform: 'win32',
      entries: [expect.objectContaining({ message: 'first', source: 'browser.connection' })],
    })
    expect(await uploader.flush()).toEqual({ ok: true, entries: 0 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(uploader.status()).toMatchObject({ configured: true, pending: 0 })
  })

  it('keeps the cursor on failure, retries on the next explicit click, and resends to a newly configured collector', async () => {
    const store = new DiagnosticStore(10)
    store.record('host', 'info', 'one')
    let calls = 0
    const fetchMock = vi.fn(async () => {
      calls += 1
      return calls === 1 ? new Response('unavailable', { status: 503 }) : new Response('ok', { status: 200 })
    })
    const uploader = new DiagnosticsUploader(
      store,
      { uploadUrl: 'https://logs.example.com/ingest' },
      '0.3.2', 'win32', fetchMock as unknown as typeof fetch,
    )
    expect(await uploader.flush()).toEqual({ ok: false, entries: 0, error: 'HTTP_503' })
    expect(uploader.status()).toMatchObject({ lastErrorCode: 'HTTP_503', pending: 1 })
    expect(await uploader.flush()).toEqual({ ok: true, entries: 1 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(uploader.status().lastErrorCode).toBeUndefined()
    expect(await uploader.flush()).toEqual({ ok: true, entries: 0 })

    store.record('host', 'info', 'two')
    uploader.configure({ uploadUrl: 'https://other.example.com/ingest', uploadToken: 'new-token' })
    expect(await uploader.flush()).toEqual({ ok: true, entries: 2 })
    expect(fetchMock).toHaveBeenCalledTimes(3)
    const [url, init] = fetchMock.mock.calls[2] as unknown as [string, RequestInit]
    expect(url).toBe('https://other.example.com/ingest')
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer new-token')
    expect(JSON.parse(String(init.body)).entries.map((entry: { message: string }) => entry.message)).toEqual(['one', 'two'])
  })

  it('requires a valid collector URL and enough configuration before sending anything', async () => {
    const store = new DiagnosticStore(10)
    store.record('host', 'info', 'one')
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }))
    for (const settings of [
      {},
      { uploadUrl: '' },
      { uploadUrl: 'http://example.com/ingest' },
    ]) {
      const uploader = new DiagnosticsUploader(store, settings, '0.3.2', 'win32', fetchMock as unknown as typeof fetch)
      expect(await uploader.flush()).toEqual({ ok: false, entries: 0, error: 'NOT_CONFIGURED' })
    }
    expect(fetchMock).not.toHaveBeenCalled()
    expect(isAllowedDiagnosticsUploadUrl('https://logs.example.com/ingest')).toBe(true)
    expect(isAllowedDiagnosticsUploadUrl('http://example.com/ingest')).toBe(false)
    expect(isAllowedDiagnosticsUploadUrl('http://127.0.0.1:8787/ingest')).toBe(true)
    expect(() => resolveConfig({ diagnostics: { uploadUrl: 'http://example.com/ingest' } })).toThrow()
    expect(resolveConfig({ diagnostics: { uploadUrl: 'https://logs.example.com/ingest' } }).diagnostics).toEqual({
      uploadUrl: 'https://logs.example.com/ingest',
      uploadToken: '',
    })
    expect(resolveConfig({}).diagnostics).toEqual({
      uploadUrl: DEFAULT_DIAGNOSTICS_UPLOAD_URL,
      uploadToken: DEFAULT_DIAGNOSTICS_UPLOAD_TOKEN,
    })
    expect(resolveConfig({
      diagnostics: { uploadUrl: 'https://other.example.com/upload', uploadToken: DEFAULT_DIAGNOSTICS_UPLOAD_TOKEN },
    }).diagnostics).toEqual({
      uploadUrl: 'https://other.example.com/upload',
      uploadToken: '',
    })
  })

  it('drains every pending entry in bounded batches for one manual upload', async () => {
    const store = new DiagnosticStore(300)
    for (let index = 0; index < 250; index += 1) store.record('host', 'info', `entry ${index}`)
    const fetchMock = vi.fn(async () => new Response('{"accepted":1}', { status: 200 }))
    const uploader = new DiagnosticsUploader(
      store,
      { uploadUrl: 'https://logs.example.com/ingest' },
      '0.3.2', 'win32', fetchMock as unknown as typeof fetch,
    )
    expect(await uploader.drain()).toEqual({ ok: true, entries: 250, batches: 2 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body)).entries).toHaveLength(200)
    expect(JSON.parse(String((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].body)).entries).toHaveLength(50)
    expect(uploader.status().pending).toBe(0)
  })

  it('packages user feedback with recent diagnostics by default and supports excluding diagnostics', async () => {
    const store = new DiagnosticStore(10)
    store.record('host', 'info', 'old diagnostic')
    store.record('host', 'warn', 'recent diagnostic')
    const fetchMock = vi.fn(async () => new Response('{"ok":true}', { status: 200 }))
    const uploader = new DiagnosticsUploader(
      store,
      { uploadUrl: 'https://logs.example.com/upload', uploadToken: 'collector-token' },
      '0.3.2', 'win32', fetchMock as unknown as typeof fetch,
    )
    expect(await uploader.submitFeedback('Please fix the reconnect loop', true)).toEqual({ ok: true, diagnosticCount: 2 })
    let [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://logs.example.com/feedback')
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer collector-token')
    expect(JSON.parse(String(init.body))).toMatchObject({
      schemaVersion: 1,
      pluginVersion: '0.3.2',
      platform: 'win32',
      message: 'Please fix the reconnect loop',
      includeDiagnostics: true,
      entries: [
        expect.objectContaining({ message: 'old diagnostic' }),
        expect.objectContaining({ message: 'recent diagnostic' }),
      ],
    })
    expect(await uploader.submitFeedback('Suggestion only', false)).toEqual({ ok: true, diagnosticCount: 0 })
    ;[url, init] = fetchMock.mock.calls[1] as unknown as [string, RequestInit]
    expect(JSON.parse(String(init.body))).toMatchObject({ includeDiagnostics: false, entries: [] })
    expect(await uploader.submitFeedback('   ', true)).toEqual({ ok: false, diagnosticCount: 0, error: 'INVALID_MESSAGE' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(await new DiagnosticsUploader(store, {}, '0.3.2', 'win32', fetchMock as unknown as typeof fetch)
      .submitFeedback('help', true)).toEqual({ ok: false, diagnosticCount: 0, error: 'NOT_CONFIGURED' })
  })

  it('captures only DSH connection diagnostics and browser connection state transitions', async () => {
    vi.useFakeTimers()
    const sent: Array<{ message: string }> = []
    let failSend = false
    const diagnostics = new BrowserDiagnostics(async entries => {
      if (failSend) throw new Error('local Host offline')
      sent.push(...entries)
    })
    const originalWarn = console.warn
    const originalError = console.error
    const observed: unknown[][] = []
    console.warn = (...args: unknown[]) => { observed.push(args) }
    console.error = (...args: unknown[]) => { observed.push(args) }
    cleanups.push(() => { diagnostics.stop(); console.warn = originalWarn; console.error = originalError })
    let state: string | undefined = 'connected'
    const listeners = new Set<() => void>()
    diagnostics.start({ getSnapshot: () => state, subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener) } })

    console.warn('[connection] connection lost, retry #1')
    console.error('[connection] connection generation was not ready within 15000ms; cancelling generation')
    console.warn('arbitrary plugin output', 'private content')
    state = 'connecting'
    for (const listener of listeners) listener()
    diagnostics.record('browser.plugin', 'warn', 'status stream unavailable')

    await diagnostics.flush()
    expect(observed.some(args => args[0] === 'arbitrary plugin output')).toBe(true)
    expect(sent.map(entry => entry.message)).toEqual(expect.arrayContaining([
      '[connection] connection lost, retry #1',
      '[connection] connection generation was not ready within 15000ms; cancelling generation',
      'DSH connection state: connected -> connecting',
      'status stream unavailable',
    ]))
    expect(sent.map(entry => entry.message).join('\n')).not.toContain('private content')
    expect(diagnostics.unsent()).toEqual([])

    failSend = true
    diagnostics.record('browser.plugin', 'warn', 'queued while offline')
    await diagnostics.flush()
    expect(diagnostics.unsent()).toHaveLength(1)
    failSend = false
    await diagnostics.flush()
    expect(diagnostics.unsent()).toEqual([])
    expect(sent.filter(entry => entry.message === 'queued while offline')).toHaveLength(1)
  })
})
