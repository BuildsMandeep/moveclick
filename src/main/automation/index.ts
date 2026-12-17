// Picks the DesktopDriver for the current OS. Kept free of Electron imports so it can be
// used from tests; the Electron main process passes in the resolved helper directory.

import { join } from 'node:path'
import type { DesktopDriver } from './driver'
import { MacDriver } from './macos'
import { UnsupportedDriver } from './unsupported'

export * from './driver'

export interface DriverFactoryOptions {
  /** Directory containing native helper binaries (resources/bin in dev, <app>/Resources/bin when packaged). */
  binDir: string
  platform?: NodeJS.Platform
}

export function createDesktopDriver({ binDir, platform = process.platform }: DriverFactoryOptions): DesktopDriver {
  switch (platform) {
    case 'darwin':
      return new MacDriver(join(binDir, 'desktop-helper'))
    default:
      return new UnsupportedDriver(platform)
  }
}
