import { afterEach, expect, it, vi } from 'vitest'
import { installClientPluginRouteFetch } from '../src/client/lifecycle.js'
import { preferRemoteFiles } from '../src/client/remote-sidebar.js'
import type { RemoteStatus } from '../src/client/types.js'

const baseUrl = 'http://localhost/app/'
const cleanups: Array<() => void> = []

it('keeps the local file provider out of remote sessions across disconnect and restores it on exit or disposal', () => {
  let push!: (status: RemoteStatus) => void
  const stop = vi.fn()
  const original = (id: string) => id !== 'disabled'
  const routing: boolean[] = []
  const reconcile = () => { routing.push(sidebar.isTabEnabled('editor')) }
  const sidebar = { isTabEnabled: original, registerFileIcon: () => { reconcile(); return reconcile } }
  const local = { mode: 'local' } as RemoteStatus
  const remote = { mode: 'remote', connected: true } as RemoteStatus
  const dispose = preferRemoteFiles(sidebar, {
    getSnapshot: () => local, subscribe: fn => { push = fn; fn(local); return stop }, close() {},
  })
  push(remote)
  expect(sidebar.isTabEnabled('disabled')).toBe(false)
  expect(sidebar.isTabEnabled('other')).toBe(true)
  push({ ...remote, connected: false })
  push({ ...local, controlUnavailable: true })
  expect(sidebar.isTabEnabled('editor')).toBe(false)
  push(local)
  expect(sidebar.isTabEnabled).toBe(original)
  push(remote)
  dispose()
  expect(stop).toHaveBeenCalledOnce()
  expect(sidebar.isTabEnabled).toBe(original)
  expect(routing).toEqual([false, true, false, true])
})
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!()
  vi.unstubAllGlobals()
  vi.resetModules()
})

function fixture() {
  const sessions = { list: { getSnapshot: () => ({ ids: [], phase: 'ready' }) } }
  const original = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input), baseUrl)
    if (url.pathname.endsWith('/status')) {
      const request = JSON.parse(String(init?.body))
      return Response.json({ type: 'server-response', rpcId: request.rpcId, result: { ok: true, value: { mode: 'local' } } })
    }
    return Response.json({ local: true })
  })
  const target = { fetch: original as typeof fetch }
  const install = () => {
    const dispose = installClientPluginRouteFetch(target, baseUrl, sessions)
    cleanups.push(dispose)
    return dispose
  }
  return { target, original, install }
}

it('keeps module registration and factory materialization free of fetch authority side effects', async () => {
  const original = vi.fn<typeof fetch>()
  let definition: { factory: (require: (id: string) => unknown) => unknown } | undefined
  const target = { fetch: original, __ModuleLoader__: { load: (value: typeof definition) => { definition = value } } }
  vi.stubGlobal('window', target)
  vi.stubGlobal('document', { baseURI: baseUrl })
  await import('../src/client.js')
  expect(target.fetch).toBe(original)
  expect(definition).toBeDefined()
  const React = await import('react')
  const exports = definition!.factory(id => {
    if (id === 'react') return React
    throw new Error(`Unexpected module request: ${id}`)
  }) as { apply: unknown }
  expect(typeof exports.apply).toBe('function')
  expect(target.fetch).toBe(original)
})

it('owns the route override only while active and installs a fresh override on re-enable', async () => {
  const { target, original, install } = fixture()
  const disable = install()
  const first = target.fetch
  expect(first).not.toBe(original)
  await target.fetch('api/bot', { method: 'POST', body: '{}' })
  expect(original).toHaveBeenCalledTimes(2)
  disable()
  disable()
  expect(target.fetch).toBe(original)
  original.mockClear()
  await target.fetch('api/bot', { method: 'POST', body: '{}' })
  expect(original).toHaveBeenCalledTimes(1)
  const disableAgain = install()
  expect(target.fetch).not.toBe(first)
  original.mockClear()
  await target.fetch('api/bot', { method: 'POST', body: '{}' })
  expect(original).toHaveBeenCalledTimes(2)
  disableAgain()
  expect(target.fetch).toBe(original)
})

it('retires its authority inside a later plugin wrapper without replacing that wrapper', async () => {
  const { target, original, install } = fixture()
  const disable = install()
  const retained = target.fetch
  const otherPlugin = vi.fn<typeof fetch>((input, init) => retained(input, init))
  target.fetch = otherPlugin
  disable()
  expect(target.fetch).toBe(otherPlugin)
  await target.fetch('api/bot', { method: 'POST', body: '{}' })
  expect(otherPlugin).toHaveBeenCalledTimes(1)
  expect(original).toHaveBeenCalledTimes(1)
  expect(original).toHaveBeenCalledWith('api/bot', { method: 'POST', body: '{}' })

  const disableNewGeneration = install()
  original.mockClear()
  await target.fetch('api/bot', { method: 'POST', body: '{}' })
  expect(original).toHaveBeenCalledTimes(2)
  disableNewGeneration()
  expect(target.fetch).toBe(otherPlugin)
})

it('aborts in-flight intercepted operations at disablement without replaying against local authority', async () => {
  const { target, original, install } = fixture()
  let finishStatus!: (response: Response) => void
  let statusRequest: { rpcId: string } | undefined
  original.mockImplementation(async (_input, init) => {
    statusRequest = JSON.parse(String(init?.body))
    return new Promise<Response>(resolve => { finishStatus = resolve })
  })
  const disable = install()
  const pending = target.fetch('api/bot', { method: 'POST', body: '{}' })
  const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  expect(original).toHaveBeenCalledTimes(1)
  const requestSignal = original.mock.calls[0]![1]!.signal!
  disable()
  expect(requestSignal.aborted).toBe(true)
  finishStatus(Response.json({ type: 'server-response', rpcId: statusRequest!.rpcId, result: { ok: true, value: { mode: 'local' } } }))
  await rejected
  expect(original).toHaveBeenCalledTimes(1)
})

it('preserves caller cancellation and leaves unrelated fetches outside the plugin lifetime', async () => {
  const { target, original, install } = fixture()
  const disable = install()
  const caller = new AbortController()
  await target.fetch('api/bot', { method: 'POST', body: '{}', signal: caller.signal })
  const interceptedSignal = original.mock.calls[0]![1]!.signal!
  caller.abort(new Error('caller cancelled'))
  expect(interceptedSignal.aborted).toBe(true)
  original.mockClear()
  const init = { signal: new AbortController().signal }
  await target.fetch('api/other', init)
  expect(original).toHaveBeenCalledWith('api/other', init)
  disable()
  expect(init.signal.aborted).toBe(false)
})
