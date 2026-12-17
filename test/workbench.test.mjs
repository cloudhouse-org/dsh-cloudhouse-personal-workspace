import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, stat } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { join, dirname } from 'node:path'
import { runInNewContext } from 'node:vm'
import { parse } from 'yaml'
import { categories, tasks, findTasks } from '../src/catalog.js'
import { LaunchError, openTask } from '../src/session.js'
import * as host from '../lib/host.js'

test('four categories own eight distinct prompts, with exact reimbursement fields', () => {
  assert.equal(categories.length, 4)
  assert.equal(tasks.length, 8)
  assert.equal(new Set(tasks.map(t => t.id)).size, 8)
  assert.equal(new Set(tasks.map(t => t.prompt)).size, 8)
  for (const category of categories) {
    const entries = findTasks(category.id, '')
    assert.deepEqual(entries.map(t => t.kind), ['primary', 'secondary'])
    assert.ok(entries.every(t => t.prompt === '/' + category.skill + '\n' + t.template))
  }
  assert.equal(tasks[0].prompt, '/cloudhouse-reimbursement-submit\n发票文件位置（路径）：\n所属项目：')
  for (const task of tasks.slice(4)) assert.match(task.template, /不写入|不发|不修改|不要写入/)
})

test('search combines scope, NFKC, case, aliases and multiple words', () => {
  for (const [scope, query, names] of [
    ['', '  发票 查重  ', ['reimburse', 'deduplicate']],
    ['finance', '发票查重', ['deduplicate']], ['', 'baoxiao', ['reimburse']],
    ['', 'ＷｉＫｉ', ['organize', 'audit']], ['development', 'readme 检查', ['review']],
    ['attendance', 'xlsx', ['summary']], ['finance', 'README', []], ['', 'unknown', []],
  ]) assert.deepEqual(findTasks(scope, query).map(t => t.id), names)
})

test('DSH patch, host registration, metadata and browser loader agree', async () => {
  const manifest = JSON.parse(await readFile('package.json', 'utf8'))
  const patch = parse(await readFile('cordis.patch.yml', 'utf8'))
  assert.deepEqual(patch, [{ insert: [{ id: host.name, name: manifest.name }] }])
  assert.deepEqual(host.inject, ['skills'])
  const definitions = []
  host.apply({ skills: { register: d => definitions.push(d) } })
  assert.deepEqual(definitions.map(d => d.name), categories.map(c => c.skill))
  for (const d of definitions) {
    assert.deepEqual(d.invocation, { modelInvocable: true, userInvocable: true })
    assert.deepEqual(d.resourceBase, { kind: 'directory', path: dirname(d.path) })
    const [, yaml, body] = (await readFile(d.path, 'utf8')).split(/^---\r?$/m)
    assert.deepEqual(parse(yaml), { name: d.name, description: d.description, metadata: d.metadata })
    assert.equal(d.content, body.trim())
    assert.match(d.metadata.version, /^\d+\.\d+\.\d+$/)
    assert.ok(d.content.includes('DSH') || d.content.includes('工作区'))
    for (const [, path] of d.content.matchAll(/\]\(((?:references|templates|scripts)\/[^)]+)\)/g))
      assert.ok((await stat(join(d.resourceBase.path, path))).isFile(), d.name + ' ' + path)
  }
  let plugin
  runInNewContext(await readFile('dist/client.js', 'utf8'), {
    window: { __ModuleLoader__: { load(value) { plugin = value } } },
  })
  assert.equal(plugin.id, manifest.name)
  const client = plugin.factory(id => { assert.equal(id, 'react'); return {} })
  assert.ok(client.isPlugin)
  const slots = []
  client.apply({ on() {}, slots: {
    inject: (name, run) => run(), register: (options, render) => slots.push({ ...options, render }),
  } })
  assert.deepEqual(slots.map(s => s.name), ['sidebar.panellist', 'main'])
  assert.equal(slots[0].label(), '大云屋工作台')
  assert.equal(slots[0].id, slots[1].key)
  assert.equal(slots[1].key, host.name)
})

test('standalone skill resources exclude tenant identifiers, local secrets and external code', async () => {
  const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm'
  const [pkg] = JSON.parse(execFileSync(npmBin, ['pack', '--dry-run', '--ignore-scripts', '--json',
    '--cache', '.local/npm-cache'], { encoding: 'utf8' }))
  const resources = pkg.files.map(entry => entry.path).filter(path => path.startsWith('skills/'))
  assert.equal(resources.filter(path => path.endsWith('/SKILL.md')).length, categories.length)
  for (const path of resources) {
    assert.match(path, /^skills\/cloudhouse-[a-z-]+\/(?:SKILL\.md|(?:scripts|templates|references)\/[\w.-]+\.(?:md|py|xml))$/)
    const data = await readFile(path, 'utf8')
    assert.doesNotMatch(data, /\b(?:ou_|oc_)[a-z0-9]{20,}|\b(?:tbl|fld|rec)[a-zA-Z0-9]{8,}\b|\/Users\/[^/]+\//)
  }
  assert.ok(pkg.files.some(({ path }) => path === 'lib/projects.js'))
  assert.ok(pkg.files.every(({ path }) => !/(?:team\.json|\.env|\.DS_Store|node_modules|\.local|^test\/|\.pyc$)/.test(path)))
  const browser = await readFile('dist/client.js', 'utf8')
  assert.doesNotMatch(browser, /postMessage\(|localStorage|\.submit\(|\.sendMessage\(/)
  assert.match(browser, /\/api\/cloudhouse\/projects/)
})

function harness(mode = 'modern') {
  const state = { phase: 'plain', draft: '', draftRev: 0, occurrences: [], attachmentIds: [] }
  const sessions = {
    phase: 'ready', byId: { focused: { id: 'focused', retainedBy: { mainView: 1 }, updatedAt: 1 },
      recent: { id: 'recent', updatedAt: 100 } },
  }
  const workspaces = { phase: 'ready', items: [
    { workspaceId: 'current', sessionIds: ['focused'] }, { workspaceId: 'last', sessionIds: ['recent'] },
  ] }
  const calls = []
  const binding = { ctx: {} }
  const setDraft = value => { calls.push(value); state.draft = value; state.draftRev++ }
  const input = {
    for(ctx) {
      assert.equal(ctx, binding.ctx)
      return { state: { getSnapshot: () => state }, setDraft }
    },
  }
  if (mode !== 'legacy') input.requestDraftInitialization = (target, opts) => {
    assert.equal(target, binding)
    if (mode === 'blocked') return 'blocked'
    if (opts.clearPreviousDraft) setDraft(opts.prompt)
    else if (mode === 'keep') return 'preserved'
    else {
      assert.equal(opts.whenDraftExists, 'append')
      setDraft([state.draft, opts.prompt].filter(Boolean).join('\n'))
    }
    return 'applied'
  }
  const services = {
    sessions: { list: { getSnapshot: () => sessions }, binding: () => binding },
    workspaces: { list: { getSnapshot: () => workspaces } }, conversation: { input },
  }
  const ctx = { get: key => services[key], uiWorkspace: {
    async openWorkspace(id, beforeOpen) {
      ctx.target = id
      beforeOpen(ctx.sessionId)
      ctx.opened++
    },
  }, opened: 0, sessionId: 'blank' }
  const open = (t = tasks[0], choice) => openTask(ctx, t, choice)
  return { state, sessions, workspaces, calls, ctx, open, services }
}

test('choose active workspace, then recent activity or a newly created workspace', async () => {
  const { sessions, ctx, open, workspaces } = harness()
  await open()
  assert.equal(ctx.target, 'current')
  sessions.current = 'recent'
  await open()
  assert.equal(ctx.target, 'last')
  delete sessions.current
  delete sessions.byId.focused.retainedBy
  await open()
  assert.equal(ctx.target, 'last')
  workspaces.items.push({ workspaceId: 'empty', sessionIds: [], createdAt: '2026-12-01' })
  await open()
  assert.equal(ctx.target, 'empty')
})

for (const mode of ['modern', 'keep', 'legacy']) {
  test(mode + ' — untouched templates are interchangeable and repeat clicks do not duplicate', async () => {
    const h = harness(mode)
    await h.open()
    await h.open()
    assert.deepEqual(h.calls, [tasks[0].prompt])
    await h.open(tasks[1])
    assert.equal(h.state.draft, tasks[1].prompt)
  })

  test(mode + ' — edited or attached drafts require a decision, never expose text, preserve attachments', async () => {
    const h = harness(mode)
    h.state.draft = 'private text'
    h.state.attachmentIds = ['a']
    const pending = await h.open()
    assert.ok(pending.canAppend)
    assert.ok(!JSON.stringify(pending).includes('private text'))
    assert.equal(h.ctx.opened, 0)
    await h.open(tasks[0], { ...pending, action: 'resume' })
    assert.deepEqual(h.calls, [])
    await h.open(tasks[0], { ...pending, action: 'append' })
    assert.equal(h.calls.length, 1)
    assert.equal(h.state.draft.replace(/\n+/g, '\n'), 'private text\n' + tasks[0].prompt)
    assert.deepEqual(h.state.attachmentIds, ['a'])
    assert.equal(h.ctx.opened, 2)
  })
}

test('stale decisions cannot authorize a different draft, task, attachment or session', async () => {
  const h = harness()
  h.state.draft = tasks[0].prompt
  h.state.attachmentIds = ['a']
  const pending = await h.open(tasks[1])
  const decision = { ...pending, action: 'append' }
  assert.ok(await h.open(tasks[2], decision))
  h.state.attachmentIds = ['b']
  assert.ok(await h.open(tasks[1], decision))
  h.state.attachmentIds = ['a']
  h.state.draftRev++
  assert.ok(await h.open(tasks[1], decision))
  h.ctx.sessionId = 'another'
  await assert.rejects(h.open(tasks[1], decision), /切换/)
  assert.equal(h.calls.length, 0)
})

test('older hosts cannot flatten structured references', async () => {
  for (const mode of ['legacy', 'keep']) {
    const h = harness(mode)
    h.state.draft = 'quoted file'
    h.state.occurrences = [{ start: 0, end: 11 }]
    const pending = await h.open()
    await assert.rejects(h.open(tasks[0], { ...pending, action: 'append' }), LaunchError)
    assert.equal(h.calls.length, 0)
  }
})

test('missing, pending and blocked states do not navigate or modify drafts', async () => {
  const h = harness('blocked')
  await assert.rejects(h.open({ prompt: '/unregistered' }), /任务/)
  await assert.rejects(h.open(), /未能填入/)
  h.state.phase = 'submitting'
  await assert.rejects(h.open(), /处理/)
  h.services.sessions.binding = () => undefined
  await assert.rejects(h.open(), /连接/)
  h.sessions.phase = 'loading'
  await assert.rejects(h.open(), /加载/)
  h.sessions.phase = 'ready'
  h.workspaces.items = []
  await assert.rejects(h.open(), /添加一个工作区/)
  assert.equal(h.ctx.opened, 0)
  assert.deepEqual(h.calls, [])
})

test('multi-platform installer templates cover macOS, Windows desktop and Web targets', async () => {
  const sh = await readFile('tools/install-desktop.sh', 'utf8')
  const ps1 = await readFile('tools/install-desktop.ps1', 'utf8')
  const bat = await readFile('tools/install-desktop.bat', 'utf8')
  for (const script of [sh, ps1]) {
    for (const token of ['@PACKAGE_NAME@', '@PACKAGE_FILE@', '@SHA256@']) {
      assert.ok(script.includes(token), 'Missing token ' + token)
    }
    assert.ok(script.includes('--profile'), 'Missing --profile handling')
    assert.ok(script.includes('plugin-packages'), 'Missing persistent plugin-packages cache')
    assert.doesNotMatch(script, /\/Users\/[^/]+\//)
  }
  assert.ok(sh.includes('DSH_APP') && sh.includes('remove-web'))
  assert.ok(ps1.includes('DSH_DESKTOP_DIR') && ps1.includes('resources\\runtime\\cli\\bin\\dsh.cmd'))
  assert.ok(ps1.includes('DeepSeek Harness') && ps1.includes('Uninstall'))
  assert.ok(bat.includes('@DEFAULT_ACTION@') && bat.includes('@DEFAULT_TARGET@'))
  assert.ok(bat.includes('install-desktop.ps1') && bat.includes('-ExecutionPolicy Bypass'))
  if (process.platform !== 'win32') {
    execFileSync('sh', ['-n', 'tools/install-desktop.sh'])
  }
})
