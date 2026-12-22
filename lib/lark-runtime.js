import { execFile } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const windows = process.platform === 'win32'
const exe = windows ? 'lark-cli.exe' : 'lark-cli'

function extraDirs() {
  const home = homedir()
  if (windows) {
    return [
      process.env.APPDATA && join(process.env.APPDATA, 'npm'),
      process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs', 'lark-cli'),
      join(home, '.local', 'bin'),
    ].filter(Boolean)
  }
  return [
    '/opt/homebrew/bin',
    '/usr/local/bin',
    join(home, '.local', 'bin'),
    join(home, '.npm-global', 'bin'),
    join(home, '.volta', 'bin'),
    join(home, '.asdf', 'shims'),
    join(home, '.fnm', 'current', 'bin'),
  ]
}

export function cliEnvironment() {
  return {
    ...process.env, LARK_CLI_NO_PROXY_WARN: '1',
    LARKSUITE_CLI_NO_UPDATE_NOTIFIER: '1', LARKSUITE_CLI_NO_SKILLS_NOTIFIER: '1',
  }
}

// Run the official binary directly so cancelling a scan also stops device polling.
async function findLark() {
  const candidates = new Set()
  const dirs = [...(process.env.PATH || '').split(delimiter), ...extraDirs()]
  for (const dir of dirs) {
    if (!isAbsolute(dir)) continue
    candidates.add(join(dir, exe))
    if (windows) candidates.add(join(dir, 'node_modules', '@larksuite', 'cli', 'bin', exe))
  }
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue
    try {
      const real = realpathSync(candidate)
      const path = real.replaceAll('\\', '/').endsWith('/@larksuite/cli/scripts/run.js')
        ? join(dirname(real), '..', 'bin', exe) : candidate
      const { stdout } = await run(path, ['--version'], { timeout: 5000, windowsHide: true, env: cliEnvironment() })
      const match = stdout.match(/lark-cli version v?(1\.(\d+)\.(\d+))\b/i)
      if (!match || (Number(match[2]) === 0 && Number(match[3]) < 101)) continue
      return { path, version: match[1], source: 'system' }
    } catch { /* a GUI runtime may not have Node on PATH for npm launchers */ }
  }
  throw Object.assign(new Error('lark-cli unavailable'), { code: 'ENOENT' })
}

let runtime
export function resolveLark(refresh = false) {
  if (refresh || !runtime) runtime = findLark().catch(error => { runtime = null; throw error })
  return runtime
}

// drive:file:upload backs base +record-upload-attachment for the reimbursement panel.
export const projectScopes = ['base:table:read', 'base:field:read', 'base:record:read', 'base:record:update', 'base:record:create', 'drive:file:upload']

export function userIdentity(status) {
  const user = status?.identities?.user
  const scopes = new Set(String(user?.scope || '').split(/[\s,]+/))
  const available = Boolean(user?.available && user.openId && user.verified !== false)
  const grants = scope => available && scopes.has(scope)
  return {
    available,
    openId: available ? user.openId : '',
    name: available ? user.userName || '' : '',
    canRead: grants('base:table:read') && grants('base:record:read'),
    canCreate: grants('base:field:read') && grants('base:record:create'),
    canUpdate: grants('base:field:read') && grants('base:record:update'),
    canUploadAttachment: grants('drive:file:upload'),
  }
}
