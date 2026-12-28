import { readFile, realpath as realpathEntrypoint } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, join } from 'node:path'

const HARNESS_PACKAGE_NAME = '@deepseek-ai/dsh'

export type HarnessSessionGeneration = 'legacy' | 'v3'

export interface ParsedHarnessVersion {
  major: number
  minor: number
  patch: number
  prerelease?: string
}

export function normalizeHarnessVersion(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const version = value.trim()
  if (version.length === 0 || version.length > 64 || /[\u0000-\u001f]/u.test(version)) return undefined
  return version
}

export function parseHarnessVersion(value: string | undefined): ParsedHarnessVersion | undefined {
  const normalized = normalizeHarnessVersion(value)
  if (normalized === undefined) return undefined
  const match = /^(?:dsh-)?v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u.exec(normalized)
  if (match === null) return undefined
  const major = Number(match[1])
  const minor = Number(match[2])
  const patch = Number(match[3])
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) return undefined
  return { major, minor, patch, ...(match[4] === undefined ? {} : { prerelease: match[4] }) }
}

/**
 * Compare against the release line that introduced a Host behavior. Feature
 * checks deliberately include that line's prereleases, and every later major
 * version is newer than the 0.x line rather than outside the supported range.
 */
export function harnessVersionAtLeast(
  version: string | undefined,
  minimum: readonly [major: number, minor: number, patch: number],
): boolean {
  const parsed = parseHarnessVersion(version)
  if (parsed === undefined) return false
  if (parsed.major !== minimum[0]) return parsed.major > minimum[0]
  if (parsed.minor !== minimum[1]) return parsed.minor > minimum[1]
  return parsed.patch >= minimum[2]
}

/**
 * Select the Typert Session wire generation used by DSH builds. Session V3
 * arrived in 0.1.5 and later compatible releases inherit it; unknown or older
 * builds stay on the established v0.1.2 profile. The manifest's engines.dsh
 * range owns the minimum supported DSH release.
 */
export function harnessSessionGeneration(version: string | undefined): HarnessSessionGeneration {
  return harnessVersionAtLeast(version, [0, 1, 5]) ? 'v3' : 'legacy'
}

/** Read a candidate manifest, ignoring every package that is not the Harness CLI. */
async function readHarnessManifestVersion(manifestPath: string): Promise<string | undefined> {
  try {
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as Record<string, unknown>
    if (manifest.name !== HARNESS_PACKAGE_NAME) return undefined
    return normalizeHarnessVersion(manifest.version)
  } catch {
    // Missing or malformed manifests simply mean this candidate does not hold the Harness package.
    return undefined
  }
}

/**
 * Compatibility fallback for Harness builds whose host.describe still returns
 * the historical 0.0.1 placeholder.
 *
 * Both supported entrypoint layouts must be covered. A CLI/dsh-TUI entrypoint
 * sits below the @deepseek-ai/dsh package root, so only its ancestor chain is
 * worth walking. The 0.2.0 Desktop shell instead launches its own
 * `@deepseek-ai/dsh-desktop-host` entrypoint from inside `app.asar`, where the
 * ancestors carry only the desktop shell and runtime manifests while the
 * Harness CLI package is a sibling; resolve that package through the
 * entrypoint's module scope.
 */
export async function readHarnessDistributionVersion(
  entrypoint: string | undefined = process.argv[1],
): Promise<string | undefined> {
  if (entrypoint === undefined || !isAbsolute(entrypoint)) return undefined
  // Global npm installs expose the CLI through a bin symlink. Resolve it before
  // walking ancestors; otherwise `.../bin/dsh` never reaches the
  // `@deepseek-ai/dsh` package manifest and the CLI Host reports no version.
  let resolvedEntrypoint = entrypoint
  try {
    resolvedEntrypoint = await realpathEntrypoint(entrypoint)
  } catch {
    // Keep the original path for Desktop/app.asar and other virtual entries
    // where the filesystem cannot resolve a real path.
  }
  if (!isAbsolute(resolvedEntrypoint)) return undefined
  let directory = dirname(resolvedEntrypoint)
  for (let depth = 0; depth < 8; depth += 1) {
    const version = await readHarnessManifestVersion(join(directory, 'package.json'))
    if (version !== undefined) return version
    const parent = dirname(directory)
    if (parent === directory) break
    directory = parent
  }
  try {
    return await readHarnessManifestVersion(createRequire(resolvedEntrypoint).resolve(`${HARNESS_PACKAGE_NAME}/package.json`))
  } catch {
    // The entrypoint may not be a module path that can reach the Harness CLI package.
    return undefined
  }
}
