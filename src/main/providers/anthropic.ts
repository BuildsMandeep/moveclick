// Anthropic (Claude) adapter — official @anthropic-ai/sdk, Messages API.

import Anthropic from '@anthropic-ai/sdk'
import { redactSecrets } from './redact'
import {
  ProviderError,
  type LLMProvider,
  type ModelInfo,
  type ProviderCredentials,
  type StepRequest,
  type StepResponse,
  type StepStopReason
} from './types'

// Enough room for the model's reasoning plus one tool call. Unused tokens are not billed.
const MAX_OUTPUT_TOKENS = 16_000

export class AnthropicProvider implements LLMProvider {
  readonly id = 'anthropic' as const
  private readonly client: Anthropic

  constructor(private readonly creds: ProviderCredentials) {
    if (!creds.apiKey) throw new ProviderError('No Anthropic API key configured.', 'auth')
    this.client = new Anthropic({
      apiKey: creds.apiKey,
      // Explicit values so environment variables can never change them (see env.ts).
      authToken: null,
      baseURL: 'https://api.anthropic.com',
      openTelemetry: false,
      logLevel: 'warn',
      maxRetries: 2,
      timeout: 120_000,
      ...(creds.fetch ? { fetch: creds.fetch } : {})
    })
  }

  async listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
    try {
      const out: ModelInfo[] = []
      for await (const m of this.client.models.list({ limit: 100 }, { signal })) {
        if (m.lifecycle === 'retired') continue
        out.push({
          id: m.id,
          displayName: m.display_name,
          supportsImages: m.capabilities ? m.capabilities.image_input.supported : undefined,
          deprecated: m.lifecycle === 'deprecated'
        })
      }
      return out
    } catch (e) {
      throw this.toProviderError(e)
    }
  }

  async nextAction(req: StepRequest, signal?: AbortSignal): Promise<StepResponse> {
    const content: Anthropic.ContentBlockParam[] = []
    if (req.image) {
      content.push({ type: 'image', source: { type: 'base64', media_type: req.image.mimeType, data: req.image.data } })
    }
    content.push({ type: 'text', text: req.userText })

    let response: Anthropic.Message
    try {
      response = await this.client.messages.create(
        {
          model: req.model,
          max_tokens: MAX_OUTPUT_TOKENS,
          // Tools render before the system prompt, so this breakpoint caches tools + system:
          // the part that is identical on every step.
          system: [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }],
          tools: req.tools.map((t) => ({
            name: t.name,
            description: t.description,
            input_schema: t.parameters as Anthropic.Tool.InputSchema
          })),
          // Forced tool choice is rejected by the newest models; the prompt asks for exactly one call.
          tool_choice: { type: 'auto', disable_parallel_tool_use: true },
          messages: [{ role: 'user', content }],
          ...(req.effort ? { output_config: { effort: req.effort } } : {})
        },
        { signal }
      )
    } catch (e) {
      throw this.toProviderError(e)
    }
    return parseMessage(response)
  }

  private toProviderError(e: unknown): ProviderError {
    const clean = (msg: string) => redactSecrets(msg, [this.creds.apiKey])
    // Most specific first: in this SDK the connection/abort errors are subclasses of APIError.
    if (e instanceof Anthropic.APIUserAbortError) return new ProviderError('Request cancelled.', 'aborted')
    if (e instanceof Anthropic.APIConnectionTimeoutError) return new ProviderError('Anthropic API timed out.', 'network')
    if (e instanceof Anthropic.APIConnectionError) return new ProviderError(clean(`Cannot reach the Anthropic API: ${e.message}`), 'network')
    if (e instanceof Anthropic.AuthenticationError) return new ProviderError('Anthropic rejected the API key (401).', 'auth', 401)
    if (e instanceof Anthropic.PermissionDeniedError) return new ProviderError(clean(`Anthropic: permission denied (403): ${e.message}`), 'auth', 403)
    if (e instanceof Anthropic.NotFoundError) return new ProviderError(clean(`Anthropic: not found (404) — check the model id. ${e.message}`), 'not_found', 404)
    if (e instanceof Anthropic.RateLimitError) return new ProviderError('Anthropic rate limit reached (429). Try again shortly.', 'rate_limit', 429)
    if (e instanceof Anthropic.BadRequestError) return new ProviderError(clean(`Anthropic rejected the request (400): ${e.message}`), 'bad_request', 400)
    if (e instanceof Anthropic.InternalServerError) return new ProviderError(clean(`Anthropic server error (${e.status}).`), 'server', e.status)
    if (e instanceof Anthropic.APIError) return new ProviderError(clean(`Anthropic API error (${e.status}): ${e.message}`), e.status && e.status >= 500 ? 'server' : 'unknown', e.status)
    return new ProviderError(clean(`Anthropic request failed: ${(e as Error)?.message ?? String(e)}`), 'unknown')
  }
}

export function parseMessage(response: Anthropic.Message): StepResponse {
  const toolUses = response.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use')
  const text = response.content
    .filter((b): b is Anthropic.TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
    .trim()

  let stopReason: StepStopReason
  switch (response.stop_reason) {
    case 'tool_use':
      stopReason = 'tool_call'
      break
    case 'end_turn':
    case 'stop_sequence':
      stopReason = 'end_turn'
      break
    case 'max_tokens':
    case 'model_context_window_exceeded':
      stopReason = 'max_tokens'
      break
    case 'refusal':
      stopReason = 'refusal'
      break
    default:
      stopReason = 'other'
  }

  const first = toolUses[0]
  const u = response.usage
  const cacheRead = u.cache_read_input_tokens ?? 0
  const cacheWrite = u.cache_creation_input_tokens ?? 0
  return {
    // Never act on a tool call from a refused or truncated response.
    toolCall: first && stopReason === 'tool_call' ? { name: first.name, input: first.input } : null,
    ignoredToolCalls: Math.max(0, toolUses.length - 1),
    text,
    stopReason,
    refusal:
      stopReason === 'refusal'
        ? response.stop_details?.explanation || `The model declined this request${response.stop_details?.category ? ` (${response.stop_details.category})` : ''}.`
        : undefined,
    usage: {
      inputTokens: u.input_tokens + cacheRead + cacheWrite,
      cachedInputTokens: cacheRead,
      outputTokens: u.output_tokens
    },
    model: response.model
  }
}
