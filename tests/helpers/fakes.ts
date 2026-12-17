// Test doubles for the agent engine: a fake desktop, a scripted model and a virtual clock.

import type { AppInfo, DesktopDriver, DisplayInfo, Screenshot, ScreenshotOptions } from '../../src/main/automation/driver'
import { DriverError } from '../../src/main/automation/driver'
import { FP_HEIGHT, FP_WIDTH, type Clock } from '../../src/main/agent/observer'
import type { LLMProvider, StepRequest, StepResponse } from '../../src/main/providers/types'

export interface Call {
  method: string
  args: unknown[]
}

/** A fake desktop. Actions listed in `effects` change the "screen" (its fingerprint). */
export class FakeDriver implements DesktopDriver {
  readonly platform = 'darwin' as const
  readonly supported = true
  perms = { accessibility: true, screenRecording: true }
  calls: Call[] = []
  display: DisplayInfo = { id: 1, x: 0, y: 0, width: 1920, height: 1080, scaleFactor: 1, primary: true }
  front: AppInfo | null = { name: 'Finder', pid: 100, windowBounds: { x: 0, y: 0, width: 1920, height: 1080 } }
  version = 0
  effects = new Set(['click', 'drag', 'scroll', 'typeText', 'pressKeys', 'launchApplication', 'activateApplication'])
  /** Make the next call of a method throw. */
  failures = new Map<string, Error>()
  screenshots = 0

  private act(method: string, ...args: unknown[]): void {
    this.calls.push({ method, args })
    const f = this.failures.get(method)
    if (f) {
      this.failures.delete(method)
      throw f
    }
    if (this.effects.has(method)) this.version++
  }

  actions(): Call[] {
    return this.calls.filter((c) => !['screenshot', 'frontmostApplication', 'permissions'].includes(c.method))
  }

  async permissions() {
    return this.perms
  }
  async requestPermissions() {
    return this.perms
  }
  async displays() {
    return [this.display]
  }
  async screenshot(o: ScreenshotOptions): Promise<Screenshot> {
    this.screenshots++
    this.act('screenshot', o)
    const s = Math.min(1, o.maxWidth / this.display.width, o.maxHeight / this.display.height)
    return {
      data: 'SU1BR0U=',
      mimeType: 'image/jpeg',
      width: Math.round(this.display.width * s),
      height: Math.round(this.display.height * s),
      display: this.display,
      fingerprint: new Array(FP_WIDTH * FP_HEIGHT).fill((this.version * 40) % 256),
      thumbnail: o.thumbnailWidth ? 'VEhVTUI=' : undefined
    }
  }
  async cursorPosition() {
    return { x: 0, y: 0 }
  }
  async moveMouse(...a: unknown[]) {
    this.act('moveMouse', ...a)
  }
  async click(...a: unknown[]) {
    this.act('click', ...a)
  }
  async drag(...a: unknown[]) {
    this.act('drag', ...a)
  }
  async scroll(...a: unknown[]) {
    this.act('scroll', ...a)
  }
  async typeText(...a: unknown[]) {
    this.act('typeText', ...a)
  }
  async pressKeys(...a: unknown[]) {
    this.act('pressKeys', ...a)
  }
  async launchApplication(...a: unknown[]) {
    this.act('launchApplication', ...a)
  }
  async activateApplication(...a: unknown[]) {
    this.act('activateApplication', ...a)
  }
  async frontmostApplication() {
    this.calls.push({ method: 'frontmostApplication', args: [] })
    return this.front
  }
  async runningApplications() {
    return []
  }
  async dispose() {}
}

export const permissionError = () => new DriverError('Accessibility permission not granted', 'permission_denied')

type ScriptItem = StepResponse | Error | ((req: StepRequest, signal?: AbortSignal) => StepResponse | Promise<StepResponse>)

/** A model that answers from a script, one item per request. */
export class ScriptedProvider implements LLMProvider {
  readonly id = 'anthropic' as const
  requests: StepRequest[] = []
  constructor(private readonly script: ScriptItem[]) {}
  async listModels() {
    return []
  }
  async nextAction(req: StepRequest, signal?: AbortSignal): Promise<StepResponse> {
    this.requests.push(req)
    const item = this.script.shift()
    if (!item) throw new Error('script exhausted')
    if (item instanceof Error) throw item
    if (typeof item === 'function') return item(req, signal)
    return item
  }
}

export function tool(name: string, input: Record<string, unknown>, extra: Partial<StepResponse> = {}): StepResponse {
  return {
    toolCall: { name, input },
    ignoredToolCalls: 0,
    text: '',
    stopReason: 'tool_call',
    usage: { inputTokens: 100, cachedInputTokens: 80, outputTokens: 10 },
    model: 'fake-model',
    ...extra
  }
}

export function textOnly(text: string, extra: Partial<StepResponse> = {}): StepResponse {
  return { toolCall: null, ignoredToolCalls: 0, text, stopReason: 'end_turn', usage: { inputTokens: 100, cachedInputTokens: 0, outputTokens: 10 }, model: 'fake-model', ...extra }
}

export const finish = (success = true, summary = 'done') => tool('finish', { success, summary })

/** Virtual time: sleep advances the clock instantly (but still yields to other tasks). */
export function fakeClock(): Clock & { t: number; sleeps: number[] } {
  const c = {
    t: 0,
    sleeps: [] as number[],
    now: () => c.t,
    sleep: async (ms: number, signal?: AbortSignal) => {
      c.sleeps.push(ms)
      if (!signal?.aborted) c.t += ms
      await new Promise((r) => setTimeout(r, 0))
    }
  }
  return c
}

/** Waits (real time, briefly) until a condition holds. */
export async function until(cond: () => boolean, timeoutMs = 2000): Promise<void> {
  const end = Date.now() + timeoutMs
  while (!cond()) {
    if (Date.now() > end) throw new Error('condition not met in time')
    await new Promise((r) => setTimeout(r, 1))
  }
}
