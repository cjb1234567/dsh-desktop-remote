import type { LocalizedMessage, Translate } from '../client-locale.js'
import { lanStyles } from './styles.js'
import { DEFAULT_LAN_PORT, formatLanConnectionUrl, parseLanConnectionUrl } from '../lan-url.js'
import type { StatusFeed } from '../status-stream.js'
import { messageOf } from './presentation.js'
import type { ClientReact, PluginSettingsView, RemoteStatus } from './types.js'

// Eye icons for the visibility toggles. The icon shows the action, so a masked
// field offers "show" and a revealed one offers "hide".
const VISIBILITY_ICON = {
  show: [
    'M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z',
    'M12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6Z',
  ],
  hide: [
    'M10.6 5.7A10.9 10.9 0 0 1 12 5.5c6.4 0 10 6.5 10 6.5a17.6 17.6 0 0 1-3.5 4.2M6.3 7.6A17 17 0 0 0 2 12s3.6 6.5 10 6.5c1.5 0 2.9-.4 4.1-1',
    'm3 3 18 18',
    'M9.8 9.8a3 3 0 0 0 4.4 4.4',
  ],
} as const

export function createRemotePluginOptions(React: ClientReact) {
  function RemotePluginOptions(props: {
    control: <T>(endpoint: string, payload?: unknown) => Promise<T>
    statusFeed: StatusFeed<RemoteStatus>
    onSignIn: () => void
    t: Translate
    view?: 'summary' | 'page'
    diagnostics?: { flush(): Promise<void>; unsent(): unknown[] }
  }): unknown {
    const { t } = props
    const [localDeviceName, setLocalDeviceName] = React.useState<string | undefined>(undefined)
    const [loaded, setLoaded] = React.useState(false)
    const [writable, setWritable] = React.useState(false)
    const [terminalEnabled, setTerminalEnabled] = React.useState(false)
    const [remoteToolsEnabled, setRemoteToolsEnabled] = React.useState(true)
    const [acpBackends, setAcpBackends] = React.useState<Array<{ id: string; enabled: boolean }>>([])
    const [acpAvailability, setAcpAvailability] = React.useState<Record<string, boolean>>({})
    const [acpChecking, setAcpChecking] = React.useState<Record<string, boolean>>({})
    const [acpCheckResults, setAcpCheckResults] = React.useState<Record<string, boolean | undefined>>({})
    const [settingsView, setSettingsView] = React.useState<PluginSettingsView | undefined>(undefined)
    const [busy, setBusy] = React.useState(false)
    const [notice, setNotice] = React.useState<LocalizedMessage | undefined>(undefined)
    const [diagNotice, setDiagNotice] = React.useState<LocalizedMessage | undefined>(undefined)
    const [diagError, setDiagError] = React.useState<string | undefined>(undefined)
    const [diagBusy, setDiagBusy] = React.useState(false)
    const [diagUploading, setDiagUploading] = React.useState(false)
    const [diagUrl, setDiagUrl] = React.useState('')
    const [diagToken, setDiagToken] = React.useState('')
    const [error, setError] = React.useState<string | undefined>(undefined)
    const alive = React.useRef(false)
    const pending = React.useRef(false)
    const applyView = (view: PluginSettingsView): void => {
      setTerminalEnabled(view.config.terminal?.enabled ?? true)
      setRemoteToolsEnabled(view.config.remoteTools?.enabled ?? true)
      setSettingsView(view)
      setAcpBackends((view.config.acp?.backends ?? []).map(item => ({ id: item.id, enabled: item.enabled !== false })))
      setAcpAvailability(view.acpAvailability ?? {})
      setWritable(view.writable)
      setLocalDeviceName(view.deviceName)
      setDiagUrl(view.config.diagnostics?.uploadUrl ?? '')
      setDiagToken(view.config.diagnostics?.uploadToken ?? '')
      setLoaded(true)
    }
    React.useEffect(() => {
      alive.current = true
      let active = true
      if (props.view !== 'summary') void props.control<PluginSettingsView>('settings.get')
        .then(view => { if (active) applyView(view) })
        .catch(reason => { if (active) setError(messageOf(reason)) })
      return () => { active = false; alive.current = false }
    }, [])
    const savePermission = async (kind: 'terminal' | 'tools', enabled: boolean): Promise<void> => {
      if (pending.current) return
      pending.current = true
      setBusy(true); setError(undefined); setNotice(undefined)
      try {
        // Keep the existing control plane and older Hosts' terminal field requirement.
        const view = await props.control<PluginSettingsView>('settings.development.set', kind === 'terminal'
          ? { terminalEnabled: enabled } : { remoteToolsEnabled: enabled, terminalEnabled })
        if (!alive.current) return
        applyView(view)
        setNotice({ key: kind === 'terminal' ? 'terminalSaved' : 'remoteToolsSaved' })
      } catch (reason) { if (alive.current) setError(messageOf(reason)) }
      finally { pending.current = false; if (alive.current) setBusy(false) }
    }

    const checkAcp = async (backend: string): Promise<void> => {
      if (acpChecking[backend]) return
      setAcpChecking(current => ({ ...current, [backend]: true }))
      setAcpCheckResults(current => ({ ...current, [backend]: undefined }))
      setError(undefined)
      try {
        const view = await props.control<PluginSettingsView>('settings.get')
        applyView(view)
        const available = view.acpAvailability?.[backend] === true
        if (!available && view.writable && view.config.acp?.backends?.some(item => item.id === backend && item.enabled !== false)) {
          applyView(await props.control<PluginSettingsView>('settings.acp.set', { backend, enabled: false }))
        }
        setAcpCheckResults(current => ({ ...current, [backend]: available }))
        setNotice({ key: available ? 'acpAvailable' : 'acpUnavailable' })
        window.setTimeout(() => setAcpCheckResults(current => ({ ...current, [backend]: undefined })), 5_000)
      } catch (reason) {
        setError(messageOf(reason))
      } finally {
        setAcpChecking(current => ({ ...current, [backend]: false }))
      }
    }

    const removeAcp = async (backend: string): Promise<void> => {
      setBusy(true)
      setError(undefined)
      try {
        const view = await props.control<PluginSettingsView>('settings.acp.remove', { id: backend })
        applyView(view)
      } catch (reason) {
        setError(messageOf(reason))
      } finally {
        setBusy(false)
      }
    }

    const saveDiagnostics = async (patch: { uploadUrl?: string; uploadToken?: string }): Promise<void> => {
      if (pending.current) return
      pending.current = true
      setBusy(true); setError(undefined); setDiagError(undefined); setDiagNotice(undefined)
      try {
        const view = await props.control<PluginSettingsView>('settings.diagnostics.set', patch)
        if (!alive.current) return
        applyView(view)
        setDiagNotice({ key: 'diagnosticsSaved' })
      } catch (reason) { if (alive.current) setDiagError(messageOf(reason)) }
      finally { pending.current = false; if (alive.current) setBusy(false) }
    }

    const exportDiagnostics = async (): Promise<void> => {
      if (diagBusy) return
      setDiagBusy(true); setDiagError(undefined); setDiagNotice(undefined)
      try {
        await props.diagnostics?.flush()
        const report = await props.control<Record<string, unknown>>('diagnostics.export', {
          browser: props.diagnostics?.unsent() ?? [],
        })
        const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }))
        const link = document.createElement('a')
        link.href = url
        link.download = `dsh-desktop-remote-diagnostics-${new Date().toISOString().replace(/[:.]/g, '-')}.json`
        document.body.appendChild(link)
        link.click()
        link.remove()
        window.setTimeout(() => URL.revokeObjectURL(url), 1_000)
        setDiagNotice({ key: 'diagnosticsExported' })
      } catch (reason) {
        setDiagError(messageOf(reason))
      } finally {
        setDiagBusy(false)
      }
    }

    const uploadDiagnostics = async (): Promise<void> => {
      if (diagBusy || diagUploading) return
      setDiagUploading(true); setDiagError(undefined); setDiagNotice(undefined)
      try {
        const savedUrl = settingsView?.config.diagnostics?.uploadUrl ?? ''
        const savedToken = settingsView?.config.diagnostics?.uploadToken ?? ''
        if (diagUrl.trim() !== savedUrl || diagToken !== savedToken) {
          const view = await props.control<PluginSettingsView>('settings.diagnostics.set', {
            uploadUrl: diagUrl.trim(), uploadToken: diagToken,
          })
          if (!alive.current) return
          applyView(view)
        }
        await props.diagnostics?.flush()
        const result = await props.control<{ ok: boolean; entries: number; batches?: number; error?: string }>('diagnostics.uploadNow', {
          browser: props.diagnostics?.unsent() ?? [],
        })
        if (!alive.current) return
        if (!result.ok) {
          const code = result.error ?? 'INTERNAL_ERROR'
          setDiagError(code === 'NOT_CONFIGURED'
            ? t('diagnosticsUploadNotConfigured')
            : code === 'HTTP_401' || code === 'HTTP_403'
              ? t('diagnosticsUploadUnauthorized')
              : t('diagnosticsUploadFailed', { code }))
          return
        }
        if (result.entries === 0) setDiagNotice({ key: 'diagnosticsUploadNothing' })
        else setDiagNotice({ key: 'diagnosticsUploaded', params: { count: result.entries } })
      } catch (reason) {
        if (alive.current) setDiagError(messageOf(reason))
      } finally {
        if (alive.current) setDiagUploading(false)
      }
    }

    const acpSetting = React.createElement('details', { className: 'dshDesktopRemoteAuthorizationSetting dshDesktopRemoteAcpSetting' },
      React.createElement('summary', null,
        React.createElement('div', { className: 'dshDesktopRemoteAcpSummaryText' },
          React.createElement('strong', null, t('agentBackends')),
          React.createElement('p', null, t('acpHint'), React.createElement('a', {
            href: 'https://github.com/liguobao/ds-harness-remote/blob/feat/cursor-remote/docs/acp-remote.md',
            target: '_blank', rel: 'noopener noreferrer',
            onClick: (event: Event) => event.stopPropagation(),
          }, t('acpDocumentation'))))),
      React.createElement('div', { className: 'dshDesktopRemoteAcpList' }, acpBackends.map(item => React.createElement('div', { key: item.id, className: 'dshDesktopRemoteAuthorizationSetting' },
        React.createElement('div', null, React.createElement('strong', null, item.id === 'codex' ? 'CodeX' : item.id === 'cursor' ? 'Cursor' : item.id === 'antigravity' ? 'AGY' : item.id === 'claude' ? 'Claude' : item.id === 'pi' ? 'Pi' : item.id === 'opencode' ? 'OpenCode' : item.id), null),
        React.createElement('span', { className: 'dshDesktopRemoteAcpCheckCell' },
          React.createElement('a', { href: `#check-acp-${item.id}`, className: `dshDesktopRemoteAcpCheckLink${acpChecking[item.id] ? ' isChecking' : acpCheckResults[item.id] === undefined ? '' : acpCheckResults[item.id] ? ' isPassed' : ' isFailed'}`, onClick: (event: Event) => { event.preventDefault(); void checkAcp(item.id) } },
            acpChecking[item.id] ? t('checkingAcp') : acpCheckResults[item.id] === undefined ? t('checkAcp') : t(acpCheckResults[item.id] ? 'acpCheckPassed' : 'acpCheckFailed'))),
        ['codex', 'cursor', 'antigravity', 'pi', 'claude', 'opencode'].includes(item.id) ? null : React.createElement('a', { href: `#remove-acp-${item.id}`, className: 'dshDesktopRemoteAcpRemoveLink', onClick: (event: Event) => { event.preventDefault(); void removeAcp(item.id) } }, t('removeAcp')),
        React.createElement('input', {
          type: 'checkbox', role: 'switch', checked: settingsView?.config.acp?.enabled === true && item.enabled && acpAvailability[item.id] === true, 'aria-label': item.id, disabled: busy || !writable || acpChecking[item.id] === true || acpAvailability[item.id] !== true,
          onChange: (event: Event) => void props.control<PluginSettingsView>('settings.acp.set', { backend: item.id, enabled: (event.target as HTMLInputElement).checked }).then(view => { applyView(view); setAcpBackends((view.config.acp?.backends ?? []).map(v => ({ id: v.id, enabled: v.enabled !== false }))) }).catch(reason => setError(messageOf(reason)))
        }))),
        ))

    if (props.view === 'summary') return React.createElement('span', null, t('pluginDescription'))
    const diagnostics = React.createElement('section', { className: 'dshDesktopRemoteConnectionCard dshDesktopRemoteDiagnostics' },
      React.createElement('h3', null, t('diagnosticsTitle')),
      React.createElement('p', null, t('diagnosticsHint')),
      React.createElement('label', null,
        React.createElement('span', null, t('diagnosticsCollectorUrl')),
        React.createElement('input', {
          type: 'url', value: diagUrl, inputMode: 'url', autoComplete: 'off', spellCheck: false,
          placeholder: 'https://example.com/dsh-diagnostics', 'aria-label': t('diagnosticsCollectorUrl'),
          disabled: busy || !loaded || !writable,
          onChange: (event: Event) => setDiagUrl((event.target as HTMLInputElement).value),
        })),
      React.createElement('p', null, t('diagnosticsCollectorUrlHint')),
      React.createElement('label', null,
        React.createElement('span', null, t('diagnosticsUploadToken')),
        React.createElement('input', {
          type: 'password', value: diagToken, autoComplete: 'off', spellCheck: false,
          'aria-label': t('diagnosticsUploadToken'), disabled: busy || !loaded || !writable,
          onChange: (event: Event) => setDiagToken((event.target as HTMLInputElement).value),
        })),
      React.createElement('div', { className: 'dshDesktopRemoteActions' },
        React.createElement('button', { type: 'button', disabled: busy || !loaded || !writable, onClick: () => void saveDiagnostics({ uploadUrl: diagUrl.trim(), uploadToken: diagToken }) }, t('save')),
        React.createElement('button', { type: 'button', disabled: diagBusy || diagUploading || !loaded, onClick: () => void uploadDiagnostics() },
          diagUploading ? t('diagnosticsUploading') : t('diagnosticsUpload')),
        React.createElement('button', { type: 'button', disabled: diagBusy || diagUploading || !loaded, onClick: () => void exportDiagnostics() },
          diagBusy ? t('diagnosticsExporting') : t('diagnosticsExport'))),
      diagError === undefined ? null : React.createElement('p', { className: 'dshDesktopRemoteError', role: 'alert' }, diagError),
      diagNotice === undefined ? null : React.createElement('p', { className: 'dshDesktopRemoteNotice', role: 'status' }, t(diagNotice.key, diagNotice.params)))
    const permissions = React.createElement('section', { className: 'dshDesktopRemoteConnectionCard dshDesktopRemoteLocalPermissions' },
      React.createElement('h3', null, t('lanLocalPermissions')),
      React.createElement('p', null, t('lanLocalPermissionsHint')),
      ...(['terminal', 'tools'] as const).map(kind => React.createElement('label', { className: 'dshDesktopRemoteAuthorizationSetting', key: kind },
        React.createElement('span', null, React.createElement('strong', null, t(kind === 'terminal' ? 'terminalRemote' : 'remoteTools')),
          React.createElement('p', null, t(kind === 'terminal' ? 'terminalRemoteHint' : 'remoteToolsHint'))),
        React.createElement('input', { type: 'checkbox', role: 'switch', checked: kind === 'terminal' ? terminalEnabled : remoteToolsEnabled,
          disabled: busy || !loaded || !writable, 'aria-label': t(kind === 'terminal' ? 'terminalRemote' : 'remoteTools'),
          onChange: (event: Event) => void savePermission(kind, (event.target as HTMLInputElement).checked) }))),
      error === undefined && notice === undefined ? null : React.createElement('p', { className: error === undefined ? 'dshDesktopRemoteNotice' : 'dshDesktopRemoteError', role: error === undefined ? 'status' : 'alert' }, error ?? t(notice!.key, notice!.params)))
    return React.createElement('div', { className: 'dshDesktopRemotePluginCard dshDesktopRemotePluginModern isOpen' },
      React.createElement('div', { className: 'dshDesktopRemotePluginCardHeader' }, React.createElement('strong', null, t('pluginTitle'))),
      React.createElement('div', { className: 'dshDesktopRemotePluginCardBody dshDesktopRemoteLanSettings' },
        React.createElement(LanSettingsPanel, { control: props.control, t, localDeviceName }), permissions, loaded ? diagnostics : null, loaded ? acpSetting : null))
  }
  const LanSettingsPanel = createLanSettingsPanel(React)
  return RemotePluginOptions
}

interface LanHost { id: string; name: string; host: string; port: number; accessToken?: string; identityFingerprint?: string }
interface LanSettingsView {
  interfaces?: Array<{ name: string; address: string; family: string; internal: boolean }>
  config: { enabled: boolean; bindAddress: string; port: number; accessToken: string; hosts: LanHost[] }
  /** Full SHA-256 of the local Host identity key, embedded in share URLs. */
  identityFingerprint?: string
  writable: boolean
  error?: string
  listener?: { configured: boolean; listening: boolean; address?: string; port?: number }
}
interface ListenerDraft { bindAddress: string; port: string; accessToken: string }
const listenerDraft = (config: LanSettingsView['config']): ListenerDraft => ({
  bindAddress: config.bindAddress, port: String(config.port), accessToken: config.accessToken,
})
type Feedback = { error?: string; notice?: LocalizedMessage }

export function createLanSettingsPanel(React: ClientReact) {
  return function LanSettingsPanel(props: {
    control: <T>(endpoint: string, payload?: unknown) => Promise<T>
    t: Translate
    onChanged?: () => Promise<void>
    onConnect?: (id: string) => Promise<void>
    section?: 'remote' | 'local' | 'all'
    localFooter?: unknown
    localDeviceName?: string
    refreshKey?: number
    externalBusy?: boolean
    onBusyChange?: (busy: boolean) => void
  }): unknown {
    const { t } = props
    const [view, setView] = React.useState<LanSettingsView | undefined>(undefined)
    const [draft, setDraft] = React.useState<ListenerDraft | undefined>(undefined)
    const draftDirty = React.useRef(false)
    const [internalBusy, setBusy] = React.useState(false)
    const busy = internalBusy || props.externalBusy === true
    const [loadError, setLoadError] = React.useState(false)
    const [remoteFeedback, setRemoteFeedback] = React.useState<Feedback>({})
    const [localFeedback, setLocalFeedback] = React.useState<Feedback>({})
    const [editing, setEditing] = React.useState<LanHost | undefined>(undefined)
    const [connectionMode, setConnectionMode] = React.useState<'url' | 'manual'>('url')
    const tabsId = React.useRef(`remote-connect-${crypto.randomUUID()}`).current
    const [deleting, setDeleting] = React.useState<string | undefined>(undefined)
    const [host, setHost] = React.useState('')
    const [port, setPort] = React.useState(String(DEFAULT_LAN_PORT))
    const [token, setToken] = React.useState('')
    const [fingerprint, setFingerprint] = React.useState('')
    const [connectionUrlVisible, setConnectionUrlVisible] = React.useState(false)
    const [hostTokenVisible, setHostTokenVisible] = React.useState(false)
    const [listenerTokenVisible, setListenerTokenVisible] = React.useState(false)
    const [connectionUrl, setConnectionUrl] = React.useState('')
    const alive = React.useRef(false)
    const pending = React.useRef(false)
    const queuedLoad = React.useRef(false)
    const [loadRetry, setLoadRetry] = React.useState(0)
    const loadVersion = React.useRef(0)
    const load = async (): Promise<void> => {
      // Parent discovery and an existing local operation are waits, not load failures.
      // The effect retries when parent discovery releases externalBusy.
      if (pending.current) { queuedLoad.current = true; return }
      if (!begin()) return
      queuedLoad.current = false
      setLoadError(false)
      const version = ++loadVersion.current
      try {
        let saved = await props.control<LanSettingsView>('lan.settings.get')
        if (!alive.current || version !== loadVersion.current) return
        // Generate once on the Host, using its cryptographic token generator and persistence.
        // Keep the listener's enabled state; merely opening this panel never enables it.
        if (!saved.config.accessToken && saved.writable) {
          saved = await props.control<LanSettingsView>('lan.settings.set', { accessToken: '' })
          if (!saved.config.accessToken || saved.error || saved.listener?.listening !== saved.config.enabled) throw new Error(t('lanApplyFailed'))
        }
        if (!alive.current || version !== loadVersion.current) return
        setView(saved); if (!draftDirty.current) setDraft(listenerDraft(saved.config)); setLoadError(false)
      } catch (reason) {
        if (alive.current && version === loadVersion.current) { setLoadError(true); setLocalFeedback({ error: messageOf(reason) }) }
      } finally { finish() }
    }
    React.useEffect(() => {
      alive.current = true
      return () => { alive.current = false; loadVersion.current++ }
    }, [])
    React.useEffect(() => {
      if (props.externalBusy) return
      setLocalFeedback({})
      void load()
    }, [props.refreshKey, props.externalBusy, loadRetry])
    const validPort = (value: string): boolean => /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 65535
    const feedback = (area: 'remote' | 'local', value: Feedback): void => {
      if (alive.current) (area === 'remote' ? setRemoteFeedback : setLocalFeedback)(value)
    }
    const begin = (): boolean => {
      if (pending.current || props.externalBusy) return false
      loadVersion.current++
      pending.current = true; setBusy(true); props.onBusyChange?.(true); return true
    }
    const finish = (): void => {
      pending.current = false
      if (alive.current) {
        setBusy(false)
        if (queuedLoad.current) { queuedLoad.current = false; setLoadRetry(value => value + 1) }
      }
      props.onBusyChange?.(false)
    }
    const save = async (patch: Partial<LanSettingsView['config']>, area: 'remote' | 'local', preserveDraft = false): Promise<boolean> => {
      feedback(area, {})
      try {
        await props.control('lan.settings.set', patch)
        const saved = await props.control<LanSettingsView>('lan.settings.get')
        if (!alive.current) return false
        setView(saved)
        if (area === 'local') {
          if (saved.error || saved.config.enabled !== patch.enabled || saved.config.port !== patch.port
            || saved.config.bindAddress !== patch.bindAddress || !saved.config.accessToken
            || (patch.accessToken !== '' && saved.config.accessToken !== patch.accessToken)
            || saved.listener?.listening !== patch.enabled
            || (patch.enabled && (saved.listener.address !== patch.bindAddress || saved.listener.port !== patch.port))) throw new Error(t('lanApplyFailed'))
          if (!preserveDraft) { draftDirty.current = false; setDraft(listenerDraft(saved.config)) }
        }
        // A saved remote address is not proof of connection, nor listener health.
        feedback(area, { notice: { key: area === 'local' ? 'lanLocalSaved' : 'lanRemoteSaved' } })
        await props.onChanged?.()
        return alive.current
      } catch (reason) {
        // Refresh actual runtime state, but never replace a retry draft.
        try {
          const actual = await props.control<LanSettingsView>('lan.settings.get')
          if (alive.current) setView(actual)
        } catch { if (alive.current) setView(previous => previous ? { ...previous, listener: undefined } : previous) }
        feedback(area, { error: messageOf(reason) }); return false
      }
    }
    const saveListener = async (next: ListenerDraft, enabled: boolean): Promise<void> => {
      if (!view || !view.writable) return
      // Switching off must work even when a port/token edit is invalid. Do not
      // commit or discard those edits; only disable the last committed config.
      const stopping = enabled === false
      if (!stopping) {
        if (!validPort(next.port)) { feedback('local', { error: t('lanInvalidPort') }); return }
        if (next.accessToken !== '' && next.accessToken.trim().length < 16) { feedback('local', { error: t('lanTokenTooShort') }); return }
      }
      if (!begin()) return
      try {
        await save(stopping ? {
          enabled: false, bindAddress: view.config.bindAddress, port: view.config.port, accessToken: view.config.accessToken,
        } : {
          enabled: true, bindAddress: next.bindAddress,
          port: Number(next.port), accessToken: next.accessToken,
        }, 'local', stopping)
      } finally { finish() }
    }
    const connect = async (id: string): Promise<void> => {
      if (!props.onConnect || !alive.current) return
      feedback('remote', {})
      try { await props.onConnect(id) }
      catch (reason) { feedback('remote', { error: messageOf(reason) }) }
    }
    const editHost = (entry?: LanHost): void => {
      setEditing(entry); setHost(entry?.host ?? '')
      setPort(entry === undefined ? String(DEFAULT_LAN_PORT) : String(entry.port))
      setToken(entry?.accessToken ?? ''); setFingerprint(entry?.identityFingerprint ?? '')
      setRemoteFeedback({}); if (entry) setConnectionMode('manual')
    }
    const submitHost = async (shouldConnect = false): Promise<void> => {
      if (!view || !begin()) return
      try {
        const address = host.trim()
        if (!address || /[\s/?#@]/.test(address) || address.includes('://')) { feedback('remote', { error: t('lanInvalidAddress') }); return }
        if (!validPort(port)) { feedback('remote', { error: t('lanInvalidPort') }); return }
        if (token !== '' && token.trim().length < 16) { feedback('remote', { error: t('lanTokenTooShort') }); return }
        const anchor = fingerprint.trim().toLowerCase()
        if (anchor !== '' && !/^[0-9a-f]{64}$/.test(anchor)) { feedback('remote', { error: t('lanInvalidFingerprint') }); return }
        // Saved connections have no user-visible label: the address is the label.
        const entry: LanHost = {
          id: editing?.id ?? crypto.randomUUID(), name: `${address}:${Number(port)}`, host: address, port: Number(port),
          ...(token === '' ? {} : { accessToken: token }),
          ...(anchor === '' ? {} : { identityFingerprint: anchor }),
        }
        if (await save({ hosts: editing === undefined ? [...view.config.hosts, entry] : view.config.hosts.map(item => item.id === entry.id ? entry : item) }, 'remote')) {
          editHost()
          if (shouldConnect) await connect(entry.id)
          else feedback('remote', { notice: { key: 'lanRemoteSaved' } })
        }
      } finally { finish() }
    }
    const importUrl = async (): Promise<void> => {
      if (!view || !begin()) return
      try {
        let endpoint
        try { endpoint = parseLanConnectionUrl(connectionUrl) }
        catch { feedback('remote', { error: t('lanInvalidUrl') }); return }
        const existing = view.config.hosts.find(item => item.host === endpoint.host && item.port === endpoint.port)
        const entry: LanHost = {
          ...endpoint,
          // Older URLs carry no anchor; never silently drop an existing one.
          ...(endpoint.identityFingerprint === undefined && existing?.identityFingerprint !== undefined
            ? { identityFingerprint: existing.identityFingerprint } : {}),
          id: existing?.id ?? crypto.randomUUID(), name: `${endpoint.host}:${endpoint.port}`,
        }
        if (await save({ hosts: existing ? view.config.hosts.map(item => item.id === existing.id ? entry : item) : [...view.config.hosts, entry] }, 'remote')) {
          setConnectionUrl(''); if (props.onConnect) await connect(entry.id)
        }
      } finally { finish() }
    }
    const field = (label: string, value: string, change: (value: string) => void, type = 'text', disabled = false): unknown => React.createElement('label', null,
      React.createElement('span', null, label), React.createElement('input', {
        type, value, disabled: busy || !view?.writable || disabled, autoComplete: 'off', spellCheck: false,
        ...(type === 'number' ? { min: 1, max: 65535, step: 1 } : {}),
        onChange: (event: Event) => change((event.target as HTMLInputElement).value),
      }))
    const visibilityToggle = (visible: boolean, change: () => void): unknown => {
      const label = t(visible ? 'lanHideToken' : 'lanShowToken')
      return React.createElement('button', {
        type: 'button', className: 'dshDesktopRemoteIconButton', disabled: busy,
        title: label, 'aria-label': label, 'aria-pressed': visible, onClick: change,
      }, React.createElement('svg', {
        viewBox: '0 0 24 24', width: 16, height: 16, fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
      }, ...(visible ? VISIBILITY_ICON.hide : VISIBILITY_ICON.show).map(d => React.createElement('path', { key: d, d }))))
    }
    const renderFeedback = (value: Feedback): unknown => !value.error && !value.notice ? null : React.createElement('p', {
      className: value.error ? 'dshDesktopRemoteError' : 'dshDesktopRemoteNotice', role: value.error ? 'alert' : 'status', 'aria-live': 'polite',
    }, value.error ?? t(value.notice!.key, value.notice!.params))
    if (!view || !draft) return React.createElement('div', { className: 'dshDesktopRemoteLanSettings' },
      React.createElement('style', null, lanStyles), loadError ? React.createElement('div', null,
        React.createElement('p', { role: 'alert' }, localFeedback.error ?? t('lanLoadFailed')), React.createElement('button', { type: 'button', disabled: busy, onClick: () => void load() }, t('refreshRemoteShort')))
        : React.createElement('span', { role: 'progressbar', 'aria-label': t('loadingSettings') }))
    const listening = view.listener?.listening === true
    const config = listening ? listenerDraft(view.config) : draft
    const update = (patch: Partial<ListenerDraft>): void => {
      const next = { ...config, ...patch }
      draftDirty.current = next.bindAddress !== view.config.bindAddress
        || next.port !== String(view.config.port) || next.accessToken !== view.config.accessToken
      setLocalFeedback({}); setDraft(next)
    }
    const bindOptions: { address: string; label: string; disabled?: boolean }[] = [
      { address: '0.0.0.0', label: t('lanAllIpv4') },
      ...(view.interfaces ?? []).filter(item => item.family === 'IPv4' && !item.internal && !item.address.startsWith('127.'))
        .map(item => ({ address: item.address, label: `${item.name} · ${item.address} · ${item.family}` })),
    ]
    if (!bindOptions.some(item => item.address === config.bindAddress)) bindOptions.push({ address: config.bindAddress, label: `${config.bindAddress} · ${t('lanUnavailableAddress')}`, disabled: true })
    const localDirty = config.bindAddress !== view.config.bindAddress || config.port !== String(view.config.port) || config.accessToken !== view.config.accessToken
    const remoteCard = React.createElement('section', { className: 'dshDesktopRemoteConnectionCard' },
      React.createElement('header', null, React.createElement('span', { className: 'dshDesktopRemoteCardEyebrow' }, t('lanOutgoing')), React.createElement('h3', null, t('lanRemoteTitle'))),
      React.createElement('div', { className: 'dshDesktopRemoteConnectionTabs', role: 'tablist', 'aria-label': t('lanConnectionMethod') },
        ...(['url', 'manual'] as const).map(mode => React.createElement('button', {
          type: 'button', role: 'tab', key: mode, id: `${tabsId}-${mode}-tab`,
          'aria-controls': `${tabsId}-${mode}-panel`, 'aria-selected': connectionMode === mode,
          tabIndex: connectionMode === mode ? 0 : -1, disabled: busy,
          onClick: () => { setConnectionMode(mode); setRemoteFeedback({}) },
          onKeyDown: (event: KeyboardEvent) => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
            event.preventDefault()
            const next = event.key === 'Home' ? 'url' : event.key === 'End' ? 'manual' : mode === 'url' ? 'manual' : 'url'
            setConnectionMode(next); setRemoteFeedback({})
            document.getElementById(`${tabsId}-${next}-tab`)?.focus()
          },
        }, t(mode === 'url' ? 'lanConnectionUrl' : 'lanManualTab')))),
      connectionMode === 'url'
        ? React.createElement('div', { role: 'tabpanel', id: `${tabsId}-url-panel`, 'aria-labelledby': `${tabsId}-url-tab` },
React.createElement('form', { onSubmit: (event: Event) => { event.preventDefault(); void importUrl() } },
        React.createElement('div', { className: 'dshDesktopRemoteSecretRow' },
          field(t('lanConnectionUrl'), connectionUrl, value => { setConnectionUrl(value); setRemoteFeedback({}) }, connectionUrlVisible ? 'text' : 'password'),
          visibilityToggle(connectionUrlVisible, () => setConnectionUrlVisible(current => !current))),
        React.createElement('p', null, t('lanUrlHint')),
        React.createElement('button', { className: 'dshDesktopRemotePrimary', type: 'submit', disabled: busy || !view.writable || !connectionUrl.trim() }, t(props.onConnect ? 'lanConnectUrl' : 'lanImportUrl'))))
        : React.createElement('div', { role: 'tabpanel', id: `${tabsId}-manual-panel`, 'aria-labelledby': `${tabsId}-manual-tab` },
        React.createElement('form', { onSubmit: (event: Event) => { event.preventDefault(); void submitHost() } },
          React.createElement('div', { className: 'dshDesktopRemoteFields' }, field(t('lanHostAddress'), host, setHost), field(t('lanPort'), port, setPort, 'number')),
          React.createElement('div', { className: 'dshDesktopRemoteSecretRow' },
            field(t('lanOptionalToken'), token, setToken, hostTokenVisible ? 'text' : 'password'),
            visibilityToggle(hostTokenVisible, () => setHostTokenVisible(current => !current))),
          field(t('lanFingerprint'), fingerprint, setFingerprint),
          React.createElement('p', null, t('lanFingerprintHint')),
          React.createElement('div', { className: 'dshDesktopRemoteActions' },
            React.createElement('button', { type: 'submit', disabled: busy || !view.writable || !host.trim() }, t('save')),
            props.onConnect ? React.createElement('button', { type: 'button', disabled: busy || !view.writable || !host.trim(), onClick: () => void submitHost(true) }, t('lanConnect')) : null,
            React.createElement('button', { type: 'button', disabled: busy, onClick: () => editHost() }, t('lanCancel'))))),
      React.createElement('div', { className: 'dshDesktopRemoteSavedConnections' }, React.createElement('h4', null, t('lanSavedConnections')),
        !view.config.hosts.length ? React.createElement('p', null, t('lanNoSavedConnections')) : React.createElement('ul', null, view.config.hosts.map(entry => React.createElement('li', { className: 'dshDesktopRemoteSavedHost', key: entry.id },
          React.createElement('div', { className: 'dshDesktopRemoteSavedHostIdentity', title: `${entry.name} · ${entry.host}:${entry.port}` },
            React.createElement('strong', null, entry.name === entry.host || entry.name === `${entry.host}:${entry.port}` ? `${entry.host}:${entry.port}` : entry.name),
            entry.name === entry.host || entry.name === `${entry.host}:${entry.port}` ? null : React.createElement('span', null, `${entry.host}:${entry.port}`)),
          deleting === entry.id ? React.createElement('div', { className: 'dshDesktopRemoteActions' },
            React.createElement('span', null, t('lanDeleteConfirm', { name: entry.name })),
            React.createElement('button', { type: 'button', disabled: busy || !view.writable, onClick: async () => { if (!begin()) return; try { if (await save({ hosts: view.config.hosts.filter(item => item.id !== entry.id) }, 'remote')) { setDeleting(undefined); if (editing?.id === entry.id) editHost() } } finally { finish() } } }, t('lanDeleteHost')),
            React.createElement('button', { type: 'button', disabled: busy, onClick: () => setDeleting(undefined) }, t('lanCancel')))
            : React.createElement('div', { className: 'dshDesktopRemoteActions' },
              props.onConnect ? React.createElement('button', { className: 'dshDesktopRemotePrimary', type: 'button', disabled: busy, onClick: async () => { if (!begin()) return; try { await connect(entry.id) } finally { finish() } } }, t('lanConnectSaved')) : null,
              React.createElement('button', { className: 'dshDesktopRemoteIconButton', type: 'button', title: t('lanEditHost'), 'aria-label': `${t('lanEditHost')} · ${entry.name}`, disabled: busy || !view.writable, onClick: () => editHost(entry) },
                React.createElement('svg', { viewBox: '0 0 24 24', width: 16, height: 16, fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
                  React.createElement('path', { d: 'm16 3 5 5L9 20l-6 1 1-6L16 3Z M14 5l5 5' }))),
              React.createElement('button', { className: 'dshDesktopRemoteIconButton', type: 'button', title: t('lanDeleteHost'), 'aria-label': `${t('lanDeleteHost')} · ${entry.name}`, disabled: busy || !view.writable, onClick: () => setDeleting(entry.id) },
                React.createElement('svg', { viewBox: '0 0 24 24', width: 16, height: 16, fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
                  React.createElement('path', { d: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7' })))))))),
 renderFeedback(remoteFeedback), internalBusy ? React.createElement('p', { role: 'status', 'aria-live': 'polite' }, t('working')) : null)
    const shareUrls: Array<{ address: string; name?: string; url: string }> = []
    // Only confirmed, committed listener state produces share links. Draft edits
    // and clipboard actions never write or restart the listener.
    if (listening && view.config.enabled && !view.error && !loadError && view.config.accessToken
      && view.listener?.address === view.config.bindAddress && view.listener.port === view.config.port) {
      const addresses = view.config.bindAddress === '0.0.0.0' || view.config.bindAddress === '::'
        ? (view.interfaces ?? []).filter(item => !item.internal && item.family === 'IPv4' && !item.address.startsWith('127.'))
        : [{ address: view.config.bindAddress, name: undefined }]
      for (const item of addresses) {
        if (shareUrls.some(entry => entry.address === item.address)) continue
        try {
          shareUrls.push({ ...item, url: formatLanConnectionUrl({
            host: item.address, port: view.config.port, accessToken: view.config.accessToken,
            ...(view.identityFingerprint === undefined ? {} : { identityFingerprint: view.identityFingerprint }),
          }) })
        } catch { /* Invalid/unavailable addresses and secrets are never shared. */ }
      }
    }
    const localCard = React.createElement('section', { className: 'dshDesktopRemoteConnectionCard dshDesktopRemoteLocalListener' },
      React.createElement('header', null,
        React.createElement('h3', null, t('lanLocalTitle')),
        props.localDeviceName ? React.createElement('strong', { className: 'dshDesktopRemoteHostIdentity' }, props.localDeviceName) : null),
      React.createElement('label', { className: 'dshDesktopRemoteListenerSwitch' },
        React.createElement('span', null, t('lanListener'),
          React.createElement('small', { className: 'dshDesktopRemoteListenerState', role: 'status' },
            t(view.listener === undefined ? 'lanListenerUnknown' : listening ? 'lanListenerRunning' : 'lanListenerStopped'))),
        React.createElement('input', { type: 'checkbox', role: 'switch', checked: listening,
          disabled: busy || !view.writable, onChange: (event: Event) => void saveListener(config, (event.target as HTMLInputElement).checked) })),
      view.error ? React.createElement('p', { className: 'dshDesktopRemoteError', role: 'alert' }, t('lanApplyFailed')) : null,
      shareUrls.length ? React.createElement('div', { className: 'dshDesktopRemoteShare' },
        React.createElement('h4', null, t('lanShareThisDsh')),
        ...shareUrls.map(entry => React.createElement('div', { className: 'dshDesktopRemoteShareEntry', key: entry.address },
          React.createElement('label', null,
            React.createElement('span', null, entry.name ? `${entry.name} · ${entry.address}` : t('lanConnectionUrl')),
            React.createElement('input', { readOnly: true, value: entry.url, autoComplete: 'off', spellCheck: false,
              onFocus: (event: Event) => (event.target as HTMLInputElement).select() })),
          React.createElement('button', { type: 'button', disabled: busy, onClick: () => {
            if (!navigator.clipboard?.writeText) { feedback('local', { error: t('lanCopyUrlFailed') }); return }
            void navigator.clipboard.writeText(entry.url).then(
              () => feedback('local', { notice: { key: 'lanUrlCopied' } }),
              () => feedback('local', { error: t('lanCopyUrlFailed') }))
          } }, t('lanCopyUrl')))),
        React.createElement('p', null, t('lanShareUrlWarning')))
        : listening && !view.error && !loadError ? React.createElement('p', null, t('lanNoShareAddress')) : null,
      React.createElement('div', { className: 'dshDesktopRemoteListener', 'aria-busy': busy },
        React.createElement('div', { className: 'dshDesktopRemoteFields dshDesktopRemoteListenerFields' },
          React.createElement('label', null, React.createElement('span', null, t('lanBindAddress')), React.createElement('select', {
            value: config.bindAddress, disabled: busy || !view.writable || listening,
            onChange: (event: Event) => { update({ bindAddress: (event.target as HTMLSelectElement).value }) },
          }, ...bindOptions.map((item, index) => React.createElement('option', { key: `${index}:${item.address}`, value: item.address, disabled: item.disabled }, item.label)))),
          field(t('lanPort'), config.port, value => { update({ port: value }) }, 'number', listening)),
        React.createElement('div', { className: 'dshDesktopRemoteTokenRow' },
          field(t('lanAccessToken'), config.accessToken, value => { update({ accessToken: value }) }, listenerTokenVisible ? 'text' : 'password', listening),
          visibilityToggle(listenerTokenVisible, () => setListenerTokenVisible(current => !current)),
          React.createElement('button', { type: 'button', disabled: busy || !view.writable || listening, onClick: () => {
            try {
              const bytes = crypto.getRandomValues(new Uint8Array(32))
              const randomToken = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('')
              update({ accessToken: randomToken })
            } catch { feedback('local', { error: t('lanRandomTokenFailed') }) }
          } }, t('lanRandomToken'))),
        internalBusy ? React.createElement('span', { role: 'status' }, t('working')) : localDirty ? React.createElement('span', null, t('unsaved')) : null),
      renderFeedback(localFeedback), props.localFooter)
    return React.createElement('div', { className: 'dshDesktopRemoteLanSettings' }, React.createElement('style', null, lanStyles),
      React.createElement('div', { className: `dshDesktopRemoteConnectionGrid${!props.section || props.section === 'all' ? '' : ' isSingle'}` },
        props.section !== 'local' ? remoteCard : null, props.section !== 'remote' ? localCard : null),
      !view.writable ? React.createElement('p', null, t('readOnly')) : null)
  }
}
