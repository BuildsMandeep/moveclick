// Overlay HUD: what the agent is doing, Pause/Stop, and confirmations.
// Minimal version; the styled HUD comes with the UI in Part 8.
import type { AgentEvent, AgentStatus, ConfirmationRequest } from '../shared/types'

const $ = (id: string): HTMLElement => document.getElementById(id)!
const LABELS: Record<AgentStatus, string> = {
  idle: 'Ready',
  running: 'Working…',
  paused: 'Paused',
  awaiting_confirmation: 'Needs your OK',
  stopping: 'Stopping…',
  completed: 'Done',
  failed: 'Failed',
  stopped: 'Stopped'
}
let status: AgentStatus = 'idle'
let pending: ConfirmationRequest | null = null

function render(): void {
  $('status').textContent = LABELS[status]
  $('pause').textContent = status === 'paused' ? 'Resume' : 'Pause'
  $('confirm').style.display = pending ? 'block' : 'none'
  if (pending) $('why').textContent = `${pending.detail} — ${pending.why}`
}

function onEvent(e: AgentEvent): void {
  if (e.type === 'status') {
    status = e.status
    if (status !== 'awaiting_confirmation') pending = null
  } else if (e.type === 'confirm') pending = e.request
  else if (e.type === 'thinking') $('detail').textContent = e.message ?? e.phase
  else if (e.type === 'step') $('detail').textContent = e.step.detail
  else if (e.type === 'notice') $('hint').textContent = e.message
  render()
}

window.agent.onEvent(onEvent)
void window.agent.state().then((s) => {
  status = s.status
  pending = s.pendingConfirmation ?? null
  render()
})
$('hint').textContent = 'Emergency stop: ⌘⇧Esc'
$('pause').addEventListener('click', () => void (status === 'paused' ? window.agent.resume() : window.agent.pause()))
$('stop').addEventListener('click', () => void window.agent.stop())
$('allow').addEventListener('click', () => pending && void window.agent.confirm(pending.id, true))
$('deny').addEventListener('click', () => pending && void window.agent.confirm(pending.id, false))
