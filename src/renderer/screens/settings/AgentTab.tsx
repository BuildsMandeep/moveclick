// How the agent works: limits, screenshot size, timing, the main window while running, shortcuts.

import { useState } from 'react'
import { SETTING_LIMITS } from '../../../shared/types'
import { useApp } from '../../app/data'
import { Button, Card, Field, NumberField, Toggle, useAction } from '../../ui/kit'
import { useSaveSettings } from './shared'

export function AgentTab() {
  const { settings, setSettings, info } = useApp()
  const save = useSaveSettings()
  const a = settings.agent
  const L = SETTING_LIMITS
  const hide = useAction((v: boolean) => save({ agent: { hideWindowWhileRunning: v } }))
  const [confirmReset, setConfirmReset] = useState(false)
  const reset = useAction(async () => {
    setSettings(await window.agent.resetSettings())
    setConfirmReset(false)
  })

  return (
    <div className="space-y-5">
      <Card className="p-5">
        <h2 className="mb-4 font-semibold">While a task runs</h2>
        <div className="divide-y divide-line-soft">
          <Field label="Hide this window" hint="Gets MoveClick out of the way so the agent sees your apps. A small panel with Pause and Stop stays on top either way.">
            <Toggle label="Hide this window while a task runs" checked={a.hideWindowWhileRunning} onChange={(v) => void hide.run(v)} disabled={hide.busy} />
            {hide.error && <p className="mt-1.5 text-[13px] text-danger">{hide.error}</p>}
          </Field>
          <Field label="Emergency stop" hint="Works from any app while a task runs.">
            <p className="pt-2">
              <kbd className="rounded-md border border-line bg-sunken px-2 py-1 font-sans text-[13px] font-medium">{info.emergencyStopLabel}</kbd>
            </p>
          </Field>
          <Field label="Most steps per task" hint="The task stops here even if it isn't finished, so a confused model can't run up your bill." htmlFor="max-steps">
            <NumberField id="max-steps" value={a.maxSteps} {...L.maxSteps} unit="steps" onCommit={(v) => save({ agent: { maxSteps: v } })} />
          </Field>
        </div>
      </Card>

      <Card className="p-5">
        <h2 className="mb-1 font-semibold">Screenshots and timing</h2>
        <p className="mb-4 text-[13px] text-muted">Smaller screenshots cost fewer tokens but small text gets harder for the model to read.</p>
        <div className="divide-y divide-line-soft">
          <Field label="Largest screenshot" hint="The screen is scaled down to fit inside this size before it's sent." htmlFor="img-w">
            <div className="flex flex-wrap items-start gap-3">
              <NumberField id="img-w" value={a.maxImageWidth} {...L.maxImageWidth} unit="wide" onCommit={(v) => save({ agent: { maxImageWidth: v } })} />
              <NumberField value={a.maxImageHeight} {...L.maxImageHeight} unit="high" onCommit={(v) => save({ agent: { maxImageHeight: v } })} />
            </div>
          </Field>
          <Field label="Past steps the model sees" hint="How many earlier actions go with each request. More helps on long tasks and costs a little more." htmlFor="hist-win">
            <NumberField id="hist-win" value={a.historyWindow} {...L.historyWindow} unit="steps" onCommit={(v) => save({ agent: { historyWindow: v } })} />
          </Field>
          <Field label="Wait for the screen to settle" hint="Longest wait after each action for animations and page loads to finish." htmlFor="settle">
            <NumberField id="settle" value={a.settleTimeoutMs} {...L.settleTimeoutMs} unit="ms" onCommit={(v) => save({ agent: { settleTimeoutMs: v } })} />
          </Field>
        </div>
      </Card>

      <div className="flex items-center gap-3">
        {confirmReset ? (
          <>
            <span className="text-[13px] text-muted">Reset every setting to its default? Saved keys and history stay.</span>
            <Button variant="danger" size="sm" onClick={() => void reset.run()} busy={reset.busy}>
              Reset
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirmReset(false)}>
              Cancel
            </Button>
          </>
        ) : (
          <Button variant="ghost" className="text-muted" onClick={() => setConfirmReset(true)}>
            Reset all settings
          </Button>
        )}
        {reset.error && <span className="text-[13px] text-danger">{reset.error}</span>}
      </div>
    </div>
  )
}
