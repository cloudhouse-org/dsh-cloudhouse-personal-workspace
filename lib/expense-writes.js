import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { ProjectServiceError, parseJsonOutput } from './projects.js'

export const DEFAULT_REIMBURSEMENT_TABLE_ID = 'tbl4LE0c5NcmV4xP'
const IDEMPOTENCY_TTL_MS = 10 * 60_000
const UPLOAD_TIMEOUT_MS = 120_000
const SUBMIT_GAP_MS = 600

const invalid = message => new ProjectServiceError('invalid_edit', message)
const unverified = () => new ProjectServiceError('unverified', '无法确认本次报销结果。', '请刷新核对飞书记录，避免重复提交。')

// Only fields the reimbursement form owns. Review and archive columns are never written here.
const FIELDS = {
  amount: ['金额', 'number'],
  content: ['报销内容', 'text'],
  project: ['所属项目', 'link'],
  applicant: ['申报人', 'user'],
  actualApplicant: ['实际申报人', 'user'],
  status: ['报销状态', 'select'],
  invoiceNo: ['发票号码', 'text'],
}
const INVOICE_FIELD = '发票'
const SUPPORTING_FIELD = '附件'
const STATUS_PENDING = '申请中'

function reimbursementTableId() {
  return String(process.env.CLOUDHOUSE_REIMBURSEMENT_TABLE_ID || DEFAULT_REIMBURSEMENT_TABLE_ID).trim()
}

function normalizeInvoiceNo(value) {
  return String(value || '').replace(/\s+/g, '').toUpperCase().trim()
}

function buildContent(invoice, amount) {
  const explicit = String(invoice.content || '').trim()
  if (explicit) return explicit
  const item = (invoice.items || []).find(entry => entry?.name)
  const name = String(item?.name || '发票').trim()
  const seller = String(invoice.sellerName || '').trim()
  const formattedAmount = Number.isFinite(amount) ? amount.toFixed(2) : ''
  const tail = [seller, formattedAmount].filter(Boolean).join('/')
  return tail ? `${name}（${tail}）` : name
}

function sanitizeFileName(raw) {
  const cleaned = String(raw || '').trim().replace(/[/\\\0]/g, '_').slice(0, 120)
  if (!cleaned || cleaned === '.' || cleaned === '..') return 'file'
  return cleaned
}

function validate(input) {
  if (!input || typeof input !== 'object') throw invalid('缺少报销内容。')
  const invoice = input.invoice
  if (!invoice || typeof invoice !== 'object') throw invalid('缺少发票信息。')
  const rawAmount = invoice.totalAmount
  if (rawAmount === null || rawAmount === undefined || String(rawAmount).trim() === '') {
    throw invalid('发票金额无效，请确认价税合计。')
  }
  const amount = Number(rawAmount)
  if (!Number.isFinite(amount) || amount < 0) throw invalid('发票金额无效，请确认价税合计。')
  if (Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) throw invalid('发票金额最多保留两位小数。')
  if (!String(invoice.sellerName || '').trim() && !String(invoice.content || '').trim()) {
    throw invalid('缺少销售方或报销内容。')
  }
  const files = Array.isArray(input.files) ? input.files : []
  if (!files.length) throw invalid('请至少上传一张发票文件。')
  for (const file of files) {
    if (!file || typeof file.base64 !== 'string' || !file.base64) throw invalid('发票文件内容无效。')
    if (typeof file.name !== 'string' || !file.name.trim()) throw invalid('发票文件名无效。')
  }
  if (typeof input.projectId !== 'string' || !input.projectId.trim()) throw invalid('请选择所属项目。')
  return {
    amount,
    content: buildContent(invoice, amount),
    invoiceNo: normalizeInvoiceNo(invoice.invoiceNo),
    projectId: input.projectId.trim(),
    files: files.map(file => ({
      base64: file.base64,
      name: sanitizeFileName(file.name),
      kind: file.kind === 'supporting' ? 'supporting' : 'invoice',
    })),
  }
}

function fieldSpec(schema, label, type) {
  const item = schema.find(f => f.name === label)
  if (item?.type !== type) {
    throw new ProjectServiceError('schema_mismatch', '请检查飞书字段「' + label + '」的名称和类型。')
  }
  return item
}

function buildRecord(schema, data, projectTableId, viewerId) {
  const record = {}
  const link = fieldSpec(schema, FIELDS.project[0], FIELDS.project[1])
  if (link.link_table !== projectTableId) throw invalid('报销表与项目表的关联不匹配。')
  record[FIELDS.project[0]] = [{ id: data.projectId }]
  record[FIELDS.amount[0]] = data.amount
  record[FIELDS.content[0]] = data.content
  fieldSpec(schema, FIELDS.applicant[0], FIELDS.applicant[1])
  record[FIELDS.applicant[0]] = [{ id: viewerId }]
  // 实际申报人 is what the notification renderer reads; without it every notice is dropped.
  fieldSpec(schema, FIELDS.actualApplicant[0], FIELDS.actualApplicant[1])
  record[FIELDS.actualApplicant[0]] = [{ id: viewerId }]
  const status = fieldSpec(schema, FIELDS.status[0], FIELDS.status[1])
  if (!status.options?.some(o => o.name === STATUS_PENDING)) throw invalid('报销状态选项已变化，请刷新。')
  record[FIELDS.status[0]] = [STATUS_PENDING]
  if (data.invoiceNo) {
    const invoiceNoField = schema.find(f => f.name === FIELDS.invoiceNo[0])
    if (invoiceNoField?.type === 'text') record[FIELDS.invoiceNo[0]] = data.invoiceNo
  }
  return record
}

async function runJson(loader, args, body, signal, timeout) {
  const cwd = await mkdtemp(join(tmpdir(), 'cloudhouse-expense-'))
  try {
    await writeFile(join(cwd, 'edit.json'), JSON.stringify(body), { mode: 0o600 })
    const { stdout } = await loader.runner([...args, '--json', '@edit.json'], { signal, cwd, timeout })
    const result = parseJsonOutput(stdout)
    const ignored = result?.data?.ignored_fields ?? result?.ignored_fields
    if (!result?.ok || (ignored && Object.keys(ignored).length)) throw unverified()
    return result.data
  } catch (err) {
    if (['auth_required', 'permission_denied', 'confirmation_required', 'not_configured', 'cli_missing'].includes(err.code)) throw err
    if (err instanceof ProjectServiceError) throw err
    throw unverified()
  } finally {
    await rm(cwd, { recursive: true, force: true }).catch(() => {})
  }
}

// lark-cli --format json returns columnar rows: data.fields names the columns,
// data.data holds positional values and data.record_id_list the record ids.
function columnarToRecord(payload) {
  const names = payload?.data?.fields
  const row = payload?.data?.data?.[0]
  if (!Array.isArray(names) || !Array.isArray(row)) return null
  const record = {}
  names.forEach((name, index) => { record[name] = row[index] })
  return record
}

async function findDuplicate(loader, baseToken, tableId, invoiceNo, signal) {
  if (!invoiceNo) return null
  const { stdout } = await loader.runner([
    'base', '+record-search',
    '--base-token', baseToken,
    '--table-id', tableId,
    '--search-field', FIELDS.invoiceNo[0],
    '--keyword', invoiceNo,
    '--format', 'json',
    '--as', 'user',
  ], { signal })
  const ids = parseJsonOutput(stdout)?.data?.record_id_list
  if (!Array.isArray(ids) || !ids.length) return null
  return { recordId: String(ids[0] || '') }
}

function columnarRows(payload) {
  const names = payload?.data?.fields
  const rows = payload?.data?.data
  const ids = payload?.data?.record_id_list
  if (!Array.isArray(names) || !Array.isArray(rows)) return []
  return rows.map((row, rowIndex) => {
    const record = { recordId: String(ids?.[rowIndex] || '') }
    if (Array.isArray(row)) {
      names.forEach((name, index) => { record[name] = row[index] })
    }
    return record
  })
}

async function findSimilarRecords(loader, baseToken, tableId, { amount, sellerName, issueDate, content }, hasInvoiceNoField, signal) {
  if (!Number.isFinite(amount)) return []
  const fields = [FIELDS.amount[0], FIELDS.content[0]]
  if (hasInvoiceNoField) fields.push(FIELDS.invoiceNo[0])
  const args = [
    'base', '+record-list',
    '--base-token', baseToken,
    '--table-id', tableId,
    '--limit', '200',
    '--format', 'json',
    '--as', 'user',
  ]
  for (const field of fields) args.push('--field-id', field)
  let payload
  try {
    const { stdout } = await loader.runner(args, { signal })
    payload = parseJsonOutput(stdout)
  } catch {
    return []
  }
  const sellerNeedle = String(sellerName || '').trim().toLowerCase()
  const dateNeedle = String(issueDate || '').trim()
  const contentNeedle = String(content || '').trim().toLowerCase()
  return columnarRows(payload)
    .filter(row => {
      const rowAmount = Number(textOf(row[FIELDS.amount[0]]))
      if (!Number.isFinite(rowAmount) || Math.abs(rowAmount - amount) > 0.005) return false
      const rowContent = textOf(row[FIELDS.content[0]]).toLowerCase()
      if (sellerNeedle && rowContent.includes(sellerNeedle)) return true
      if (dateNeedle && rowContent.includes(dateNeedle)) return true
      if (contentNeedle && rowContent && (rowContent.includes(contentNeedle) || contentNeedle.includes(rowContent))) return true
      return !sellerNeedle && !dateNeedle && !contentNeedle
    })
    .slice(0, 5)
    .map(row => ({
      recordId: row.recordId,
      amount: Number(textOf(row[FIELDS.amount[0]])),
      content: textOf(row[FIELDS.content[0]]),
      invoiceNo: hasInvoiceNoField ? normalizeInvoiceNo(textOf(row[FIELDS.invoiceNo[0]])) : '',
    }))
}

export async function checkInvoiceDuplicate(loader, invoice = {}, signal) {
  const snapshot = await loader.load({ signal, refresh: false })
  const tableId = reimbursementTableId()
  const schema = await loader.getSchema({ baseToken: snapshot.meta.baseToken, tableId, signal })
  if (!Array.isArray(schema)) return { status: 'unknown', message: '无法读取报销表字段以执行查重。' }
  const hasInvoiceNoField = schema.some(f => f.name === FIELDS.invoiceNo[0] && f.type === 'text')
  const invoiceNo = normalizeInvoiceNo(invoice?.invoiceNo)
  if (hasInvoiceNoField && invoiceNo) {
    const duplicate = await findDuplicate(loader, snapshot.meta.baseToken, tableId, invoiceNo, signal)
    if (duplicate) {
      return { status: 'duplicate', match: { recordId: duplicate.recordId, invoiceNo } }
    }
    return { status: 'clear' }
  }
  const rawAmount = invoice?.totalAmount
  const amount = rawAmount !== null && rawAmount !== undefined && String(rawAmount).trim() !== '' ? Number(rawAmount) : NaN
  const matches = await findSimilarRecords(loader, snapshot.meta.baseToken, tableId, {
    amount,
    sellerName: invoice?.sellerName,
    issueDate: invoice?.issueDate,
    content: invoice?.content,
  }, hasInvoiceNoField, signal)
  if (matches.length) {
    return { status: 'possible_duplicate', matches }
  }
  return { status: 'clear' }
}

async function readBack(loader, baseToken, tableId, recordId, signal) {
  const { stdout } = await loader.runner([
    'base', '+record-get',
    '--base-token', baseToken,
    '--table-id', tableId,
    '--record-id', recordId,
    '--format', 'json',
    '--as', 'user',
  ], { signal })
  return columnarToRecord(parseJsonOutput(stdout))
}

function textOf(value) {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return value.map(textOf).join('')
  if (value && typeof value === 'object') return String(value.text ?? value.name ?? '')
  return ''
}

export function createExpenseWriter(loader) {
  let saving = false
  const recent = new Map()

  return async function submitExpense(input, signal) {
    const requestId = String(input?.requestId || '').trim()
    if (requestId) {
      const hit = recent.get(requestId)
      if (hit && Date.now() - hit.ts < IDEMPOTENCY_TTL_MS) return { ...hit.value, replayed: true }
    }
    if (saving) throw new ProjectServiceError('busy', '有报销正在提交，请稍后再试。')
    saving = true
    try {
      const data = validate(input)
      const snapshot = await loader.load({ signal, refresh: true })
      const { viewer, meta } = snapshot
      if (input.viewerId && input.viewerId !== viewer.openId) {
        throw new ProjectServiceError('conflict', '账号已更换。', '请重新加载后再提交。')
      }
      if (!viewer.canCreate) {
        throw new ProjectServiceError('permission_denied', '请在「环境与账号」补充报销写入授权。')
      }
      if (!snapshot.projects.some(p => p.id === data.projectId)) {
        throw new ProjectServiceError('conflict', '找不到所属项目。', '请刷新后重新选择项目。')
      }

      const tableId = reimbursementTableId()
      const schema = await loader.getSchema({ baseToken: meta.baseToken, tableId, signal })
      if (!Array.isArray(schema)) throw invalid('无法确认报销表字段，请检查字段读取权限。')
      for (const label of [INVOICE_FIELD, SUPPORTING_FIELD]) {
        if (schema.find(f => f.name === label)?.type !== 'attachment') {
          throw new ProjectServiceError('schema_mismatch', '请检查飞书字段「' + label + '」的名称和类型。')
        }
      }

      const hasInvoiceNoField = schema.some(f => f.name === FIELDS.invoiceNo[0] && f.type === 'text')
      if (hasInvoiceNoField && data.invoiceNo) {
        const duplicate = await findDuplicate(loader, meta.baseToken, tableId, data.invoiceNo, signal)
        if (duplicate) {
          throw new ProjectServiceError(
            'conflict',
            '发票号码 ' + data.invoiceNo + ' 已存在报销记录。',
            '请核对已有记录（' + duplicate.recordId + '），避免重复报销。',
          )
        }
      } else if (!input.confirmPossibleDuplicate) {
        const similar = await findSimilarRecords(loader, meta.baseToken, tableId, {
          amount: data.amount,
          sellerName: input.invoice?.sellerName,
          issueDate: input.invoice?.issueDate,
          content: data.content,
        }, hasInvoiceNoField, signal)
        if (similar.length) {
          throw new ProjectServiceError(
            'conflict',
            '发现 ' + similar.length + ' 条金额与票面信息相似的报销记录（' + similar[0].recordId + '）。',
            '如已核对并非同一张发票，请勾选「我已核对非重复，继续提交」。',
          )
        }
      }

      const record = buildRecord(schema, data, meta.projectsTableId, viewer.openId)
      const target = ['--base-token', meta.baseToken, '--table-id', tableId, '--as', 'user']
      const created = await runJson(loader, ['base', '+record-batch-create', ...target], { create_records: [record] }, signal)
      const recordId = created?.record_id_list?.[0]
      if (!recordId) throw unverified()

      const dir = await mkdtemp(join(tmpdir(), 'cloudhouse-expense-files-'))
      const attachments = { uploaded: 0, failed: [] }
      try {
        for (const [index, file] of data.files.entries()) {
          // A per-file subdirectory keeps the original name in Feishu while still
          // allowing two uploads with the same filename in one batch.
          const subdir = join(dir, String(index))
          await mkdir(subdir, { recursive: true })
          const relative = join(String(index), file.name)
          await writeFile(join(dir, relative), Buffer.from(file.base64, 'base64'), { mode: 0o600 })
          const fieldName = file.kind === 'supporting' ? SUPPORTING_FIELD : INVOICE_FIELD
          try {
            await loader.runner([
              'base', '+record-upload-attachment',
              '--base-token', meta.baseToken,
              '--table-id', tableId,
              '--record-id', recordId,
              '--field-id', fieldName,
              '--file', relative,
              '--as', 'user',
            ], { signal, cwd: dir, timeout: UPLOAD_TIMEOUT_MS })
            attachments.uploaded += 1
          } catch (error) {
            attachments.failed.push({ name: file.name, reason: error?.code || 'upload_failed' })
          }
          if (index < data.files.length - 1) await delay(SUBMIT_GAP_MS, null, { signal })
        }
      } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => {})
      }

      // Base read-after-write can lag; only the read is retried, never the create.
      let readback = null
      for (const wait of [0, 850]) {
        if (wait) await delay(wait, null, { signal })
        const current = await readBack(loader, meta.baseToken, tableId, recordId, signal).catch(() => null)
        if (!current) continue
        const amountOk = Number(textOf(current[FIELDS.amount[0]])) === data.amount
        const contentOk = textOf(current[FIELDS.content[0]]) === data.content
        if (amountOk && contentOk) { readback = current; break }
      }
      if (!readback) throw unverified()

      const value = {
        ok: true,
        recordId,
        baseToken: meta.baseToken,
        tableId,
        amount: data.amount,
        content: data.content,
        invoiceNo: data.invoiceNo,
        attachments,
        verified: Boolean(readback),
      }
      if (requestId) recent.set(requestId, { ts: Date.now(), value })
      return value
    } finally {
      saving = false
    }
  }
}
