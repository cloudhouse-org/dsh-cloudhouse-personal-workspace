import { execFile } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { ProjectServiceError } from './projects.js'
import { DEFAULT_AGENT_BASE_URL, readCloudSession } from './cloud-session.js'

const execFileAsync = promisify(execFile)

export { DEFAULT_AGENT_BASE_URL }
const RECOGNIZE_TIMEOUT_MS = 120_000
const NOTIFY_TIMEOUT_MS = 15_000
const PDF_PAGES = 2
const PDF_DPI = 150
/** Server-side sharp rejects input above 20M pixels; stay under it with margin. */
const MAX_RASTER_PIXELS = 16_000_000
const RASTER_FIT_BOX = 4000

const unavailable = (message, hint = '') => new ProjectServiceError('not_configured', message, hint)
const rejected = (message, hint = '') => new ProjectServiceError('invalid_edit', message, hint)
const upstream = (message, hint = '') => new ProjectServiceError('upstream_failed', message, hint)

export function agentBaseUrl() {
  const raw = String(process.env.CLOUDHOUSE_AGENT_BASE_URL || DEFAULT_AGENT_BASE_URL).trim()
  return raw.replace(/\/+$/, '')
}

async function readSecretFile(path, label) {
  const info = await stat(path).catch(() => null)
  if (!info?.isFile() || info.mode & 0o077) {
    throw unavailable(`${label}凭证文件不可用。`, `请确认凭证文件权限为 0600。`)
  }
  return (await readFile(path, 'utf8')).trim()
}

async function resolveAuthHeaders() {
  const pluginFile = String(process.env.CLOUDHOUSE_AGENT_TOKEN_FILE || '').trim()
  if (pluginFile) {
    const value = await readSecretFile(pluginFile, '发票识别')
    if (value) return { 'x-cloudhouse-plugin-token': value }
  }
  const pluginInline = String(process.env.CLOUDHOUSE_AGENT_TOKEN || '').trim()
  if (pluginInline) return { 'x-cloudhouse-plugin-token': pluginInline }

  const userFile = String(process.env.CLOUDHOUSE_FEISHU_USER_TOKEN_FILE || '').trim()
  if (userFile) {
    const value = await readSecretFile(userFile, '飞书用户')
    if (value) return { authorization: `Bearer ${value}` }
  }
  const userInline = String(process.env.CLOUDHOUSE_FEISHU_USER_TOKEN || '').trim()
  if (userInline) return { authorization: `Bearer ${userInline}` }

  const session = await readCloudSession({ includeToken: true })
  if (session?.token) return { authorization: `Bearer ${session.token}` }

  throw unavailable('尚未授权发票识别服务。', '请点击「飞书授权启用识别服务」后重试。')
}

export async function recognitionStatus() {
  if (String(process.env.CLOUDHOUSE_AGENT_TOKEN_FILE || '').trim() || String(process.env.CLOUDHOUSE_AGENT_TOKEN || '').trim()) {
    return { configured: true, mode: 'plugin_token' }
  }
  if (String(process.env.CLOUDHOUSE_FEISHU_USER_TOKEN_FILE || '').trim() || String(process.env.CLOUDHOUSE_FEISHU_USER_TOKEN || '').trim()) {
    return { configured: true, mode: 'feishu_user' }
  }
  const session = await readCloudSession({ includeToken: false })
  if (session) {
    return { configured: true, mode: 'cloud_session', user: session.user, expiresAt: session.expiresAt }
  }
  return { configured: false, mode: 'none' }
}

export async function recognitionConfigured() {
  return (await recognitionStatus()).configured
}

async function postJson(path, body, timeoutMs, signal, subject) {
  const authHeaders = await resolveAuthHeaders()
  const timeout = AbortSignal.timeout(timeoutMs)
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
  const response = await fetch(agentBaseUrl() + path, {
    method: 'POST',
    signal: combined,
    redirect: 'error',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      ...authHeaders,
    },
    body: JSON.stringify(body),
  }).catch(() => null)
  if (!response) throw upstream(`无法连接${subject}。`, '请检查网络或 CLOUDHOUSE_AGENT_BASE_URL。')
  const payload = await response.json().catch(() => null)
  if (!response.ok || !payload?.ok) {
    if (response.status === 401 || response.status === 403) {
      throw unavailable(`${subject}授权已失效或被拒绝。`, '请重新点击「飞书授权启用识别服务」，或核对本地凭证配置。')
    }
    if (response.status === 415) throw rejected('服务器不接受该文件格式。', '请上传 JPG、PNG 或 WebP 图片。')
    if (response.status === 400 || response.status === 422) {
      throw rejected(payload?.message || '发票文件无法识别。', payload?.hint || '')
    }
    if (response.status === 429) throw upstream(`${subject}繁忙，请稍后重试。`)
    throw upstream(payload?.message || `${subject}返回异常。`)
  }
  return payload
}

export async function recognizeInvoice({ base64, name = 'invoice', mime = 'image/jpeg', requestId, hintText = '', signal } = {}) {
  if (typeof base64 !== 'string' || !base64) throw rejected('缺少发票文件内容。')
  return postJson(
    '/internal/invoices/recognize',
    { requestId: String(requestId || ''), file: { name: String(name || 'invoice'), mime: String(mime || 'image/jpeg'), base64 }, hint: { text: hintText } },
    RECOGNIZE_TIMEOUT_MS,
    signal,
    '发票识别服务',
  )
}

export async function notifyExpenseSubmitted({ baseToken, tableId, recordId, signal } = {}) {
  return postJson(
    '/internal/base-events',
    { event: 'expense.submitted', baseToken, tableId, recordId },
    NOTIFY_TIMEOUT_MS,
    signal,
    '小云通知服务',
  )
}

function pngPixels(bytes) {
  // PNG signature (8) + IHDR length (4) + "IHDR" (4), then width and height as big-endian u32.
  if (bytes.length < 24 || bytes.subarray(12, 16).toString('latin1') !== 'IHDR') return 0
  return bytes.readUInt32BE(16) * bytes.readUInt32BE(20)
}

async function rasterize(pdfPath, prefix, args, signal) {
  await execFileAsync('pdftoppm', ['-png', ...args, '-f', '1', '-l', String(PDF_PAGES), pdfPath, prefix], { signal })
  const names = (await readdir(dirname(prefix))).filter(name => name.startsWith(basename(prefix) + '-') && name.endsWith('.png')).sort()
  const pages = []
  for (const name of names) pages.push(await readFile(join(dirname(prefix), name)))
  return pages
}

/**
 * The recognition service only accepts images, and the host already depends on
 * poppler for the reimbursement skill, so PDFs are rasterized here rather than
 * adding a PDF stack to the server.
 */
export async function rasterizePdf(pdfPath, signal) {
  const dir = await mkdtemp(join(tmpdir(), 'cloudhouse-invoice-'))
  try {
    const prefix = join(dir, 'page')
    let pages = await rasterize(pdfPath, prefix, ['-r', String(PDF_DPI)], signal)
    // An oversized page would exceed the server's pixel ceiling and surface as an
    // opaque "cannot recognize" error. -scale-to only fits pages into a box, so it
    // is applied here where the page is already known to be too large.
    if (pages.some(bytes => pngPixels(bytes) > MAX_RASTER_PIXELS)) {
      pages = await rasterize(pdfPath, prefix + '-fit', ['-scale-to', String(RASTER_FIT_BOX)], signal)
    }
    if (!pages.length) throw rejected('PDF 中没有可识别的页面。')
    let text = ''
    try {
      const { stdout } = await execFileAsync('pdftotext', ['-layout', '-f', '1', '-l', String(PDF_PAGES), pdfPath, '-'], { signal })
      text = String(stdout || '').slice(0, 20_000)
    } catch {
      // Text layer is only a cross-check; a scanned PDF legitimately has none.
    }
    return { pages: pages.map(bytes => bytes.toString('base64')), text }
  } catch (error) {
    if (error instanceof ProjectServiceError) throw error
    if (error?.code === 'ENOENT') {
      throw new ProjectServiceError('cli_missing', '未找到 pdftoppm，无法处理 PDF 发票。', '请安装 poppler，或改传图片格式的发票。')
    }
    throw rejected('PDF 发票无法转换为图片。', '请确认文件未损坏且未加密。')
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}
