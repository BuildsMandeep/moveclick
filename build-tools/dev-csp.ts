// Development only: lets the React Fast Refresh preamble run under our strict CSP.
//
// @vitejs/plugin-react adds a small inline <script type="module"> to each page in dev. The pages'
// CSP is `script-src 'self'`, which blocks inline scripts, and loosening it to 'unsafe-inline'
// would allow any inline script. Instead, this adds the sha256 hash of each inline script that
// Vite itself put in the page, so exactly those run and nothing else. Built pages have no inline
// scripts and keep the CSP unchanged.

import { createHash } from 'node:crypto'
import type { Plugin } from 'vite'

const INLINE_SCRIPT = /<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi
const CSP_META = /(<meta\s+http-equiv="Content-Security-Policy"\s+content=")([^"]*)(")/i

/** Adds 'sha256-…' sources for every inline script in `html` to the CSP meta tag's script-src. */
export function allowInlineScripts(html: string): string {
  const hashes = [...html.matchAll(INLINE_SCRIPT)]
    .map((m) => m[1] ?? '')
    .filter((body) => body.trim() !== '')
    .map((body) => `'sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}'`)
  if (hashes.length === 0) return html
  return html.replace(CSP_META, (_all, start: string, policy: string, end: string) => {
    const directives = policy.split(';').map((d) => d.trim())
    const at = directives.findIndex((d) => d.split(/\s+/)[0] === 'script-src')
    if (at === -1) throw new Error('dev-csp: the page CSP has no script-src directive.')
    const existing = new Set(directives[at]!.split(/\s+/))
    directives[at] = [directives[at], ...hashes.filter((h) => !existing.has(h))].join(' ')
    return `${start}${directives.filter(Boolean).join('; ')}${end}`
  })
}

export function devCsp(): Plugin {
  return {
    name: 'moveclick:dev-csp',
    apply: 'serve',
    transformIndexHtml: {
      // After every other plugin has added its tags.
      order: 'post',
      handler: (html) => allowInlineScripts(html)
    }
  }
}
