import { Context } from '@deepseek-ai/cordis'
import { Peer } from '@deepseek-ai/dsh-client-connection'
import Gateway from '@deepseek-ai/dsh-api-gateway'
import RemoteAccess from '@deepseek-ai/dsh-api-remote-access'
import Registry from '@deepseek-ai/dsh-typert-registry'
import { describe, expect, it } from 'vitest'
import { HarnessRemoteBridge } from '../src/harness-remote-bridge.js'
import { TypertGatewaySwitch } from '../src/typert-gateway-switch.js'
import type { TypertGatewayLike } from '../src/typert-gateway-contract.js'

// Exercise the installed RC.1 implementation, including its Peer identity check.
describe('Harness RC.1 authenticated carrier', () => {
  it('isolates event replies and ends all carrier access with its admitted Peer', async () => {
    const ctx = new Context()
    try {
      await ctx.plugin(Registry).await()
      await ctx.plugin(RemoteAccess).await()
      await ctx.plugin(Gateway).await()
      const gateway = ctx.get('typertGateway') as Gateway
      gateway.registerRemoteEvents(async function* (signal) {
        if (!signal.aborted) await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
      }, { home: '/fixture' })
      const peerA = new Peer(ctx, { principal: { kind: 'owner' } })
      const peerB = new Peer(ctx, { principal: { kind: 'owner' } })
      const switching = new TypertGatewaySwitch(gateway as unknown as TypertGatewayLike)
      const a = switching.local(peerA)
      // Creating B after the switch installs must still capture the original Host.
      switching.install()
      switching.selectRemote({ invoke: async () => { throw new Error('recursion') }, dispatch: async () => { throw new Error('recursion') }, open: async () => { throw new Error('recursion') } })
      const b = switching.local(peerB)
      const control = new AbortController()
      const streamA = (await a.open('$events', { args: {} }, control.signal))[Symbol.asyncIterator]()
      const streamB = (await b.open('$events', { args: {} }, control.signal))[Symbol.asyncIterator]()
      const readyA = (await streamA.next()).value as { clientId: string }
      await streamB.next()
      const payload = { args: { clientId: readyA.clientId, eventId: '00000000-0000-4000-8000-000000000001', outcome: { kind: 'next' } } }
      expect(await b.dispatch('$events/result', payload, control.signal)).toMatchObject({ ok: false, error: { code: 'gateway/interactions-forbidden' } })
      const access = (await a.open('remoteAccess/follow', { args: {} }, control.signal))[Symbol.asyncIterator]()
      expect((await access.next()).value).toMatchObject({ type: 'baseline', owner: true })
      a.dispose = () => peerA.dispose()
      await new HarnessRemoteBridge(a, async () => undefined).closeAll()
      expect(await a.dispatch('session/list', { args: {} }, control.signal)).toMatchObject({ ok: false, error: { code: 'gateway/peer-disposed' } })
      await expect(a.invoke({ namespace: 'session', method: 'list', args: {}, peer: peerB })).rejects.toMatchObject({ code: 'gateway/peer-disposed' })
      await expect(a.open('$events', { args: {} }, control.signal)).rejects.toMatchObject({ code: 'gateway/peer-disposed' })
      expect(peerB.signal.aborted).toBe(false)
      control.abort()
      await Promise.all([streamA.return?.(), streamB.return?.(), access.return?.()])
      switching.restore()
    } finally { await ctx.fiber.dispose() }
  })

  it('requires the per-connection owner Peer to allow the forwarded-event stream', async () => {
    const ctx = new Context()
    try {
      await ctx.plugin(Registry).await()
      await ctx.plugin(RemoteAccess).await()
      await ctx.plugin(Gateway).await()
      const gateway = ctx.get('typertGateway') as Gateway
      gateway.registerRemoteEvents(async function* (signal) {
        if (!signal.aborted) await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
      }, { home: '/fixture' })
      const control = new AbortController()
      const switching = new TypertGatewaySwitch(gateway as unknown as TypertGatewayLike)
      // Host tunnel connections must receive a Peer that permits interactions.
      // A Peer created with interactions 'none' cannot open `$events` on the
      // 0.3 Gateway, which strands every remote page in the Connection
      // controller's endless reconnect loop while the transport stays up.
      const silent = new Peer(ctx, { principal: { kind: 'owner' }, interactions: 'none' })
      await expect(switching.local(silent).open('$events', { args: {} }, control.signal))
        .rejects.toMatchObject({ code: 'gateway/interactions-forbidden' })
      const answering = new Peer(ctx, { principal: { kind: 'owner' } })
      const stream = (await switching.local(answering).open('$events', { args: {} }, control.signal))[Symbol.asyncIterator]()
      expect((await stream.next()).value).toMatchObject({ type: 'ready', host: { home: '/fixture' } })
      await stream.return?.()
      await answering.dispose()
      await silent.dispose()
      control.abort()
    } finally { await ctx.fiber.dispose() }
  })
})
