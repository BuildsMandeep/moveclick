import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { registerIpc, type WindowRole } from '../src/main/ipc'
import { AgentService } from '../src/main/service'
import { openStores } from '../src/main/store'
import { IPC, OVERLAY_CHANNELS, type IpcResult } from '../src/shared/ipc'
import { FakeCipher } from './helpers/fake-cipher'
import { fakeClock, FakeDriver, finish, ScriptedProvider } from './helpers/fakes'

const KEY = 'sk-ant-api03-IPC-TEST-KEY-000000000000-WXYZ'

interface FakeEvent {
  role: WindowRole | null
}
type Handler = (event: FakeEvent, ...args: unknown[]) => Promise<IpcResult<unknown>>

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'moveclick-ipc-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function setup() {
  const stores = openStores(dir, new FakeCipher(), { platform: 'darwin' })
  const service = new AgentService({
    stores,
    driver: new FakeDriver(),
    createProvider: () => new ScriptedProvider([finish()]),
    platformName: 'macOS',
    excludePids: [],
    clock: fakeClock(),
    log: () => {}
  })
  const handlers = new Map<string, Handler>()
  const logs: string[] = []
  const opened: string[] = []
  registerIpc<FakeEvent>(
    { handle: (channel, fn) => void handlers.set(channel, fn as Handler) },
    service,
    {
      roleOf: (e) => e.role,
      appInfo: () => ({ name: 'MoveClick', version: '0.1.0', platform: 'darwin', emergencyStopLabel: '⌘⇧Esc' }),
      openPermissionSettings: async (kind) => void opened.push(kind),
      secrets: () => stores.keys.knownSecrets(),
      log: (m) => logs.push(m)
    }
  )
  const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!({ role: 'main' }, ...args)
  const callAs = (role: WindowRole | null, channel: string, ...args: unknown[]) => handlers.get(channel)!({ role }, ...args)
  return { service, stores, handlers, call, callAs, logs, opened }
}

describe('registerIpc', () => {
  it('registers exactly the channels in the contract', () => {
    const { handlers } = setup()
    expect([...handlers.keys()].sort()).toEqual(Object.values(IPC).sort())
  })

  it('refuses calls from anything that is not one of our windows', async () => {
    const { handlers } = setup()
    for (const channel of handlers.keys()) {
      expect(await handlers.get(channel)!({ role: null })).toEqual({ ok: false, error: { code: 'forbidden', message: 'Not allowed.' } })
    }
  })

  it('lets the overlay use only app info, pause/resume/stop/confirm and state', async () => {
    const { handlers, callAs } = setup()
    for (const channel of handlers.keys()) {
      const res = await callAs('overlay', channel)
      if (OVERLAY_CHANNELS.has(channel as never)) expect(res).not.toMatchObject({ error: { code: 'forbidden' } })
      else expect(res).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    }
    expect(await callAs('overlay', IPC.state)).toEqual({ ok: true, value: { status: 'idle' } })
  })

  it('wraps results and turns undefined into null', async () => {
    const { call } = setup()
    expect(await call(IPC.appInfo)).toMatchObject({ ok: true, value: { name: 'MoveClick' } })
    expect(await call(IPC.historyClear)).toEqual({ ok: true, value: null })
  })

  it.each([
    [IPC.appInfo, ['extra'], 'Expected 0 arguments.'],
    [IPC.setKey, ['anthropic'], 'Expected 2 arguments.'],
    [IPC.setKey, ['evil', KEY], 'Unknown provider.'],
    [IPC.setKey, ['anthropic', 123], 'The API key must be text.'],
    [IPC.setKey, ['anthropic', 'x'.repeat(10_001)], 'The API key is too long.'],
    [IPC.deleteKey, [{ toString: () => 'anthropic' }], 'Unknown provider.'],
    [IPC.testConnection, ['anthropic'], 'Expected an object.'],
    [IPC.testConnection, [{ provider: 'anthropic', headers: {} }], 'Unexpected field "headers".'],
    [IPC.testConnection, [{ provider: 'anthropic', apiKey: 5 }], 'The API key must be text.'],
    [IPC.start, [['Open Safari']], 'The task must be text.'],
    [IPC.confirm, ['id', 'yes'], 'Expected true or false.'],
    [IPC.historyGet, ['../secrets'], 'Invalid task id.'],
    [IPC.historyDelete, [null], 'Invalid task id.'],
    [IPC.openPermissionSettings, ['camera'], 'Unknown permission.']
  ])('%s rejects %j', async (channel, args, message) => {
    const { call } = setup()
    expect(await call(channel, ...args)).toEqual({ ok: false, error: { code: 'invalid_input', message } })
  })

  it('maps store and service errors to codes with their own messages', async () => {
    const { call } = setup()
    expect(await call(IPC.setKey, 'anthropic', 'two words')).toMatchObject({ ok: false, error: { code: 'invalid_input', message: expect.stringContaining('spaces') } })
    expect(await call(IPC.updateSettings, { agent: { maxSteps: 0 } })).toEqual({
      ok: false,
      error: { code: 'settings', message: 'Settings not saved: maxSteps must be between 1 and 200.' }
    })
    expect(await call(IPC.start, 'Open Safari')).toMatchObject({ ok: false, error: { code: 'no_model' } })
  })

  it('never returns a key, and redacts keys from unexpected errors', async () => {
    const { call, service, logs } = setup()
    const set = await call(IPC.setKey, 'anthropic', KEY)
    expect(set).toEqual({ ok: true, value: { provider: 'anthropic', hasKey: true, hint: 'WXYZ' } })
    const outputs = await Promise.all([call(IPC.keyStatus), call(IPC.getSettings), call(IPC.state), call(IPC.historyList)])
    expect(JSON.stringify(outputs)).not.toContain(KEY)

    service.listHistory = () => {
      throw new Error(`disk exploded near ${KEY}`)
    }
    const res = await call(IPC.historyList)
    expect(res).toEqual({ ok: false, error: { code: 'internal', message: 'Something went wrong. Details are in the app log.' } })
    expect(logs.join('\n')).toContain('disk exploded near [REDACTED]')
    expect(logs.join('\n')).not.toContain(KEY)
  })

  it('opens the right permission pane', async () => {
    const { call, opened } = setup()
    await call(IPC.openPermissionSettings, 'screenRecording')
    expect(opened).toEqual(['screenRecording'])
  })

  it('round-trips a whole flow: key, settings, run, history', async () => {
    const { call, service } = setup()
    await call(IPC.setKey, 'anthropic', KEY)
    await call(IPC.updateSettings, { providers: { anthropic: { visionModel: 'm' } } })
    const started = await call(IPC.start, 'Open Safari')
    expect(started).toMatchObject({ ok: true, value: { taskId: expect.any(String) } })
    await service.idle()
    const list = (await call(IPC.historyList)) as { ok: true; value: Array<{ id: string }> }
    expect(list.value).toHaveLength(1)
    expect(await call(IPC.historyGet, list.value[0]!.id)).toMatchObject({ ok: true, value: { status: 'completed' } })
    expect(await call(IPC.historyDelete, list.value[0]!.id)).toEqual({ ok: true, value: true })
    expect(await call(IPC.historyGet, list.value[0]!.id)).toEqual({ ok: true, value: null })
  })
})
