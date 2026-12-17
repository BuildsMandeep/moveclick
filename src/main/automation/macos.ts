// macOS implementation of DesktopDriver, backed by the Swift desktop-helper process.

import { existsSync } from 'node:fs'
import type { MouseButton, ScrollDirection } from '../../shared/actions'
import {
  DriverError,
  type AppInfo,
  type DesktopDriver,
  type DisplayInfo,
  type DriverPermissions,
  type Point,
  type Screenshot,
  type ScreenshotOptions
} from './driver'
import { HelperClient } from './helper-client'

export class MacDriver implements DesktopDriver {
  readonly platform = 'darwin' as const
  readonly supported = true
  private readonly client: HelperClient

  constructor(private readonly helperPath: string) {
    this.client = new HelperClient({ command: helperPath })
  }

  private call<T>(cmd: string, args: Record<string, unknown> = {}, timeoutMs?: number): Promise<T> {
    if (!existsSync(this.helperPath)) {
      return Promise.reject(
        new DriverError(`desktop helper not found at ${this.helperPath}. Run "npm run build:native".`, 'helper_unavailable')
      )
    }
    return this.client.call<T>(cmd, args, timeoutMs)
  }

  permissions(): Promise<DriverPermissions> {
    return this.call('permissions')
  }

  requestPermissions(): Promise<DriverPermissions> {
    return this.call('requestPermissions', {}, 60_000)
  }

  displays(): Promise<DisplayInfo[]> {
    return this.call('displays')
  }

  screenshot(o: ScreenshotOptions): Promise<Screenshot> {
    return this.call(
      'screenshot',
      {
        displayId: o.displayId,
        maxWidth: o.maxWidth,
        maxHeight: o.maxHeight,
        quality: o.quality ?? 0.75,
        excludePids: o.excludePids ?? [],
        thumbnailWidth: o.thumbnailWidth
      },
      20_000
    )
  }

  cursorPosition(): Promise<Point> {
    return this.call('cursor')
  }

  async moveMouse(to: Point): Promise<void> {
    await this.call('move', { x: to.x, y: to.y })
  }

  async click(at: Point, button: MouseButton = 'left', count = 1): Promise<void> {
    await this.call('click', { x: at.x, y: at.y, button, count })
  }

  async drag(from: Point, to: Point): Promise<void> {
    await this.call('drag', { fromX: from.x, fromY: from.y, toX: to.x, toY: to.y })
  }

  async scroll(at: Point, direction: ScrollDirection, amount: number): Promise<void> {
    await this.call('scroll', { x: at.x, y: at.y, direction, amount })
  }

  async typeText(text: string): Promise<void> {
    // ~1 event per 16 chars plus key presses for newlines; allow generously.
    await this.call('type', { text }, 10_000 + text.length * 20)
  }

  async pressKeys(keys: string[]): Promise<void> {
    await this.call('keys', { keys })
  }

  async launchApplication(name: string): Promise<void> {
    await this.call('launchApp', { name }, 30_000)
  }

  async activateApplication(name: string): Promise<void> {
    await this.call('activateApp', { name })
  }

  async frontmostApplication(): Promise<AppInfo | null> {
    const r = await this.call<Partial<AppInfo>>('frontmostApp')
    return r && typeof r.pid === 'number' ? (r as AppInfo) : null
  }

  runningApplications(): Promise<AppInfo[]> {
    return this.call('runningApps')
  }

  dispose(): Promise<void> {
    return this.client.dispose()
  }
}
