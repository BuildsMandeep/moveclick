// The contract between the renderer and the main process.
// The renderer sees only `window.agent` (AgentApi). Every call goes through one of these channels,
// is checked in src/main/ipc.ts, and never returns an API key.

import type {
  AgentEvent,
  AgentStatus,
  ConfirmationRequest,
  KeyStatus,
  KeyStoreStatus,
  ModelInfo,
  PermissionStatus,
  ProviderId,
  Settings,
  TaskRecord,
  TaskSummary
} from './types'

export const IPC = {
  appInfo: 'app:info',
  permissions: 'permissions:get',
  requestPermissions: 'permissions:request',
  openPermissionSettings: 'permissions:open-settings',
  keyStatus: 'keys:status',
  setKey: 'keys:set',
  deleteKey: 'keys:delete',
  testConnection: 'keys:test',
  getSettings: 'settings:get',
  updateSettings: 'settings:update',
  resetSettings: 'settings:reset',
  start: 'agent:start',
  pause: 'agent:pause',
  resume: 'agent:resume',
  stop: 'agent:stop',
  confirm: 'agent:confirm',
  state: 'agent:state',
  historyList: 'history:list',
  historyGet: 'history:get',
  historyDelete: 'history:delete',
  historyClear: 'history:clear'
} as const

export type IpcChannel = (typeof IPC)[keyof typeof IPC]

/** Main → renderer push channel for AgentEvent. */
export const EVENT_CHANNEL = 'agent:event'

/** The overlay HUD may only use these. Everything else is main-window only. */
export const OVERLAY_CHANNELS: ReadonlySet<IpcChannel> = new Set<IpcChannel>([
  IPC.appInfo, // for the emergency-stop label
  IPC.state,
  IPC.pause,
  IPC.resume,
  IPC.stop,
  IPC.confirm
])

export type ErrorCode =
  | 'invalid_input'
  | 'not_ready'
  | 'busy'
  | 'no_key'
  | 'no_model'
  | 'keystore'
  | 'settings'
  | 'forbidden'
  | 'internal'

/** Every invoke resolves to this, so errors arrive with a clean message instead of Electron's wrapper text. */
export type IpcResult<T> = { ok: true; value: T } | { ok: false; error: { code: ErrorCode; message: string } }

export interface AppInfo {
  name: string
  version: string
  platform: string
  /** Shown in the UI, e.g. "⌘⇧Esc". */
  emergencyStopLabel: string
}

export type PermissionKind = 'accessibility' | 'screenRecording'

export interface KeysOverview {
  store: KeyStoreStatus
  keys: KeyStatus[]
}

export interface ConnectionTestInput {
  provider: ProviderId
  /** Test a key before saving it. Omit to test the saved key. */
  apiKey?: string
  /** Custom endpoint only. Omit to use the saved address. */
  baseUrl?: string
}

export type ConnectionTestResult = { ok: true; models: ModelInfo[] } | { ok: false; message: string }

export interface AgentState {
  status: AgentStatus
  /** The task being run, or the last one this session. Thumbnails are left out. */
  task?: TaskRecord
  pendingConfirmation?: ConfirmationRequest
}

export interface AgentApi {
  appInfo(): Promise<AppInfo>

  permissions(): Promise<PermissionStatus>
  requestPermissions(): Promise<PermissionStatus>
  openPermissionSettings(kind: PermissionKind): Promise<void>

  keyStatus(): Promise<KeysOverview>
  setKey(provider: ProviderId, apiKey: string): Promise<KeyStatus>
  deleteKey(provider: ProviderId): Promise<KeyStatus>
  testConnection(input: ConnectionTestInput): Promise<ConnectionTestResult>

  getSettings(): Promise<Settings>
  updateSettings(patch: unknown): Promise<Settings>
  resetSettings(): Promise<Settings>

  start(goal: string): Promise<{ taskId: string }>
  pause(): Promise<boolean>
  resume(): Promise<boolean>
  stop(): Promise<boolean>
  confirm(requestId: string, allow: boolean): Promise<boolean>
  state(): Promise<AgentState>
  /** Returns an unsubscribe function. */
  onEvent(listener: (event: AgentEvent) => void): () => void

  listHistory(): Promise<TaskSummary[]>
  getHistoryTask(id: string): Promise<TaskRecord | null>
  deleteHistoryTask(id: string): Promise<boolean>
  clearHistory(): Promise<void>
}
