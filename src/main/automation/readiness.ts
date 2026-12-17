// Answers "can the agent run on this machine right now, and if not, why?"

import type { PermissionStatus } from '../../shared/types'
import { DriverError, type DesktopDriver } from './driver'

export async function checkReadiness(driver: DesktopDriver): Promise<PermissionStatus> {
  const base = { platform: driver.platform, platformSupported: driver.supported }
  if (!driver.supported) {
    return {
      ...base,
      accessibility: false,
      screenRecording: false,
      helperAvailable: false,
      error: `Desktop automation is not available on ${driver.platform} yet. Phase 1 supports macOS only.`
    }
  }
  try {
    const p = await driver.permissions()
    const missing = [!p.accessibility && 'Accessibility', !p.screenRecording && 'Screen Recording'].filter(Boolean)
    return {
      ...base,
      ...p,
      helperAvailable: true,
      error: missing.length
        ? `Missing macOS permission: ${missing.join(' and ')}. Grant it in System Settings → Privacy & Security, then restart the app.`
        : undefined
    }
  } catch (e) {
    return {
      ...base,
      accessibility: false,
      screenRecording: false,
      helperAvailable: false,
      error: e instanceof DriverError ? e.message : `Desktop helper error: ${(e as Error).message}`
    }
  }
}

export function isReady(s: PermissionStatus): boolean {
  return s.platformSupported && s.helperAvailable && s.accessibility && s.screenRecording
}
