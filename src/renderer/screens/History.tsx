// Saved tasks: a filterable list on the left, the chosen task's steps on the right.

import { useEffect, useState } from 'react'
import { PROVIDERS, type AgentStatus, type TaskRecord } from '../../shared/types'
import { useApp } from '../app/data'
import { formatCount, formatDuration, formatWhen, STATUS_LABELS, statusTone, taskDuration } from '../lib/format'
import { errorText } from '../lib/errors'
import { isActive } from '../lib/run'
import type { Route } from '../lib/setup'
import { Button, Callout, Card, Dot, PageHeader, Pill, Spinner, useAction } from '../ui/kit'
import { RetryIcon, TrashIcon } from '../ui/icons'
import { startTask } from './Home'
import { StepRow } from './Workspace'

type Filter = 'all' | 'completed' | 'failed' | 'stopped'
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'completed', label: 'Done' },
  { id: 'failed', label: 'Failed' },
  { id: 'stopped', label: 'Stopped' }
]

function matches(f: Filter, s: AgentStatus): boolean {
  return f === 'all' || f === s
}

export function HistoryScreen({ selected, go }: { selected?: string; go: (r: Route) => void }) {
  const { history, settings } = useApp()
  const [filter, setFilter] = useState<Filter>('all')
  const list = history.filter((t) => matches(filter, t.status))
  const current = selected ?? list[0]?.id

  if (history.length === 0) {
    return (
      <>
        <PageHeader title="History" />
        <Card className="px-6 py-10 text-center">
          <p className="font-medium">No saved tasks yet</p>
          <p className="mx-auto mt-1 max-w-[46ch] text-[13px] text-muted">
            {settings.history.enabled
              ? 'Finished tasks show up here with every step MoveClick took.'
              : 'Saving history is turned off. Turn it on in Settings, Privacy to keep finished tasks here.'}
          </p>
          <div className="mt-4 flex justify-center gap-2">
            <Button variant="primary" onClick={() => go({ name: 'home' })}>
              Run a task
            </Button>
            {!settings.history.enabled && <Button onClick={() => go({ name: 'settings', tab: 'privacy' })}>Open privacy settings</Button>}
          </div>
        </Card>
      </>
    )
  }

  return (
    <>
      <PageHeader title="History">Saved on this Mac only. {history.length === 1 ? '1 task' : `${history.length} tasks`}.</PageHeader>
      <div className="grid grid-cols-[300px_minmax(0,1fr)] items-start gap-5">
        <div>
          <div className="mb-3 flex gap-1" role="group" aria-label="Filter by result">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                aria-pressed={filter === f.id}
                onClick={() => setFilter(f.id)}
                className={`h-7 rounded-full px-3 text-[13px] font-medium ${filter === f.id ? 'bg-ink text-surface' : 'text-muted hover:bg-surface hover:text-ink'}`}
              >
                {f.label}
              </button>
            ))}
          </div>
          <Card>
            {list.length === 0 ? (
              <p className="px-4 py-6 text-[13px] text-muted">Nothing here.</p>
            ) : (
              <ul className="max-h-[calc(100vh-220px)] divide-y divide-line-soft overflow-y-auto">
                {list.map((t) => (
                  <li key={t.id}>
                    <button
                      type="button"
                      onClick={() => go({ name: 'history', id: t.id })}
                      aria-current={t.id === current ? 'true' : undefined}
                      className={`flex w-full gap-3 px-4 py-3 text-left ${t.id === current ? 'bg-pointer-soft/50' : 'hover:bg-sunken'}`}
                    >
                      <span className="pt-1.5">
                        <Dot tone={statusTone(t.status)} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 font-medium">{t.goal}</span>
                        <span className="mt-0.5 block text-[13px] text-muted">
                          {formatWhen(t.startedAt)}, {formatDuration(taskDuration(t, t.endedAt ?? t.startedAt))}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <p className="mt-3 px-1 text-xs text-muted">
            Keeps the last {settings.history.maxTasks} tasks.{' '}
            <button type="button" className="font-medium text-pointer hover:underline" onClick={() => go({ name: 'settings', tab: 'privacy' })}>
              Change
            </button>
          </p>
        </div>
        {current ? <TaskDetail key={current} id={current} go={go} /> : <div />}
      </div>
    </>
  )
}

function TaskDetail({ id, go }: { id: string; go: (r: Route) => void }) {
  const { run, refreshHistory } = useApp()
  const [task, setTask] = useState<TaskRecord | null | undefined>()
  const [loadError, setLoadError] = useState<string>()
  const again = useAction(() => startTask(task!.goal))
  const remove = useAction(async () => {
    await window.agent.deleteHistoryTask(id)
    await refreshHistory()
    go({ name: 'history' })
  })
  const [confirmDelete, setConfirmDelete] = useState(false)

  useEffect(() => {
    window.agent
      .getHistoryTask(id)
      .then(setTask)
      .catch((e: unknown) => setLoadError(errorText(e)))
  }, [id])

  if (loadError) return <Callout tone="danger" title="Couldn't open this task">{loadError}</Callout>
  if (task === undefined)
    return (
      <Card className="flex items-center gap-2 p-6 text-muted">
        <Spinner /> Loading
      </Card>
    )
  if (task === null) return <Callout tone="neutral">This task is no longer saved.</Callout>

  const provider = PROVIDERS.find((p) => p.id === task.provider)?.label ?? task.provider
  const tone = statusTone(task.status)
  const tokens = task.usage.inputTokens + task.usage.outputTokens

  return (
    <Card className="p-5">
      <div className="mb-1 flex items-center gap-2">
        <Pill tone={tone}>{STATUS_LABELS[task.status]}</Pill>
        <span className="text-[13px] text-muted">{new Date(task.startedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</span>
      </div>
      <h2 className="text-[18px] leading-snug font-semibold break-words">{task.goal}</h2>
      {task.summary && <p className="mt-2 text-ink/85">{task.summary}</p>}

      <dl className="mt-4 grid grid-cols-4 gap-4 border-y border-line-soft py-3 text-[13px]">
        <Meta label="Took" value={formatDuration(taskDuration(task, task.endedAt ?? task.startedAt))} />
        <Meta label="Steps" value={String(task.steps.length)} />
        <Meta label="Tokens" value={formatCount(tokens)} title={`${task.usage.inputTokens} in, ${task.usage.outputTokens} out, ${task.usage.requests} requests`} />
        <Meta label="Model" value={task.model} title={provider} />
      </dl>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button onClick={() => void again.run()} busy={again.busy} disabled={isActive(run.status)}>
          <RetryIcon className="size-4" /> Run again
        </Button>
        {confirmDelete ? (
          <>
            <span className="ml-auto text-[13px] text-muted">Delete this task and its screenshots?</span>
            <Button variant="danger" size="sm" onClick={() => void remove.run()} busy={remove.busy}>
              Delete
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(false)}>
              Keep
            </Button>
          </>
        ) : (
          <Button variant="ghost" className="ml-auto text-muted" onClick={() => setConfirmDelete(true)}>
            <TrashIcon className="size-4" /> Delete
          </Button>
        )}
      </div>
      {(again.error || remove.error) && (
        <div className="mt-3">
          <Callout tone="danger">{again.error ?? remove.error}</Callout>
        </div>
      )}

      <h3 className="mt-6 mb-3 font-semibold">What it did</h3>
      {task.steps.length === 0 ? (
        <p className="text-[13px] text-muted">No steps were recorded.</p>
      ) : (
        <ol>
          {task.steps.map((s, i) => (
            <StepRow key={s.index} step={s} last={i === task.steps.length - 1} thumbnail />
          ))}
        </ol>
      )}
    </Card>
  )
}

function Meta({ label, value, title }: { label: string; value: string; title?: string }) {
  return (
    <div className="min-w-0" title={title}>
      <dt className="text-muted">{label}</dt>
      <dd className="truncate font-medium tabular-nums">{value}</dd>
    </div>
  )
}
