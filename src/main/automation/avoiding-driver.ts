// Wraps a DesktopDriver so the app's own floating windows never swallow the agent's input.
//
// The overlay HUD stays on top while the agent works, but it is left out of screenshots, so the
// model can't see it and may aim at something underneath. Before every pointer action this
// wrapper hands the target points to `clear()`, which moves the overlay out of the way first.

import type { MouseButton, ScrollDirection } from '../../shared/actions'
import type { AppInfo, DesktopDriver, DisplayInfo, DriverPermissions, Point, Screenshot, ScreenshotOptions } from './driver'

export type ClearPoints = (points: Point[]) => void | Promise<void>

export class AvoidingDriver implements DesktopDriver {
  constructor(
    private readonly inner: DesktopDriver,
    private readonly clear: ClearPoints
  ) {}

  get platform(): NodeJS.Platform {
    return this.inner.platform
  }
  get supported(): boolean {
    return this.inner.supported
  }

  permissions(): Promise<DriverPermissions> {
    return this.inner.permissions()
  }
  requestPermissions(): Promise<DriverPermissions> {
    return this.inner.requestPermissions()
  }
  displays(): Promise<DisplayInfo[]> {
    return this.inner.displays()
  }
  screenshot(options: ScreenshotOptions): Promise<Screenshot> {
    return this.inner.screenshot(options)
  }
  cursorPosition(): Promise<Point> {
    return this.inner.cursorPosition()
  }

  async moveMouse(to: Point): Promise<void> {
    await this.clear([to])
    return this.inner.moveMouse(to)
  }
  async click(at: Point, button?: MouseButton, count?: number): Promise<void> {
    await this.clear([at])
    return this.inner.click(at, button, count)
  }
  async drag(from: Point, to: Point): Promise<void> {
    await this.clear([from, to])
    return this.inner.drag(from, to)
  }
  async scroll(at: Point, direction: ScrollDirection, amount: number): Promise<void> {
    await this.clear([at])
    return this.inner.scroll(at, direction, amount)
  }

  typeText(text: string): Promise<void> {
    return this.inner.typeText(text)
  }
  pressKeys(keys: string[]): Promise<void> {
    return this.inner.pressKeys(keys)
  }
  launchApplication(name: string): Promise<void> {
    return this.inner.launchApplication(name)
  }
  activateApplication(name: string): Promise<void> {
    return this.inner.activateApplication(name)
  }
  frontmostApplication(): Promise<AppInfo | null> {
    return this.inner.frontmostApplication()
  }
  runningApplications(): Promise<AppInfo[]> {
    return this.inner.runningApplications()
  }
  dispose(): Promise<void> {
    return this.inner.dispose()
  }
}

export interface Bounds {
  x: number
  y: number
  width: number
  height: number
}

export type Corner = 'top-right' | 'bottom-right' | 'bottom-left' | 'top-left'
export const CORNERS: readonly Corner[] = ['top-right', 'bottom-right', 'bottom-left', 'top-left']

/** Where a window of `size` sits in `corner` of `area`, `margin` points from the edges. */
export function boundsAt(corner: Corner, area: Bounds, size: { width: number; height: number }, margin: number): Bounds {
  const right = corner.endsWith('right')
  const bottom = corner.startsWith('bottom')
  return {
    x: Math.round(right ? area.x + area.width - size.width - margin : area.x + margin),
    y: Math.round(bottom ? area.y + area.height - size.height - margin : area.y + margin),
    width: size.width,
    height: size.height
  }
}

export function contains(b: Bounds, p: Point, pad = 0): boolean {
  return p.x >= b.x - pad && p.x < b.x + b.width + pad && p.y >= b.y - pad && p.y < b.y + b.height + pad
}

/**
 * The first corner, starting from `current`, where a window of `size` would cover none of `points`.
 * Returns `current` when it is already clear, and null when every corner is blocked.
 */
export function clearCorner(
  current: Corner,
  points: Point[],
  area: Bounds,
  size: { width: number; height: number },
  margin: number,
  pad: number
): Corner | null {
  const start = CORNERS.indexOf(current)
  for (let i = 0; i < CORNERS.length; i++) {
    const corner = CORNERS[(start + i) % CORNERS.length]!
    const b = boundsAt(corner, area, size, margin)
    if (!points.some((p) => contains(b, p, pad))) return corner
  }
  return null
}
