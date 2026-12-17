import { describe, expect, it } from 'vitest'
import { AGENT_TOOLS } from '../src/main/agent/tools'
import { redactSecrets } from '../src/main/providers/redact'
import { ACTION_NAMES, validateAction } from '../src/shared/actions'

const ctx = { imageWidth: 1280, imageHeight: 720 }

/** Builds a plausible argument value from a JSON-schema property. */
function sample(name: string, prop: any): unknown {
  if (prop.enum) return prop.enum[0]
  switch (prop.type) {
    case 'integer':
      return 10
    case 'number':
      return 1
    case 'boolean':
      return name === 'sensitive' ? false : true
    case 'string':
      return ({ keys: 'cmd+l', name: 'Safari', text: 'hello', summary: 'done', reason: 'because', notes: 'n' } as Record<string, string>)[name] ?? 'x'
  }
  throw new Error(`no sample for ${name}`)
}

describe('agent tool definitions', () => {
  it('offer exactly the actions the validator knows — nothing more (no shell)', () => {
    expect(AGENT_TOOLS.map((t) => t.name).sort()).toEqual([...ACTION_NAMES].sort())
  })

  it('are strict objects with descriptions', () => {
    for (const t of AGENT_TOOLS) {
      expect(t.description.length, t.name).toBeGreaterThan(20)
      expect(t.parameters.type).toBe('object')
      expect(t.parameters.additionalProperties).toBe(false)
      for (const r of t.parameters.required ?? []) expect(t.parameters.properties, `${t.name}.${r}`).toHaveProperty(r)
    }
  })

  it.each(AGENT_TOOLS.map((t) => [t.name, t] as const))('%s: a schema-shaped call passes validation', (name, tool) => {
    const input = Object.fromEntries(Object.entries(tool.parameters.properties).map(([k, v]) => [k, sample(k, v)]))
    const r = validateAction(name, input, ctx)
    expect(r.ok ? 'ok' : r.error).toBe('ok')
  })

  it.each(AGENT_TOOLS.map((t) => [t.name, t] as const))('%s: fields the schema calls optional are optional in the validator', (name, tool) => {
    const required = new Set(tool.parameters.required ?? [])
    const minimal = Object.fromEntries(
      Object.entries(tool.parameters.properties)
        .filter(([k]) => required.has(k))
        .map(([k, v]) => [k, sample(k, v)])
    )
    const r = validateAction(name, minimal, ctx)
    expect(r.ok ? 'ok' : r.error).toBe('ok')
  })
})

describe('redactSecrets', () => {
  it.each([
    ['sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123'],
    ['sk-proj-abcdefghijklmnopqrstuvwxyz0123456789'],
    ['sk-abcdefghijklmnopqrstuvwxyz012345'],
    ['AIzaSyA1234567890abcdefghijklmnopqrstuv']
  ])('removes %s', (key) => {
    const out = redactSecrets(`error: key ${key} is invalid`)
    expect(out).not.toContain(key)
    expect(out).toContain('[REDACTED]')
  })

  it('removes bearer tokens and key=value pairs but keeps the label', () => {
    expect(redactSecrets('Authorization: Bearer abc.def.ghijklmnop123')).toBe('Authorization: Bearer [REDACTED]')
    expect(redactSecrets('{"api_key": "zzzzzzzzzzzz"}')).toBe('{"api_key": "[REDACTED]"}')
    expect(redactSecrets('x-api-key=qqqqqqqqqqqq')).toBe('x-api-key=[REDACTED]')
  })

  it('removes explicitly known secrets of any shape', () => {
    expect(redactSecrets('token local-thing-99 rejected', ['local-thing-99'])).toBe('token [REDACTED] rejected')
  })

  it('leaves normal text alone and ignores very short "secrets"', () => {
    const text = 'Could not click the Submit button at (10, 20); task-runner skipped.'
    expect(redactSecrets(text, ['abc', undefined, ''])).toBe(text)
  })
})
