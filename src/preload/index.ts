// Runs in a sandboxed preload. Exposes exactly one object, `window.agent`, and never the raw
// ipcRenderer: the page can call these methods and nothing else.

import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { EVENT_CHANNEL, IPC, type AgentApi, type IpcChannel, type IpcResult } from '../shared/ipc'
import type { AgentEvent } from '../shared/types'

async function call<T>(channel: IpcChannel, ...args: unknown[]): Promise<T> {
  const res = (await ipcRenderer.invoke(channel, ...args)) as IpcResult<T>
  if (res.ok) return res.value
  // contextBridge copies only an Error's message to the page (not its name or other fields), so
  // the code travels in front of the message as "[code] ". The renderer splits it off again
  // (src/renderer/lib/errors.ts).
  throw new Error(`[${res.error.code}] ${res.error.message}`)
}

const api: AgentApi = {
  appInfo: () => call(IPC.appInfo),

  permissions: () => call(IPC.permissions),
  requestPermissions: () => call(IPC.requestPermissions),
  openPermissionSettings: (kind) => call(IPC.openPermissionSettings, kind),

  keyStatus: () => call(IPC.keyStatus),
  setKey: (provider, apiKey) => call(IPC.setKey, provider, apiKey),
  deleteKey: (provider) => call(IPC.deleteKey, provider),
  testConnection: (input) => call(IPC.testConnection, input),

  getSettings: () => call(IPC.getSettings),
  updateSettings: (patch) => call(IPC.updateSettings, patch),
  resetSettings: () => call(IPC.resetSettings),

  start: (goal) => call(IPC.start, goal),
  pause: () => call(IPC.pause),
  resume: () => call(IPC.resume),
  stop: () => call(IPC.stop),
  confirm: (requestId, allow) => call(IPC.confirm, requestId, allow),
  state: () => call(IPC.state),
  onEvent: (listener) => {
    // The IpcRendererEvent (which can reach ipcRenderer) is never handed to the page.
    const handler = (_e: IpcRendererEvent, event: AgentEvent): void => listener(event)
    ipcRenderer.on(EVENT_CHANNEL, handler)
    return () => {
      ipcRenderer.removeListener(EVENT_CHANNEL, handler)
    }
  },

  listHistory: () => call(IPC.historyList),
  getHistoryTask: (id) => call(IPC.historyGet, id),
  deleteHistoryTask: (id) => call(IPC.historyDelete, id),
  clearHistory: () => call(IPC.historyClear)
}

contextBridge.exposeInMainWorld('agent', api)
