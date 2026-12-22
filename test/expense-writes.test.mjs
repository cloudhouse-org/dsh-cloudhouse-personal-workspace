import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { checkInvoiceDuplicate, createExpenseWriter } from '../lib/expense-writes.js'

const schema = [
  { name: '所属项目', type: 'link', link_table: 'projects' },
  { name: '金额', type: 'number' },
  { name: '报销内容', type: 'text' },
  { name: '申报人', type: 'user' },
  { name: '实际申报人', type: 'user' },
  { name: '报销状态', type: 'select', options: [{ name: '申请中' }] },
  { name: '发票号码', type: 'text' },
  { name: '发票', type: 'attachment' },
  { name: '附件', type: 'attachment' },
]

const invoice = {
  invoiceNo: '26312000000198456721',
  issueDate: '2026-03-15',
  sellerName: '广州市测试科技有限公司',
  totalAmount: 1280.5,
  items: [{ name: '技术服务费', amount: 1280.5 }],
}

function input(overrides = {}) {
  return {
    requestId: 'req-1',
    viewerId: 'me',
    projectId: 'project',
    invoice,
    files: [{ name: 'invoice.png', base64: Buffer.from('fake').toString('base64'), kind: 'invoice' }],
    ...overrides,
  }
}

function fixture({ duplicates = [], listRows = [], uploadFails = false, schema: schemaOverride, readbackRow } = {}) {
  const submitted = []
  const uploads = []
  const snapshot = {
    viewer: { openId: 'me', canCreate: true },
    meta: { baseToken: 'test', projectsTableId: 'projects' },
    projects: [{ id: 'project' }],
  }
  const submit = createExpenseWriter({
    load: async ({ refresh }) => { assert.ok(refresh); return snapshot },
    getSchema: async () => schemaOverride ?? schema,
    async runner(args, { cwd } = {}) {
      assert.equal(args[args.indexOf('--as') + 1], 'user')
      if (args[1] === '+record-search') {
        assert.equal(args[args.indexOf('--format') + 1], 'json')
        return { stdout: JSON.stringify({ data: { record_id_list: duplicates } }) }
      }
      if (args[1] === '+record-list') {
        return { stdout: JSON.stringify({ data: {
          record_id_list: listRows.map(r => r.id),
          fields: ['金额', '报销内容', '发票号码'],
          data: listRows.map(r => [r.amount, r.content, r.invoiceNo || '']),
        } }) }
      }
      if (args[1] === '+record-batch-create') {
        submitted.push(JSON.parse(await readFile(join(cwd, 'edit.json'), 'utf8')))
        return { stdout: JSON.stringify({ ok: true, data: { record_id_list: ['recNew'] } }) }
      }
      if (args[1] === '+record-upload-attachment') {
        if (uploadFails) throw Object.assign(new Error('denied'), { code: 'permission_denied' })
        uploads.push({ field: args[args.indexOf('--field-id') + 1], file: args[args.indexOf('--file') + 1] })
        return { stdout: JSON.stringify({ ok: true, data: {} }) }
      }
      if (args[1] === '+record-get') {
        assert.equal(args[args.indexOf('--format') + 1], 'json')
        return { stdout: JSON.stringify({ data: {
          fields: ['金额', '报销内容'],
          data: [readbackRow ?? [1280.5, '技术服务费（广州市测试科技有限公司/1280.50）']],
        } }) }
      }
      throw new Error('Unexpected args: ' + args.join(' '))
    },
  })
  return { submit, submitted, uploads }
}

test('提交写入申报人与实际申报人，并把发票上传到发票字段', async () => {
  const { submit, submitted, uploads } = fixture()
  const result = await submit(input())
  assert.equal(result.recordId, 'recNew')
  assert.equal(result.verified, true)
  assert.deepEqual(submitted, [{ create_records: [{
    所属项目: [{ id: 'project' }],
    金额: 1280.5,
    报销内容: '技术服务费（广州市测试科技有限公司/1280.50）',
    申报人: [{ id: 'me' }],
    实际申报人: [{ id: 'me' }],
    报销状态: ['申请中'],
    发票号码: '26312000000198456721',
  }] }])
  assert.deepEqual(uploads, [{ field: '发票', file: join('0', 'invoice.png') }])
})

test('重复发票号码在写入前被拦截', async () => {
  const { submit, submitted } = fixture({ duplicates: ['recOld'] })
  await assert.rejects(submit(input()), { code: 'conflict' })
  assert.deepEqual(submitted, [])
})

test('金额超过两位小数或缺少文件时被拒绝', async () => {
  const { submit } = fixture()
  await assert.rejects(submit(input({ invoice: { ...invoice, totalAmount: 10.123 } })), { code: 'invalid_edit' })
  await assert.rejects(submit(input({ files: [] })), { code: 'invalid_edit' })
  await assert.rejects(submit(input({ projectId: '' })), { code: 'invalid_edit' })
})

test('附件上传失败不影响已创建的记录', async () => {
  const { submit } = fixture({ uploadFails: true })
  const result = await submit(input())
  assert.equal(result.recordId, 'recNew')
  assert.equal(result.attachments.uploaded, 0)
  assert.equal(result.attachments.failed.length, 1)
})

test('相同 requestId 重放返回首次结果而不重复写入', async () => {
  const { submit, submitted } = fixture()
  const first = await submit(input())
  const second = await submit(input())
  assert.equal(second.replayed, true)
  assert.equal(second.recordId, first.recordId)
  assert.equal(submitted.length, 1)
})

test('报销表缺少必需字段时拒绝写入而不是猜字段名', async () => {
  const { submit, submitted } = fixture({ schema: schema.filter(field => field.name !== '实际申报人') })
  await assert.rejects(submit(input()), { code: 'schema_mismatch' })
  assert.deepEqual(submitted, [])
})

test('所属项目关联的不是项目表时拒绝写入', async () => {
  const { submit, submitted } = fixture({
    schema: schema.map(field => field.name === '所属项目' ? { ...field, link_table: 'tblOther' } : field),
  })
  await assert.rejects(submit(input()), { code: 'invalid_edit' })
  assert.deepEqual(submitted, [])
})

test('报销状态缺少「申请中」选项时拒绝写入', async () => {
  const { submit, submitted } = fixture({
    schema: schema.map(field => field.name === '报销状态' ? { ...field, options: [{ name: '已拨款' }] } : field),
  })
  await assert.rejects(submit(input()), { code: 'invalid_edit' })
  assert.deepEqual(submitted, [])
})

test('常见浮点两位小数金额（如 1.15、2.3、19.99）和字符串金额正常通过', async () => {
  for (const amount of [1.15, 2.3, 19.99]) {
    const content = `技术服务费（广州市测试科技有限公司/${amount.toFixed(2)}）`
    const { submit } = fixture({ readbackRow: [amount, content] })
    const result = await submit(input({ invoice: { ...invoice, totalAmount: amount } }))
    assert.equal(result.amount, amount)
    assert.equal(result.content, content)
  }
  const { submit: submitString } = fixture()
  const res = await submitString(input({ invoice: { ...invoice, totalAmount: '1280.50' } }))
  assert.equal(res.amount, 1280.5)
  assert.equal(res.content, '技术服务费（广州市测试科技有限公司/1280.50）')
})

test('空金额被拒绝，不按 0 提交；特殊文件名 .. 被净化', async () => {
  const { submit } = fixture()
  await assert.rejects(submit(input({ invoice: { ...invoice, totalAmount: null } })), { code: 'invalid_edit' })
  await assert.rejects(submit(input({ invoice: { ...invoice, totalAmount: '' } })), { code: 'invalid_edit' })

  const { submit: submitDots, uploads } = fixture()
  await submitDots(input({ files: [{ name: '..', base64: Buffer.from('fake').toString('base64'), kind: 'invoice' }] }))
  assert.deepEqual(uploads, [{ field: '发票', file: join('0', 'file') }])
})

test('checkInvoiceDuplicate 精确匹配发票号码，无号码时按金额与销售方提示相似记录', async () => {
  const loaderExact = {
    load: async () => ({ meta: { baseToken: 'test', projectsTableId: 'projects' } }),
    getSchema: async () => schema,
    runner: async args => {
      if (args[1] === '+record-search') {
        return { stdout: JSON.stringify({ data: { record_id_list: ['recDup1'] } }) }
      }
      return { stdout: JSON.stringify({ data: { record_id_list: [], fields: ['金额', '报销内容'], data: [] } }) }
    },
  }
  const exact = await checkInvoiceDuplicate(loaderExact, { invoiceNo: ' 2631 ab 01 ' })
  assert.equal(exact.status, 'duplicate')
  assert.equal(exact.match.recordId, 'recDup1')

  const loaderSimilar = {
    load: async () => ({ meta: { baseToken: 'test', projectsTableId: 'projects' } }),
    getSchema: async () => schema,
    runner: async () => ({ stdout: JSON.stringify({ data: {
      record_id_list: ['recSim1'],
      fields: ['金额', '报销内容', '发票号码'],
      data: [[1280.5, '技术服务费（广州市测试科技有限公司/1280.50）', '']],
    } }) }),
  }
  const similar = await checkInvoiceDuplicate(loaderSimilar, { invoiceNo: '', totalAmount: 1280.5, sellerName: '广州市测试科技有限公司' })
  assert.equal(similar.status, 'possible_duplicate')
  assert.equal(similar.matches[0].recordId, 'recSim1')
})

test('相似记录需 confirmPossibleDuplicate 显式确认后才允许提交', async () => {
  const { submit, submitted } = fixture({
    listRows: [{ id: 'recSim1', amount: 1280.5, content: '技术服务费（广州市测试科技有限公司/1280.50）' }],
  })
  const noNumber = input({ invoice: { ...invoice, invoiceNo: '' } })
  await assert.rejects(submit(noNumber), { code: 'conflict' })
  assert.equal(submitted.length, 0)

  const confirmed = await submit({ ...noNumber, requestId: 'req-confirmed', confirmPossibleDuplicate: true })
  assert.equal(confirmed.recordId, 'recNew')
  assert.equal(submitted.length, 1)
})
