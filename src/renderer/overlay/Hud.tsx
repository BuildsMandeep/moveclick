// The floating panel shown on top of every app while a task runs: what the agent is doing,
// Pause/Resume, Stop, and the Allow / Don't allow question for sensitive actions.
// Its window never takes keyboard focus, so clicking here doesn't disturb the app being driven.

import { useEffect, useReducer, useState, type ReactNode } from 'react'
import { errorText } from '../lib/errors'
import { capitalize, STATUS_LABELS } from '../lib/format'
import { initialRun, isActive, reduceRun, type Phase, type RunView } from '../lib/run'
import { PauseIcon, PlayIcon, PointerMark, StopIcon } from '../ui/icons'

const PHASE_TEXT: Record<Phase, string> = {
  observing: 'Looking at the screen',
  planning: 'Deciding what to do',
  acting: 'Acting',
  verifying: 'Checking the result'
}

type Action = { kind: 'event'; event: Parameters<typeof reduceRun>[1] } | { kind: 'reset'; view: RunView }

export function Hud() {
  const [run, dispatch] = useReducer((v: RunView, a: Action) => (a.kind === 'reset' ? a.view : reduceRun(v, a.event)), undefined, () => initialRun())
  const [stopLabel, setStopLabel] = useState('')
  const [error, setError] = useState<string>()

  useEffect(() => {
    const off = window.agent.onEvent((event) => dispatch({ kind: 'event', event }))
    void window.agent.state().then((s) => dispatch({ kind: 'reset', view: initialRun(s) }))
    void window.agent.appInfo().then((i) => setStopLabel(i.emergencyStopLabel))
    return off
  }, [])

  const act = (p: Promise<unknown>): void => {
    setError(undefined)
    p.catch((e: unknown) => setError(errorText(e)))
  }

  const lastStep = run.task?.steps.at(-1)
  const detail =
    run.status === 'awaiting_confirmation'
      ? 'Waiting for your answer.'
      : run.status === 'paused'
      ? 'Nothing is clicked or typed until you resume.'
      : run.status === 'stopping'
        ? 'Finishing the current action.'
        : run.phase?.phase === 'acting' && run.phase.message
          ? capitalize(run.phase.message)
          : run.phase
            ? PHASE_TEXT[run.phase.phase]
            : lastStep
              ? capitalize(lastStep.detail)
              : 'Starting'
  // The step being worked on: one past the last finished step until the task ends.
  const stepNumber = run.task ? run.task.steps.length + (isActive(run.status) && run.status !== 'stopping' ? 1 : 0) : 0
  const warning = run.notices.filter((n) => n.level === 'warning').at(-1)
  const tone = run.status === 'paused' || run.status === 'awaiting_confirmation' ? 'bg-[#f0b43c]' : 'bg-[#6e9bff]'

  return (
    <div className="m-1.5 rounded-2xl border border-white/10 bg-[#121b2c]/95 p-3 text-white shadow-[0_8px_28px_rgb(0_0_0/0.35)]" data-chrome>
      <div className="flex items-center gap-3">
        <span className={`relative grid size-8 shrink-0 place-items-center rounded-lg text-[#0c1424] ${tone}`}>
          <PointerMark className="size-4" />
          {run.status === 'running' && <span className="pulse absolute inset-0 rounded-lg" />}
        </span>
        <div className="min-w-0 flex-1" aria-live="polite">
          <p className="text-[13px] leading-tight font-semibold">
            {STATUS_LABELS[run.status]}
            {run.task && <span className="font-normal text-white/55"> / step {stepNumber}</span>}
          </p>
          <p className="truncate text-[12.5px] leading-snug text-white/75" title={detail}>
            {detail}
          </p>
        </div>
        {run.status === 'paused' ? (
          <HudButton label="Resume" onClick={() => act(window.agent.resume())}>
            <PlayIcon className="size-4" />
          </HudButton>
        ) : (
          <HudButton label="Pause" onClick={() => act(window.agent.pause())} disabled={run.status !== 'running'}>
            <PauseIcon className="size-4" />
          </HudButton>
        )}
        <HudButton label="Stop" danger onClick={() => act(window.agent.stop())} disabled={run.status === 'stopping'}>
          <StopIcon className="size-4" />
        </HudButton>
      </div>

      {run.pending && run.status === 'awaiting_confirmation' ? (
        <div className="mt-3 border-t border-white/10 pt-3" role="alertdialog" aria-label="Allow this action?">
          <p className="line-clamp-2 text-[13px] leading-snug font-semibold text-[#f0b43c]">Allow: {run.pending.detail}?</p>
          <p className="mt-0.5 line-clamp-3 text-[12.5px] leading-snug text-white/75">{run.pending.why}</p>
          <div className="mt-2.5 flex gap-2">
            <button
              type="button"
              className="h-8 flex-1 rounded-lg bg-[#f0b43c] text-[13px] font-semibold text-[#2a1d00] hover:brightness-110"
              onClick={() => act(window.agent.confirm(run.pending!.id, true))}
            >
              Allow once
            </button>
            <button
              type="button"
              className="h-8 flex-1 rounded-lg bg-white/12 text-[13px] font-semibold hover:bg-white/20"
              onClick={() => act(window.agent.confirm(run.pending!.id, false))}
            >
              Don't allow
            </button>
          </div>
        </div>
      ) : (
        <p className="mt-2 truncate text-[11.5px] text-white/50">
          {error ?? warning?.message ?? (stopLabel ? `Emergency stop: ${stopLabel}` : '')}
        </p>
      )}
    </div>
  )
}

function HudButton({ label, onClick, disabled, danger, children }: { label: string; onClick: () => void; disabled?: boolean; danger?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className={`grid size-8 shrink-0 place-items-center rounded-lg transition-colors disabled:opacity-40 ${
        danger ? 'bg-[#e5484d] text-white hover:bg-[#f05a5f]' : 'bg-white/12 text-white hover:bg-white/20'
      }`}
    >
      {children}
    </button>
  )
}
