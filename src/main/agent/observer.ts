// Local, free observation: capture the screen, wait until it stops changing, and tell whether
// it changed since the previous observation. No API calls happen here.
//
// Change detection looks only at the frontmost window. On a real desktop other things keep
// moving (clocks, notifications, videos, the user's other apps); comparing the whole screen
// made "did my action do anything?" unreliable. A different frontmost app or a moved/resized
// window always counts as a change.

import type { AppInfo, DesktopDriver, DisplayInfo, Rect, Screenshot } from '../automation/driver'

/** Fingerprint size produced by the native helper. */
export const FP_WIDTH = 96
export const FP_HEIGHT = 60

/**
 * A fingerprint cell counts as changed when its gray level moves by at least this much.
 * Calibrated on a real desktop (96×60 fingerprint, 1080p): typing two characters changed
 * 4 cells; an idle editor with a blinking caret changed 0.
 */
export const CELL_THRESHOLD = 16

/** Which fingerprint cells overlap `rect` on `display`; null means "use the whole screen". */
export function regionMask(display: DisplayInfo, rect: Rect | undefined, w = FP_WIDTH, h = FP_HEIGHT): boolean[] | null {
  if (!rect || rect.width <= 0 || rect.height <= 0) return null
  const clamp = (v: number, max: number) => Math.min(Math.max(v, 0), max)
  const x0 = clamp(Math.floor(((rect.x - display.x) / display.width) * w), w)
  const x1 = clamp(Math.ceil(((rect.x + rect.width - display.x) / display.width) * w), w)
  const y0 = clamp(Math.floor(((rect.y - display.y) / display.height) * h), h)
  const y1 = clamp(Math.ceil(((rect.y + rect.height - display.y) / display.height) * h), h)
  if (x0 >= x1 || y0 >= y1) return null // window is not on this display
  const mask = new Array<boolean>(w * h).fill(false)
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) mask[y * w + x] = true
  return mask
}

/** Number of fingerprint cells (inside `mask`, if given) that differ noticeably. */
export function changedCells(a: number[], b: number[], threshold = CELL_THRESHOLD, mask?: boolean[] | null): number {
  if (a.length === 0 || a.length !== b.length) return Math.max(a.length, b.length, 1)
  const useMask = mask && mask.length === a.length
  let n = 0
  for (let i = 0; i < a.length; i++) {
    if (useMask && !mask[i]) continue
    if (Math.abs(a[i]! - b[i]!) >= threshold) n++
  }
  return n
}

function sameWindow(a: AppInfo | null, b: AppInfo | null): boolean {
  if (!a || !b) return a === b
  if (a.pid !== b.pid) return false
  const r = a.windowBounds
  const s = b.windowBounds
  if (!r || !s) return !r && !s
  return r.x === s.x && r.y === s.y && r.width === s.width && r.height === s.height
}

export interface Clock {
  now(): number
  /** Resolves after ms, or early when the signal aborts. Never rejects. */
  sleep(ms: number, signal?: AbortSignal): Promise<void>
}

export const realClock: Clock = {
  now: () => Date.now(),
  sleep: (ms, signal) =>
    new Promise((resolve) => {
      if (signal?.aborted) return resolve()
      const t = setTimeout(done, ms)
      function done() {
        clearTimeout(t)
        signal?.removeEventListener('abort', done)
        resolve()
      }
      signal?.addEventListener('abort', done, { once: true })
    })
}

export interface ObserverOptions {
  maxWidth: number
  maxHeight: number
  /** Give up waiting for a still screen after this long; 0 = single capture. */
  settleTimeoutMs: number
  excludePids?: number[]
  thumbnailWidth?: number
}

export interface Observation {
  shot: Screenshot
  front: AppInfo | null
  /** Changed since the previous observation; null when there was none. */
  changed: boolean | null
  /** Two consecutive captures matched before the timeout. */
  settled: boolean
}

const POLL_MS = 250

export class Observer {
  constructor(
    private readonly driver: DesktopDriver,
    private readonly opts: ObserverOptions,
    private readonly clock: Clock = realClock
  ) {}

  private capture(): Promise<Screenshot> {
    return this.driver.screenshot({
      maxWidth: this.opts.maxWidth,
      maxHeight: this.opts.maxHeight,
      excludePids: this.opts.excludePids,
      thumbnailWidth: this.opts.thumbnailWidth
    })
  }

  private front(): Promise<AppInfo | null> {
    return this.driver.frontmostApplication().catch(() => null)
  }

  async observe(
    previous: Pick<Observation, 'shot' | 'front'> | null,
    { initialDelayMs = 0, signal }: { initialDelayMs?: number; signal?: AbortSignal } = {}
  ): Promise<Observation> {
    if (initialDelayMs > 0) await this.clock.sleep(initialDelayMs, signal)
    let front = await this.front()
    let shot = await this.capture()
    let settled = this.opts.settleTimeoutMs <= 0
    const deadline = this.clock.now() + this.opts.settleTimeoutMs
    while (!settled && !signal?.aborted && this.clock.now() < deadline) {
      await this.clock.sleep(POLL_MS, signal)
      if (signal?.aborted) break
      const nextFront = await this.front()
      const next = await this.capture()
      const mask = regionMask(next.display, nextFront?.windowBounds)
      settled = sameWindow(front, nextFront) && changedCells(shot.fingerprint, next.fingerprint, CELL_THRESHOLD, mask) === 0
      front = nextFront
      shot = next
    }

    let changed: boolean | null = null
    if (previous) {
      changed = !sameWindow(previous.front, front)
        ? true
        : changedCells(previous.shot.fingerprint, shot.fingerprint, CELL_THRESHOLD, regionMask(shot.display, front?.windowBounds)) > 0
    }
    return { shot, front, changed, settled }
  }
}
