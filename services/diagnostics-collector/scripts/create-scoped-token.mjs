#!/usr/bin/env node
/**
 * Read the one-time full-access Cloudflare token from KeePassXC through its CLI
 * in memory, use it to create a least-privilege project token, and write ONLY
 * the restricted token to the repository's gitignored development env file
 * `.env.development` (never included in the plugin package).
 *
 * The full-access token is never written to any file, environment variable,
 * command argument, log, or stdout. Only the KeePassXC database path, optional
 * key-file path and exact entry title are passed to keepassxc-cli.
 *
 * Example:
 *   node scripts/create-scoped-token.mjs \
 *     --database "D:\path\to\vault.kdbx" \
 *     --key-file "D:\path\to\keyfile.keyx" \
 *     --no-password \
 *     --entry "cloudflare-full-access-token"
 */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, writeFile, chmod } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const scriptsDir = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(scriptsDir, '../../..')
const projectEnvPath = resolve(repoRoot, '.env.development')
const apiBase = 'https://api.cloudflare.com/client/v4'
const TOKEN_NAME = 'dsh-diag-collector-deploy'
const options = parseArguments(process.argv.slice(2))
const fullToken = await readKeePassSecret(options)
const accounts = await cf('/accounts', fullToken)
const accountId = selectAccount(accounts)
const groups = await permissionGroups(fullToken)
const selected = [
  findGroup(groups, ['Workers Editor', 'Workers Scripts Edit', 'Workers Scripts Write'], 'Workers Editor/Workers Scripts Edit'),
  findGroup(groups, ['D1 Edit', 'D1 Write'], 'D1 Edit'),
  findGroup(groups, ['Account Settings Read'], 'Account Settings Read'),
]
const existing = await cf('/user/tokens', fullToken)
if (Array.isArray(existing) && existing.some(token => token.name === TOKEN_NAME && token.status === 'active')) {
  throw new Error(`A token named ${TOKEN_NAME} already exists. Use/update that token or remove it before creating a new one.`)
}
const created = await cf('/user/tokens', fullToken, {
  method: 'POST',
  body: JSON.stringify({
    name: TOKEN_NAME,
    policies: [{
      effect: 'allow',
      resources: { [`com.cloudflare.api.account.${accountId}`]: '*' },
      permission_groups: selected.map(group => ({ id: group.id })),
    }],
  }),
})
if (!created || typeof created.value !== 'string') throw new Error('Cloudflare did not return the new token value.')
await cf('/user/tokens/verify', created.value)

const previous = existsSync(projectEnvPath) ? await readFile(projectEnvPath, 'utf8') : ''
const lines = previous.split(/\r?\n/).filter(line => line.trim() !== '')
const replacements = new Map([
  ['CLOUDFLARE_API_TOKEN', created.value],
  ['CLOUDFLARE_ACCOUNT_ID', accountId],
])
const next = []
let tokenWritten = false
let accountWritten = false
for (const line of lines) {
  const key = line.split('=', 1)[0].trim()
  if (key === 'CLOUDFLARE_API_TOKEN') {
    next.push(`CLOUDFLARE_API_TOKEN=${replacements.get(key)}`)
    tokenWritten = true
  } else if (key === 'CLOUDFLARE_ACCOUNT_ID') {
    next.push(`CLOUDFLARE_ACCOUNT_ID=${replacements.get(key)}`)
    accountWritten = true
  } else {
    next.push(line)
  }
}
if (!tokenWritten) next.push(`CLOUDFLARE_API_TOKEN=${created.value}`)
if (!accountWritten) next.push(`CLOUDFLARE_ACCOUNT_ID=${accountId}`)
await writeFile(projectEnvPath, `${next.join('\n')}\n`, { mode: 0o600 })
await chmod(projectEnvPath, 0o600).catch(() => undefined)

console.log(JSON.stringify({
  created: TOKEN_NAME,
  tokenId: created.id,
  accountId,
  permissions: selected.map(group => group.name),
  storedIn: projectEnvPath,
  verified: true,
}, null, 2))

function parseArguments(argv) {
  const result = { cli: process.env.KEEPASSXC_CLI ?? (process.platform === 'win32' ? 'keepassxc-cli.exe' : 'keepassxc-cli'), noPassword: false }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--no-password') { result.noPassword = true; continue }
    if (['--database', '--key-file', '--entry', '--cli'].includes(arg)) {
      const value = argv[index + 1]
      if (value === undefined || value.startsWith('--')) throw new Error(`Missing value for ${arg}.`)
      index += 1
      if (arg === '--database') result.database = value
      if (arg === '--key-file') result.keyFile = value
      if (arg === '--entry') result.entry = value
      if (arg === '--cli') result.cli = value
      continue
    }
    throw new Error(`Unknown option: ${arg}`)
  }
  for (const field of ['database', 'entry']) {
    if (!result[field]) throw new Error(`Missing required --${field === 'database' ? 'database' : 'entry'} option.`)
  }
  return result
}

async function readKeePassSecret(input) {
  const args = ['show', '-s', '-a', 'password']
  if (input.keyFile) args.push('--key-file', input.keyFile)
  if (input.noPassword) args.push('--no-password')
  args.push(input.database, input.entry)
  let stdout
  try {
    const result = await execFileAsync(input.cli, args, {
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer: 256 * 1024,
    })
    stdout = result.stdout
  } catch (error) {
    // Never print stdout/stderr: they may contain vault-related output.
    const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown'
    throw new Error(`KeePassXC credential lookup failed (${code}). Use GUI/Auto-Type or check the database, key file and exact entry title.`)
  }
  const value = stdout.replace(/[\r\n]+$/, '')
  if (value === '') throw new Error('KeePassXC returned an empty credential; refusing to continue.')
  return value
}

function selectAccount(accounts) {
  if (!Array.isArray(accounts) || accounts.length === 0) throw new Error('No Cloudflare account is accessible with this token.')
  if (accounts.length === 1) return accounts[0].id
  throw new Error(`Multiple accounts found; choose one before creating the token: ${accounts.map(a => `${a.name} (${a.id})`).join(', ')}`)
}

function findGroup(groups, preferredNames, label) {
  for (const name of preferredNames) {
    const match = groups.find(group => group.name === name || group.meta?.label === name)
    if (match) return match
  }
  const related = groups.filter(group => /Worker|D1|Account Settings/i.test(`${group.name ?? ''} ${group.meta?.label ?? ''}`))
  throw new Error(`Could not find permission group ${label}. Related groups: ${related.map(group => group.name).join(', ')}`)
}

async function permissionGroups(token) {
  const result = await cf('/user/tokens/permission_groups', token)
  if (Array.isArray(result)) return result
  if (Array.isArray(result?.groups)) return result.groups
  throw new Error('Cloudflare returned an unexpected permission groups response.')
}

async function cf(path, token, init = {}) {
  let response
  try {
    response = await fetch(`${apiBase}${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${token}`,
        ...(init.body ? { 'content-type': 'application/json' } : {}),
      },
    })
  } catch {
    throw new Error(`Cloudflare request failed for ${init.method ?? 'GET'} ${path}.`)
  }
  const text = await response.text()
  let payload
  try { payload = JSON.parse(text) } catch { throw new Error(`Cloudflare returned non-JSON (${response.status}) for ${path}.`) }
  if (!response.ok || payload.success !== true) {
    const message = Array.isArray(payload.errors) ? payload.errors.map(error => error.message).filter(Boolean).join('; ') : ''
    throw new Error(`Cloudflare API ${init.method ?? 'GET'} ${path} failed (${response.status})${message ? `: ${message}` : ''}`)
  }
  return payload.result
}
