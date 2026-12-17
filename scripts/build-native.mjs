// Builds the native desktop helper for the current platform.
// macOS: compiles native/macos/DesktopHelper.swift with swiftc into resources/bin/desktop-helper.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'resources', 'bin')
mkdirSync(outDir, { recursive: true })

if (process.platform !== 'darwin') {
  console.log(`[build-native] No native helper for ${process.platform} yet (Phase 3). Skipping.`)
  process.exit(0)
}

const src = join(root, 'native', 'macos', 'DesktopHelper.swift')
const out = join(outDir, 'desktop-helper')
if (existsSync(out) && statSync(out).mtimeMs > statSync(src).mtimeMs && !process.argv.includes('--force')) {
  console.log('[build-native] desktop-helper is up to date.')
  process.exit(0)
}
const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64'
console.log(`[build-native] Compiling desktop-helper (${arch})…`)
execFileSync('swiftc', ['-O', '-target', `${arch}-apple-macos14`, src, '-o', out], { stdio: 'inherit' })
console.log(`[build-native] Wrote ${out}`)
