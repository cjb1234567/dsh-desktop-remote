import type { Translate } from '../client-locale.js'
import type { StatusFeed } from '../status-stream.js'
import { PLUGIN_VERSION } from '../version.js'
import { deepSeekWorkspaceIcon, gptWorkspaceIcon } from './icons.js'
import { pendingWorkspaceSelectionKey } from './navigation.js'
import { pluginVersionMismatch, type PluginVersionMismatch } from './plugin-version.js'
import { connectedClientModeLabel, connectedProgress, connectionErrorMessage, formatPlatform, messageOf } from './presentation.js'
import { createRemoteProgressView, runConnectHostProgress } from './progress.js'
import { createLanSettingsPanel } from './settings.js'
import type {
  ClientReact,
  CodexWorkspaceView,
  CursorWorkspaceView,
  RemoteConnectionProgress,
  RemoteDevice,
  RemoteDirectoryListing,
  RemoteStatus,
  RemoteWorkspaceView,
} from './types.js'

export function createRemoteWorkspaceAction(React: ClientReact) {
  const RemoteProgressView = createRemoteProgressView(React)
  const LanSettingsPanel = createLanSettingsPanel(React)
  function RemoteWorkspaceAction(props: {
    wide: boolean
    control: <T>(endpoint: string, payload?: unknown) => Promise<T>
    statusFeed: StatusFeed<RemoteStatus>
    subscribeOpen: (listener: () => void) => () => void
    t: Translate
    openSettings?: () => void
    diagnostics?: { flush(): Promise<void>; unsent(): unknown[] }
  }): unknown {
    const { t } = props
    const connectionErrorMessageFor = (reason: unknown, translate: Translate): string => {
      if (typeof reason === 'object' && reason !== null && 'code' in reason) {
        const code = (reason as { code?: unknown }).code
        if (typeof code === 'string') return connectionErrorMessage(code, translate)
      }
      return messageOf(reason)
    }
    const [open, setOpen] = React.useState(false)
    const [panelRefreshKey, setPanelRefreshKey] = React.useState(0)
    const [panelBusy, setPanelBusy] = React.useState(false)
    const [status, setStatus] = React.useState<RemoteStatus | undefined>(undefined)
    const [selectedHost, setSelectedHost] = React.useState<RemoteDevice | undefined>(undefined)
    // The Host being connected right now: its row stays visible as a collapsed
    // summary so the progress panel below it is on screen without scrolling.
    const [connectingHost, setConnectingHost] = React.useState<RemoteDevice | undefined>(undefined)
    const [workspaces, setWorkspaces] = React.useState<RemoteWorkspaceView[]>([])
    const [codexWorkspaces, setCodexWorkspaces] = React.useState<CodexWorkspaceView[]>([])
    const [cursorWorkspaces, setCursorWorkspaces] = React.useState<CursorWorkspaceView[]>([])
    const [antigravityWorkspaces, setAntigravityWorkspaces] = React.useState<CursorWorkspaceView[]>([])
    const [piWorkspaces, setPiWorkspaces] = React.useState<CursorWorkspaceView[]>([])
    const [opencodeWorkspaces, setOpencodeWorkspaces] = React.useState<CursorWorkspaceView[]>([])
    const [claudeWorkspaces, setClaudeWorkspaces] = React.useState<CursorWorkspaceView[]>([])
    const [workspaceBackend, setWorkspaceBackend] = React.useState<'harness' | 'codex' | 'cursor' | 'antigravity' | 'pi' | 'opencode' | 'claude'>('harness')
    const [codexWorkspaceId, setCodexWorkspaceId] = React.useState<string | undefined>(undefined)
    const [cursorWorkspaceId, setCursorWorkspaceId] = React.useState<string | undefined>(undefined)
    const [antigravityWorkspaceId, setAntigravityWorkspaceId] = React.useState<string | undefined>(undefined)
    const [piWorkspaceId, setPiWorkspaceId] = React.useState<string | undefined>(undefined)
    const [opencodeWorkspaceId, setOpencodeWorkspaceId] = React.useState<string | undefined>(undefined)
    const [claudeWorkspaceId, setClaudeWorkspaceId] = React.useState<string | undefined>(undefined)
    const [directory, setDirectory] = React.useState<RemoteDirectoryListing | undefined>(undefined)
    const [path, setPath] = React.useState('')
    const [addingWorkspace, setAddingWorkspace] = React.useState(false)
    const [showAllWorkspaces, setShowAllWorkspaces] = React.useState(false)
    const workspaceListId = 'dsh-desktop-remote-workspace-list'
    const [showAllCodexWorkspaces, setShowAllCodexWorkspaces] = React.useState(false)
    const [devicesOpen, setDevicesOpen] = React.useState(false)
    const [showAllCursorWorkspaces, setShowAllCursorWorkspaces] = React.useState(false)
    const [showAllAntigravityWorkspaces, setShowAllAntigravityWorkspaces] = React.useState(false)
    const [showAllPiWorkspaces, setShowAllPiWorkspaces] = React.useState(false)
    const [showAllOpencodeWorkspaces, setShowAllOpencodeWorkspaces] = React.useState(false)
    const [showAllClaudeWorkspaces, setShowAllClaudeWorkspaces] = React.useState(false)
    const codexWorkspaceHeadingId = 'dsh-remote-codex-workspace-heading'
    const codexWorkspaceListId = 'dsh-remote-codex-workspace-list'
    const cursorWorkspaceHeadingId = 'dsh-remote-cursor-workspace-heading'
    const cursorWorkspaceListId = 'dsh-remote-cursor-workspace-list'
    const antigravityWorkspaceHeadingId = 'dsh-remote-antigravity-workspace-heading'
    const piWorkspaceHeadingId = 'dsh-remote-pi-workspace-heading'
    const opencodeWorkspaceHeadingId = 'dsh-remote-opencode-workspace-heading'
    const claudeWorkspaceHeadingId = 'dsh-remote-claude-workspace-heading'
    const antigravityWorkspaceListId = 'dsh-remote-antigravity-workspace-list'
    const piWorkspaceListId = 'dsh-remote-pi-workspace-list'
    const opencodeWorkspaceListId = 'dsh-remote-opencode-workspace-list'
    const claudeWorkspaceListId = 'dsh-remote-claude-workspace-list'
    const [busy, setBusy] = React.useState(false)
    const [progress, setProgress] = React.useState<RemoteConnectionProgress | undefined>(undefined)
    const progressRun = React.useRef(0)
    const pageRef = React.useRef<HTMLElement | null>(null)
    const [notice, setNotice] = React.useState<string | undefined>(undefined)
    const [error, setError] = React.useState<string | undefined>(undefined)
    const [feedbackOpen, setFeedbackOpen] = React.useState(false)
    const [feedbackText, setFeedbackText] = React.useState('')
    const [feedbackIncludeDiagnostics, setFeedbackIncludeDiagnostics] = React.useState(true)
    const [feedbackBusy, setFeedbackBusy] = React.useState(false)
    const [feedbackError, setFeedbackError] = React.useState<string | undefined>(undefined)
    const [versionMismatch, setVersionMismatch] = React.useState<{ host: RemoteDevice; mismatch: PluginVersionMismatch } | undefined>(undefined)
    const versionMismatchRef = React.useRef<{ host: RemoteDevice; mismatch: PluginVersionMismatch } | undefined>(undefined)
    versionMismatchRef.current = versionMismatch

    React.useEffect(() => {
      if (!open) {
        setDevicesOpen(false)
        setVersionMismatch(undefined)
        setFeedbackOpen(false)
        setFeedbackError(undefined)
      }
    }, [open])

    React.useEffect(() => {
      if (!open) return
      const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
      const frame = window.requestAnimationFrame(() => pageRef.current?.focus())
      const trapFocus = (event: KeyboardEvent): void => {
        if (event.key !== 'Tab' || !pageRef.current) return
        // Keep keyboard focus inside the version-warning dialog while it is up.
        const scope = document.querySelector<HTMLElement>('.dshDesktopRemoteVersionDialog, .dshDesktopRemoteFeedbackDialog') ?? pageRef.current
        const items = Array.from(scope.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), summary, [tabindex="0"]'))
          .filter(item => item.getClientRects().length > 0)
        const first = items[0], last = items[items.length - 1]
        if (!first || !last) { event.preventDefault(); scope.focus(); return }
        if (event.shiftKey && (document.activeElement === first || document.activeElement === scope)) {
          event.preventDefault(); last.focus()
        } else if (!event.shiftKey && (document.activeElement === last || !scope.contains(document.activeElement))) {
          event.preventDefault(); first.focus()
        }
      }
      window.addEventListener('keydown', trapFocus)
      return () => {
        window.cancelAnimationFrame(frame)
        window.removeEventListener('keydown', trapFocus)
        if (previousFocus?.isConnected) previousFocus.focus()
      }
    }, [open])

    React.useEffect(() => {
      if (!open) return
      const closeOnEscape = (event: KeyboardEvent): void => {
        if (event.key !== 'Escape') return
        if (versionMismatch !== undefined) {
          event.preventDefault()
          setVersionMismatch(undefined)
          return
        }
        if (feedbackOpen) {
          event.preventDefault()
          if (!feedbackBusy) setFeedbackOpen(false)
          return
        }
        if (busy || panelBusy) { event.preventDefault(); return }
        if (devicesOpen) {
          event.stopPropagation()
          setDevicesOpen(false)
          return
        }
        setOpen(false)
      }
      window.addEventListener('keydown', closeOnEscape)
      return () => window.removeEventListener('keydown', closeOnEscape)
    }, [open, devicesOpen, busy, panelBusy, versionMismatch, feedbackOpen, feedbackBusy])

    React.useEffect(() => {
      if (!devicesOpen) return
      const closeOnPointer = (event: MouseEvent): void => {
        const target = event.target
        if (!(target instanceof Element)) return
        if (target.closest('.dshDesktopRemoteConnectedMenu') !== null) return
        setDevicesOpen(false)
      }
      window.addEventListener('mousedown', closeOnPointer)
      return () => window.removeEventListener('mousedown', closeOnPointer)
    }, [devicesOpen])

    React.useEffect(() => {
      if ((status?.host?.connectedClients?.length ?? 0) === 0) setDevicesOpen(false)
    }, [status?.host?.connectedClients?.length])

    React.useEffect(() => {
      let disposed = false
      let receivedStatus = false
      // The footer entry must follow the local control lifetime even while its
      // picker is closed or showing a selected Host. A disconnected remote
      // target is not the same as the local plugin having been disabled.
      const unsubscribe = props.statusFeed.subscribe(next => {
        receivedStatus = true
        setStatus(next)
      })
      void props.control<RemoteStatus>('status').then(next => {
        if (!disposed && !receivedStatus) setStatus(next)
      }).catch(() => undefined)
      return () => { disposed = true; unsubscribe() }
    }, [props.control, props.statusFeed])

    React.useEffect(() => {
      if (status?.controlUnavailable !== true) return
      setOpen(false)
      setDevicesOpen(false)
      progressRun.current += 1
    }, [status?.controlUnavailable])

    React.useEffect(() => {
      const remoteActive = status?.mode === 'remote'
      document.documentElement.classList.toggle('dshDesktopRemoteTargetActive', remoteActive)
      return () => {
        if (remoteActive) document.documentElement.classList.remove('dshDesktopRemoteTargetActive')
      }
    }, [status?.mode])

    const selectHost = async (host: RemoteDevice, options: { skipVersionWarning?: boolean } = {}): Promise<void> => {
      if (options.skipVersionWarning !== true) {
        const mismatch = pluginVersionMismatch(PLUGIN_VERSION, host.clientVersion)
        if (mismatch !== undefined) {
          // Only warn: this remote plugin may still be able to serve the
          // connection. Let the user decide whether to continue anyway.
          setError(undefined)
          setVersionMismatch({ host, mismatch })
          return
        }
      }
      setVersionMismatch(undefined)
      setBusy(true)
      setError(undefined)
      setConnectingHost(host)
      setCodexWorkspaces([])
      setCursorWorkspaces([])
      setAntigravityWorkspaces([])
      setPiWorkspaces([])
      setOpencodeWorkspaces([])
      setClaudeWorkspaces([])
      setShowAllWorkspaces(false)
      setShowAllCodexWorkspaces(false)
      setShowAllCursorWorkspaces(false)
      setShowAllAntigravityWorkspaces(false)
      setShowAllPiWorkspaces(false)
      setShowAllOpencodeWorkspaces(false)
      setShowAllClaudeWorkspaces(false)
      try {
        const result = await runConnectHostProgress(
          status?.preferredTransports,
          host.deviceId,
          props.control,
          { label: 'remoteProgressLoadingWorkspaces', detail: 'remoteProgressLoadingWorkspacesDetail' },
          setProgress,
          progressRun,
          async () => {
            // The first request establishes the selected Host connection.
            // Keep optional probes on that same connection instead of racing
            // multiple initial handshakes for one target.
            const nextWorkspaces = await props.control<RemoteWorkspaceView[]>('workspaces.list', {
              targetDeviceId: host.deviceId,
            })
            const nextCodexWorkspaces = await props.control<CodexWorkspaceView[]>('codex.workspaces.list', {
              targetDeviceId: host.deviceId,
            }).catch(() => [])
            const nextCursorWorkspaces = await props.control<CursorWorkspaceView[]>('cursor.workspaces.list', {
              targetDeviceId: host.deviceId,
            }).catch(() => [])
            const nextAntigravityWorkspaces = await props.control<CursorWorkspaceView[]>('antigravity.workspaces.list', {
              targetDeviceId: host.deviceId,
            }).catch(() => [])
            const nextPiWorkspaces = await props.control<CursorWorkspaceView[]>('pi.workspaces.list', {
              targetDeviceId: host.deviceId,
            }).catch(() => [])
            const nextOpencodeWorkspaces = await props.control<CursorWorkspaceView[]>('opencode.workspaces.list', {
              targetDeviceId: host.deviceId,
            }).catch(() => [])
            const nextClaudeWorkspaces = await props.control<CursorWorkspaceView[]>('claude.workspaces.list', {
              targetDeviceId: host.deviceId,
            }).catch(() => [])
            const nextStatus = await props.control<RemoteStatus>('status').catch(() => undefined)
            if (nextStatus !== undefined) setStatus(nextStatus)
            return {
              workspaces: nextWorkspaces,
              codexWorkspaces: nextCodexWorkspaces,
              cursorWorkspaces: nextCursorWorkspaces,
              antigravityWorkspaces: nextAntigravityWorkspaces,
              piWorkspaces: nextPiWorkspaces,
              opencodeWorkspaces: nextOpencodeWorkspaces,
              claudeWorkspaces: nextClaudeWorkspaces,
              status: nextStatus,
            }
          },
          result => connectedProgress(result.status),
        )
        setWorkspaces(result.workspaces)
        setCodexWorkspaces(result.codexWorkspaces)
        setCursorWorkspaces(result.cursorWorkspaces)
        setAntigravityWorkspaces(result.antigravityWorkspaces)
        setPiWorkspaces(result.piWorkspaces)
        setOpencodeWorkspaces(result.opencodeWorkspaces)
        setClaudeWorkspaces(result.claudeWorkspaces)
        setWorkspaceBackend('harness')
        setCodexWorkspaceId(undefined)
        setCursorWorkspaceId(undefined)
        setAntigravityWorkspaceId(undefined)
        setPiWorkspaceId(undefined)
        setOpencodeWorkspaceId(undefined)
        setClaudeWorkspaceId(undefined)
        setSelectedHost(host)
        setPath('')
        setAddingWorkspace(false)
        setDirectory(undefined)
      } catch (reason) {
        setError(connectionErrorMessageFor(reason, t))
        throw reason
      } finally {
        // A failed attempt expands the full Host list again; a successful one
        // is represented by `selectedHost`.
        setConnectingHost(undefined)
        setBusy(false)
      }
    }

    const browseDirectory = async (nextPath?: string): Promise<void> => {
      if (selectedHost === undefined) return
      setBusy(true)
      setError(undefined)
      try {
        const listing = await props.control<RemoteDirectoryListing>('directory.list', {
          targetDeviceId: selectedHost.deviceId,
          ...(nextPath === undefined ? {} : { path: nextPath }),
        })
        setDirectory(listing)
        setCodexWorkspaceId(undefined)
        setCursorWorkspaceId(undefined)
        setAntigravityWorkspaceId(undefined)
        setPiWorkspaceId(undefined)
        setOpencodeWorkspaceId(undefined)
        setClaudeWorkspaceId(undefined)
        setPath(listing.path)
      } catch (reason) {
        setError(connectionErrorMessageFor(reason, t))
      } finally {
        setBusy(false)
      }
    }

    const startAddingWorkspace = (backend: 'harness' | 'codex' | 'cursor' | 'antigravity' | 'pi' | 'opencode' | 'claude'): void => {
      setAddingWorkspace(true)
      setWorkspaceBackend(backend)
      setCodexWorkspaceId(undefined)
      setCursorWorkspaceId(undefined)
      setAntigravityWorkspaceId(undefined)
      setPiWorkspaceId(undefined)
      setOpencodeWorkspaceId(undefined)
      setClaudeWorkspaceId(undefined)
      setShowAllWorkspaces(false)
      setShowAllCodexWorkspaces(false)
      setShowAllCursorWorkspaces(false)
      setShowAllAntigravityWorkspaces(false)
      setShowAllPiWorkspaces(false)
      setShowAllOpencodeWorkspaces(false)
      setShowAllClaudeWorkspaces(false)
      setDirectory(undefined)
      setPath('')
      void browseDirectory()
    }

    const cancelAddingWorkspace = (): void => {
      setAddingWorkspace(false)
      setWorkspaceBackend('harness')
      setCodexWorkspaceId(undefined)
      setCursorWorkspaceId(undefined)
      setAntigravityWorkspaceId(undefined)
      setPiWorkspaceId(undefined)
      setOpencodeWorkspaceId(undefined)
      setClaudeWorkspaceId(undefined)
      setDirectory(undefined)
      setPath('')
    }

    const refreshRemote = async (): Promise<void> => {
      setBusy(true)
      setNotice(undefined)
      setError(undefined)
      try {
        const nextStatus = await props.control<RemoteStatus>('status')
        setStatus(nextStatus)
        if (nextStatus.controlUnavailable) {
          setError(t('remoteControlUnavailable'))
          return
        }
        if (!nextStatus.available) {
          setSelectedHost(undefined)
          setWorkspaces([])
          setCodexWorkspaces([])
          setCursorWorkspaces([])
          setAntigravityWorkspaces([])
          setPiWorkspaces([])
          setOpencodeWorkspaces([])
          setClaudeWorkspaces([])
          setShowAllWorkspaces(false)
          setShowAllCodexWorkspaces(false)
          setShowAllCursorWorkspaces(false)
          setShowAllAntigravityWorkspaces(false)
          setShowAllPiWorkspaces(false)
          setShowAllOpencodeWorkspaces(false)
          setShowAllClaudeWorkspaces(false)
          setWorkspaceBackend('harness')
          setCodexWorkspaceId(undefined)
          setCursorWorkspaceId(undefined)
          setAntigravityWorkspaceId(undefined)
          setPiWorkspaceId(undefined)
          setOpencodeWorkspaceId(undefined)
          setClaudeWorkspaceId(undefined)
          setPath('')
          setAddingWorkspace(false)
          setDirectory(undefined)
          return
        }
        // The picker renders saved endpoints from lan.settings.get, not discovery
        // results. Do not hold its first load behind probes of every saved Host
        // (an offline endpoint may consume the entire connection timeout).
        if (selectedHost === undefined) return
        try {
          const nextDevices = await props.control<RemoteDevice[]>('devices')
          if (selectedHost !== undefined) {
            const nextSelectedHost = nextDevices.find(device => device.deviceId === selectedHost.deviceId)
            if (nextSelectedHost === undefined) {
              setSelectedHost(undefined)
              setWorkspaces([])
              setCodexWorkspaces([])
              setCursorWorkspaces([])
              setAntigravityWorkspaces([])
              setPiWorkspaces([])
              setOpencodeWorkspaces([])
              setClaudeWorkspaces([])
              setShowAllWorkspaces(false)
              setShowAllCodexWorkspaces(false)
              setShowAllCursorWorkspaces(false)
              setShowAllAntigravityWorkspaces(false)
              setShowAllPiWorkspaces(false)
              setShowAllOpencodeWorkspaces(false)
              setShowAllClaudeWorkspaces(false)
              setWorkspaceBackend('harness')
              setCodexWorkspaceId(undefined)
              setCursorWorkspaceId(undefined)
              setAntigravityWorkspaceId(undefined)
              setPiWorkspaceId(undefined)
              setOpencodeWorkspaceId(undefined)
              setClaudeWorkspaceId(undefined)
              setPath('')
              setAddingWorkspace(false)
              setDirectory(undefined)
            } else {
              setSelectedHost(nextSelectedHost)
              const refreshed = await props.control<RemoteWorkspaceView[]>('workspaces.list', { targetDeviceId: nextSelectedHost.deviceId })
              setWorkspaces(refreshed)
              void props.control<CodexWorkspaceView[]>('codex.workspaces.list', { targetDeviceId: nextSelectedHost.deviceId })
                .then(w => setCodexWorkspaces(w)).catch(() => undefined)
              void props.control<CursorWorkspaceView[]>('cursor.workspaces.list', { targetDeviceId: nextSelectedHost.deviceId })
                .then(w => setCursorWorkspaces(w)).catch(() => undefined)
              void props.control<CursorWorkspaceView[]>('antigravity.workspaces.list', { targetDeviceId: nextSelectedHost.deviceId })
                .then(w => setAntigravityWorkspaces(w)).catch(() => undefined)
              void props.control<CursorWorkspaceView[]>('pi.workspaces.list', { targetDeviceId: nextSelectedHost.deviceId })
                .then(w => setPiWorkspaces(w)).catch(() => undefined)
              void props.control<CursorWorkspaceView[]>('opencode.workspaces.list', { targetDeviceId: nextSelectedHost.deviceId })
                .then(w => setOpencodeWorkspaces(w)).catch(() => undefined)
              void props.control<CursorWorkspaceView[]>('claude.workspaces.list', { targetDeviceId: nextSelectedHost.deviceId })
                .then(w => setClaudeWorkspaces(w)).catch(() => undefined)
            }
          }
        } catch (reason) {
          setError(connectionErrorMessageFor(reason, t))
        }
      } catch (reason) {
        setError(connectionErrorMessageFor(reason, t))
      } finally {
        setBusy(false)
      }
    }

    const show = async (): Promise<void> => {
      setShowAllWorkspaces(false)
      setShowAllCodexWorkspaces(false)
      setShowAllCursorWorkspaces(false)
      setShowAllAntigravityWorkspaces(false)
      setShowAllPiWorkspaces(false)
      setShowAllOpencodeWorkspaces(false)
      setShowAllClaudeWorkspaces(false)
      setOpen(true)
      await refreshRemote()
    }

    React.useEffect(() => props.subscribeOpen(() => { void show() }), [props.subscribeOpen, show])

    const chooseAnotherHost = (): void => {
      setSelectedHost(undefined)
      setWorkspaces([])
      setCodexWorkspaces([])
      setCursorWorkspaces([])
      setAntigravityWorkspaces([])
      setPiWorkspaces([])
      setOpencodeWorkspaces([])
      setClaudeWorkspaces([])
      setShowAllWorkspaces(false)
      setShowAllCodexWorkspaces(false)
      setShowAllCursorWorkspaces(false)
      setShowAllAntigravityWorkspaces(false)
      setShowAllPiWorkspaces(false)
      setShowAllOpencodeWorkspaces(false)
      setShowAllClaudeWorkspaces(false)
      setWorkspaceBackend('harness')
      setCodexWorkspaceId(undefined)
      setCursorWorkspaceId(undefined)
      setAntigravityWorkspaceId(undefined)
      setPiWorkspaceId(undefined)
      setOpencodeWorkspaceId(undefined)
      setClaudeWorkspaceId(undefined)
      setDirectory(undefined)
      setPath('')
      setAddingWorkspace(false)
      setError(undefined)
    }

    const openLocalWorkspaces = async (): Promise<void> => {
      setBusy(true)
      setError(undefined)
      try {
        await props.control('mode.set', { mode: 'local' })
        window.location.reload()
      } catch (reason) {
        setError(messageOf(reason))
        setBusy(false)
      }
    }

    const openWorkspace = async (selection?:
      | { backend: 'harness'; path: string }
      | { backend: 'codex'; path: string; workspaceId: string }
      | { backend: 'cursor'; path: string; workspaceId?: string }
      | { backend: 'antigravity'; path: string; workspaceId?: string }
      | { backend: 'pi'; path: string; workspaceId?: string }
      | { backend: 'opencode'; path: string; workspaceId?: string }
      | { backend: 'claude'; path: string; workspaceId?: string }): Promise<void> => {
      const targetBackend = selection?.backend ?? workspaceBackend
      const targetPath = (selection?.path ?? path).trim()
      const targetCodexWorkspaceId = selection?.backend === 'codex'
        ? selection.workspaceId
        : selection === undefined ? codexWorkspaceId : undefined
      const targetCursorWorkspaceId = selection?.backend === 'cursor'
        ? selection.workspaceId
        : selection === undefined ? cursorWorkspaceId : undefined
      const targetAntigravityWorkspaceId = selection?.backend === 'antigravity'
        ? selection.workspaceId
        : selection === undefined ? antigravityWorkspaceId : undefined
      const targetPiWorkspaceId = selection?.backend === 'pi'
        ? selection.workspaceId
        : selection === undefined ? piWorkspaceId : undefined
      const targetOpencodeWorkspaceId = selection?.backend === 'opencode'
        ? selection.workspaceId
        : selection === undefined ? opencodeWorkspaceId : undefined
      const targetClaudeWorkspaceId = selection?.backend === 'claude'
        ? selection.workspaceId
        : selection === undefined ? claudeWorkspaceId : undefined
      const createWorkspace = selection === undefined && addingWorkspace
      if (selectedHost === undefined
        || targetPath === ''
        || !createWorkspace && targetBackend === 'codex' && targetCodexWorkspaceId === undefined
        || !createWorkspace && targetBackend === 'cursor' && targetCursorWorkspaceId === undefined && targetPath === ''
        || !createWorkspace && targetBackend === 'antigravity' && targetAntigravityWorkspaceId === undefined && targetPath === '') return
      setBusy(true)
      setError(undefined)
      try {
        const nextStatus = await (targetBackend === 'codex'
          ? createWorkspace
            ? props.control<RemoteStatus>('codex.workspace.create', {
              targetDeviceId: selectedHost.deviceId,
              path: targetPath,
            })
            : props.control<RemoteStatus>('codex.workspace.open', {
              targetDeviceId: selectedHost.deviceId,
              workspaceId: targetCodexWorkspaceId,
            })
          : targetBackend !== 'harness'
            ? (() => {
              const workspaceId = { cursor: targetCursorWorkspaceId, antigravity: targetAntigravityWorkspaceId,
                pi: targetPiWorkspaceId, opencode: targetOpencodeWorkspaceId, claude: targetClaudeWorkspaceId }[targetBackend]
              return createWorkspace || workspaceId === undefined
                ? props.control<RemoteStatus>(`${targetBackend}.workspace.create`, { targetDeviceId: selectedHost.deviceId, path: targetPath })
                : props.control<RemoteStatus>(`${targetBackend}.workspace.open`, { targetDeviceId: selectedHost.deviceId, workspaceId })
            })()
                  : props.control<RemoteStatus>('workspace.open', {
                    targetDeviceId: selectedHost.deviceId,
                    path: targetPath,
                  }))
        setStatus(nextStatus)
        if (nextStatus.workspaceSelection !== undefined) {
          window.sessionStorage.setItem(pendingWorkspaceSelectionKey, JSON.stringify(nextStatus.workspaceSelection))
        }
        window.location.reload()
      } catch (reason) {
        setError(messageOf(reason))
        setBusy(false)
      }
    }

    const openFeedback = (): void => {
      setFeedbackText('')
      setFeedbackIncludeDiagnostics(true)
      setFeedbackError(undefined)
      setFeedbackOpen(true)
    }
    const closeFeedback = (): void => {
      if (feedbackBusy) return
      setFeedbackOpen(false)
      setFeedbackError(undefined)
    }
    const submitFeedback = async (): Promise<void> => {
      if (feedbackBusy) return
      const message = feedbackText.trim()
      if (message === '') {
        setFeedbackError(t('feedbackEmpty'))
        return
      }
      setFeedbackBusy(true)
      setFeedbackError(undefined)
      try {
        if (feedbackIncludeDiagnostics) await props.diagnostics?.flush()
        const result = await props.control<{ ok: boolean; diagnosticCount?: number; error?: string }>('diagnostics.feedback', {
          message,
          includeDiagnostics: feedbackIncludeDiagnostics,
          browser: feedbackIncludeDiagnostics ? (props.diagnostics?.unsent() ?? []) : [],
        })
        if (!result.ok) {
          const code = result.error ?? 'INTERNAL_ERROR'
          setFeedbackError(code === 'NOT_CONFIGURED'
            ? t('feedbackNotConfigured')
            : code === 'INVALID_MESSAGE'
              ? t('feedbackEmpty')
              : t('feedbackFailed', { code }))
          return
        }
        setFeedbackOpen(false)
        setFeedbackText('')
        setFeedbackIncludeDiagnostics(true)
        setNotice(t('feedbackSubmitted'))
      } catch (reason) {
        setFeedbackError(messageOf(reason))
      } finally {
        setFeedbackBusy(false)
      }
    }

    const remoteLabel = status?.mode === 'remote'
      ? t('activeRemote', { name: status.target?.name ?? t('host') })
      : t('remoteEntry')
    const remoteActionLabel = status?.mode === 'remote'
      ? `Remote DSH · ${remoteLabel}`
      : 'Remote DSH'
    const visibleWorkspaces = showAllWorkspaces ? workspaces : workspaces.slice(0, 3)
    const visibleCodexWorkspaces = showAllCodexWorkspaces ? codexWorkspaces : codexWorkspaces.slice(0, 3)
    const visibleCursorWorkspaces = showAllCursorWorkspaces ? cursorWorkspaces : cursorWorkspaces.slice(0, 3)
    const visibleAntigravityWorkspaces = showAllAntigravityWorkspaces ? antigravityWorkspaces : antigravityWorkspaces.slice(0, 3)
    const visiblePiWorkspaces = showAllPiWorkspaces ? piWorkspaces : piWorkspaces.slice(0, 3)
    const visibleOpencodeWorkspaces = showAllOpencodeWorkspaces ? opencodeWorkspaces : opencodeWorkspaces.slice(0, 3)
    const visibleClaudeWorkspaces = showAllClaudeWorkspaces ? claudeWorkspaces : claudeWorkspaces.slice(0, 3)
    // Runtime features already validate both negotiated capabilities and
    // workspace readiness, including the existing CodeX legacy fallback.
    const codexAvailable = status?.remoteFeatures?.codex === true
    const cursorAvailable = status?.remoteFeatures?.cursor === true
    const antigravityAvailable = status?.remoteFeatures?.antigravity === true
    const piAvailable = status?.remoteFeatures?.pi === true
    const opencodeAvailable = status?.remoteFeatures?.opencode === true
    const claudeAvailable = status?.remoteFeatures?.claude === true
    const selectedHostDetails = selectedHost === undefined ? undefined : [
      formatPlatform(selectedHost.platform),
      selectedHost.harnessVersion === undefined ? undefined : t('harnessVersion', { version: selectedHost.harnessVersion }),
      selectedHost.clientVersion === undefined ? undefined : t('pluginVersion', { version: selectedHost.clientVersion }),
    ].filter(Boolean).join(' · ')
    const connectedClients = status?.host?.connectedClients ?? []
    const connectedCount = connectedClients.length
    const connectedCountLabel = t('connectedClientCount', { count: connectedCount })
    const connectedMenu = status?.hostAuthorizationAvailable === true
      ? React.createElement('div', {
        className: `dshDesktopRemoteConnectedMenu${devicesOpen ? ' isOpen' : ''}`,
      },
        React.createElement('button', {
          type: 'button',
          disabled: connectedCount === 0,
          'aria-controls': connectedCount > 0 ? 'connected-devices' : undefined,
          className: `dshDesktopRemoteConnectedCount${connectedCount > 0 ? ' isOnline isInteractive' : ''}`,
          'aria-expanded': connectedCount > 0 ? devicesOpen : undefined,
          'aria-haspopup': connectedCount > 0 ? 'dialog' : undefined,
          title: connectedCountLabel,
          'aria-label': connectedCountLabel,
          onClick: (event: Event) => {
            event.preventDefault()
            if (connectedCount === 0) return
            setDevicesOpen(current => !current)
          },
        }, connectedCountLabel),
        devicesOpen && connectedCount > 0
          ? React.createElement('div', {
            className: 'dshDesktopRemoteConnectedPanel',
            id: 'connected-devices',
            role: 'dialog',
            'aria-label': t('currentConnectedDevices'),
          },
            React.createElement('strong', { className: 'dshDesktopRemoteConnectedPanelTitle' }, t('currentConnectedDevices')),
            React.createElement(
              'div',
              { className: 'dshDesktopRemoteClientList', 'aria-label': t('currentConnectedDevices') },
              ...connectedClients.map(client => React.createElement('div', {
                key: client.deviceId,
                className: 'dshDesktopRemoteClientRow',
              },
                React.createElement('span', null,
                  React.createElement('strong', null, client.name.trim() === '' ? t('unknownDevice') : client.name),
                  React.createElement('small', null, [
                    client.platform === undefined ? undefined : formatPlatform(client.platform),
                    connectedClientModeLabel(client.mode, t),
                  ].filter(Boolean).join(' · '))),
                React.createElement('small', { className: 'dshDesktopRemoteClientOnline' }, t('connected')))),
            ))
          : null)
      : null


    // A missing local control route is a transient startup/teardown state, not
    // a reason to unmount the footer entry. Keep the seat mounted and disabled;
    // the status feed polls until the route returns.
    const controlUnavailable = status?.controlUnavailable === true
    const blocked = controlUnavailable
    const entryLabel = controlUnavailable ? t('remoteControlUnavailable') : remoteActionLabel

    return React.createElement(React.Fragment, null,
      React.createElement('div', { className: `dshDesktopRemoteSidebarEntry${status?.mode === 'remote' ? ' isActive' : ''}${props.wide ? ' isWide' : ' isRail'}${blocked ? ' isUnavailable' : ''}` },
        React.createElement('button', {
          type: 'button',
          disabled: busy || panelBusy || blocked,
          onClick: () => { if (!blocked) void show() },
          className: 'dshDesktopRemoteModeButton',
          title: entryLabel,
          'aria-label': entryLabel,
        }, React.createElement('svg', {
          className: 'dshDesktopRemoteComputerIcon',
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.7,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
        },
          React.createElement('rect', { x: 3, y: 4, width: 18, height: 13, rx: 2 }),
          React.createElement('path', { d: 'M8 21h8M12 17v4' })), props.wide
          ? React.createElement('span', { className: 'dshDesktopRemoteSidebarLabel' }, 'Remote DSH')
          : null),
        status?.mode === 'remote' && props.wide ? React.createElement('button', {
          type: 'button',
          className: 'dshDesktopRemoteExitLink',
          disabled: busy || panelBusy,
          onClick: () => void openLocalWorkspaces(),
        }, t('exitRemote')) : null),
      !open ? null : React.createElement('div', {
        className: 'dshDesktopRemoteBackdrop',
        role: 'presentation',
        onMouseDown: (event: MouseEvent) => { if (!busy && !panelBusy && event.target === event.currentTarget) setOpen(false) },
      }, React.createElement('section', {
        className: `dshDesktopRemotePage${selectedHost === undefined ? '' : ' hasSelectedHost'}`,
        role: 'dialog',
        'aria-modal': true,
        'aria-label': selectedHost?.name ?? t('remoteTitle'),
        tabIndex: -1,
        ref: pageRef,
      },
        React.createElement('header', { className: 'dshDesktopRemotePageHeader' },
          React.createElement('div', { className: 'dshDesktopRemotePageIntro' },
            React.createElement('div', { className: 'dshDesktopRemotePageTitleRow' },
              React.createElement('strong', null, selectedHost?.name ?? t('remoteTitle')),
              selectedHost === undefined ? React.createElement(React.Fragment, null,
                React.createElement('a', {
                  className: 'dshDesktopRemoteStarLink',
                  href: 'https://github.com/cjb1234567/dsh-desktop-remote',
                  target: '_blank',
                  rel: 'noreferrer',
                }, t('starProject')),
                React.createElement('button', {
                  type: 'button',
                  className: 'dshDesktopRemoteFeedbackButton',
                  disabled: busy || panelBusy || blocked,
                  onClick: openFeedback,
                }, t('feedbackOpen'))) : null),
            React.createElement('p', null, selectedHostDetails ?? t('remoteDescription'))),
          React.createElement('div', { className: 'dshDesktopRemotePageActions' },
            selectedHost === undefined ? null : React.createElement('button', {
              type: 'button',
              className: 'dshDesktopRemotePageBack',
              disabled: busy || panelBusy,
              title: t('backToHosts'),
              onClick: chooseAnotherHost,
            }, t('backToHosts')),
            React.createElement('button', {
              type: 'button',
              className: 'dshDesktopRemotePageRefresh',
              disabled: busy || panelBusy,
              title: t('refreshRemote'),
              'aria-label': t('refreshRemote'),
              onClick: () => { setPanelRefreshKey(value => value + 1); void refreshRemote() },
            }, t('refreshRemoteShort')),
            React.createElement('button', { type: 'button', className: 'dshDesktopRemotePageClose', disabled: busy || panelBusy, onClick: () => setOpen(false), 'aria-label': t('close') }, '×'))),
        React.createElement('main', { className: 'dshDesktopRemotePageBody' },
          status?.mode === 'remote' ? React.createElement('button', {
            type: 'button',
            className: 'dshDesktopRemoteLocalLink',
            disabled: busy || panelBusy,
            onClick: () => void openLocalWorkspaces(),
          }, t('openLocalWorkspaces')) : null,
          React.createElement(React.Fragment, null,
            React.createElement(React.Fragment, null,
              selectedHost === undefined ? React.createElement(LanSettingsPanel, {
                control: props.control, t, section: 'all', localFooter: connectedMenu,
                refreshKey: panelRefreshKey, externalBusy: busy, localDeviceName: status?.deviceName, onBusyChange: setPanelBusy,
                onChanged: refreshRemote,
                onConnect: async (id: string) => {
                  const hosts = await props.control<RemoteDevice[]>('devices')
                  const entry = hosts.find(item => item.deviceId === id)
                  if (entry === undefined || !entry.online) throw new Error(t('connectionReachability'))
                  await selectHost(entry)
                },
              }) : null,
              React.createElement(RemoteProgressView, { progress, t }),
              selectedHost === undefined
                ? null
                : React.createElement('section', { className: 'dshDesktopRemoteBrowser', 'aria-label': t('chooseDirectory') },
                  React.createElement('div', { className: 'dshDesktopRemoteSectionHeading dshDesktopRemoteWorkspaceHeading' },
                    React.createElement('strong', null, t(addingWorkspace
                      ? workspaceBackend === 'codex'
                        ? 'addCodexWorkspace'
                        : workspaceBackend === 'cursor'
                          ? 'addCursorWorkspace'
                          : workspaceBackend === 'antigravity'
                            ? 'addAntigravityWorkspace'
                            : workspaceBackend === 'pi'
                              ? 'addPiWorkspace'
                              : workspaceBackend === 'claude' ? 'addClaudeWorkspace'
                              : workspaceBackend === 'opencode'
                                ? 'addOpencodeWorkspace'
                                : 'addRemoteWorkspace'
                      : 'existingWorkspaces')),
                    addingWorkspace
                      ? React.createElement('button', {
                        type: 'button',
                        className: 'dshDesktopRemoteCancelWorkspace',
                        disabled: busy || panelBusy,
                        onClick: cancelAddingWorkspace,
                      }, t('cancelAddWorkspace'))
                      : React.createElement('button', {
                        type: 'button',
                        className: 'dshDesktopRemoteAddWorkspace',
                        disabled: busy || panelBusy,
                        title: t('addRemoteWorkspace'),
                        'aria-label': t('addRemoteWorkspace'),
                        onClick: () => startAddingWorkspace('harness'),
                      }, React.createElement('svg', {
                        className: 'dshDesktopRemoteAddWorkspaceIcon', viewBox: '0 0 16 16', 'aria-hidden': true, focusable: false,
                      }, React.createElement('path', { d: 'M8 3v10M3 8h10', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' })))),
                  addingWorkspace
                    ? React.createElement('div', { className: 'dshDesktopRemoteFolderBrowser' },
                      directory === undefined
                        ? React.createElement('p', null, t('loadingDirectory'))
                        : React.createElement(React.Fragment, null,
                          React.createElement('nav', { className: 'dshDesktopRemoteCrumbs', 'aria-label': t('currentDirectory') },
                            directory.crumbs.map(crumb => React.createElement('button', {
                              type: 'button', key: crumb.path, disabled: busy || crumb.path === directory.path,
                              onClick: () => void browseDirectory(crumb.path),
                            }, crumb.path === directory.home ? '⌂' : crumb.name))),
                          React.createElement('div', { className: 'dshDesktopRemoteFolderList' }, directory.entries.filter(entry => !entry.hidden).length === 0
                            ? React.createElement('p', null, t('emptyDirectory'))
                            : directory.entries.filter(entry => !entry.hidden).map(entry => React.createElement('button', {
                              type: 'button', key: entry.path, disabled: busy || panelBusy, onClick: () => void browseDirectory(entry.path),
                            }, React.createElement('span', { 'aria-hidden': true }, '▱'), React.createElement('span', null, entry.name)))),
                          directory.truncated ? React.createElement('small', null, t('directoryTruncated')) : null))
                    : React.createElement('div', { className: 'dshDesktopRemoteWorkspaceLists' },
                      React.createElement(React.Fragment, null,
                        React.createElement('div', { id: workspaceListId, className: 'dshDesktopRemoteDirectoryList' }, workspaces.length === 0
                          ? React.createElement('p', null, t('noRemoteWorkspaces'))
                          : visibleWorkspaces.map(workspace => React.createElement('button', {
                            type: 'button', key: workspace.workspaceId, disabled: busy || panelBusy,
                            className: workspaceBackend === 'harness' && path === workspace.path ? 'isSelected' : '',
                            'aria-pressed': workspaceBackend === 'harness' && path === workspace.path,
                            onClick: () => { setWorkspaceBackend('harness'); setCodexWorkspaceId(undefined); setCursorWorkspaceId(undefined); setPath(workspace.path) },
                            onDoubleClick: () => void openWorkspace({ backend: 'harness', path: workspace.path }),
                          }, React.createElement('img', { className: 'dshDesktopRemoteWorkspaceIcon', src: deepSeekWorkspaceIcon, alt: '', 'aria-hidden': true }),
                            React.createElement('span', null, workspace.title), React.createElement('small', null, workspace.path))),
                          workspaces.length <= 3 || showAllWorkspaces ? null : React.createElement('button', {
                            type: 'button',
                            className: 'dshDesktopRemoteWorkspaceMore',
                            disabled: busy || panelBusy,
                            'aria-controls': workspaceListId,
                            'aria-label': t('showAllWorkspaces'),
                            onClick: () => setShowAllWorkspaces(true),
                          }, React.createElement('span', { 'aria-hidden': true }, '…')))),
                      !codexAvailable ? null : React.createElement('section', { className: 'dshDesktopRemoteCodexWorkspaceGroup' },
                        React.createElement('div', {
                          id: codexWorkspaceHeadingId,
                          className: 'dshDesktopRemoteWorkspaceSourceHeading',
                        }, React.createElement('span', { className: 'dshDesktopRemoteWorkspaceSourceText' },
                          React.createElement('strong', null, t('codexVirtualWorkspace'))),
                          !codexAvailable ? null : React.createElement('button', {
                            type: 'button',
                            className: 'dshDesktopRemoteAddWorkspace',
                            disabled: busy,
                            title: t('addCodexWorkspace'),
                            'aria-label': t('addCodexWorkspace'),
                            onClick: () => startAddingWorkspace('codex'),
                          }, React.createElement('svg', {
                            className: 'dshDesktopRemoteAddWorkspaceIcon', viewBox: '0 0 16 16', 'aria-hidden': true, focusable: false,
                          }, React.createElement('path', { d: 'M8 3v10M3 8h10', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' })))),
                        React.createElement('div', {
                          id: codexWorkspaceListId,
                          className: 'dshDesktopRemoteDirectoryList dshDesktopRemoteCodexWorkspaceList',
                          'aria-labelledby': codexWorkspaceHeadingId,
                        }, visibleCodexWorkspaces.length === 0
                          ? React.createElement('p', null, t('noCodexWorkspaces'))
                          : visibleCodexWorkspaces.map(workspace => React.createElement('button', {
                            type: 'button',
                            key: workspace.workspaceId,
                            disabled: busy,
                            className: workspaceBackend === 'codex' && codexWorkspaceId === workspace.workspaceId ? 'isSelected' : '',
                            'aria-pressed': workspaceBackend === 'codex' && codexWorkspaceId === workspace.workspaceId,
                            onClick: () => {
                              setWorkspaceBackend('codex')
                              setCodexWorkspaceId(workspace.workspaceId)
                              setCursorWorkspaceId(undefined)
                              setPath(workspace.path)
                            },
                            onDoubleClick: () => void openWorkspace({
                              backend: 'codex',
                              path: workspace.path,
                              workspaceId: workspace.workspaceId,
                            }),
                          }, React.createElement('img', { className: 'dshDesktopRemoteWorkspaceIcon isGpt', src: gptWorkspaceIcon, alt: '', 'aria-hidden': true }),
                            React.createElement('span', null, workspace.title),
                            React.createElement('small', null, `${workspace.path} · ${workspace.sessionCount}`)))),
                        codexWorkspaces.length <= 3 || showAllCodexWorkspaces ? null : React.createElement('button', {
                          type: 'button',
                          className: 'dshDesktopRemoteWorkspaceMore',
                          disabled: busy,
                          'aria-controls': codexWorkspaceListId,
                          'aria-label': t('showAllCodexWorkspaces'),
                          onClick: () => setShowAllCodexWorkspaces(true),
                        }, React.createElement('span', { 'aria-hidden': true }, '…'))),
                      !cursorAvailable ? null : React.createElement('section', { className: 'dshDesktopRemoteCodexWorkspaceGroup' },
                        React.createElement('div', {
                          id: cursorWorkspaceHeadingId,
                          className: 'dshDesktopRemoteWorkspaceSourceHeading',
                        }, React.createElement('span', { className: 'dshDesktopRemoteWorkspaceSourceText' },
                          React.createElement('strong', null, t('cursorVirtualWorkspace'))),
                          !cursorAvailable ? null : React.createElement('button', {
                            type: 'button',
                            className: 'dshDesktopRemoteAddWorkspace',
                            disabled: busy,
                            title: t('addCursorWorkspace'),
                            'aria-label': t('addCursorWorkspace'),
                            onClick: () => startAddingWorkspace('cursor'),
                          }, React.createElement('svg', {
                            className: 'dshDesktopRemoteAddWorkspaceIcon', viewBox: '0 0 16 16', 'aria-hidden': true, focusable: false,
                          }, React.createElement('path', { d: 'M8 3v10M3 8h10', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' })))),
                        React.createElement('div', {
                          id: cursorWorkspaceListId,
                          className: 'dshDesktopRemoteDirectoryList dshDesktopRemoteCodexWorkspaceList',
                          'aria-labelledby': cursorWorkspaceHeadingId,
                        }, visibleCursorWorkspaces.length === 0
                          ? React.createElement('p', null, t('noCursorWorkspaces'))
                          : visibleCursorWorkspaces.map(workspace => React.createElement('button', {
                            type: 'button',
                            key: workspace.workspaceId,
                            disabled: busy,
                            className: workspaceBackend === 'cursor' && cursorWorkspaceId === workspace.workspaceId ? 'isSelected' : '',
                            'aria-pressed': workspaceBackend === 'cursor' && cursorWorkspaceId === workspace.workspaceId,
                            onClick: () => {
                              setWorkspaceBackend('cursor')
                              setCursorWorkspaceId(workspace.workspaceId)
                              setCodexWorkspaceId(undefined)
                              setAntigravityWorkspaceId(undefined)
                              setPiWorkspaceId(undefined)
                              setOpencodeWorkspaceId(undefined)
                              setClaudeWorkspaceId(undefined)
                              setPath(workspace.path)
                            },
                            onDoubleClick: () => void openWorkspace({
                              backend: 'cursor',
                              path: workspace.path,
                              workspaceId: workspace.workspaceId,
                            }),
                          }, React.createElement('img', { className: 'dshDesktopRemoteWorkspaceIcon', src: deepSeekWorkspaceIcon, alt: '', 'aria-hidden': true }),
                            React.createElement('span', null, workspace.title),
                            React.createElement('small', null, `${workspace.path} · ${workspace.sessionCount}`)))),
                        cursorWorkspaces.length <= 3 || showAllCursorWorkspaces ? null : React.createElement('button', {
                          type: 'button',
                          className: 'dshDesktopRemoteWorkspaceMore',
                          disabled: busy,
                          'aria-controls': cursorWorkspaceListId,
                          'aria-label': t('showAllCursorWorkspaces'),
                          onClick: () => setShowAllCursorWorkspaces(true),
                        }, React.createElement('span', { 'aria-hidden': true }, '…'))),
                      !antigravityAvailable ? null : React.createElement('section', { className: 'dshDesktopRemoteCodexWorkspaceGroup' },
                        React.createElement('div', {
                          id: antigravityWorkspaceHeadingId,
                          className: 'dshDesktopRemoteWorkspaceSourceHeading',
                        }, React.createElement('span', { className: 'dshDesktopRemoteWorkspaceSourceText' },
                          React.createElement('strong', null, t('antigravityVirtualWorkspace'))),
                          !antigravityAvailable ? null : React.createElement('button', {
                            type: 'button',
                            className: 'dshDesktopRemoteAddWorkspace',
                            disabled: busy,
                            title: t('addAntigravityWorkspace'),
                            'aria-label': t('addAntigravityWorkspace'),
                            onClick: () => startAddingWorkspace('antigravity'),
                          }, React.createElement('svg', {
                            className: 'dshDesktopRemoteAddWorkspaceIcon', viewBox: '0 0 16 16', 'aria-hidden': true, focusable: false,
                          }, React.createElement('path', { d: 'M8 3v10M3 8h10', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' })))),
                        React.createElement('div', {
                          id: antigravityWorkspaceListId,
                          className: 'dshDesktopRemoteDirectoryList dshDesktopRemoteCodexWorkspaceList',
                          'aria-labelledby': antigravityWorkspaceHeadingId,
                        }, visibleAntigravityWorkspaces.length === 0
                          ? React.createElement('p', null, t('noAntigravityWorkspaces'))
                          : visibleAntigravityWorkspaces.map(workspace => React.createElement('button', {
                            type: 'button',
                            key: workspace.workspaceId,
                            disabled: busy,
                            className: workspaceBackend === 'antigravity' && antigravityWorkspaceId === workspace.workspaceId ? 'isSelected' : '',
                            'aria-pressed': workspaceBackend === 'antigravity' && antigravityWorkspaceId === workspace.workspaceId,
                            onClick: () => {
                              setWorkspaceBackend('antigravity')
                              setAntigravityWorkspaceId(workspace.workspaceId)
                              setPiWorkspaceId(undefined)
                              setOpencodeWorkspaceId(undefined)
                              setClaudeWorkspaceId(undefined)
                              setCodexWorkspaceId(undefined)
                              setCursorWorkspaceId(undefined)
                              setPath(workspace.path)
                            },
                            onDoubleClick: () => void openWorkspace({
                              backend: 'antigravity',
                              path: workspace.path,
                              workspaceId: workspace.workspaceId,
                            }),
                          }, React.createElement('img', { className: 'dshDesktopRemoteWorkspaceIcon', src: deepSeekWorkspaceIcon, alt: '', 'aria-hidden': true }),
                            React.createElement('span', null, workspace.title),
                            React.createElement('small', null, `${workspace.path} · ${workspace.sessionCount}`)))),
                        antigravityWorkspaces.length <= 3 || showAllAntigravityWorkspaces ? null : React.createElement('button', {
                          type: 'button',
                          className: 'dshDesktopRemoteWorkspaceMore',
                          disabled: busy,
                          'aria-controls': antigravityWorkspaceListId,
                          'aria-label': t('showAllAntigravityWorkspaces'),
                          onClick: () => setShowAllAntigravityWorkspaces(true),
                        }, React.createElement('span', { 'aria-hidden': true }, '…'))),
                      !piAvailable ? null : React.createElement('section', { className: 'dshDesktopRemoteCodexWorkspaceGroup' },
                        React.createElement('div', {
                          id: piWorkspaceHeadingId,
                          className: 'dshDesktopRemoteWorkspaceSourceHeading',
                        }, React.createElement('span', { className: 'dshDesktopRemoteWorkspaceSourceText' },
                          React.createElement('strong', null, t('piVirtualWorkspace'))),
                          !piAvailable ? null : React.createElement('button', {
                            type: 'button',
                            className: 'dshDesktopRemoteAddWorkspace',
                            disabled: busy,
                            title: t('addPiWorkspace'),
                            'aria-label': t('addPiWorkspace'),
                            onClick: () => startAddingWorkspace('pi'),
                          }, React.createElement('svg', {
                            className: 'dshDesktopRemoteAddWorkspaceIcon', viewBox: '0 0 16 16', 'aria-hidden': true, focusable: false,
                          }, React.createElement('path', { d: 'M8 3v10M3 8h10', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' })))),
                        React.createElement('div', {
                          id: piWorkspaceListId,
                          className: 'dshDesktopRemoteDirectoryList dshDesktopRemoteCodexWorkspaceList',
                          'aria-labelledby': piWorkspaceHeadingId,
                        }, visiblePiWorkspaces.length === 0
                          ? React.createElement('p', null, t('noPiWorkspaces'))
                          : visiblePiWorkspaces.map(workspace => React.createElement('button', {
                            type: 'button',
                            key: workspace.workspaceId,
                            disabled: busy,
                            className: workspaceBackend === 'pi' && piWorkspaceId === workspace.workspaceId ? 'isSelected' : '',
                            'aria-pressed': workspaceBackend === 'pi' && piWorkspaceId === workspace.workspaceId,
                            onClick: () => {
                              setWorkspaceBackend('pi')
                              setPiWorkspaceId(workspace.workspaceId)
                              setAntigravityWorkspaceId(undefined)
                              setCodexWorkspaceId(undefined)
                              setCursorWorkspaceId(undefined)
                              setPath(workspace.path)
                            },
                            onDoubleClick: () => void openWorkspace({
                              backend: 'pi',
                              path: workspace.path,
                              workspaceId: workspace.workspaceId,
                            }),
                          }, React.createElement('img', { className: 'dshDesktopRemoteWorkspaceIcon', src: deepSeekWorkspaceIcon, alt: '', 'aria-hidden': true }),
                            React.createElement('span', null, workspace.title),
                            React.createElement('small', null, `${workspace.path} · ${workspace.sessionCount}`)))),
                        piWorkspaces.length <= 3 || showAllPiWorkspaces ? null : React.createElement('button', {
                          type: 'button',
                          className: 'dshDesktopRemoteWorkspaceMore',
                          disabled: busy,
                          'aria-controls': piWorkspaceListId,
                          'aria-label': t('showAllPiWorkspaces'),
                          onClick: () => setShowAllPiWorkspaces(true),
                        }, React.createElement('span', { 'aria-hidden': true }, '…'))),
                      !opencodeAvailable ? null : React.createElement('section', { className: 'dshDesktopRemoteCodexWorkspaceGroup' },
                        React.createElement('div', {
                          id: opencodeWorkspaceHeadingId,
                          className: 'dshDesktopRemoteWorkspaceSourceHeading',
                        },
                          React.createElement('span', { className: 'dshDesktopRemoteWorkspaceSourceText' }, React.createElement('strong', null, t('opencodeVirtualWorkspace'))),
                          React.createElement('button', {
                            type: 'button',
                            className: 'dshDesktopRemoteAddWorkspace',
                            disabled: busy,
                            title: t('addOpencodeWorkspace'),
                            'aria-label': t('addOpencodeWorkspace'),
                            onClick: () => startAddingWorkspace('opencode'),
                          }, React.createElement('svg', {
                            className: 'dshDesktopRemoteAddWorkspaceIcon', viewBox: '0 0 16 16', 'aria-hidden': true, focusable: false,
                          }, React.createElement('path', { d: 'M8 3v10M3 8h10', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' })))),
                        React.createElement('div', {
                          id: opencodeWorkspaceListId,
                          className: 'dshDesktopRemoteDirectoryList dshDesktopRemoteCodexWorkspaceList',
                          'aria-labelledby': opencodeWorkspaceHeadingId,
                        }, visibleOpencodeWorkspaces.length === 0
                          ? React.createElement('p', null, t('noOpencodeWorkspaces'))
                          : visibleOpencodeWorkspaces.map(workspace => React.createElement('button', {
                            type: 'button',
                            key: workspace.workspaceId,
                            disabled: busy,
                            className: workspaceBackend === 'opencode' && opencodeWorkspaceId === workspace.workspaceId ? 'isSelected' : '',
                            'aria-pressed': workspaceBackend === 'opencode' && opencodeWorkspaceId === workspace.workspaceId,
                            onClick: () => {
                              setWorkspaceBackend('opencode')
                              setOpencodeWorkspaceId(workspace.workspaceId)
                              setPiWorkspaceId(undefined)
                              setClaudeWorkspaceId(undefined)
                              setAntigravityWorkspaceId(undefined)
                              setCodexWorkspaceId(undefined)
                              setCursorWorkspaceId(undefined)
                              setPath(workspace.path)
                            },
                            onDoubleClick: () => void openWorkspace({
                              backend: 'opencode',
                              path: workspace.path,
                              workspaceId: workspace.workspaceId,
                            }),
                          }, React.createElement('img', { className: 'dshDesktopRemoteWorkspaceIcon', src: deepSeekWorkspaceIcon, alt: '', 'aria-hidden': true }),
                            React.createElement('span', null, workspace.title),
                            React.createElement('small', null, `${workspace.path} · ${workspace.sessionCount}`)))),
                        opencodeWorkspaces.length <= 3 || showAllOpencodeWorkspaces ? null : React.createElement('button', {
                          type: 'button',
                          className: 'dshDesktopRemoteWorkspaceMore',
                          disabled: busy,
                          'aria-controls': opencodeWorkspaceListId,
                          'aria-label': t('showAllOpencodeWorkspaces'),
                          onClick: () => setShowAllOpencodeWorkspaces(true),
                        }, React.createElement('span', { 'aria-hidden': true }, '…'))),
                      !claudeAvailable ? null : React.createElement('section', { className: 'dshDesktopRemoteCodexWorkspaceGroup' },
                        React.createElement('div', {
                          id: claudeWorkspaceHeadingId,
                          className: 'dshDesktopRemoteWorkspaceSourceHeading',
                        },
                          React.createElement('span', { className: 'dshDesktopRemoteWorkspaceSourceText' }, React.createElement('strong', null, t('claudeVirtualWorkspace'))),
                          React.createElement('button', {
                            type: 'button',
                            className: 'dshDesktopRemoteAddWorkspace',
                            disabled: busy,
                            title: t('addClaudeWorkspace'),
                            'aria-label': t('addClaudeWorkspace'),
                            onClick: () => startAddingWorkspace('claude'),
                          }, React.createElement('svg', {
                            className: 'dshDesktopRemoteAddWorkspaceIcon', viewBox: '0 0 16 16', 'aria-hidden': true, focusable: false,
                          }, React.createElement('path', { d: 'M8 3v10M3 8h10', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' })))),
                        React.createElement('div', {
                          id: claudeWorkspaceListId,
                          className: 'dshDesktopRemoteDirectoryList dshDesktopRemoteCodexWorkspaceList',
                          'aria-labelledby': claudeWorkspaceHeadingId,
                        }, visibleClaudeWorkspaces.length === 0
                          ? React.createElement('p', null, t('noClaudeWorkspaces'))
                          : visibleClaudeWorkspaces.map(workspace => React.createElement('button', {
                            type: 'button',
                            key: workspace.workspaceId,
                            disabled: busy,
                            className: workspaceBackend === 'claude' && claudeWorkspaceId === workspace.workspaceId ? 'isSelected' : '',
                            'aria-pressed': workspaceBackend === 'claude' && claudeWorkspaceId === workspace.workspaceId,
                            onClick: () => {
                              setWorkspaceBackend('claude')
                              setClaudeWorkspaceId(workspace.workspaceId)
                              setPiWorkspaceId(undefined)
                              setOpencodeWorkspaceId(undefined)
                              setAntigravityWorkspaceId(undefined)
                              setCodexWorkspaceId(undefined)
                              setCursorWorkspaceId(undefined)
                              setPath(workspace.path)
                            },
                            onDoubleClick: () => void openWorkspace({
                              backend: 'claude',
                              path: workspace.path,
                              workspaceId: workspace.workspaceId,
                            }),
                          }, React.createElement('img', { className: 'dshDesktopRemoteWorkspaceIcon', src: deepSeekWorkspaceIcon, alt: '', 'aria-hidden': true }),
                            React.createElement('span', null, workspace.title),
                            React.createElement('small', null, `${workspace.path} · ${workspace.sessionCount}`)))),
                        claudeWorkspaces.length <= 3 || showAllClaudeWorkspaces ? null : React.createElement('button', {
                          type: 'button',
                          className: 'dshDesktopRemoteWorkspaceMore',
                          disabled: busy,
                          'aria-controls': claudeWorkspaceListId,
                          'aria-label': t('showAllClaudeWorkspaces'),
                          onClick: () => setShowAllClaudeWorkspaces(true),
                        }, React.createElement('span', { 'aria-hidden': true }, '…')))),
                  React.createElement('footer', { className: 'dshDesktopRemoteOpenBar' },
                    React.createElement('div', null, React.createElement('span', null, t('currentDirectory')), React.createElement('strong', null, path || '—')),
                    React.createElement('button', {
                      type: 'button',
                      disabled: busy || path.trim() === ''
                        || !addingWorkspace && workspaceBackend === 'codex' && codexWorkspaceId === undefined
                        || !addingWorkspace && workspaceBackend === 'cursor' && cursorWorkspaceId === undefined && path === ''
                        || !addingWorkspace && workspaceBackend === 'antigravity' && antigravityWorkspaceId === undefined && path === ''
                        || !addingWorkspace && workspaceBackend === 'pi' && piWorkspaceId === undefined && path === ''
                        || !addingWorkspace && workspaceBackend === 'opencode' && opencodeWorkspaceId === undefined && path === ''
                        || !addingWorkspace && workspaceBackend === 'claude' && claudeWorkspaceId === undefined && path === '',
                      onClick: () => void openWorkspace(),
                    }, t(busy ? 'openingWorkspace' : addingWorkspace ? 'confirmAddWorkspace' : 'openWorkspace')))))),
          notice === undefined ? null : React.createElement('p', { className: 'dshDesktopRemoteNotice', role: 'status' }, notice),
              error === undefined ? null : React.createElement('p', { className: 'dshDesktopRemoteError', role: 'alert' }, error)))),
      versionMismatch === undefined ? null : React.createElement('div', {
        className: 'dshDesktopRemoteBackdrop',
        role: 'presentation',
        onMouseDown: (event: MouseEvent) => { if (event.target === event.currentTarget) setVersionMismatch(undefined) },
      }, React.createElement('section', {
        className: 'dshDesktopRemoteDialog dshDesktopRemoteVersionDialog',
        role: 'alertdialog',
        'aria-modal': true,
        'aria-label': t('pluginVersionMismatchTitle'),
        tabIndex: -1,
      },
        React.createElement('strong', { className: 'dshDesktopRemoteVersionTitle' }, t('pluginVersionMismatchTitle')),
        React.createElement('p', null, t(versionMismatch.mismatch.suggestUpgrade === 'remote'
          ? 'pluginVersionMismatchUpgradeRemote'
          : versionMismatch.mismatch.suggestUpgrade === 'local'
            ? 'pluginVersionMismatchUpgradeLocal'
            : 'pluginVersionMismatchUpgradeBoth', {
          local: versionMismatch.mismatch.local,
          remote: versionMismatch.mismatch.remote,
        })),
        React.createElement('div', { className: 'dshDesktopRemoteVersionActions' },
          React.createElement('button', {
            type: 'button',
            onClick: () => setVersionMismatch(undefined),
          }, t('pluginVersionMismatchCancel')),
          React.createElement('button', {
            type: 'button',
            className: 'dshDesktopRemoteVersionContinue',
            autoFocus: true,
            onClick: () => {
              const pending = versionMismatch
              setVersionMismatch(undefined)
              void selectHost(pending.host, { skipVersionWarning: true })
            },
          }, t('pluginVersionMismatchContinue'))))),
      feedbackOpen ? React.createElement('div', {
        className: 'dshDesktopRemoteBackdrop',
        role: 'presentation',
        onMouseDown: (event: MouseEvent) => { if (event.target === event.currentTarget) closeFeedback() },
      }, React.createElement('section', {
        className: 'dshDesktopRemoteDialog dshDesktopRemoteFeedbackDialog',
        role: 'dialog',
        'aria-modal': true,
        'aria-label': t('feedbackTitle'),
        tabIndex: -1,
      },
        React.createElement('strong', { className: 'dshDesktopRemoteVersionTitle' }, t('feedbackTitle')),
        React.createElement('p', { className: 'dshDesktopRemoteFeedbackHint' }, t('feedbackHint')),
        React.createElement('textarea', {
          value: feedbackText,
          maxLength: 4000,
          rows: 6,
          placeholder: t('feedbackPlaceholder'),
          'aria-label': t('feedbackPlaceholder'),
          disabled: feedbackBusy,
          onChange: (event: Event) => setFeedbackText((event.target as HTMLTextAreaElement).value),
        }),
        React.createElement('label', { className: 'dshDesktopRemoteFeedbackCheck' },
          React.createElement('input', {
            type: 'checkbox',
            checked: feedbackIncludeDiagnostics,
            disabled: feedbackBusy,
            onChange: (event: Event) => setFeedbackIncludeDiagnostics((event.target as HTMLInputElement).checked),
          }),
          React.createElement('span', null, t('feedbackIncludeDiagnostics'))),
        React.createElement('p', { className: 'dshDesktopRemoteFeedbackHint' }, t('feedbackDiagnosticsHint')),
        feedbackError === undefined ? null : React.createElement('p', { className: 'dshDesktopRemoteError', role: 'alert' }, feedbackError),
        React.createElement('div', { className: 'dshDesktopRemoteVersionActions' },
          React.createElement('button', {
            type: 'button',
            disabled: feedbackBusy,
            onClick: closeFeedback,
          }, t('feedbackCancel')),
          React.createElement('button', {
            type: 'button',
            className: 'dshDesktopRemoteVersionContinue',
            disabled: feedbackBusy,
            onClick: () => void submitFeedback(),
          }, feedbackBusy ? t('feedbackSubmitting') : t('feedbackSubmit'))))) : null)
  }

  return RemoteWorkspaceAction
}
