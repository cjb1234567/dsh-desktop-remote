import { describe, expect, it, vi } from 'vitest'
import { createWorkspaceDrop } from '../src/client/workspace-drop.js'
import type { ClientReact, RemoteStatus } from '../src/client/types.js'

type Listener = (event: unknown) => void
type Ref = { current: unknown }

function createHarness(mode: RemoteStatus['mode']) {
  const docListeners = new Map<string, Array<{ listener: Listener; capture: boolean }>>()
  const status = {
    mode,
    available: true,
    connected: true,
    transport: 'LAN',
    uploadSelection: 'selection-1',
    remoteFeatures: { commandList: true, fileViewer: true, workspaceUpload: true },
  } as unknown as RemoteStatus
  const feed = {
    getSnapshot: () => status,
    subscribe: () => () => {},
    close: () => {},
  }
  const input = {
    tagName: 'INPUT',
    type: 'file',
    disabled: false,
    value: 'C:\\fakepath\\notes.txt',
    files: [new File(['notes'], 'notes.txt')] as File[] | null,
  }
  const container = {
    ownerDocument: undefined as unknown,
    isConnected: true,
    getAttribute: (name: string) => name === 'data-conversation-session' ? 'session-1' : null,
    closest: () => null,
    contains: (node: unknown) => node === input,
  }
  const doc = {
    querySelector: () => null,
    defaultView: null,
    addEventListener: (type: string, listener: Listener, capture: boolean) => {
      const list = docListeners.get(type) ?? []
      list.push({ listener, capture })
      docListeners.set(type, list)
    },
    removeEventListener: (type: string, listener: Listener) => {
      const list = docListeners.get(type) ?? []
      docListeners.set(type, list.filter(entry => entry.listener !== listener))
    },
  }
  container.ownerDocument = doc
  const anchor = { closest: (selector: string) => selector === '[data-conversation-content]' ? container : null }

  const calls: Array<{ method: string; params: Record<string, unknown> }> = []
  let name = ''
  const control = async <T,>(method: string, payload: unknown): Promise<T> => {
    const params = (payload as { params: Record<string, unknown> }).params
    calls.push({ method, params })
    if (method === 'workspace.upload.open') {
      name = String(params.name)
      return { uploadId: params.uploadId, chunkBytes: 2 } as T
    }
    if (method === 'workspace.upload.chunk') {
      const bytes = Buffer.from(String(params.data), 'base64')
      return { uploadId: params.uploadId, receivedBytes: Number(params.offset) + bytes.byteLength } as T
    }
    if (method === 'workspace.upload.commit') {
      return { name, path: `./${name}`, bytes: 5 } as T
    }
    return { aborted: true } as T
  }
  const insertText = vi.fn(() => true)
  const effects: Array<() => void | (() => void)> = []
  const createdRefs: Ref[] = []
  const React = {
    Fragment: Symbol('Fragment'),
    createElement: (_type: unknown, props?: Record<string, unknown> | null) => {
      const ref = props?.ref
      if (ref !== null && typeof ref === 'object' && 'current' in ref) createdRefs.push(ref as Ref)
      return {}
    },
    useEffect: (effect: () => void | (() => void)) => { effects.push(effect) },
    useCallback: (callback: unknown) => callback,
    useMemo: (factory: () => unknown) => factory(),
    useRef: <T,>(initial: T): Ref => {
      const ref: Ref = { current: initial }
      createdRefs.push(ref)
      return ref
    },
    useState: <T,>(initial: T) => [
      typeof initial === 'function' ? (initial as () => T)() : initial,
      () => {},
    ] as [T, (value: T) => void],
    useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
  } as unknown as ClientReact
  const Component = createWorkspaceDrop(React) as unknown as (props: Record<string, unknown>) => unknown
  const props = {
    sessionId: 'session-1',
    inputActions: {
      captureInsertion: () => ({ start: 0, end: 0, draftRev: 1 }),
      insertText,
    },
    useInput: (select: (state: { phase: string }) => unknown) => select({ phase: 'plain' }),
    useSession: (select: (state: { removed: boolean; subagent: unknown }) => unknown) => select({ removed: false, subagent: null }),
    useAccess: () => true,
    control,
    statusFeed: feed,
    t: (key: string) => key,
  }
  Component(props)
  // The single root element renders the anchor ref after the render pass.
  const anchorRef = createdRefs.at(-1)!
  anchorRef.current = anchor
  const cleanups = effects.map(effect => effect())
  const changeListeners = docListeners.get('change') ?? []
  const dispatchChange = (): { stopImmediatePropagation: ReturnType<typeof vi.fn> } => {
    const event = { target: input, stopImmediatePropagation: vi.fn() }
    for (const entry of changeListeners) entry.listener(event)
    return event
  }
  const dispose = () => { for (const cleanup of cleanups) if (cleanup !== undefined) cleanup() }
  return {
    calls, dispatchChange, insertText, input, changeListeners, dispose, control,
  }
}

describe('remote composer file picker', () => {
  it('intercepts the native picker change in Remote mode and uploads to the workspace', async () => {
    const harness = createHarness('remote')
    expect(harness.changeListeners).toHaveLength(1)
    expect(harness.changeListeners[0]!.capture).toBe(true)
    const event = harness.dispatchChange()
    expect(event.stopImmediatePropagation).toHaveBeenCalledOnce()
    expect(harness.input.value).toBe('')
    await vi.waitFor(() => expect(harness.insertText).toHaveBeenCalledOnce())
    expect(harness.insertText).toHaveBeenCalledWith('@./notes.txt ', { start: 0, end: 0, draftRev: 1 })
    expect(harness.calls.map(call => call.method)).toEqual([
      'workspace.upload.open',
      'workspace.upload.chunk', 'workspace.upload.chunk', 'workspace.upload.chunk',
      'workspace.upload.commit',
    ])
    harness.dispose()
  })

  it('leaves the native picker and local path references untouched in Local mode', () => {
    const harness = createHarness('local')
    const event = harness.dispatchChange()
    expect(event.stopImmediatePropagation).not.toHaveBeenCalled()
    expect(harness.input.value).toBe('C:\\fakepath\\notes.txt')
    expect(harness.calls).toEqual([])
    expect(harness.insertText).not.toHaveBeenCalled()
    harness.dispose()
  })

  it('ignores a disabled picker input', () => {
    const harness = createHarness('remote')
    harness.input.disabled = true
    const event = harness.dispatchChange()
    expect(event.stopImmediatePropagation).not.toHaveBeenCalled()
    expect(harness.calls).toEqual([])
    harness.dispose()
  })
})
