import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  ACTION_NAMES,
  MAX_SCROLL_AMOUNT,
  MAX_TYPE_LENGTH,
  MAX_WAIT_SECONDS,
  MODIFIER_KEYS,
  NAMED_KEYS,
  SINGLE_CHAR_KEYS,
  describeAction,
  isValidAppName,
  parseKeyCombo,
  validateAction,
  type AgentAction
} from '../src/shared/actions'

const ctx = { imageWidth: 1280, imageHeight: 720 }
const R = { reason: 'test' }

function ok(name: string, input: Record<string, unknown>): AgentAction {
  const r = validateAction(name, input, ctx)
  if (!r.ok) throw new Error(`expected ok, got error: ${r.error}`)
  return r.action
}

function err(name: string, input: unknown): string {
  const r = validateAction(name, input, ctx)
  if (r.ok) throw new Error(`expected an error, got ${JSON.stringify(r.action)}`)
  return r.error
}

describe('validateAction — common fields', () => {
  it('rejects unknown actions (no shell, no code execution)', () => {
    expect(err('run_shell', { ...R, command: 'rm -rf /' })).toMatch(/unknown action/)
    expect(err('execute_code', R)).toMatch(/unknown action/)
  })

  it.each([null, undefined, 'click', 42, [1, 2]])('rejects non-object arguments: %j', (input) => {
    expect(err('click', input)).toMatch(/must be an object/)
  })

  it('requires a reason for every action except finish', () => {
    for (const name of ACTION_NAMES.filter((n) => n !== 'finish')) {
      expect(err(name, { x: 1, y: 1 })).toBe('reason is required')
    }
    expect(ok('finish', { success: true, summary: 'done' }).type).toBe('finish')
  })

  it('treats a whitespace-only reason as missing and trims/truncates reasons', () => {
    expect(err('wait', { reason: '   ' })).toBe('reason is required')
    expect(ok('wait', { reason: '  why  ' }).reason).toBe('why')
    expect(ok('wait', { reason: 'x'.repeat(900) }).reason).toHaveLength(500)
  })

  it('marks an action sensitive only for a literal true', () => {
    expect(ok('wait', { ...R, sensitive: true }).sensitive).toBe(true)
    for (const v of ['true', 1, 'yes', undefined, null]) {
      expect(ok('wait', { ...R, sensitive: v }).sensitive).toBe(false)
    }
  })

  it('keeps notes as agent memory, truncated to 2000 chars', () => {
    expect(ok('wait', { ...R, notes: 'step 2 of 5' }).notes).toBe('step 2 of 5')
    expect(ok('wait', { ...R, notes: 'n'.repeat(5000) }).notes).toHaveLength(2000)
    expect(ok('wait', { ...R, notes: 123 }).notes).toBeUndefined()
  })
})

describe('validateAction — coordinates', () => {
  it('accepts points inside the screenshot and rounds them', () => {
    expect(ok('click', { ...R, x: 0, y: 0 })).toMatchObject({ x: 0, y: 0 })
    expect(ok('click', { ...R, x: 1279, y: 719 })).toMatchObject({ x: 1279, y: 719 })
    expect(ok('click', { ...R, x: 10.4, y: 20.6 })).toMatchObject({ x: 10, y: 21 })
  })

  it('rejects points that round to outside the screenshot', () => {
    // Regression: 1279.6 passed the bounds check, then rounded to 1280.
    expect(err('click', { ...R, x: 1279.6, y: 5 })).toMatch(/x=1279.6 is outside the screenshot \(0-1279\)/)
    expect(err('click', { ...R, x: 5, y: 719.5 })).toMatch(/y=719.5 is outside/)
    expect(ok('click', { ...R, x: -0.4, y: 0 }).type).toBe('click') // rounds to 0
  })

  it.each([
    [{ x: -1, y: 5 }, /x=-1 is outside/],
    [{ x: 1280, y: 5 }, /x=1280 is outside/],
    [{ x: 5, y: 720 }, /y=720 is outside/],
    [{ x: '5', y: 5 }, /x must be a number/],
    [{ x: NaN, y: 5 }, /x must be a number/],
    [{ x: Infinity, y: 5 }, /x must be a number/],
    [{ y: 5 }, /x must be a number/],
    [{ x: 5 }, /y must be a number/]
  ])('rejects bad coordinates %j', (coords, message) => {
    for (const name of ['click', 'double_click', 'move_mouse']) {
      expect(err(name, { ...R, ...coords })).toMatch(message)
    }
  })

  it('validates every drag endpoint', () => {
    const good = { ...R, start_x: 10, start_y: 20, end_x: 300, end_y: 400 }
    expect(ok('drag', good)).toMatchObject({ type: 'drag', startX: 10, startY: 20, endX: 300, endY: 400 })
    expect(err('drag', { ...good, end_x: 5000 })).toMatch(/end_x=5000 is outside/)
    expect(err('drag', { ...good, start_y: undefined })).toMatch(/start_y must be a number/)
  })
})

describe('validateAction — per action', () => {
  it('click defaults to the left button and validates the button', () => {
    expect(ok('click', { ...R, x: 1, y: 1 })).toMatchObject({ button: 'left' })
    expect(ok('click', { ...R, x: 1, y: 1, button: 'right' })).toMatchObject({ button: 'right' })
    expect(err('click', { ...R, x: 1, y: 1, button: 'back' })).toMatch(/button must be/)
  })

  it('scroll requires a direction and bounds the amount', () => {
    expect(ok('scroll', { ...R, x: 1, y: 1, direction: 'down' })).toMatchObject({ direction: 'down', amount: 5 })
    expect(ok('scroll', { ...R, x: 1, y: 1, direction: 'left', amount: MAX_SCROLL_AMOUNT })).toMatchObject({ amount: MAX_SCROLL_AMOUNT })
    expect(err('scroll', { ...R, x: 1, y: 1 })).toMatch(/direction must be/)
    expect(err('scroll', { ...R, x: 1, y: 1, direction: 'sideways' })).toMatch(/direction must be/)
    for (const amount of [0, -3, 2.5, MAX_SCROLL_AMOUNT + 1, '3']) {
      expect(err('scroll', { ...R, x: 1, y: 1, direction: 'up', amount })).toMatch(/amount must be an integer/)
    }
  })

  it('type_text accepts any text up to the limit, including unicode and newlines', () => {
    expect(ok('type_text', { ...R, text: 'नमस्ते ✓\nline 2' })).toMatchObject({ text: 'नमस्ते ✓\nline 2' })
    expect(ok('type_text', { ...R, text: ' ' })).toMatchObject({ text: ' ' })
    expect(ok('type_text', { ...R, text: 'a'.repeat(MAX_TYPE_LENGTH) }).type).toBe('type_text')
    expect(err('type_text', { ...R, text: 'a'.repeat(MAX_TYPE_LENGTH + 1) })).toMatch(/split it/)
    expect(err('type_text', { ...R, text: '' })).toMatch(/non-empty string/)
    expect(err('type_text', { ...R, text: 42 })).toMatch(/non-empty string/)
  })

  it('wait accepts (0, MAX] seconds and defaults to 1', () => {
    expect(ok('wait', R)).toMatchObject({ seconds: 1 })
    expect(ok('wait', { ...R, seconds: 0.5 })).toMatchObject({ seconds: 0.5 })
    expect(ok('wait', { ...R, seconds: MAX_WAIT_SECONDS })).toMatchObject({ seconds: MAX_WAIT_SECONDS })
    for (const seconds of [0, -1, MAX_WAIT_SECONDS + 1, NaN, '2']) {
      expect(err('wait', { ...R, seconds })).toMatch(/seconds must be between/)
    }
  })

  it('finish requires a boolean success and always has a summary', () => {
    expect(ok('finish', { success: true, summary: ' Opened Safari ' })).toMatchObject({ success: true, summary: 'Opened Safari' })
    expect(ok('finish', { reason: 'login needed', success: false })).toMatchObject({ summary: 'login needed' })
    expect(ok('finish', { success: true })).toMatchObject({ summary: 'Task completed.' })
    expect(ok('finish', { success: false })).toMatchObject({ summary: 'Could not complete the task.' })
    expect(err('finish', { summary: 'done' })).toMatch(/success must be true or false/)
    expect(err('finish', { success: 'true' })).toMatch(/success must be true or false/)
  })
})

describe('application names', () => {
  it.each(['Safari', 'Google Chrome', 'Visual Studio Code', 'Microsoft Excel', 'Notes', 'App Store', "Logic Pro X", 'Adobe Photoshop (Beta)', 'हिंदी ऐप'])(
    'accepts %s',
    (name) => {
      expect(isValidAppName(name)).toBe(true)
      expect(ok('launch_application', { ...R, name })).toMatchObject({ name })
      expect(ok('switch_application', { ...R, name })).toMatchObject({ name })
    }
  )

  it.each(['', '../../bin/sh', '/Applications/Safari.app', '-a', '--args', 'Safari\nTerminal', 'Safari; rm -rf ~', 'Safari:', 'a'.repeat(101), 'C:\\Windows'])(
    'rejects %j',
    (name) => {
      expect(isValidAppName(name)).toBe(false)
      expect(err('launch_application', { ...R, name })).toMatch(/plain application name/)
    }
  )

  it('trims surrounding whitespace before validating', () => {
    expect(ok('launch_application', { ...R, name: '  Safari  ' })).toMatchObject({ name: 'Safari' })
  })
})

describe('parseKeyCombo / press_key', () => {
  it.each([
    ['cmd+l', ['cmd', 'l']],
    ['CMD + Shift + T', ['cmd', 'shift', 't']],
    ['return', ['return']],
    ['ctrl+alt+delete', ['ctrl', 'alt', 'delete']],
    ['esc', ['escape']],
    ['ArrowDown', ['down']],
    ['win+d', ['cmd', 'd']],
    ['cmd+plus', ['cmd', '=']],
    ['f5', ['f5']]
  ])('parses %j', (input, keys) => {
    expect(parseKeyCombo(input)).toEqual({ ok: true, keys })
    expect(ok('press_key', { ...R, keys: input })).toMatchObject({ type: 'press_key', keys })
  })

  it('accepts an array of keys too', () => {
    expect(parseKeyCombo(['Cmd', 'C'])).toEqual({ ok: true, keys: ['cmd', 'c'] })
  })

  it.each([
    ['', /empty/],
    ['cmd+shift', /needs one non-modifier key/],
    ['cmd+a+b', /only one non-modifier key/],
    ['cmd+banana', /unknown key "banana"/],
    ['cmd++', /needs one non-modifier key/],
    ['a+b+c+d+e+f', /1-5 keys/]
  ])('rejects %j', (input, message) => {
    const r = parseKeyCombo(input)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(message)
  })

  it.each([42, null, { keys: 'a' }, [1, 2]])('rejects non-string input %j', (input) => {
    expect(parseKeyCombo(input).ok).toBe(false)
  })
})

describe('key names stay in sync with the native macOS helper', () => {
  // Parse the key tables out of the Swift source so a key accepted here can never be
  // unknown to the helper (that would surface as a confusing runtime error).
  const swift = readFileSync(join(__dirname, '..', 'native', 'macos', 'DesktopHelper.swift'), 'utf8')
  const table = (name: string) => {
    const body = swift.match(new RegExp(`let ${name}: \\[String: [A-Za-z]+\\] = \\[([\\s\\S]*?)\\n\\]`))?.[1]
    if (!body) throw new Error(`table ${name} not found in DesktopHelper.swift`)
    return new Set([...body.matchAll(/"((?:\\.|[^"\\])*)"\s*:/g)].map((m) => m[1]!.replace(/\\(.)/g, '$1')))
  }
  const swiftKeys = table('keyCodes')
  const swiftModifiers = table('modifierFlags')

  it('found the Swift tables', () => {
    expect(swiftKeys.size).toBeGreaterThan(60)
    expect(swiftModifiers.size).toBeGreaterThan(5)
  })

  it('every modifier is known to the helper', () => {
    for (const m of MODIFIER_KEYS) expect(swiftModifiers, m).toContain(m)
  })

  it('every named key and single-character key is known to the helper', () => {
    for (const k of [...NAMED_KEYS, ...SINGLE_CHAR_KEYS]) expect(swiftKeys, k).toContain(k)
  })
})

describe('describeAction', () => {
  it('produces short readable descriptions', () => {
    expect(describeAction(ok('click', { ...R, x: 5, y: 6 }))).toBe('click (5, 6)')
    expect(describeAction(ok('click', { ...R, x: 5, y: 6, button: 'right' }))).toBe('right click (5, 6)')
    expect(describeAction(ok('press_key', { ...R, keys: 'cmd+l' }))).toBe('press cmd+l')
    expect(describeAction(ok('scroll', { ...R, x: 1, y: 2, direction: 'down', amount: 3 }))).toBe('scroll down ×3 at (1, 2)')
    expect(describeAction(ok('finish', { success: false }))).toBe('finish (could not complete)')
  })

  it('truncates long typed text', () => {
    const d = describeAction(ok('type_text', { ...R, text: 'x'.repeat(100) }))
    expect(d.length).toBeLessThan(70)
    expect(d.endsWith('…"')).toBe(true)
  })
})
