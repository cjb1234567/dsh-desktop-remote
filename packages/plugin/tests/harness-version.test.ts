import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  harnessSessionGeneration,
  harnessVersionAtLeast,
  normalizeHarnessVersion,
} from '../src/harness-version.js'

describe('Harness version discovery', () => {
  it('declares an open-ended DSH compatibility floor in both package manifests', () => {
    const manifests = ['../../../package.json', '../package.json'].map(path => (
      JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as {
        engines: { dsh: string }
        peerDependencies: Record<string, string>
      }
    ))
    for (const manifest of manifests) {
      expect(manifest.engines.dsh).toBe('>=0.3.0-rc.4')
      for (const [name, range] of Object.entries(manifest.peerDependencies)) {
        if (name.startsWith('@deepseek-ai/dsh-')) expect(range, name).toBe('>=0.3.0-rc.4')
      }
    }
  })

  it('rejects malformed reported versions', () => {
    expect(normalizeHarnessVersion('  ')).toBeUndefined()
    expect(normalizeHarnessVersion('0.1.0\ninvalid')).toBeUndefined()
  })

  it('separates the v0.1.5 Session V3 wire from the v0.1.2 profile', () => {
    expect(harnessSessionGeneration('0.1.2-rc.1')).toBe('legacy')
    expect(harnessSessionGeneration('dsh-v0.1.5-alpha.1')).toBe('v3')
    expect(harnessSessionGeneration('0.1.5-rc.1')).toBe('v3')
    expect(harnessSessionGeneration('0.1.7-rc.1')).toBe('v3')
    expect(harnessSessionGeneration('0.2.0-rc.1')).toBe('v3')
    for (const version of ['0.2.0-rc.2', '0.2.1-alpha.1', '0.2.1-rc.1', 'dsh-v0.2.1-rc.1', '0.2.1', '0.2.2-rc.1']) {
      expect(harnessSessionGeneration(version), version).toBe('v3')
    }
    expect(harnessSessionGeneration('dsh-v0.2.0-rc.1')).toBe('v3')
    for (const version of ['0.3.0-rc.4', '0.3.0-rc.5', '0.3.0', '0.3.1', '0.4.0-rc.1', '0.4.0', '0.10.0', 'dsh-v1.0.0-alpha.1', '1.0.0']) {
      expect(harnessSessionGeneration(version), version).toBe('v3')
    }
    expect(harnessSessionGeneration('0.1.4')).toBe('legacy')
    expect(harnessSessionGeneration('not-a-version')).toBe('legacy')
    expect(harnessSessionGeneration(undefined)).toBe('legacy')
  })

  it('compares numeric release lines without capping newer DSH versions', () => {
    expect(harnessVersionAtLeast('0.10.0', [0, 3, 0])).toBe(true)
    expect(harnessVersionAtLeast('1.0.0-alpha.1', [0, 3, 0])).toBe(true)
    expect(harnessVersionAtLeast('0.2.99', [0, 3, 0])).toBe(false)
    expect(harnessVersionAtLeast('not-a-version', [0, 1, 0])).toBe(false)
  })
})
