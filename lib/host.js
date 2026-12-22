import { readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createAccountService } from './account.js'
import { createNodeWriter } from './node-writes.js'
import { createProjectLoader, ProjectServiceError } from './projects.js'
import { checkInvoiceDuplicate, createExpenseWriter } from './expense-writes.js'
import { notifyExpenseSubmitted, rasterizePdf, recognitionStatus, recognizeInvoice } from './expense-service.js'
import { createCloudAuthService } from './cloud-session.js'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const name = 'cloudhouse-workbench'
export const inject = ['skills']
export const PROJECTS_API_PATH = '/api/cloudhouse/projects'
export const EXPENSES_API_PATH = '/api/cloudhouse/expenses'
export const EXPENSE_RECOGNIZE_PATH = '/api/cloudhouse/expenses/recognize'
export const EXPENSE_DEDUP_PATH = '/api/cloudhouse/expenses/dedup'
export const EXPENSE_AUTH_PATH = '/api/cloudhouse/expenses/auth'

const ACCOUNT_API_PATH = '/api/cloudhouse/account'
const UPDATE_API_PATH = '/api/cloudhouse/update'
const REPO_LATEST_RELEASE_API = 'https://api.github.com/repos/cloudhouse-org/dsh-cloudhouse-personal-workspace/releases/latest'
const REPO_RELEASES_PREFIX = 'https://github.com/cloudhouse-org/dsh-cloudhouse-personal-workspace/releases'
const UPDATE_CACHE_TTL_MS = 6 * 3600_000
const UPDATE_MISS_TTL_MS = 15 * 60_000

const currentPkgVersion = (() => {
  try {
    return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version || '0.0.0'
  } catch {
    return '0.0.0'
  }
})()

export function isNewerVersion(latestRaw, currentRaw) {
  const parse = raw => {
    const match = String(raw || '').trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/)
    if (!match) return null
    return { parts: [Number(match[1]), Number(match[2]), Number(match[3])], pre: match[4] || '' }
  }
  const latest = parse(latestRaw)
  const current = parse(currentRaw)
  if (!latest || !current) return false
  for (let i = 0; i < 3; i++) {
    if (latest.parts[i] !== current.parts[i]) return latest.parts[i] > current.parts[i]
  }
  // Stable release is newer than pre-release of the same major.minor.patch.
  if (Boolean(current.pre) !== Boolean(latest.pre)) return Boolean(current.pre)
  return false
}

export function createUpdateChecker({
  currentVersion = currentPkgVersion,
  fetchImpl = globalThis.fetch,
  ttlMs = UPDATE_CACHE_TTL_MS,
  missTtlMs = UPDATE_MISS_TTL_MS,
} = {}) {
  let cached = null
  let inflight = null

  return async function check(signal, { refresh = false } = {}) {
    const now = Date.now()
    const activeTtl = cached?.value?.hasUpdate ? ttlMs : missTtlMs
    if (!refresh && cached && now - cached.ts < activeTtl) return cached.value
    if (!refresh && inflight) return inflight

    const fallback = { ok: true, current: currentVersion, hasUpdate: false }
    if (typeof fetchImpl !== 'function') return fallback

    inflight = (async () => {
      const timeout = AbortSignal.timeout(4000)
      const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
      try {
        const res = await fetchImpl(REPO_LATEST_RELEASE_API, {
          signal: combined,
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': 'dsh-cloudhouse-personal-workspace/' + currentVersion,
          },
        })
        if (!res?.ok) return fallback
        const payload = await res.json()
        const latest = String(payload?.tag_name || '').trim().replace(/^v/i, '')
        const rawUrl = String(payload?.html_url || '')
        const url = rawUrl.startsWith(REPO_RELEASES_PREFIX) ? rawUrl : ''
        const hasUpdate = Boolean(latest && url && isNewerVersion(latest, currentVersion))
        const value = hasUpdate
          ? { ok: true, current: currentVersion, latest, hasUpdate: true, url }
          : fallback
        cached = { ts: Date.now(), value }
        return value
      } catch {
        return fallback
      } finally {
        inflight = null
      }
    })()

    return inflight
  }
}

function errorStatus(code) {
  if (code === 'invalid_edit') return 400
  if (code === 'conflict' || code === 'busy') return 409
  if (code === 'not_configured') return 401
  if (code === 'invalid_url') return 400
  if (code === 'auth_required') return 401
  if (code === 'permission_denied') return 403
  if (code === 'cli_missing') return 503
  return 502
}

export function registerProjectRoutes(ctx, loader = createProjectLoader(), { updateChecker = createUpdateChecker() } = {}) {
  if (!ctx?.connection?.fetch?.register) return
  const lifetime = new AbortController()
  const pending = new Set()
  const account = createAccountService(loader)
  const cloudAuth = createCloudAuthService()
  const writeNode = createNodeWriter(loader)
  const submitExpense = createExpenseWriter(loader)
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => async () => {
      lifetime.abort()
      account.cancel()
      await Promise.allSettled(pending)
    })
  }
  const reply = (data, status = 200) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } })

  async function recognize(body, signal) {
    const file = body?.file
    if (!file || typeof file.base64 !== 'string' || !file.base64) {
      throw new ProjectServiceError('invalid_edit', '缺少发票文件内容。')
    }
    const isPdf = file.mime === 'application/pdf' || /\.pdf$/i.test(String(file.name || ''))
    let base64 = file.base64
    let mime = file.mime || 'image/jpeg'
    let name = file.name || 'invoice'
    let hintText = ''
    let pages = 1
    if (isPdf) {
      const dir = await mkdtemp(join(tmpdir(), 'cloudhouse-invoice-pdf-'))
      try {
        const pdfPath = join(dir, 'invoice.pdf')
        await writeFile(pdfPath, Buffer.from(file.base64, 'base64'), { mode: 0o600 })
        const raster = await rasterizePdf(pdfPath, signal)
        base64 = raster.pages[0]
        mime = 'image/png'
        name = 'invoice.png'
        hintText = raster.text
        pages = raster.pages.length
      } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => {})
      }
    }
    const result = await recognizeInvoice({ base64, name, mime, requestId: body.requestId, hintText, signal })
    let duplicate = { status: 'clear' }
    try {
      duplicate = await checkInvoiceDuplicate(loader, result.invoice, signal)
    } catch {
      duplicate = { status: 'unknown', message: '暂无法完成自动查重，提交时将再次校验。' }
    }
    return { ...result, pages, duplicate }
  }

  async function dedup(body, signal) {
    const invoice = body?.invoice
    if (!invoice || typeof invoice !== 'object') {
      throw new ProjectServiceError('invalid_edit', '缺少发票信息。')
    }
    const duplicate = await checkInvoiceDuplicate(loader, invoice, signal)
    return { ok: true, duplicate }
  }

  async function submit(body, signal) {
    const result = await submitExpense(body, signal)
    // A failed notice must never undo a committed reimbursement record.
    let notified = false
    let notifyError = ''
    let receiptId = ''
    try {
      const notice = await notifyExpenseSubmitted({
        baseToken: result.baseToken,
        tableId: result.tableId,
        recordId: result.recordId,
        signal,
      })
      notified = true
      receiptId = String(notice?.receiptId || '')
    } catch (error) {
      notifyError = error instanceof ProjectServiceError ? error.message : '通知未送出。'
    }
    return { ...result, notified, ...(receiptId ? { receiptId } : {}), ...(notifyError ? { notifyError } : {}) }
  }

  async function handle(request, path) {
    const signal = AbortSignal.any([request.signal, lifetime.signal])
    try {
      const { searchParams } = new URL(request.url)
      if (request.method === 'GET') {
        if (path === UPDATE_API_PATH) return reply(await updateChecker(signal, { refresh: searchParams.get('refresh') === '1' }))
        if (path === ACCOUNT_API_PATH) return reply(await account.inspect(signal, searchParams.get('verify') === '1'))
        if (path === EXPENSES_API_PATH) return reply({ ok: true, ...(await recognitionStatus()) })
        if (path === EXPENSE_RECOGNIZE_PATH) return reply({ ok: false, code: 'method_not_allowed', message: '请使用 POST 调用发票识别接口。' }, 405)
        if (path === EXPENSE_DEDUP_PATH) return reply({ ok: false, code: 'method_not_allowed', message: '请使用 POST 调用发票查重接口。' }, 405)
        if (path === EXPENSE_AUTH_PATH) return reply({ ok: false, code: 'method_not_allowed', message: '请使用 POST 调用授权接口。' }, 405)
        return reply(await loader.load({ refresh: searchParams.get('refresh') === '1', signal }))
      }
      if (request.method !== 'POST' || request.headers.get('x-cloudhouse-action') !== '1' ||
          !request.headers.get('content-type')?.startsWith('application/json') ||
          request.headers.get('sec-fetch-site') === 'cross-site') {
        return reply({ ok: false, code: 'forbidden', message: '请在工作台中操作。' }, 403)
      }
      const body = await request.json().catch(() => null)
      if (path === EXPENSE_AUTH_PATH) return reply(await cloudAuth.act(body, signal))
      if (path === EXPENSE_RECOGNIZE_PATH) return reply(await recognize(body, signal))
      if (path === EXPENSE_DEDUP_PATH) return reply(await dedup(body, signal))
      if (path === EXPENSES_API_PATH) return reply(await submit(body, signal))
      return reply(path === ACCOUNT_API_PATH ? await account.act(body, signal) : await writeNode(body, signal))
    } catch (error) {
      if (error instanceof ProjectServiceError) {
        return reply({ ok: false, code: error.code, message: error.message, hint: error.hint }, errorStatus(error.code))
      }
      return reply({ ok: false, code: 'internal', message: '无法完成操作，请重新检测连接。' }, 500)
    }
  }
  for (const path of [ACCOUNT_API_PATH, UPDATE_API_PATH, PROJECTS_API_PATH, EXPENSES_API_PATH, EXPENSE_RECOGNIZE_PATH, EXPENSE_DEDUP_PATH, EXPENSE_AUTH_PATH]) {
    ctx.connection.fetch.register({
      path, methods: ['GET', 'POST'], requestBody: 'buffered',
      fetch(request) {
        const task = handle(request, path)
        pending.add(task)
        task.finally(() => pending.delete(task))
        return task
      },
    })
  }
}

// Runtime registration is scoped by Cordis. Project skills still take priority,
// while an older user-level copy does not shadow the version shipped here.
export function apply(ctx) {
  const catalog = JSON.parse(readFileSync(new URL('../dist/skills.json', import.meta.url), 'utf8'))
  const definitions = catalog.map(({ name, description, metadata }) => {
    if (!/^cloudhouse-[a-z0-9-]+$/.test(name)) throw new Error('Invalid CloudHouse skill name')
    const path = fileURLToPath(new URL('../skills/' + name + '/SKILL.md', import.meta.url))
    const content = readFileSync(path, 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim()
    if (!content || content.startsWith('---')) throw new Error('Invalid SKILL.md for ' + name)
    return {
      name, description, content, path, metadata, source: 'bundled',
      resourceBase: { kind: 'directory', path: dirname(path) },
      invocation: { modelInvocable: true, userInvocable: true },
    }
  })
  for (const definition of definitions) ctx.skills.register(definition)

  // Register authenticated Feishu Base project route when host Connection is present.
  const loader = createProjectLoader()
  if (typeof ctx.inject === 'function') {
    ctx.inject(['connection'], connCtx => registerProjectRoutes(connCtx, loader))
  } else if (ctx.connection?.fetch?.register) {
    registerProjectRoutes(ctx, loader)
  }
}
