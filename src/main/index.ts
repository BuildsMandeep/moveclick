// App entry: lifecycle, security defaults, windows, IPC and the emergency-stop shortcut.

import { app, globalShortcut, ipcMain, safeStorage, session, shell } from 'electron'
import { join } from 'node:path'
import { EVENT_CHANNEL, type AppInfo, type PermissionKind } from '../shared/ipc'
import { AvoidingDriver } from './automation/avoiding-driver'
import { createDesktopDriver } from './automation'
import { registerIpc } from './ipc'
import { createProvider, redactSecrets, scrubProviderEnv } from './providers'
import { AgentService, ServiceError } from './service'
import { openStores } from './store'
import { WindowManager } from './windows'

const STOP_ACCELERATOR = 'CommandOrControl+Shift+Escape'
const STOP_LABEL = process.platform === 'darwin' ? '⌘⇧Esc' : 'Ctrl+Shift+Esc'
const PLATFORM_NAMES: Partial<Record<NodeJS.Platform, string>> = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }

const PERMISSION_PANES: Record<PermissionKind, string> = {
  accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
  screenRecording: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'
}

// Every renderer is sandboxed, whatever a window's own options say.
app.enableSandbox()
// SDKs must never pick up ANTHROPIC_* / OPENAI_* settings from the user's shell.
scrubProviderEnv()

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  void main()
}

async function main(): Promise<void> {
  const windows = new WindowManager({
    preload: join(__dirname, '../preload/index.js'),
    devServerUrl: app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL,
    rendererDir: join(__dirname, '../renderer')
  })

  // Lock down every web page we ever create, before any exists.
  app.on('web-contents-created', (_e, contents) => {
    contents.on('will-navigate', (event, url) => {
      if (!windows.isAppUrl(url)) event.preventDefault()
    })
    contents.on('will-redirect', (event, url) => {
      if (!windows.isAppUrl(url)) event.preventDefault()
    })
    contents.on('will-attach-webview', (event) => event.preventDefault())
    contents.setWindowOpenHandler(({ url }) => {
      // Links open in the user's browser, and only https ones.
      if (url.startsWith('https://')) void shell.openExternal(url)
      return { action: 'deny' }
    })
  })

  await app.whenReady()

  // No page needs the camera, microphone, notifications, geolocation, etc.
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
  session.defaultSession.setPermissionCheckHandler(() => false)

  const stores = openStores(app.getPath('userData'), safeStorage)
  const binDir = app.isPackaged ? join(process.resourcesPath, 'bin') : join(app.getAppPath(), 'resources', 'bin')
  const driver = new AvoidingDriver(createDesktopDriver({ binDir }), (points) => windows.clearPoints(points))

  const log = (m: string): void => console.error(`[moveclick] ${m}`)
  const service: AgentService = new AgentService({
    stores,
    driver,
    createProvider,
    platformName: PLATFORM_NAMES[process.platform] ?? process.platform,
    // Our windows (main + overlay) belong to this process: leave them out of screenshots.
    excludePids: [process.pid],
    log,
    hooks: {
      onRunStart: (settings) => {
        windows.runStarted(settings.agent.hideWindowWhileRunning)
        let ok = false
        try {
          ok = globalShortcut.register(STOP_ACCELERATOR, () => service.stop())
        } catch {
          ok = false
        }
        if (!ok) {
          service.emit({
            type: 'notice',
            level: 'warning',
            message: `The emergency stop shortcut (${STOP_LABEL}) is in use by another app. Use the Stop button instead.`
          })
        }
      },
      onRunEnd: () => {
        globalShortcut.unregister(STOP_ACCELERATOR)
        windows.runEnded()
      }
    }
  })
  service.on((e) => windows.send(EVENT_CHANNEL, e))

  const appInfo: AppInfo = {
    name: app.getName(),
    version: app.getVersion(),
    platform: process.platform,
    emergencyStopLabel: STOP_LABEL
  }

  registerIpc(ipcMain, service, {
    roleOf: (event) => windows.roleOf(event),
    appInfo: () => appInfo,
    openPermissionSettings: async (kind) => {
      if (process.platform !== 'darwin') throw new ServiceError('not_ready', 'This permission screen exists on macOS only.')
      await shell.openExternal(PERMISSION_PANES[kind])
    },
    secrets: () => stores.keys.knownSecrets(),
    log
  })

  windows.createMain()

  app.on('second-instance', () => windows.showMain())
  app.on('activate', () => windows.showMain())

  app.on('window-all-closed', () => {
    // macOS apps stay open without windows; the agent may also be running with the main window hidden.
    if (process.platform !== 'darwin' && !service.isRunning) app.quit()
  })

  // Stop the agent and the helper before quitting, so no input is sent after the app is gone.
  let quitting = false
  app.on('before-quit', (event) => {
    if (quitting) return
    event.preventDefault()
    quitting = true
    service
      .dispose()
      .catch((e) => log(`Shutdown: ${redactSecrets(String(e), stores.keys.knownSecrets())}`))
      .finally(() => app.quit())
  })
  app.on('will-quit', () => globalShortcut.unregisterAll())
  // Ctrl+C in the dev terminal, or a kill: quit the normal way so the agent stops first.
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => app.quit())
}
