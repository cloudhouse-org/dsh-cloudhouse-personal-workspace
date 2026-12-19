// Exercise the actual packed plugin against a throwaway DSH Web profile. No key,
// model selection, file from the user's workspace or chat submission is needed.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, delimiter, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { inspectProjects } from './test-projects-ui.mjs'
import { inspectExpenses } from './test-expenses-ui.mjs'
import { tasks, categories } from '../src/catalog.js'

const root = await mkdtemp(join(tmpdir(), 'cloudhouse-dsh-'))
const output = resolve(process.env.DSH_SCREENSHOTS || '.local/screenshots')
const isWin = process.platform === 'win32'
const npmBin = isWin ? 'npm.cmd' : 'npm'
const executable = process.env.DSH_BIN || (isWin ? 'dsh.cmd' : 'dsh')
const cwd = join(root, 'project')
const env = {
  PATH: process.env.PATH,
  HOME: join(root, 'home'),
  USERPROFILE: join(root, 'home'),
  DSH_HOME: join(root, 'config'),
  DSH_TELEMETRY_DISABLED: '1',
  // Use DSH's in-app directory picker, even on hosts with a native file picker.
  SSH_TTY: join(root, 'terminal'),
  LANG: 'en_US.UTF-8',
  TMPDIR: join(root, 'tmp'),
  TEMP: join(root, 'tmp'),
  TMP: join(root, 'tmp'),
  ...(isWin ? {
    SYSTEMROOT: process.env.SYSTEMROOT,
    COMSPEC: process.env.COMSPEC,
    PATHEXT: process.env.PATHEXT,
    APPDATA: join(root, 'home', 'AppData', 'Roaming'),
    LOCALAPPDATA: join(root, 'home', 'AppData', 'Local'),
  } : {}),
}
const needsShell = isWin && /\.(?:cmd|bat)$/i.test(executable)
const args = { cwd, env, timeout: 45000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], shell: needsShell }
const run = (...command) => execFileSync(executable, command, args).trim()
let host, browser, page
let step = '安装'

function resolveExecutable(bin) {
  if (basename(bin) !== bin) return bin
  const exts = isWin ? ['', ...(process.env.PATHEXT || '.CMD;.EXE;.BAT').split(';')] : ['']
  for (const dir of (env.PATH || '').split(delimiter)) {
    for (const ext of exts) {
      const candidate = join(dir, bin + ext)
      if (existsSync(candidate)) return candidate
    }
  }
  return null
}

// A real npm DSH installation exposes its Cordis runtime. Check the model-facing
// instructions and paths of the installed tarball without ever calling a model.
async function inspectRegistry() {
  const bin = resolveExecutable(executable)
  if (!bin) {
    console.log('未解析到 CLI 路径，继续测试 DSH 前端')
    return
  }
  const path = await realpath(bin)
  const normalized = path.replaceAll('\\', '/')
  if (!normalized.endsWith('/dsh/lib/bin.js')) {
    console.log('独立运行时无法直接导入注册表，继续测试 DSH 前端')
    return
  }
  const require = createRequire(path)
  const { Context } = await import(pathToFileURL(require.resolve('@deepseek-ai/cordis')))
  const { SkillRegistry, renderSkillContent } = await import(pathToFileURL(require.resolve('@deepseek-ai/dsh-skill')))
  const profile = join(env.DSH_HOME, 'profiles', 'web')
  const entry = createRequire(join(profile, 'package.json')).resolve('dsh-cloudhouse-personal-workspace')
  const plugin = await import(pathToFileURL(entry))
  const ctx = new Context()
  ctx.plugin(SkillRegistry)
  const scope = ctx.plugin(plugin)
  await ctx.lifecycle?.flush?.()
  assert.equal((await ctx.skills.list()).length, categories.length)
  for (const { skill } of categories) {
    const item = await ctx.skills.get(skill)
    assert.ok(item.invocation.modelInvocable && item.invocation.userInvocable)
    assert.ok(item.resourceBase.path.startsWith(await realpath(profile)))
    const rendered = renderSkillContent(item)
    assert.ok(rendered.includes(item.resourceBase.path))
    assert.ok(rendered.includes(item.content))
    assert.ok((await readFile(item.path, 'utf8')).includes(item.content))
  }
  // Feed the actual DSH pre-step listeners the same plaintext the composer emits.
  // Only the empty session, event dispatcher and working directory are fixtures.
  const skillTool = await import(pathToFileURL(require.resolve('@deepseek-ai/dsh-tool-skill')))
  const listeners = []
  const hooks = {
    skills: ctx.skills, get: () => undefined,
    workingDirectory: { ensure: async () => cwd, host: () => undefined },
    tools: { register(tool) { this.tool = tool }, get() { return this.tool } },
    on(event, callback) { if (event === 'agent/pre-step') listeners.push(callback) },
  }
  skillTool.apply(hooks)
  async function invocation(prompt, source) {
    const data = {
      agent: { session: { header: { cwd }, surface: { nodes: [] }, seq: 0 } },
      signal: new AbortController().signal,
      messages: [{ source: { kind: source }, content: [{ type: 'text', text: prompt }] }],
    }
    const run = listeners.reduceRight((next, fn) => () => fn(data, next),
      async () => ({ kind: 'continue', messages: data.messages }))
    const result = await run()
    return result.messages.filter(message => message.source.kind === 'skill-invocation')
  }
  for (const { prompt, skill } of tasks) {
    const injected = await invocation(prompt, 'user')
    assert.deepEqual(injected.map(item => item.source.name), [skill])
    assert.ok(injected[0].content[0].text.includes((await ctx.skills.get(skill)).content))
  }
  assert.deepEqual(await invocation(tasks[0].prompt, 'external'), [])
  assert.deepEqual(await invocation('/cloudhouse-unknown', 'user'), [])
  await scope.dispose()
  assert.equal((await ctx.skills.list()).length, 0)
  await ctx.scope?.dispose?.()
  console.log('注册表、8 个模板的 DSH 指令注入、未注册与外部文本、资源路径和卸载清理均通过')
}

async function serve() {
  host = spawn(executable, ['web', '--no-open', '--host', '127.0.0.1', '--port', '0'], {
    env, cwd, stdio: ['ignore', 'pipe', 'pipe'], shell: needsShell,
  })
  let logs = ''
  for (const stream of [host.stdout, host.stderr]) {
    stream.setEncoding('utf8')
    stream.on('data', chunk => { logs = (logs + chunk).slice(-16384) })
  }
  for (let n = 0; n < 300; n++) {
    const url = logs.match(/http:\/\/127\.0\.0\.1:\d+[^\s\x1b]*(?=\s|\x1b)/)?.[0]
    if (url) return url
    if (host.exitCode != null) break
    await delay(100)
  }
  throw Error('DSH Web 启动失败，请检查 DSH_BIN 和本地端口权限')
}

const button = name => page.getByRole('button', { name, exact: true })
const capture = (name, locator = page) =>
  locator.screenshot({ path: join(output, name + '.png'), animations: 'disabled' })
const pause = () => page.waitForTimeout(280)
const panel = async () => {
  await button('大云屋工作台').click()
  await page.locator('.chw').waitFor()
}

async function enter() {
  step = '首次运行'
  await button('大云屋工作台').waitFor()
  for (const label of ['继续', '稍后配置', '关闭', '跳过', '跳过', '我知道了']) {
    await pause()
    const b = button(label).last()
    if (await b.isVisible()) await b.click()
  }
  if (await page.getByText('暂无会话', { exact: true }).isVisible()) {
    // Old versions have no default workspace. Check the copyable fallback first.
    await panel()
    await button('报销').click()
    await page.getByText('未能打开任务', { exact: true }).waitFor()
    assert.equal(await page.locator('.chw dialog textarea').inputValue(), tasks[0].prompt)
    await page.locator('.chw dialog .chw-close').click()
    await button('添加工作区').click()
    await page.getByText('主目录', { exact: true }).first().waitFor()
    await button('打开').click()
  }
  await page.locator('[contenteditable=true]:visible').first().waitFor()
}

async function inspectLayout() {
  step = '工作台布局'
  await panel()
  const app = page.locator('.chw')
  assert.match(await page.title(), /DeepSeek Harness/)
  assert.equal(await app.locator('h1').innerText(), '大云屋工作台')
  assert.equal(await page.locator('vite-error-overlay, #webpack-dev-server-client-overlay, [data-nextjs-dialog-overlay]').count(), 0)
  await app.locator('img').evaluate(img => img.decode())
  const badge = button('大云屋工作台').locator('img')
  await badge.evaluate(img => img.decode())
  assert.equal(await badge.getAttribute('src'), await app.locator('img').getAttribute('src'))
  await app.locator('.chw-art').first().evaluate(async item => {
    const img = new Image()
    img.src = getComputedStyle(item, '::before').backgroundImage.slice(5, -2)
    await img.decode()
  })
  await pause()
  assert.equal(await app.locator('.chw-card').count(), 4)
  assert.equal(await app.locator('.chw-row').count(), 4)
  await capture('workbench')
  const box = await app.boundingBox()
  const size = page.viewportSize()
  await page.setViewportSize({
    width: Math.round(1487 + size.width - box.width),
    height: Math.round(1058 + size.height - box.height),
  })
  await pause()
  const nativeSize = await app.boundingBox()
  assert.deepEqual([Math.round(nativeSize.width), Math.round(nativeSize.height)], [1487, 1058])
  const copy = await app.evaluate(el => {
    const view = el.getBoundingClientRect()
    const out = []
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const isText = node.nodeType === Node.TEXT_NODE
      const label = isText ? node.textContent.trim() : node.placeholder
      if (!label) continue
      const item = isText ? node.parentElement : node
      const box = item.getBoundingClientRect()
      if (box.width && box.height && box.top >= view.top && box.bottom <= view.bottom) out.push(label)
    }
    return out
  })
  for (const task of tasks) assert.ok(copy.includes(task.title) && copy.includes(task.description), task.title)
  await writeFile(join(output, 'panel.txt'), copy.join('\n') + '\n')
  await capture('panel', app)
  await page.emulateMedia({ colorScheme: 'dark' })
  await pause()
  if (await app.getAttribute('data-scheme') === 'dark') await capture('dark', app)
  else console.log('DSH 使用固定主题，未跟随系统深色模式')
  await page.emulateMedia({ colorScheme: 'light' })
  await button('收起侧边栏').click()
  await pause()
  for (const width of [1080, 950, 780, 640, 390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await pause()
    const layout = await app.evaluate(el => {
      const content = el.querySelector('main')
      const cards = [...el.querySelectorAll('.chw-card, .chw-row, .chw-rail')]
      return {
        width: el.clientWidth,
        overflow: [el, content, ...cards].filter(node => node.scrollWidth > node.clientWidth + 1).length,
      }
    })
    assert.equal(layout.overflow, 0, '工作台横向溢出，窗口宽度 ' + width)
    if (width === 390 || width === 780) {
      console.log('窗口', width, '面板', layout.width)
      await capture(width === 390 ? 'mobile' : 'tablet')
    }
  }
  await page.setViewportSize(size)
  await pause()
  const expand = page.getByRole('button', { name: /^(打开|展开)侧边栏$/ }).first()
  if (await expand.isVisible()) await expand.click()
  await pause()
}

async function inspectControls() {
  step = '分类与模板'
  for (const category of categories) {
    await button(category.name).click()
    const matches = tasks.filter(task => task.category === category.id)
    assert.equal(await page.locator('.chw main :is(.chw-card-trigger, .chw-row-trigger)').count(), 2)
    for (const task of matches) assert.ok(await button(task.title).isVisible())
    assert.equal(await page.locator('.chw textarea').inputValue(), matches[0].prompt)
    if (category.id === 'finance') {
      await capture('category')
      await button('复制模板').click()
      await page.locator('.chw-template-status').filter({ hasText: /^已复制$/ }).waitFor()
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), matches[0].prompt)
    }
  }
  await button('工作台').click()
  await button('使用说明').click()
  assert.equal(await page.locator('.chw dialog dd').count(), 4)
  await page.keyboard.press('Escape')
  await page.locator('.chw dialog').waitFor({ state: 'hidden' })
  step = '搜索与快捷键'
  await page.keyboard.press('/')
  const search = page.getByRole('textbox', { name: '搜索任务' })
  assert.ok(await search.evaluate(el => document.activeElement === el))
  await search.fill('不存在的功能')
  await page.getByText('没有找到与「不存在的功能」匹配的任务').waitFor()
  await search.press('Escape')
  assert.equal(await search.inputValue(), '')
  await search.fill('ＷｉＫｉ')
  assert.equal(await page.locator('.chw-row').count(), 2)
  await button('清空搜索').click()
  await search.fill('发票查重')
  await search.press('Enter')
  await draft(tasks.find(t => t.id === 'deduplicate').prompt)
}

const editor = () => page.locator('[contenteditable=true]:visible').first()
async function draft(expected) {
  await editor().waitFor()
  await page.waitForFunction(text => [...document.querySelectorAll('[contenteditable=true]')]
    .some(el => el.getClientRects().length && [...el.querySelectorAll('p')].map(p => p.textContent).join('\n') === text), expected)
  if (expected.startsWith('/cloudhouse-')) {
    const command = editor().locator('[data-composer-text-ref]').first()
    await command.waitFor()
    assert.equal(await command.textContent(), expected.split('\n')[0])
  }
}

async function inspectLaunch() {
  for (const task of tasks) {
    step = '启动 ' + task.title
    await panel()
    await button(task.title).click()
    await draft(task.prompt)
    if (task.id === 'reimburse') await capture('reimbursement')
  }
  step = '未编辑模板附带图片'
  await page.locator('input[type=file]').first().setInputFiles(resolve('icon.png'))
  const thumbnail = page.locator('img[alt="icon.png"]').first()
  await thumbnail.waitFor()
  await panel()
  await button('报销').click()
  await button('回到原稿').click()
  await draft(tasks.at(-1).prompt)
  await thumbnail.waitFor()
  await thumbnail.hover()
  await page.locator('button[aria-label*="icon.png"]').first().click()
  await thumbnail.waitFor({ state: 'hidden' })
  step = '已有草稿'
  const note = tasks.at(-1).prompt + 'QA-DRAFT'
  await editor().locator('p').last().click()
  await page.keyboard.press('End')
  await page.keyboard.type('QA-DRAFT')
  await draft(note)
  step = '保护原稿'
  await panel()
  await button('报销').click()
  const dialog = page.locator('.chw dialog')
  await dialog.waitFor()
  assert.ok(!(await dialog.innerText()).includes(note))
  await dialog.getByText('原稿中还有其他斜杠指令，发送后可能同时调用多个技能。').waitFor()
  await capture('conflict')
  await button('取消').click()
  await button('报销').click()
  await button('回到原稿').click()
  await draft(note)
  step = '追加模板'
  await page.locator('input[type=file]').first().setInputFiles(resolve('icon.png'))
  await thumbnail.waitFor()
  await panel()
  await button('报销').click()
  await button('追加模板').click()
  await editor().waitFor()
  const appended = (await editor().innerText()).replace(/\n+/g, '\n')
  assert.equal(appended, note + '\n' + tasks[0].prompt)
  await thumbnail.waitFor()
  await thumbnail.hover()
  await page.locator('button[aria-label*="icon.png"]').first().click()
  await thumbnail.waitFor({ state: 'hidden' })

  step = '切换工作区'
  const picker = button('选择工作区')
  const previous = (await picker.innerText()).trim()
  const other = '测试第二工作区'
  await mkdir(join(env.HOME, other))
  await button('添加工作区').click()
  await button(other).click()
  await button('打开').click()
  await picker.filter({ hasText: other }).waitFor()
  await panel()
  await button('知识库巡检').click()
  await draft(tasks.find(t => t.id === 'audit').prompt)
  assert.equal((await picker.innerText()).trim(), other)
  await capture('other-workspace')
  step = '切回原工作区'
  await page.getByText(previous, { exact: true }).first().hover()
  await button('在“' + previous + '”中新建会话').click()
  await picker.filter({ hasText: previous }).waitFor()
  assert.equal((await editor().innerText()).replace(/\n+/g, '\n'), appended)
  await panel()
  await button('检查 README').click()
  await button('回到原稿').click()
  assert.equal((await picker.innerText()).trim(), previous)
  assert.equal((await editor().innerText()).replace(/\n+/g, '\n'), appended)
}

try {
  await Promise.all([env.HOME, env.DSH_HOME, env.TMPDIR, cwd, output].map(dir => mkdir(dir, { recursive: true })))
  let pkg = process.env.DSH_PACKAGE
  if (!pkg) {
    const base = execFileSync(npmBin, ['pack', '--silent', '--ignore-scripts', '--cache', join(root, 'npm'),
      '--pack-destination', root], { encoding: 'utf8' }).trim()
    pkg = join(root, base)
  }
  const version = run('--version')
  run('web', '--help')
  run('plugin', '--profile', 'web', 'add', resolve(pkg))
  step = 'Skill 注册表'
  await inspectRegistry()
  step = '启动 DSH Web'
  const url = await serve()
  browser = await chromium.launch({ headless: true })
  const context = await browser.newContext({
    viewport: { width: 1440, height: 980 }, locale: 'zh-CN', colorScheme: 'light',
    permissions: ['clipboard-read', 'clipboard-write'],
  })
  const origin = new URL(url).origin
  await context.route('**/*', route => {
    const target = new URL(route.request().url())
    return target.origin === origin || !/^https?:$/.test(target.protocol) ? route.continue() : route.abort()
  })
  page = await context.newPage()
  page.setDefaultTimeout(6500)
  await page.route('**/api/cloudhouse/account*', route => route.fulfill({ json: {
    ok: true, state: 'connected', readable: true, fetchedAt: new Date(2026, 11, 18, 10, 15),
    cli: { version: '1.0.101', source: 'system' }, user: { name: '林知夏', canCreate: true, canUpdate: true },
  } }))
  const errors = []
  const consoleIssues = []
  page.on('pageerror', err => errors.push(err.name))
  page.on('console', message => {
    if (['warning', 'error'].includes(message.type())) consoleIssues.push(message.type())
  })
  console.log('DSH', version, 'Chromium', browser.version(), origin)
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 })
  await enter()
  await inspectLayout()
  step = '项目管理'
  await inspectProjects({ page, capture, pause, button })
  step = '项目报销'
  await inspectExpenses({ page, capture, pause, button })
  await inspectControls()
  await inspectLaunch()
  assert.deepEqual(errors, [])
  assert.deepEqual(consoleIssues, [])
  console.log('页面身份、工作台可见性、错误覆盖层、控制台和未捕获错误检查通过')
  console.log('通过 | 本地包安装、分类、搜索、模板复制、8 个任务、附件保护、草稿取消/返回/追加、工作区隔离、响应式布局')
} catch (error) {
  if (page) await capture('failure').catch(() => {})
  // The boot URL contains a browser trust secret. Never echo server output or full URLs.
  console.error(step, String(error).replace(/https?:\/\/\S+/g, '[local]').slice(0, 700))
  process.exitCode = 1
} finally {
  await browser?.close()
  if (host && host.exitCode == null && host.signalCode == null) {
    const closed = once(host, 'exit')
    host.kill('SIGTERM')
    if (!await Promise.race([closed, delay(4000, null, { ref: false })])) {
      host.kill('SIGKILL')
      await closed
    }
  }
  await rm(root, { force: true, recursive: true })
}
