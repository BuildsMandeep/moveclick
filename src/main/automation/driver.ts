// OS-independent desktop automation interface. The agent engine only talks to this.
// All coordinates are global screen POINTS (logical pixels), origin at the top-left of the
// primary display. Converting from screenshot pixels is the engine's job (see agent/coords.ts).

import type { MouseButton, ScrollDirection } from '../../shared/actions'

export interface Point {
  x: number
  y: number
}

export interface DisplayInfo {
  id: number
  /** Bounds in global points. */
  x: number
  y: number
  width: number
  height: number
  /** Physical pixels per point (2 on Retina). */
  scaleFactor: number
  primary: boolean
}

export interface ScreenshotOptions {
  /** Defaults to the primary display. */
  displayId?: number
  /** The image is scaled down (never up) to fit inside maxWidth × maxHeight. */
  maxWidth: number
  maxHeight: number
  /** JPEG quality 0..1. */
  quality?: number
  /** Windows of these processes are left out of the capture. */
  excludePids?: number[]
  /** Also return a small JPEG preview this many pixels wide. */
  thumbnailWidth?: number
}

export interface Screenshot {
  /** Base64 image bytes (no data: prefix). */
  data: string
  mimeType: 'image/jpeg' | 'image/png'
  /** Size of the image in pixels. */
  width: number
  height: number
  /** The display that was captured, in points. */
  display: DisplayInfo
  /** Small grayscale thumbnail for cheap change detection (values 0-255). */
  fingerprint: number[]
  /** Base64 JPEG preview, present when thumbnailWidth was requested. */
  thumbnail?: string
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface AppInfo {
  name: string
  bundleId?: string
  pid: number
  windowTitle?: string
  /** Frontmost window of the app, in global points. */
  windowBounds?: Rect
  active?: boolean
}

export interface DriverPermissions {
  accessibility: boolean
  screenRecording: boolean
}

export class DriverError extends Error {
  constructor(
    message: string,
    readonly code: 'unsupported_platform' | 'permission_denied' | 'helper_unavailable' | 'timeout' | 'command_failed'
  ) {
    super(message)
    this.name = 'DriverError'
  }
}

export interface DesktopDriver {
  readonly platform: NodeJS.Platform
  readonly supported: boolean

  permissions(): Promise<DriverPermissions>
  /** Shows the OS permission prompts where the OS allows it. */
  requestPermissions(): Promise<DriverPermissions>

  displays(): Promise<DisplayInfo[]>
  screenshot(options: ScreenshotOptions): Promise<Screenshot>

  cursorPosition(): Promise<Point>
  moveMouse(to: Point): Promise<void>
  click(at: Point, button?: MouseButton, count?: number): Promise<void>
  drag(from: Point, to: Point): Promise<void>
  scroll(at: Point, direction: ScrollDirection, amount: number): Promise<void>

  typeText(text: string): Promise<void>
  /** e.g. ["cmd", "shift", "t"] — modifiers plus exactly one key. */
  pressKeys(keys: string[]): Promise<void>

  launchApplication(name: string): Promise<void>
  activateApplication(name: string): Promise<void>
  frontmostApplication(): Promise<AppInfo | null>
  runningApplications(): Promise<AppInfo[]>

  /** Stops helper processes. The driver may be used again afterwards (it restarts lazily). */
  dispose(): Promise<void>
}
