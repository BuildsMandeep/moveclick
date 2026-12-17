// Structured action schema + validation. The model can only produce these actions, and every
// one of them is validated here before anything touches the desktop.

export type MouseButton = 'left' | 'right' | 'middle'
export type ScrollDirection = 'up' | 'down' | 'left' | 'right'

interface Common {
  /** Why the model chose this action (shown to the user, kept in the log). */
  reason: string
  /** Model-declared: this action sends, submits, purchases, deletes or pays. */
  sensitive: boolean
  /** Updated running notes / plan (agent memory between stateless steps). */
  notes?: string
}

/** Coordinates in this union are SCREENSHOT pixels, not screen points. */
export type AgentAction = Common &
  (
    | { type: 'click'; x: number; y: number; button: MouseButton }
    | { type: 'double_click'; x: number; y: number }
    | { type: 'move_mouse'; x: number; y: number }
    | { type: 'drag'; startX: number; startY: number; endX: number; endY: number }
    | { type: 'scroll'; x: number; y: number; direction: ScrollDirection; amount: number }
    | { type: 'type_text'; text: string }
    | { type: 'press_key'; keys: string[] }
    | { type: 'launch_application'; name: string }
    | { type: 'switch_application'; name: string }
    | { type: 'wait'; seconds: number }
    | { type: 'finish'; success: boolean; summary: string }
  )

export const ACTION_NAMES = [
  'click',
  'double_click',
  'move_mouse',
  'drag',
  'scroll',
  'type_text',
  'press_key',
  'launch_application',
  'switch_application',
  'wait',
  'finish'
] as const
export type ActionName = (typeof ACTION_NAMES)[number]

export const MODIFIER_KEYS = ['cmd', 'command', 'meta', 'super', 'ctrl', 'control', 'alt', 'option', 'opt', 'shift', 'fn'] as const

export const NAMED_KEYS = [
  'return', 'enter', 'tab', 'space', 'backspace', 'delete', 'escape', 'esc', 'forwarddelete',
  'home', 'end', 'pageup', 'pagedown', 'left', 'right', 'up', 'down',
  'f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8', 'f9', 'f10', 'f11', 'f12'
] as const

export const SINGLE_CHAR_KEYS = 'abcdefghijklmnopqrstuvwxyz0123456789-=[];\',./`\\'

const KEY_ALIASES: Record<string, string> = {
  ctl: 'ctrl', cmdorctrl: 'cmd', win: 'cmd', windows: 'cmd', '⌘': 'cmd', '⌥': 'alt', '⇧': 'shift',
  arrowleft: 'left', arrowright: 'right', arrowup: 'up', arrowdown: 'down',
  esc: 'escape', del: 'delete', page_up: 'pageup', page_down: 'pagedown', pgup: 'pageup', pgdn: 'pagedown',
  plus: '=', minus: '-', comma: ',', period: '.', slash: '/'
}

export const MAX_TYPE_LENGTH = 2000
export const MAX_WAIT_SECONDS = 10
export const MAX_SCROLL_AMOUNT = 25

export interface ValidationContext {
  imageWidth: number
  imageHeight: number
}

export type ValidationResult = { ok: true; action: AgentAction } | { ok: false; error: string }

/** Parse "cmd+shift+t" or ["cmd","shift","t"] into a normalized key list. */
export function parseKeyCombo(input: unknown): { ok: true; keys: string[] } | { ok: false; error: string } {
  let parts: string[]
  if (typeof input === 'string') {
    const trimmed = input.trim().toLowerCase()
    if (!trimmed) return { ok: false, error: 'keys is empty' }
    // "+" as the key itself: "cmd++" → ["cmd", "="] is ambiguous; require "plus".
    parts = trimmed.split(/\s*\+\s*/).filter(Boolean)
  } else if (Array.isArray(input) && input.every((k) => typeof k === 'string')) {
    parts = (input as string[]).map((k) => k.trim().toLowerCase()).filter(Boolean)
  } else {
    return { ok: false, error: 'keys must be a string like "cmd+l"' }
  }
  if (parts.length === 0 || parts.length > 5) return { ok: false, error: 'keys must contain 1-5 keys' }
  const keys = parts.map((p) => KEY_ALIASES[p] ?? p)
  let main = 0
  for (const k of keys) {
    if ((MODIFIER_KEYS as readonly string[]).includes(k)) continue
    if ((NAMED_KEYS as readonly string[]).includes(k) || (k.length === 1 && SINGLE_CHAR_KEYS.includes(k))) {
      main++
      continue
    }
    return { ok: false, error: `unknown key "${k}"` }
  }
  if (main > 1) return { ok: false, error: 'only one non-modifier key per combination; use several press_key steps' }
  if (main === 0) return { ok: false, error: 'a key combination needs one non-modifier key' }
  return { ok: true, keys }
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function coord(input: Record<string, unknown>, key: string, max: number): number | string {
  const v = input[key]
  if (typeof v !== 'number' || !Number.isFinite(v)) return `${key} must be a number`
  // Round first: 1279.6 on a 1280-wide image must not become 1280.
  const r = Math.round(v)
  if (r < 0 || r >= max) return `${key}=${v} is outside the screenshot (0-${max - 1})`
  return r
}

/**
 * Same rule as the native helper: letters/digits plus a few punctuation marks, no paths,
 * no leading "-" (could be read as a flag).
 */
export const APP_NAME_PATTERN = /^[\p{L}\p{M}\p{N} .\-_&+()']{1,100}$/u
export function isValidAppName(name: string): boolean {
  return APP_NAME_PATTERN.test(name) && !name.startsWith('-')
}

/**
 * Validate a raw tool call from a model. `name` is the tool name, `input` its arguments.
 * Returns a fully typed action or a human-readable error that is fed back to the model.
 */
export function validateAction(name: string, input: unknown, ctx: ValidationContext): ValidationResult {
  if (!(ACTION_NAMES as readonly string[]).includes(name)) {
    return { ok: false, error: `unknown action "${name}"` }
  }
  if (!isObj(input)) return { ok: false, error: 'arguments must be an object' }

  const reason = typeof input.reason === 'string' ? input.reason.trim().slice(0, 500) : ''
  if (!reason && name !== 'finish') return { ok: false, error: 'reason is required' }
  const sensitive = input.sensitive === true
  const notes = typeof input.notes === 'string' ? input.notes.slice(0, 2000) : undefined
  const common = { reason, sensitive, notes }

  const xy = () => {
    const x = coord(input, 'x', ctx.imageWidth)
    const y = coord(input, 'y', ctx.imageHeight)
    if (typeof x === 'string') return x
    if (typeof y === 'string') return y
    return { x, y }
  }

  switch (name as ActionName) {
    case 'click': {
      const p = xy()
      if (typeof p === 'string') return { ok: false, error: p }
      const button = input.button ?? 'left'
      if (button !== 'left' && button !== 'right' && button !== 'middle') {
        return { ok: false, error: 'button must be left, right or middle' }
      }
      return { ok: true, action: { ...common, type: 'click', ...p, button } }
    }
    case 'double_click':
    case 'move_mouse': {
      const p = xy()
      if (typeof p === 'string') return { ok: false, error: p }
      return { ok: true, action: { ...common, type: name as 'double_click' | 'move_mouse', ...p } }
    }
    case 'drag': {
      const sx = coord(input, 'start_x', ctx.imageWidth)
      const sy = coord(input, 'start_y', ctx.imageHeight)
      const ex = coord(input, 'end_x', ctx.imageWidth)
      const ey = coord(input, 'end_y', ctx.imageHeight)
      for (const v of [sx, sy, ex, ey]) if (typeof v === 'string') return { ok: false, error: v }
      return {
        ok: true,
        action: { ...common, type: 'drag', startX: sx as number, startY: sy as number, endX: ex as number, endY: ey as number }
      }
    }
    case 'scroll': {
      const p = xy()
      if (typeof p === 'string') return { ok: false, error: p }
      const direction = input.direction
      if (direction !== 'up' && direction !== 'down' && direction !== 'left' && direction !== 'right') {
        return { ok: false, error: 'direction must be up, down, left or right' }
      }
      const amount = input.amount === undefined ? 5 : input.amount
      if (typeof amount !== 'number' || !Number.isInteger(amount) || amount < 1 || amount > MAX_SCROLL_AMOUNT) {
        return { ok: false, error: `amount must be an integer 1-${MAX_SCROLL_AMOUNT}` }
      }
      return { ok: true, action: { ...common, type: 'scroll', ...p, direction, amount } }
    }
    case 'type_text': {
      const text = input.text
      if (typeof text !== 'string' || text.length === 0) return { ok: false, error: 'text must be a non-empty string' }
      if (text.length > MAX_TYPE_LENGTH) return { ok: false, error: `text is longer than ${MAX_TYPE_LENGTH} characters; split it` }
      return { ok: true, action: { ...common, type: 'type_text', text } }
    }
    case 'press_key': {
      const parsed = parseKeyCombo(input.keys)
      if (!parsed.ok) return { ok: false, error: parsed.error }
      return { ok: true, action: { ...common, type: 'press_key', keys: parsed.keys } }
    }
    case 'launch_application':
    case 'switch_application': {
      const appName = typeof input.name === 'string' ? input.name.trim() : ''
      if (!isValidAppName(appName)) {
        return { ok: false, error: 'name must be a plain application name like "Safari"' }
      }
      return { ok: true, action: { ...common, type: name as 'launch_application' | 'switch_application', name: appName } }
    }
    case 'wait': {
      const seconds = input.seconds === undefined ? 1 : input.seconds
      if (typeof seconds !== 'number' || !(seconds > 0) || seconds > MAX_WAIT_SECONDS) {
        return { ok: false, error: `seconds must be between 0 and ${MAX_WAIT_SECONDS}` }
      }
      return { ok: true, action: { ...common, type: 'wait', seconds } }
    }
    case 'finish': {
      const summary = typeof input.summary === 'string' ? input.summary.trim().slice(0, 4000) : ''
      if (typeof input.success !== 'boolean') return { ok: false, error: 'success must be true or false' }
      const fallback = input.success ? 'Task completed.' : 'Could not complete the task.'
      return { ok: true, action: { ...common, type: 'finish', success: input.success, summary: summary || reason || fallback } }
    }
  }
}

/** Short human-readable description used in logs and the UI. */
export function describeAction(a: AgentAction): string {
  switch (a.type) {
    case 'click':
      return `${a.button === 'left' ? '' : a.button + ' '}click (${a.x}, ${a.y})`
    case 'double_click':
      return `double click (${a.x}, ${a.y})`
    case 'move_mouse':
      return `move mouse (${a.x}, ${a.y})`
    case 'drag':
      return `drag (${a.startX}, ${a.startY}) → (${a.endX}, ${a.endY})`
    case 'scroll':
      return `scroll ${a.direction} ×${a.amount} at (${a.x}, ${a.y})`
    case 'type_text':
      return `type "${a.text.length > 60 ? a.text.slice(0, 57) + '…' : a.text}"`
    case 'press_key':
      return `press ${a.keys.join('+')}`
    case 'launch_application':
      return `launch ${a.name}`
    case 'switch_application':
      return `switch to ${a.name}`
    case 'wait':
      return `wait ${a.seconds}s`
    case 'finish':
      return a.success ? 'finish (success)' : 'finish (could not complete)'
  }
}
