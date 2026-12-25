// What leaves the Mac, and what MoveClick keeps on it.

import { useState } from 'react'
import { SETTING_LIMITS } from '../../../shared/types'
import { useApp } from '../../app/data'
import { Button, Card, Field, NumberField, Toggle, useAction } from '../../ui/kit'
import { useSaveSettings } from './shared'

export function PrivacyTab() {
  const { settings, history, refreshHistory } = useApp()
  const save = useSaveSettings()
  const h = settings.history
  const toggle = useAction((patch: Partial<typeof h>) => save({ history: patch }))
  const [confirmClear, setConfirmClear] = useState(false)
  const clear = useAction(async () => {
    await window.agent.clearHistory()
    await refreshHistory()
    setConfirmClear(false)
  })

  return (
    <div className="space-y-5">
      <Card className="p-5">
        <h2 className="mb-3 font-semibold">What leaves this Mac</h2>
        <ul className="space-y-2 text-[13px] text-ink/85">
          <li>Your task and a screenshot of the screen are sent with each step, only to the AI provider you chose, using your key. MoveClick has no server of its own.</li>
          <li>Screenshots are scaled down first, and MoveClick's own windows are left out of them.</li>
          <li>API keys are encrypted with the macOS keychain and stay on this Mac. Saved keys are also removed from history and logs.</li>
        </ul>
      </Card>

      <Card className="p-5">
        <h2 className="mb-4 font-semibold">History on this Mac</h2>
        <div className="divide-y divide-line-soft">
          <Field label="Save finished tasks" hint="The task, each step and the result, so you can look back or run it again.">
            <Toggle label="Save finished tasks" checked={h.enabled} onChange={(v) => void toggle.run({ enabled: v })} disabled={toggle.busy} />
          </Field>
          <Field label="Save small screenshots" hint="A thumbnail of the screen at each step. Turn off if your screen often shows private things.">
            <Toggle label="Save small screenshots" checked={h.saveThumbnails} onChange={(v) => void toggle.run({ saveThumbnails: v })} disabled={toggle.busy || !h.enabled} />
          </Field>
          <Field label="Keep at most" hint="Older tasks are deleted when this is reached." htmlFor="max-tasks">
            <NumberField id="max-tasks" value={h.maxTasks} {...SETTING_LIMITS.maxTasks} unit="tasks" onCommit={(v) => save({ history: { maxTasks: v } })} />
          </Field>
          <Field label="Saved now" hint={history.length === 1 ? '1 task' : `${history.length} tasks`}>
            {confirmClear ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13px] text-muted">Delete every saved task and screenshot? This can't be undone.</span>
                <Button variant="danger" size="sm" onClick={() => void clear.run()} busy={clear.busy}>
                  Delete all
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setConfirmClear(false)}>
                  Cancel
                </Button>
              </div>
            ) : (
              <Button variant="danger" onClick={() => setConfirmClear(true)} disabled={history.length === 0}>
                Delete history
              </Button>
            )}
          </Field>
        </div>
        {(toggle.error || clear.error) && <p className="mt-3 text-[13px] text-danger">{toggle.error ?? clear.error}</p>}
      </Card>
    </div>
  )
}
