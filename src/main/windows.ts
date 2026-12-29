// The app's two windows: the main window and the overlay HUD that floats on top while the
// agent works. Both are sandboxed, context-isolated and have no Node access.

import { app, BrowserWindow, nativeTheme, screen, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { AgentEvent } from '../shared/types'
import { boundsAt, clearCorner, type Bounds, type Corner } from './automation/avoiding-driver'
import type { Point } from './automation/driver'
import type { WindowRole } from './ipc'

const OVERLAY_SMALL = { width: 360, height: 92 }
const OVERLAY_CONFIRM = { width: 360, height: 228 }
const OVERLAY_MARGIN = 12
/** Points this close to the overlay also count as "under" it. */
const OVERLAY_PAD = 16
/** Time for the window server to move the overlay before the click lands. */
const MOVE_SETTLE_MS = 80

export interface WindowOptions {
  preload: string
  /** electron-vite dev server URL, or undefined when loading built files. */
  devServerUrl?: string
  /** Folder with the built index.html and overlay.html. */
  rendererDir: string
}

export class WindowManager {
  main: BrowserWindow | null = null
  overlay: BrowserWindow | null = null
  private corner: Corner = 'top-right'
  private expanded = false
  private overlayHiddenForAction = false
  private running = false

  constructor(private readonly opts: WindowOptions) {}

  // ---- creation -------------------------------------------------------------

  createMain(): BrowserWindow {
    const win = new BrowserWindow({
      width: 1120,
      height: 760,
      minWidth: 860,
      minHeight: 600,
      show: false,
      title: 'MoveClick',
      // Same as the page background (--desk), so there is no flash before the page paints.
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#101826' : '#e9eef3',
      // The sidebar runs under the traffic lights; the page marks where the window can be dragged.
      ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 16, y: 16 } } : {}),
      webPreferences: this.webPreferences()
    })
    win.once('ready-to-show', () => win.show())
    win.on('closed', () => {
      if (this.main === win) this.main = null
    })
    this.load(win, 'index.html')
    this.main = win
    return win
  }

  /** Shows the main window, creating it if it was closed. */
  showMain(): void {
    if (this.running) return // it stays out of the way until the task ends
    const win = this.main && !this.main.isDestroyed() ? this.main : this.createMain()
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  }

  private ensureOverlay(): BrowserWindow {
    if (this.overlay && !this.overlay.isDestroyed()) return this.overlay
    const size = this.overlaySize()
    const win = new BrowserWindow({
      ...this.overlayBounds(size),
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      // Never takes keyboard focus away from the app the agent is typing into.
      focusable: false,
      hasShadow: false,
      alwaysOnTop: true,
      ...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
      webPreferences: this.webPreferences()
    })
    win.setAlwaysOnTop(true, 'screen-saver')
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    win.on('closed', () => {
      if (this.overlay === win) this.overlay = null
    })
    this.load(win, 'overlay.html')
    this.overlay = win
    return win
  }

  private webPreferences(): Electron.WebPreferences {
    return {
      preload: this.opts.preload,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
      devTools: !app.isPackaged
    }
  }

  private load(win: BrowserWindow, page: 'index.html' | 'overlay.html'): void {
    if (this.opts.devServerUrl) void win.loadURL(new URL(page, ensureSlash(this.opts.devServerUrl)).href)
    else void win.loadFile(join(this.opts.rendererDir, page))
  }

  // ---- trust ----------------------------------------------------------------

  /** Pages we serve: the dev server in development, the built renderer folder otherwise. */
  isAppUrl(url: string): boolean {
    if (this.opts.devServerUrl) {
      try {
        return new URL(url).origin === new URL(this.opts.devServerUrl).origin
      } catch {
        return false
      }
    }
    return url.startsWith(pathToFileURL(ensureSlash(this.opts.rendererDir)).href)
  }

  roleOf(event: IpcMainInvokeEvent): WindowRole | null {
    const frame = event.senderFrame
    if (!frame || frame !== event.sender.mainFrame || !this.isAppUrl(frame.url)) return null
    if (isLive(this.main) && event.sender.id === this.main.webContents.id) return 'main'
    if (isLive(this.overlay) && event.sender.id === this.overlay.webContents.id) return 'overlay'
    return null
  }

  // ---- events ---------------------------------------------------------------

  /** Live screenshots go to the main window only; the overlay doesn't show them. */
  send(channel: string, event: AgentEvent): void {
    for (const [win, role] of [
      [this.main, 'main'],
      [this.overlay, 'overlay']
    ] as const) {
      if (!isLive(win) || win.webContents.isLoading()) continue
      if (role === 'overlay' && event.type === 'screen') continue
      sendSafe(win.webContents, channel, event)
    }
    if (event.type === 'status') this.setOverlayExpanded(event.status === 'awaiting_confirmation')
  }

  // ---- run lifecycle --------------------------------------------------------

  runStarted(hideMain: boolean): void {
    this.running = true
    this.corner = 'top-right'
    this.expanded = false
    const main = isLive(this.main) ? this.main : null
    if (main) {
      if (hideMain) main.hide()
      else {
        // Stays visible for watching, but clicks go through it to the app underneath.
        main.setIgnoreMouseEvents(true)
        main.setFocusable(false)
        main.blur()
      }
    }
    // Hand the keyboard back to whatever app the user was in before MoveClick.
    if (process.platform === 'darwin' && hideMain) app.hide()
    const overlay = this.ensureOverlay()
    overlay.setBounds(this.overlayBounds(this.overlaySize()))
    overlay.showInactive()
  }

  runEnded(): void {
    this.running = false
    this.overlayHiddenForAction = false
    if (isLive(this.overlay)) this.overlay.hide()
    const main = isLive(this.main) ? this.main : this.createMain()
    main.setIgnoreMouseEvents(false)
    main.setFocusable(true)
    // After app.hide(), macOS keeps every window hidden until the app itself is shown again.
    if (process.platform === 'darwin') app.show()
    main.show()
    if (process.platform === 'darwin') app.focus({ steal: true })
    main.focus()
  }

  /** Moves the overlay so none of `points` is under it. Called before every pointer action. */
  async clearPoints(points: Point[]): Promise<void> {
    const overlay = this.overlay
    if (!this.running || !isLive(overlay)) return
    const area = this.workArea()
    const size = this.overlaySize()
    const corner = clearCorner(this.corner, points, area, size, OVERLAY_MARGIN, OVERLAY_PAD)
    if (corner === null) {
      // Every corner is in the way (e.g. a long drag): step aside for this one action.
      overlay.hide()
      this.overlayHiddenForAction = true
      await delay(MOVE_SETTLE_MS)
      return
    }
    const wasHidden = this.overlayHiddenForAction
    if (corner === this.corner && !wasHidden) return
    this.corner = corner
    overlay.setBounds(boundsAt(corner, area, size, OVERLAY_MARGIN))
    if (wasHidden) {
      overlay.showInactive()
      this.overlayHiddenForAction = false
    }
    await delay(MOVE_SETTLE_MS)
  }

  private setOverlayExpanded(expanded: boolean): void {
    if (expanded === this.expanded) return
    this.expanded = expanded
    if (!isLive(this.overlay)) return
    this.overlay.setBounds(this.overlayBounds(this.overlaySize()))
    if (expanded && this.overlayHiddenForAction) {
      // A confirmation must always be visible.
      this.overlay.showInactive()
      this.overlayHiddenForAction = false
    }
  }

  private overlaySize(): { width: number; height: number } {
    return this.expanded ? OVERLAY_CONFIRM : OVERLAY_SMALL
  }

  private overlayBounds(size: { width: number; height: number }): Bounds {
    return boundsAt(this.corner, this.workArea(), size, OVERLAY_MARGIN)
  }

  /** Phase 1 drives the primary display, so the overlay lives there too. */
  private workArea(): Bounds {
    return screen.getPrimaryDisplay().workArea
  }
}

function isLive(win: BrowserWindow | null): win is BrowserWindow {
  return win !== null && !win.isDestroyed()
}

function sendSafe(wc: WebContents, channel: string, payload: unknown): void {
  try {
    wc.send(channel, payload)
  } catch {
    // The window is closing.
  }
}

function ensureSlash(s: string): string {
  return s.endsWith('/') ? s : `${s}/`
}

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}
