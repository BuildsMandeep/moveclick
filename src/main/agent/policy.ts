// Local safety rules: which actions need the user's explicit approval before they run.
// The model is asked to flag sensitive actions itself, but model compliance is not a guarantee,
// so these rules apply regardless of what the model says. They are conservative, not complete.

import type { AgentAction } from '../../shared/actions'

const MESSAGING_APPS = ['mail', 'outlook', 'messages', 'slack', 'whatsapp', 'telegram', 'discord', 'teams', 'signal', 'skype', 'zoom', 'wechat', 'line', 'messenger']
const TERMINAL_APPS = ['terminal', 'iterm', 'iterm2', 'warp', 'alacritty', 'kitty', 'hyper', 'wezterm', 'ghostty', 'tabby', 'powershell', 'command prompt', 'windows terminal']

/** Whole-word match, so "Microsoft Outlook" and "iTerm2" match but "Timeline" does not match "line". */
function appIs(front: string | undefined, list: string[]): boolean {
  if (!front) return false
  return list.some((a) => new RegExp(`(^|[^a-z0-9])${a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`, 'i').test(front))
}

function combo(keys: string[]): string {
  const norm = keys.map((k) => ({ command: 'cmd', meta: 'cmd', super: 'cmd', control: 'ctrl', option: 'alt', opt: 'alt', enter: 'return', delete: 'backspace' })[k] ?? k)
  const mods = ['cmd', 'ctrl', 'alt', 'shift', 'fn'].filter((m) => norm.includes(m))
  const main = norm.filter((k) => !['cmd', 'ctrl', 'alt', 'shift', 'fn'].includes(k))
  return [...mods, ...main].join('+')
}

const RISKY_COMBOS: Record<string, string> = {
  'cmd+backspace': 'This shortcut moves the selected files to the Trash (or deletes text/items).',
  'cmd+alt+backspace': 'This shortcut deletes the selected files immediately.',
  'cmd+shift+backspace': 'This shortcut empties the Trash.',
  'cmd+alt+shift+backspace': 'This shortcut empties the Trash without asking.',
  'cmd+q': 'This quits the application; unsaved work may be lost.',
  'cmd+alt+escape': 'This opens Force Quit.',
  'ctrl+cmd+q': 'This locks the screen.',
  'cmd+return': 'This shortcut often sends a message or submits a form.',
  'ctrl+return': 'This shortcut often sends a message or submits a form.',
  'cmd+shift+d': 'In Mail this sends the message.'
}

export interface PolicyContext {
  frontApp?: string
}

/** Returns why the user must approve this action, or null if it may run. */
export function confirmationReason(a: AgentAction, ctx: PolicyContext): string | null {
  if (a.sensitive) {
    return 'The agent marked this action as sensitive (it may send, submit, purchase, delete or change account settings).'
  }
  const inTerminal = appIs(ctx.frontApp, TERMINAL_APPS)
  const inMessaging = appIs(ctx.frontApp, MESSAGING_APPS)

  if (a.type === 'press_key') {
    const c = combo(a.keys)
    if (RISKY_COMBOS[c]) return RISKY_COMBOS[c]!
    if (c === 'return' && inTerminal) return `Pressing Return in ${ctx.frontApp} runs the typed command.`
    if (c === 'return' && inMessaging) return `Pressing Return in ${ctx.frontApp} may send a message.`
  }
  if (a.type === 'type_text' && /[\r\n]/.test(a.text)) {
    if (inTerminal) return `This text contains a newline, which runs a command in ${ctx.frontApp}.`
    if (inMessaging) return `This text contains a newline, which may send a message in ${ctx.frontApp}.`
  }
  if (a.type === 'launch_application' && appIs(a.name, TERMINAL_APPS)) {
    return `Opening ${a.name} gives the agent access to a command line.`
  }
  return null
}
