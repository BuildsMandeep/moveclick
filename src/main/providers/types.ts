// Provider-independent LLM interface used by the agent engine.
// Each step is ONE stateless request: system prompt + tools + one user turn (text + screenshot).

import type { Effort, ProviderId } from '../../shared/types'

/** JSON-Schema object describing a tool's arguments. */
export interface JsonSchemaObject {
  type: 'object'
  properties: Record<string, unknown>
  required?: string[]
  additionalProperties?: boolean
}

export interface ToolSpec {
  name: string
  description: string
  parameters: JsonSchemaObject
}

export interface StepImage {
  /** Base64 bytes, no data: prefix. */
  data: string
  mimeType: 'image/jpeg' | 'image/png'
}

export interface StepRequest {
  model: string
  system: string
  tools: ToolSpec[]
  /** Goal, notes, action log and screen state for this step. */
  userText: string
  image?: StepImage
  effort?: Effort
}

export interface ToolCall {
  name: string
  /** Parsed arguments; `null` if the model sent arguments that are not valid JSON. */
  input: unknown
  /** Set when `input` could not be parsed. */
  parseError?: string
}

export type StepStopReason = 'tool_call' | 'end_turn' | 'max_tokens' | 'refusal' | 'other'

export interface StepUsage {
  /** All input tokens, including cached ones. */
  inputTokens: number
  /** Portion of inputTokens served from the provider's prompt cache. */
  cachedInputTokens: number
  outputTokens: number
}

export interface StepResponse {
  /** The first tool call, or null if the model answered with text only. */
  toolCall: ToolCall | null
  /** Additional tool calls in the same response (ignored: one action per step). */
  ignoredToolCalls: number
  /** Any plain text the model produced. */
  text: string
  stopReason: StepStopReason
  /** Human-readable refusal explanation when stopReason === 'refusal'. */
  refusal?: string
  usage: StepUsage
  /** Provider's model id as reported in the response. */
  model: string
}

export interface ModelInfo {
  id: string
  displayName?: string
  /** true/false when the provider reports it, undefined when unknown. */
  supportsImages?: boolean
  deprecated?: boolean
}

export type ProviderErrorKind =
  | 'auth' // bad / missing key, no permission
  | 'not_found' // unknown model or endpoint
  | 'rate_limit'
  | 'bad_request'
  | 'server'
  | 'network'
  | 'aborted'
  | 'unknown'

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly kind: ProviderErrorKind,
    readonly status?: number
  ) {
    super(message)
    this.name = 'ProviderError'
  }

  get retryable(): boolean {
    return this.kind === 'rate_limit' || this.kind === 'server' || this.kind === 'network'
  }
}

export interface LLMProvider {
  readonly id: ProviderId
  /** Lists models; doubles as "test connection" because it needs a valid key. */
  listModels(signal?: AbortSignal): Promise<ModelInfo[]>
  /** One agent step: returns the model's chosen tool call. */
  nextAction(request: StepRequest, signal?: AbortSignal): Promise<StepResponse>
}

export interface ProviderCredentials {
  apiKey?: string
  baseUrl?: string
  /** For tests: replaces the global fetch used by the SDK. */
  fetch?: typeof fetch
}
