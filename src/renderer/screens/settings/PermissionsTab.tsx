// macOS permissions: Screen Recording (to see) and Accessibility (to click and type).

import type { ReactNode } from 'react'
import type { PermissionKind } from '../../../shared/ipc'
import { useApp } from '../../app/data'
import { permissionsGranted } from '../../lib/setup'
import { Button, Callout, Card, Pill, useAction } from '../../ui/kit'

export function PermissionsTab() {
  const { perms, refreshPerms } = useApp()
  const ask = useAction(async () => {
    await window.agent.requestPermissions()
    await refreshPerms()
  })
  const check = useAction(refreshPerms)
  const open = useAction((kind: PermissionKind) => window.agent.openPermissionSettings(kind))

  if (!perms.platformSupported) {
    return (
      <Callout tone="neutral" title={`${perms.platform} isn't supported yet`}>
        MoveClick can only control macOS for now. Windows and Linux support is planned.
      </Callout>
    )
  }

  const all = permissionsGranted(perms)

  return (
    <div className="space-y-5">
      {all ? (
        <Callout tone="ok" title="Everything is allowed">
          MoveClick can see the screen and use the mouse and keyboard.
        </Callout>
      ) : (
        <Callout
          tone="confirm"
          title="MoveClick needs two macOS permissions"
          action={
            <Button variant="primary" size="sm" onClick={() => void ask.run()} busy={ask.busy}>
              Ask macOS
            </Button>
          }
        >
          macOS asks once. If you said no before, turn MoveClick on in System Settings instead. After allowing Screen Recording, macOS may ask you to quit and reopen MoveClick.
        </Callout>
      )}

      <Card className="divide-y divide-line-soft">
        <Row
          title="Screen Recording"
          detail="To take screenshots so the model can see what's on screen. Screenshots leave this Mac only to go to your AI provider."
          ok={perms.screenRecording}
          action={!perms.screenRecording && <Button onClick={() => void open.run('screenRecording')}>Open System Settings</Button>}
        />
        <Row
          title="Accessibility"
          detail="To move the pointer, click, type and press keys for you."
          ok={perms.accessibility}
          action={!perms.accessibility && <Button onClick={() => void open.run('accessibility')}>Open System Settings</Button>}
        />
        <Row
          title="Desktop helper"
          detail={perms.helperAvailable ? 'The small native program that does the clicking and screenshots is running.' : (perms.error ?? 'The native helper is missing. Run "npm run build:native" and restart the app.')}
          ok={perms.helperAvailable}
        />
      </Card>

      <div className="flex items-center gap-3">
        <Button onClick={() => void check.run()} busy={check.busy}>
          Check again
        </Button>
        <span className="text-[13px] text-muted">This page also checks again each time you come back to MoveClick.</span>
      </div>
      {(ask.error || open.error || check.error) && <Callout tone="danger">{ask.error ?? open.error ?? check.error}</Callout>}
    </div>
  )
}

function Row({ title, detail, ok, action }: { title: string; detail: string; ok: boolean; action?: ReactNode }) {
  return (
    <div className="flex items-center gap-4 px-5 py-4">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="font-medium">{title}</p>
          <Pill tone={ok ? 'ok' : 'confirm'}>{ok ? 'Allowed' : 'Not allowed'}</Pill>
        </div>
        <p className="mt-0.5 text-[13px] text-muted">{detail}</p>
      </div>
      {action}
    </div>
  )
}
