import type { Translate } from '../client-locale.js'
import type { StatusFeed } from '../status-stream.js'
import { workspaceUploadMaxBytes, WORKSPACE_UPLOAD_CHUNK_BYTES } from '../workspace-transfer-limits.js'
import { storedWorkspaceSelection } from './navigation.js'
import type { ClientReact, RemoteStatus } from './types.js'

type Control = <T>(endpoint: string, payload: unknown) => Promise<T>
type Span = { start: number; end: number; draftRev: number }
type DropProps = {
  sessionId: string
  inputActions: { captureInsertion(): Span; insertText(text: string, span: Span): boolean }
  useInput<T>(select: (state: { phase: string }) => T): T
  useSession<T>(select: (state: { removed: boolean; subagent: unknown }) => T): T
  useAccess(action: string): boolean
  control: Control
  statusFeed: StatusFeed<RemoteStatus>
  t: Translate
}

function base64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(binary)
}

/** Only the dropped File's bytes cross loopback. Never ask Desktop to resolve a local path. */
export async function uploadDroppedFile(file: File, sessionId: string, selection: string, control: Control,
  check: () => void, progress: (received: number) => void, saving?: () => void): Promise<string> {
  const uploadId = crypto.randomUUID()
  const scope = { sessionId, uploadId }
  const call = async <T>(operation: string, extra = {}): Promise<T> => {
    check()
    const value = await control<T>(`workspace.upload.${operation}`, { selection, params: { ...scope, ...extra } })
    check()
    return value
  }
  let committing = false
  try {
    const opened = await call<{ uploadId: string; chunkBytes: number }>('open', { name: file.name, totalBytes: file.size })
    const size = opened.chunkBytes
    if (opened.uploadId !== uploadId || !Number.isInteger(size) || size <= 0 || size > WORKSPACE_UPLOAD_CHUNK_BYTES) throw new Error('INVALID_OPEN')
    for (let offset = 0; offset < file.size; offset += size) {
      const end = Math.min(offset + size, file.size)
      const bytes = new Uint8Array(await file.slice(offset, end).arrayBuffer())
      if (bytes.length !== end - offset) throw new Error('INCOMPLETE_READ')
      const ack = await call<{ uploadId: string; receivedBytes: number }>('chunk', { offset, data: base64(bytes) })
      if (ack.uploadId !== uploadId || ack.receivedBytes !== end) throw new Error('INVALID_ACK')
      progress(end)
    }
    check()
    saving?.()
    committing = true
    const result = await call<{ name: string; path: string; bytes: number }>('commit')
    // The Host may have atomically renamed a collision. Never insert arbitrary
    // response text or an absolute path into a user's draft.
    if (result.bytes !== file.size || typeof result.name !== 'string' || !result.name || result.name.length > 240
      || /[/\\"\x00-\x1f\x7f\u2028\u2029\ufffc]/u.test(result.name) || /^\.{1,2}$/.test(result.name)
      || result.path !== `./${result.name}`) throw new Error('INVALID_RECEIPT')
    return /^[\p{L}\p{N}._-]+$/u.test(result.name) ? `@${result.path}` : `@"${result.path}"`
  } catch (error) {
    // Abort cannot undo publication. A missing commit receipt is not a retry signal.
    await control('workspace.upload.abort', { selection, params: scope }).catch(() => undefined)
    if (committing) throw new Error('COMMIT_UNCERTAIN')
    throw error
  }
}

/** Keep every OS-dropped file in one remote-only path, including image blends. */
export async function uploadDroppedFiles(files: readonly File[], sessionId: string, selection: string, control: Control,
  check: () => void, progress: (file: File, index: number, total: number, received: number) => void,
  saving: (file: File) => void): Promise<string[]> {
  const references: string[] = []
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index]!
    references.push(await uploadDroppedFile(file, sessionId, selection, control, check,
      received => progress(file, index + 1, files.length, received), () => saving(file)))
  }
  return references
}

type Notice = { text: string; percent?: number; saving?: boolean; pending?: string; selection?: string }

function insert(actions: DropProps['inputActions'], refs: string, span: Span): boolean {
  // Keep any selected text. A file drop should not replace a paragraph or chip.
  return actions.insertText(`${span.end ? ' ' : ''}${refs} `, { ...span, start: span.end })
}

export function createWorkspaceDrop(React: ClientReact) {
  return function WorkspaceDrop(props: DropProps): unknown {
    const { sessionId, statusFeed, control, inputActions, t } = props
    const anchor = React.useRef<HTMLElement | null>(null)
    const [notice, setNotice] = React.useState<Notice | undefined>(undefined)
    const [busyDrop, setBusyDrop] = React.useState(false)
    const running = React.useRef<AbortController | undefined>(undefined)
    const pendingSelection = React.useRef<string | undefined>(undefined)
    const writable = props.useSession(s => !s.removed && !s.subagent)
    const ready = props.useInput(s => s.phase === 'plain' || s.phase === 'claimed')
    const allowed = props.useAccess('fileUploads/upload')
    const enabled = React.useRef(false)
    enabled.current = writable && ready && allowed !== false

    React.useEffect(() => {
      setNotice(undefined)
      setBusyDrop(false)
      pendingSelection.current = undefined
      const container = anchor.current?.closest('[data-conversation-content]')
      if (!container) return
      const doc = container.ownerDocument
      const initial = statusFeed.getSnapshot()
      let remote = initial?.mode === 'remote' || (!initial && storedWorkspaceSelection() !== undefined)
      let authority = initial?.uploadSelection
      const unsubscribe = statusFeed.subscribe(next => {
        if (!next.controlUnavailable) remote = next.mode === 'remote'
        if (next.uploadSelection === authority) return
        authority = next.uploadSelection
        const interrupted = running.current || pendingSelection.current
        running.current?.abort()
        running.current = undefined
        pendingSelection.current = undefined
        setBusyDrop(false)
        if (interrupted) setNotice({ text: t('dropChanged') })
      })
      const onDrop = (event: DragEvent): void => {
        const status = statusFeed.getSnapshot()
        const transfer = event.dataTransfer
        if (!remote || !transfer?.files.length || event.defaultPrevented
          || transfer.types.includes('application/x-dsh-file') || doc.querySelector('[role="dialog"][aria-modal="true"]')) return
        const target = (event.target as Element | null)?.closest?.('[data-conversation-content]')
        if (target !== container || container.closest('[inert], [hidden]')) return
        const files = Array.from(transfer.files)
        const directory = Array.from(transfer.items).some(item => item.kind === 'file' && item.webkitGetAsEntry?.()?.isDirectory)
        event.preventDefault()
        event.stopImmediatePropagation()
        // All user-owned files, including pure and mixed image drops, go to the
        // selected Remote session workspace. Native attachment upload targets
        // the local Host unless the selected Host explicitly owns the carrier.
        doc.defaultView?.dispatchEvent(new Event('dragend'))
        if (running.current || pendingSelection.current) { setBusyDrop(true); return }
        setBusyDrop(false)
        const selection = status?.uploadSelection
        if (!enabled.current || !selection || !status?.connected || !status.remoteFeatures?.workspaceUpload
          || !inputActions?.captureInsertion || !inputActions.insertText) {
          setNotice({ text: t('dropUnavailable') })
          return
        }
        if (directory) { setNotice({ text: t('dropDirectory') }); return }
        const max = workspaceUploadMaxBytes(status.transport)
        if (files.some(file => file.size > max)) { setNotice({ text: t('dropLimit', { mb: max / 1048576 }) }); return }
        const operation = new AbortController()
        running.current = operation
        const span = inputActions.captureInsertion()
        const check = () => {
          operation.signal.throwIfAborted()
          if (authority !== selection || !container.isConnected
            || container.getAttribute('data-conversation-session') !== sessionId) throw new Error('SELECTION_CHANGED')
        }
        void (async () => {
          let refs: string[] = []
          let failure = ''
          try {
            refs = await uploadDroppedFiles(files, sessionId, selection, control, check, (file, current, total, received) =>
              setNotice({ text: t('dropProgress', { name: file.name, current, total }),
                percent: Math.floor(received * 100 / Math.max(1, file.size)) }),
            file => setNotice({ text: t('dropSaving', { name: file.name }), saving: true }))
          } catch (error) {
            failure = error instanceof Error && error.message === 'COMMIT_UNCERTAIN' ? t('dropUncertain')
              : operation.signal.aborted ? t('dropCancelled') : t('dropFailed', { name: files[refs.length]!.name })
          }
          if (running.current !== operation) return
          running.current = undefined
          if (authority !== selection || !container.isConnected || container.getAttribute('data-conversation-session') !== sessionId) {
            setNotice({ text: t('dropChanged') })
            return
          }
          const pending = refs.join(' ')
          if (pending && (!enabled.current || !insert(inputActions, pending, span))) {
            pendingSelection.current = selection
            setNotice({ text: `${failure} ${t('dropInsertLater')}`, pending, selection })
          } else setNotice(failure ? { text: failure } : undefined)
        })()
      }
      doc.addEventListener('drop', onDrop, true)
      return () => {
        unsubscribe()
        doc.removeEventListener('drop', onDrop, true)
        running.current?.abort()
        running.current = undefined
      }
    }, [sessionId, inputActions, statusFeed, control])

    const h = React.createElement
    const dismiss = () => { pendingSelection.current = undefined; setNotice(undefined); setBusyDrop(false) }
    return h('div', { ref: anchor }, (notice || busyDrop) && h('div', { className: 'dshRemoteDrop', role: 'status' },
      h('span', null, notice?.text, busyDrop && ` ${t('dropBusy')}`),
      notice?.percent !== undefined && h('progress', { max: 100, value: notice.percent, 'aria-label': notice.text }),
      notice?.pending && h('button', { type: 'button', disabled: !enabled.current, onClick: () => {
        if (enabled.current && notice.selection === statusFeed.getSnapshot()?.uploadSelection && notice.pending
          && insert(inputActions, notice.pending, inputActions.captureInsertion())) dismiss()
      } }, t('dropInsert')),
      !notice?.saving && h('button', { type: 'button', onClick: () => running.current ? running.current.abort() : dismiss() },
        t(notice?.percent === undefined ? 'close' : 'lanCancel'))))
  }
}
