// The live view of a task: what the model last saw, what it's doing now, every step so far, and
// the controls. After the task ends it shows the outcome until the user starts something new.

import { useEffect, useRef, useState } from 'react'
import type { ConfirmationRequest, StepRecord } from '../../shared/types'
import { useApp } from '../app/data'
import { capitalize, formatCount, formatDuration, OUTCOME_LABELS, outcomeTone, STATUS_LABELS, statusTone, taskDuration } from '../lib/format'
import { isActive, type Phase } from '../lib/run'
import type { Route } from '../lib/setup'
import { Button, Callout, Card, Dot, Pill, useAction } from '../ui/kit'
import { CloseIcon, PauseIcon, PlayIcon, RetryIcon, StopIcon } from '../ui/icons'
import { startTask } from './Home'

const PHASE_TEXT: Record<Phase, string> = {
  observing: 'Looking at the screen',
  planning: 'Deciding what to do next',
  acting: 'Acting',
  verifying: 'Checking the result'
}

export function Workspace({ go }: { go: (r: Route) => void }) {
  const { run, info, clearRun, dismissNotice } = useApp()
  const task = run.task!
  const active = isActive(run.status)
  const status = active ? run.status : task.status
  const now = useNow(active)
  const control = useAction(async (what: 'pause' | 'resume' | 'stop') => {
    await window.agent[what]()
  })
  const again = useAction(() => startTask(task.goal))

  return (
    <div className="pt-4">
      <header className="mb-5 flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <div className="mb-1.5 flex items-center gap-2 text-[13px] text-muted">
            <Pill tone={statusTone(status)}>
              <Dot tone={statusTone(status)} pulse={status === 'running'} />
              {STATUS_LABELS[status]}
            </Pill>
            <span className="tabular-nums">{formatDuration(taskDuration(task, now))}</span>
            <span aria-hidden>/</span>
            <span>
              {task.steps.length} {task.steps.length === 1 ? 'step' : 'steps'}
            </span>
          </div>
          <h1 className="text-[20px] leading-snug font-semibold tracking-[-0.01em] break-words">{task.goal}</h1>
        </div>
        <div className="flex shrink-0 gap-2 pt-1">
          {active ? (
            <>
              {run.status === 'paused' ? (
                <Button onClick={() => void control.run('resume')} busy={control.busy}>
                  <PlayIcon className="size-4" /> Resume
                </Button>
              ) : (
                <Button onClick={() => void control.run('pause')} disabled={run.status !== 'running'} busy={control.busy}>
                  <PauseIcon className="size-4" /> Pause
                </Button>
              )}
              <Button variant="danger" onClick={() => void control.run('stop')} disabled={run.status === 'stopping'}>
                <StopIcon className="size-4" /> Stop
              </Button>
            </>
          ) : (
            <>
              <Button onClick={() => void again.run()} busy={again.busy}>
                <RetryIcon className="size-4" /> Run again
              </Button>
              <Button variant="primary" onClick={clearRun}>
                New task
              </Button>
            </>
          )}
        </div>
      </header>

      <div className="mb-4 space-y-2 empty:hidden">
        {(control.error || again.error) && <Callout tone="danger">{control.error ?? again.error}</Callout>}
        {run.notices.map((n) => (
          <Callout
            key={n.id}
            tone={n.level === 'warning' ? 'confirm' : 'pointer'}
            action={
              <button type="button" aria-label="Dismiss" className="rounded p-0.5 hover:bg-black/5" onClick={() => dismissNotice(n.id)}>
                <CloseIcon className="size-4" />
              </button>
            }
          >
            {n.message}
          </Callout>
        ))}
        {run.pending && active && <ConfirmCard request={run.pending} />}
      </div>

      {!active && <Outcome go={go} />}

      <div className="grid grid-cols-[minmax(0,1.35fr)_minmax(300px,1fr)] items-start gap-5">
        <div>
          <Card className="overflow-hidden">
            <div className="relative aspect-[16/10] bg-sunken">
              {run.screen ? (
                <img src={run.screen} alt="What the model saw last" className="absolute inset-0 size-full object-contain" />
              ) : (
                <div className="absolute inset-0 grid place-items-center px-8 text-center text-[13px] text-muted">
                  {active ? 'The first screenshot appears here once MoveClick has looked at the screen.' : 'No screenshot from this task in this window.'}
                </div>
              )}
            </div>
            <div className="flex items-center gap-2 border-t border-line-soft px-4 py-2.5 text-[13px]" aria-live="polite">
              {active ? (
                <>
                  <Dot tone={statusTone(run.status)} pulse={run.status === 'running'} />
                  <span className="truncate">
                    {run.status === 'paused'
                      ? 'Paused. Nothing is clicked or typed until you resume.'
                      : run.status === 'awaiting_confirmation'
                        ? 'Waiting for your answer.'
                        : run.status === 'stopping'
                          ? 'Stopping after the current action.'
                          : run.phase
                            ? `${PHASE_TEXT[run.phase.phase]}${run.phase.message ? `: ${run.phase.message}` : ''}`
                            : 'Starting'}
                  </span>
                </>
              ) : (
                <span className="text-muted">Last screen the model looked at</span>
              )}
            </div>
          </Card>
          {active && (
            <p className="mt-3 text-[13px] text-muted">
              Moving the mouse yourself can confuse the agent. To stop at any time press <kbd className="font-sans font-medium text-ink">{info.emergencyStopLabel}</kbd>.
            </p>
          )}
        </div>

        <Timeline steps={task.steps} running={run.status === 'running'} />
      </div>
    </div>
  )
}

function ConfirmCard({ request }: { request: ConfirmationRequest }) {
  const answer = useAction((allow: boolean) => window.agent.confirm(request.id, allow))
  return (
    <div className="rounded-xl border border-confirm-strong/40 bg-confirm-soft p-4" role="alertdialog" aria-labelledby="confirm-title">
      <p id="confirm-title" className="font-semibold text-confirm">
        MoveClick wants to {request.detail}
      </p>
      <p className="mt-1 text-ink/85">{request.why}</p>
      {request.reason && <p className="mt-1 text-[13px] text-muted">Its reason: {request.reason}</p>}
      <div className="mt-3 flex gap-2">
        <Button variant="confirm" onClick={() => void answer.run(true)} busy={answer.busy}>
          Allow once
        </Button>
        <Button onClick={() => void answer.run(false)} disabled={answer.busy}>
          Don't allow
        </Button>
      </div>
      {answer.error && <p className="mt-2 text-[13px] text-danger">{answer.error}</p>}
    </div>
  )
}

function Outcome({ go }: { go: (r: Route) => void }) {
  const { run } = useApp()
  const task = run.task!
  const tone = statusTone(task.status)
  const title = task.status === 'completed' ? 'Task finished' : task.status === 'stopped' ? 'You stopped the task' : 'The task didn\'t finish'
  return (
    <div className="mb-5">
      <Callout tone={tone === 'neutral' ? 'neutral' : tone} title={title}>
        <p>{task.summary ?? (task.status === 'stopped' ? 'Stopped before it was done.' : '')}</p>
        <p className="mt-1.5 text-[13px] text-muted">
          {formatCount(task.usage.inputTokens + task.usage.outputTokens)} tokens in {task.usage.requests} model{' '}
          {task.usage.requests === 1 ? 'request' : 'requests'}, {task.model}.{' '}
          <button type="button" className="font-medium text-pointer hover:underline" onClick={() => go({ name: 'history', id: task.id })}>
            Open in history
          </button>
        </p>
      </Callout>
    </div>
  )
}

function Timeline({ steps, running }: { steps: StepRecord[]; running: boolean }) {
  const end = useRef<HTMLLIElement>(null)
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' })
  }, [steps.length])

  return (
    <Card className="flex max-h-[min(70vh,640px)] flex-col">
      <h2 className="border-b border-line-soft px-4 py-3 font-semibold">Steps</h2>
      {steps.length === 0 ? (
        <p className="px-4 py-6 text-[13px] text-muted">{running ? 'The first step shows up here.' : 'No steps were taken.'}</p>
      ) : (
        <ol className="overflow-y-auto px-4 py-3">
          {steps.map((s, i) => (
            <StepRow key={s.index} step={s} last={i === steps.length - 1} />
          ))}
          {running && (
            <li ref={end} className="relative flex gap-3 pt-1">
              <span className="relative z-[1] mt-1 grid size-[22px] shrink-0 place-items-center">
                <span className="pulse size-2.5 rounded-full bg-pointer" />
              </span>
              <span className="pt-1 text-[13px] text-muted">Working on the next step</span>
            </li>
          )}
          {!running && <li ref={end} />}
        </ol>
      )}
    </Card>
  )
}

export function StepRow({ step, last, thumbnail }: { step: StepRecord; last: boolean; thumbnail?: boolean }) {
  const tone = outcomeTone(step.outcome)
  const [big, setBig] = useState(false)
  return (
    <li className="relative flex gap-3 pb-4">
      {!last && <span aria-hidden className="absolute top-7 bottom-0 left-[10.5px] w-px bg-line" />}
      <span
        className={`relative z-[1] mt-0.5 grid size-[22px] shrink-0 place-items-center rounded-full text-[11px] font-semibold tabular-nums ${
          tone === 'ok' ? 'bg-pointer-soft text-pointer' : tone === 'confirm' ? 'bg-confirm-soft text-confirm' : 'bg-danger-soft text-danger'
        }`}
      >
        {step.index}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <p className="min-w-0 flex-1 font-medium break-words">{capitalize(step.detail)}</p>
          <span className="shrink-0 text-xs text-muted tabular-nums">{formatDuration(step.durationMs)}</span>
        </div>
        {step.reason && <p className="mt-0.5 text-[13px] text-muted break-words">{step.reason}</p>}
        {step.outcome !== 'ok' && (
          <p className={`mt-1 text-[13px] ${tone === 'confirm' ? 'text-confirm' : 'text-danger'}`}>
            {OUTCOME_LABELS[step.outcome]}
            {step.error ? `: ${step.error}` : ''}
          </p>
        )}
        {step.screenChanged === false && step.outcome === 'ok' && <p className="mt-1 text-xs text-muted">The screen didn't change after this.</p>}
        {thumbnail && step.thumbnail && (
          <button type="button" className="mt-2 block" onClick={() => setBig(!big)} aria-label={big ? 'Show smaller' : 'Show larger'}>
            <img src={step.thumbnail} alt={`Screen before step ${step.index}`} className={`rounded-md border border-line-soft ${big ? 'w-full' : 'w-40'}`} />
          </button>
        )}
      </div>
    </li>
  )
}

/** Re-renders once a second while `on`, for the elapsed time. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!on) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [on])
  return on ? now : Date.now()
}

