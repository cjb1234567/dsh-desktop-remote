import { runScenarios } from '../../../scripts/test-scenarios.mjs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { AsyncLocalStorage } from 'node:async_hooks'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as remotePlugin from '../src/index.js'
import type { Config } from '../src/config.js'
import type { ControlRouteHandler } from '../src/control-route.js'

const directories: string[] = []
const disabledAgentDomains = { codex: { enabled: false }, acp: { enabled: false } }

afterEach(async () => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })))
})

describe('Cordis plugin lifecycle', () => {
  it('applies owner-targeted volatile edits outside HMR, suppresses self writes, and closes root-disabled listeners', async () => {
    const dshHome = await mkdtemp(join(tmpdir(), 'dsh-desktop-remote-volatile-'))
    directories.push(dshHome)
    vi.stubEnv('DSH_HOME', dshHome)
    const reservation = createServer()
    await new Promise<void>(resolve => reservation.listen(0, '127.0.0.1', resolve))
    const port = (reservation.address() as { port: number }).port
    await new Promise<void>((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()))
    let config: Config = { lan: { enabled: false, bindAddress: '127.0.0.1', port, accessToken: 'volatile-listener-test-secret' } }
    const ctx = new Context()
    const hmr = new AsyncLocalStorage<boolean>()
    ctx.provide('hmr', { executing: hmr } as never)
    let owner!: Awaited<ReturnType<typeof ctx.plugin>>
    const emit = () => {
      const target = Object.create(owner.ctx) as Context
      ;(target as Context & { [Context.filter]: (candidate: Context) => boolean })[Context.filter] = candidate => candidate.fiber === owner
      ctx.emit(target, 'loader/volatile-update', [[]])
    }
    const replace = vi.fn(async (value: Config) => {
      expect(hmr.getStore()).toBeUndefined()
      config = value
      emit()
    })
    ctx.provide('settings', { register: () => ({ get: () => config, replace }) } as never)
    ctx.provide('typertGateway', typertGateway())
    let handler!: ControlRouteHandler
    ctx.provide('connection', { rpc: { handle: (_channel: string, value: ControlRouteHandler) => {
      handler = value
      return async () => undefined
    } } } as never)
    owner = await ctx.plugin(remotePlugin, config)
    const call = (endpoint: string, payload: unknown = {}) => handler(endpoint, payload, new AbortController().signal)
    try {
      await vi.waitFor(() => expect(ctx.dshDesktopRemote.hostStatus().online).toBe(false))
      const firstHost = ctx.dshDesktopRemote
      hmr.run(true, () => { config = { ...config, lan: { ...config.lan, enabled: true } }; emit() })
      await vi.waitFor(() => expect(ctx.dshDesktopRemote.hostStatus().online).toBe(true))
      expect(ctx.dshDesktopRemote).not.toBe(firstHost)
      expect(replace).not.toHaveBeenCalled()
      await expect(call('lan.settings.get')).resolves.toMatchObject({ ok: true, value: {
        listener: { configured: true, listening: true, address: '127.0.0.1', port },
      } })
      const liveHost = ctx.dshDesktopRemote
      const close = vi.spyOn(liveHost, 'close')
      // This write emits the exact same Loader notification. The observer must
      // not duplicate replacement, await itself, or retain the HMR transaction.
      await expect(hmr.run(true, () => call('lan.settings.set', { enabled: false }))).resolves.toMatchObject({ ok: true })
      expect(close).toHaveBeenCalledTimes(1)
      await expect(call('lan.settings.get')).resolves.toMatchObject({ ok: true, value: { listener: { listening: false } } })
      hmr.run(true, () => { config = { ...config, enabled: false, lan: { ...config.lan, enabled: true } }; emit() })
      await vi.waitFor(async () => expect(await call('lan.settings.get')).toMatchObject({ ok: true, value: { config: { enabled: true }, listener: { configured: false, listening: false } } }))
      hmr.run(true, () => { config = { ...config, enabled: true, terminal: { enabled: false } }; emit() })
      await vi.waitFor(() => expect(ctx.dshDesktopRemote.hostStatus().online).toBe(true))
      // Real network endpoint, not just optimistic configuration flags.
      // Discovery is public metadata; the shared token is proved inside Noise.
      const response = await fetch(`http://127.0.0.1:${port}/lan/v1/host`)
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ deviceId: expect.any(String) })
    } finally { await owner.dispose(); await ctx.fiber.dispose() }
  })

  it('keeps LAN authority local and rejects public Server changes', async () => {
    const dshHome = await mkdtemp(join(tmpdir(), 'dsh-remote-server-switch-'))
    directories.push(dshHome)
    vi.stubEnv('DSH_HOME', dshHome)
    let config: Config = { ...disabledAgentDomains, serverUrl: 'https://old.example.com' }
    let handler!: ControlRouteHandler
    let oldRequestSignal: AbortSignal | null | undefined
    const requests: string[] = []
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input)
      requests.push(url)
      if (url === 'https://old.example.com/api/v1/auth/oauth/providers') {
        oldRequestSignal = init?.signal
        return new Promise<Response>((_resolve, reject) => {
          oldRequestSignal!.addEventListener('abort', () => reject(oldRequestSignal!.reason), { once: true })
        })
      }
      if (url === 'https://new.example.com/api/v1/auth/oauth/providers') {
        return Response.json({ items: [{ id: 'github', displayName: 'GitHub',
          startUrl: '/api/v1/auth/oauth/github/start', qrStartUrl: '/api/v1/auth/oauth/qr/start?provider=github' }] })
      }
      return Response.json({ error: { code: 'AUTHORIZATION_REQUIRED', message: 'Sign in required' } }, { status: 401 })
    }))
    const ctx = new Context()
    ctx.provide('settings', { register: () => ({
      get: () => config, replace: async (value: Config) => { config = value },
    }) } as never)
    ctx.provide('typertGateway', typertGateway())
    ctx.provide('connection', { rpc: { handle: (_channel: string, value: ControlRouteHandler) => {
      handler = value
      return async () => undefined
    } } } as never)
    const fiber = await ctx.plugin(remotePlugin, config)
    const call = (endpoint: string, payload: unknown = {}) => handler(endpoint, payload, new AbortController().signal)
    try {
      await vi.waitFor(() => { expect(ctx.dshDesktopRemoteClient.status().mode).toBe('local') })
      const host = ctx.dshDesktopRemote, client = ctx.dshDesktopRemoteClient
      await expect(call('settings.server.set', { serverUrl: 'https://new.example.com/' })).resolves.toMatchObject({ ok: false })
      await expect(call('client.account.providers')).resolves.toMatchObject({ ok: false })
      expect(ctx.dshDesktopRemote).toBe(host)
      expect(ctx.dshDesktopRemoteClient).toBe(client)
      expect(requests).toEqual([])
      expect(oldRequestSignal).toBeUndefined()
    } finally {
      await fiber.dispose()
      await ctx.fiber.dispose()
    }
  })

  it('registers and removes LAN tools live without replacing the runtime', async () => {
    const dshHome = await mkdtemp(join(tmpdir(), 'dsh-desktop-remote-tools-'))
    directories.push(dshHome)
    vi.stubEnv('DSH_HOME', dshHome)
    let config: Config = { ...disabledAgentDomains, remoteTools: { enabled: false } }
    const ctx = new Context()
    const registered = new Map<string, unknown>()
    ctx.provide('tools', { register: (definition: { name: string }) => {
      registered.set(definition.name, definition)
      return () => { registered.delete(definition.name) }
    } } as never)
    ctx.provide('settings', { register: () => ({
      get: () => config, replace: async (value: Config) => { config = value },
    }) } as never)
    ctx.provide('typertGateway', typertGateway())
    let handler!: ControlRouteHandler
    ctx.provide('connection', { rpc: { handle: (_channel: string, value: ControlRouteHandler) => {
      handler = value
      return async () => undefined
    } } } as never)
    const fiber = await ctx.plugin(remotePlugin, config)
    try {
      await vi.waitFor(() => expect(ctx.dshDesktopRemoteClient.status().mode).toBe('local'))
      const client = ctx.dshDesktopRemoteClient
      expect(registered.size).toBe(0)
      for (const enabled of [true, false, true]) {
        await expect(handler('settings.development.set', { remoteToolsEnabled: enabled }, new AbortController().signal))
          .resolves.toMatchObject({ ok: true })
        expect(registered.size).toBe(enabled ? 11 : 0)
        expect([...registered.keys()].every(name => name.startsWith('lan_'))).toBe(true)
        expect(ctx.dshDesktopRemoteClient).toBe(client)
      }
    } finally { await fiber.dispose(); await ctx.fiber.dispose() }
    expect(registered.size).toBe(0)
  })

  it('keeps its control entry while another Remote plugin owns the Gateway, then resumes', async () => {
    const dshHome = await mkdtemp(join(tmpdir(), 'dsh-desktop-remote-suspended-'))
    directories.push(dshHome)
    vi.stubEnv('DSH_HOME', dshHome)
    const ctx = new Context()
    const upstream = { close: vi.fn() }
    const disposeUpstream = ctx.provide('dshRemote', upstream as never) as () => void
    ctx.provide('settings', settings({}))
    const gateway = typertGateway()
    const nativeInvoke = (gateway as { invoke: unknown }).invoke
    ctx.provide('typertGateway', gateway)
    let handler!: ControlRouteHandler
    ctx.provide('connection', { rpc: { handle: (_channel: string, value: ControlRouteHandler) => {
      handler = value
      return async () => undefined
    } } } as never)
    const fiber = await ctx.plugin(remotePlugin, { ...disabledAgentDomains, deviceName: 'suspended host' })
    try {
      // The plugin fiber stays active and serves a control shell that tells the
      // client why remote mode is paused, without capturing the Gateway.
      await vi.waitFor(() => expect(handler).toBeDefined())
      await expect(handler('status', {}, new AbortController().signal)).resolves.toMatchObject({
        ok: true,
        value: { mode: 'local', available: false, statusNotice: 'UPSTREAM_CONFLICT' },
      })
      expect(ctx.get('dshDesktopRemote', false)).toBeUndefined()
      expect(ctx.get('dshRemote', false)).toBe(upstream)
      expect((gateway as { invoke: unknown }).invoke).toBe(nativeInvoke)
      expect(upstream.close).not.toHaveBeenCalled()

      // Upstream leaves: the suspended shell retries and activates in place
      // instead of requiring the user to re-enable this plugin.
      disposeUpstream()
      await vi.waitFor(() => expect(ctx.dshDesktopRemote.currentIdentity()).toBeDefined(), { timeout: 5_000 })
      expect(upstream.close).not.toHaveBeenCalled()
    } finally { await fiber.dispose(); await ctx.fiber.dispose() }
  })

  it('yields to the services published by ds-harness-remote 0.6', async () => {
    await runScenarios(['dsHarnessRemote', 'dsHarnessRemoteClient'].map(service => ({
      name: service,
      run: async () => {
        const dshHome = await mkdtemp(join(tmpdir(), `dsh-desktop-remote-${service}-`))
        directories.push(dshHome)
        vi.stubEnv('DSH_HOME', dshHome)
        const ctx = new Context()
        const upstream = { close: vi.fn() }
        const disposeUpstream = ctx.provide(service as never, upstream as never) as () => void
        ctx.provide('settings', settings({}))
        const gateway = typertGateway()
        const nativeInvoke = (gateway as { invoke: unknown }).invoke
        ctx.provide('typertGateway', gateway)
        let handler!: ControlRouteHandler
        ctx.provide('connection', { rpc: { handle: (_channel: string, value: ControlRouteHandler) => {
          handler = value
          return async () => undefined
        } } } as never)
        const fiber = await ctx.plugin(remotePlugin, { ...disabledAgentDomains, deviceName: 'suspended host' })
        try {
          await vi.waitFor(() => expect(handler).toBeDefined())
          await expect(handler('status', {}, new AbortController().signal)).resolves.toMatchObject({
            ok: true,
            value: { mode: 'local', available: false, statusNotice: 'UPSTREAM_CONFLICT' },
          })
          expect(ctx.get('dshDesktopRemote', false)).toBeUndefined()
          expect(ctx.get(service, false)).toBe(upstream)
          expect((gateway as { invoke: unknown }).invoke).toBe(nativeInvoke)
          expect(upstream.close).not.toHaveBeenCalled()
        } finally {
          disposeUpstream()
          await fiber.dispose()
          await ctx.fiber.dispose()
        }
      },
    })))
  })

  it('pauses beside a later upstream owner, restores its Gateway chain, and resumes', async () => {
    const dshHome = await mkdtemp(join(tmpdir(), 'dsh-desktop-remote-late-upstream-'))
    directories.push(dshHome)
    vi.stubEnv('DSH_HOME', dshHome)
    const ctx = new Context()
    ctx.provide('settings', settings({}))
    const gateway = { invoke: vi.fn(async () => 'local'), dispatchRpc: vi.fn(async () => ({ ok: true })),
      openWireStream: vi.fn(async () => (async function* () {})()) }
    const nativeInvoke = gateway.invoke
    ctx.provide('typertGateway', gateway as never)
    let handler!: ControlRouteHandler
    ctx.provide('connection', { rpc: { handle: (_channel: string, value: ControlRouteHandler) => {
      handler = value
      return async () => undefined
    } } } as never)
    const fiber = await ctx.plugin(remotePlugin, { ...disabledAgentDomains, deviceName: 'late upstream host' })
    const upstream = { close: vi.fn() }
    let disposeUpstream: (() => void) | undefined
    try {
      await vi.waitFor(() => expect(ctx.dshDesktopRemote.currentIdentity()).toBeDefined())
      disposeUpstream = ctx.provide('dshRemoteClient', upstream as never) as () => void
      await vi.waitFor(() => expect(ctx.get('dshDesktopRemote', false)).toBeUndefined())
      await vi.waitFor(async () => expect(await handler('status', {}, new AbortController().signal)).toMatchObject({
        ok: true,
        value: { statusNotice: 'UPSTREAM_CONFLICT' },
      }))
      expect(upstream.close).not.toHaveBeenCalled()
      // Suspension must release this plugin's Gateway wrapper so the later owner
      // keeps the outer chain.
      expect(gateway.invoke).toBe(nativeInvoke)

      disposeUpstream()
      await vi.waitFor(() => expect(ctx.dshDesktopRemote.currentIdentity()).toBeDefined(), { timeout: 5_000 })
      expect(upstream.close).not.toHaveBeenCalled()
    } finally {
      disposeUpstream?.()
      await fiber.dispose()
      await ctx.fiber.dispose()
    }
  })

  it('treats only a live upstream row as the Gateway owner', async () => {
    const dshHome = await mkdtemp(join(tmpdir(), 'dsh-desktop-remote-upstream-row-'))
    directories.push(dshHome)
    vi.stubEnv('DSH_HOME', dshHome)
    await runScenarios([
      { name: 'disabled row', disabled: true, configEnabled: undefined, fiber: undefined },
      { name: 'config disabled', disabled: false, configEnabled: false, fiber: { state: 2 } },
      { name: 'enabled but never mounted', disabled: false, configEnabled: undefined, fiber: undefined },
      { name: 'crashed row', disabled: false, configEnabled: undefined, fiber: { state: 3 } },
    ].map(scenario => ({ name: scenario.name, run: async () => {
      const ctx = new Context()
      const entry = {
        id: 'upstream',
        disabled: scenario.disabled,
        fiber: scenario.fiber,
        options: {
          id: 'upstream',
          name: 'ds-harness-remote',
          config: { enabled: scenario.configEnabled !== false },
        },
      }
      ctx.provide('loader', { entries: () => [entry], update: vi.fn() } as never)
      ctx.provide('settings', settings({}))
      ctx.provide('typertGateway', typertGateway())
      ctx.provide('connection', { rpc: { handle: vi.fn(() => async () => undefined) } } as never)
      const fiber = await ctx.plugin(remotePlugin, { ...disabledAgentDomains, deviceName: 'row host' })
      try {
        await vi.waitFor(() => expect(ctx.dshDesktopRemote.currentIdentity()).toBeDefined())
      } finally { await fiber.dispose(); await ctx.fiber.dispose() }
    } })))
  })

  it('treats a live upstream Loader fiber as the Gateway owner', async () => {
    const dshHome = await mkdtemp(join(tmpdir(), 'dsh-desktop-remote-live-row-'))
    directories.push(dshHome)
    vi.stubEnv('DSH_HOME', dshHome)
    const ctx = new Context()
    const entry = { id: 'upstream', disabled: false, fiber: { state: 1 }, options: {
      id: 'upstream', name: 'ds-harness-remote', config: { enabled: true },
    } }
    ctx.provide('loader', { entries: () => [entry], update: vi.fn() } as never)
    ctx.provide('settings', settings({}))
    ctx.provide('typertGateway', typertGateway())
    let handler!: ControlRouteHandler
    ctx.provide('connection', { rpc: { handle: (_channel: string, value: ControlRouteHandler) => {
      handler = value
      return async () => undefined
    } } } as never)
    const fiber = await ctx.plugin(remotePlugin, { ...disabledAgentDomains, deviceName: 'live row host' })
    try {
      await vi.waitFor(() => expect(handler).toBeDefined())
      await expect(handler('status', {}, new AbortController().signal)).resolves.toMatchObject({
        ok: true,
        value: { statusNotice: 'UPSTREAM_CONFLICT' },
      })
      expect(ctx.get('dshDesktopRemote', false)).toBeUndefined()
    } finally { await fiber.dispose(); await ctx.fiber.dispose() }
  })
  it('does not block Harness startup while runtime services are unavailable', async () => {
    const ctx = new Context()
    const fiber = await ctx.plugin(remotePlugin, { ...disabledAgentDomains, deviceName: 'Cordis pending host' })

    expect(fiber.state).toBe(2)
    expect(fiber.inject).toEqual({})
    expect(ctx.get('dshDesktopRemote')).toBeUndefined()

    await fiber.dispose()
    await ctx.fiber.dispose()
  })

  it('loads against Typert and disposes its runtime', async () => {
    const dshHome = await mkdtemp(join(tmpdir(), 'dsh-remote-cordis-'))
    directories.push(dshHome)
    vi.stubEnv('DSH_HOME', dshHome)

    const ctx = new Context()
    let identityReadyWhenControlRegistered: boolean | undefined
    ctx.provide('settings', settings({ deviceName: 'Cordis test host' }))
    ctx.provide('typertGateway', typertGateway())
    ctx.provide('connection', connection(() => {
      try {
        ctx.dshDesktopRemote.currentIdentity()
        identityReadyWhenControlRegistered = true
      } catch {
        identityReadyWhenControlRegistered = false
      }
    }))
    const fiber = await ctx.plugin(remotePlugin, { ...disabledAgentDomains, deviceName: 'Cordis test host' })

    await vi.waitFor(() => {
      expect(ctx.dshDesktopRemote.currentIdentity()).toMatchObject({ name: 'Cordis test host' })
      expect(ctx.dshDesktopRemote.diagnostics()).toMatchObject({
        loaded: true,
        capabilities: expect.arrayContaining(['harness.remote.v1', 'harness.remote.transfer.v1']),
      })
    })
    expect(identityReadyWhenControlRegistered).toBe(false)

    await fiber.dispose()
    expect(ctx.get('dshDesktopRemote')).toBeUndefined()
    await ctx.fiber.dispose()
  })

  it('waits for Desktop connection before activating even when Typert is ready', async () => {
    const dshHome = await mkdtemp(join(tmpdir(), 'dsh-remote-late-connection-'))
    directories.push(dshHome)
    vi.stubEnv('DSH_HOME', dshHome)

    const ctx = new Context()
    const handle = vi.fn(() => async () => undefined)
    ctx.provide('settings', settings({ deviceName: 'Cordis delayed connection host' }))
    ctx.provide('typertGateway', typertGateway())
    const fiber = await ctx.plugin(remotePlugin, { ...disabledAgentDomains, deviceName: 'Cordis delayed connection host' })

    expect(ctx.get('dshDesktopRemote')).toBeUndefined()
    ctx.provide('connection', { rpc: { handle } } as never)
    await vi.waitFor(() => {
      expect(ctx.dshDesktopRemote.currentIdentity()).toMatchObject({ name: 'Cordis delayed connection host' })
    })
    expect(handle).toHaveBeenCalledWith('/dsh-desktop-remote', expect.any(Function), {
      authority: 'loopback',
    })

    await fiber.dispose()
    expect(ctx.get('dshDesktopRemote')).toBeUndefined()
    await ctx.fiber.dispose()
  })

  it('loads a TUI Host against the v0.1.2 Typert Remote Gateway without a Desktop connection service', async () => {
    const dshHome = await mkdtemp(join(tmpdir(), 'dsh-remote-alpha-cordis-'))
    directories.push(dshHome)
    vi.stubEnv('DSH_HOME', dshHome)
    let requestSignal: AbortSignal | null | undefined
    const fetchMock = vi.fn<typeof fetch>(async (_input, init) => {
      requestSignal = init?.signal
      return new Promise<Response>((_resolve, reject) => {
        requestSignal!.addEventListener('abort', () => reject(requestSignal!.reason), { once: true })
      })
    })
    vi.stubGlobal('fetch', fetchMock)

    const ctx = new Context()
    ctx.provide('commands', { register: vi.fn(() => vi.fn()) })
    ctx.provide('tuiCommandTrees', { register: vi.fn(() => vi.fn()) })
    ctx.provide('tuiScenes', { register: vi.fn(() => vi.fn()), open: vi.fn(() => true) })
    ctx.provide('settings', settings({ deviceName: 'Cordis alpha host' }))
    ctx.provide('typertGateway', {
      invoke: vi.fn(async () => undefined),
      dispatchRpc: vi.fn(async () => ({ ok: true, value: undefined })),
      openWireStream: vi.fn(async () => (async function* () { return })()),
      wireStream: {
        open: vi.fn(async () => (async function* () { return })()),
        failure: vi.fn(() => ({ code: 'internal', message: 'failed', details: {} })),
      },
    } as never)
    const fiber = await ctx.plugin(remotePlugin, { ...disabledAgentDomains, deviceName: 'Cordis alpha host' })

    try {
      await vi.waitFor(() => {
        expect(ctx.dshDesktopRemote.currentIdentity()).toMatchObject({ name: 'Cordis alpha host' })
        expect(ctx.dshDesktopRemote.diagnostics()).toMatchObject({ loaded: true, serverConfigured: false })
        expect(fetchMock).not.toHaveBeenCalled()
      })
      expect(ctx.get('dshDesktopRemoteClient')).toBeUndefined()

      await fiber.dispose()
      expect(requestSignal).toBeUndefined()
      expect(ctx.get('dshDesktopRemote')).toBeUndefined()
    } finally {
      await fiber.dispose()
      await ctx.fiber.dispose()
    }
  })

  it('keeps a carrier-less Desktop unavailable even when legacy ApiProxy is provided', async () => {
    const dshHome = await mkdtemp(join(tmpdir(), 'dsh-remote-late-apiproxy-'))
    directories.push(dshHome)
    vi.stubEnv('DSH_HOME', dshHome)

    const ctx = new Context()
    const handlers: Array<{
      channel: string
      handler: (endpoint: string, payload: unknown, signal: AbortSignal) => Promise<unknown>
      disposed: boolean
    }> = []
    ctx.provide('settings', settings({ deviceName: 'Cordis delayed rc.2 host' }))
    ctx.provide('typertGateway', { invoke: vi.fn() } as never)
    ctx.provide('connection', {
      rpc: {
        handle: vi.fn((channel: string, handler: typeof handlers[number]['handler']) => {
          const entry = { channel, handler, disposed: false }
          handlers.push(entry)
          return async () => { entry.disposed = true }
        }),
      },
    } as never)
    const fiber = await ctx.plugin(remotePlugin, { ...disabledAgentDomains, deviceName: 'Cordis delayed rc.2 host' })

    expect(ctx.get('dshDesktopRemote')).toBeUndefined()
    expect(handlers).toHaveLength(1)
    expect(handlers[0]?.channel).toBe('/dsh-desktop-remote')
    await expect(handlers[0]?.handler('status', {}, new AbortController().signal)).resolves.toMatchObject({
      ok: true,
      value: {
        mode: 'local',
        available: false,
        hostAuthorizationAvailable: false,
      },
    })
    ctx.provide('apiProxy', {} as never)
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(ctx.get('dshDesktopRemote')).toBeUndefined()
    expect(handlers[0]?.disposed).toBe(false)

    await fiber.dispose()
    expect(ctx.get('dshDesktopRemote')).toBeUndefined()
    await ctx.fiber.dispose()
  })
})


function settings(value: Record<string, unknown>) {
  return {
    configure: () => () => undefined,
    // These tests exercise Harness registration/disposal, not installed Agent
    // CLIs. Keep optional processes out of the fixture (including the bundled
    // CodeX fallback, which is discoverable even with an isolated PATH).
    describe: () => [{ ns: 'dsh-desktop-remote', value: {
      ...disabledAgentDomains,
      ...value,
    } }],
    replace: vi.fn(async () => undefined),
  } as never
}

type ControlHandler = (endpoint: string, payload: unknown, signal: AbortSignal) => Promise<unknown>

function connection(onHandle?: () => void) {
  return {
    rpc: {
      handle: vi.fn(() => {
        onHandle?.()
        return async () => undefined
      }),
    },
  } as never
}

function typertGateway() {
  return { invoke: vi.fn(async () => undefined), dispatchRpc: vi.fn(async () => ({ ok: true })), openWireStream: vi.fn(async () => (async function* () {})()) } as never
}
