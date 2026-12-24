/**
 * Compare the plugin running in this page with the plugin installed on the
 * selected remote Host.
 *
 * The two copies are distributed as one package, so a mismatch is a strong
 * signal that one side is stale and the encrypted connection or the Remote
 * carrier may not work. This is only a warning: the user decides whether to
 * continue connecting.
 */
export interface PluginVersionMismatch {
  /** Normalized versions without a leading `v`. */
  local: string
  remote: string
  /** Which side is older when the versions can be parsed. */
  suggestUpgrade: 'remote' | 'local' | 'both'
}

export function normalizedPluginVersion(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const normalized = value.trim().replace(/^v/i, '')
  return normalized.length === 0 || normalized.length > 128 ? undefined : normalized
}

interface ParsedVersion {
  core: [number, number, number]
  prerelease: string[]
}

function parsePluginVersion(value: string): ParsedVersion | undefined {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/u.exec(value)
  if (match === null) return undefined
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    prerelease: match[4] === undefined ? [] : match[4].split('.'),
  }
}

/** Negative when `left` is older than `right`; undefined when not comparable. */
export function comparePluginVersions(left: string, right: string): number | undefined {
  const a = parsePluginVersion(normalizedPluginVersion(left) ?? '')
  const b = parsePluginVersion(normalizedPluginVersion(right) ?? '')
  if (a === undefined || b === undefined) return undefined
  for (let index = 0; index < 3; index += 1) {
    if (a.core[index] !== b.core[index]!) return a.core[index]! - b.core[index]!
  }
  // A pre-release sorts before the matching release.
  if (a.prerelease.length === 0 || b.prerelease.length === 0) {
    return a.prerelease.length === b.prerelease.length ? 0 : a.prerelease.length === 0 ? 1 : -1
  }
  const length = Math.max(a.prerelease.length, b.prerelease.length)
  for (let index = 0; index < length; index += 1) {
    const x = a.prerelease[index]
    const y = b.prerelease[index]
    if (x === undefined) return -1
    if (y === undefined) return 1
    if (x === y) continue
    const xNumeric = /^\d+$/u.test(x)
    const yNumeric = /^\d+$/u.test(y)
    if (xNumeric && yNumeric) return Number(x) - Number(y)
    if (xNumeric !== yNumeric) return xNumeric ? -1 : 1
    return x < y ? -1 : 1
  }
  return 0
}

/**
 * Returns a mismatch description only when both versions are known and
 * differ. Hosts that predate version reporting are not guessed about.
 */
export function pluginVersionMismatch(localVersion: string | undefined, remoteVersion: string | undefined): PluginVersionMismatch | undefined {
  const local = normalizedPluginVersion(localVersion)
  const remote = normalizedPluginVersion(remoteVersion)
  if (local === undefined || remote === undefined || local === remote) return undefined
  const comparison = comparePluginVersions(remote, local)
  return {
    local,
    remote,
    suggestUpgrade: comparison === undefined || comparison === 0 ? 'both' : comparison < 0 ? 'remote' : 'local',
  }
}
