// The provider SDKs silently read ambient environment variables: ANTHROPIC_BASE_URL,
// ANTHROPIC_CUSTOM_HEADERS (always, no option disables it), ANTHROPIC_OPEN_TELEMETRY*,
// OPENAI_ORG_ID / OPENAI_PROJECT_ID, *_LOG, credential profiles, … This is a BYOK app:
// keys and endpoints come only from the user's settings, so those variables must never
// redirect requests, add headers, or export telemetry. We remove them from this process.

const AMBIENT_PREFIXES = ['ANTHROPIC_', 'OPENAI_']

/** Removes provider SDK variables from `env` (default: process.env). Returns the removed names. */
export function scrubProviderEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  const removed: string[] = []
  for (const name of Object.keys(env)) {
    if (AMBIENT_PREFIXES.some((p) => name.startsWith(p))) {
      delete env[name]
      removed.push(name)
    }
  }
  return removed
}
