import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createDesktopDriver, DriverError } from '../src/main/automation'
import { MacDriver } from '../src/main/automation/macos'
import { checkReadiness, isReady } from '../src/main/automation/readiness'
import { UnsupportedDriver } from '../src/main/automation/unsupported'

const binDir = join(__dirname, '..', 'resources', 'bin')

describe('createDesktopDriver', () => {
  it('returns the macOS driver on darwin', () => {
    expect(createDesktopDriver({ binDir, platform: 'darwin' })).toBeInstanceOf(MacDriver)
  })

  it.each(['win32', 'linux'] as const)('returns an honest unsupported driver on %s', async (platform) => {
    const d = createDesktopDriver({ binDir, platform })
    expect(d).toBeInstanceOf(UnsupportedDriver)
    expect(d.supported).toBe(false)
    const err = await d.click({ x: 1, y: 1 }).catch((e) => e)
    expect(err).toBeInstanceOf(DriverError)
    expect(err.code).toBe('unsupported_platform')
  })
})

describe('checkReadiness', () => {
  it('explains unsupported platforms', async () => {
    const s = await checkReadiness(new UnsupportedDriver('win32'))
    expect(isReady(s)).toBe(false)
    expect(s.error).toMatch(/not available on win32/)
  })

  it('reports a missing helper binary instead of throwing', async () => {
    const s = await checkReadiness(new MacDriver('/nonexistent/desktop-helper'))
    expect(s.helperAvailable).toBe(false)
    expect(s.error).toMatch(/npm run build:native/)
  })

  it.runIf(process.platform === 'darwin' && existsSync(join(binDir, 'desktop-helper')))(
    'talks to the real helper and names any missing permission',
    async () => {
      const d = createDesktopDriver({ binDir })
      try {
        const s = await checkReadiness(d)
        expect(s.helperAvailable).toBe(true)
        expect(typeof s.accessibility).toBe('boolean')
        expect(typeof s.screenRecording).toBe('boolean')
        if (!s.accessibility) expect(s.error).toContain('Accessibility')
        if (!s.screenRecording) expect(s.error).toContain('Screen Recording')
        if (s.accessibility && s.screenRecording) expect(s.error).toBeUndefined()
      } finally {
        await d.dispose()
      }
    }
  )
})
