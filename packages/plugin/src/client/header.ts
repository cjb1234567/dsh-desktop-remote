import type { Translate } from '../client-locale.js'
import type { StatusFeed } from '../status-stream.js'
import { formatBitrate, formatByteSize, formatLocalTime, shortDeviceId, transportLabel } from './presentation.js'
import type { ClientReact, RemoteStatus } from './types.js'

export function createRemoteSessionHeaderAction(React: ClientReact) {
  function RemoteSessionHeaderAction(props: {
    control: <T>(endpoint: string, payload?: unknown) => Promise<T>
    statusFeed: StatusFeed<RemoteStatus>
    t: Translate
  }): unknown {
    const { t } = props
    const status = React.useSyncExternalStore(
      props.statusFeed.subscribe,
      props.statusFeed.getSnapshot,
      props.statusFeed.getSnapshot,
    )
    const [busy, setBusy] = React.useState(false)
    const recovery = status?.mode === 'remote' && !status.connected ? status.recovery : undefined
    const retryAt = recovery?.phase === 'waiting' ? recovery.retryAt : undefined
    const [retryBusy, setRetryBusy] = React.useState(false)
    const [requestFailed, setRequestFailed] = React.useState(false)
    const [, tick] = React.useState(0)
    React.useEffect(() => {
      setRequestFailed(false)
      if (retryAt === undefined) return
      const timer = window.setInterval(() => {
        tick(n => n + 1)
        if (Date.now() >= retryAt) window.clearInterval(timer)
      }, 1000)
      return () => window.clearInterval(timer)
    }, [retryAt, recovery?.phase, status?.target?.deviceId])
    const [routeOpen, setRouteOpen] = React.useState(false)
    const [hostReference, setHostReference] = React.useState<{ label: string; platform: string; deviceId: string; invocation: string } | undefined>(undefined)
    const [rightSidebarWidth, setRightSidebarWidth] = React.useState<number | undefined>(undefined)
    React.useEffect(() => {
      const onReference = (event: Event): void => {
        const detail = (event as CustomEvent).detail
        if (detail === null || typeof detail !== 'object') return
        if (typeof detail.label !== 'string' || typeof detail.platform !== 'string' || typeof detail.deviceId !== 'string' || typeof detail.invocation !== 'string') return
        setHostReference(detail)
      }
      window.addEventListener('dsh-desktop-remote-host-reference', onReference)
      return () => window.removeEventListener('dsh-desktop-remote-host-reference', onReference)
    }, [])

    React.useEffect(() => {
      if (status?.mode !== 'remote') return
      return hideLocalSessionActions()
    }, [status?.mode])

    React.useEffect(() => {
      document.documentElement.classList.toggle(
        'dshRemoteCodexTargetActive',
        status?.mode === 'remote' && status.backend === 'codex',
      )
      document.documentElement.classList.toggle(
        'dshRemoteCursorTargetActive',
        status?.mode === 'remote' && status.backend === 'cursor',
      )
      document.documentElement.classList.toggle(
        'dshRemoteAntigravityTargetActive',
        status?.mode === 'remote' && status.backend === 'antigravity',
      )
      document.documentElement.classList.toggle(
        'dshRemotePiTargetActive',
        status?.mode === 'remote' && status.backend === 'pi',
      )
      document.documentElement.classList.toggle(
        'dshRemoteOpencodeTargetActive',
        status?.mode === 'remote' && status.backend === 'opencode',
      )
      return () => {
        document.documentElement.classList.remove('dshRemoteCodexTargetActive')
        document.documentElement.classList.remove('dshRemoteCursorTargetActive')
        document.documentElement.classList.remove('dshRemoteAntigravityTargetActive')
        document.documentElement.classList.remove('dshRemotePiTargetActive')
        document.documentElement.classList.remove('dshRemoteOpencodeTargetActive')
      }
    }, [status?.mode, status?.backend])

    React.useEffect(() => {
      if (!routeOpen) return
      const closeOnEscape = (event: KeyboardEvent): void => {
        if (event.key === 'Escape') setRouteOpen(false)
      }
      document.addEventListener('keydown', closeOnEscape)
      return () => document.removeEventListener('keydown', closeOnEscape)
    }, [routeOpen])

    // DSH 0.3 renders an expanded right sidebar as its own column. Keep the
    // Remote status strip above the conversation but move it left of that
    // column so the panel and the Windows caption controls do not cover the
    // status or its Exit control. Narrow/fullscreen sidebars leave the strip
    // on its normal top-right seat instead of pushing it off-screen.
    React.useEffect(() => {
      if (status?.mode !== 'remote') return undefined
      const measure = (): void => {
        const panel = document.querySelector<HTMLElement>('[data-sidebar-right-open]')
        if (panel === null) {
          setRightSidebarWidth(undefined)
          return
        }
        const width = Math.ceil(panel.getBoundingClientRect().width)
        setRightSidebarWidth(width > 0 && window.innerWidth - width >= 420 ? width : undefined)
      }
      measure()
      const observer = new MutationObserver(measure)
      observer.observe(document.body, {
        subtree: true,
        attributes: true,
        attributeFilter: ['data-sidebar-right-open', 'style'],
      })
      window.addEventListener('resize', measure)
      return () => {
        observer.disconnect()
        window.removeEventListener('resize', measure)
        setRightSidebarWidth(undefined)
      }
    }, [status?.mode])

    const renderHostReference = (): unknown => hostReference === undefined ? null : React.createElement('aside', { className: 'dshDesktopRemoteHostReferencePanel', role: 'dialog', 'aria-label': 'Remote Host' },
      React.createElement('header', null,
        React.createElement('strong', null, 'Remote Host'),
        React.createElement('button', { type: 'button', 'aria-label': t('close'), onClick: () => setHostReference(undefined) }, '×')),
      React.createElement('dl', null,
        React.createElement('div', null, React.createElement('dt', null, '名称'), React.createElement('dd', null, hostReference.label)),
        React.createElement('div', null, React.createElement('dt', null, '系统'), React.createElement('dd', null, hostReference.platform)),
        React.createElement('div', null, React.createElement('dt', null, '设备 ID'), React.createElement('dd', { className: 'isMono' }, hostReference.deviceId)),
        React.createElement('div', null, React.createElement('dt', null, '调用内容'), React.createElement('dd', { className: 'isMono' }, hostReference.invocation))))
    if (status?.controlUnavailable === true) return null
    if (status?.mode !== 'remote') return renderHostReference()
    const exit = async (): Promise<void> => {
      setBusy(true)
      try {
        await props.control('mode.set', { mode: 'local' })
        window.location.reload()
      } catch {
        setRequestFailed(true)
      } finally {
        setBusy(false)
      }
    }
    const transport = status.transport ?? 'Disconnected'
    const networkLabel = transport === 'P2P'
      ? t('remoteNetworkP2p')
      : transport === 'TURN'
        ? t('remoteNetworkTurn')
        : transport === 'Relay'
          ? t('remoteNetworkRelay')
          : transport === 'LAN'
            ? t('remoteNetworkLan')
            : t('remoteNetworkOffline')
    const networkOnline = status.connected === true && transport !== 'Disconnected'
    const routeVia = transport === 'P2P'
      ? t('connectionRouteP2p')
      : transport === 'TURN'
        ? t('connectionRouteTurn')
        : transport === 'Relay'
          ? t('connectionRouteRelay')
          : t('connectionRouteLan')
    const routeViaDetail = transport === 'P2P'
      ? t('connectionRouteP2pDetail')
      : transport === 'TURN'
        ? t('connectionRouteTurnDetail')
        : transport === 'Relay'
          ? t('connectionRouteRelayDetail')
          : t('connectionRouteLanDetail')
    const network = status.network
    const webRtc = status.lan === undefined ? network?.webRtc : undefined
    const controlStateLabel = network?.controlChannelState === 'connecting'
      ? t('controlStateConnecting')
      : network?.controlChannelState === 'open'
        ? t('controlStateOpen')
        : network?.controlChannelState === 'closing'
          ? t('controlStateClosing')
          : t('controlStateClosed')
    const detailValue = (value: string | number | undefined): string => value === undefined || value === ''
      ? t('notProvided')
      : String(value)
    const candidateLabel = (value: string | undefined): string => value === 'host'
      ? t('candidateHost')
      : value === 'srflx'
        ? t('candidateSrflx')
        : value === 'prflx'
          ? t('candidatePrflx')
          : value === 'relay'
            ? t('candidateRelay')
            : detailValue(value)
    const fact = (label: string, value: string, mono = false): unknown => React.createElement('div', null,
      React.createElement('dt', null, label),
      React.createElement('dd', { className: mono ? 'isMono' : undefined, title: mono ? value : undefined }, value))
    const headerStyle = rightSidebarWidth === undefined
      ? undefined
      : {
          right: `${rightSidebarWidth + 24}px`,
          maxWidth: `max(260px, calc(100vw - ${rightSidebarWidth + 320}px))`,
        }
    if (recovery) {
      const retry = async (): Promise<void> => {
        setRetryBusy(true)
        setRequestFailed(false)
        try { await props.control('remote.retry') }
        catch { setRequestFailed(true) }
        finally { setRetryBusy(false) }
      }
      const seconds = retryAt === undefined ? 0 : Math.ceil((retryAt - Date.now()) / 1000)
      const label = recovery.phase === 'stopped' ? t('recoveryStopped')
        : recovery.phase === 'connecting' ? t('recoveryConnecting', { attempt: recovery.attempt })
        : seconds > 0 ? t('recoveryWaiting', { seconds }) : t('reconnectingAction')
      return React.createElement('div', { className: 'dshDesktopRemoteSessionHeader dshDesktopRemoteRecovery', style: headerStyle },
        React.createElement('span', { className: 'dshDesktopRemoteSessionTarget', title: status.target?.name }, status.target?.name ?? t('host')),
        React.createElement('span', { role: 'status', title: recovery.reason, 'aria-live': seconds > 0 ? 'off' : 'polite' }, label,
          recovery.phase === 'stopped' && recovery.reason ? ` (${recovery.reason})` : null),
        requestFailed ? React.createElement('span', { role: 'alert' }, t('recoveryActionFailed')) : null,
        recovery.phase === 'waiting' ? React.createElement('button', {
          type: 'button', className: 'dshDesktopRemoteHeaderExitLink', disabled: busy || retryBusy, onClick: () => void retry(),
        }, t('recoveryRetry')) : null,
        React.createElement('button', { type: 'button', className: 'dshDesktopRemoteHeaderExitLink', disabled: busy, onClick: () => void exit() }, t('recoveryExit')))
    }
    return React.createElement('div', { className: 'dshDesktopRemoteSessionHeader', role: 'status', style: headerStyle },
      React.createElement('svg', {
        viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7,
        strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
      }, React.createElement('rect', { x: 3, y: 4, width: 18, height: 13, rx: 2 }), React.createElement('path', { d: 'M8 21h8M12 17v4' })),
      React.createElement('span', { className: 'dshDesktopRemoteSessionTarget' }, t('remoteModeLabel', { name: status.target?.name ?? t('host') })),
      React.createElement('button', {
        type: 'button',
        className: `dshDesktopRemoteNetwork${networkOnline ? ' isOnline' : ' isOffline'}`,
        title: networkLabel,
        disabled: !networkOnline,
        'aria-haspopup': 'dialog',
        'aria-expanded': routeOpen,
        onClick: () => setRouteOpen(value => !value),
      }, React.createElement('i', { 'aria-hidden': true }), networkLabel),
      networkOnline ? React.createElement('span', { className: 'dshDesktopRemoteEncrypted' }, t('remoteLinkEncrypted')) : null,
      renderHostReference(),
      requestFailed ? React.createElement('span', { role: 'alert' }, t('recoveryActionFailed')) : null,
      React.createElement('button', { type: 'button', className: 'dshDesktopRemoteHeaderExitLink', disabled: busy, onClick: () => void exit() }, t('exitRemote')),
      !routeOpen ? null : React.createElement('div', {
        className: 'dshDesktopRemoteRouteBackdrop',
        role: 'presentation',
        onMouseDown: (event: MouseEvent) => { if (event.target === event.currentTarget) setRouteOpen(false) },
      }, React.createElement('section', {
        className: 'dshDesktopRemoteRoutePanel',
        role: 'dialog',
        'aria-label': t('connectionRouteTitle'),
      }, React.createElement('header', null,
        React.createElement('strong', null, t('connectionRouteTitle')),
        React.createElement('button', { type: 'button', 'aria-label': t('close'), onClick: () => setRouteOpen(false) }, '×')),
        React.createElement('ol', null,
          React.createElement('li', null,
            React.createElement('small', null, t('connectionRouteFrom')),
            React.createElement('strong', null, network?.local.name ?? t('connectionRouteCurrentDevice')),
            network === undefined ? null : React.createElement('span', null, `${network.local.platform} · ${shortDeviceId(network.local.deviceId)}`)),
          React.createElement('li', null,
            React.createElement('small', null, t('connectionRouteVia')),
            React.createElement('strong', null, routeVia),
            React.createElement('span', null, routeViaDetail)),
          React.createElement('li', null,
            React.createElement('small', null, t('connectionRouteTo')),
            React.createElement('strong', null, network?.remote.name ?? status.target?.name ?? t('host')),
            React.createElement('span', null, network === undefined
              ? t('connectionRouteHost')
              : `${network.remote.platform} · ${shortDeviceId(network.remote.deviceId)}`))),
        network === undefined ? null : React.createElement('section', { className: 'dshDesktopRemoteRouteSection' },
          React.createElement('h3', null, t('connectionDetailsConnection')),
          React.createElement('dl', null,
            fact(t('connectionId'), detailValue(network.connectionId), true),
            fact(t('connectedAt'), network.connectedAt === undefined ? t('notProvided') : formatLocalTime(network.connectedAt)),
            fact(t('preferredTransports'), network.preferredTransports.map(value => transportLabel(value, t)).join(' → ')),
            fact(t('controlChannel'), `WebSocket · ${controlStateLabel}`),
            fact(t('controlAddress'), network.controlChannelUrl, true))),
        webRtc === undefined ? null : React.createElement('section', { className: 'dshDesktopRemoteRouteSection' },
          React.createElement('h3', null, t('connectionDetailsWebRtc')),
          React.createElement('dl', null,
            fact(t('peerState'), `${webRtc.connectionState} · ICE ${webRtc.iceConnectionState}`),
            fact(t('dataChannel'), detailValue(webRtc.dataChannelState)),
            fact(t('localCandidate'), candidateLabel(webRtc.localCandidateType)),
            fact(t('remoteCandidate'), candidateLabel(webRtc.remoteCandidateType)),
            fact(t('localAddress'), detailValue(webRtc.localAddress), true),
            fact(t('remoteAddress'), detailValue(webRtc.remoteAddress), true),
            fact(t('networkProtocol'), detailValue(webRtc.protocol?.toUpperCase())),
            fact(t('relayProtocol'), detailValue(webRtc.relayProtocol?.toUpperCase())),
            fact(t('roundTripTime'), webRtc.currentRoundTripTimeMs === undefined
              ? t('notProvided')
              : `${webRtc.currentRoundTripTimeMs.toLocaleString()} ms`),
            fact(t('availableBitrate'), webRtc.availableOutgoingBitrate === undefined
              ? t('notProvided')
              : formatBitrate(webRtc.availableOutgoingBitrate)),
            fact(t('bytesSent'), webRtc.bytesSent === undefined ? t('notProvided') : formatByteSize(webRtc.bytesSent)),
            fact(t('bytesReceived'), webRtc.bytesReceived === undefined ? t('notProvided') : formatByteSize(webRtc.bytesReceived)))),
        React.createElement('p', null, t(status.lan === undefined ? 'connectionRouteEncrypted' : 'lanEncrypted')))))
  }

  return RemoteSessionHeaderAction
}

export function hideLocalSessionActions(): () => void {
  const selector = 'button,a,[role="button"]'
  const hiddenAttribute = 'data-dsh-desktop-remote-hidden-action'
  const localAction = /(?:open|打开).{0,12}vs\s*code|vs\s*code.{0,12}(?:open|打开)|session\s*logs?|download.{0,12}session\s*logs?|会话日志|下载.{0,8}日志/i
  const inspect = (root: ParentNode): void => {
    const candidates = root instanceof Element && root.matches(selector)
      ? [root, ...Array.from(root.querySelectorAll(selector))]
      : Array.from(root.querySelectorAll(selector))
    for (const candidate of candidates) {
      if (candidate.closest('.dshDesktopRemoteSessionHeader') !== null) continue
      const label = [
        candidate.getAttribute('aria-label'),
        candidate.getAttribute('title'),
        candidate.getAttribute('data-tooltip'),
        candidate.textContent,
      ].filter(Boolean).join(' ')
      if (localAction.test(label)) candidate.setAttribute(hiddenAttribute, '')
    }
  }
  inspect(document.body)
  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (record.type === 'attributes') inspect(record.target as Element)
      for (const node of Array.from(record.addedNodes)) {
        if (node instanceof Element) inspect(node)
      }
    }
  })
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['aria-label', 'title', 'data-tooltip'],
  })
  return () => {
    observer.disconnect()
    document.querySelectorAll(`[${hiddenAttribute}]`).forEach(element => element.removeAttribute(hiddenAttribute))
  }
}


export function createRemoteHostReferenceView(React: ClientReact): unknown {
  return function RemoteHostReferenceView(): unknown {
    const [reference, setReference] = React.useState<{ label: string; platform: string; deviceId: string; invocation: string } | undefined>(undefined)
    React.useEffect(() => {
      const onReference = (event: Event): void => {
        const detail = (event as CustomEvent).detail
        if (detail && typeof detail === 'object' && typeof detail.label === 'string' && typeof detail.platform === 'string' && typeof detail.deviceId === 'string' && typeof detail.invocation === 'string') setReference(detail)
      }
      window.addEventListener('dsh-desktop-remote-host-reference', onReference)
      return () => window.removeEventListener('dsh-desktop-remote-host-reference', onReference)
    }, [])
    if (!reference) return React.createElement('div', { className: 'dshDesktopRemoteHostReferenceEmpty' }, '点击消息中的主机引用查看详情')
    const row = (label: string, value: string, mono = false): unknown => React.createElement('div', null, React.createElement('dt', null, label), React.createElement('dd', { className: mono ? 'isMono' : undefined }, value))
    return React.createElement('section', { className: 'dshDesktopRemoteHostReferenceView' }, React.createElement('h2', null, reference.label), React.createElement('dl', null, row('系统', reference.platform), row('设备 ID', reference.deviceId, true), row('远端调用', reference.invocation)))
  }
}
