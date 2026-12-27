import { once } from 'node:events'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createServer, get } from 'node:http'
import { connect, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { generateKeyPair } from '@dsh-remote/crypto'
import { createEvent } from '@dsh-remote/protocol'
import { ClientModeRuntime } from '../src/client-runtime.js'
import { uploadDroppedFile } from '../src/client/workspace-drop.js'
import { unwrapControlResult } from '../src/client/control-result.js'
import { WorkspaceUploadHost, WORKSPACE_UPLOAD_CHUNK } from '../src/workspace-upload.js'
import { resolveConfig } from '../src/config.js'
import { ConnectionController } from '../src/connection-controller.js'
import { HarnessRemoteBridge } from '../src/harness-remote-bridge.js'
import { IdentityStore, identityFingerprint } from '../src/identity-store.js'
import { LanHostListener } from '../src/lan-host.js'
import { SafeLogger } from '../src/logging.js'
import { RpcError, RpcRouter } from '../src/rpc-router.js'
import { ClientServerApi } from '../src/server-api.js'
import { ServerCredentialStore } from '../src/server-credentials.js'
import type { TypertGatewayRequest, TypertRpcResult } from '../src/typert-gateway-contract.js'

const cleanups: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

// Relay only the fixture's two LAN endpoints. Keep the WebSocket open when
// dropping replies: closing it would exercise ordinary socket loss instead.
async function faultProxy(port: number) {
  const sockets = new Set<Socket>()
  function track(socket: Socket) {
    sockets.add(socket)
    socket.on('error', () => socket.destroy())
    socket.once('close', () => sockets.delete(socket))
  }
  let upstream: Socket | undefined
  const fault = { stallDiscovery: false, discoveries: 0, loseReplies: () => upstream!.pause() }
  const host = '127.0.0.1'
  const proxy = createServer((req, res) => {
    if (req.url !== '/lan/v1/host') { res.writeHead(404).end(); return }
    fault.discoveries++
    if (fault.stallDiscovery) {
      fault.stallDiscovery = false
      return // Client must hit its own discovery deadline before retrying.
    }
    get({ host, port, path: '/lan/v1/host', agent: false }, reply => {
      res.writeHead(reply.statusCode!)
      reply.pipe(res)
    }).on('error', () => res.destroy())
  })
  proxy.on('connection', track)
  proxy.on('upgrade', (req, socket, head) => {
    if (req.url !== '/lan/v1/connect') { socket.destroy(); return }
    const peer = connect(port, host)
    upstream = peer
    track(peer)
    peer.once('close', () => socket.destroy())
    socket.once('close', () => peer.destroy())
    peer.write(`GET /lan/v1/connect HTTP/1.1\r\nHost: ${host}:${port}\r\n`)
    for (const [name, value] of Object.entries(req.headers)) {
      if (name !== 'host') peer.write(`${name}: ${value}\r\n`)
    }
    peer.write('\r\n')
    peer.write(head)
    socket.pipe(peer).pipe(socket)
  })
  proxy.listen(0, host)
  await once(proxy, 'listening')
  cleanups.push(async () => {
    const closed = once(proxy, 'close')
    proxy.close()
    for (const socket of sockets) socket.destroy()
    await closed
  })
  const address = proxy.address()
  if (!address || typeof address === 'string') throw new Error('Missing test proxy port')
  return { port: address.port, fault }
}

async function setup(uploadRoot?: string, withProxy = false) {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-desktop-remote-runtime-'))
  cleanups.push(() => rm(directory, { recursive: true, force: true }))
  const hostStore = new IdentityStore({ directory: join(directory, 'host') })
  const clientStore = new IdentityStore({ directory: join(directory, 'client') })
  const host = await hostStore.loadOrCreate('Host')
  const logger = new SafeLogger({ debug() {}, info() {}, warn() {}, error() {} })
  const business = {
    capabilities: vi.fn((): readonly string[] => ['harness.remote.v1']),
    dispatch: vi.fn(async (_endpoint: string, _payload: unknown): Promise<TypertRpcResult> => ({ ok: true, value: 'remote' })),
  }
  const accepted: string[] = []
  const controller = new ConnectionController(hostStore, (context, send) => {
    accepted.push(context.connectionId)
    const bridge = new HarnessRemoteBridge({
      invoke: async () => 'remote',
      dispatch: (endpoint, payload) => business.dispatch(endpoint, payload),
      open: async () => { throw new Error('Streams are not used by this fixture') },
      failure: () => ({ code: 'INTERNAL_ERROR', message: 'Business dispatch failed', details: {} }),
      supportsCarrier: true,
    }, (event, data) => send(createEvent(event, data)))
    return new RpcRouter(128, logger, undefined, bridge, () => business.capabilities(),
      undefined, undefined, undefined, undefined, undefined, uploadRoot === undefined ? undefined
        : new WorkspaceUploadHost(async id => id === 'remote-session' ? uploadRoot : undefined, undefined, context.transportMode))
  }, logger)
  cleanups.push(() => controller.close())
  const lan = { ...resolveConfig({ lan: { accessToken: 'runtime-test-token' } }, {}).lan,
    enabled: true, bindAddress: '127.0.0.1', port: 0, heartbeatIntervalMs: 10_000 }
  const listener = new LanHostListener(lan, hostStore, controller, logger)
  cleanups.push(() => listener.close())
  await listener.start()
  const proxy = withProxy ? await faultProxy(listener.status().port!) : undefined
  const configuredId = 'configured-navigation-id'
  const config = resolveConfig({
    deviceName: 'Client',
    lan: { ...lan, ...(proxy && { heartbeatIntervalMs: 100, connectTimeoutMs: 500 }), port: listener.status().port!, hosts: [{
      id: configuredId, name: 'Configured Host', host: '127.0.0.1', port: proxy?.port ?? listener.status().port!,
      // Anchor the real Host key as an imported connection URL would.
      identityFingerprint: identityFingerprint(host.publicKey),
    }] },
    reconnect: { initialDelayMs: 100, maxDelayMs: 1000, jitter: 0 },
  }, {})
  const localInvoke = vi.fn(async (_request: TypertGatewayRequest) => 'local')
  const gateway = {
    invoke: localInvoke,
    dispatchRpc: async (): Promise<TypertRpcResult> => ({ ok: true, value: 'local' }),
    openWireStream: async () => { throw new Error('Streams are not used by this fixture') },
  }
  const server = new ClientServerApi('https://server.invalid', new ServerCredentialStore(join(directory, 'credentials')),
    async () => { throw new Error('LAN runtime must not contact an account Server') })
  cleanups.push(async () => server.close())
  const runtime = new ClientModeRuntime(config, clientStore, server, gateway, logger)
  cleanups.push(() => runtime.close())
  await runtime.start()
  return { runtime, gateway, localInvoke, host, hostStore, clientStore, business, controller, listener, configuredId, accepted, fault: proxy?.fault }
}

const query = { namespace: 'session', method: 'list', args: {} }

describe('LAN runtime authenticated selection and recovery', () => {
  it.each(['silent heartbeat loss', 'stalled discovery'] as const)('restores the remote Gateway after %s', async scenario => {
    const s = await setup(undefined, true)
    await s.runtime.setMode('remote', s.configuredId)
    await expect(s.gateway.invoke(query)).resolves.toBe('remote')
    const fault = s.fault!
    if (scenario === 'silent heartbeat loss') fault.loseReplies()
    else {
      fault.stallDiscovery = true
      await s.controller.closeConnection(s.accepted[0]!, 'TRANSPORT_CLOSED')
    }
    await vi.waitFor(() => expect(s.runtime.status().connected).toBe(false), { interval: 10, timeout: 2000 })
    await expect(s.gateway.invoke(query)).rejects.toMatchObject({ code: 'remote/disconnected' })
    await vi.waitFor(() => expect(s.runtime.status()).toMatchObject({
      connected: true, mode: 'remote', recoveryGeneration: 1, connectedHostDeviceId: s.host.deviceId,
      connectedTargetDeviceId: s.configuredId,
    }), { timeout: 3000 })
    expect(fault.discoveries).toBe(scenario === 'stalled discovery' ? 3 : 2)
    expect(s.accepted).toHaveLength(2)
    expect(s.accepted[1]).not.toBe(s.accepted[0])
    await expect(s.gateway.invoke(query)).resolves.toBe('remote')
    expect(s.business.dispatch).toHaveBeenCalledTimes(2)
    expect(s.localInvoke).not.toHaveBeenCalled()
  })

  it('uploads dropped bytes to the selected session only and lists the committed, non-overwriting reference via the remote Gateway', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-drop-'))
    cleanups.push(() => rm(root, { recursive: true, force: true }))
    const s = await setup(root)
    s.business.capabilities.mockReturnValue(['harness.remote.v1', 'workspace.upload.v1', 'workspace.upload.binary.v1'])
    const status = await s.runtime.setMode('remote', s.configuredId)
    const selection = status.uploadSelection as string
    expect(status.remoteFeatures).toMatchObject({ binaryUpload: true })
    const signal = AbortSignal.timeout(30_000)
    const control = async <T,>(endpoint: string, payload: unknown) => {
      const value = unwrapControlResult(await s.runtime.handleControl(endpoint, payload, signal), 'failed')
      if (endpoint === 'workspace.upload.open') {
        const params = (payload as { params: { uploadId: string } }).params
        expect(value).toEqual({ uploadId: params.uploadId, chunkBytes: WORKSPACE_UPLOAD_CHUNK })
      }
      return value as T
    }
    const bytes = Uint8Array.from({ length: WORKSPACE_UPLOAD_CHUNK + 13 }, (_, i) => i % 256)
    const file = new File([bytes], 'report.zip')
    await writeFile(join(root, file.name), 'original')
    const upload = (id: string, check = () => {}) => uploadDroppedFile(file, id, selection, control, check, () => {})
    await expect(upload('remote-session')).resolves.toBe('@"./report (1).zip"')
    expect(await readFile(join(root, file.name), 'utf8')).toBe('original')
    expect((await readFile(join(root, 'report (1).zip'))).equals(bytes)).toBe(true)
    await expect(upload('unknown')).rejects.toThrow()
    const controller = new AbortController()
    await expect(uploadDroppedFile(file, 'remote-session', selection, control,
      () => controller.signal.throwIfAborted(), () => controller.abort())).rejects.toThrow()
    s.business.dispatch.mockImplementationOnce(async (endpoint, payload) => {
      expect(endpoint).toBe('workspaceFiles/list')
      expect(payload).toEqual({ args: { workspaceFileScopeId: 'remote-session', path: root } })
      return { ok: true, value: await readdir(root) }
    })
    await expect(s.gateway.invoke({ namespace: 'workspaceFiles', method: 'list', args: {
      workspaceFileScopeId: 'remote-session', path: root,
    } })).resolves.toEqual(['report (1).zip', 'report.zip'])
    expect(s.localInvoke).not.toHaveBeenCalled()
    await s.runtime.setMode('local')
    await expect(upload('remote-session')).rejects.toMatchObject({ code: 'REMOTE_NOT_CONNECTED' })
    await s.runtime.setMode('remote', s.configuredId)
    await expect(upload('remote-session')).rejects.toMatchObject({ code: 'REMOTE_NOT_CONNECTED' })
  })

  it('pins the real Host only after encrypted capability discovery succeeds and routes the configured selection remotely', async () => {
    const s = await setup()
    const discoveryPins: unknown[] = []
    s.business.capabilities.mockImplementationOnce(() => {
      discoveryPins.push(s.clientStore.trustedPeer(s.host.deviceId))
      throw new RpcError('FEATURE_NOT_SUPPORTED', 'Capability discovery rejected')
    })
    await expect(s.runtime.setMode('remote', s.configuredId)).rejects.toMatchObject({ code: 'FEATURE_NOT_SUPPORTED' })
    expect(discoveryPins).toEqual([undefined])
    expect(s.runtime.status()).toMatchObject({ mode: 'local', connected: false })
    const reloaded = new IdentityStore({ directory: s.clientStore.directory })
    await reloaded.loadOrCreate('Client')
    expect(reloaded.listTrustedPeers()).toEqual([])
    expect(s.hostStore.isTrusted(s.clientStore.current().deviceId, s.clientStore.current().publicKey)).toBe(true)

    s.business.capabilities.mockImplementationOnce(() => {
      expect(s.clientStore.trustedPeer(s.host.deviceId)).toBeUndefined()
      expect(s.controller.connectionCount()).toBe(1)
      return ['harness.remote.v1']
    })
    expect(s.configuredId).not.toBe(s.host.deviceId)
    await expect(s.runtime.setMode('remote', s.configuredId)).resolves.toMatchObject({
      mode: 'remote', connected: true, transport: 'LAN', connectedTargetDeviceId: s.configuredId,
      connectedHostDeviceId: s.host.deviceId, target: { deviceId: s.configuredId, name: 'Configured Host' },
      remoteFeatures: { remoteGateway: true },
    })
    await reloaded.loadOrCreate('Client')
    expect(reloaded.trustedPeer(s.host.deviceId)?.publicKey).toBe(s.host.publicKey)
    expect(reloaded.trustedPeer(s.configuredId)).toBeUndefined()
    await expect(s.gateway.invoke(query)).resolves.toBe('remote')
    expect(s.business.dispatch).toHaveBeenCalledWith('session/list', { args: {} })
    expect(s.localInvoke).not.toHaveBeenCalled()
  })

  it('recovers a transient socket loss without replaying a pending mutation and cancels recovery on explicit local selection', async () => {
    const s = await setup()
    await s.runtime.setMode('remote', s.configuredId)
    const entered = deferred<void>()
    const release = deferred<void>()
    cleanups.push(async () => release.resolve())
    s.business.dispatch.mockImplementationOnce(async () => {
      entered.resolve()
      await release.promise
      return { ok: true, value: 'committed-once' }
    })
    const pending = s.gateway.invoke({ namespace: 'session', method: 'prompt', args: { text: 'once' } })
    const rejected = expect(pending).rejects.toMatchObject({ code: 'TRANSPORT_CLOSED' })
    await entered.promise
    await s.controller.closeConnection(s.accepted[0]!, 'TRANSPORT_CLOSED')
    release.resolve()
    await rejected
    await vi.waitFor(() => expect(s.runtime.status()).toMatchObject({ connected: true, mode: 'remote', recoveryGeneration: 1 }))
    expect(s.accepted).toHaveLength(2)
    await expect(s.gateway.invoke(query)).resolves.toBe('remote')
    expect(s.business.dispatch.mock.calls.map(([endpoint]) => endpoint)).toEqual(['session/prompt', 'session/list'])
    expect(s.localInvoke).not.toHaveBeenCalled()

    const recovering = deferred<Promise<Record<string, unknown>>>()
    s.business.capabilities.mockImplementationOnce(() => {
      recovering.resolve(s.runtime.setMode('local'))
      return ['harness.remote.v1']
    })
    await s.controller.closeConnection(s.accepted[1]!, 'TRANSPORT_CLOSED')
    await expect(recovering.promise).resolves.toMatchObject({ mode: 'local', connected: false, recoveryGeneration: 1 })
    await vi.waitFor(() => expect(s.controller.connectionCount()).toBe(0))
    await expect(s.gateway.invoke(query)).resolves.toBe('local')
    expect(s.runtime.status()).toMatchObject({ mode: 'local', connected: false, recoveryGeneration: 1 })
    expect(s.business.dispatch).toHaveBeenCalledTimes(2)
  })

  it('rejects a changed key for the pinned Host identity before accepting another encrypted business connection', async () => {
    const s = await setup()
    await s.runtime.setMode('remote', s.configuredId)
    const originalKey = s.host.publicKey
    await s.runtime.setMode('local')
    await vi.waitFor(() => expect(s.controller.connectionCount()).toBe(0))
    Object.assign(s.host, generateKeyPair())
    await expect(s.runtime.setMode('remote', s.configuredId)).rejects.toMatchObject({ code: 'PEER_IDENTITY_MISMATCH' })
    expect(s.runtime.status()).toMatchObject({ mode: 'local', connected: false })
    expect(s.accepted).toHaveLength(1)
    expect(s.business.capabilities).toHaveBeenCalledOnce()
    expect(s.business.dispatch).not.toHaveBeenCalled()
    const reloaded = new IdentityStore({ directory: s.clientStore.directory })
    await reloaded.loadOrCreate('Client')
    expect(reloaded.trustedPeer(s.host.deviceId)?.publicKey).toBe(originalKey)
    await expect(s.gateway.invoke(query)).resolves.toBe('local')
  })
})
