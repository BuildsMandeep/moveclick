// Everything the UI can ask the app to do, in one Electron-free class.
// src/main/ipc.ts checks the renderer's input and calls this; src/main/index.ts wires it to
// windows and the global shortcut through `hooks`. Tested in plain Node with fakes.

import { randomUUID } from 'node:crypto'
import { AgentEngine } from './agent/engine'
import type { Clock } from './agent/observer'
import { checkReadiness, isReady } from './automation/readiness'
import type { DesktopDriver } from './automation/driver'
import { ProviderError, redactSecrets, type LLMProvider, type ProviderCredentials } from './providers'
import { checkBaseUrl, KeyStoreError, normalizeKey, type Stores } from './store'
import type { AgentState, ConnectionTestInput, ConnectionTestResult, ErrorCode, KeysOverview } from '../shared/ipc'
import {
  PROVIDERS,
  type AgentEvent,
  type ConfirmationRequest,
  type KeyStatus,
  type PermissionStatus,
  type ProviderId,
  type Settings,
  type StepRecord,
  type TaskRecord,
  type TaskSummary
} from '../shared/types'

export const MAX_GOAL_LENGTH = 2000
const TEST_CONNECTION_TIMEOUT_MS = 20_000

/** An error whose message is meant for the user. */
export class ServiceError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string
  ) {
    super(message)
    this.name = 'ServiceError'
  }
}

export interface ServiceHooks {
  /** Before the first step: hide the main window, show the overlay, register the stop shortcut. */
  onRunStart?(settings: Settings): void | Promise<void>
  /** After the task ends, however it ends. */
  onRunEnd?(task: TaskRecord): void | Promise<void>
}

export interface ServiceDeps {
  stores: Stores
  driver: DesktopDriver
  createProvider: (id: ProviderId, creds: ProviderCredentials) => LLMProvider
  /** e.g. "macOS", for the system prompt. */
  platformName: string
  /** Our own processes, left out of screenshots. */
  excludePids: number[]
  hooks?: ServiceHooks
  clock?: Clock
  newId?: () => string
  /** Where unexpected errors go (already redacted). */
  log?: (message: string) => void
}

interface Pending {
  request: ConfirmationRequest
  resolve: (allow: boolean) => void
}

export class AgentService {
  private readonly listeners = new Set<(e: AgentEvent) => void>()
  private engine: AgentEngine | null = null
  private running: Promise<void> | null = null
  private task: TaskRecord | undefined
  private pending: Pending | null = null
  private secrets: string[] = []

  constructor(private readonly deps: ServiceDeps) {}

  on(listener: (e: AgentEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  // ---- permissions ----------------------------------------------------------

  permissions(): Promise<PermissionStatus> {
    return checkReadiness(this.deps.driver)
  }

  async requestPermissions(): Promise<PermissionStatus> {
    if (this.deps.driver.supported) {
      try {
        await this.deps.driver.requestPermissions()
      } catch {
        // checkReadiness below reports what is wrong.
      }
    }
    return checkReadiness(this.deps.driver)
  }

  // ---- keys -----------------------------------------------------------------

  keyStatus(): KeysOverview {
    const { keys } = this.deps.stores
    return { store: keys.availability(), keys: keys.status() }
  }

  setKey(provider: ProviderId, apiKey: string): KeyStatus {
    return this.keyOp(() => this.deps.stores.keys.set(provider, apiKey))
  }

  deleteKey(provider: ProviderId): KeyStatus {
    return this.keyOp(() => {
      this.deps.stores.keys.delete(provider)
      return this.deps.stores.keys.statusOf(provider)
    })
  }

  /** Lists models with the given (or saved) key. This both checks the key and fills the model picker. */
  async testConnection(input: ConnectionTestInput): Promise<ConnectionTestResult> {
    const meta = PROVIDERS.find((p) => p.id === input.provider)
    if (!meta) throw new ServiceError('invalid_input', 'Unknown provider.')
    let apiKey: string | undefined
    try {
      // Same rules as saving, so "Test" and "Save" never disagree about a key.
      apiKey = input.apiKey !== undefined ? this.keyOp(() => normalizeKey(input.apiKey)) : this.savedKey(input.provider)
    } catch (e) {
      if (e instanceof ServiceError) return { ok: false, message: e.message }
      throw e
    }
    if (meta.keyRequired && !apiKey) return { ok: false, message: `Enter your ${meta.label} API key first.` }

    let baseUrl = this.deps.stores.settings.get().providers[input.provider].baseUrl
    if (input.baseUrl !== undefined && meta.baseUrlEditable) {
      const err = checkBaseUrl(input.baseUrl)
      if (err) return { ok: false, message: err }
      baseUrl = input.baseUrl.trim()
    }
    if (meta.baseUrlEditable && !baseUrl) return { ok: false, message: 'Enter the server address first.' }

    const signal = AbortSignal.timeout(TEST_CONNECTION_TIMEOUT_MS)
    try {
      const provider = this.deps.createProvider(input.provider, { apiKey, baseUrl })
      const models = await provider.listModels(signal)
      return { ok: true, models }
    } catch (e) {
      const secrets = [apiKey, ...this.deps.stores.keys.knownSecrets()]
      if (signal.aborted) return { ok: false, message: 'The provider did not answer within 20 seconds. Check the address and your connection.' }
      const msg = e instanceof Error ? e.message : String(e)
      return { ok: false, message: redactSecrets(e instanceof ProviderError ? msg : `Connection failed: ${msg}`, secrets) }
    }
  }

  // ---- settings -------------------------------------------------------------

  getSettings(): Settings {
    return this.deps.stores.settings.get()
  }

  updateSettings(patch: unknown): Settings {
    return this.deps.stores.settings.update(patch)
  }

  resetSettings(): Settings {
    return this.deps.stores.settings.reset()
  }

  // ---- agent ----------------------------------------------------------------

  /** Checks everything, then starts the task in the background and returns its id. */
  async start(rawGoal: unknown): Promise<{ taskId: string }> {
    if (this.running) throw new ServiceError('busy', 'A task is already running. Stop it first.')
    const goal = typeof rawGoal === 'string' ? rawGoal.trim() : ''
    if (!goal) throw new ServiceError('invalid_input', 'Describe what you want done.')
    if (goal.length > MAX_GOAL_LENGTH) throw new ServiceError('invalid_input', `Keep the task under ${MAX_GOAL_LENGTH} characters.`)

    const settings = this.deps.stores.settings.get()
    const providerId = settings.activeProvider
    const meta = PROVIDERS.find((p) => p.id === providerId)!
    const p = settings.providers[providerId]
    const model = p.visionModel
    if (!model) throw new ServiceError('no_model', `Choose a model for ${meta.label} in Settings.`)
    const apiKey = this.savedKey(providerId)
    if (meta.keyRequired && !apiKey) throw new ServiceError('no_key', `Add your ${meta.label} API key in Settings.`)
    if (meta.baseUrlEditable && !p.baseUrl) throw new ServiceError('no_model', 'Enter the server address for your custom provider in Settings.')

    const ready = await checkReadiness(this.deps.driver)
    if (!isReady(ready)) throw new ServiceError('not_ready', ready.error ?? 'The desktop is not ready for automation.')
    // Checked again after the await: two clicks on "Run" must not start two tasks.
    if (this.running) throw new ServiceError('busy', 'A task is already running. Stop it first.')

    const provider = this.deps.createProvider(providerId, { apiKey, baseUrl: p.baseUrl })
    const taskId = (this.deps.newId ?? randomUUID)()
    this.secrets = this.deps.stores.keys.knownSecrets()
    this.task = undefined

    const engine = new AgentEngine({
      driver: this.deps.driver,
      provider,
      clock: this.deps.clock,
      newId: () => taskId,
      confirm: (_id, request, signal) => this.waitForAnswer(request, signal)
    })
    engine.on((e) => this.handleEngineEvent(e))
    this.engine = engine

    let release!: () => void
    this.running = new Promise<void>((r) => (release = r))
    try {
      await this.deps.hooks?.onRunStart?.(settings)
    } catch (e) {
      this.log(`onRunStart failed: ${String(e)}`)
    }

    void engine
      .run({
        goal,
        providerId,
        model,
        effort: p.effort || undefined,
        settings: settings.agent,
        platformName: this.deps.platformName,
        excludePids: this.deps.excludePids
      })
      .catch((e) => this.log(`Agent run failed: ${String(e)}`))
      .then(async () => {
        this.engine = null
        this.pending = null
        const ended = this.task
        try {
          if (ended) await this.deps.hooks?.onRunEnd?.(structuredClone(ended))
        } catch (e) {
          this.log(`onRunEnd failed: ${String(e)}`)
        } finally {
          this.running = null
          release()
        }
      })

    return { taskId }
  }

  pause(): boolean {
    return this.engine?.pause() ?? false
  }

  resume(): boolean {
    return this.engine?.resume() ?? false
  }

  stop(): boolean {
    return this.engine?.stop() ?? false
  }

  /** Answers the pending confirmation. Returns false if `requestId` isn't the one waiting. */
  confirm(requestId: string, allow: boolean): boolean {
    const p = this.pending
    if (!p || p.request.id !== requestId) return false
    this.pending = null
    p.resolve(allow === true)
    return true
  }

  state(): AgentState {
    const out: AgentState = { status: this.engine?.status ?? this.task?.status ?? 'idle' }
    if (this.task) out.task = withoutThumbnails(this.task)
    if (this.pending) out.pendingConfirmation = { ...this.pending.request }
    return out
  }

  get isRunning(): boolean {
    return this.running !== null
  }

  /** Resolves when no task is running (immediately if none is). */
  async idle(): Promise<void> {
    await this.running
  }

  /** Stops any task, waits for it to end, and shuts the helper down. */
  async dispose(): Promise<void> {
    this.stop()
    await this.idle()
    await this.deps.driver.dispose()
  }

  // ---- history --------------------------------------------------------------

  listHistory(): TaskSummary[] {
    return this.deps.stores.history.list()
  }

  getHistoryTask(id: string): TaskRecord | null {
    return this.deps.stores.history.get(id) ?? null
  }

  deleteHistoryTask(id: string): boolean {
    return this.deps.stores.history.delete(id)
  }

  clearHistory(): void {
    this.deps.stores.history.clear()
  }

  // ---------------------------------------------------------------------------

  private waitForAnswer(request: ConfirmationRequest, signal: AbortSignal): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      if (signal.aborted) return resolve(false)
      this.pending = { request, resolve }
      signal.addEventListener(
        'abort',
        () => {
          if (this.pending?.request.id === request.id) {
            this.pending = null
            resolve(false)
          }
        },
        { once: true }
      )
    })
  }

  private handleEngineEvent(raw: AgentEvent): void {
    const e = redactEvent(raw, this.secrets)
    switch (e.type) {
      case 'task':
        this.task = structuredClone(e.task)
        this.saveHistory(e.task)
        break
      case 'step':
        if (this.task?.id === e.taskId) this.task.steps.push(structuredClone(e.step))
        break
      case 'done':
        this.task = structuredClone(e.task)
        this.saveHistory(e.task)
        break
    }
    this.emit(e)
  }

  private saveHistory(task: TaskRecord): void {
    try {
      this.deps.stores.history.save(task, this.deps.stores.settings.get().history, this.secrets)
    } catch (e) {
      this.log(`Could not save task history: ${String(e)}`)
    }
  }

  /** Sends an event to every listener (the windows). Also used for app notices. */
  emit(e: AgentEvent): void {
    for (const l of this.listeners) {
      try {
        l(e)
      } catch {
        // One broken window must not break the others.
      }
    }
  }

  private savedKey(provider: ProviderId): string | undefined {
    return this.keyOp(() => this.deps.stores.keys.get(provider))
  }

  private keyOp<T>(fn: () => T): T {
    try {
      return fn()
    } catch (e) {
      if (e instanceof KeyStoreError) throw new ServiceError(e.code === 'unknown_provider' || e.code === 'invalid_key' ? 'invalid_input' : 'keystore', e.message)
      throw e
    }
  }

  private log(message: string): void {
    const safe = redactSecrets(message, this.secrets)
    if (this.deps.log) this.deps.log(safe)
    else console.error(`[moveclick] ${safe}`)
  }
}

function withoutThumbnails(task: TaskRecord): TaskRecord {
  return { ...structuredClone(task), steps: task.steps.map(({ thumbnail: _t, ...s }) => s) }
}

/** Second line of defence: providers already redact their errors, this covers everything else. */
export function redactEvent(e: AgentEvent, secrets: string[]): AgentEvent {
  const r = (s: string): string => redactSecrets(s, secrets)
  const step = (s: StepRecord): StepRecord => {
    const out: StepRecord = { ...s, detail: r(s.detail), reason: r(s.reason) }
    if (s.error !== undefined) out.error = r(s.error)
    return out
  }
  const task = (t: TaskRecord): TaskRecord => {
    const out: TaskRecord = { ...t, goal: r(t.goal), steps: t.steps.map(step) }
    if (t.summary !== undefined) out.summary = r(t.summary)
    return out
  }
  switch (e.type) {
    case 'task':
    case 'done':
      return { ...e, task: task(e.task) }
    case 'step':
      return { ...e, step: step(e.step) }
    case 'thinking':
      return e.message === undefined ? e : { ...e, message: r(e.message) }
    case 'confirm':
      return { ...e, request: { ...e.request, detail: r(e.request.detail), reason: r(e.request.reason), why: r(e.request.why) } }
    case 'notice':
      return { ...e, message: r(e.message) }
    default:
      return e
  }
}
