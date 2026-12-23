// The only place that accepts input from the renderer.
//
// - Every call must come from the top frame of one of our own windows; the overlay may only use
//   OVERLAY_CHANNELS.
// - Every argument is type-checked here before the service sees it; the stores check values again.
// - Results are wrapped in IpcResult so the renderer gets a clean message, and nothing returned
//   here ever contains an API key (the service only exposes KeyStatus).

import { IPC, OVERLAY_CHANNELS, type AppInfo, type ErrorCode, type IpcChannel, type IpcResult, type PermissionKind } from '../shared/ipc'
import { redactSecrets } from './providers/redact'
import { ServiceError, type AgentService } from './service'
import { isProviderId, isValidTaskId, KeyStoreError, SettingsError } from './store'

/** Electron's ipcMain, or a fake in tests. `E` is the invoke event type. */
export interface IpcRegistrar<E> {
  handle(channel: string, listener: (event: E, ...args: unknown[]) => unknown): void
}

export type WindowRole = 'main' | 'overlay'

export interface IpcContext<E> {
  /** Which of our windows sent this, or null if it isn't one of ours (or comes from a sub-frame). */
  roleOf(event: E): WindowRole | null
  appInfo(): AppInfo
  openPermissionSettings(kind: PermissionKind): Promise<void>
  /** Exact secrets to strip from unexpected error messages. */
  secrets(): string[]
  log?(message: string): void
}

class InputError extends Error {}

type Handler = (args: unknown[]) => unknown

export function registerIpc<E>(ipc: IpcRegistrar<E>, service: AgentService, ctx: IpcContext<E>): void {
  const handlers: Record<IpcChannel, Handler> = {
    [IPC.appInfo]: (a) => (none(a), ctx.appInfo()),

    [IPC.permissions]: (a) => (none(a), service.permissions()),
    [IPC.requestPermissions]: (a) => (none(a), service.requestPermissions()),
    [IPC.openPermissionSettings]: (a) => {
      const [kind] = arity(a, 1)
      if (kind !== 'accessibility' && kind !== 'screenRecording') throw new InputError('Unknown permission.')
      return ctx.openPermissionSettings(kind)
    },

    [IPC.keyStatus]: (a) => (none(a), service.keyStatus()),
    [IPC.setKey]: (a) => {
      const [provider, key] = arity(a, 2)
      return service.setKey(providerArg(provider), stringArg(key, 'API key', 10_000))
    },
    [IPC.deleteKey]: (a) => {
      const [provider] = arity(a, 1)
      return service.deleteKey(providerArg(provider))
    },
    [IPC.testConnection]: (a) => {
      const [input] = arity(a, 1)
      if (!isPlainObject(input)) throw new InputError('Expected an object.')
      const extra = Object.keys(input).filter((k) => !['provider', 'apiKey', 'baseUrl'].includes(k))
      if (extra.length) throw new InputError(`Unexpected field "${extra[0]}".`)
      return service.testConnection({
        provider: providerArg(input.provider),
        apiKey: input.apiKey === undefined ? undefined : stringArg(input.apiKey, 'API key', 10_000),
        baseUrl: input.baseUrl === undefined ? undefined : stringArg(input.baseUrl, 'address', 10_000)
      })
    },

    [IPC.getSettings]: (a) => (none(a), service.getSettings()),
    [IPC.updateSettings]: (a) => {
      const [patch] = arity(a, 1)
      return service.updateSettings(patch) // validated strictly by the settings store
    },
    [IPC.resetSettings]: (a) => (none(a), service.resetSettings()),

    [IPC.start]: (a) => {
      const [goal] = arity(a, 1)
      return service.start(stringArg(goal, 'task', 10_000))
    },
    [IPC.pause]: (a) => (none(a), service.pause()),
    [IPC.resume]: (a) => (none(a), service.resume()),
    [IPC.stop]: (a) => (none(a), service.stop()),
    [IPC.confirm]: (a) => {
      const [id, allow] = arity(a, 2)
      if (typeof allow !== 'boolean') throw new InputError('Expected true or false.')
      return service.confirm(stringArg(id, 'request id', 200), allow)
    },
    [IPC.state]: (a) => (none(a), service.state()),

    [IPC.historyList]: (a) => (none(a), service.listHistory()),
    [IPC.historyGet]: (a) => service.getHistoryTask(taskIdArg(arity(a, 1)[0])),
    [IPC.historyDelete]: (a) => service.deleteHistoryTask(taskIdArg(arity(a, 1)[0])),
    [IPC.historyClear]: (a) => (none(a), service.clearHistory())
  }

  for (const [channel, handler] of Object.entries(handlers) as Array<[IpcChannel, Handler]>) {
    ipc.handle(channel, async (event, ...args): Promise<IpcResult<unknown>> => {
      const role = ctx.roleOf(event)
      if (role === null || (role === 'overlay' && !OVERLAY_CHANNELS.has(channel))) {
        return fail('forbidden', 'Not allowed.')
      }
      try {
        const value = await handler(args)
        return { ok: true, value: value === undefined ? null : value }
      } catch (e) {
        return toFailure(e, channel, ctx)
      }
    })
  }
}

function toFailure(e: unknown, channel: string, ctx: IpcContext<unknown>): IpcResult<never> {
  if (e instanceof InputError) return fail('invalid_input', e.message)
  if (e instanceof ServiceError) return fail(e.code, e.message)
  if (e instanceof SettingsError) return fail('settings', e.message)
  if (e instanceof KeyStoreError) return fail(e.code === 'invalid_key' || e.code === 'unknown_provider' ? 'invalid_input' : 'keystore', e.message)
  const msg = redactSecrets(e instanceof Error ? (e.stack ?? e.message) : String(e), ctx.secrets())
  ;(ctx.log ?? ((m: string) => console.error(`[moveclick] ${m}`)))(`IPC ${channel} failed: ${msg}`)
  return fail('internal', 'Something went wrong. Details are in the app log.')
}

function fail(code: ErrorCode, message: string): IpcResult<never> {
  return { ok: false, error: { code, message } }
}

// ---- argument checks ---------------------------------------------------------

function none(args: unknown[]): void {
  arity(args, 0)
}

function arity(args: unknown[], n: number): unknown[] {
  if (args.length !== n) throw new InputError(`Expected ${n} argument${n === 1 ? '' : 's'}.`)
  return args
}

function stringArg(v: unknown, what: string, max: number): string {
  if (typeof v !== 'string') throw new InputError(`The ${what} must be text.`)
  if (v.length > max) throw new InputError(`The ${what} is too long.`)
  return v
}

function providerArg(v: unknown) {
  if (!isProviderId(v)) throw new InputError('Unknown provider.')
  return v
}

function taskIdArg(v: unknown): string {
  if (!isValidTaskId(v)) throw new InputError('Invalid task id.')
  return v
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype
}
