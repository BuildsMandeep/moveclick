// What still has to be done before a task can run, and where in the app to fix each thing.
// Mirrors the checks AgentService.start() makes, so the UI can say it before the user hits Run.

import type { ErrorCode, KeysOverview } from '../../shared/ipc'
import { PROVIDERS, type PermissionStatus, type Settings } from '../../shared/types'

export type SettingsTab = 'provider' | 'permissions' | 'agent' | 'privacy'

export type Route = { name: 'home' } | { name: 'history'; id?: string } | { name: 'settings'; tab: SettingsTab }

export interface SetupItem {
  id: 'platform' | 'permissions' | 'helper' | 'key' | 'address' | 'model'
  done: boolean
  title: string
  detail: string
  fix?: { label: string; route: Route }
}

export function permissionsGranted(p: PermissionStatus): boolean {
  return p.platformSupported && p.helperAvailable && p.accessibility && p.screenRecording
}

export function setupItems(settings: Settings, keys: KeysOverview, perms: PermissionStatus): SetupItem[] {
  const meta = PROVIDERS.find((p) => p.id === settings.activeProvider)!
  const p = settings.providers[settings.activeProvider]
  const key = keys.keys.find((k) => k.provider === meta.id)
  const toProvider = { label: 'Open AI provider settings', route: { name: 'settings', tab: 'provider' } as Route }
  const toPermissions = { label: 'Open permissions', route: { name: 'settings', tab: 'permissions' } as Route }

  if (!perms.platformSupported) {
    return [
      {
        id: 'platform',
        done: false,
        title: `${perms.platform} isn't supported yet`,
        detail: 'MoveClick can only control macOS for now. Windows and Linux are planned.'
      }
    ]
  }

  const items: SetupItem[] = [
    {
      id: 'helper',
      done: perms.helperAvailable,
      title: 'Desktop helper',
      detail: perms.helperAvailable
        ? 'The helper that moves the pointer and takes screenshots is ready.'
        : (perms.error ?? 'The helper that moves the pointer is missing. Run "npm run build:native" and start the app again.')
    },
    {
      id: 'permissions',
      done: perms.accessibility && perms.screenRecording,
      title: 'Screen and input permissions',
      detail:
        perms.accessibility && perms.screenRecording
          ? 'Screen Recording and Accessibility are allowed.'
          : `Allow ${[!perms.screenRecording && 'Screen Recording', !perms.accessibility && 'Accessibility'].filter(Boolean).join(' and ')} so MoveClick can see the screen and use the mouse and keyboard.`,
      fix: toPermissions
    }
  ]

  if (meta.keyRequired) {
    items.push({
      id: 'key',
      done: !!key?.hasKey && !key.unreadable,
      title: `${meta.label} API key`,
      detail: key?.unreadable
        ? 'The saved key can no longer be read on this Mac. Enter it again.'
        : key?.hasKey
          ? `Saved, ending in ${key.hint ?? '••••'}.`
          : !keys.store.available
            ? (keys.store.reason ?? 'Keys cannot be stored on this computer.')
            : 'Add your own key. It stays on this Mac, encrypted by the system keychain.',
      fix: toProvider
    })
  }
  if (meta.baseUrlEditable) {
    items.push({
      id: 'address',
      done: !!p.baseUrl,
      title: 'Server address',
      detail: p.baseUrl ? p.baseUrl : 'Enter the address of your OpenAI-compatible server.',
      fix: toProvider
    })
  }
  items.push({
    id: 'model',
    done: !!p.visionModel,
    title: 'Model',
    detail: p.visionModel ? p.visionModel : `Choose the ${meta.label} model that looks at the screen.`,
    fix: toProvider
  })
  return items
}

/** Where an error from start() can be fixed, if anywhere. */
export function fixForError(code: string): { label: string; route: Route } | undefined {
  switch (code as ErrorCode) {
    case 'no_key':
    case 'no_model':
      return { label: 'Open AI provider settings', route: { name: 'settings', tab: 'provider' } }
    case 'not_ready':
      return { label: 'Open permissions', route: { name: 'settings', tab: 'permissions' } }
    default:
      return undefined
  }
}
