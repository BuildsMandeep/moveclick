// Tool definitions offered to the model, one per action. Provider adapters translate these
// into Anthropic / OpenAI tool formats. Arguments are validated by shared/actions.ts.

import { MAX_SCROLL_AMOUNT, MAX_TYPE_LENGTH, MAX_WAIT_SECONDS } from '../../shared/actions'
import type { JsonSchemaObject, ToolSpec } from '../providers/types'

const reason = {
  type: 'string',
  description: 'One short sentence: what you expect this action to do and why it moves the task forward.'
}
const sensitive = {
  type: 'boolean',
  description:
    'Set true if this action sends a message or email, submits a form, makes a purchase or payment, deletes data, ' +
    'or changes account/security settings. The user will be asked to confirm before it runs.'
}
const notes = {
  type: 'string',
  description:
    'Your running notes for the next steps: the remaining plan, facts you found, progress so far. ' +
    'You only see the latest screenshot each step, so write down anything you will need later. ' +
    'Omit to keep the previous notes unchanged.'
}
const x = { type: 'integer', description: 'X pixel in the screenshot (0 = left edge).' }
const y = { type: 'integer', description: 'Y pixel in the screenshot (0 = top edge).' }

function schema(props: Record<string, unknown>, required: string[]): JsonSchemaObject {
  return {
    type: 'object',
    properties: { ...props, reason, sensitive, notes },
    required: [...required, 'reason'],
    additionalProperties: false
  }
}

export const AGENT_TOOLS: ToolSpec[] = [
  {
    name: 'click',
    description: 'Move the mouse to a point in the screenshot and click once. Aim at the center of the target element.',
    parameters: schema({ x, y, button: { type: 'string', enum: ['left', 'right', 'middle'], description: 'Default left.' } }, ['x', 'y'])
  },
  {
    name: 'double_click',
    description: 'Double-click at a point, e.g. to open a file or select a word.',
    parameters: schema({ x, y }, ['x', 'y'])
  },
  {
    name: 'move_mouse',
    description: 'Move the mouse without clicking, e.g. to reveal a hover menu or tooltip.',
    parameters: schema({ x, y }, ['x', 'y'])
  },
  {
    name: 'drag',
    description: 'Press the left button at the start point, move to the end point, release. For sliders, selections, moving items.',
    parameters: schema({ start_x: x, start_y: y, end_x: x, end_y: y }, ['start_x', 'start_y', 'end_x', 'end_y'])
  },
  {
    name: 'scroll',
    description: 'Scroll the area under a point. Point at the content you want to scroll (not the window border).',
    parameters: schema(
      {
        x,
        y,
        direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] },
        amount: { type: 'integer', minimum: 1, maximum: MAX_SCROLL_AMOUNT, description: 'Lines to scroll. Default 5.' }
      },
      ['x', 'y', 'direction']
    )
  },
  {
    name: 'type_text',
    description:
      'Type text into the focused field, exactly as given. Click the field first if it is not focused. ' +
      '"\\n" presses Return. Does not press Return at the end unless you include "\\n".',
    parameters: schema({ text: { type: 'string', maxLength: MAX_TYPE_LENGTH } }, ['text'])
  },
  {
    name: 'press_key',
    description:
      'Press a key or shortcut, e.g. "return", "escape", "tab", "cmd+l", "cmd+shift+t", "down". ' +
      'Modifiers: cmd, ctrl, alt (option), shift, fn. Exactly one non-modifier key per call.',
    parameters: schema({ keys: { type: 'string' } }, ['keys'])
  },
  {
    name: 'launch_application',
    description: 'Open (or bring forward) an installed application by its name, e.g. "Safari", "Google Chrome", "TextEdit".',
    parameters: schema({ name: { type: 'string' } }, ['name'])
  },
  {
    name: 'switch_application',
    description: 'Bring an already running application to the front by its name.',
    parameters: schema({ name: { type: 'string' } }, ['name'])
  },
  {
    name: 'wait',
    description: 'Wait for something to load or finish when the screen is still changing.',
    parameters: schema({ seconds: { type: 'number', exclusiveMinimum: 0, maximum: MAX_WAIT_SECONDS } }, ['seconds'])
  },
  {
    name: 'finish',
    description:
      'End the task. Use success=true only after you have SEEN on screen that the goal is done. ' +
      'Use success=false if it cannot be done, or if a login, CAPTCHA, payment detail or other human-only step is needed.',
    parameters: {
      type: 'object',
      properties: {
        success: { type: 'boolean' },
        summary: { type: 'string', description: 'What was done (or why not), for the user.' },
        reason
      },
      required: ['success', 'summary'],
      additionalProperties: false
    }
  }
]
