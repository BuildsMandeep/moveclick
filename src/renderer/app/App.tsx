// The main window: a sidebar for the three places (Home, History, Settings) and the current screen.

import { useEffect, useState, type ReactNode } from 'react'
import { isActive } from '../lib/run'
import { STATUS_LABELS, statusTone } from '../lib/format'
import { permissionsGranted, setupItems, type Route } from '../lib/setup'
import { HistoryScreen } from '../screens/History'
import { HomeScreen } from '../screens/Home'
import { SettingsScreen } from '../screens/Settings'
import { Dot } from '../ui/kit'
import { HistoryIcon, HomeIcon, PointerMark, SettingsIcon } from '../ui/icons'
import { useApp } from './data'

export function App() {
  const [route, setRoute] = useState<Route>({ name: 'home' })
  const { run } = useApp()

  // When a task starts (from anywhere), show it.
  useEffect(() => {
    if (isActive(run.status)) setRoute((r) => (r.name === 'home' ? r : { name: 'home' }))
  }, [run.status])

  return (
    <div className="flex h-full">
      <Sidebar route={route} go={setRoute} />
      <main className="min-w-0 flex-1 overflow-y-auto">
        {/* A strip the window can be dragged by, level with the traffic lights. */}
        <div className="drag sticky top-0 z-10 h-7" data-chrome />
        <div className="mx-auto max-w-[1040px] px-8 pb-12">
          {route.name === 'home' && <HomeScreen go={setRoute} />}
          {route.name === 'history' && <HistoryScreen selected={route.id} go={setRoute} />}
          {route.name === 'settings' && <SettingsScreen tab={route.tab} go={setRoute} />}
        </div>
      </main>
    </div>
  )
}

function Sidebar({ route, go }: { route: Route; go: (r: Route) => void }) {
  const { run, settings, keys, perms, info } = useApp()
  const needsSetup = setupItems(settings, keys, perms).some((i) => !i.done)
  const active = isActive(run.status)

  return (
    <nav className="drag flex w-[212px] shrink-0 flex-col border-r border-line bg-sunken/70 px-3 pt-12 pb-4" aria-label="Main">
      <div className="mb-6 flex items-center gap-2 px-2.5">
        <span className="grid size-7 place-items-center rounded-lg bg-pointer text-pointer-ink">
          <PointerMark className="size-4" />
        </span>
        <span className="text-[15px] font-semibold tracking-[-0.01em]">MoveClick</span>
      </div>

      <div className="no-drag flex flex-col gap-0.5">
        <NavItem icon={<HomeIcon />} label="Home" current={route.name === 'home'} onClick={() => go({ name: 'home' })} />
        <NavItem icon={<HistoryIcon />} label="History" current={route.name === 'history'} onClick={() => go({ name: 'history' })} />
        <NavItem
          icon={<SettingsIcon />}
          label="Settings"
          current={route.name === 'settings'}
          onClick={() => go({ name: 'settings', tab: !permissionsGranted(perms) && perms.platformSupported ? 'permissions' : 'provider' })}
          badge={needsSetup ? <Dot tone="confirm" /> : undefined}
        />
      </div>

      <div className="mt-auto space-y-3 px-2.5 text-[13px]">
        <div className="flex items-center gap-2" aria-live="polite">
          <Dot tone={active ? statusTone(run.status) : needsSetup ? 'confirm' : 'ok'} pulse={run.status === 'running'} />
          <span className="text-ink">{active ? STATUS_LABELS[run.status] : needsSetup ? 'Setup needed' : 'Ready'}</span>
        </div>
        {active && (
          <p className="text-muted">
            Emergency stop: <kbd className="font-sans font-medium text-ink">{info.emergencyStopLabel}</kbd>
          </p>
        )}
        <p className="text-muted/80">Version {info.version}</p>
      </div>
    </nav>
  )
}

function NavItem({ icon, label, current, onClick, badge }: { icon: ReactNode; label: string; current: boolean; onClick: () => void; badge?: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={current ? 'page' : undefined}
      className={`flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-left font-medium transition-colors ${
        current ? 'bg-surface text-ink shadow-[0_1px_2px_rgb(22_32_51/0.08)]' : 'text-muted hover:bg-surface/60 hover:text-ink'
      }`}
    >
      <span className={current ? 'text-pointer' : ''}>{icon}</span>
      <span className="flex-1">{label}</span>
      {badge}
    </button>
  )
}
