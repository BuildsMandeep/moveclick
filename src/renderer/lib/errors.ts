// Errors from window.agent arrive as Error("[code] message"): contextBridge keeps only the message,
// so the preload puts the ErrorCode in front of it (src/preload/index.ts).

const CODED = /^\[([a-z_]+)\] /

/** Electron can prefix rejected invoke errors with "Error invoking remote method '…': Error: ". */
const ELECTRON_PREFIX = /^Error invoking remote method '[^']*': (?:\w+: )?/

function rawMessage(e: unknown): string {
  return (e instanceof Error ? e.message : String(e)).replace(ELECTRON_PREFIX, '')
}

/** The ErrorCode of an error thrown by window.agent, or "internal" for anything else. */
export function errorCode(e: unknown): string {
  return CODED.exec(rawMessage(e))?.[1] ?? 'internal'
}

/** The message to show the user, without the code. */
export function errorText(e: unknown): string {
  return rawMessage(e).replace(CODED, '')
}
