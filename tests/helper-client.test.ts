import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DriverError } from '../src/main/automation/driver'
import { HelperClient } from '../src/main/automation/helper-client'

const fake = join(__dirname, 'fixtures', 'fake-helper.mjs')
/** Resolves with the rejection error; fails the test if the promise resolves. */
const caught = (p: Promise<unknown>): Promise<DriverError> =>
  p.then(
    () => {
      throw new Error('expected the call to fail')
    },
    (e: unknown) => e as DriverError
  )
let client: HelperClient

function make(timeoutMs = 2000) {
  client = new HelperClient({ command: process.execPath, args: [fake], timeoutMs })
  return client
}

afterEach(async () => {
  await client?.dispose()
})

describe('HelperClient', () => {
  it('round-trips a request and matches responses by id', async () => {
    const c = make()
    const [a, b] = await Promise.all([c.call('echo', { n: 1 }), c.call('echo', { n: 2 })])
    expect(a).toEqual({ n: 1 })
    expect(b).toEqual({ n: 2 })
  })

  it('ignores non-protocol output lines', async () => {
    await expect(make().call('noise')).resolves.toBe('after-noise')
  })

  it('turns helper errors into DriverError(command_failed)', async () => {
    const err = await caught(make().call('fail'))
    expect(err).toBeInstanceOf(DriverError)
    expect(err.code).toBe('command_failed')
    expect(err.message).toBe('something broke')
  })

  it('maps permission errors to permission_denied', async () => {
    const err = await caught(make().call('perm'))
    expect(err.code).toBe('permission_denied')
  })

  it('times out a hung request and restarts the helper for the next call', async () => {
    const c = make(300)
    const pid1 = await c.call<number>('pid')
    const err = await caught(c.call('hang'))
    expect(err).toBeInstanceOf(DriverError)
    expect(err.code).toBe('timeout')
    const pid2 = await c.call<number>('pid')
    expect(pid2).not.toBe(pid1)
  })

  it('rejects pending calls when the helper crashes, including stderr, then recovers', async () => {
    const c = make()
    const err = await caught(c.call('crash'))
    expect(err.code).toBe('helper_unavailable')
    expect(err.message).toContain('code 3')
    expect(err.message).toContain('fatal: boom')
    await expect(c.call('echo', { ok: true })).resolves.toEqual({ ok: true })
  })

  it('reports a missing binary as helper_unavailable', async () => {
    client = new HelperClient({ command: '/nonexistent/desktop-helper' })
    const err = await caught(client.call('ping'))
    expect(err).toBeInstanceOf(DriverError)
    expect(err.code).toBe('helper_unavailable')
  })
})
