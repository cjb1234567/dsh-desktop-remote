import { mkdtemp, writeFile, readFile, readdir, rm, truncate } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { uploadRemoteFile } from '../src/remote-file-upload.js'
import { remotePickedFiles, uploadDroppedFile, uploadDroppedFiles } from '../src/client/workspace-drop.js'
import { WORKSPACE_UPLOAD_CHUNK_BYTES } from '../src/workspace-transfer-limits.js'
import { WorkspaceUploadHost } from '../src/workspace-upload.js'
import { RemoteSessionTools } from '../src/remote-session-tools.js'
import { RemoteTypertGateway } from '../src/remote-typert-gateway.js'
import type { ConnectedRemote } from '../src/client-runtime-contract.js'
import type { RemoteClientCore } from '@dsh-remote/client-core'
import { runScenarios } from '../../../scripts/test-scenarios.mjs'

afterEach(() => vi.restoreAllMocks())
it('does not insert an untrusted drop receipt or retry an uncertain commit', async () => {
  await runScenarios(['ack', 'path', 'lost'].map(kind => ({ name: kind, run: async () => {
    const calls: string[] = []
    const control = async <T,>(method: string, payload: unknown) => {
      calls.push(method)
      const { params: { uploadId } } = payload as { params: { uploadId: string } }
      if (method === 'workspace.upload.open') return { uploadId, chunkBytes: 1024 } as T
      if (method === 'workspace.upload.chunk') return { uploadId, receivedBytes: kind === 'ack' ? 0 : 1 } as T
      if (method === 'workspace.upload.commit' && kind === 'lost') throw new Error('connection lost')
      return { name: '../other', path: './../other', bytes: 1 } as T
    }
    await expect(uploadDroppedFile(new File(['x'], 'a.txt'), 'session', 'selection', control, () => {}, () => {}))
      .rejects.toThrow(kind === 'ack' ? 'INVALID_ACK' : 'COMMIT_UNCERTAIN')
    expect(calls.filter(method => method === 'workspace.upload.commit')).toHaveLength(kind === 'ack' ? 0 : 1)
    expect(calls.at(-1)).toBe('workspace.upload.abort')
  } })))
})

it('uploads pure and mixed image drops through the remote workspace transfer', async () => {
  const uploaded: string[] = []
  const inFlight = new Map<string, { name: string; bytes: number }>()
  const control = async <T,>(method: string, payload: unknown) => {
    const { params } = payload as { params: Record<string, unknown> }
    if (method === 'workspace.upload.open') {
      inFlight.set(String(params.uploadId), { name: String(params.name), bytes: Number(params.totalBytes) })
      uploaded.push(String(params.name))
      return { uploadId: params.uploadId, chunkBytes: 3 } as T
    }
    if (method === 'workspace.upload.chunk') {
      const chunk = Buffer.from(String(params.data), 'base64')
      return { uploadId: params.uploadId, receivedBytes: Number(params.offset) + chunk.byteLength } as T
    }
    if (method === 'workspace.upload.commit') {
      const entry = inFlight.get(String(params.uploadId))!
      return { name: entry.name, path: `./${entry.name}`, bytes: entry.bytes } as T
    }
    return { aborted: true } as T
  }
  const pureImage = new File([new Uint8Array([137, 80, 78, 71])], 'photo.png', { type: 'image/png' })
  const references = await uploadDroppedFiles([
    new File([new Uint8Array([0xff, 0xd8, 0xff])], 'second-photo.jpg', { type: 'image/jpeg' }),
    pureImage,
    new File(['pdf'], 'notes.pdf', { type: 'application/pdf' }),
  ],
    'remote-session', 'selected-host', control, () => {}, () => {}, () => {})
  expect(references).toEqual(['@./second-photo.jpg', '@./photo.png', '@./notes.pdf'])
  expect(uploaded).toEqual(['second-photo.jpg', 'photo.png', 'notes.pdf'])
  uploaded.length = 0
  await expect(uploadDroppedFiles([pureImage], 'remote-session', 'selected-host', control,
    () => {}, () => {}, () => {})).resolves.toEqual(['@./photo.png'])
  expect(uploaded).toEqual(['photo.png'])
})

it('routes only enabled native file-picker selections in Remote mode through the remote uploader', () => {
  const file = new File(['x'], 'notes.txt')
  const input = { tagName: 'INPUT', type: 'file', files: [file] }
  const target = (value: object): EventTarget => value as unknown as EventTarget
  expect(remotePickedFiles(true, target(input))).toEqual([file])
  expect(remotePickedFiles(false, target(input))).toBeUndefined()
  expect(remotePickedFiles(true, target({ ...input, disabled: true }))).toBeUndefined()
  expect(remotePickedFiles(true, target({ ...input, type: 'text' }))).toBeUndefined()
  expect(remotePickedFiles(true, target({ ...input, files: [] }))).toEqual([])
  expect(remotePickedFiles(true, null)).toBeUndefined()
})

it('prepares one slice ahead but never sends it after a rejected acknowledgement', async () => {
  const file = new File(['abcdefghi'], 'small.txt')
  const slices = vi.spyOn(file, 'slice')
  const methods: string[] = []
  const control = async <T,>(method: string, payload: unknown) => {
    methods.push(method)
    const { params } = payload as { params: { uploadId: string } }
    if (method === 'workspace.upload.open') return { uploadId: params.uploadId, chunkBytes: 3 } as T
    return { uploadId: params.uploadId, receivedBytes: 1 } as T
  }
  await expect(uploadDroppedFile(file, 'session', 'selection', control, () => {}, () => {})).rejects.toThrow('INVALID_ACK')
  expect(slices.mock.calls).toEqual([[0, 3], [3, 6]])
  expect(methods).toEqual(['workspace.upload.open', 'workspace.upload.chunk', 'workspace.upload.abort'])
})

describe('Remote upload tool transfer and receipts', () => {
  it('uses bounded large chunks for a 60 MiB LAN file instead of 960 round trips', async () => {
    const root = await mkdtemp(join(tmpdir(), 'remote-upload-throughput-'))
    const local = join(root, '60-mib.bin')
    await writeFile(local, '')
    await truncate(local, 60 * 1024 * 1024)
    const calls: string[] = []
    let received = 0
    const rpc = vi.fn(async (method: string, params: { uploadId: string; offset: number; totalBytes?: number }) => {
      calls.push(method)
      if (method === 'workspace.upload.open') return { uploadId: params.uploadId, chunkBytes: WORKSPACE_UPLOAD_CHUNK_BYTES }
      if (method === 'workspace.upload.chunk') {
        received = params.offset + Math.min(WORKSPACE_UPLOAD_CHUNK_BYTES, 60 * 1024 * 1024 - params.offset)
        return { uploadId: params.uploadId, receivedBytes: received }
      }
      return { name: '60-mib.bin', path: './60-mib.bin', bytes: 60 * 1024 * 1024 }
    })
    try {
      const result = await uploadRemoteFile({ rpc, getStats: () => ({ mode: 'LAN' }) } as unknown as RemoteClientCore,
        'session-a', local, '60-mib.bin', new AbortController().signal, () => {})
      expect(result.status).toBe('accepted')
      expect(received).toBe(60 * 1024 * 1024)
      expect(calls.filter(method => method === 'workspace.upload.chunk')).toHaveLength(30)
      expect(WORKSPACE_UPLOAD_CHUNK_BYTES).toBe(2 * 1024 * 1024)
    } finally { await rm(root, { recursive: true, force: true }) }
  })
  it('checks the actual client path before reading large files and stops after a path downgrade', async () => {
    await runScenarios(['LAN', 'P2P', 'TURN', 'Relay', undefined].map(initial => ({ name: initial ?? 'unknown', run: async () => {
      const root = await mkdtemp(join(tmpdir(), 'remote-upload-limit-'))
      const local = join(root, 'large.bin')
      await writeFile(local, '')
      await truncate(local, 21 * 1024 * 1024)
      let mode = initial
      const rpc = vi.fn(async (method: string, params: { uploadId: string }) => {
        if (method === 'workspace.upload.open') {
          mode = 'Relay'
          return { uploadId: params.uploadId, chunkBytes: 65536 }
        }
        return { aborted: true }
      })
      try {
        const result = await uploadRemoteFile({ rpc, getStats: () => ({ mode }) } as unknown as RemoteClientCore,
          'session', local, 'large.bin', new AbortController().signal, () => {})
        expect(result.status).toBe('rejected')
        expect(rpc.mock.calls.some(([method]) => method === 'workspace.upload.open')).toBe(initial === 'LAN' || initial === 'P2P')
        expect(rpc.mock.calls.some(([method]) => method === 'workspace.upload.chunk' || method === 'workspace.upload.commit')).toBe(false)
      } finally { await rm(root, { recursive: true, force: true }) }
    } })))
  })
  it('uses the real uploader without overwrites and cleans partial data on cancellation or source change', async () => {
    await runScenarios(['success', 'cancel', 'changed', 'unknown'].map(kind => ({ name: kind, run: async () => {
      const root = await mkdtemp(join(tmpdir(), 'remote-upload-tool-'))
      const local = join(root, 'source.bin')
      const remote = join(root, 'remote')
      const { mkdir } = await import('node:fs/promises')
      await mkdir(remote)
      await writeFile(local, Buffer.alloc(140000, 7))
      await writeFile(join(remote, 'result.bin'), 'existing')
      const host = new WorkspaceUploadHost(async () => remote)
      const controller = new AbortController()
      const rpc = vi.fn(async (method: string, params: unknown) => {
        const result = await host.call(method, params)
        if (method === 'workspace.upload.chunk' && kind === 'cancel') controller.abort()
        if (method === 'workspace.upload.chunk' && kind === 'changed') await writeFile(local, 'changed')
        if (method === 'workspace.upload.commit' && kind === 'unknown') throw new Error('lost response')
        return result
      })
      try {
        const result = await uploadRemoteFile({ rpc } as unknown as RemoteClientCore, 'session', local, 'result.bin', controller.signal, () => {})
        expect(await readFile(join(remote, 'result.bin'), 'utf8')).toBe('existing')
        if (kind === 'success' || kind === 'unknown') {
          expect(result.status).toBe(kind === 'success' ? 'accepted' : 'unknown')
          expect(await readFile(join(remote, 'result (1).bin'))).toEqual(Buffer.alloc(140000, 7))
        } else expect(result.status).toBe('rejected')
        expect((await readdir(remote)).some(name => name.endsWith('.part'))).toBe(false)
      } finally { await host.closeAll(); await rm(root, { recursive: true, force: true }) }
    } })))
  })

  it('deduplicates upload operations and rejects foreign sessions before reading or transmitting local files', async () => {
    const invoke = vi.spyOn(RemoteTypertGateway.prototype, 'invoke').mockResolvedValue({ items: [] })
    vi.spyOn(RemoteTypertGateway.prototype, 'open').mockResolvedValue((async function* () {
      yield { type: 'baseline', value: { items: [{ workspaceId: 'workspace', title: 'Workspace', path: '/workspace', sessionIds: [] }] } }
    })())
    const rpc = vi.fn()
    const tools = new RemoteSessionTools(async (_host, signal, query) => query({ features: { remoteGateway: true }, client: { rpc } } as unknown as ConnectedRemote, signal))
    const args = { hostId: 'host', backend: 'harness', workspaceId: 'workspace', sessionId: 'foreign', operationId: 'upload_operation_001', localPath: '/never-read' }
    const signal = new AbortController().signal
    const [a, b] = await Promise.all([tools.run('remote_upload_file', args, signal), tools.run('remote_upload_file', args, signal)])
    expect(a).toEqual(b)
    expect(a).toMatchObject({ status: 'rejected' })
    expect(invoke).toHaveBeenCalledOnce()
    expect(rpc).not.toHaveBeenCalled()
    expect(await tools.run('remote_get_operation', { operationId: args.operationId }, signal)).toEqual(a)
    await expect(tools.run('remote_upload_file', { ...args, localPath: '/other' }, signal)).rejects.toThrow('OPERATION_ID_CONFLICT')
  })

  it('reports a missing local file as rejected without sending an abort RPC', async () => {
    const rpc = vi.fn()
    const result = await uploadRemoteFile({ rpc } as unknown as RemoteClientCore,
      'session', '/missing/local-file', 'file.bin', new AbortController().signal, () => {})
    expect(result).toEqual({ status: 'rejected' })
    expect(rpc).not.toHaveBeenCalled()
  })
})
