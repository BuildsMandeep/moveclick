// Small formatting helpers for the UI. Pure, so they are unit-tested.

import type { AgentStatus, StepOutcome, TaskSummary, Usage } from '../../shared/types'

export const STATUS_LABELS: Record<AgentStatus, string> = {
  idle: 'Ready',
  running: 'Working',
  paused: 'Paused',
  awaiting_confirmation: 'Needs your OK',
  stopping: 'Stopping',
  completed: 'Done',
  failed: 'Failed',
  stopped: 'Stopped'
}

export const OUTCOME_LABELS: Record<StepOutcome, string> = {
  ok: 'Done',
  error: 'Failed',
  rejected: 'Not allowed',
  denied: 'You said no'
}

export type Tone = 'neutral' | 'pointer' | 'confirm' | 'ok' | 'danger'

export function statusTone(status: AgentStatus): Tone {
  switch (status) {
    case 'running':
    case 'stopping':
      return 'pointer'
    case 'paused':
    case 'awaiting_confirmation':
      return 'confirm'
    case 'completed':
      return 'ok'
    case 'failed':
      return 'danger'
    default:
      return 'neutral'
  }
}

export function outcomeTone(outcome: StepOutcome): Tone {
  return outcome === 'ok' ? 'ok' : outcome === 'denied' ? 'confirm' : 'danger'
}

/** "850 ms", "12 s", "3 min 05 s", "1 h 02 min". */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '—'
  if (ms < 1000) return `${Math.round(ms)} ms`
  const s = Math.floor(ms / 1000)
  if (s < 60) return `${s} s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} min ${String(s % 60).padStart(2, '0')} s`
  const h = Math.floor(m / 60)
  return `${h} h ${String(m % 60).padStart(2, '0')} min`
}

/** "just now", "5 min ago", "3 h ago", "Yesterday", then a short date. */
export function formatWhen(ts: number, now: number = Date.now()): string {
  const diff = now - ts
  if (diff < 45_000) return 'just now'
  if (diff < 3_600_000) return `${Math.max(1, Math.round(diff / 60_000))} min ago`
  const then = new Date(ts)
  const today = new Date(now)
  const sameDay = then.toDateString() === today.toDateString()
  if (sameDay) return `${Math.round(diff / 3_600_000)} h ago`
  const yesterday = new Date(now)
  yesterday.setDate(today.getDate() - 1)
  if (then.toDateString() === yesterday.toDateString()) return 'Yesterday'
  const sameYear = then.getFullYear() === today.getFullYear()
  return then.toLocaleDateString(undefined, sameYear ? { month: 'short', day: 'numeric' } : { year: 'numeric', month: 'short', day: 'numeric' })
}

/** 950 → "950", 12_400 → "12.4k", 3_200_000 → "3.2M". */
export function formatCount(n: number): string {
  if (n < 1000) return String(n)
  if (n < 1_000_000) return `${trim(n / 1000)}k`
  return `${trim(n / 1_000_000)}M`
}

function trim(x: number): string {
  return (x >= 100 ? Math.round(x).toString() : x.toFixed(1)).replace(/\.0$/, '')
}

/** First letter upper-case: step details are written lower-case ("click (10, 20)"). */
export function capitalize(s: string): string {
  return s ? s[0]!.toUpperCase() + s.slice(1) : s
}

export function taskDuration(t: { startedAt: number; endedAt?: number }, now: number = Date.now()): number {
  return (t.endedAt ?? now) - t.startedAt
}

export interface UsageStats {
  tasks: number
  completed: number
  failed: number
  usage: Usage
}

/** Totals over tasks that started within the last `days` days. */
export function usageSince(tasks: TaskSummary[], days: number, now: number = Date.now()): UsageStats {
  const from = now - days * 86_400_000
  const out: UsageStats = { tasks: 0, completed: 0, failed: 0, usage: { inputTokens: 0, outputTokens: 0, requests: 0 } }
  for (const t of tasks) {
    if (t.startedAt < from) continue
    out.tasks++
    if (t.status === 'completed') out.completed++
    if (t.status === 'failed') out.failed++
    out.usage.inputTokens += t.usage.inputTokens
    out.usage.outputTokens += t.usage.outputTokens
    out.usage.requests += t.usage.requests
  }
  return out
}
