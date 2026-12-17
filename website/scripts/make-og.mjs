// Renders scripts/og.html to public/og.png with a locally installed Google Chrome (macOS path).
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const chrome = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const html = fileURLToPath(new URL('./og.html', import.meta.url))
const out = fileURLToPath(new URL('../public/og.png', import.meta.url))
execFileSync(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--window-size=1200,630',
  '--virtual-time-budget=5000', `--screenshot=${out}`, `file://${html}`], { stdio: 'ignore' })
console.log(`wrote ${out}`)
