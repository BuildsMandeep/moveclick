// OpenAI-compatible adapter — official `openai` SDK, Chat Completions + function tools.
// Serves OpenAI, Google Gemini (OpenAI-compatible endpoint) and custom endpoints
// (OpenRouter, LM Studio, Ollama, vLLM, …) that support tools and image input.

import OpenAI from 'openai'
import type { ProviderId } from '../../shared/types'
import { PROVIDERS } from '../../shared/types'
import { redactSecrets } from './redact'
import {
  ProviderError,
  type LLMProvider,
  type ModelInfo,
  type ProviderCredentials,
  type StepRequest,
  type StepResponse,
  type StepStopReason,
  type ToolCall
} from './types'

export class OpenAICompatibleProvider implements LLMProvider {
  private readonly client: OpenAI
  private readonly label: string

  constructor(
    readonly id: Exclude<ProviderId, 'anthropic'>,
    private readonly creds: ProviderCredentials
  ) {
    const meta = PROVIDERS.find((p) => p.id === id)!
    this.label = meta.label
    const baseURL = (meta.baseUrlEditable ? creds.baseUrl : undefined) ?? meta.defaultBaseUrl
    if (!baseURL) throw new ProviderError(`${this.label}: no base URL configured.`, 'bad_request')
    if (meta.keyRequired && !creds.apiKey) throw new ProviderError(`No ${this.label} API key configured.`, 'auth')
    this.client = new OpenAI({
      // Local servers (Ollama, LM Studio) accept any key; the SDK requires a non-empty string.
      apiKey: creds.apiKey || 'not-needed',
      baseURL,
      // Explicit values so environment variables can never change them (see env.ts).
      organization: null,
      project: null,
      logLevel: 'warn',
      maxRetries: 2,
      timeout: 120_000,
      ...(creds.fetch ? { fetch: creds.fetch } : {})
    })
  }

  async listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
    try {
      const out: ModelInfo[] = []
      for await (const m of this.client.models.list({ signal })) {
        // Gemini's compatible endpoint prefixes ids with "models/", which the chat endpoint also accepts.
        out.push({ id: m.id })
      }
      return out.sort((a, b) => a.id.localeCompare(b.id))
    } catch (e) {
      const err = this.toProviderError(e)
      if (err.kind === 'not_found') {
        throw new ProviderError(`${this.label}: this endpoint does not list models. Type the model id manually.`, 'not_found', 404)
      }
      throw err
    }
  }

  async nextAction(req: StepRequest, signal?: AbortSignal): Promise<StepResponse> {
    const userContent: OpenAI.Chat.ChatCompletionContentPart[] = [{ type: 'text', text: req.userText }]
    if (req.image) {
      userContent.push({ type: 'image_url', image_url: { url: `data:${req.image.mimeType};base64,${req.image.data}` } })
    }

    let completion: OpenAI.Chat.ChatCompletion
    try {
      completion = await this.client.chat.completions.create(
        {
          model: req.model,
          messages: [
            { role: 'system', content: req.system },
            { role: 'user', content: userContent }
          ],
          tools: req.tools.map((t) => ({
            type: 'function' as const,
            function: { name: t.name, description: t.description, parameters: t.parameters as unknown as Record<string, unknown> }
          })),
          tool_choice: 'auto',
          // Only OpenAI is known to accept this field; some compatible servers reject unknown fields.
          ...(this.id === 'openai' ? { parallel_tool_calls: false } : {}),
          ...(req.effort ? { reasoning_effort: req.effort } : {})
        },
        { signal }
      )
    } catch (e) {
      throw this.toProviderError(e)
    }
    return parseCompletion(completion)
  }

  private toProviderError(e: unknown): ProviderError {
    const clean = (msg: string) => redactSecrets(msg, [this.creds.apiKey])
    const L = this.label
    if (e instanceof OpenAI.APIUserAbortError) return new ProviderError('Request cancelled.', 'aborted')
    if (e instanceof OpenAI.APIConnectionTimeoutError) return new ProviderError(`${L} API timed out.`, 'network')
    if (e instanceof OpenAI.APIConnectionError) return new ProviderError(clean(`Cannot reach ${L}: ${e.message}`), 'network')
    if (e instanceof OpenAI.AuthenticationError) return new ProviderError(`${L} rejected the API key (401).`, 'auth', 401)
    if (e instanceof OpenAI.PermissionDeniedError) return new ProviderError(clean(`${L}: permission denied (403): ${e.message}`), 'auth', 403)
    if (e instanceof OpenAI.NotFoundError) return new ProviderError(clean(`${L}: not found (404) — check the model id. ${e.message}`), 'not_found', 404)
    if (e instanceof OpenAI.RateLimitError) return new ProviderError(`${L} rate limit or quota reached (429).`, 'rate_limit', 429)
    if (e instanceof OpenAI.BadRequestError) return new ProviderError(clean(`${L} rejected the request (400): ${e.message}`), 'bad_request', 400)
    if (e instanceof OpenAI.InternalServerError) return new ProviderError(clean(`${L} server error (${e.status}).`), 'server', e.status)
    if (e instanceof OpenAI.APIError) return new ProviderError(clean(`${L} API error (${e.status}): ${e.message}`), e.status && e.status >= 500 ? 'server' : 'unknown', e.status)
    return new ProviderError(clean(`${L} request failed: ${(e as Error)?.message ?? String(e)}`), 'unknown')
  }
}

export function parseCompletion(completion: OpenAI.Chat.ChatCompletion): StepResponse {
  const choice = completion.choices[0]
  const message = choice?.message
  const calls = (message?.tool_calls ?? []).filter(
    (c): c is OpenAI.Chat.ChatCompletionMessageFunctionToolCall => c.type === 'function'
  )

  let stopReason: StepStopReason
  if (message?.refusal) stopReason = 'refusal'
  else
    switch (choice?.finish_reason) {
      case 'tool_calls':
        stopReason = 'tool_call'
        break
      case 'stop':
        // Some compatible servers report "stop" even when they returned tool calls.
        stopReason = calls.length ? 'tool_call' : 'end_turn'
        break
      case 'length':
        stopReason = 'max_tokens'
        break
      case 'content_filter':
        stopReason = 'refusal'
        break
      default:
        stopReason = calls.length ? 'tool_call' : 'other'
    }

  let toolCall: ToolCall | null = null
  const first = calls[0]
  if (first && stopReason === 'tool_call') {
    const raw = first.function.arguments || '{}'
    try {
      toolCall = { name: first.function.name, input: JSON.parse(raw) }
    } catch {
      toolCall = { name: first.function.name, input: null, parseError: `arguments are not valid JSON: ${raw.slice(0, 200)}` }
    }
  }

  const usage = completion.usage
  return {
    toolCall,
    ignoredToolCalls: Math.max(0, calls.length - 1),
    text: (typeof message?.content === 'string' ? message.content : '').trim(),
    stopReason,
    refusal: stopReason === 'refusal' ? message?.refusal || 'The model or its content filter declined this request.' : undefined,
    usage: {
      inputTokens: usage?.prompt_tokens ?? 0,
      cachedInputTokens: usage?.prompt_tokens_details?.cached_tokens ?? 0,
      outputTokens: usage?.completion_tokens ?? 0
    },
    model: completion.model
  }
}
