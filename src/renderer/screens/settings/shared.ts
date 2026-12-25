import { useApp } from '../../app/data'

/** Saves a settings patch and updates the app with what the main process stored. */
export function useSaveSettings(): (patch: unknown) => Promise<void> {
  const { setSettings } = useApp()
  return async (patch) => {
    setSettings(await window.agent.updateSettings(patch))
  }
}
