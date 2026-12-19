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

  let status = { ok: true, configured: true }
  let recognize = { ok: true, invoice: INVOICE, confidence: 0.93, warnings: [], pages: 1 }
  let submit = { ok: true, recordId: 'recNew', amount: 1280.5, attachments: { uploaded: 1, failed: [] }, notified: true }
  const submissions = []

  await page.route('**/api/cloudhouse/projects*', route => route.fulfill({ json: PROJECTS }))
  // Playwright globs do not let * cross a slash, so the two expense paths need their own routes.
  await page.route('**/api/cloudhouse/expenses/recognize', route => route.fulfill({ json: recognize }))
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

  // 未配置凭证时给出提示且禁用识别
  status = { ok: true, configured: false }
  await button('项目报销').click()
  await button('工作台').click()
  await button('项目报销').click()
  await panel.getByText('尚未配置发票识别服务凭证').waitFor()
  assert.ok(await button('识别票面').isDisabled())

  await page.unroute('**/api/cloudhouse/expenses/recognize')
  await page.unroute('**/api/cloudhouse/expenses')
  await page.unroute('**/api/cloudhouse/projects*')
  console.log('项目报销 | 上传、识别、项目选择、提交、通知与附件失败提示、凭证与格式拒绝通过')
}
