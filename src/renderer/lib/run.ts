// Turns the stream of AgentEvents into what the UI shows for the current (or last) task.
// Pure functions only, so it can be tested without a browser.

import type { AgentState } from '../../shared/ipc'
import type { AgentEvent, AgentStatus, ConfirmationRequest, StepRecord, TaskRecord } from '../../shared/types'

export type Phase = Extract<AgentEvent, { type: 'thinking' }>['phase']

export interface Notice {
  id: number
  level: 'info' | 'warning'
  message: string
}

export interface RunView {
  status: AgentStatus
  /** The task being run, or the last one this session. */
  task?: TaskRecord
  /** Latest screenshot the model looked at (data URL). */
  screen?: string
  phase?: { phase: Phase; message?: string }
  pending?: ConfirmationRequest
  notices: Notice[]
}

const MAX_NOTICES = 3
const ACTIVE: ReadonlySet<AgentStatus> = new Set(['running', 'paused', 'awaiting_confirmation', 'stopping'])

/** True while a task is in progress (including paused or waiting for the user). */
export function isActive(status: AgentStatus): boolean {
  return ACTIVE.has(status)
}

export function initialRun(state?: AgentState): RunView {
  if (!state) return { status: 'idle', notices: [] }
  return {
    status: state.status,
    task: state.task,
    pending: state.status === 'awaiting_confirmation' ? state.pendingConfirmation : undefined,
    notices: []
  }
}

let nextNoticeId = 1

export function reduceRun(view: RunView, event: AgentEvent): RunView {
  switch (event.type) {
    case 'status': {
      const next: RunView = { ...view, status: event.status }
      if (event.status !== 'awaiting_confirmation') next.pending = undefined
      if (!isActive(event.status)) next.phase = undefined
      return next
    }
    case 'task': {
      const sameTask = view.task?.id === event.task.id
      return {
        ...view,
        task: event.task,
        screen: sameTask ? view.screen : undefined,
        phase: sameTask ? view.phase : undefined,
        pending: sameTask ? view.pending : undefined,
        notices: sameTask ? view.notices : view.notices.filter((n) => n.level === 'warning')
      }
    }
    case 'step': {
      if (!view.task || view.task.id !== event.taskId) return view
      return { ...view, task: { ...view.task, steps: upsertStep(view.task.steps, event.step) } }
    }
    case 'thinking':
      if (view.task && view.task.id !== event.taskId) return view
      return { ...view, phase: { phase: event.phase, message: event.message } }
    case 'screen':
      if (view.task && view.task.id !== event.taskId) return view
      return { ...view, screen: event.dataUrl }
    case 'confirm':
      if (view.task && view.task.id !== event.taskId) return view
      return { ...view, pending: event.request }
    case 'done':
      return { ...view, task: event.task, phase: undefined, pending: undefined }
    case 'notice':
      return {
        ...view,
        notices: [...view.notices, { id: nextNoticeId++, level: event.level, message: event.message }].slice(-MAX_NOTICES)
      }
  }
}

/** Removes one notice (the user closed it). */
export function dismissNotice(view: RunView, id: number): RunView {
  return { ...view, notices: view.notices.filter((n) => n.id !== id) }
}

function upsertStep(steps: StepRecord[], step: StepRecord): StepRecord[] {
  const at = steps.findIndex((s) => s.index === step.index)
  if (at === -1) return [...steps, step]
  const copy = steps.slice()
  copy[at] = step
  return copy
}
