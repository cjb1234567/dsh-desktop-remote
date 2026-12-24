/**
 * Cloudflare Worker entry for the DSH Desktop Remote diagnostics collector.
 *
 * Routes:
 *   POST /upload         authenticated JSON batch ingestion (Bearer UPLOAD_TOKEN)
 *   POST /feedback       authenticated feedback + optional diagnostics (Bearer UPLOAD_TOKEN)
 *   GET  /admin          static admin console (token entered in the page)
 *   GET  /admin/batches  bounded recent-batch inspection (Bearer ADMIN_TOKEN)
 *   GET  /admin/feedback bounded recent-feedback inspection (Bearer ADMIN_TOKEN)
 *   GET  /health         liveness probe (no data)
 *
 * Scheduled handler prunes rows older than RETENTION_DAYS and trims the oldest
 * rows when payload bytes exceed MAX_STORAGE_BYTES. D1 does not do either
 * automatically. No raw diagnostics or credentials are written to Worker logs.
 */

import { ADMIN_PAGE_HTML } from './admin-page.js'

const MAX_BODY_BYTES = 512 * 1024
const MAX_ENTRIES = 200
const MAX_MESSAGE_CHARS = 4_000
const MAX_TOTAL_MESSAGE_CHARS = 64 * 1024
const MAX_FEEDBACK_MESSAGE_CHARS = 4_000
const MAX_FEEDBACK_ROWS = 1_000
const DEFAULT_RETENTION_DAYS = 14
const DEFAULT_MAX_STORAGE_BYTES = 3_500_000_000
const LEVELS = new Set(['debug', 'info', 'warn', 'error'])
const SOURCE_PATTERN = /^[A-Za-z0-9._-]{1,64}$/
const MIN_TOKEN_LENGTH = 16

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (request.method === 'GET' && url.pathname === '/health') {
      return json({ ok: true })
    }
    if ((url.pathname === '/admin' || url.pathname === '/admin/') && request.method === 'GET') {
      return new Response(ADMIN_PAGE_HTML, {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
          'x-content-type-options': 'nosniff',
          'x-frame-options': 'DENY',
          'referrer-policy': 'no-referrer',
          'permissions-policy': 'camera=(), microphone=(), geolocation=()',
        },
      })
    }
    if (url.pathname === '/upload') {
      if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, { allow: 'POST' })
      return handleUpload(request, env)
    }
    if (url.pathname === '/feedback') {
      if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, { allow: 'POST' })
      return handleFeedback(request, env)
    }
    if (url.pathname === '/admin/batches') {
      if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405, { allow: 'GET' })
      return handleAdminBatches(request, env, url)
    }
    if (url.pathname === '/admin/feedback') {
      if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405, { allow: 'GET' })
      return handleAdminFeedback(request, env, url)
    }
    return json({ error: 'not_found' }, 404)
  },

  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(prune(env))
  },
}

async function handleUpload(request, env) {
  if (!usableSecret(env.UPLOAD_TOKEN)) {
    return json({ error: 'collector_not_configured' }, 503)
  }
  if (!(await authorized(request, env.UPLOAD_TOKEN))) {
    return json({ error: 'unauthorized' }, 401, { 'www-authenticate': 'Bearer' })
  }
  const contentType = (request.headers.get('content-type') ?? '').split(';', 1)[0].trim().toLowerCase()
  if (contentType !== 'application/json') {
    return json({ error: 'unsupported_media_type' }, 415)
  }
  const declaredLength = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return json({ error: 'payload_too_large' }, 413)
  }
  const raw = await request.text()
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) {
    return json({ error: 'payload_too_large' }, 413)
  }
  let body
  try {
    body = JSON.parse(raw)
  } catch {
    return json({ error: 'invalid_json' }, 400)
  }
  const batch = validateBatch(body)
  if (batch instanceof Error) {
    return json({ error: 'invalid_batch', message: batch.message }, 400)
  }
  try {
    await env.DB.prepare(
      'INSERT INTO batches (received_at, plugin_version, platform, entry_count, payload) VALUES (?, ?, ?, ?, ?)',
    ).bind(
      new Date().toISOString(),
      batch.pluginVersion,
      batch.platform ?? null,
      batch.entries.length,
      JSON.stringify(batch),
    ).run()
    return json({ accepted: batch.entries.length })
  } catch (error) {
    console.error('diagnostics insert failed', error instanceof Error ? error.message : 'unknown error')
    return json({ error: 'storage_unavailable' }, 503)
  }
}

async function handleAdminBatches(request, env, url) {
  if (!usableSecret(env.ADMIN_TOKEN)) {
    return json({ error: 'admin_not_configured' }, 503)
  }
  if (!(await authorized(request, env.ADMIN_TOKEN))) {
    return json({ error: 'unauthorized' }, 401, { 'www-authenticate': 'Bearer' })
  }
  const rawLimit = Number.parseInt(url.searchParams.get('limit') ?? '20', 10)
  const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, rawLimit)) : 20
  const beforeValue = url.searchParams.get('before')
  const before = beforeValue === null ? undefined : Number.parseInt(beforeValue, 10)
  try {
    const statement = Number.isFinite(before)
      ? env.DB.prepare('SELECT id, received_at, plugin_version, platform, entry_count, payload FROM batches WHERE id < ? ORDER BY id DESC LIMIT ?').bind(before, limit)
      : env.DB.prepare('SELECT id, received_at, plugin_version, platform, entry_count, payload FROM batches ORDER BY id DESC LIMIT ?').bind(limit)
    const result = await statement.all()
    const rows = result.results ?? []
    const batches = rows.map(row => ({
      id: row.id,
      receivedAt: row.received_at,
      pluginVersion: row.plugin_version,
      platform: row.platform,
      entryCount: row.entry_count,
      payload: parseStoredPayload(row.payload),
    }))
    return json({
      batches,
      ...(rows.length === limit ? { nextBefore: rows[rows.length - 1].id } : {}),
    })
  } catch (error) {
    console.error('diagnostics query failed', error instanceof Error ? error.message : 'unknown error')
    return json({ error: 'storage_unavailable' }, 503)
  }
}

async function handleFeedback(request, env) {
  if (!usableSecret(env.UPLOAD_TOKEN)) return json({ error: 'collector_not_configured' }, 503)
  if (!(await authorized(request, env.UPLOAD_TOKEN))) {
    return json({ error: 'unauthorized' }, 401, { 'www-authenticate': 'Bearer' })
  }
  const contentType = (request.headers.get('content-type') ?? '').split(';', 1)[0].trim().toLowerCase()
  if (contentType !== 'application/json') return json({ error: 'unsupported_media_type' }, 415)
  const declaredLength = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return json({ error: 'payload_too_large' }, 413)
  }
  const raw = await request.text()
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) {
    return json({ error: 'payload_too_large' }, 413)
  }
  let body
  try {
    body = JSON.parse(raw)
  } catch {
    return json({ error: 'invalid_json' }, 400)
  }
  const feedback = validateFeedback(body)
  if (feedback instanceof Error) return json({ error: 'invalid_feedback', message: feedback.message }, 400)
  try {
    await env.DB.prepare(
      'INSERT INTO feedback (received_at, plugin_version, platform, message, diagnostic_count, payload) VALUES (?, ?, ?, ?, ?, ?)',
    ).bind(
      new Date().toISOString(),
      feedback.pluginVersion,
      feedback.platform ?? null,
      feedback.message,
      feedback.entries.length,
      JSON.stringify(feedback),
    ).run()
    return json({ ok: true, accepted: true, diagnosticCount: feedback.entries.length })
  } catch (error) {
    console.error('feedback insert failed', error instanceof Error ? error.message : 'unknown error')
    return json({ error: 'storage_unavailable' }, 503)
  }
}

async function handleAdminFeedback(request, env, url) {
  if (!usableSecret(env.ADMIN_TOKEN)) return json({ error: 'admin_not_configured' }, 503)
  if (!(await authorized(request, env.ADMIN_TOKEN))) {
    return json({ error: 'unauthorized' }, 401, { 'www-authenticate': 'Bearer' })
  }
  const rawLimit = Number.parseInt(url.searchParams.get('limit') ?? '20', 10)
  const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, rawLimit)) : 20
  const beforeValue = url.searchParams.get('before')
  const before = beforeValue === null ? undefined : Number.parseInt(beforeValue, 10)
  try {
    const statement = Number.isFinite(before)
      ? env.DB.prepare('SELECT id, received_at, plugin_version, platform, message, diagnostic_count, payload FROM feedback WHERE id < ? ORDER BY id DESC LIMIT ?').bind(before, limit)
      : env.DB.prepare('SELECT id, received_at, plugin_version, platform, message, diagnostic_count, payload FROM feedback ORDER BY id DESC LIMIT ?').bind(limit)
    const result = await statement.all()
    const rows = result.results ?? []
    const feedback = rows.map(row => ({
      id: row.id,
      receivedAt: row.received_at,
      pluginVersion: row.plugin_version,
      platform: row.platform,
      message: row.message,
      diagnosticCount: row.diagnostic_count,
      entries: parseStoredPayload(row.payload)?.entries ?? [],
    }))
    return json({ feedback, ...(rows.length === limit ? { nextBefore: rows[rows.length - 1].id } : {}) })
  } catch (error) {
    console.error('feedback query failed', error instanceof Error ? error.message : 'unknown error')
    return json({ error: 'storage_unavailable' }, 503)
  }
}

export async function prune(env, now = Date.now()) {
  const days = positiveInteger(env.RETENTION_DAYS, DEFAULT_RETENTION_DAYS, 1, 3650)
  const maxBytes = positiveInteger(env.MAX_STORAGE_BYTES, DEFAULT_MAX_STORAGE_BYTES, 1024 * 1024, 4_000_000_000)
  const cutoff = new Date(now - days * 24 * 60 * 60 * 1000).toISOString()
  const expired = await env.DB.prepare('DELETE FROM batches WHERE received_at < ?').bind(cutoff).run()
  let deletedExpired = changes(expired)
  const expiredFeedback = await env.DB.prepare('DELETE FROM feedback WHERE received_at < ?').bind(cutoff).run()
  let deletedFeedbackExpired = changes(expiredFeedback)
  const cappedFeedback = await env.DB.prepare(
    `DELETE FROM feedback WHERE id NOT IN (SELECT id FROM feedback ORDER BY id DESC LIMIT ${MAX_FEEDBACK_ROWS})`,
  ).run()
  let deletedFeedbackForLimit = changes(cappedFeedback)
  let deletedForSize = 0
  let remainingBytes = await storageBytes(env)
  while (remainingBytes > maxBytes) {
    const oldest = await env.DB.prepare(
      'SELECT id, LENGTH(CAST(payload AS BLOB)) AS bytes FROM batches ORDER BY id ASC LIMIT 500',
    ).all()
    const candidates = oldest.results ?? []
    let excess = remainingBytes - maxBytes
    let deleteThrough
    for (const row of candidates) {
      deleteThrough = row.id
      excess -= Number(row.bytes ?? 0)
      if (excess <= 0) break
    }
    if (deleteThrough === undefined) break
    const removed = await env.DB.prepare('DELETE FROM batches WHERE id <= ?').bind(deleteThrough).run()
    deletedForSize += changes(removed)
    remainingBytes = await storageBytes(env)
  }
  return { deletedExpired, deletedFeedbackExpired, deletedFeedbackForLimit, deletedForSize, remainingBytes }
}

function validateBatch(value) {
  if (!isRecord(value)) return new Error('body must be an object')
  if (value.schemaVersion !== 1) return new Error('unsupported schemaVersion')
  if (typeof value.pluginVersion !== 'string' || value.pluginVersion.trim() === '' || value.pluginVersion.length > 64) {
    return new Error('pluginVersion must be a non-empty string')
  }
  if (value.platform !== undefined && (typeof value.platform !== 'string' || value.platform.length > 64)) {
    return new Error('platform must be a string')
  }
  if (!Array.isArray(value.entries) || value.entries.length < 1 || value.entries.length > MAX_ENTRIES) {
    return new Error('entries must contain 1 to 200 items')
  }
  const entries = validateEntries(value.entries)
  if (entries instanceof Error) return entries
  return {
    schemaVersion: 1,
    pluginVersion: value.pluginVersion,
    ...(value.platform === undefined ? {} : { platform: value.platform }),
    entries,
  }
}

function validateEntries(items) {
  if (!Array.isArray(items)) return new Error('entries must be an array')
  let totalChars = 0
  const entries = []
  for (const item of items) {
    if (!isRecord(item)) return new Error('each entry must be an object')
    if (Object.keys(item).some(key => !['t', 'level', 'source', 'message'].includes(key))) {
      return new Error('entry contains unsupported fields')
    }
    if (typeof item.t !== 'string' || item.t.length < 1 || item.t.length > 64) {
      return new Error('entry t must be a short string')
    }
    if (!LEVELS.has(item.level)) return new Error('entry level is invalid')
    if (typeof item.source !== 'string' || !SOURCE_PATTERN.test(item.source)) {
      return new Error('entry source is invalid')
    }
    if (typeof item.message !== 'string' || item.message.length < 1 || item.message.length > MAX_MESSAGE_CHARS) {
      return new Error('entry message is invalid')
    }
    totalChars += item.message.length
    if (totalChars > MAX_TOTAL_MESSAGE_CHARS) return new Error('entries exceed text limit')
    entries.push({ t: item.t, level: item.level, source: item.source, message: item.message })
  }
  return entries
}

function validateFeedback(value) {
  if (!isRecord(value)) return new Error('body must be an object')
  if (value.schemaVersion !== 1) return new Error('unsupported schemaVersion')
  if (typeof value.pluginVersion !== 'string' || value.pluginVersion.trim() === '' || value.pluginVersion.length > 64) {
    return new Error('pluginVersion must be a non-empty string')
  }
  if (value.platform !== undefined && (typeof value.platform !== 'string' || value.platform.length > 64)) {
    return new Error('platform must be a string')
  }
  if (typeof value.message !== 'string') return new Error('message must be a string')
  const message = value.message.trim()
  if (message.length < 1 || message.length > MAX_FEEDBACK_MESSAGE_CHARS) {
    return new Error('message must contain 1 to 4000 characters')
  }
  if (value.includeDiagnostics !== undefined && typeof value.includeDiagnostics !== 'boolean') {
    return new Error('includeDiagnostics must be a boolean')
  }
  const includeDiagnostics = value.includeDiagnostics !== false
  let entries = []
  if (includeDiagnostics) {
    if (!Array.isArray(value.entries) || value.entries.length > MAX_ENTRIES) {
      return new Error('entries must contain at most 200 items')
    }
    const validated = validateEntries(value.entries)
    if (validated instanceof Error) return validated
    entries = validated
  }
  return {
    schemaVersion: 1,
    pluginVersion: value.pluginVersion,
    ...(value.platform === undefined ? {} : { platform: value.platform }),
    message,
    includeDiagnostics,
    entries,
  }
}

async function authorized(request, expected) {
  const header = request.headers.get('authorization') ?? ''
  if (!header.startsWith('Bearer ')) return false
  return constantTimeEqual(header.slice('Bearer '.length), expected)
}

async function constantTimeEqual(provided, expected) {
  const encoder = new TextEncoder()
  const [left, right] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(provided)),
    crypto.subtle.digest('SHA-256', encoder.encode(expected)),
  ])
  const a = new Uint8Array(left)
  const b = new Uint8Array(right)
  let difference = 0
  for (let index = 0; index < a.length; index += 1) difference |= a[index] ^ b[index]
  return difference === 0
}

async function storageBytes(env) {
  const row = await env.DB.prepare(
    'SELECT COALESCE(SUM(LENGTH(CAST(payload AS BLOB))), 0) AS bytes FROM batches',
  ).first()
  return Number(row?.bytes ?? 0)
}

function usableSecret(value) {
  return typeof value === 'string' && value.length >= MIN_TOKEN_LENGTH
}

function positiveInteger(value, fallback, min, max) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback
  return Math.min(max, Math.max(min, Math.floor(parsed)))
}

function changes(result) {
  return Number(result?.meta?.changes ?? 0)
}

function parseStoredPayload(value) {
  if (typeof value !== 'string') return null
  try { return JSON.parse(value) } catch { return null }
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...headers,
    },
  })
}
