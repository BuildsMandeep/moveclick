// The UI's pure logic: turning agent events into what's shown, formatting, setup checks, and the
// dev-only CSP hashing. (The React components themselves are checked by running the app.)

import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { allowInlineScripts } from '../build-tools/dev-csp'
import type { KeysOverview } from '../src/shared/ipc'
import { DEFAULT_SETTINGS, type ConfirmationRequest, type PermissionStatus, type Settings, type StepRecord, type TaskRecord, type TaskSummary } from '../src/shared/types'
import { capitalize, formatCount, formatDuration, formatWhen, statusTone, usageSince } from '../src/renderer/lib/format'
import { dismissNotice, initialRun, isActive, reduceRun, type RunView } from '../src/renderer/lib/run'
import { errorCode, errorText } from '../src/renderer/lib/errors'
import { fixForError, permissionsGranted, setupItems } from '../src/renderer/lib/setup'

const task = (id: string, steps: StepRecord[] = []): TaskRecord => ({
  id,
  goal: 'do it',
  provider: 'anthropic',
  model: 'm',
  startedAt: 1000,
  status: 'running',
  steps,
  usage: { inputTokens: 0, outputTokens: 0, requests: 0 }
})
const step = (index: number, detail = `click (${index}, ${index})`): StepRecord => ({
  index,
  startedAt: 1000 + index,
  durationMs: 10,
  action: 'click',
  detail,
  reason: 'r',
  outcome: 'ok'
})
const request: ConfirmationRequest = { id: 'c1', action: 'click', detail: 'click (1, 1)', reason: 'send', why: 'sends an email' }

function play(events: Parameters<typeof reduceRun>[1][], from: RunView = initialRun()): RunView {
  return events.reduce(reduceRun, from)
}

describe('run view', () => {
  it('follows a task from start to finish', () => {
    const v = play([
      { type: 'status', status: 'running', taskId: 't1' },
      { type: 'task', task: task('t1') },
      { type: 'thinking', taskId: 't1', phase: 'planning' },
      { type: 'screen', taskId: 't1', dataUrl: 'data:image/jpeg;base64,AAA' },
      { type: 'step', taskId: 't1', step: step(1) },
      { type: 'step', taskId: 't1', step: step(2) }
    ])
    expect(v.status).toBe('running')
    expect(isActive(v.status)).toBe(true)
    expect(v.task?.steps.map((s) => s.index)).toEqual([1, 2])
    expect(v.screen).toBe('data:image/jpeg;base64,AAA')
    expect(v.phase).toEqual({ phase: 'planning', message: undefined })

    const done = play([{ type: 'done', task: { ...task('t1', [step(1), step(2)]), status: 'completed', summary: 'ok' } }, { type: 'status', status: 'completed', taskId: 't1' }], v)
    expect(done.task?.status).toBe('completed')
    expect(done.phase).toBeUndefined()
    expect(isActive(done.status)).toBe(false)
    expect(done.screen).toBe(v.screen) // the last screen stays visible after the end
  })

  it('replaces a step with the same index instead of adding it twice', () => {
    const v = play([{ type: 'task', task: task('t1') }, { type: 'step', taskId: 't1', step: step(1, 'first') }, { type: 'step', taskId: 't1', step: step(1, 'again') }])
    expect(v.task?.steps).toHaveLength(1)
    expect(v.task?.steps[0]?.detail).toBe('again')
  })

  it('ignores events for a different task', () => {
    const v = play([
      { type: 'task', task: task('t1') },
      { type: 'step', taskId: 'old', step: step(1) },
      { type: 'screen', taskId: 'old', dataUrl: 'data:x' },
      { type: 'thinking', taskId: 'old', phase: 'acting' },
      { type: 'confirm', taskId: 'old', request }
    ])
    expect(v.task?.steps).toEqual([])
    expect(v.screen).toBeUndefined()
    expect(v.phase).toBeUndefined()
    expect(v.pending).toBeUndefined()
  })

  it('starts clean for a new task but keeps warnings', () => {
    const a = play([
      { type: 'task', task: task('t1') },
      { type: 'screen', taskId: 't1', dataUrl: 'data:x' },
      { type: 'notice', level: 'info', message: 'fyi' },
      { type: 'notice', level: 'warning', message: 'shortcut taken' }
    ])
    const b = reduceRun(a, { type: 'task', task: task('t2') })
    expect(b.task?.id).toBe('t2')
    expect(b.screen).toBeUndefined()
    expect(b.notices.map((n) => n.message)).toEqual(['shortcut taken'])
  })

  it('shows a confirmation only while the agent is waiting for one', () => {
    const asking = play([{ type: 'task', task: task('t1') }, { type: 'confirm', taskId: 't1', request }, { type: 'status', status: 'awaiting_confirmation', taskId: 't1' }])
    expect(asking.pending).toEqual(request)
    expect(reduceRun(asking, { type: 'status', status: 'running', taskId: 't1' }).pending).toBeUndefined()
  })

  it('keeps the last three notices and can dismiss one', () => {
    let v = initialRun()
    for (const m of ['a', 'b', 'c', 'd']) v = reduceRun(v, { type: 'notice', level: 'info', message: m })
    expect(v.notices.map((n) => n.message)).toEqual(['b', 'c', 'd'])
    v = dismissNotice(v, v.notices[1]!.id)
    expect(v.notices.map((n) => n.message)).toEqual(['b', 'd'])
  })

  it('starts from the main process state, with a pending question only while awaiting one', () => {
    expect(initialRun({ status: 'awaiting_confirmation', task: task('t1'), pendingConfirmation: request }).pending).toEqual(request)
    expect(initialRun({ status: 'running', task: task('t1'), pendingConfirmation: request }).pending).toBeUndefined()
    expect(initialRun()).toEqual({ status: 'idle', notices: [] })
  })
})

describe('formatting', () => {
  it('formats durations', () => {
    expect(formatDuration(850)).toBe('850 ms')
    expect(formatDuration(12_400)).toBe('12 s')
    expect(formatDuration(185_000)).toBe('3 min 05 s')
    expect(formatDuration(3_725_000)).toBe('1 h 02 min')
    expect(formatDuration(-1)).toBe('—')
    expect(formatDuration(Number.NaN)).toBe('—')
  })

  it('formats counts', () => {
    expect(formatCount(950)).toBe('950')
    expect(formatCount(1000)).toBe('1k')
    expect(formatCount(12_400)).toBe('12.4k')
    expect(formatCount(250_000)).toBe('250k')
    expect(formatCount(3_200_000)).toBe('3.2M')
  })

  it('says when something happened', () => {
    const now = new Date(2026, 11, 25, 15, 0).getTime()
    expect(formatWhen(now - 10_000, now)).toBe('just now')
    expect(formatWhen(now - 5 * 60_000, now)).toBe('5 min ago')
    expect(formatWhen(now - 3 * 3_600_000, now)).toBe('3 h ago')
    expect(formatWhen(new Date(2026, 11, 24, 20, 0).getTime(), now)).toBe('Yesterday')
    expect(formatWhen(new Date(2026, 11, 20).getTime(), now)).not.toMatch(/2026/)
    expect(formatWhen(new Date(2025, 5, 1).getTime(), now)).toMatch(/2025/)
  })

  it('capitalizes step details and picks status colours', () => {
    expect(capitalize('click (1, 2)')).toBe('Click (1, 2)')
    expect(capitalize('')).toBe('')
    expect(statusTone('completed')).toBe('ok')
    expect(statusTone('failed')).toBe('danger')
    expect(statusTone('awaiting_confirmation')).toBe('confirm')
    expect(statusTone('running')).toBe('pointer')
    expect(statusTone('stopped')).toBe('neutral')
  })

  it('adds up usage over the last days only', () => {
    const now = 100 * 86_400_000
    const t = (daysAgo: number, status: TaskSummary['status'], tokens: number): TaskSummary => ({
      id: String(daysAgo),
      goal: 'g',
      provider: 'openai',
      model: 'm',
      startedAt: now - daysAgo * 86_400_000,
      status,
      stepCount: 1,
      usage: { inputTokens: tokens, outputTokens: 1, requests: 1 }
    })
    const s = usageSince([t(1, 'completed', 100), t(3, 'failed', 50), t(6.9, 'stopped', 10), t(8, 'completed', 999)], 7, now)
    expect(s).toEqual({ tasks: 3, completed: 1, failed: 1, usage: { inputTokens: 160, outputTokens: 3, requests: 3 } })
  })
})

describe('setup checks', () => {
  const perms: PermissionStatus = { platformSupported: true, platform: 'darwin', accessibility: true, screenRecording: true, helperAvailable: true }
  const keys = (hasKey: boolean, extra: Partial<KeysOverview['keys'][number]> = {}): KeysOverview => ({
    store: { available: true },
    keys: [{ provider: 'anthropic', hasKey, hint: hasKey ? 'ABCD' : undefined, ...extra }]
  })
  const withModel = (s: Settings, model?: string): Settings => ({ ...s, providers: { ...s.providers, anthropic: { visionModel: model } } })
  const open = (items: ReturnType<typeof setupItems>) => items.filter((i) => !i.done).map((i) => i.id)

  it('is complete when permissions, key and model are all there', () => {
    expect(open(setupItems(withModel(DEFAULT_SETTINGS, 'm'), keys(true), perms))).toEqual([])
    expect(permissionsGranted(perms)).toBe(true)
  })

  it('lists what is missing, each with a place to fix it', () => {
    const items = setupItems(DEFAULT_SETTINGS, keys(false), { ...perms, accessibility: false })
    expect(open(items)).toEqual(['permissions', 'key', 'model'])
    expect(items.find((i) => i.id === 'permissions')?.detail).toContain('Accessibility')
    expect(items.find((i) => i.id === 'permissions')?.detail).not.toContain('Screen Recording')
    for (const i of items.filter((x) => !x.done)) expect(i.fix).toBeDefined()
  })

  it('treats an unreadable key as missing', () => {
    expect(open(setupItems(withModel(DEFAULT_SETTINGS, 'm'), keys(true, { unreadable: true }), perms))).toEqual(['key'])
  })

  it('asks for an address, not a key, for a custom endpoint', () => {
    const s: Settings = { ...DEFAULT_SETTINGS, activeProvider: 'custom', providers: { ...DEFAULT_SETTINGS.providers, custom: { visionModel: 'llava' } } }
    const ids = setupItems(s, { store: { available: true }, keys: [] }, perms).map((i) => i.id)
    expect(ids).toContain('address')
    expect(ids).not.toContain('key')
    expect(open(setupItems(s, { store: { available: true }, keys: [] }, perms))).toEqual(['address'])
  })

  it('reports an unsupported platform on its own', () => {
    const items = setupItems(DEFAULT_SETTINGS, keys(false), { ...perms, platformSupported: false, platform: 'linux' })
    expect(items.map((i) => i.id)).toEqual(['platform'])
    expect(permissionsGranted({ ...perms, platformSupported: false })).toBe(false)
  })

  it('maps start() errors to where they can be fixed', () => {
    expect(fixForError('no_key')?.route).toEqual({ name: 'settings', tab: 'provider' })
    expect(fixForError('no_model')?.route).toEqual({ name: 'settings', tab: 'provider' })
    expect(fixForError('not_ready')?.route).toEqual({ name: 'settings', tab: 'permissions' })
    expect(fixForError('busy')).toBeUndefined()
  })

  it('reads the code and a clean message from errors thrown by window.agent', () => {
    const e = new Error('[no_key] Add your key [in Settings]')
    expect(errorCode(e)).toBe('no_key')
    expect(errorText(e)).toBe('Add your key [in Settings]')
    const wrapped = new Error("Error invoking remote method 'agent:start': Error: [busy] A task is already running.")
    expect(errorCode(wrapped)).toBe('busy')
    expect(errorText(wrapped)).toBe('A task is already running.')
    expect(errorText('plain')).toBe('plain')
    expect(errorCode(new Error('no code here'))).toBe('internal')
    expect(errorCode('plain')).toBe('internal')
  })
})

describe('dev CSP', () => {
  const csp = (policy: string, body: string) =>
    `<html><head><meta http-equiv="Content-Security-Policy" content="${policy}" /><script type="module" src="/@vite/client"></script><script type="module">${body}</script></head></html>`
  const sha = (s: string) => `'sha256-${createHash('sha256').update(s).digest('base64')}'`

  it("adds the hash of each inline script to script-src and nothing else", () => {
    const body = 'import x from "/@react-refresh"; x(window)'
    const out = allowInlineScripts(csp("default-src 'self'; script-src 'self'; object-src 'none'", body))
    expect(out).toContain(`script-src 'self' ${sha(body)}; object-src 'none'`)
    expect(out).not.toContain('unsafe-inline')
  })

  it('leaves pages without inline scripts alone', () => {
    const html = `<meta http-equiv="Content-Security-Policy" content="script-src 'self'" /><script type="module" src="./main.tsx"></script>`
    expect(allowInlineScripts(html)).toBe(html)
  })

  it('refuses a policy without script-src rather than guessing', () => {
    expect(() => allowInlineScripts(csp("default-src 'self'", 'x()'))).toThrow(/script-src/)
  })
})
