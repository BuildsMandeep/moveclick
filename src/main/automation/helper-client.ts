// JSON-lines RPC client for a native helper process.
// One request per line on stdin, one response per line on stdout, matched by id.
// The process is started lazily and restarted on the next call if it dies.

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import { DriverError } from './driver'

export interface HelperClientOptions {
  command: string
  args?: string[]
  /** Default per-request timeout. */
  timeoutMs?: number
}

interface Pending {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
  cmd: string
}

const PERMISSION_ERRORS = ['Accessibility permission not granted', 'Screen Recording permission not granted']

export class HelperClient {
  private proc: ChildProcessWithoutNullStreams | null = null
  private pending = new Map<number, Pending>()
  private nextId = 1
  private stderrTail: string[] = []
  private readonly timeoutMs: number

  constructor(private readonly options: HelperClientOptions) {
    this.timeoutMs = options.timeoutMs ?? 10_000
  }

  get running(): boolean {
    return this.proc !== null
  }

  async call<T = unknown>(cmd: string, args: Record<string, unknown> = {}, timeoutMs?: number): Promise<T> {
    const proc = this.ensureStarted()
    const id = this.nextId++
    const line = JSON.stringify({ id, cmd, args }) + '\n'
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new DriverError(`desktop helper did not answer "${cmd}" within ${timeoutMs ?? this.timeoutMs} ms`, 'timeout'))
        // A hung helper would block every later call: restart it.
        this.kill()
      }, timeoutMs ?? this.timeoutMs)
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer, cmd })
      proc.stdin.write(line, (err) => {
        if (err) this.settle(id, new DriverError(`could not write to desktop helper: ${err.message}`, 'helper_unavailable'))
      })
    })
  }

  async dispose(): Promise<void> {
    this.kill()
  }

  private ensureStarted(): ChildProcessWithoutNullStreams {
    if (this.proc) return this.proc
    let proc: ChildProcessWithoutNullStreams
    try {
      proc = spawn(this.options.command, this.options.args ?? [], { stdio: ['pipe', 'pipe', 'pipe'] })
    } catch (e) {
      throw new DriverError(`could not start desktop helper: ${(e as Error).message}`, 'helper_unavailable')
    }
    this.proc = proc
    this.stderrTail = []

    createInterface({ input: proc.stdout }).on('line', (line) => this.onLine(line))
    createInterface({ input: proc.stderr }).on('line', (line) => {
      this.stderrTail.push(line)
      if (this.stderrTail.length > 20) this.stderrTail.shift()
    })
    proc.on('error', (err) => this.onExit(proc, `desktop helper failed to start: ${err.message}`))
    proc.on('exit', (code, signal) =>
      this.onExit(proc, `desktop helper exited (${signal ?? `code ${code}`})${this.stderrTail.length ? ': ' + this.stderrTail.join(' | ') : ''}`)
    )
    // Writes to a dead process raise EPIPE on stdin; the exit handler reports it.
    proc.stdin.on('error', () => {})
    return proc
  }

  private onLine(line: string): void {
    let msg: { id?: unknown; ok?: unknown; result?: unknown; error?: unknown }
    try {
      msg = JSON.parse(line)
    } catch {
      return // ignore non-protocol output
    }
    if (typeof msg.id !== 'number') return
    if (msg.ok === true) {
      this.settle(msg.id, null, msg.result)
    } else {
      const text = typeof msg.error === 'string' ? msg.error : 'unknown helper error'
      const code = PERMISSION_ERRORS.includes(text) ? 'permission_denied' : 'command_failed'
      this.settle(msg.id, new DriverError(text, code))
    }
  }

  private settle(id: number, error: Error | null, result?: unknown): void {
    const p = this.pending.get(id)
    if (!p) return
    this.pending.delete(id)
    clearTimeout(p.timer)
    if (error) p.reject(error)
    else p.resolve(result)
  }

  private onExit(proc: ChildProcessWithoutNullStreams, reason: string): void {
    if (this.proc !== proc) return
    this.proc = null
    for (const [id] of this.pending) this.settle(id, new DriverError(reason, 'helper_unavailable'))
  }

  private kill(): void {
    const proc = this.proc
    if (!proc) return
    this.onExit(proc, 'desktop helper stopped')
    proc.kill()
  }
}
