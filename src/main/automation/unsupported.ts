// Driver for platforms without a native helper yet (Windows, Linux — Phase 3).
// Every action fails with a clear error; nothing pretends to work.

import { DriverError, type DesktopDriver, type DriverPermissions } from './driver'

export class UnsupportedDriver implements DesktopDriver {
  readonly supported = false

  constructor(readonly platform: NodeJS.Platform) {}

  private fail(): never {
    throw new DriverError(
      `Desktop automation is not implemented for "${this.platform}" yet. Phase 1 supports macOS only.`,
      'unsupported_platform'
    )
  }

  async permissions(): Promise<DriverPermissions> {
    return { accessibility: false, screenRecording: false }
  }
  async requestPermissions(): Promise<DriverPermissions> {
    return this.permissions()
  }
  async displays(): Promise<never> { this.fail() }
  async screenshot(): Promise<never> { this.fail() }
  async cursorPosition(): Promise<never> { this.fail() }
  async moveMouse(): Promise<never> { this.fail() }
  async click(): Promise<never> { this.fail() }
  async drag(): Promise<never> { this.fail() }
  async scroll(): Promise<never> { this.fail() }
  async typeText(): Promise<never> { this.fail() }
  async pressKeys(): Promise<never> { this.fail() }
  async launchApplication(): Promise<never> { this.fail() }
  async activateApplication(): Promise<never> { this.fail() }
  async frontmostApplication(): Promise<never> { this.fail() }
  async runningApplications(): Promise<never> { this.fail() }
  async dispose(): Promise<void> {}
}
