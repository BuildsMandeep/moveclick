// Fake native helper used to test HelperClient's protocol handling.
import { createInterface } from 'node:readline'

const out = (o) => process.stdout.write(JSON.stringify(o) + '\n')

createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, cmd, args } = JSON.parse(line)
  switch (cmd) {
    case 'echo':
      return out({ id, ok: true, result: args })
    case 'pid':
      return out({ id, ok: true, result: process.pid })
    case 'fail':
      return out({ id, ok: false, error: 'something broke' })
    case 'perm':
      return out({ id, ok: false, error: 'Accessibility permission not granted' })
    case 'noise':
      process.stdout.write('not json at all\n')
      return out({ id, ok: true, result: 'after-noise' })
    case 'hang':
      return // never answers
    case 'crash':
      process.stderr.write('fatal: boom\n')
      return setTimeout(() => process.exit(3), 10)
  }
})
