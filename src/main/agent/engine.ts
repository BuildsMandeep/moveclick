// The agent loop: observe → plan → validate → confirm → act → verify, until the model calls
// finish, the user stops it, or a limit is hit. No Electron imports: everything it touches is an
// interface, so the loop is unit-tested with fake providers and drivers.

import { randomUUID } from 'node:crypto'
import { describeAction, validateAction, type AgentAction } from '../../shared/actions'
import type {
  AgentEvent,
  AgentSettings,
  AgentStatus,
  ConfirmationRequest,
  Effort,
  ProviderId,
  StepOutcome,
  StepRecord,
  TaskRecord
} from '../../shared/types'
import { DriverError, type DesktopDriver } from '../automation/driver'
import { checkReadiness, isReady } from '../automation/readiness'
import { ProviderError, type LLMProvider, type StepResponse } from '../providers/types'
import { toScreenPoint } from './coords'
import { Observer, realClock, type Clock, type Observation } from './observer'
import { confirmationReason } from './policy'
import { buildSystemPrompt, buildUserText, type LogEntry } from './prompt'
import { AGENT_TOOLS } from './tools'

export interface EngineDeps {
  driver: DesktopDriver
  provider: LLMProvider
  /** Ask the user to approve an action. Resolve true to allow. Should resolve false if `signal` aborts. */
  confirm: (taskId: string, request: ConfirmationRequest, signal: AbortSignal) => Promise<boolean>
  clock?: Clock
  newId?: () => string
}

export interface RunOptions {
  goal: string
  providerId: ProviderId
  model: string
  effort?: Effort
  settings: AgentSettings
  /** e.g. "macOS" — used in the system prompt. */
  platformName: string
  /** Processes whose windows are left out of screenshots (the app's own UI). */
  excludePids?: number[]
}

export const MAX_CONSECUTIVE_ERRORS = 5
const THUMBNAIL_WIDTH = 320

/** How long to let the UI react before observing, per action type. */
const SETTLE_DELAY_MS: Record<AgentAction['type'], number> = {
  click: 300,
  double_click: 300,
  move_mouse: 150,
  drag: 300,
  scroll: 250,
  type_text: 200,
  press_key: 300,
  launch_application: 1200,
  switch_application: 500,
  wait: 0,
  finish: 0
}

/** Errors that end the task immediately. */
class Fatal extends Error {}

export class AgentEngine {
  private readonly listeners = new Set<(e: AgentEvent) => void>()
  private readonly clock: Clock
  private _status: AgentStatus = 'idle'
  private running = false
  private paused = false
  private stopRequested = false
  private abort: AbortController | null = null
  private resumeWaiters: Array<() => void> = []
  private taskId: string | undefined

  constructor(private readonly deps: EngineDeps) {
    this.clock = deps.clock ?? realClock
  }

  on(listener: (e: AgentEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  get status(): AgentStatus {
    return this._status
  }

  get isRunning(): boolean {
    return this.running
  }

  /** Takes effect before the next desktop action; an in-flight model request finishes first. */
  pause(): boolean {
    if (!this.running || this.paused || this.stopRequested) return false
    this.paused = true
    if (this._status === 'running') this.setStatus('paused')
    return true
  }

  resume(): boolean {
    if (!this.running || !this.paused) return false
    this.paused = false
    if (this._status === 'paused') this.setStatus('running')
    this.releaseWaiters()
    return true
  }

  /** Stops as soon as possible: cancels the in-flight model request, waits and confirmations. */
  stop(): boolean {
    if (!this.running || this.stopRequested) return false
    this.stopRequested = true
    this.setStatus('stopping')
    this.abort?.abort()
    this.releaseWaiters()
    return true
  }

  async run(opts: RunOptions): Promise<TaskRecord> {
    if (this.running) throw new Error('The agent is already running a task.')
    this.running = true
    this.paused = false
    this.stopRequested = false
    this.abort = new AbortController()
    const signal = this.abort.signal
    const id = (this.deps.newId ?? randomUUID)()
    this.taskId = id

    const task: TaskRecord = {
      id,
      goal: opts.goal,
      provider: opts.providerId,
      model: opts.model,
      startedAt: this.clock.now(),
      status: 'running',
      steps: [],
      usage: { inputTokens: 0, outputTokens: 0, requests: 0 }
    }
    this.emit({ type: 'task', task: structuredClone(task) })
    this.setStatus('running')

    try {
      await this.loop(task, opts, signal)
    } catch (e) {
      if (this.stopRequested) {
        task.status = 'stopped'
        task.summary = 'Stopped by the user.'
      } else {
        task.status = 'failed'
        task.summary = e instanceof Error ? e.message : String(e)
      }
    } finally {
      task.endedAt = this.clock.now()
      this.running = false
      this.paused = false
      this.abort = null
      this.releaseWaiters()
      this.setStatus(task.status)
      this.emit({ type: 'done', task: structuredClone(task) })
      this.taskId = undefined
    }
    return task
  }

  // ---------------------------------------------------------------------------

  private async loop(task: TaskRecord, opts: RunOptions, signal: AbortSignal): Promise<void> {
    const { driver, provider } = this.deps
    const s = opts.settings

    const readiness = await checkReadiness(driver)
    if (!isReady(readiness)) throw new Fatal(readiness.error ?? 'The desktop is not ready for automation.')

    const observer = new Observer(
      driver,
      { maxWidth: s.maxImageWidth, maxHeight: s.maxImageHeight, settleTimeoutMs: s.settleTimeoutMs, excludePids: opts.excludePids, thumbnailWidth: THUMBNAIL_WIDTH },
      this.clock
    )
    const system = buildSystemPrompt(opts.platformName)
    const log: LogEntry[] = []
    let notes = ''
    let feedback: string | undefined
    let consecutiveErrors = 0

    this.phase('observing')
    let obs = await this.observe(observer, null, 0, signal)

    for (let step = 1; step <= s.maxSteps; step++) {
      if (!(await this.checkpoint())) return this.stopped(task)

      // ---- plan --------------------------------------------------------------
      this.phase('planning')
      const startedAt = this.clock.now()
      let response: StepResponse
      try {
        response = await provider.nextAction(
          {
            model: opts.model,
            effort: opts.effort,
            system,
            tools: AGENT_TOOLS,
            image: { data: obs.shot.data, mimeType: obs.shot.mimeType },
            userText: buildUserText({
              goal: opts.goal,
              step,
              maxSteps: s.maxSteps,
              notes,
              log,
              historyWindow: s.historyWindow,
              image: { width: obs.shot.width, height: obs.shot.height },
              front: obs.front,
              changed: obs.changed,
              feedback
            })
          },
          signal
        )
      } catch (e) {
        if (this.stopRequested || (e instanceof ProviderError && e.kind === 'aborted')) return this.stopped(task)
        if (e instanceof ProviderError && e.retryable && ++consecutiveErrors < MAX_CONSECUTIVE_ERRORS) {
          this.record(task, { step, startedAt, action: 'model request', detail: 'model request', reason: '', outcome: 'error', error: e.message })
          await this.clock.sleep(2000 * consecutiveErrors, signal)
          step-- // a failed request is not a step the model took
          continue
        }
        throw e instanceof Error ? new Fatal(e.message) : e
      }
      feedback = undefined
      task.usage.requests++
      task.usage.inputTokens += response.usage.inputTokens
      task.usage.outputTokens += response.usage.outputTokens
      if (!(await this.checkpoint())) return this.stopped(task)

      if (response.stopReason === 'refusal') {
        throw new Fatal(`The model declined to continue: ${response.refusal ?? 'no reason given'}`)
      }

      const thumb = obs.shot.thumbnail ? `data:image/jpeg;base64,${obs.shot.thumbnail}` : undefined
      const fail = (outcome: StepOutcome, detail: string, reason: string, error: string, logResult: string) => {
        this.record(task, { step, startedAt, action: detail.split(' ')[0] ?? 'none', detail, reason, outcome, error, thumbnail: thumb })
        log.push({ step, detail, reason: reason || '(no reason)', result: logResult })
        if (++consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
          throw new Fatal(`Stopped after ${MAX_CONSECUTIVE_ERRORS} failed steps in a row. Last problem: ${error}`)
        }
      }

      // ---- no usable tool call ----------------------------------------------
      if (!response.toolCall) {
        const said = response.text ? `: "${response.text.slice(0, 300)}"` : ''
        feedback =
          response.stopReason === 'max_tokens'
            ? 'Your previous reply was cut off before a complete tool call. Reply with one short tool call.'
            : `Your previous reply did not call a tool${said}. You must call exactly one tool each step (use finish when done).`
        this.record(task, { step, startedAt, action: 'none', detail: 'no action', reason: response.text.slice(0, 300), outcome: 'error', error: 'The model replied without calling a tool.', thumbnail: thumb })
        if (++consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) throw new Fatal('The model repeatedly replied without choosing an action.')
        continue
      }
      if (response.ignoredToolCalls > 0) feedback = 'Only your first tool call was used. Call exactly one tool per step.'

      // ---- validate ---------------------------------------------------------
      const call = response.toolCall
      if (call.parseError) {
        fail('rejected', call.name, '', call.parseError, `REJECTED: ${call.parseError}`)
        continue
      }
      const v = validateAction(call.name, call.input, { imageWidth: obs.shot.width, imageHeight: obs.shot.height })
      if (!v.ok) {
        const reason = typeof (call.input as { reason?: unknown })?.reason === 'string' ? (call.input as { reason: string }).reason : ''
        fail('rejected', call.name, reason, v.error, `REJECTED: ${v.error}. Fix the arguments.`)
        continue
      }
      const action = v.action
      if (action.notes !== undefined) notes = action.notes
      const detail = describeAction(action)

      // ---- finish -----------------------------------------------------------
      if (action.type === 'finish') {
        this.record(task, { step, startedAt, action: 'finish', detail, reason: action.reason, outcome: 'ok', thumbnail: thumb })
        task.status = action.success ? 'completed' : 'failed'
        task.summary = action.summary
        return
      }

      // ---- confirm ----------------------------------------------------------
      const why = confirmationReason(action, { frontApp: obs.front?.name })
      if (why) {
        const request: ConfirmationRequest = { id: `${task.id}:${step}`, action: action.type, detail, reason: action.reason, why }
        this.setStatus('awaiting_confirmation')
        this.emit({ type: 'confirm', taskId: task.id, request })
        const approved = await this.deps.confirm(task.id, request, signal).catch(() => false)
        if (this.stopRequested) return this.stopped(task)
        this.setStatus(this.paused ? 'paused' : 'running')
        if (!approved) {
          this.record(task, { step, startedAt, action: action.type, detail, reason: action.reason, outcome: 'denied', thumbnail: thumb })
          log.push({ step, detail, reason: action.reason, result: 'DENIED by the user. Do not retry it; find another way or finish.' })
          consecutiveErrors = 0
          continue
        }
      }
      if (!(await this.checkpoint())) return this.stopped(task)

      // ---- act --------------------------------------------------------------
      this.phase('acting', detail)
      try {
        await this.execute(action, obs, signal)
      } catch (e) {
        if (this.stopRequested) return this.stopped(task)
        if (e instanceof DriverError && e.code !== 'command_failed' && e.code !== 'timeout') throw new Fatal(e.message)
        const msg = e instanceof Error ? e.message : String(e)
        fail('error', detail, action.reason, msg, `ERROR: ${msg}`)
        continue
      }

      // ---- verify -----------------------------------------------------------
      this.phase('verifying')
      const prev = obs
      obs = await this.observe(observer, prev, SETTLE_DELAY_MS[action.type], signal)
      this.record(task, { step, startedAt, action: action.type, detail, reason: action.reason, outcome: 'ok', screenChanged: obs.changed ?? undefined, thumbnail: thumb })
      log.push({ step, detail, reason: action.reason, result: `done — screen changed: ${obs.changed ? 'yes' : 'no'}` })
      consecutiveErrors = 0
    }

    task.status = 'failed'
    task.summary = `Reached the limit of ${s.maxSteps} steps without finishing.`
  }

  private async observe(observer: Observer, prev: Observation | null, delay: number, signal: AbortSignal): Promise<Observation> {
    try {
      const obs = await observer.observe(prev, { initialDelayMs: delay, signal })
      if (this.taskId) this.emit({ type: 'screen', taskId: this.taskId, dataUrl: `data:${obs.shot.mimeType};base64,${obs.shot.data}` })
      return obs
    } catch (e) {
      if (this.stopRequested) throw e
      throw new Fatal(`Could not capture the screen: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  private async execute(a: AgentAction, obs: Observation, signal: AbortSignal): Promise<void> {
    const d = this.deps.driver
    const pt = (x: number, y: number) => toScreenPoint({ x, y }, obs.shot)
    switch (a.type) {
      case 'click':
        return d.click(pt(a.x, a.y), a.button, 1)
      case 'double_click':
        return d.click(pt(a.x, a.y), 'left', 2)
      case 'move_mouse':
        return d.moveMouse(pt(a.x, a.y))
      case 'drag':
        return d.drag(pt(a.startX, a.startY), pt(a.endX, a.endY))
      case 'scroll':
        return d.scroll(pt(a.x, a.y), a.direction, a.amount)
      case 'type_text':
        return d.typeText(a.text)
      case 'press_key':
        return d.pressKeys(a.keys)
      case 'launch_application':
        return d.launchApplication(a.name)
      case 'switch_application':
        return d.activateApplication(a.name)
      case 'wait':
        return this.clock.sleep(a.seconds * 1000, signal)
      case 'finish':
        return
    }
  }

  private stopped(task: TaskRecord): void {
    task.status = 'stopped'
    task.summary = 'Stopped by the user.'
  }

  /** Waits while paused. Returns false if a stop was requested. */
  private async checkpoint(): Promise<boolean> {
    while (this.paused && !this.stopRequested) {
      await new Promise<void>((resolve) => this.resumeWaiters.push(resolve))
    }
    return !this.stopRequested
  }

  private releaseWaiters(): void {
    const w = this.resumeWaiters
    this.resumeWaiters = []
    for (const r of w) r()
  }

  private record(
    task: TaskRecord,
    r: { step: number; startedAt: number; action: string; detail: string; reason: string; outcome: StepOutcome; error?: string; screenChanged?: boolean; thumbnail?: string }
  ): void {
    const rec: StepRecord = {
      index: r.step,
      startedAt: r.startedAt,
      durationMs: this.clock.now() - r.startedAt,
      action: r.action,
      detail: r.detail,
      reason: r.reason,
      outcome: r.outcome,
      error: r.error,
      screenChanged: r.screenChanged,
      thumbnail: r.thumbnail
    }
    task.steps.push(rec)
    this.emit({ type: 'step', taskId: task.id, step: rec })
  }

  private phase(phase: 'observing' | 'planning' | 'acting' | 'verifying', message?: string): void {
    if (this.taskId) this.emit({ type: 'thinking', taskId: this.taskId, phase, message })
  }

  private setStatus(status: AgentStatus): void {
    if (this._status === status) return
    this._status = status
    this.emit({ type: 'status', status, taskId: this.taskId })
  }

  private emit(e: AgentEvent): void {
    for (const l of this.listeners) {
      try {
        l(e)
      } catch {
        // A broken listener must never break the agent loop.
      }
    }
  }
}
