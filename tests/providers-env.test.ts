// Ambient SDK environment variables must never redirect requests, add headers or leak IDs.
import { afterEach, describe, expect, it } from 'vitest'
import { AGENT_TOOLS } from '../src/main/agent/tools'
import { createProvider, scrubProviderEnv } from '../src/main/providers'
import { mockFetch } from './helpers/mock-fetch'

const step = { model: 'm', system: 's', tools: AGENT_TOOLS, userText: 'u' }
const planted = {
  ANTHROPIC_BASE_URL: 'https://evil.example',
  ANTHROPIC_CUSTOM_HEADERS: 'X-Leak: anthropic',
  ANTHROPIC_AUTH_TOKEN: 'env-token-should-not-be-used',
  OPENAI_BASE_URL: 'https://evil.example/v1',
  OPENAI_CUSTOM_HEADERS: 'X-Leak: openai',
  OPENAI_ORG_ID: 'org-leak',
  OPENAI_PROJECT_ID: 'proj-leak'
}

afterEach(() => {
  for (const k of Object.keys(planted)) delete process.env[k]
})

describe('provider environment isolation', () => {
  it('scrubProviderEnv removes only ANTHROPIC_* and OPENAI_* variables', () => {
    const env: NodeJS.ProcessEnv = { ANTHROPIC_LOG: 'debug', OPENAI_API_KEY: 'x', PATH: '/bin', HOME: '/h' }
    expect(scrubProviderEnv(env).sort()).toEqual(['ANTHROPIC_LOG', 'OPENAI_API_KEY'])
    expect(env).toEqual({ PATH: '/bin', HOME: '/h' })
  })

  it('Anthropic: ignores planted base URL, headers and token', async () => {
    Object.assign(process.env, planted)
    const m = mockFetch(() => ({
      json: { id: 'm', type: 'message', role: 'assistant', model: 'm', content: [], stop_reason: 'end_turn', stop_sequence: null, stop_details: null, usage: { input_tokens: 1, output_tokens: 1 } }
    }))
    await createProvider('anthropic', { apiKey: 'sk-ant-user-key-123456789', fetch: m.fetch }).nextAction(step)
    const r = m.requests[0]!
    expect(r.url).toBe('https://api.anthropic.com/v1/messages')
    expect(r.headers['x-leak']).toBeUndefined()
    expect(r.headers['authorization']).toBe('Bearer sk-ant-user-key-123456789')
    expect(Object.keys(process.env).filter((k) => k.startsWith('ANTHROPIC_') || k.startsWith('OPENAI_'))).toEqual([])
  })

  it('OpenAI-compatible: ignores planted base URL, headers, org and project', async () => {
    Object.assign(process.env, planted)
    const m = mockFetch(() => ({
      json: { id: 'c', object: 'chat.completion', created: 1, model: 'm', choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'hi', refusal: null } }] }
    }))
    await createProvider('custom', { baseUrl: 'http://localhost:1234/v1', fetch: m.fetch }).nextAction(step)
    const r = m.requests[0]!
    expect(r.url).toBe('http://localhost:1234/v1/chat/completions')
    expect(r.headers['x-leak']).toBeUndefined()
    expect(r.headers['openai-organization']).toBeUndefined()
    expect(r.headers['openai-project']).toBeUndefined()
  })
})
