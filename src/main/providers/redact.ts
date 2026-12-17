// Removes secrets from any text before it reaches logs, task history, error reports or the UI.

const PATTERNS: RegExp[] = [
  /sk-ant-[A-Za-z0-9_-]{8,}/g, // Anthropic
  /sk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{16,}/g, // OpenAI-style
  /AIza[0-9A-Za-z_-]{30,}/g, // Google API keys
  /(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, // Authorization headers
  /((?:x-api-key|api[_-]?key|authorization)["']?\s*[:=]\s*["']?)[^\s"',}]{8,}/gi // key=value / JSON
]

const MASK = '[REDACTED]'

/** Redact known key formats plus any exact secrets passed in (e.g. the user's custom-endpoint key). */
export function redactSecrets(text: string, knownSecrets: Array<string | undefined> = []): string {
  let out = text
  for (const s of knownSecrets) {
    // Very short strings would redact ordinary words; real keys are long.
    if (s && s.length >= 8) out = out.split(s).join(MASK)
  }
  for (const re of PATTERNS) {
    out = out.replace(re, (_match, prefix?: string) => (typeof prefix === 'string' ? prefix + MASK : MASK))
  }
  return out
}
