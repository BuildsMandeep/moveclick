import { describe, expect, it } from 'vitest'
import { AGENT_TOOLS } from '../src/main/agent/tools'
import { createProvider, ProviderError, type StepRequest } from '../src/main/providers'
import type { ProviderId } from '../src/shared/types'
import { mockFetch } from './helpers/mock-fetch'

const KEY = 'sk-proj-TESTKEY1234567890abcdefghijklmnop'

const step: StepRequest = {
  model: 'some-vision-model',
  system: 'You operate a computer.',
  tools: AGENT_TOOLS,
  userText: 'Goal: open Safari',
  image: { data: 'QUJD', mimeType: 'image/jpeg' }
}

function completion(message: Record<string, unknown>, finish_reason: string | null = 'tool_calls', usage?: Record<string, unknown>) {
  return {
    id: 'chatcmpl-1',
    object: 'chat.completion',
    created: 1,
    model: 'some-vision-model',
    choices: [{ index: 0, finish_reason, message: { role: 'assistant', content: null, refusal: null, ...message } }],
    usage: usage ?? { prompt_tokens: 900, completion_tokens: 40, total_tokens: 940, prompt_tokens_details: { cached_tokens: 512 } }
  }
}

const call = (name: string, args: string) => ({ id: 'call_1', type: 'function', function: { name, arguments: args } })

function provider(id: ProviderId, handler: Parameters<typeof mockFetch>[0], extra: { apiKey?: string; baseUrl?: string } = { apiKey: KEY }) {
  const m = mockFetch(handler)
  return { p: createProvider(id, { ...extra, fetch: m.fetch }), requests: m.requests }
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

const okReply = () => ({ json: completion({ tool_calls: [call('click', '{"x":1,"y":2,"reason":"r"}')] }) })

describe('OpenAI-compatible — request', () => {
  it('OpenAI: system + user(text, image data URL), function tools, auto choice, no parallel calls', async () => {
    const { p, requests } = provider('openai', okReply)
    await p.nextAction(step)
    const r = requests[0]!
    expect(r.url).toBe('https://api.openai.com/v1/chat/completions')
    expect(r.headers['authorization']).toBe(`Bearer ${KEY}`)
    expect(r.body.model).toBe('some-vision-model')
    expect(r.body.messages).toEqual([
      { role: 'system', content: 'You operate a computer.' },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Goal: open Safari' },
          { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,QUJD' } }
        ]
      }
    ])
    expect(r.body.tools).toHaveLength(AGENT_TOOLS.length)
    expect(r.body.tools[0]).toEqual({
      type: 'function',
      function: { name: 'click', description: AGENT_TOOLS[0]!.description, parameters: AGENT_TOOLS[0]!.parameters }
    })
    expect(r.body.tool_choice).toBe('auto')
    expect(r.body.parallel_tool_calls).toBe(false)
    expect(r.body.reasoning_effort).toBeUndefined()
    expect(JSON.stringify(r.body)).not.toContain(KEY)
  })

  it('sends reasoning_effort only when set', async () => {
    const { p, requests } = provider('openai', okReply)
    await p.nextAction({ ...step, effort: 'medium' })
    expect(requests[0]!.body.reasoning_effort).toBe('medium')
  })

  it('Gemini uses its OpenAI-compatible endpoint and omits OpenAI-only fields', async () => {
    const { p, requests } = provider('gemini', okReply)
    await p.nextAction(step)
    expect(requests[0]!.url).toBe('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions')
    expect(requests[0]!.body.parallel_tool_calls).toBeUndefined()
  })

  it('Custom endpoint uses the configured base URL and works without a key', async () => {
    const { p, requests } = provider('custom', okReply, { baseUrl: 'http://localhost:1234/v1' })
    await p.nextAction(step)
    expect(requests[0]!.url).toBe('http://localhost:1234/v1/chat/completions')
    expect(requests[0]!.body.parallel_tool_calls).toBeUndefined()
  })

  it('Custom endpoint requires a base URL; OpenAI and Gemini require a key', () => {
    expect(() => createProvider('custom', {})).toThrow(/no base URL/)
    expect(() => createProvider('openai', {})).toThrow(/No OpenAI API key/)
    expect(() => createProvider('gemini', {})).toThrow(/No Google Gemini API key/)
  })

  it('ignores a base URL override for fixed providers', async () => {
    const { p, requests } = provider('openai', okReply, { apiKey: KEY, baseUrl: 'https://evil.example/v1' })
    await p.nextAction(step)
    expect(requests[0]!.url.startsWith('https://api.openai.com/v1/')).toBe(true)
  })
})

describe('OpenAI-compatible — response', () => {
  it('parses the tool call and usage', async () => {
    const { p } = provider('openai', okReply)
    const r = await p.nextAction(step)
    expect(r.toolCall).toEqual({ name: 'click', input: { x: 1, y: 2, reason: 'r' } })
    expect(r.stopReason).toBe('tool_call')
    expect(r.usage).toEqual({ inputTokens: 900, cachedInputTokens: 512, outputTokens: 40 })
  })

  it('reports invalid JSON arguments instead of throwing', async () => {
    const { p } = provider('openai', () => ({ json: completion({ tool_calls: [call('click', '{"x": 1, ')] }) }))
    const r = await p.nextAction(step)
    expect(r.toolCall?.name).toBe('click')
    expect(r.toolCall?.input).toBeNull()
    expect(r.toolCall?.parseError).toMatch(/not valid JSON/)
  })

  it('accepts tool calls reported with finish_reason "stop" (some local servers)', async () => {
    const { p } = provider('custom', () => ({ json: completion({ tool_calls: [call('wait', '{"seconds":1,"reason":"r"}')] }, 'stop') }), {
      baseUrl: 'http://localhost:1234/v1'
    })
    const r = await p.nextAction(step)
    expect(r.stopReason).toBe('tool_call')
    expect(r.toolCall?.name).toBe('wait')
  })

  it('counts extra tool calls and keeps only the first', async () => {
    const { p } = provider('openai', () => ({
      json: completion({ tool_calls: [call('click', '{"x":1,"y":2,"reason":"r"}'), { ...call('wait', '{}'), id: 'call_2' }] })
    }))
    const r = await p.nextAction(step)
    expect(r.toolCall?.name).toBe('click')
    expect(r.ignoredToolCalls).toBe(1)
  })

  it.each([
    [{ refusal: 'I cannot help with that.' }, 'stop', 'I cannot help with that.'],
    [{ content: '' }, 'content_filter', 'The model or its content filter declined this request.']
  ])('reports refusals (%j, %s)', async (message, finish, text) => {
    const { p } = provider('openai', () => ({ json: completion(message, finish) }))
    const r = await p.nextAction(step)
    expect(r.stopReason).toBe('refusal')
    expect(r.refusal).toBe(text)
    expect(r.toolCall).toBeNull()
  })

  it('does not act on a tool call cut off by length', async () => {
    const { p } = provider('openai', () => ({ json: completion({ tool_calls: [call('click', '{"x":1,"y":2,"reason":"r"}')] }, 'length') }))
    const r = await p.nextAction(step)
    expect(r.stopReason).toBe('max_tokens')
    expect(r.toolCall).toBeNull()
  })

  it('handles missing usage (some local servers)', async () => {
    const { p } = provider('custom', () => ({ json: { ...completion({ content: 'hi' }, 'stop'), usage: undefined } }), {
      baseUrl: 'http://localhost:1234/v1'
    })
    const r = await p.nextAction(step)
    expect(r.usage).toEqual({ inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 })
    expect(r.text).toBe('hi')
    expect(r.stopReason).toBe('end_turn')
  })
})

describe('OpenAI-compatible — errors and models', () => {
  const apiError = (status: number, message: string) => ({ status, json: { error: { message, type: 'x', code: null } } })

  it('maps 401 to auth without leaking the key', async () => {
    const { p } = provider('openai', () => apiError(401, `Incorrect API key provided: ${KEY}`))
    const e = await failure(p.nextAction(step))
    expect(e.kind).toBe('auth')
    expect(e.message).not.toContain(KEY)
  })

  it('redacts keys echoed in 400 errors', async () => {
    const { p } = provider('openai', () => apiError(400, `bad thing with ${KEY}`))
    const e = await failure(p.nextAction(step))
    expect(e.kind).toBe('bad_request')
    expect(e.message).not.toContain(KEY)
  })

  it('redacts a custom endpoint key of any format', async () => {
    const odd = 'my-local-secret-token-42'
    const { p } = provider('custom', () => apiError(400, `token ${odd} not allowed`), { apiKey: odd, baseUrl: 'http://localhost:1234/v1' })
    const e = await failure(p.nextAction(step))
    expect(e.message).not.toContain(odd)
  })

  it('lists models sorted by id', async () => {
    const { p, requests } = provider('openai', () => ({
      json: { object: 'list', data: [{ id: 'zeta', object: 'model', created: 1, owned_by: 'x' }, { id: 'alpha', object: 'model', created: 1, owned_by: 'x' }] }
    }))
    expect(await p.listModels()).toEqual([{ id: 'alpha' }, { id: 'zeta' }])
    expect(requests[0]!.url).toBe('https://api.openai.com/v1/models')
  })

  it('explains endpoints without a models list', async () => {
    const { p } = provider('custom', () => apiError(404, 'not found'), { baseUrl: 'http://localhost:1234/v1' })
    const e = await failure(p.listModels())
    expect(e.kind).toBe('not_found')
    expect(e.message).toMatch(/Type the model id manually/)
  })

  it('reports an unreachable server as a network error', async () => {
    const m = { fetch: (async () => { throw new TypeError('fetch failed') }) as unknown as typeof fetch }
    const p = createProvider('custom', { baseUrl: 'http://localhost:9/v1', fetch: m.fetch })
    const e = await failure(p.listModels())
    expect(e.kind).toBe('network')
  })
})
