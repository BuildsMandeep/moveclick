// Temporary development shell (replaced by the React UI in Part 8).
import type { AgentEvent } from '../shared/types'

const $ = (id: string): HTMLElement => document.getElementById(id)!
const lines: string[] = []

async function refresh(): Promise<void> {
  const [info, perms, keys, settings, state] = await Promise.all([
    window.agent.appInfo(),
    window.agent.permissions(),
    window.agent.keyStatus(),
    window.agent.getSettings(),
    window.agent.state()
  ])
  const p = settings.providers[settings.activeProvider]
  $('status').textContent = JSON.stringify(
    { app: info, permissions: perms, keys, provider: settings.activeProvider, model: p.visionModel ?? '(none)', agent: state.status },
    null,
    2
  )
}

function log(e: AgentEvent): void {
  if (e.type === 'screen') {
    ;($('screen') as HTMLImageElement).src = e.dataUrl
    return
  }
  const text =
    e.type === 'step' ? `step ${e.step.index}: ${e.step.detail} → ${e.step.outcome}${e.step.error ? ` (${e.step.error})` : ''}`
    : e.type === 'done' ? `done: ${e.task.status} — ${e.task.summary ?? ''}`
    : e.type === 'status' ? `status: ${e.status}`
    : e.type === 'thinking' ? `${e.phase}${e.message ? `: ${e.message}` : ''}`
    : e.type === 'confirm' ? `asks to confirm: ${e.request.detail} (${e.request.why})`
    : e.type === 'notice' ? `${e.level}: ${e.message}`
    : `task ${e.task.id}`
  lines.unshift(text)
  $('log').textContent = lines.slice(0, 200).join('\n')
  if (e.type === 'done' || e.type === 'status') void refresh()
}

window.agent.onEvent(log)
$('run').addEventListener('submit', (ev) => {
  ev.preventDefault()
  $('error').textContent = ''
  window.agent.start(($('goal') as HTMLInputElement).value).catch((err: Error) => ($('error').textContent = err.message))
})
$('stop').addEventListener('click', () => void window.agent.stop())
void refresh().catch((err: Error) => ($('status').textContent = err.message))
