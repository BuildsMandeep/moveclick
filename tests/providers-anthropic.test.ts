import { describe, expect, it } from 'vitest'
import { AGENT_TOOLS } from '../src/main/agent/tools'
import { createProvider, ProviderError, type StepRequest } from '../src/main/providers'
import { mockFetch } from './helpers/mock-fetch'

const KEY = 'sk-ant-api03-TESTKEY1234567890abcdefghijklmnop'

const step: StepRequest = {
  model: 'test-model-id',
  system: 'You operate a computer.',
  tools: AGENT_TOOLS,
  userText: 'Goal: open Safari',
  image: { data: 'QUJD', mimeType: 'image/jpeg' }
}

function message(overrides: Record<string, unknown> = {}) {
  return {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'test-model-id',
    content: [
      { type: 'text', text: 'Clicking the Safari icon.' },
      { type: 'tool_use', id: 'toolu_1', name: 'click', input: { x: 10, y: 20, reason: 'open Safari' } }
    ],
    stop_reason: 'tool_use',
    stop_sequence: null,
    stop_details: null,
    usage: { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 1000, cache_creation_input_tokens: 20 },
    ...overrides
  }
}

function provider(handler: Parameters<typeof mockFetch>[0]) {
  const m = mockFetch(handler)
  return { p: createProvider('anthropic', { apiKey: KEY, fetch: m.fetch }), requests: m.requests }
}

async function failure(promise: Promise<unknown>): Promise<ProviderError> {
  try {
    await promise
  } catch (e) {
    expect(e).toBeInstanceOf(ProviderError)
    return e as ProviderError
  }
  throw new Error('expected a ProviderError')
}

describe('AnthropicProvider.nextAction — request', () => {
  it('sends one stateless Messages request with tools, cached system prompt and the screenshot', async () => {
    const { p, requests } = provider(() => ({ json: message() }))
    await p.nextAction(step)
    expect(requests).toHaveLength(1)
    const r = requests[0]!
    expect(r.method).toBe('POST')
    expect(r.url).toBe('https://api.anthropic.com/v1/messages')
    // SDK v1 sends the API key as a bearer token.
    expect(r.headers['authorization']).toBe(`Bearer ${KEY}`)
    expect(r.body.model).toBe('test-model-id')
    expect(r.body.max_tokens).toBe(16000)
    expect(r.body.system).toEqual([{ type: 'text', text: 'You operate a computer.', cache_control: { type: 'ephemeral' } }])
    expect(r.body.tool_choice).toEqual({ type: 'auto', disable_parallel_tool_use: true })
    expect(r.body.tools).toHaveLength(AGENT_TOOLS.length)
    expect(r.body.tools[0]).toEqual({ name: 'click', description: AGENT_TOOLS[0]!.description, input_schema: AGENT_TOOLS[0]!.parameters })
    expect(r.body.messages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'QUJD' } },
          { type: 'text', text: 'Goal: open Safari' }
        ]
      }
    ])
    // Nothing the user didn't choose: no thinking/effort overrides, no hardcoded model.
    expect(r.body.output_config).toBeUndefined()
    expect(r.body.thinking).toBeUndefined()
    expect(JSON.stringify(r.body)).not.toContain(KEY)
  })

  it('sends effort only when the user set one', async () => {
    const { p, requests } = provider(() => ({ json: message() }))
    await p.nextAction({ ...step, effort: 'low' })
    await p.nextAction({ ...step, effort: '' })
    expect(requests[0]!.body.output_config).toEqual({ effort: 'low' })
    expect(requests[1]!.body.output_config).toBeUndefined()
  })

  it('works without an image (text-only step)', async () => {
    const { p, requests } = provider(() => ({ json: message() }))
    await p.nextAction({ ...step, image: undefined })
    expect(requests[0]!.body.messages[0].content).toEqual([{ type: 'text', text: 'Goal: open Safari' }])
  })
})

describe('AnthropicProvider.nextAction — response', () => {
  it('returns the tool call, text and full usage including cache', async () => {
    const { p } = provider(() => ({ json: message() }))
    const r = await p.nextAction(step)
    expect(r.toolCall).toEqual({ name: 'click', input: { x: 10, y: 20, reason: 'open Safari' } })
    expect(r.text).toBe('Clicking the Safari icon.')
    expect(r.stopReason).toBe('tool_call')
    expect(r.ignoredToolCalls).toBe(0)
    expect(r.usage).toEqual({ inputTokens: 1120, cachedInputTokens: 1000, outputTokens: 50 })
    expect(r.model).toBe('test-model-id')
  })

  it('keeps only the first of several tool calls', async () => {
    const extra = { type: 'tool_use', id: 'toolu_2', name: 'type_text', input: { text: 'x', reason: 'r' } }
    const { p } = provider(() => ({ json: message({ content: [...message().content, extra] }) }))
    const r = await p.nextAction(step)
    expect(r.toolCall?.name).toBe('click')
    expect(r.ignoredToolCalls).toBe(1)
  })

  it('returns text-only answers with no tool call', async () => {
    const { p } = provider(() => ({ json: message({ content: [{ type: 'text', text: 'I am done?' }], stop_reason: 'end_turn' }) }))
    const r = await p.nextAction(step)
    expect(r.toolCall).toBeNull()
    expect(r.stopReason).toBe('end_turn')
    expect(r.text).toBe('I am done?')
  })

  it('reports refusals with their explanation and never returns their tool call', async () => {
    const { p } = provider(() => ({
      json: message({ stop_reason: 'refusal', stop_details: { type: 'refusal', category: 'cyber', explanation: 'Declined: cyber.' } })
    }))
    const r = await p.nextAction(step)
    expect(r.stopReason).toBe('refusal')
    expect(r.refusal).toBe('Declined: cyber.')
    expect(r.toolCall).toBeNull()
  })

  it('does not act on a tool call cut off by max_tokens', async () => {
    const { p } = provider(() => ({ json: message({ stop_reason: 'max_tokens' }) }))
    const r = await p.nextAction(step)
    expect(r.stopReason).toBe('max_tokens')
    expect(r.toolCall).toBeNull()
  })
})

describe('AnthropicProvider — errors', () => {
  const apiError = (status: number, msg: string) => ({
    status,
    json: { type: 'error', error: { type: 'x', message: msg } }
  })

  it('requires a key', () => {
    expect(() => createProvider('anthropic', {})).toThrow(ProviderError)
  })

  it('maps 401 to auth without leaking the key', async () => {
    const { p } = provider(() => apiError(401, `invalid x-api-key ${KEY}`))
    const e = await failure(p.nextAction(step))
    expect(e.kind).toBe('auth')
    expect(e.retryable).toBe(false)
    expect(e.message).not.toContain(KEY)
  })

  it('maps 404 (unknown model) to not_found', async () => {
    const { p } = provider(() => apiError(404, 'model: test-model-id'))
    const e = await failure(p.nextAction(step))
    expect(e.kind).toBe('not_found')
    expect(e.message).toContain('check the model id')
  })

  it('redacts the key from 400 messages', async () => {
    const { p } = provider(() => apiError(400, `bad request, key was ${KEY}`))
    const e = await failure(p.nextAction(step))
    expect(e.kind).toBe('bad_request')
    expect(e.message).toContain('[REDACTED]')
    expect(e.message).not.toContain(KEY)
  })

  it('retries 429 and 5xx, then succeeds', async () => {
    const { p, requests } = provider((_r, i) => (i === 0 ? apiError(429, 'slow down') : i === 1 ? apiError(529, 'overloaded') : { json: message() }))
    const r = await p.nextAction(step)
    expect(r.toolCall?.name).toBe('click')
    expect(requests).toHaveLength(3)
  })

  it('gives up after retries with a retryable error kind', async () => {
    const { p, requests } = provider(() => apiError(429, 'slow down'))
    const e = await failure(p.nextAction(step))
    expect(e.kind).toBe('rate_limit')
    expect(e.retryable).toBe(true)
    expect(requests).toHaveLength(3) // 1 + 2 retries
  })

  it('reports cancellation as aborted', async () => {
    const ac = new AbortController()
    ac.abort()
    const { p } = provider(() => ({ json: message() }))
    const e = await failure(p.nextAction(step, ac.signal))
    expect(e.kind).toBe('aborted')
  })
})

describe('AnthropicProvider.listModels', () => {
  const model = (id: string, extra: Record<string, unknown> = {}) => ({
    type: 'model',
    id,
    display_name: id.toUpperCase(),
    created_at: '2026-01-01T00:00:00Z',
    lifecycle: 'active',
    capabilities: { image_input: { supported: true } },
    ...extra
  })

  it('follows pagination, drops retired models and reports image support', async () => {
    const { p, requests } = provider((req) =>
      req.url.includes('after_id')
        ? { json: { data: [model('c', { lifecycle: 'retired' }), model('d', { capabilities: null })], has_more: false, first_id: 'c', last_id: 'd' } }
        : { json: { data: [model('a'), model('b', { lifecycle: 'deprecated', capabilities: { image_input: { supported: false } } })], has_more: true, first_id: 'a', last_id: 'b' } }
    )
    const models = await p.listModels()
    expect(requests).toHaveLength(2)
    expect(requests[0]!.url).toContain('/v1/models')
    expect(models).toEqual([
      { id: 'a', displayName: 'A', supportsImages: true, deprecated: false },
      { id: 'b', displayName: 'B', supportsImages: false, deprecated: true },
      { id: 'd', displayName: 'D', supportsImages: undefined, deprecated: false }
    ])
  })

  it('surfaces a bad key as auth (this is the "test connection" path)', async () => {
    const { p } = provider(() => ({ status: 401, json: { type: 'error', error: { type: 'authentication_error', message: 'invalid' } } }))
    expect((await failure(p.listModels())).kind).toBe('auth')
  })
})
