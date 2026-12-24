import { describe, expect, it } from 'vitest'
import { pluginVersionMismatch } from '../src/client/plugin-version.js'

describe('client/remote plugin version compatibility warning', () => {
  it('warns only when both sides report different plugin versions', () => {
    expect(pluginVersionMismatch('0.3.2', '0.3.2')).toBeUndefined()
    expect(pluginVersionMismatch('0.3.2', 'v0.3.2')).toBeUndefined()
    expect(pluginVersionMismatch('0.3.2', undefined)).toBeUndefined()
    expect(pluginVersionMismatch('0.3.2', '')).toBeUndefined()
    expect(pluginVersionMismatch('0.3.2', '0.3.0')).toEqual({ local: '0.3.2', remote: '0.3.0', suggestUpgrade: 'remote' })
    expect(pluginVersionMismatch('0.3.2', '0.4.0')).toEqual({ local: '0.3.2', remote: '0.4.0', suggestUpgrade: 'local' })
  })

  it('points at the older side, including pre-releases, and falls back when not comparable', () => {
    expect(pluginVersionMismatch('0.3.2', '0.3.2-beta.1')).toMatchObject({ suggestUpgrade: 'remote' })
    expect(pluginVersionMismatch('0.4.0-rc.1', '0.4.0-rc.2')).toMatchObject({ suggestUpgrade: 'local' })
    expect(pluginVersionMismatch('0.4.0-rc.2', '0.4.0-rc.1')).toMatchObject({ suggestUpgrade: 'remote' })
    expect(pluginVersionMismatch('0.4.0-rc.2', '0.4.0')).toMatchObject({ suggestUpgrade: 'local' })
    expect(pluginVersionMismatch('0.3.2', 'dev-build')).toMatchObject({ suggestUpgrade: 'both' })
  })
})
