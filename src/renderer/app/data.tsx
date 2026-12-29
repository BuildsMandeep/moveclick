// App-wide data from the main process: app info, settings, key status, permissions, the live run,
// and the task history list. Loaded once, refreshed when something changes.

import { createContext, useCallback, useContext, useEffect, useReducer, useRef, useState, type ReactNode } from 'react'
import type { AppInfo, KeysOverview } from '../../shared/ipc'
import type { PermissionStatus, Settings, TaskSummary } from '../../shared/types'
import { errorText } from '../lib/errors'
import { dismissNotice, initialRun, isActive, reduceRun, type RunView } from '../lib/run'

type RunAction = { kind: 'event'; event: Parameters<typeof reduceRun>[1] } | { kind: 'reset'; view: RunView } | { kind: 'dismiss'; id: number }

function runReducer(view: RunView, a: RunAction): RunView {
  if (a.kind === 'reset') return a.view
  if (a.kind === 'dismiss') return dismissNotice(view, a.id)
  return reduceRun(view, a.event)
}

export interface AppData {
  info: AppInfo
  settings: Settings
  keys: KeysOverview
  perms: PermissionStatus
  history: TaskSummary[]
  run: RunView
  setSettings(s: Settings): void
  setKeys(k: KeysOverview): void
  refreshKeys(): Promise<void>
  refreshPerms(): Promise<PermissionStatus>
  refreshHistory(): Promise<void>
  dismissNotice(id: number): void
  /** Forget the finished task on Home so the composer shows again. */
  clearRun(): void
}

const Ctx = createContext<AppData | null>(null)

export function useApp(): AppData {
  const v = useContext(Ctx)
  if (!v) throw new Error('useApp outside AppDataProvider')
  return v
}

interface Loaded {
  info: AppInfo
  settings: Settings
  keys: KeysOverview
  perms: PermissionStatus
  history: TaskSummary[]
}

export function AppDataProvider({ children, fallback }: { children: ReactNode; fallback: (error?: string) => ReactNode }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [error, setError] = useState<string>()
  const [run, dispatch] = useReducer(runReducer, undefined, () => initialRun())
  const lastStatus = useRef(run.status)

  useEffect(() => {
    // Subscribe first, so no event is missed between loading the state and listening.
    const off = window.agent.onEvent((event) => dispatch({ kind: 'event', event }))
    Promise.all([
      window.agent.appInfo(),
      window.agent.getSettings(),
      window.agent.keyStatus(),
      window.agent.permissions(),
      window.agent.listHistory(),
      window.agent.state()
    ])
      .then(([info, settings, keys, perms, history, state]) => {
        dispatch({ kind: 'reset', view: initialRun(state) })
        setLoaded({ info, settings, keys, perms, history })
      })
      .catch((e: unknown) => setError(errorText(e)))
    return off
  }, [])

  const refreshHistory = useCallback(async () => {
    const history = await window.agent.listHistory()
    setLoaded((l) => (l ? { ...l, history } : l))
  }, [])

  // The history list changes when a task ends.
  useEffect(() => {
    const was = lastStatus.current
    lastStatus.current = run.status
    if (isActive(was) && !isActive(run.status)) void refreshHistory().catch(() => {})
  }, [run.status, refreshHistory])

  const refreshPerms = useCallback(async () => {
    const perms = await window.agent.permissions()
    setLoaded((l) => (l ? { ...l, perms } : l))
    return perms
  }, [])

  // Coming back from System Settings: permissions may have changed.
  useEffect(() => {
    const onFocus = (): void => void refreshPerms().catch(() => {})
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [refreshPerms])

  const refreshKeys = useCallback(async () => {
    const keys = await window.agent.keyStatus()
    setLoaded((l) => (l ? { ...l, keys } : l))
  }, [])

  if (!loaded) return <>{fallback(error)}</>

  const value: AppData = {
    ...loaded,
    run,
    setSettings: (settings) => setLoaded((l) => (l ? { ...l, settings } : l)),
    setKeys: (keys) => setLoaded((l) => (l ? { ...l, keys } : l)),
    refreshKeys,
    refreshPerms,
    refreshHistory,
    dismissNotice: (id) => dispatch({ kind: 'dismiss', id }),
    clearRun: () => dispatch({ kind: 'reset', view: { status: 'idle', notices: run.notices } })
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
