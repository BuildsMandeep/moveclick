import type { ProviderId } from '../../shared/types'
import { AnthropicProvider } from './anthropic'
import { scrubProviderEnv } from './env'
import { OpenAICompatibleProvider } from './openai-compatible'
import type { LLMProvider, ProviderCredentials } from './types'

export * from './types'
export { redactSecrets } from './redact'
export { scrubProviderEnv } from './env'

export function createProvider(id: ProviderId, creds: ProviderCredentials): LLMProvider {
  // Cheap and idempotent; guarantees no SDK client is ever built with ambient config.
  scrubProviderEnv()
  switch (id) {
    case 'anthropic':
      return new AnthropicProvider(creds)
    case 'openai':
    case 'gemini':
    case 'custom':
      return new OpenAICompatibleProvider(id, creds)
  }
}
