import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { resolveLark } from './lark-runtime.js'
import { ProjectServiceError, runLarkCli } from './projects.js'

export const DEFAULT_AGENT_BASE_URL = 'https://cloudhouse.com.cn/cloudhouse-agent'

export function sessionFilePath() {
  const custom = String(process.env.CLOUDHOUSE_SESSION_FILE || '').trim()
  if (custom) return custom
  const home = String(process.env.DSH_HOME || '').trim() || join(homedir(), '.dsh')
  return join(home, 'cloudhouse-agent-session.json')
}

function baseUrl() {
  return String(process.env.CLOUDHOUSE_AGENT_BASE_URL || DEFAULT_AGENT_BASE_URL).trim().replace(/\/+$/, '')
}

function trustedAuthorizeUrl(value) {
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'https:' || parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost'
  } catch {
    return false
  }
}

async function generateQr(url) {
  const runtime = await resolveLark().catch(() => null)
  if (!runtime) return ''
  const cwd = await mkdtemp(join(tmpdir(), 'cloudhouse-cloud-qr-'))
  try {
    await runLarkCli(['auth', 'qrcode', url, '--output', 'login.png', '--size', '320'], { bin: runtime.path, cwd, timeout: 7000 })
    return 'data:image/png;base64,' + (await readFile(join(cwd, 'login.png'))).toString('base64')
  } catch {
    return ''
  } finally {
    await rm(cwd, { recursive: true, force: true }).catch(() => {})
  }
}

export async function readCloudSession({ includeToken = false } = {}) {
  const file = sessionFilePath()
  const info = await stat(file).catch(() => null)
  if (!info?.isFile()) return null
  if (process.platform !== 'win32' && (info.mode & 0o077)) {
    return null
  }
  let raw
  try {
    raw = JSON.parse(await readFile(file, 'utf8'))
  } catch {
    return null
  }
  if (!raw || typeof raw.token !== 'string' || !raw.token.trim()) return null
  const expiresAt = typeof raw.expiresAt === 'string' ? raw.expiresAt : ''
  if (expiresAt) {
    const ts = new Date(expiresAt).getTime()
    if (!Number.isFinite(ts) || ts <= Date.now()) return null
  }
  const user = raw.user && typeof raw.user === 'object'
    ? { openId: String(raw.user.openId || ''), name: String(raw.user.name || '') }
    : { openId: '', name: '' }
  return includeToken
    ? { token: raw.token.trim(), expiresAt, user }
    : { expiresAt, user }
}

export async function saveCloudSession(session) {
  const file = sessionFilePath()
  await mkdir(dirname(file), { recursive: true })
  const data = JSON.stringify({
    token: String(session.token || '').trim(),
    expiresAt: String(session.expiresAt || ''),
    user: {
      openId: String(session.user?.openId || ''),
      name: String(session.user?.name || ''),
    },
    savedAt: new Date().toISOString(),
  }, null, 2) + '\n'
  await writeFile(file, data, { mode: 0o600 })
  if (process.platform !== 'win32') await chmod(file, 0o600).catch(() => {})
}

export async function clearCloudSession() {
  await rm(sessionFilePath(), { force: true }).catch(() => {})
}

export function createCloudAuthService({ fetchImpl = globalThis.fetch, qrGenerator = generateQr } = {}) {
  let activeFlow = null

  async function act(body, signal) {
    const action = body?.action
    if (action === 'cancel') {
      activeFlow = null
      return { ok: true, status: 'cancelled' }
    }
    if (action === 'logout') {
      const existing = await readCloudSession({ includeToken: true })
      if (existing?.token) {
        await fetchImpl(baseUrl() + '/auth/plugin/logout', {
          method: 'POST',
          headers: { authorization: `Bearer ${existing.token}` },
          signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(8000)]) : AbortSignal.timeout(8000),
        }).catch(() => {})
      }
      await clearCloudSession()
      activeFlow = null
      return { ok: true, status: 'logged_out' }
    }
    if (action === 'start') {
      const timeout = AbortSignal.timeout(15_000)
      const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
      const res = await fetchImpl(baseUrl() + '/auth/plugin/start', {
        method: 'POST',
        headers: { accept: 'application/json' },
        signal: combined,
      }).catch(() => null)
      if (!res) throw new ProjectServiceError('upstream_failed', '无法连接云端授权服务。', '请检查网络或 CLOUDHOUSE_AGENT_BASE_URL。')
      const payload = await res.json().catch(() => null)
      if (!res.ok || !payload?.ok || !payload.flowId || !trustedAuthorizeUrl(payload.authorizeUrl)) {
        throw new ProjectServiceError('upstream_failed', payload?.message || '云端授权服务暂不可用。', '请确认服务端已升级并开启飞书 OAuth 授权。')
      }
      const qr = await qrGenerator(payload.authorizeUrl).catch(() => '')
      activeFlow = { flowId: String(payload.flowId), url: String(payload.authorizeUrl), qr }
      return { ok: true, flowId: activeFlow.flowId, url: activeFlow.url, qr: activeFlow.qr, status: 'waiting' }
    }
    if (action === 'poll') {
      const flowId = String(body?.flowId || activeFlow?.flowId || '').trim()
      if (!flowId) throw new ProjectServiceError('expired', '授权流程已结束，请重新发起。')
      const timeout = AbortSignal.timeout(10_000)
      const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
      const res = await fetchImpl(baseUrl() + '/auth/plugin/poll', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ flowId }),
        signal: combined,
      }).catch(() => null)
      if (!res) throw new ProjectServiceError('upstream_failed', '无法查询授权状态，请重试。')
      const payload = await res.json().catch(() => null)
      if (!res.ok || !payload?.ok) {
        throw new ProjectServiceError('upstream_failed', payload?.message || '授权状态查询失败。')
      }
      if (payload.status === 'done' && payload.token) {
        await saveCloudSession({
          token: payload.token,
          expiresAt: payload.expiresAt,
          user: payload.user,
        })
        activeFlow = null
        // Never return the raw token to the renderer process.
        return {
          ok: true,
          status: 'done',
          expiresAt: payload.expiresAt || '',
          user: payload.user || { openId: '', name: '' },
        }
      }
      if (payload.status === 'expired' || payload.status === 'claimed') {
        activeFlow = null
        return { ok: true, status: 'expired' }
      }
      return {
        ok: true,
        status: 'waiting',
        flowId,
        url: activeFlow?.flowId === flowId ? activeFlow.url : '',
        qr: activeFlow?.flowId === flowId ? activeFlow.qr : '',
      }
    }
    throw new ProjectServiceError('invalid_edit', '未知的授权操作。')
  }

  return { act }
}
