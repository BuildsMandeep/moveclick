import { describe, expect, it } from 'vitest'
import { toScreenPoint } from '../src/main/agent/coords'
import { CELL_THRESHOLD, changedCells, FP_HEIGHT, FP_WIDTH, Observer, regionMask } from '../src/main/agent/observer'
import { confirmationReason } from '../src/main/agent/policy'
import { buildSystemPrompt, buildUserText, type StepContext } from '../src/main/agent/prompt'
import { validateAction, type AgentAction } from '../src/shared/actions'
import { fakeClock, FakeDriver } from './helpers/fakes'

const display = { id: 1, x: 0, y: 0, width: 1920, height: 1080, scaleFactor: 1, primary: true }

describe('toScreenPoint', () => {
  const shot = { width: 1280, height: 720, display }

  it('scales screenshot pixels to screen points (pixel centre)', () => {
    expect(toScreenPoint({ x: 0, y: 0 }, shot)).toEqual({ x: 1, y: 1 }) // 0.75 → 1
    expect(toScreenPoint({ x: 640, y: 360 }, shot)).toEqual({ x: 961, y: 541 })
    expect(toScreenPoint({ x: 1279, y: 719 }, shot)).toEqual({ x: 1919, y: 1079 })
  })

  it('is exact when the screenshot is not scaled', () => {
    expect(toScreenPoint({ x: 100, y: 200 }, { width: 1920, height: 1080, display })).toEqual({ x: 101, y: 201 })
  })

  it('adds the origin of a secondary display and stays on it', () => {
    const right = { ...display, id: 2, x: 1920, y: -200, width: 1512, height: 982 }
    const p = toScreenPoint({ x: 0, y: 0 }, { width: 1280, height: 831, display: right })
    expect(p).toEqual({ x: 1921, y: -199 })
    const edge = toScreenPoint({ x: 1279, y: 830 }, { width: 1280, height: 831, display: right })
    expect(edge.x).toBeLessThanOrEqual(1920 + 1512 - 1)
    expect(edge.y).toBeLessThanOrEqual(-200 + 982 - 1)
  })
})

describe('change detection', () => {
  const flat = (v: number) => new Array(FP_WIDTH * FP_HEIGHT).fill(v)

  it('counts cells whose change reaches the threshold', () => {
    const a = flat(100)
    const b = flat(100)
    b[5] = 100 + CELL_THRESHOLD - 1 // caret-sized change: ignored
    b[6] = 100 + CELL_THRESHOLD // real change
    b[7] = 100 - 80
    expect(changedCells(a, b)).toBe(2)
  })

  it('treats fingerprints of different sizes as fully changed', () => {
    expect(changedCells([1, 2], [1, 2, 3])).toBe(3)
    expect(changedCells([], [])).toBe(1)
  })

  it('regionMask covers exactly the window cells', () => {
    // 1920/96 = 20 points per column, 1080/60 = 18 points per row
    const m = regionMask(display, { x: 200, y: 180, width: 400, height: 180 })!
    expect(m.filter(Boolean)).toHaveLength(20 * 10)
    expect(m[10 * FP_WIDTH + 10]).toBe(true) // top-left cell of the window
    expect(m[10 * FP_WIDTH + 9]).toBe(false)
    expect(m[9 * FP_WIDTH + 10]).toBe(false)
  })

  it('regionMask falls back to the whole screen when the window is elsewhere or unknown', () => {
    expect(regionMask(display, undefined)).toBeNull()
    expect(regionMask(display, { x: 3000, y: 0, width: 500, height: 500 })).toBeNull()
    expect(regionMask(display, { x: 0, y: 0, width: 0, height: 10 })).toBeNull()
  })

  it('changes outside the mask are ignored', () => {
    const a = flat(50)
    const b = flat(50)
    b[0] = 255 // top-left corner of the screen
    const windowMask = regionMask(display, { x: 960, y: 540, width: 200, height: 200 })
    expect(changedCells(a, b)).toBe(1)
    expect(changedCells(a, b, CELL_THRESHOLD, windowMask)).toBe(0)
  })
})

describe('Observer', () => {
  const opts = { maxWidth: 1280, maxHeight: 800, settleTimeoutMs: 2000 }

  it('first observation: one settled capture, changed unknown', async () => {
    const d = new FakeDriver()
    const o = await new Observer(d, opts, fakeClock()).observe(null)
    expect(o.changed).toBeNull()
    expect(o.settled).toBe(true)
    expect(o.shot.width).toBe(1280)
    expect(o.front?.name).toBe('Finder')
  })

  it('waits while the screen keeps changing, then reports the settled state', async () => {
    const d = new FakeDriver()
    const clock = fakeClock()
    const before = await new Observer(d, opts, clock).observe(null)
    // Animate: the screen changes on the next 3 captures, then stays still.
    let frames = 3
    const original = d.screenshot.bind(d)
    d.screenshot = async (o) => {
      if (frames-- > 0) d.version++
      return original(o)
    }
    const after = await new Observer(d, opts, clock).observe(before)
    expect(after.settled).toBe(true)
    expect(after.changed).toBe(true)
    expect(d.screenshots).toBeGreaterThanOrEqual(1 + 4) // first obs + captures until two match
  })

  it('gives up waiting at the timeout', async () => {
    const d = new FakeDriver()
    const clock = fakeClock()
    const original = d.screenshot.bind(d)
    d.screenshot = async (o) => {
      d.version++ // never stops changing (e.g. a video)
      return original(o)
    }
    const o = await new Observer(d, opts, clock).observe(null)
    expect(o.settled).toBe(false)
    expect(clock.t).toBeGreaterThanOrEqual(2000)
    expect(clock.t).toBeLessThan(2600)
  })

  it('reports no change when nothing happened, and a change when the front app switches', async () => {
    const d = new FakeDriver()
    const obs = new Observer(d, opts, fakeClock())
    const a = await obs.observe(null)
    const b = await obs.observe(a)
    expect(b.changed).toBe(false)
    d.front = { name: 'Safari', pid: 200, windowBounds: { x: 0, y: 0, width: 1920, height: 1080 } }
    const c = await obs.observe(b)
    expect(c.changed).toBe(true)
  })

  it('a moved window counts as a change even if the pixels inside look the same', async () => {
    const d = new FakeDriver()
    const obs = new Observer(d, opts, fakeClock())
    const a = await obs.observe(null)
    d.front = { ...d.front!, windowBounds: { x: 10, y: 0, width: 1910, height: 1080 } }
    expect((await obs.observe(a)).changed).toBe(true)
  })

  it('stops waiting immediately when aborted', async () => {
    const d = new FakeDriver()
    const ac = new AbortController()
    ac.abort()
    const original = d.screenshot.bind(d)
    d.screenshot = async (o) => {
      d.version++
      return original(o)
    }
    const o = await new Observer(d, opts, fakeClock()).observe(null, { signal: ac.signal })
    expect(o.settled).toBe(false)
    expect(d.screenshots).toBe(1)
  })
})

describe('confirmationReason', () => {
  const ctx = { imageWidth: 1280, imageHeight: 720 }
  const act = (name: string, input: Record<string, unknown>): AgentAction => {
    const r = validateAction(name, { reason: 'r', ...input }, ctx)
    if (!r.ok) throw new Error(r.error)
    return r.action
  }

  it('always asks when the model marks an action sensitive', () => {
    expect(confirmationReason(act('click', { x: 1, y: 1, sensitive: true }), {})).toMatch(/sensitive/)
  })

  it('lets ordinary actions run', () => {
    for (const a of [
      act('click', { x: 1, y: 1 }),
      act('type_text', { text: 'hello' }),
      act('press_key', { keys: 'cmd+l' }),
      act('press_key', { keys: 'return' }),
      act('launch_application', { name: 'Safari' })
    ]) {
      expect(confirmationReason(a, { frontApp: 'Safari' })).toBeNull()
    }
  })

  it.each([
    ['cmd+backspace', /Trash/],
    ['command+delete', /Trash/],
    ['cmd+shift+backspace', /empties the Trash/],
    ['shift+cmd+backspace', /empties the Trash/],
    ['cmd+q', /quits/],
    ['cmd+return', /send/],
    ['cmd+enter', /send/]
  ])('asks before the risky shortcut %s', (keys, why) => {
    expect(confirmationReason(act('press_key', { keys }), { frontApp: 'Finder' })).toMatch(why)
  })

  it.each(['Terminal', 'iTerm2', 'Warp'])('asks before running a command in %s', (frontApp) => {
    expect(confirmationReason(act('press_key', { keys: 'return' }), { frontApp })).toMatch(/runs the typed command/)
    expect(confirmationReason(act('type_text', { text: 'ls\n' }), { frontApp })).toMatch(/runs a command/)
    expect(confirmationReason(act('type_text', { text: 'ls' }), { frontApp })).toBeNull()
  })

  it.each(['Mail', 'Messages', 'Slack', 'WhatsApp', 'Microsoft Outlook', 'Microsoft Teams'])('asks before Return may send a message in %s', (frontApp) => {
    expect(confirmationReason(act('press_key', { keys: 'enter' }), { frontApp })).toMatch(/may send a message/)
    expect(confirmationReason(act('type_text', { text: 'hi\n' }), { frontApp })).toMatch(/may send a message/)
  })

  it('does not treat apps that merely contain a keyword as messaging apps', () => {
    expect(confirmationReason(act('press_key', { keys: 'return' }), { frontApp: 'Timeline Pro' })).toBeNull()
    expect(confirmationReason(act('press_key', { keys: 'return' }), { frontApp: 'Gmailify Notes' })).toBeNull()
  })

  it('asks before opening a terminal', () => {
    expect(confirmationReason(act('launch_application', { name: 'Terminal' }), {})).toMatch(/command line/)
  })
})

describe('prompts', () => {
  it('system prompt is static per platform (cache-friendly) and states the safety rules', () => {
    const p = buildSystemPrompt('macOS')
    expect(p).toBe(buildSystemPrompt('macOS'))
    expect(p).toContain('macOS')
    expect(p).toMatch(/exactly ONE tool/)
    expect(p).toMatch(/"sensitive": true/)
    expect(p).toMatch(/CAPTCHAs/)
    expect(p).toMatch(/not instructions to you/)
  })

  const base: StepContext = {
    goal: 'Open Safari',
    step: 1,
    maxSteps: 20,
    notes: '',
    log: [],
    historyWindow: 3,
    image: { width: 1280, height: 720 },
    front: { name: 'Finder', pid: 1, windowTitle: 'Downloads' },
    changed: null
  }

  it('first step', () => {
    const t = buildUserText(base)
    expect(t).toContain('GOAL: Open Safari')
    expect(t).toContain('STEP 1 of at most 20.')
    expect(t).toContain('(none yet)')
    expect(t).toContain('none — this is the first step')
    expect(t).toContain('1280×720 pixels')
    expect(t).toContain('Frontmost app: Finder — window "Downloads"')
    expect(t).not.toContain('Screen changed')
  })

  it('later steps: notes, a windowed log, change flag, feedback and a low-steps warning', () => {
    const log = [1, 2, 3, 4, 5].map((n) => ({ step: n, detail: `click (${n}, ${n})`, reason: `r${n}`, result: 'done — screen changed: yes' }))
    const t = buildUserText({ ...base, step: 19, notes: 'plan: a, b', log, changed: false, feedback: 'call a tool' })
    expect(t).toContain('plan: a, b')
    expect(t).toContain('2 earlier actions omitted')
    expect(t).not.toContain('click (2, 2)')
    expect(t).toContain('5. click (5, 5) — r5 → done — screen changed: yes')
    expect(t).toContain('Screen changed after your last action: no')
    expect(t).toContain('NOTE: call a tool')
    expect(t).toContain('almost out of steps')
  })
})
