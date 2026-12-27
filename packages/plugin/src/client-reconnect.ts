import type { ResolvedConfig } from './config.js'
import type { SafeLogger } from './logging.js'

export interface RecoveryState {
  phase: 'waiting' | 'connecting' | 'stopped'
  attempt: number
  retryAt?: number
  reason?: string
}

/** Retry only carrier establishment, never an RPC or an outgoing user action. */
export class ClientReconnect {
  private pending?: AbortController

  private wake?: () => void
  private state?: RecoveryState
  private active = false

  constructor(private readonly config: ResolvedConfig['reconnect'], private readonly logger: SafeLogger) {}

  status(): RecoveryState | undefined { return this.state }

  retryNow(): boolean {
    if (!this.wake) return false
    this.wake()
    return true
  }

  cancel(): void {
    this.pending?.abort()
    this.pending = undefined
    this.active = false
    this.state = undefined
  }

  start(connect: (signal: AbortSignal) => Promise<void>, error?: Error): void {
    this.cancel()
    if (!this.config.enabled || !canReconnect(error)) {
      this.state = { phase: 'stopped', attempt: 0, reason: this.config.enabled ? recoveryReason(error) : 'DISABLED' }
      return
    }
    const pending = new AbortController()
    this.pending = pending
    this.active = true
    void this.run(connect, pending, recoveryReason(error)).catch(error => {
      this.logger.error('reconnect.internal-error', { reason: recoveryReason(error) })
      this.stop(0, 'INTERNAL_ERROR')
    }).finally(() => {
      if (this.pending === pending) this.pending = undefined
    })
  }

  private stop(attempt: number, reason: string): void {
    this.active = false
    this.state = { phase: 'stopped', attempt, reason }
    this.logger.warn('reconnect.stopped', { attempt, reason })
  }

  private async run(connect: (signal: AbortSignal) => Promise<void>, pending: AbortController, last: string): Promise<void> {
    let delay = this.config.initialDelayMs
    let attempt = 0
    while (!pending.signal.aborted) {
      attempt++
      const jitter = delay * this.config.jitter * (Math.random() * 2 - 1)
      const delayMs = Math.max(0, Math.round(delay + jitter))
      this.state = { phase: 'waiting', attempt, retryAt: Date.now() + delayMs, reason: last }
      this.logger.info('reconnect.scheduled', { attempt, delayMs, reason: last })
      await new Promise<void>(resolve => {
        const finish = () => {
          this.wake = undefined
          clearTimeout(timer)
          pending.signal.removeEventListener('abort', finish)
          resolve()
        }
        const timer = setTimeout(finish, delayMs)
        this.wake = finish
        pending.signal.addEventListener('abort', finish, { once: true })
      })
      if (pending.signal.aborted) return
      this.state = { phase: 'connecting', attempt }
      this.logger.info('reconnect.started', { attempt })
      // Bound even a provider that ignores cancellation. The runtime fences
      // late results with this attempt's signal before promoting a Gateway.
      const deadline = new AbortController()
      const signal = AbortSignal.any([pending.signal, deadline.signal])
      const timeout = setTimeout(() => deadline.abort(Object.assign(new Error('Reconnect timed out'), { code: 'CONNECTION_TIMEOUT' })), 120_000)
      let abort!: () => void
      const cancelled = new Promise<never>((_, reject) => {
        abort = () => reject(signal.reason)
        signal.addEventListener('abort', abort, { once: true })
      })
      let succeeded = false
      try {
        await Promise.race([connect(signal), cancelled])
        if (pending.signal.aborted) return
        succeeded = true
        this.state = undefined
        this.active = false
        this.logger.info('reconnect.completed', { attempt })
        return
      } catch (error) {
        if (pending.signal.aborted) return
        last = recoveryReason(error)
        if (!canReconnect(error)) return this.stop(attempt, last)
        this.logger.warn('reconnect.failed', { attempt, reason: last })
      } finally {
        clearTimeout(timeout)
        signal.removeEventListener('abort', abort)
      }
      delay = Math.min(this.config.maxDelayMs, delay * 2)
    }
  }
}

const transient = new Set([
  'HOST_OFFLINE', 'CONNECTION_FAILED', 'CONNECTION_NOT_FOUND', 'TRANSPORT_CLOSED', 'RPC_TIMEOUT',
  'P2P_FAILED', 'TURN_UNAVAILABLE', 'RELAY_UNAVAILABLE', 'RATE_LIMITED', 'SLOW_CONSUMER', 'INTERNAL_ERROR',
  'HEARTBEAT_TIMEOUT', 'HANDSHAKE_TIMEOUT', 'CONNECTION_TIMEOUT', 'ECONNRESET', 'ECONNREFUSED',
  'ETIMEDOUT', 'ENETDOWN', 'ENETUNREACH', 'EHOSTUNREACH', 'EAI_AGAIN', 'EPIPE',
])
const terminal = new Set(['CONNECTION_REPLACED', 'AUTH_INVALID', 'PEER_IDENTITY_MISMATCH', 'MEMBERSHIP_REQUIRED',
  'DEVICE_REVOKED', 'SECURE_CHANNEL_FAILED', 'CLIENT_CLOSED', 'CANCELLED', 'WORKSPACE_NOT_FOUND',
  'FEATURE_NOT_SUPPORTED', 'HARNESS_VERSION_INCOMPATIBLE', 'LAN_HOST_NOT_CONFIGURED'])

export function recoveryReason(error: unknown): string {
  if (error instanceof Error && error.name === 'AbortError') return 'CONNECTION_TIMEOUT'
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined
  return typeof code === 'string' && (transient.has(code) || terminal.has(code)) ? code
    : code === undefined ? 'TRANSPORT_CLOSED' : 'UNKNOWN_ERROR'
}

function canReconnect(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return true
  const failure = error as { code?: unknown; retryable?: unknown }
  if (error instanceof Error && error.name === 'AbortError') return true
  // Explicit protocol/authentication failures fail closed, including 4003.
  // Unknown network exceptions (e.g. fetch TypeError) can recover.
  if (failure.code !== undefined && !transient.has(String(failure.code))) return false
  return failure.retryable !== false
}
