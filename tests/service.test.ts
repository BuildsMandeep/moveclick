import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ProviderError, type LLMProvider, type ProviderCredentials } from '../src/main/providers/types'
import { AgentService, ServiceError, type ServiceHooks } from '../src/main/service'
import { openStores, type Stores } from '../src/main/store'
import type { AgentEvent, ProviderId, Settings, TaskRecord } from '../src/shared/types'
import { FakeCipher } from './helpers/fake-cipher'
import { fakeClock, FakeDriver, finish, ScriptedProvider, tool, until } from './helpers/fakes'

const KEY = 'sk-ant-api03-SERVICE-TEST-KEY-0123456789-ABCD'
const R = { reason: 'because' }

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'moveclick-service-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

interface Setup {
  service: AgentService
  stores: Stores
  driver: FakeDriver
  events: AgentEvent[]
  created: Array<{ id: ProviderId; creds: ProviderCredentials }>
  hookCalls: string[]
  ended: TaskRecord[]
  logs: string[]
}

function setup(
  script: ConstructorParameters<typeof ScriptedProvider>[0] = [finish(true, 'all done')],
  opts: { key?: boolean; model?: boolean; hooks?: ServiceHooks; provider?: LLMProvider } = {}
): Setup {
  const stores = openStores(dir, new FakeCipher(), { platform: 'darwin' })
  if (opts.key !== false) stores.keys.set('anthropic', KEY)
  if (opts.model !== false) stores.settings.update({ providers: { anthropic: { visionModel: 'test-model' } }, agent: { settleTimeoutMs: 500 } })
  const driver = new FakeDriver()
  const events: AgentEvent[] = []
  const created: Setup['created'] = []
  const hookCalls: string[] = []
  const ended: TaskRecord[] = []
  const logs: string[] = []
  let n = 0
  const service = new AgentService({
    stores,
    driver,
    createProvider: (id, creds) => {
      created.push({ id, creds })
      return opts.provider ?? new ScriptedProvider(script)
    },
    platformName: 'macOS',
    excludePids: [4242],
    clock: fakeClock(),
    newId: () => `task-${++n}`,
    log: (m) => logs.push(m),
    hooks: opts.hooks ?? {
      onRunStart: (s: Settings) => void hookCalls.push(`start:${s.agent.hideWindowWhileRunning}`),
      onRunEnd: (t) => {
        hookCalls.push(`end:${t.status}`)
        ended.push(t)
      }
    }
  })
  service.on((e) => events.push(e))
  return { service, stores, driver, events, created, hookCalls, ended, logs }
}

async function startError(service: AgentService, goal: unknown): Promise<{ code: string; message: string }> {
  try {
    await service.start(goal)
  } catch (e) {
    if (e instanceof ServiceError) return { code: e.code, message: e.message }
    throw e
  }
  throw new Error('start() did not fail')
}

describe('AgentService.start — checks before anything runs', () => {
  it.each([
    ['', 'Describe what you want done.'],
    ['   ', 'Describe what you want done.'],
    [42, 'Describe what you want done.'],
    ['x'.repeat(2001), 'Keep the task under 2000 characters.']
  ])('rejects goal %j', async (goal, message) => {
    const { service, hookCalls } = setup()
    expect(await startError(service, goal)).toEqual({ code: 'invalid_input', message })
    expect(hookCalls).toEqual([])
  })

  it('needs a model', async () => {
    const { service } = setup(undefined, { model: false })
    expect(await startError(service, 'Open Safari')).toEqual({ code: 'no_model', message: 'Choose a model for Anthropic (Claude) in Settings.' })
  })

  it('needs a key for providers that require one', async () => {
    const { service } = setup(undefined, { key: false })
    expect(await startError(service, 'Open Safari')).toEqual({ code: 'no_key', message: 'Add your Anthropic (Claude) API key in Settings.' })
  })

  it('needs an address for a custom provider, but no key', async () => {
    const s = setup()
    s.stores.settings.update({ activeProvider: 'custom', providers: { custom: { visionModel: 'local' } } })
    expect((await startError(s.service, 'go')).code).toBe('no_model')
    s.stores.settings.update({ providers: { custom: { baseUrl: 'http://localhost:1234/v1' } } })
    await s.service.start('go')
    await s.service.idle()
    expect(s.created).toEqual([{ id: 'custom', creds: { apiKey: undefined, baseUrl: 'http://localhost:1234/v1' } }])
  })

  it('refuses when macOS permissions are missing, before hiding any window', async () => {
    const { service, driver, hookCalls } = setup()
    driver.perms = { accessibility: false, screenRecording: true }
    const err = await startError(service, 'Open Safari')
    expect(err.code).toBe('not_ready')
    expect(err.message).toContain('Accessibility')
    expect(hookCalls).toEqual([])
  })

  it('reports a key the keychain can no longer decrypt', async () => {
    const stores = openStores(dir, new FakeCipher(), { platform: 'darwin' })
    stores.keys.set('anthropic', KEY)
    const changed = new FakeCipher()
    changed.secret = 99
    const service = new AgentService({
      stores: openStores(dir, changed, { platform: 'darwin' }),
      driver: new FakeDriver(),
      createProvider: () => new ScriptedProvider([]),
      platformName: 'macOS',
      excludePids: []
    })
    service.updateSettings({ providers: { anthropic: { visionModel: 'm' } } })
    expect((await startError(service, 'go')).code).toBe('keystore')
  })
})

describe('AgentService — running a task', () => {
  it('runs a task in the background: hooks, events, history, state', async () => {
    const { service, stores, events, created, hookCalls, ended } = setup([tool('click', { x: 10, y: 10, ...R }), finish(true, 'all done')])
    const { taskId } = await service.start('  Open Safari  ')
    expect(taskId).toBe('task-1')
    expect(service.isRunning).toBe(true)
    await service.idle()

    expect(service.isRunning).toBe(false)
    expect(created).toEqual([{ id: 'anthropic', creds: { apiKey: KEY, baseUrl: undefined } }])
    expect(hookCalls).toEqual(['start:true', 'end:completed'])
    expect(ended[0]).toMatchObject({ id: 'task-1', goal: 'Open Safari', status: 'completed', summary: 'all done' })
    expect(events.some((e) => e.type === 'screen')).toBe(true)
    expect(events.at(-1)).toMatchObject({ type: 'done', task: { status: 'completed' } })

    const state = service.state()
    expect(state.status).toBe('completed')
    expect(state.task!.steps.map((s) => s.action)).toEqual(['click', 'finish'])
    expect(state.task!.steps.every((s) => s.thumbnail === undefined)).toBe(true)

    expect(stores.history.list()).toMatchObject([{ id: 'task-1', status: 'completed', stepCount: 2 }])
    expect(stores.history.get('task-1')!.steps[0]!.thumbnail).toMatch(/^data:image\/jpeg;base64,/)
  })

  it('passes settings through to the engine (model, effort, limits, excluded pids)', async () => {
    const provider = new ScriptedProvider([finish()])
    const s = setup(undefined, { provider })
    s.stores.settings.update({ providers: { anthropic: { effort: 'low' } }, agent: { maxImageWidth: 1024, maxImageHeight: 640 } })
    await s.service.start('go')
    await s.service.idle()
    expect(provider.requests[0]).toMatchObject({ model: 'test-model', effort: 'low' })
    const shot = s.driver.calls.find((c) => c.method === 'screenshot')!.args[0]
    expect(shot).toMatchObject({ maxWidth: 1024, maxHeight: 640, excludePids: [4242] })
  })

  it('does not save history when it is turned off', async () => {
    const s = setup()
    s.stores.settings.update({ history: { enabled: false } })
    await s.service.start('go')
    await s.service.idle()
    expect(s.stores.history.list()).toEqual([])
  })

  it('starts only one task, even when Run is clicked twice quickly', async () => {
    const { service } = setup([finish()])
    const results = await Promise.allSettled([service.start('a'), service.start('b')])
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult
    expect(rejected.reason).toMatchObject({ code: 'busy' })
    await service.idle()
    expect(await service.start('c')).toEqual({ taskId: 'task-2' })
    await service.idle()
  })

  it('a failing hook is logged and does not break the run', async () => {
    const logs: string[] = []
    const s = setup([finish()], {
      hooks: {
        onRunStart: () => {
          throw new Error('window gone')
        },
        onRunEnd: () => {
          throw new Error('also gone')
        }
      }
    })
    await s.service.start('go')
    await s.service.idle()
    expect(s.service.state().status).toBe('completed')
    expect(s.logs.join('\n')).toContain('window gone')
    expect(s.logs.join('\n')).toContain('also gone')
    expect(logs).toEqual([])
  })

  it('pause, resume and stop do nothing when idle', () => {
    const { service } = setup()
    expect([service.pause(), service.resume(), service.stop(), service.confirm('x', true)]).toEqual([false, false, false, false])
    expect(service.state()).toEqual({ status: 'idle' })
  })

  it('stop ends a running task and dispose waits for it', async () => {
    const s = setup([
      (_req, signal) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new ProviderError('aborted', 'aborted')))
        })
    ])
    await s.service.start('go')
    await until(() => s.events.some((e) => e.type === 'thinking' && e.phase === 'planning'))
    await s.service.dispose()
    expect(s.service.isRunning).toBe(false)
    expect(s.ended[0]!.status).toBe('stopped')
  })
})

describe('AgentService — confirmations', () => {
  const sensitive = () => tool('click', { x: 5, y: 5, ...R, sensitive: true })

  it('waits for the user, exposes the request in state(), and acts when allowed', async () => {
    const s = setup([sensitive(), finish()])
    await s.service.start('go')
    await until(() => s.service.state().pendingConfirmation !== undefined)
    const req = s.service.state().pendingConfirmation!
    expect(req).toMatchObject({ id: 'task-1:1', action: 'click', why: expect.stringMatching(/sensitive/) })
    expect(s.service.confirm('task-1:999', true)).toBe(false)
    expect(s.service.confirm(req.id, true)).toBe(true)
    expect(s.service.confirm(req.id, true)).toBe(false) // answered once only
    await s.service.idle()
    expect(s.driver.actions().map((c) => c.method)).toEqual(['click'])
    expect(s.ended[0]!.steps[0]!.outcome).toBe('ok')
  })

  it('does not act when denied', async () => {
    const s = setup([sensitive(), finish()])
    await s.service.start('go')
    await until(() => s.service.state().pendingConfirmation !== undefined)
    s.service.confirm(s.service.state().pendingConfirmation!.id, false)
    await s.service.idle()
    expect(s.driver.actions()).toEqual([])
    expect(s.ended[0]!.steps[0]!.outcome).toBe('denied')
  })

  it('stop while waiting clears the request and stops without acting', async () => {
    const s = setup([sensitive(), finish()])
    await s.service.start('go')
    await until(() => s.service.state().pendingConfirmation !== undefined)
    s.service.stop()
    await s.service.idle()
    expect(s.service.state().pendingConfirmation).toBeUndefined()
    expect(s.driver.actions()).toEqual([])
    expect(s.ended[0]!.status).toBe('stopped')
  })
})

describe('AgentService — secrets never leave', () => {
  it('redacts the key from events, state and history even if a provider leaks it', async () => {
    const s = setup([new ProviderError(`401 invalid x-api-key ${KEY}`, 'auth', 401)])
    await s.service.start(`log in with ${KEY}`)
    await s.service.idle()
    const everything = JSON.stringify(s.events) + JSON.stringify(s.service.state()) + JSON.stringify(s.ended)
    expect(everything).not.toContain(KEY)
    expect(everything).toContain('[REDACTED]')
    const files = readdirSync(join(dir, 'history', 'tasks')).map((f) => readFileSync(join(dir, 'history', 'tasks', f), 'utf8'))
    expect(files.join('')).not.toContain(KEY)
    expect(readFileSync(join(dir, 'history', 'index.json'), 'utf8')).not.toContain(KEY)
  })

  it('key status never contains the key', () => {
    const { service } = setup()
    expect(JSON.stringify(service.keyStatus())).not.toContain(KEY)
    expect(service.keyStatus().keys[0]).toEqual({ provider: 'anthropic', hasKey: true, hint: 'ABCD' })
  })
})

describe('AgentService.testConnection', () => {
  function withModels(models: Array<{ id: string }> | Error): LLMProvider {
    return {
      id: 'anthropic',
      listModels: async () => {
        if (models instanceof Error) throw models
        return models
      },
      nextAction: async () => {
        throw new Error('not used')
      }
    }
  }

  it('lists models with a typed key without saving it', async () => {
    const s = setup(undefined, { key: false, provider: withModels([{ id: 'm1' }]) })
    expect(await s.service.testConnection({ provider: 'anthropic', apiKey: ` ${KEY} ` })).toEqual({ ok: true, models: [{ id: 'm1' }] })
    expect(s.created[0]!.creds.apiKey).toBe(KEY)
    expect(s.service.keyStatus().keys[0]!.hasKey).toBe(false)
  })

  it('uses the saved key when none is typed', async () => {
    const s = setup(undefined, { provider: withModels([]) })
    await s.service.testConnection({ provider: 'anthropic' })
    expect(s.created[0]!.creds.apiKey).toBe(KEY)
  })

  it('explains what is missing instead of calling the provider', async () => {
    const s = setup(undefined, { key: false, provider: withModels([]) })
    expect(await s.service.testConnection({ provider: 'openai' })).toEqual({ ok: false, message: 'Enter your OpenAI API key first.' })
    expect(await s.service.testConnection({ provider: 'openai', apiKey: 'has spaces in it' })).toMatchObject({ ok: false, message: expect.stringContaining('spaces') })
    expect(await s.service.testConnection({ provider: 'custom' })).toEqual({ ok: false, message: 'Enter the server address first.' })
    expect(await s.service.testConnection({ provider: 'custom', baseUrl: 'http://10.0.0.5/v1' })).toMatchObject({ ok: false, message: expect.stringContaining('https://') })
    expect(s.created).toEqual([])
  })

  it('ignores a base URL for providers whose address is fixed', async () => {
    const s = setup(undefined, { provider: withModels([]) })
    await s.service.testConnection({ provider: 'anthropic', baseUrl: 'https://evil.example' })
    expect(s.created[0]!.creds.baseUrl).toBeUndefined()
  })

  it('returns a redacted error message', async () => {
    const s = setup(undefined, { provider: withModels(new ProviderError(`Invalid key ${KEY}`, 'auth', 401)) })
    const res = await s.service.testConnection({ provider: 'anthropic' })
    expect(res).toEqual({ ok: false, message: 'Invalid key [REDACTED]' })
  })
})
