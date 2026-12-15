import { execFileSync } from 'node:child_process'

const isWin = process.platform === 'win32'
const candidates = isWin ? [['py', '-3'], ['python'], ['python3']] : [['python3'], ['python']]

let selected
for (const [cmd, ...prefix] of candidates) {
  try {
    execFileSync(cmd, [...prefix, '--version'], { stdio: 'ignore' })
    selected = { cmd, prefix }
    break
  } catch {}
}

if (!selected) {
  console.error('Python 3 is required to run workflow tests.')
  process.exit(1)
}

execFileSync(
  selected.cmd,
  [...selected.prefix, '-B', '-m', 'unittest', 'discover', '-s', 'test', '-p', 'test_*.py'],
  { stdio: 'inherit' },
)
