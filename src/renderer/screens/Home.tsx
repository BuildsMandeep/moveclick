// Home: ask for a task, see what's missing before the first run, recent tasks and this week's usage.
// While a task runs (or after it ends, until dismissed) Home shows the live workspace instead.

import { useRef, useState } from 'react'
import { PROVIDERS } from '../../shared/types'
import { useApp } from '../app/data'
import { formatCount, formatDuration, formatWhen, STATUS_LABELS, statusTone, taskDuration, usageSince } from '../lib/format'
import { errorCode, errorText } from '../lib/errors'
import { fixForError, setupItems, type Route } from '../lib/setup'
import { Button, Callout, Card, Dot } from '../ui/kit'
import { ArrowUpIcon, CheckIcon } from '../ui/icons'
import { Workspace } from './Workspace'

const MAX_GOAL = 2000
const EXAMPLES = ['Open TextEdit and type "hello from MoveClick"', 'Open Safari and search for Laravel jobs in Berlin', 'Open System Settings and turn on Dark Mode']

export function HomeScreen({ go }: { go: (r: Route) => void }) {
  const { run } = useApp()
  if (run.task) return <Workspace go={go} />
  return <Composer go={go} />
}

/** Starts a task. Exported for "Run again" buttons elsewhere. */
export async function startTask(goal: string): Promise<void> {
  await window.agent.start(goal)
}

function Composer({ go }: { go: (r: Route) => void }) {
  const { settings, keys, perms, history } = useApp()
  const [goal, setGoal] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ message: string; fix?: { label: string; route: Route } }>()
  const box = useRef<HTMLTextAreaElement>(null)

  const items = setupItems(settings, keys, perms)
  const ready = items.every((i) => i.done)
  const provider = PROVIDERS.find((p) => p.id === settings.activeProvider)!
  const model = settings.providers[settings.activeProvider].visionModel

  const submit = async (): Promise<void> => {
    const text = goal.trim()
    if (!text || busy) return
    setBusy(true)
    setError(undefined)
    try {
      await startTask(text)
      setGoal('')
    } catch (e) {
      setError({ message: errorText(e), fix: fixForError(errorCode(e)) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="pt-6">
      <h1 className="mb-1 text-[26px] leading-tight font-semibold tracking-[-0.015em]">What should MoveClick do?</h1>
      <p className="mb-5 text-muted">Describe the task in plain words. MoveClick looks at your screen and uses the mouse and keyboard until it's done.</p>

      <Card className="p-2">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <label htmlFor="goal" className="sr-only">
            Task
          </label>
          <textarea
            id="goal"
            ref={box}
            value={goal}
            autoFocus
            rows={3}
            maxLength={MAX_GOAL}
            placeholder="e.g. Open TextEdit, write a short note about today's meeting and save it to the Desktop"
            onChange={(e) => setGoal(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void submit()
              }
            }}
            className="block w-full resize-none bg-transparent px-3 pt-2.5 text-[16px] leading-relaxed text-ink placeholder:text-muted/70 focus:outline-none"
          />
          <div className="flex items-center gap-3 px-2 pt-1 pb-1">
            <span className="min-w-0 flex-1 truncate text-[13px] text-muted">
              {model ? (
                <>
                  {provider.label}, <span className="text-ink">{model}</span>
                </>
              ) : (
                'No model chosen yet'
              )}
              {goal.length > MAX_GOAL - 200 && <span className="ml-2 tabular-nums">{MAX_GOAL - goal.length} characters left</span>}
            </span>
            <span className="hidden text-xs text-muted/80 sm:inline">Return to run, Shift+Return for a new line</span>
            <Button variant="primary" type="submit" busy={busy} disabled={!goal.trim()} aria-label="Run task">
              {!busy && <ArrowUpIcon className="size-4" />}
              Run
            </Button>
          </div>
        </form>
      </Card>

      {error && (
        <div className="mt-3">
          <Callout tone="danger" title="The task didn't start" action={error.fix && <Button size="sm" onClick={() => go(error.fix!.route)}>{error.fix.label}</Button>}>
            {error.message}
          </Callout>
        </div>
      )}

      {!ready ? (
        <SetupList go={go} />
      ) : history.length === 0 ? (
        <div className="mt-8">
          <h2 className="mb-3 font-semibold">Try one of these</h2>
          <div className="flex flex-wrap gap-2">
            {EXAMPLES.map((ex) => (
              <button
                key={ex}
                type="button"
                onClick={() => {
                  setGoal(ex)
                  box.current?.focus()
                }}
                className="rounded-full border border-line bg-surface px-3.5 py-1.5 text-[13px] text-ink hover:border-pointer/50 hover:bg-pointer-soft/40"
              >
                {ex}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="mt-8 grid grid-cols-[minmax(0,1fr)_260px] gap-6">
          <RecentTasks go={go} onReuse={(g) => (setGoal(g), box.current?.focus())} />
          <UsageCard />
        </div>
      )}
    </div>
  )
}

function SetupList({ go }: { go: (r: Route) => void }) {
  const { settings, keys, perms } = useApp()
  const items = setupItems(settings, keys, perms)
  const left = items.filter((i) => !i.done).length
  return (
    <Card className="mt-8 p-5">
      <h2 className="font-semibold">Before the first task</h2>
      <p className="mb-4 text-[13px] text-muted">
        {left === 1 ? 'One thing left.' : `${left} things left.`} MoveClick works with your own AI provider account and needs permission to see and use the screen.
      </p>
      <ol className="divide-y divide-line-soft">
        {items.map((it) => (
          <li key={it.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
            <span
              className={`grid size-6 shrink-0 place-items-center rounded-full ${it.done ? 'bg-ok-soft text-ok' : 'border-[1.5px] border-dashed border-line text-muted'}`}
              aria-label={it.done ? 'Done' : 'To do'}
            >
              {it.done && <CheckIcon className="size-3.5" />}
            </span>
            <div className="min-w-0 flex-1">
              <p className={`font-medium ${it.done ? 'text-muted' : ''}`}>{it.title}</p>
              <p className="truncate text-[13px] text-muted">{it.detail}</p>
            </div>
            {!it.done && it.fix && (
              <Button size="sm" onClick={() => go(it.fix!.route)}>
                {it.id === 'permissions' ? 'Allow' : it.id === 'key' ? 'Add key' : it.id === 'model' ? 'Choose' : 'Set'}
              </Button>
            )}
          </li>
        ))}
      </ol>
    </Card>
  )
}

function RecentTasks({ go, onReuse }: { go: (r: Route) => void; onReuse: (goal: string) => void }) {
  const { history } = useApp()
  const recent = history.slice(0, 5)
  return (
    <div>
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="font-semibold">Recent tasks</h2>
        <button type="button" className="text-[13px] font-medium text-pointer hover:underline" onClick={() => go({ name: 'history' })}>
          See all
        </button>
      </div>
      <Card>
        <ul className="divide-y divide-line-soft">
          {recent.map((t) => (
            <li key={t.id} className="group flex items-center gap-3 px-4 py-3">
              <Dot tone={statusTone(t.status)} />
              <button type="button" className="min-w-0 flex-1 text-left" onClick={() => go({ name: 'history', id: t.id })}>
                <p className="truncate font-medium group-hover:text-pointer">{t.goal}</p>
                <p className="text-[13px] text-muted">
                  {STATUS_LABELS[t.status]}, {formatWhen(t.startedAt)}, {t.stepCount} {t.stepCount === 1 ? 'step' : 'steps'}
                </p>
              </button>
              <Button size="sm" variant="ghost" className="opacity-0 group-focus-within:opacity-100 group-hover:opacity-100" onClick={() => onReuse(t.goal)}>
                Use again
              </Button>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  )
}

function UsageCard() {
  const { history } = useApp()
  const week = usageSince(history, 7)
  const tokens = week.usage.inputTokens + week.usage.outputTokens
  const weekAgo = Date.now() - 7 * 86_400_000
  const finished = history.filter((t) => t.endedAt && t.status === 'completed' && t.startedAt >= weekAgo)
  const avg = finished.length ? finished.reduce((a, t) => a + taskDuration(t), 0) / finished.length : undefined
  return (
    <div>
      <h2 className="mb-3 font-semibold">Last 7 days</h2>
      <Card className="p-4">
        <dl className="space-y-3.5">
          <Stat label="Tasks" value={String(week.tasks)} note={week.tasks ? `${week.completed} done, ${week.failed} failed` : undefined} />
          <Stat label="Tokens sent and received" value={formatCount(tokens)} note={tokens ? `${formatCount(week.usage.inputTokens)} in, ${formatCount(week.usage.outputTokens)} out` : undefined} />
          <Stat label="Model requests" value={formatCount(week.usage.requests)} />
          {avg !== undefined && <Stat label="Typical finished task" value={formatDuration(avg)} />}
        </dl>
        <p className="mt-4 border-t border-line-soft pt-3 text-xs text-muted">Billed by your provider, not by MoveClick. Counts come from saved history.</p>
      </Card>
    </div>
  )
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div>
      <dt className="text-[13px] text-muted">{label}</dt>
      <dd className="flex items-baseline gap-2">
        <span className="text-[20px] font-semibold tabular-nums">{value}</span>
        {note && <span className="text-xs text-muted">{note}</span>}
      </dd>
    </div>
  )
}

