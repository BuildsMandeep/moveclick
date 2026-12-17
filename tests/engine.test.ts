import { describe, expect, it } from 'vitest'
import { AgentEngine, MAX_CONSECUTIVE_ERRORS, type RunOptions } from '../src/main/agent/engine'
import { DriverError } from '../src/main/automation/driver'
import { ProviderError, type StepRequest } from '../src/main/providers/types'
import { DEFAULT_SETTINGS, type AgentEvent, type ConfirmationRequest } from '../src/shared/types'
import { fakeClock, FakeDriver, finish, permissionError, ScriptedProvider, textOnly, tool, until } from './helpers/fakes'

const R = { reason: 'because' }

function setup(script: ConstructorParameters<typeof ScriptedProvider>[0], answer: boolean | ((r: ConfirmationRequest) => boolean | Promise<boolean>) = true) {
  const driver = new FakeDriver()
  const provider = new ScriptedProvider(script)
  const confirmations: ConfirmationRequest[] = []
  const events: AgentEvent[] = []
  const engine = new AgentEngine({
    driver,
    provider,
    clock: fakeClock(),
    newId: () => 'task-1',
    confirm: async (_id, req) => {
      confirmations.push(req)
      return typeof answer === 'function' ? answer(req) : answer
    }
  })
  engine.on((e) => events.push(e))
  const opts: RunOptions = {
    goal: 'Open Safari',
    providerId: 'anthropic',
    model: 'fake-model',
    settings: { ...DEFAULT_SETTINGS.agent, maxSteps: 10, settleTimeoutMs: 1000 },
    platformName: 'macOS',
    excludePids: [4242]
  }
  return { driver, provider, engine, events, confirmations, opts }
}

const statuses = (events: AgentEvent[]) => events.filter((e) => e.type === 'status').map((e) => (e as { status: string }).status)

describe('AgentEngine — happy path', () => {
  it('observes, asks the model, acts with mapped coordinates, verifies, and finishes', async () => {
    const { driver, provider, engine, events, opts } = setup([
      tool('click', { x: 640, y: 360, ...R, notes: 'clicked dock' }),
      tool('type_text', { text: 'hello', ...R }),
      finish(true, 'Safari is open')
    ])
    const task = await engine.run(opts)

    expect(task.status).toBe('completed')
    expect(task.summary).toBe('Safari is open')
    expect(task.steps.map((s) => [s.action, s.outcome])).toEqual([
      ['click', 'ok'],
      ['type_text', 'ok'],
      ['finish', 'ok']
    ])
    expect(task.steps[0]!.screenChanged).toBe(true)
    expect(task.steps[0]!.thumbnail).toBe('data:image/jpeg;base64,VEhVTUI=')
    expect(task.usage).toEqual({ inputTokens: 300, outputTokens: 30, requests: 3 })

    // 1280×720 screenshot of a 1920×1080 display → (640,360) maps to (961,541).
    expect(driver.actions()).toEqual([
      { method: 'click', args: [{ x: 961, y: 541 }, 'left', 1] },
      { method: 'typeText', args: ['hello'] }
    ])
    // The app's own windows are excluded from every capture.
    const shots = driver.calls.filter((c) => c.method === 'screenshot')
    expect(shots.every((c) => (c.args[0] as { excludePids: number[] }).excludePids[0] === 4242)).toBe(true)

    expect(statuses(events)).toEqual(['running', 'completed'])
    expect(events.at(-1)).toMatchObject({ type: 'done', task: { status: 'completed' } })
    expect(events.some((e) => e.type === 'screen')).toBe(true)
  })

  it('sends one stateless request per step: static system + tools, fresh text and screenshot', async () => {
    const { provider, engine, opts } = setup([tool('click', { x: 1, y: 1, ...R, notes: 'NOTE-A' }), finish()])
    await engine.run(opts)
    const [first, second] = provider.requests as [StepRequest, StepRequest]
    expect(first.system).toBe(second.system)
    expect(first.tools).toBe(second.tools)
    expect(first.model).toBe('fake-model')
    expect(first.image).toEqual({ data: 'SU1BR0U=', mimeType: 'image/jpeg' })
    expect(first.userText).toContain('none — this is the first step')
    expect(second.userText).toContain('NOTE-A')
    expect(second.userText).toContain('1. click (1, 1) — because → done — screen changed: yes')
    expect(second.userText).toContain('Screen changed after your last action: yes')
  })

  it('reports an action that had no visible effect', async () => {
    const { driver, provider, engine, opts } = setup([tool('move_mouse', { x: 5, y: 5, ...R }), finish()])
    driver.effects.delete('moveMouse')
    const task = await engine.run(opts)
    expect(task.steps[0]!.screenChanged).toBe(false)
    expect(provider.requests[1]!.userText).toContain('Screen changed after your last action: no')
  })

  it('maps every action type to the driver', async () => {
    const { driver, engine, opts } = setup([
      tool('double_click', { x: 10, y: 10, ...R }),
      tool('click', { x: 10, y: 10, button: 'right', ...R }),
      tool('drag', { start_x: 0, start_y: 0, end_x: 100, end_y: 100, ...R }),
      tool('scroll', { x: 10, y: 10, direction: 'down', amount: 3, ...R }),
      tool('press_key', { keys: 'cmd+l', ...R }),
      tool('launch_application', { name: 'Safari', ...R }),
      tool('switch_application', { name: 'Finder', ...R }),
      tool('wait', { seconds: 2, ...R }),
      finish()
    ])
    const task = await engine.run(opts)
    expect(task.status).toBe('completed')
    expect(driver.actions().map((c) => [c.method, ...c.args])).toEqual([
      ['click', { x: 16, y: 16 }, 'left', 2],
      ['click', { x: 16, y: 16 }, 'right', 1],
      ['drag', { x: 1, y: 1 }, { x: 151, y: 151 }],
      ['scroll', { x: 16, y: 16 }, 'down', 3],
      ['pressKeys', ['cmd', 'l']],
      ['launchApplication', 'Safari'],
      ['activateApplication', 'Finder']
    ])
  })

  it('finish(false) ends the task as failed with the model summary', async () => {
    const { engine, opts } = setup([finish(false, 'A login is required; please sign in.')])
    const task = await engine.run(opts)
    expect(task.status).toBe('failed')
    expect(task.summary).toBe('A login is required; please sign in.')
  })
})

describe('AgentEngine — bad model output is fed back, never executed', () => {
  it('rejects invalid arguments and tells the model why', async () => {
    const { driver, provider, engine, opts } = setup([tool('click', { x: 5000, y: 10, ...R }), finish()])
    const task = await engine.run(opts)
    expect(task.steps[0]).toMatchObject({ outcome: 'rejected', error: expect.stringMatching(/outside the screenshot/) })
    expect(driver.actions()).toEqual([])
    expect(provider.requests[1]!.userText).toMatch(/REJECTED: x=5000 is outside the screenshot/)
  })

  it('rejects unknown tools (e.g. an attempted shell command)', async () => {
    const { driver, engine, opts } = setup([tool('run_shell', { command: 'rm -rf ~', ...R }), finish()])
    const task = await engine.run(opts)
    expect(task.steps[0]).toMatchObject({ outcome: 'rejected', error: 'unknown action "run_shell"' })
    expect(driver.actions()).toEqual([])
  })

  it('rejects unparsable arguments', async () => {
    const { engine, opts } = setup([{ ...tool('click', {}), toolCall: { name: 'click', input: null, parseError: 'arguments are not valid JSON' } }, finish()])
    const task = await engine.run(opts)
    expect(task.steps[0]).toMatchObject({ outcome: 'rejected', error: 'arguments are not valid JSON' })
  })

  it('nudges the model when it answers with text only', async () => {
    const { provider, engine, opts } = setup([textOnly('I think I am done'), finish()])
    const task = await engine.run(opts)
    expect(task.steps[0]).toMatchObject({ action: 'none', outcome: 'error' })
    expect(provider.requests[1]!.userText).toMatch(/did not call a tool: "I think I am done"/)
    expect(task.status).toBe('completed')
  })

  it('asks for a short call after a reply cut off by max_tokens', async () => {
    const { provider, engine, opts } = setup([textOnly('', { stopReason: 'max_tokens' }), finish()])
    await engine.run(opts)
    expect(provider.requests[1]!.userText).toMatch(/cut off/)
  })

  it('tells the model when extra tool calls were ignored', async () => {
    const { provider, engine, opts } = setup([tool('click', { x: 1, y: 1, ...R }, { ignoredToolCalls: 2 }), finish()])
    await engine.run(opts)
    expect(provider.requests[1]!.userText).toMatch(/Only your first tool call was used/)
  })

  it(`gives up after ${MAX_CONSECUTIVE_ERRORS} failed steps in a row`, async () => {
    const bad = Array.from({ length: MAX_CONSECUTIVE_ERRORS }, () => tool('click', { x: -1, y: 0, ...R }))
    const { engine, provider, opts } = setup([...bad, finish()])
    const task = await engine.run(opts)
    expect(task.status).toBe('failed')
    expect(task.summary).toMatch(/failed steps in a row/)
    expect(provider.requests).toHaveLength(MAX_CONSECUTIVE_ERRORS)
  })

  it('a successful step resets the error streak', async () => {
    const bad = () => tool('click', { x: -1, y: 0, ...R })
    const ok = tool('click', { x: 1, y: 1, ...R })
    const { engine, opts } = setup([bad(), bad(), bad(), bad(), ok, bad(), bad(), finish()])
    expect((await engine.run(opts)).status).toBe('completed')
  })

  it('stops at the step limit', async () => {
    const { engine, provider, opts } = setup(Array.from({ length: 20 }, () => tool('wait', { seconds: 1, ...R })))
    const task = await engine.run({ ...opts, settings: { ...opts.settings, maxSteps: 3 } })
    expect(task.status).toBe('failed')
    expect(task.summary).toMatch(/limit of 3 steps/)
    expect(provider.requests).toHaveLength(3)
  })
})

describe('AgentEngine — safety confirmations', () => {
  it('asks before a sensitive action and runs it when approved', async () => {
    const { driver, engine, events, confirmations, opts } = setup([tool('click', { x: 10, y: 10, ...R, sensitive: true }), finish()], true)
    const task = await engine.run(opts)
    expect(confirmations).toHaveLength(1)
    expect(confirmations[0]).toMatchObject({ action: 'click', detail: 'click (10, 10)', reason: 'because', why: expect.stringMatching(/sensitive/) })
    expect(driver.actions()).toHaveLength(1)
    expect(task.steps[0]!.outcome).toBe('ok')
    expect(statuses(events)).toEqual(['running', 'awaiting_confirmation', 'running', 'completed'])
  })

  it('does not run a denied action and tells the model not to retry', async () => {
    const { driver, provider, engine, opts } = setup([tool('press_key', { keys: 'cmd+q', ...R }), finish()], false)
    const task = await engine.run(opts)
    expect(driver.actions()).toEqual([])
    expect(task.steps[0]!.outcome).toBe('denied')
    expect(provider.requests[1]!.userText).toMatch(/DENIED by the user/)
  })

  it('applies local rules even when the model did not flag the action', async () => {
    const { driver, engine, confirmations, opts } = setup([tool('type_text', { text: 'rm -rf build\n', ...R }), finish()], false)
    driver.front = { name: 'Terminal', pid: 9, windowBounds: { x: 0, y: 0, width: 800, height: 600 } }
    await engine.run(opts)
    expect(confirmations[0]!.why).toMatch(/runs a command in Terminal/)
    expect(driver.actions()).toEqual([])
  })
})

describe('AgentEngine — pause, resume, stop', () => {
  it('stop cancels the in-flight model request and nothing else runs', async () => {
    let aborted = false
    const { driver, engine, opts } = setup([
      (_req, signal) =>
        new Promise((_resolve, reject) => {
          signal!.addEventListener('abort', () => {
            aborted = true
            reject(new ProviderError('Request cancelled.', 'aborted'))
          })
        })
    ])
    const run = engine.run(opts)
    await until(() => engine.status === 'running' && driver.screenshots > 0)
    await new Promise((r) => setTimeout(r, 5))
    expect(engine.stop()).toBe(true)
    const task = await run
    expect(aborted).toBe(true)
    expect(task.status).toBe('stopped')
    expect(driver.actions()).toEqual([])
    expect(engine.isRunning).toBe(false)
  })

  it('pause holds the next action until resume', async () => {
    let engineRef: AgentEngine | undefined
    const { driver, engine, events, opts } = setup([
      () => {
        engineRef!.pause() // user presses pause while the model is thinking
        return tool('click', { x: 1, y: 1, ...R })
      },
      finish()
    ])
    engineRef = engine
    const run = engine.run(opts)
    await until(() => engine.status === 'paused')
    await new Promise((r) => setTimeout(r, 20))
    expect(driver.actions()).toEqual([]) // nothing happens while paused
    expect(engine.resume()).toBe(true)
    const task = await run
    expect(task.status).toBe('completed')
    expect(driver.actions()).toHaveLength(1)
    expect(statuses(events)).toEqual(['running', 'paused', 'running', 'completed'])
  })

  it('stop while paused ends the task without acting', async () => {
    let engineRef: AgentEngine | undefined
    const { driver, engine, opts } = setup([
      () => {
        engineRef!.pause()
        return tool('click', { x: 1, y: 1, ...R })
      }
    ])
    engineRef = engine
    const run = engine.run(opts)
    await until(() => engine.status === 'paused')
    engine.stop()
    expect((await run).status).toBe('stopped')
    expect(driver.actions()).toEqual([])
  })

  it('stop while waiting for confirmation does not run the action', async () => {
    let engineRef: AgentEngine | undefined
    const { driver, engine, opts } = setup([tool('click', { x: 1, y: 1, ...R, sensitive: true })], () => {
      engineRef!.stop()
      return true // even an approval that arrives after stop must not run it
    })
    engineRef = engine
    const task = await engine.run(opts)
    expect(task.status).toBe('stopped')
    expect(driver.actions()).toEqual([])
  })

  it('pause pressed while a confirmation is open holds the approved action until resume', async () => {
    let engineRef: AgentEngine | undefined
    const { driver, engine, events, opts } = setup([tool('click', { x: 1, y: 1, ...R, sensitive: true }), finish()], () => {
      engineRef!.pause() // user hits pause, then approves the dialog
      return true
    })
    engineRef = engine
    const run = engine.run(opts)
    await until(() => engine.status === 'paused')
    await new Promise((r) => setTimeout(r, 20))
    expect(driver.actions()).toEqual([])
    engine.resume()
    expect((await run).status).toBe('completed')
    expect(driver.actions()).toHaveLength(1)
    expect(statuses(events)).toEqual(['running', 'awaiting_confirmation', 'paused', 'running', 'completed'])
  })

  it('refuses to start a second task while one is running, and can run again after', async () => {
    const { engine, opts } = setup([async () => finish(), finish()])
    const first = engine.run(opts)
    await expect(engine.run(opts)).rejects.toThrow(/already running/)
    expect((await first).status).toBe('completed')
    expect((await engine.run(opts)).status).toBe('completed')
  })

  it('pause/resume/stop are no-ops when idle', () => {
    const { engine } = setup([])
    expect(engine.pause()).toBe(false)
    expect(engine.resume()).toBe(false)
    expect(engine.stop()).toBe(false)
  })
})

describe('AgentEngine — failures', () => {
  it('does not call the model when permissions are missing', async () => {
    const { driver, provider, engine, opts } = setup([finish()])
    driver.perms = { accessibility: false, screenRecording: true }
    const task = await engine.run(opts)
    expect(task.status).toBe('failed')
    expect(task.summary).toMatch(/Accessibility/)
    expect(provider.requests).toHaveLength(0)
  })

  it('fails immediately on a non-retryable provider error (e.g. bad key)', async () => {
    const { provider, engine, opts } = setup([new ProviderError('Anthropic rejected the API key (401).', 'auth', 401), finish()])
    const task = await engine.run(opts)
    expect(task.status).toBe('failed')
    expect(task.summary).toBe('Anthropic rejected the API key (401).')
    expect(provider.requests).toHaveLength(1)
  })

  it('retries transient provider errors (after SDK retries) without using up steps', async () => {
    const { provider, engine, opts } = setup([new ProviderError('rate limited', 'rate_limit', 429), new ProviderError('down', 'server', 503), finish()])
    const task = await engine.run({ ...opts, settings: { ...opts.settings, maxSteps: 1 } })
    expect(task.status).toBe('completed')
    expect(provider.requests).toHaveLength(3)
  })

  it('fails on a model refusal with its explanation', async () => {
    const { engine, opts } = setup([textOnly('', { stopReason: 'refusal', refusal: 'Declined for safety.' })])
    const task = await engine.run(opts)
    expect(task.status).toBe('failed')
    expect(task.summary).toMatch(/Declined for safety/)
  })

  it('a failed desktop action is reported to the model; a permission loss ends the task', async () => {
    const { driver, provider, engine, opts } = setup([tool('click', { x: 1, y: 1, ...R }), tool('click', { x: 2, y: 2, ...R }), finish()])
    driver.failures.set('click', new DriverError('could not click', 'command_failed'))
    const task1 = await engine.run(opts)
    expect(task1.steps[0]).toMatchObject({ outcome: 'error', error: 'could not click' })
    expect(provider.requests[1]!.userText).toMatch(/ERROR: could not click/)
    expect(task1.status).toBe('completed')

    const s2 = setup([tool('click', { x: 1, y: 1, ...R }), finish()])
    s2.driver.failures.set('click', permissionError())
    const task2 = await s2.engine.run(s2.opts)
    expect(task2.status).toBe('failed')
    expect(task2.summary).toMatch(/Accessibility permission/)
  })

  it('fails clearly when the screen cannot be captured', async () => {
    const { driver, engine, opts } = setup([finish()])
    driver.failures.set('screenshot', new DriverError('Screen Recording permission not granted', 'permission_denied'))
    const task = await engine.run(opts)
    expect(task.status).toBe('failed')
    expect(task.summary).toMatch(/Could not capture the screen: Screen Recording/)
  })

  it('a throwing event listener never breaks the loop', async () => {
    const { engine, opts } = setup([finish()])
    engine.on(() => {
      throw new Error('UI bug')
    })
    expect((await engine.run(opts)).status).toBe('completed')
  })
})
