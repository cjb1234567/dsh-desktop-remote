import * as DshConnection from '@deepseek-ai/dsh-client-connection'
import type { Context } from '@deepseek-ai/cordis'
// Type-only: pulls the `ctx.settings` Context merge and the rc.1 forms type.
import type { SettingsForms } from '@deepseek-ai/dsh-settings'
import { ClientModeRuntime, type HostConnectionHandle } from './client-runtime.js'
import {
  Config,
  resolveConfig,
  type Config as ConfigShape,
  type ConfigInput,
  type EntryConfig,
  type ResolvedConfig,
} from './config.js'
import { PluginControlRuntime, type PluginSettingsBinding } from './control-runtime.js'
import type { HostWebServerLike } from './control-route.js'
import { IdentityStore, serverStorageDirectory } from './identity-store.js'
import { SafeLogger } from './logging.js'
import { HostPluginRuntime } from './service.js'
import { ClientServerApi } from './server-api.js'
import { ServerCredentialStore } from './server-credentials.js'
import type { TypertGatewayLike } from './typert-gateway-contract.js'
import { subprocessTerminalSpawner, type HostSubprocessLike } from './codex-workspace-bridge.js'
import { TypertGatewaySwitch } from './typert-gateway-switch.js'
import type { FileViewerHostServiceLike } from './file-viewer-bridge.js'
import { createPluginRouteDispatcher, type PluginRouteConnectionLike } from './plugin-route-dispatcher.js'
import { installRemoteDiscoveryTools } from './remote-tools.js'
import {
  installTuiRemoteCommand,
  type TuiRemoteBinding,
  type TuiRemoteTarget,
} from './tui-command.js'
import { runHmrSafe, type HmrContextLike } from './hmr-safe-settings.js'

declare module '@deepseek-ai/cordis' {
  interface Events {
    'loader/volatile-update'(paths: readonly (readonly string[])[]): void
  }
  interface Context {
    dshDesktopRemote: HostPluginRuntime
    dshDesktopRemoteClient: ClientModeRuntime
    typertGateway: TypertGatewayLike
  }
}

export const name = 'dsh-desktop-remote'
export { Config }

// Settings-registry generation (≤0.1.6). The branded `SettingsNamespace` type
// was removed with the registry in rc.1, so the literals stay plain strings.
const pluginSettingsNamespace = 'dsh-desktop-remote'

/** Fallback entry id when the Loader cannot locate this plugin's entry. */
const DEFAULT_ENTRY_ID = 'dsh-desktop-remote'
/** Root include entry id prefixing every profile row's Loader path id. */
const INCLUDE_ENTRY_PREFIX = 'include:'

/**
 * ≤0.1.6 settings registry seam (removed by DSH 0.1.7-rc.1, DSH-0.1.7-RC1-04).
 * Kept structural so the plugin can still activate on the registry generation
 * while `ctx.settings` types only describe the rc.1 `SettingsForms` face.
 */
interface LegacySettingsScopeLike {
  get(): ConfigInput
  replace(section: Config): Promise<unknown>
}

interface LegacySettingsProviderLike {
  register(ns: string, schema: unknown, options: {
    base?: ConfigInput
    applies?: 'live' | 'restart'
    validate?: (value: ConfigInput) => void
  }): LegacySettingsScopeLike
  describe?(): Array<{ ns: string; user?: unknown }>
}

/** Union of the two settings service generations this plugin must activate on. */
type SettingsServiceLike = SettingsForms | LegacySettingsProviderLike

interface LoaderEntryLike {
  id: string
  disabled?: boolean
  /** Loader fiber of the entry; absent while an entry has never been mounted. */
  fiber?: { state?: number }
  options: {
    config?: ConfigInput
    id: string
    name?: string
    disabled?: boolean | null
  }
}

interface LoaderLike {
  entries(): Iterable<LoaderEntryLike>
  locate?(fiber?: unknown): string | undefined
}

/** How often a paused/suspended plugin re-checks upstream Gateway ownership. */
const UPSTREAM_CONFLICT_POLL_MS = 1_500

/**
 * Upstream assemblies that own the same Harness Gateway when active. 0.6.x
 * renamed its services to dsHarnessRemote/dsHarnessRemoteClient; keep the old
 * names for older installs and detect both without touching the other plugin.
 */
const UPSTREAM_REMOTE_NAMES = ['ds-harness-remote', 'dsh-remote'] as const
const UPSTREAM_REMOTE_SERVICES = ['dshRemote', 'dshRemoteClient', 'dsHarnessRemote', 'dsHarnessRemoteClient'] as const

/** Active Cordis fiber states: PENDING, LOADING and ACTIVE. */
const LIVE_FIBER_MAX_STATE = 2

interface DshWebServerPortLike {
  port?: number
}

export function apply(ctx: Context, entry: EntryConfig | ConfigShape | undefined = undefined): void {
  const readConfig = (): ConfigInput => readEntryConfig(entry)
  const entryId = locateEntryId(ctx)
  // rc.1 (DSH-0.1.7-RC1-04): the settings-namespace registry is gone. The
  // plugin declares its editable fields as the entry's volatile Cordis Config
  // (config.ts) and only records its page policy here (`auto: false` — the
  // plugin ships its own card); values persist in the active profile's
  // `cordis.patch.yml` under this entry id.
  //
  // Only the rc.1 `SettingsForms` face has `configure`. On the ≤0.1.6 registry
  // generation `register` owns the page policy (see `activate`), so feature
  // detection keeps the retired call from throwing during activation.
  ctx.inject(['settings'], (settingsContext) => {
    const settings = settingsContext.settings
    if (isLegacySettingsProvider(settings)) return
    settingsContext.effect(() => settings.configure({ auto: false }, ctx.fiber))
  })
  const tuiCommandsAvailable = ctx.get('commands', false) !== undefined
    && ctx.get('tuiScenes', false) !== undefined
  const tuiBinding: TuiRemoteBinding | undefined = tuiCommandsAvailable ? {} : undefined
  // Entry-level TUI injects make this synchronous with the Loader activation,
  // which is required by dsh-TUI's authenticated scene/completion registries.
  if (tuiBinding !== undefined) installTuiRemoteCommand(ctx, () => tuiBinding.target)

  // A terminal-only dsh-TUI profile has no browser `connection` service.
  // A Gateway without a stream carrier still supports the Host
  // control plane and `/remote` account commands. Desktop
  // profiles still wait for one complete official Harness carrier.
  //
  // Other Remote plugins (for example upstream `ds-harness-remote`) may be
  // enabled in the same profile. Only one plugin may route the shared Harness
  // Gateway, so while one of them is actually running this plugin keeps its
  // footer entry and control route but leaves its Host runtime stopped; it
  // resumes automatically once the other plugin goes away. Merely configured
  // upstream rows (no live fiber) do not block this plugin.
  const activateWhenCarrierReady = (runtimeContext: Context): void | Promise<void> => {
    const gateway = runtimeContext.get('typertGateway') as TypertGatewayLike
    const connection = runtimeContext.get('connection') as HostConnectionHandle | undefined
    const webServer = runtimeContext.get('webServer') as HostWebServerLike | undefined
    let disposePendingControl: (() => Promise<void>) | undefined
    const installPendingControl = (): void => {
      if (connection === undefined || disposePendingControl !== undefined) return
      disposePendingControl = runtimeContext.effect(() => {
        const control = new PluginControlRuntime(
          resolveConfig(readConfig()),
          new IdentityStore().directory,
          undefined,
          undefined,
          undefined,
        )
        return control.register(connection, webServer)
      }, 'dsh-desktop-remote pending control')
    }
    const startActiveRuntime = async (activeContext: Context): Promise<void> => {
      await disposePendingControl?.()
      disposePendingControl = undefined
      await activate(activeContext, readConfig, entryId, tuiBinding, ctx)
    }
    if (upstreamRemoteActive(runtimeContext)) {
      return activateSuspended(runtimeContext, readConfig, entryId)
    }
    if (
      tuiCommandsAvailable
      || new TypertGatewaySwitch(gateway).supportsCarrier()
    ) {
      return startActiveRuntime(runtimeContext)
    }
    installPendingControl()
  }

  if (tuiCommandsAvailable) {
    ctx.inject(['settings', 'typertGateway'], activateWhenCarrierReady)
  } else {
    ctx.inject(['settings', 'connection', 'typertGateway'], activateWhenCarrierReady)
  }
}

async function activate(
  ctx: Context,
  readConfig: () => ConfigInput,
  entryId: string,
  tuiBinding?: TuiRemoteBinding,
  ownerContext: Context = ctx,
): Promise<void> {
  const settings = ctx.get('settings') as SettingsServiceLike | undefined
  const settingsBinding = await createSettingsBinding(ctx, settings, readConfig, entryId)
  const connection = ctx.get('connection') as HostConnectionHandle | undefined
  const webServer = ctx.get('webServer') as HostWebServerLike | undefined
  // Settings registration may yield while another Remote plugin starts. Never
  // capture the shared Gateway after it has become the active owner.
  if (upstreamRemoteActive(ctx)) {
    await activateSuspended(ctx, readConfig, entryId)
    return
  }
  // Reads resolve through the binding so the ≤0.1.6 scope's user layer (not the
  // raw composition seed) is honored; the rc.1 binding reads the live Config.
  const resolvedConfig = resolveConfig(settingsBinding?.get() ?? readConfig())
  // dsh-TUI has no settings UI or browser connection. In that profile the
  // QR-authorized Host is enabled against the hosted Server by default.
  const config: ResolvedConfig = { ...resolvedConfig, serverUrl: undefined }
  const defaultIdentityDirectory = new IdentityStore().directory
  // Mirrors SafeLogger output to the process stdout/stderr as well as the DSH
  // logger: the web process stdout is captured by the Desktop shell into
  // desktop.log, so remote RPC/transport diagnostics stay greppable there.
  const logger = new SafeLogger({
    debug: message => { ctx.logger.debug(message); console.debug(message) },
    info: message => { ctx.logger.info(message); console.info(message) },
    warn: message => { ctx.logger.warn(message); console.warn(message) },
    error: message => { ctx.logger.error(message); console.error(message) },
  }, config.logLevel)
  // The official Typert gateway (`typertGateway` from dsh-api-gateway) is the
  // dispatch path behind `/api/commands/*` on the host. It is an explicit
  // activation dependency so a peer bridge never silently omits commands.
  // Selection is installed per activation; the switch restores only the
  // methods it still owns, so another Remote plugin's wrapper stays intact.
  const nativeTypertGateway = ctx.get('typertGateway') as TypertGatewayLike
  const hostGateway = new TypertGatewaySwitch(nativeTypertGateway)
  const localTypertGateway = hostGateway.local()
  // Only the authenticated ConnectionController callback creates these owner
  // peers. Never share a browser Peer or accept a principal from the tunnel.
  // Prefer the public connection helper (0.3+), which returns a Peer tied to
  // the running Host's implementation. The bundled constructor remains as a
  // fallback for TUI profiles without a browser `connection` service.
  const connectionExports = DshConnection as Record<string, unknown>
  const PeerConstructor = (typeof connectionExports.Peer === 'function'
    ? connectionExports.Peer
    : connectionExports.OperatorPeer) as (new (ctx: Context, options?: unknown) => { dispose(): unknown }) | undefined
  let createOwnerPeer: (() => { dispose?: () => unknown } | undefined) | undefined
  if (typeof connection?.createPeer === 'function') {
    createOwnerPeer = () => connection.createPeer!({ principal: { kind: 'owner' as const }, interactions: 'none' })
  } else if (typeof PeerConstructor === 'function') {
    createOwnerPeer = () => new PeerConstructor!(ctx, { principal: { kind: 'owner' } })
  }
  if (createOwnerPeer !== undefined) {
    const makePeer = createOwnerPeer
    localTypertGateway.createPeer = () => {
      const peer = makePeer()
      if (peer === undefined) throw new Error('The Host Connection could not create an owner Peer.')
      return {
        ...hostGateway.local(peer),
        dispose: async () => {
          await peer.dispose?.()
        },
      }
    }
  }
  // The Host `subprocess` service owns PTY allocation, containment, and process
  // termination for remote terminals. Profiles without it fall back to the plain
  // pipe spawner inside the bridge.
  const subprocess = ctx.get('subprocess', false) as HostSubprocessLike | undefined
  const createRuntimes = (config: ResolvedConfig) => {
    // A root volatile disable must close the listener even if its saved LAN
    // preference remains enabled for the next activation.
    config = { ...config, lan: { ...config.lan, enabled: config.enabled && config.lan.enabled } }
    const hostIdentities = new IdentityStore({
      directory: config.serverUrl === undefined
        ? defaultIdentityDirectory
        : serverStorageDirectory(defaultIdentityDirectory, config.serverUrl, 'host'),
    })
    const runtime = new HostPluginRuntime(
      config,
      hostIdentities,
      logger,
      localTypertGateway,
      () => ctx.get('fileViewerHost') as FileViewerHostServiceLike | undefined,
      subprocess === undefined ? undefined : subprocessTerminalSpawner(subprocess),
      peer => createPluginRouteDispatcher(
        () => ctx.get('connection') as PluginRouteConnectionLike | undefined,
        () => (ctx.get('webServer') as DshWebServerPortLike | undefined)?.port,
        peer,
      ),
    )

    let clientRuntime: ClientModeRuntime | undefined
    if (connection !== undefined) {
      const clientIdentities = new IdentityStore({
        directory: `${defaultIdentityDirectory}/client`,
      })
      clientRuntime = new ClientModeRuntime(
        config,
        clientIdentities,
        new ClientServerApi('http://127.0.0.1', new ServerCredentialStore(clientIdentities.directory)),
        nativeTypertGateway,
        logger,
        runtime,
      )
    }

    return { runtime, clientRuntime }
  }
  let { runtime, clientRuntime } = createRuntimes(config)
  let closed = false
  let clientServiceProvided = clientRuntime !== undefined
  let startup: Promise<void> | undefined
  let replacement: Promise<{ client: ClientModeRuntime | undefined; host: HostPluginRuntime }> | undefined
  const replaceServer = (next: ResolvedConfig) => {
    const operation = async () => {
      await startup
      if (closed) throw new Error('Remote plugin is closed')
      // Stop both authorities before loading identities scoped to another Server.
      const shutdown = await Promise.allSettled([clientRuntime?.close(), runtime.close()])
      const failure = shutdown.find(result => result.status === 'rejected')
      if (failure?.status === 'rejected') throw failure.reason
      if (closed) throw new Error('Remote plugin is closed')
      const fresh = createRuntimes(next)
      try {
        await fresh.runtime.start()
        await fresh.clientRuntime?.start()
        if (closed) throw new Error('Remote plugin is closed')
      } catch (error) {
        await Promise.allSettled([fresh.clientRuntime?.close(), fresh.runtime.close()])
        throw error
      }
      runtime = fresh.runtime
      clientRuntime = fresh.clientRuntime
      ctx.dshDesktopRemote = runtime
      if (clientRuntime !== undefined) {
        if (clientServiceProvided) ctx.dshDesktopRemoteClient = clientRuntime
        else {
          ctx.provide('dshDesktopRemoteClient', clientRuntime)
          clientServiceProvided = true
        }
      }
      tuiTarget = { runtime, config: next }
      if (tuiBinding !== undefined) tuiBinding.target = tuiTarget
      return { client: clientRuntime, host: runtime }
    }
    replacement = operation()
    return replacement
  }

  const remoteTools = installRemoteDiscoveryTools(ctx, () =>
    closed || !resolveConfig(settingsBinding?.get() ?? readConfig()).enabled || !resolveConfig(settingsBinding?.get() ?? readConfig()).remoteTools?.enabled
      ? undefined
      : clientRuntime, config.enabled && (config.remoteTools?.enabled ?? true))
  const controlRuntime = new PluginControlRuntime(config, defaultIdentityDirectory, settingsBinding, clientRuntime, runtime, replaceServer,
    enabled => remoteTools.setEnabled(enabled))
  const hmr = ctx.get('hmr', false) as HmrContextLike | undefined
  const scheduleExternalSettings = (): void => {
    // Never await runtime replacement from Loader reconciliation: shutdown can
    // depend on that very reconciliation finishing. The pump only launches the
    // synchronization; holding it while waiting for the control queue would
    // deadlock a queued custom save that itself needs the settings-write pump.
    void runHmrSafe(async () => {
      if (closed) return
      void controlRuntime.synchronizeExternalSettings().catch(() => {
        logger.warn('LAN settings synchronization failed', { code: 'LAN_CONFIG_APPLY_FAILED' })
      })
    }, hmr).catch(() => {
      logger.warn('LAN settings synchronization could not be scheduled', { code: 'LAN_CONFIG_APPLY_FAILED' })
    })
  }
  controlRuntime.setExternalSettingsScheduler(scheduleExternalSettings)
  ctx.effect(() => ownerContext.on('loader/volatile-update', () => {
    if (controlRuntime.acceptsExternalSettingsUpdate()) scheduleExternalSettings()
  }), 'dsh-desktop-remote volatile settings observer')

  ctx.provide('dshDesktopRemote', runtime)
  if (clientRuntime !== undefined) ctx.provide('dshDesktopRemoteClient', clientRuntime)
  let tuiTarget: TuiRemoteTarget = { runtime, config }
  if (tuiBinding !== undefined) tuiBinding.target = tuiTarget
  let disposeControl: (() => Promise<void>) | undefined
  let shutdown: Promise<void> | undefined
  const closeRuntime = (): Promise<void> => {
    if (shutdown !== undefined) return shutdown
    closed = true
    if (tuiBinding?.target === tuiTarget) tuiBinding.target = undefined
    // close() detaches remote selection synchronously, before yielding. A newer
    // gateway owner must not observe or inherit LAN's selected remote authority.
    const clientClose = clientRuntime?.close()
    shutdown = (async () => {
      await replacement?.catch(() => undefined)
      const results = await Promise.allSettled([
        Promise.resolve().then(() => disposeControl?.()),
        clientClose,
        Promise.resolve().then(() => runtime.close()),
      ])
      const failure = results.find(result => result.status === 'rejected')
      if (failure?.status === 'rejected') throw failure.reason
    })()
    return shutdown
  }
  await ctx.effect(async () => {
    disposeControl = connection === undefined ? undefined : controlRuntime.register(connection, webServer)
    try {
      startup = (async () => {
        await runtime.start()
        if (clientRuntime !== undefined) {
          await clientRuntime.start()
        } else {
          logger.warn('client remote mode is unavailable', {
            serverConfigured: config.serverUrl !== undefined,
            remoteGatewayAvailable: localTypertGateway.supportsCarrier,
            connectionAvailable: connection !== undefined,
          })
        }
      })()
      await startup
    } catch (error) {
      if (tuiBinding?.target === tuiTarget) tuiBinding.target = undefined
      await disposeControl?.()
      await clientRuntime?.close()
      await runtime.close()
      throw error
    }
    return closeRuntime
  }, 'dsh-desktop-remote lifecycle')

  let suspendStarted = false
  const suspendForUpstream = (): void => {
    if (closed || suspendStarted) return
    suspendStarted = true
    logger.warn('Remote Host paused because another Remote plugin owns the Harness Gateway; it resumes automatically when that plugin stops.', {
      code: 'LAN_GATEWAY_CONFLICT',
    })
    // Release only our own Gateway authority, Host and control route. The
    // footer entry survives the restart: the suspended activation re-registers
    // a control route with the conflict notice instead of removing the plugin.
    void closeRuntime().catch(() => undefined).finally(() => {
      void ctx.fiber.restart().catch(() => { suspendStarted = false })
    })
  }
  // A running upstream plugin publishes one of these services. The Loader
  // monitor below also covers an upstream that is still starting.
  for (const service of UPSTREAM_REMOTE_SERVICES) {
    ctx.inject([service], suspendForUpstream)
  }
  ctx.effect(() => {
    const timer = setInterval(() => {
      if (upstreamRemoteActive(ctx)) suspendForUpstream()
    }, UPSTREAM_CONFLICT_POLL_MS)
    return () => clearInterval(timer)
  }, 'dsh-desktop-remote upstream ownership monitor')
}

/**
 * Keep this plugin mounted while another Remote plugin owns the shared Harness
 * Gateway: register only the settings/control shell, report the ownership
 * conflict to the client, and retry the full activation after upstream leaves.
 *
 * The plugin fiber stays alive, so the sidebar entry never disappears and does
 * not flash while the other plugin is being toggled.
 */
async function activateSuspended(
  ctx: Context,
  readConfig: () => ConfigInput,
  entryId: string,
): Promise<void> {
  const settings = ctx.get('settings') as SettingsServiceLike | undefined
  const settingsBinding = await createSettingsBinding(ctx, settings, readConfig, entryId)
  const connection = ctx.get('connection') as HostConnectionHandle | undefined
  const webServer = ctx.get('webServer') as HostWebServerLike | undefined
  if (connection !== undefined) {
    ctx.effect(() => {
      const control = new PluginControlRuntime(
        resolveConfig(settingsBinding?.get() ?? readConfig()),
        new IdentityStore().directory,
        settingsBinding,
        undefined,
        undefined,
      )
      control.setStatusNotice('UPSTREAM_CONFLICT')
      return control.register(connection, webServer)
    }, 'dsh-desktop-remote suspended control')
  }
  ctx.effect(() => {
    let restarting = false
    const timer = setInterval(() => {
      if (restarting || upstreamRemoteActive(ctx)) return
      restarting = true
      clearInterval(timer)
      void ctx.fiber.restart().catch(() => { restarting = false })
    }, UPSTREAM_CONFLICT_POLL_MS)
    return () => clearInterval(timer)
  }, 'dsh-desktop-remote suspended retry')
}

/** Whether another Remote plugin currently owns the shared Harness Gateway. */
function upstreamRemoteActive(ctx: Context): boolean {
  if (UPSTREAM_REMOTE_SERVICES.some(service => ctx.get(service, false) !== undefined)) return true
  const loader = ctx.get('loader', false) as LoaderLike | undefined
  if (typeof loader?.entries !== 'function') return false
  for (const entry of loader.entries()) {
    if (!isUpstreamRemoteEntry(entry)) continue
    const state = entry.fiber?.state
    if (state !== undefined && state <= LIVE_FIBER_MAX_STATE) return true
  }
  return false
}

/**
 * Configured upstream rows that are not mounted do not own the Gateway. This
 * keeps a crashed or deliberately disabled upstream from blocking this plugin.
 */
function isUpstreamRemoteEntry(entry: LoaderEntryLike): boolean {
  return UPSTREAM_REMOTE_NAMES.includes(entry.options.name as typeof UPSTREAM_REMOTE_NAMES[number])
    && !(entry.disabled ?? entry.options.disabled ?? false)
    && entry.options.config?.enabled !== false
}

/**
 * Read the plugin entry's config. The Loader passes the resolved
 * {@link EntryConfig} (a live `Volatile` reference); a direct `ctx.plugin()`
 * caller passes the plain composition object instead.
 */
function readEntryConfig(entry: EntryConfig | ConfigShape | undefined): ConfigInput {
  if (entry === undefined) return {}
  return isEntryConfig(entry) ? entry.get() : entry
}

/** Whether a config value is the Loader's live volatile reference. */
function isEntryConfig(value: EntryConfig | ConfigShape): value is EntryConfig {
  return typeof (value as { get?: unknown }).get === 'function'
}

/** Entry id whose live Config backs this plugin instance's settings writes. */
function locateEntryId(ctx: Context): string {
  const loader = ctx.get('loader') as LoaderLike | undefined
  // `Entry.id` is the tree path (`include:<row>` for a direct profile row, or
  // `<include>:<group>:<row>` under a group), while `ctx.settings` and
  // configEditor address an entry by its own `options.id` (DSH-0.1.7-RC1-04).
  // Resolve the located path back through the Loader so a bundle-include mount
  // and a plain insert row both derive the same configurable id.
  const located = loader?.locate?.(ctx.fiber)
  if (located === undefined) return DEFAULT_ENTRY_ID
  if (typeof loader?.entries === 'function') {
    for (const entry of loader.entries()) {
      if (entry.id === located) return entry.options.id
    }
  }
  // Fallback for a tree whose entries are not enumerable: the root include's
  // path component is the only prefix a direct profile row carries.
  return located.startsWith(INCLUDE_ENTRY_PREFIX) ? located.slice(INCLUDE_ENTRY_PREFIX.length) : located
}

/**
 * Build the live read/write face for this instance's settings.
 *
 * DSH 0.1.7-rc.1 (DSH-0.1.7-RC1-04) replaced the namespace registry with
 * profile-owned `SettingsForms`: reads come from the entry's live volatile
 * Config and writes go to `settings.replace(entryId, section)`. The ≤0.1.6
 * registry generation still exposes `register(ns, Config, …)`, whose scope is
 * the read/write pair. Feature detection keeps both generations on one binding
 * seam so `PluginControlRuntime` never branches on the host version.
 */
async function createSettingsBinding(
  ctx: Context,
  settings: SettingsServiceLike | undefined,
  readConfig: () => ConfigInput,
  entryId: string,
): Promise<PluginSettingsBinding | undefined> {
  if (settings === undefined) return undefined
  const hmr = ctx.get('hmr', false) as HmrContextLike | undefined
  if (!isLegacySettingsProvider(settings)) {
    return {
      get: readConfig,
      replace: section => runHmrSafe<void>(async () => { await settings.replace(entryId, section) }, hmr),
    }
  }
  const scope = settings.register(pluginSettingsNamespace, Config, {
    base: readConfig(),
    applies: 'restart',
    validate: value => { resolveConfig(value) },
  })
  // LAN owns an independent settings section. Never register or copy the
  // upstream Remote namespace while both plugins may be mounted.
  return {
    get: () => scope.get(),
    replace: section => runHmrSafe<void>(async () => { await scope.replace(section) }, hmr),
  }
}

/** Whether the settings service is the ≤0.1.6 registry generation. */
function isLegacySettingsProvider(value: unknown): value is LegacySettingsProviderLike {
  return typeof value === 'object' && value !== null
    && typeof (value as { register?: unknown }).register === 'function'
}

export type { ResolvedConfig } from './config.js'
export { resolveConfig } from './config.js'
export { ConnectionController, ConnectionRejectedError } from './connection-controller.js'
export type { PeerConnectionContext, RpcRouterFactory } from './connection-controller.js'
export { fingerprint, IdentityInvalidError, IdentityStore } from './identity-store.js'
export { serverStorageDirectory } from './identity-store.js'
export type { HostIdentity, RemoteDeviceRole, TrustedPeer } from './identity-store.js'
export { ClientServerApi, HostServerApi, ServerApiError } from './server-api.js'
export { HostServerConnection } from './server-connection.js'
export type { WebSocketFactory } from './server-connection.js'
export { ServerCredentialStore, ServerCredentialsInvalidError } from './server-credentials.js'
export type { ServerCredentials } from './server-credentials.js'
export { HOST_CAPABILITIES, RpcError, RpcRouter } from './rpc-router.js'
export { HostPluginRuntime } from './service.js'
export { ClientModeError, ClientModeRuntime } from './client-runtime.js'
export { PluginControlRuntime } from './control-runtime.js'
export { ClientSecureTransport } from './client-secure-transport.js'
export { HARNESS_REMOTE_ALLOWLIST, HarnessRemoteBridge } from './harness-remote-bridge.js'
export { RemoteTypertGateway } from './remote-typert-gateway.js'
export { RemoteFileViewerBridge } from './file-viewer-bridge.js'
export { CodexRemoteDomain } from './codex/domain.js'
export { CodexPeerBridge } from './codex/peer-bridge.js'
export { CodexAppServerClient, CodexAppServerError } from './codex/app-server.js'
export { CODEX_APP_ALLOWLIST } from './codex/method-policy.js'
export { AcpRemoteGateway } from './acp/gateway.js'
export { AcpPeerBridge } from './acp/peer-bridge.js'
export { CursorAcpClient, CursorAcpError } from './acp/adapters/cursor-process.js'
export { ACP_METHOD_ALLOWLIST } from './acp/method-policy.js'
export { createRemoteFileContentProvider } from './remote-file-content-provider.js'
export { TypertGatewaySwitch } from './typert-gateway-switch.js'
export { runCli } from './cli.js'
export type { RemoteCliDependencies } from './cli.js'
export type {
  LocalTypertGateway,
  RemoteTypertGatewayTarget,
  TypertGatewayLike,
  TypertGatewayRequest,
  TypertGatewayWireStreamLike,
  TypertRpcResult,
} from './typert-gateway-contract.js'
export type { AuthenticatedPeerChannel } from './types.js'
export { AcpGateway } from './acp.js'
export type { AcpBackendAdapter } from './acp.js'
