import assert from 'node:assert/strict'
import { test } from 'node:test'
import worker, { prune } from '../src/worker.js'

function normalize(sql) {
  return sql.replace(/\s+/g, ' ').trim()
}

class FakeD1 {
  constructor() {
    this.rows = []
    this.nextId = 1
    this.feedback = []
    this.nextFeedbackId = 1
  }

  prepare(sql) {
    return new FakeStatement(this, normalize(sql), [])
  }

  insert(row) {
    this.rows.push({ id: this.nextId++, ...row })
  }

  insertFeedback(row) {
    this.feedback.push({ id: this.nextFeedbackId++, ...row })
  }

  bytes() {
    return this.rows.reduce((total, row) => total + Buffer.byteLength(row.payload, 'utf8'), 0)
  }
}

class FakeStatement {
  constructor(db, sql, args) {
    this.db = db
    this.sql = sql
    this.args = args
  }

  bind(...args) {
    return new FakeStatement(this.db, this.sql, args)
  }

  async run() {
    const db = this.db
    if (this.sql.startsWith('INSERT INTO batches')) {
      const [received_at, plugin_version, platform, entry_count, payload] = this.args
      db.insert({ received_at, plugin_version, platform, entry_count, payload })
      return { success: true, meta: { changes: 1 } }
    }
    if (this.sql.startsWith('INSERT INTO feedback')) {
      const [received_at, plugin_version, platform, message, diagnostic_count, payload] = this.args
      db.insertFeedback({ received_at, plugin_version, platform, message, diagnostic_count, payload })
      return { success: true, meta: { changes: 1 } }
    }
    if (this.sql === 'DELETE FROM batches WHERE received_at < ?') {
      const before = db.rows.length
      db.rows = db.rows.filter(row => row.received_at >= this.args[0])
      return { success: true, meta: { changes: before - db.rows.length } }
    }
    if (this.sql === 'DELETE FROM batches WHERE id <= ?') {
      const before = db.rows.length
      db.rows = db.rows.filter(row => row.id > this.args[0])
      return { success: true, meta: { changes: before - db.rows.length } }
    }
    if (this.sql === 'DELETE FROM feedback WHERE received_at < ?') {
      const before = db.feedback.length
      db.feedback = db.feedback.filter(row => row.received_at >= this.args[0])
      return { success: true, meta: { changes: before - db.feedback.length } }
    }
    if (this.sql.startsWith('DELETE FROM feedback WHERE id NOT IN')) {
      const limit = Number(this.sql.match(/LIMIT (\d+)/)?.[1] ?? '0')
      const keep = new Set([...db.feedback].sort((a, b) => b.id - a.id).slice(0, limit).map(row => row.id))
      const before = db.feedback.length
      db.feedback = db.feedback.filter(row => keep.has(row.id))
      return { success: true, meta: { changes: before - db.feedback.length } }
    }
    throw new Error(`unexpected run SQL: ${this.sql}`)
  }

  async all() {
    if (this.sql.startsWith('SELECT id, LENGTH(CAST(payload AS BLOB)) AS bytes FROM batches ORDER BY id ASC LIMIT')) {
      const limit = Number(this.sql.split(' ').at(-1))
      return {
        results: [...this.db.rows]
          .sort((a, b) => a.id - b.id)
          .slice(0, limit)
          .map(row => ({ id: row.id, bytes: Buffer.byteLength(row.payload, 'utf8') })),
      }
    }
    if (this.sql.startsWith('SELECT id FROM batches ORDER BY id ASC LIMIT')) {
      const limit = Number(this.sql.split(' ').at(-1)) || this.args[0]
      return { results: [...this.db.rows].sort((a, b) => a.id - b.id).slice(0, limit).map(row => ({ id: row.id })) }
    }
    if (this.sql.startsWith('SELECT id, received_at, plugin_version, platform, entry_count, payload FROM batches')) {
      let rows = [...this.db.rows].sort((a, b) => b.id - a.id)
      const hasBefore = this.sql.includes('WHERE id < ?')
      const limit = hasBefore ? this.args[1] : this.args[0]
      if (hasBefore) rows = rows.filter(row => row.id < this.args[0])
      return { results: rows.slice(0, limit) }
    }
    if (this.sql.startsWith('SELECT id, received_at, plugin_version, platform, message, diagnostic_count, payload FROM feedback')) {
      let rows = [...this.db.feedback].sort((a, b) => b.id - a.id)
      const hasBefore = this.sql.includes('WHERE id < ?')
      const limit = hasBefore ? this.args[1] : this.args[0]
      if (hasBefore) rows = rows.filter(row => row.id < this.args[0])
      return { results: rows.slice(0, limit) }
    }
    throw new Error(`unexpected all SQL: ${this.sql}`)
  }

  async first() {
    if (this.sql === 'SELECT COALESCE(SUM(LENGTH(CAST(payload AS BLOB))), 0) AS bytes FROM batches') {
      return { bytes: this.db.bytes() }
    }
    throw new Error(`unexpected first SQL: ${this.sql}`)
  }
}

const UPLOAD_TOKEN = 'upload-token-for-tests-1234567890'
const ADMIN_TOKEN = 'admin-token-for-tests-1234567890'

function env(db = new FakeD1(), extra = {}) {
  return {
    DB: db,
    UPLOAD_TOKEN,
    ADMIN_TOKEN,
    RETENTION_DAYS: '14',
    MAX_STORAGE_BYTES: '3500000000',
    ...extra,
  }
}

function batch(overrides = {}) {
  return {
    schemaVersion: 1,
    pluginVersion: '0.3.2',
    clientVersion: '0.3.2',
    platform: 'win32',
    entries: [
      { t: '2026-12-24T11:00:00.000Z', level: 'warn', source: 'browser.connection', message: 'DSH connection state: connected -> connecting' },
      { t: '2026-12-24T11:00:01.000Z', level: 'info', source: 'browser.plugin', message: 'status stream unavailable' },
    ],
    ...overrides,
  }
}

function upload(body = batch(), authorization = `Bearer ${UPLOAD_TOKEN}`) {
  return new Request('https://collector.example/upload', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(authorization === null ? {} : { authorization }),
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

function feedback(overrides = {}) {
  return {
    schemaVersion: 1,
    pluginVersion: '0.3.2',
    platform: 'win32',
    message: 'The remote workspace keeps reconnecting.',
    includeDiagnostics: true,
    entries: batch().entries,
    ...overrides,
  }
}

function feedbackRequest(body = feedback(), authorization = `Bearer ${UPLOAD_TOKEN}`) {
  return new Request('https://collector.example/feedback', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(authorization === null ? {} : { authorization }),
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

test('health endpoint and authentication/schema guards', async () => {
  const db = new FakeD1()
  const e = env(db)
  const health = await worker.fetch(new Request('https://collector.example/health'), e)
  assert.equal(health.status, 200)
  assert.deepEqual(await health.json(), { ok: true })

  assert.equal((await worker.fetch(upload(batch(), null), e)).status, 401)
  assert.equal((await worker.fetch(upload(batch(), 'Bearer wrong'), e)).status, 401)
  assert.equal((await worker.fetch(upload('{not json'), e)).status, 400)
  assert.equal((await worker.fetch(upload(batch({ schemaVersion: 2 })), e)).status, 400)
  assert.equal((await worker.fetch(upload(batch({ entries: [{ ...batch().entries[0], extra: true }] })), e)).status, 400)
  assert.equal((await worker.fetch(upload(batch({ entries: Array.from({ length: 201 }, () => batch().entries[0]) })), e)).status, 400)
  assert.equal((await worker.fetch(upload('x'.repeat(513 * 1024)), e)).status, 413)
  assert.equal(db.rows.length, 0)
})

test('admin page is static, secure by default, and delegates data access to authenticated APIs', async () => {
  const page = await worker.fetch(new Request('https://collector.example/admin'), env())
  assert.equal(page.status, 200)
  assert.match(page.headers.get('content-type') ?? '', /^text\/html/)
  assert.equal(page.headers.get('x-frame-options'), 'DENY')
  assert.match(page.headers.get('content-security-policy') ?? '', /default-src 'none'/)
  assert.match(page.headers.get('content-security-policy') ?? '', /connect-src 'self'/)
  const html = await page.text()
  assert.match(html, /DSH 诊断管理台/)
  assert.match(html, /\/admin\/feedback/)
  assert.match(html, /\/admin\/batches/)
  assert.doesNotMatch(html, new RegExp(UPLOAD_TOKEN))
  assert.doesNotMatch(html, new RegExp(ADMIN_TOKEN))
})

test('authenticated upload stores one sanitized row without retaining extra fields', async () => {
  const db = new FakeD1()
  const e = env(db)
  const response = await worker.fetch(upload(batch({ extraTopLevel: 'drop', entries: batch().entries })), e)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { accepted: 2 })
  assert.equal(db.rows.length, 1)
  const row = db.rows[0]
  assert.equal(row.plugin_version, '0.3.2')
  assert.equal(row.platform, 'win32')
  assert.equal(row.entry_count, 2)
  const stored = JSON.parse(row.payload)
  assert.equal(stored.extraTopLevel, undefined)
  assert.equal(stored.entries.length, 2)
  assert.equal(stored.entries[0].source, 'browser.connection')

  const denied = await worker.fetch(new Request('https://collector.example/admin/batches'), e)
  assert.equal(denied.status, 401)
  const admin = await worker.fetch(new Request('https://collector.example/admin/batches?limit=1', {
    headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
  }), e)
  assert.equal(admin.status, 200)
  const listed = await admin.json()
  assert.equal(listed.batches.length, 1)
  assert.equal(listed.batches[0].entryCount, 2)
})

test('missing collector secrets fail closed', async () => {
  const db = new FakeD1()
  const missing = env(db, { UPLOAD_TOKEN: undefined })
  assert.equal((await worker.fetch(upload(batch(), `Bearer ${UPLOAD_TOKEN}`), missing)).status, 503)
  const noAdmin = env(db, { ADMIN_TOKEN: undefined })
  assert.equal((await worker.fetch(new Request('https://collector.example/admin/batches', {
    headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
  }), noAdmin)).status, 503)
  assert.equal(db.rows.length, 0)
})

test('feedback requires auth and stores user message with optional diagnostics together', async () => {
  const db = new FakeD1()
  const e = env(db)
  assert.equal((await worker.fetch(feedbackRequest(feedback(), null), e)).status, 401)
  assert.equal((await worker.fetch(feedbackRequest(feedback({ message: '   ' })), e)).status, 400)
  assert.equal((await worker.fetch(feedbackRequest(feedback({ schemaVersion: 2 })), e)).status, 400)
  assert.equal((await worker.fetch(feedbackRequest(feedback({
    entries: Array.from({ length: 201 }, () => batch().entries[0]),
  })), e)).status, 400)
  assert.equal(db.feedback.length, 0)

  const accepted = await worker.fetch(feedbackRequest(feedback({ extraTopLevel: 'drop' })), e)
  assert.equal(accepted.status, 200)
  assert.deepEqual(await accepted.json(), { ok: true, accepted: true, diagnosticCount: 2 })
  assert.equal(db.feedback.length, 1)
  const row = db.feedback[0]
  assert.equal(row.message, 'The remote workspace keeps reconnecting.')
  assert.equal(row.diagnostic_count, 2)
  assert.equal(row.plugin_version, '0.3.2')
  const stored = JSON.parse(row.payload)
  assert.equal(stored.extraTopLevel, undefined)
  assert.equal(stored.entries.length, 2)
  assert.equal(stored.includeDiagnostics, true)

  const withoutDiagnostics = await worker.fetch(feedbackRequest(feedback({
    message: 'Please add dark theme.', includeDiagnostics: false, entries: batch().entries,
  })), e)
  assert.equal(withoutDiagnostics.status, 200)
  assert.deepEqual(await withoutDiagnostics.json(), { ok: true, accepted: true, diagnosticCount: 0 })
  assert.equal(JSON.parse(db.feedback[1].payload).entries.length, 0)

  assert.equal((await worker.fetch(new Request('https://collector.example/admin/feedback'), e)).status, 401)
  const admin = await worker.fetch(new Request('https://collector.example/admin/feedback?limit=1', {
    headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
  }), e)
  assert.equal(admin.status, 200)
  const listed = await admin.json()
  assert.equal(listed.feedback.length, 1)
  assert.equal(listed.feedback[0].message, 'Please add dark theme.')
  assert.equal(listed.feedback[0].diagnosticCount, 0)
  assert.deepEqual(listed.feedback[0].entries, [])
})

test('prune removes expired rows and trims oldest rows to the storage cap', async () => {
  const db = new FakeD1()
  const now = Date.parse('2026-12-24T12:00:00.000Z')
  const payload = 'x'.repeat(600_000)
  db.insert({ received_at: '2026-12-01T00:00:00.000Z', plugin_version: '0.3.2', platform: null, entry_count: 1, payload })
  db.insert({ received_at: '2026-12-23T00:00:00.000Z', plugin_version: '0.3.2', platform: null, entry_count: 1, payload })
  db.insert({ received_at: '2026-12-24T00:00:00.000Z', plugin_version: '0.3.2', platform: null, entry_count: 1, payload })
  db.insert({ received_at: '2026-12-24T01:00:00.000Z', plugin_version: '0.3.2', platform: null, entry_count: 1, payload })
  db.insertFeedback({ received_at: '2026-12-01T00:00:00.000Z', plugin_version: '0.3.2', platform: null, message: 'old feedback', diagnostic_count: 0, payload: '{}' })
  db.insertFeedback({ received_at: '2026-12-24T00:50:00.000Z', plugin_version: '0.3.2', platform: null, message: 'recent feedback', diagnostic_count: 0, payload: '{}' })
  const result = await prune(env(db, { RETENTION_DAYS: '14', MAX_STORAGE_BYTES: '1000000' }), now)
  assert.equal(result.deletedExpired, 1)
  assert.equal(result.deletedFeedbackExpired, 1)
  assert.equal(db.rows.length, 1)
  assert.equal(db.feedback.length, 1)
  assert.equal(db.feedback[0].message, 'recent feedback')
  assert.equal(db.rows[0].received_at, '2026-12-24T01:00:00.000Z')
  assert.ok(result.remainingBytes <= 1_000_000)
  assert.ok(result.deletedForSize >= 2)
})

test('scheduled handler delegates pruning to waitUntil', async () => {
  const db = new FakeD1()
  let pending
  const done = new Promise(resolve => {
    worker.scheduled({}, env(db), {
      waitUntil(promise) {
        pending = promise
        Promise.resolve(promise).then(resolve)
      },
    })
  })
  await done
  await pending
  assert.ok(pending instanceof Promise)
})
