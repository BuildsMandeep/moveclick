// Settings: AI provider, permissions, how the agent works, and privacy.

import { useApp } from '../app/data'
import { permissionsGranted, type Route, type SettingsTab } from '../lib/setup'
import { PROVIDERS } from '../../shared/types'
import { Dot, PageHeader, Tabs } from '../ui/kit'
import { AgentTab } from './settings/AgentTab'
import { PermissionsTab } from './settings/PermissionsTab'
import { PrivacyTab } from './settings/PrivacyTab'
import { ProviderTab } from './settings/ProviderTab'

export function SettingsScreen({ tab, go }: { tab: SettingsTab; go: (r: Route) => void }) {
  const { perms, settings, keys } = useApp()
  const meta = PROVIDERS.find((p) => p.id === settings.activeProvider)!
  const key = keys.keys.find((k) => k.provider === meta.id)
  const providerIncomplete =
    !settings.providers[meta.id].visionModel || (meta.keyRequired && (!key?.hasKey || key.unreadable)) || (meta.baseUrlEditable && !settings.providers[meta.id].baseUrl)
  const permsMissing = perms.platformSupported && !permissionsGranted(perms)

  return (
    <>
      <PageHeader title="Settings" />
      <Tabs<SettingsTab>
        value={tab}
        onChange={(t) => go({ name: 'settings', tab: t })}
        items={[
          { id: 'provider', label: 'AI provider', badge: providerIncomplete ? <Dot tone="confirm" /> : undefined },
          { id: 'permissions', label: 'Permissions', badge: permsMissing ? <Dot tone="confirm" /> : undefined },
          { id: 'agent', label: 'Agent' },
          { id: 'privacy', label: 'Privacy' }
        ]}
      />
      {tab === 'provider' && <ProviderTab />}
      {tab === 'permissions' && <PermissionsTab />}
      {tab === 'agent' && <AgentTab />}
      {tab === 'privacy' && <PrivacyTab />}
    </>
  )
}
