import assert from 'node:assert/strict'

const PROJECTS = {
  ok: true,
  viewer: { openId: 'ou_test', name: '林知夏', canCreate: true, canUpdate: true },
  projects: [{ id: 'p0', name: '越秀电子琴' }, { id: 'p1', name: '招新系统' }],
  nodes: [],
  people: [],
  summary: { activeProjects: 2, activeBlockedNodes: 0 },
  meta: {},
}

const INVOICE = {
  invoiceNo: '26312000000198456721',
  issueDate: '2026-03-15',
  sellerName: '广州市测试科技有限公司',
  sellerTaxId: '91440101MA59TEST00',
  buyerName: '大云屋',
  items: [{ name: '技术服务费', amount: 1280.5, taxRate: '6%' }],
  amountExclTax: 1208.02,
  taxAmount: 72.48,
  totalAmount: 1280.5,
  currency: 'CNY',
  invoiceType: '电子发票',
}

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

export async function inspectExpenses({ page, capture, pause, button }) {
  const app = page.locator('.chw')
  const panel = app.locator('.chw-exp')
  const field = label => panel.locator('.chw-exp-field', { hasText: label }).locator('input, select')

  let status = { ok: true, configured: true, mode: 'plugin_token' }
  let recognize = { ok: true, invoice: INVOICE, confidence: 0.93, warnings: [], pages: 1, duplicate: { status: 'clear' } }
  let dedup = { ok: true, duplicate: { status: 'clear' } }
  let submit = { ok: true, recordId: 'recNew', amount: 1280.5, attachments: { uploaded: 1, failed: [] }, notified: true, receiptId: 'rcpt-1' }
  const submissions = []

  await page.route('**/api/cloudhouse/projects*', route => route.fulfill({ json: PROJECTS }))
  // Playwright globs do not let * cross a slash, so the expense paths need their own routes.
  await page.route('**/api/cloudhouse/expenses/recognize', route => route.fulfill({ json: recognize }))
  await page.route('**/api/cloudhouse/expenses/dedup', route => route.fulfill({ json: dedup }))
  await page.route('**/api/cloudhouse/expenses/auth', route => {
    const body = route.request().postDataJSON() || {}
    if (body.action === 'start') {
      return route.fulfill({ json: { ok: true, flowId: 'flow-ui-1', url: 'https://cloudhouse.com.cn/cloudhouse-agent/auth/plugin/entry/flow-ui-1', qr: '', status: 'waiting' } })
    }
    if (body.action === 'poll') {
      return route.fulfill({ json: { ok: true, status: 'done', expiresAt: '2027-01-22T00:00:00Z', user: { openId: 'ou_test', name: '林知夏' } } })
    }
    return route.fulfill({ json: { ok: true, status: 'cancelled' } })
  })
  await page.route('**/api/cloudhouse/expenses', route => {
    const request = route.request()
    if (request.method() === 'POST') {
      submissions.push(request.postDataJSON())
      return route.fulfill({ json: submit })
    }
    return route.fulfill({ json: status })
  })

  await button('项目报销').click()
  await panel.waitFor()
  await page.mouse.move(1, 1)
  await capture('expenses', app)

  assert.equal(await panel.getByRole('heading', { name: '项目报销' }).count(), 1)
  assert.ok(await button('识别票面').isDisabled(), '未上传文件时不能识别')
  assert.ok(await button('提交报销').isDisabled(), '未选择项目和金额时不能提交')

  await panel.locator('input[type=file]').setInputFiles({ name: 'invoice.png', mimeType: 'image/png', buffer: PNG })
  await panel.locator('.chw-exp-file').first().waitFor()
  assert.ok(await button('识别票面').isEnabled())

  await button('识别票面').click()
  await panel.getByText('识别置信度 93%').waitFor()
  await panel.getByText('查重通过：未发现重复报销记录').waitFor()
  assert.equal(await field('发票号码').inputValue(), '26312000000198456721')
  assert.equal(await field('销售方').inputValue(), '广州市测试科技有限公司')
  assert.equal(await field('价税合计').inputValue(), '1280.5')

  await field('所属项目').selectOption('p0')
  assert.ok(await button('提交报销').isEnabled())
  await button('提交报销').click()
  await panel.getByText(/已提交报销记录 recNew/).waitFor()
  await panel.getByText('小云通知已排队').waitFor()
  assert.equal(submissions.length, 1)
  assert.equal(submissions[0].projectId, 'p0')
  assert.equal(submissions[0].invoice.invoiceNo, '26312000000198456721')
  assert.equal(submissions[0].files.length, 1)
  assert.equal(submissions[0].files[0].kind, 'invoice')
  await capture('expenses-submitted', app)

  // 通知失败不能抹掉已提交的记录
  submit = { ok: true, recordId: 'recTwo', amount: 1280.5, attachments: { uploaded: 1, failed: [] }, notified: false, notifyError: '通知未启用' }
  await button('提交报销').click()
  await panel.getByText(/通知未送出：通知未启用/).waitFor()

  // 附件上传失败要提示补传
  submit = { ok: true, recordId: 'recThree', amount: 1280.5, attachments: { uploaded: 0, failed: [{ name: 'invoice.png', reason: 'permission_denied' }] }, notified: true }
  await button('提交报销').click()
  await panel.getByText(/有 1 个附件未上传成功/).waitFor()

  // 服务端拒绝凭证。回 200 + ok:false，避免被测页面的失败响应在控制台留下噪声。
  recognize = { ok: false, code: 'not_configured', message: '发票识别服务拒绝了凭证。', hint: '请核对凭证文件。' }
  await button('识别票面').click()
  await panel.locator('.chw-exp-err').filter({ hasText: '发票识别服务拒绝了凭证' }).waitFor()

  // 服务端不接受 PDF
  recognize = { ok: false, code: 'invalid_edit', message: '服务器不接受该文件格式。', hint: '请上传 JPG、PNG 或 WebP 图片。' }
  await button('识别票面').click()
  await panel.locator('.chw-exp-err').filter({ hasText: '服务器不接受该文件格式' }).waitFor()

  // 宿主网关的会话门禁和体积限制回纯文本而非 JSON，解析必须容错而不是抛语法错误。
  await page.unroute('**/api/cloudhouse/expenses/recognize')
  await page.route('**/api/cloudhouse/expenses/recognize', route =>
    route.fulfill({ contentType: 'text/plain', body: 'unauthorized' }))
  await button('识别票面').click()
  await panel.locator('.chw-exp-err').filter({ hasText: '工作台返回 200' }).waitFor()
  assert.equal(await panel.locator('.chw-exp-err').innerText().then(t => t.includes('is not valid JSON')), false)

  // 精确重复拦截提交
  dedup = { ok: true, duplicate: { status: 'duplicate', match: { recordId: 'recDup9', invoiceNo: '26312000000198456721' } } }
  await button('重新查重').click()
  await panel.getByText(/检测到重复发票号码（记录 recDup9）/).waitFor()
  assert.ok(await button('提交报销').isDisabled(), '重复发票必须禁用提交')

  // 相似记录需用户勾选确认后方可提交
  dedup = { ok: true, duplicate: { status: 'possible_duplicate', matches: [{ recordId: 'recSim2', amount: 1280.5, content: '技术服务费' }] } }
  await button('重新查重').click()
  await panel.getByText(/发现 1 条相似报销记录/).waitFor()
  assert.ok(await button('提交报销').isDisabled(), '相似记录未确认前禁用提交')
  await panel.getByLabel('我已核对非重复，继续提交').check()
  assert.ok(await button('提交报销').isEnabled(), '勾选确认后允许提交')

  // 重新提交并验证「继续报销下一张」重置表单
  dedup = { ok: true, duplicate: { status: 'clear' } }
  submit = { ok: true, recordId: 'recFinal', amount: 1280.5, attachments: { uploaded: 1, failed: [] }, notified: true, receiptId: 'rcpt-2' }
  await button('重新查重').click()
  await panel.getByText('查重通过：未发现重复报销记录').waitFor()
  await button('提交报销').click()
  await panel.getByText(/已提交报销记录 recFinal/).waitFor()
  await button('继续报销下一张').click()
  assert.equal(await field('发票号码').inputValue(), '')
  assert.equal(await panel.locator('.chw-exp-file').count(), 0)

  // 未配置凭证时给出提示、禁用识别，并支持一键飞书授权启用
  status = { ok: true, configured: false, mode: 'none' }
  await button('项目报销').click()
  await button('工作台').click()
  await button('项目报销').click()
  await panel.getByText('尚未配置发票识别服务凭证').waitFor()
  assert.ok(await button('识别票面').isDisabled())
  await button('飞书授权启用识别服务').click()
  await panel.getByText('识别已就绪 · 林知夏').waitFor()

  await page.unroute('**/api/cloudhouse/expenses/auth')
  await page.unroute('**/api/cloudhouse/expenses/dedup')
  await page.unroute('**/api/cloudhouse/expenses/recognize')
  await page.unroute('**/api/cloudhouse/expenses')
  await page.unroute('**/api/cloudhouse/projects*')
  console.log('项目报销 | 6步工作流、上传、识别、查重阻断/确认、项目选择、提交、小云反馈与重置通过')
}
