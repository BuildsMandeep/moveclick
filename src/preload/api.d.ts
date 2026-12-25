// Type of the API the preload exposes, for renderer code.
import type { AgentApi } from '../shared/ipc'

declare global {
  interface Window {
    agent: AgentApi
  }
}

export {}
