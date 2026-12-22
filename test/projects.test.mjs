import test from 'node:test'
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  DEFAULT_PROJECT_BASE_URL,
  ProjectServiceError,
  classifyCliError,
  createProjectLoader,
  normalizeProjectData,
  parseBaseUrl,
  parseMarkdownLink,
} from '../lib/projects.js'
import { PROJECTS_API_PATH, createUpdateChecker, isNewerVersion, registerProjectRoutes } from '../lib/host.js'

test('parseBaseUrl extracts token, table and view and rejects non-Feishu URLs', () => {
  const parsed = parseBaseUrl(DEFAULT_PROJECT_BASE_URL)
  assert.equal(parsed.baseToken, 'BsXBbG1XMarbmasDJlWcKuLqnRf')
  assert.equal(parsed.tableId, 'tbln3U2VPgQt1jhI')
  assert.equal(parsed.viewId, 'vewG43IgOV')

  assert.throws(() => parseBaseUrl('http://cloudhouse.feishu.cn/base/abc'), ProjectServiceError)
  assert.throws(() => parseBaseUrl('https://evil.example.com/base/abc'), ProjectServiceError)
  assert.throws(() => parseBaseUrl('https://cloudhouse.feishu.cn/docx/abc'), ProjectServiceError)
})

test('parseMarkdownLink handles markdown links, bare URLs and empty values', () => {
  assert.deepEqual(
    parseMarkdownLink('[【项目】官网](https://cloudhouse.feishu.cn/docx/abc)'),
    { title: '【项目】官网', url: 'https://cloudhouse.feishu.cn/docx/abc' },
  )
  assert.deepEqual(
    parseMarkdownLink('https://cloudhouse.feishu.cn/wiki/xyz'),
    { title: '查看文档', url: 'https://cloudhouse.feishu.cn/wiki/xyz' },
  )
  assert.equal(parseMarkdownLink(null), null)
  assert.equal(parseMarkdownLink('   '), null)
})

test('normalizeProjectData links nodes, computes progress, blockers, overdue and viewer ownership', () => {
  const result = normalizeProjectData({
    now: new Date('2026-12-17T06:00:00Z'),
    viewer: { openId: 'ou_me', name: '测试成员', available: true },
    projectRecords: [
      {
        record_id: 'recP1',
        项目名称: '云屋飞书接入计划',
        项目状态: ['进行中'],
        优先级: ['P0'],
        参与组别: ['软件组', '设计组'],
        项目实际负责人: [{ id: 'ou_other', name: '张幸梓' }],
        项目实际成员: [{ id: 'ou_other', name: '张幸梓' }],
        开始时间: '2026-10-01T00:00:00.000+08:00',
        预计结束时间: '2026-12-31T00:00:00.000+08:00',
        项目文档: '[项目文档](https://cloudhouse.feishu.cn/docx/p1)',
        项目群: [{ id: 'oc_1', name: '【项目】云屋飞书接入计划' }],
        项目节点: [{ id: 'recN1' }, { id: 'recN2' }],
      },
      {
        record_id: 'recP2',
        项目名称: '已完成历史项目',
        项目状态: ['已结束'],
        优先级: ['P2'],
        参与组别: ['运营组'],
      },
    ],
    nodeRecords: [
      {
        record_id: 'recN1',
        节点名称: '服务器运维',
        所属项目: [{ id: 'recP1' }],
        节点状态: ['进行中'],
        优先级: ['P1'],
        节点负责人: [{ id: 'ou_me', name: '测试成员' }],
        预计结束时间: '2026-12-15T00:00:00.000+08:00',
        节点当前卡点人工说明: '无法连接内网服务器',
        节点进度: '已购新服务器，卡点待解决',
      },
      {
        record_id: 'recN2',
        节点名称: '前端交付',
        所属项目: [{ id: 'recP1' }],
        节点状态: ['已结束'],
        优先级: ['P1'],
        节点负责人: [{ id: 'ou_other', name: '张幸梓' }],
        预计结束时间: '2026-11-01T00:00:00.000+08:00',
        节点进度: '已验收',
      },
    ],
  })

  assert.equal(result.ok, true)
  assert.equal(result.identity, 'user')
  assert.equal(result.summary.totalProjects, 2)
  assert.equal(result.summary.activeProjects, 1)
  assert.equal(result.summary.totalNodes, 2)
  assert.equal(result.summary.inProgressNodes, 1)
  assert.equal(result.summary.doneNodes, 1)
  assert.equal(result.summary.blockedNodes, 1)
  assert.equal(result.summary.activeBlockedNodes, 1)
  assert.equal(result.summary.overdueNodes, 1)
  assert.equal(result.summary.myNodes, 1)
  assert.equal(result.summary.myProjects, 1)

  const p1 = result.projects[0]
  assert.equal(p1.id, 'recP1')
  assert.equal(p1.progressPercent, 50)
  assert.equal(p1.blockerCount, 1)
  assert.equal(p1.overdueCount, 1)
  assert.equal(p1.isMine, true)
  assert.equal(p1.nodes[0].id, 'recN1')
  assert.equal(p1.nodes[0].hasBlocker, true)
  assert.equal(p1.nodes[0].isOverdue, true)
  assert.equal(p1.nodes[1].isOverdue, false)
})

test('classifyCliError maps missing CLI, auth expiration and permission errors cleanly', () => {
  assert.equal(classifyCliError({ code: 'ENOENT' }).code, 'cli_missing')
  assert.equal(classifyCliError(new Error('failed'), 'user_access_token expired').code, 'auth_required')
  assert.equal(classifyCliError(new Error('failed'), '99991672 scope missing').code, 'permission_denied')
})

test('createProjectLoader executes lark-cli with --as user, caches results and registers host route', async () => {
  const calls = []
  const runner = async (args, opts = {}) => {
    calls.push(args)
    if (args[0] === 'auth' && args[1] === 'status') {
      return {
        stdout: JSON.stringify({
          identities: { user: { available: true, status: 'ready', openId: 'ou_u1', userName: '林' } },
        }),
      }
    }
    if (args[0] === 'base' && args[1] === '+table-list') {
      assert.ok(args.includes('--as') && args[args.indexOf('--as') + 1] === 'user')
      return {
        stdout: JSON.stringify({
          ok: true,
          data: {
            tables: [
              { id: 'tblProj', name: '项目表' },
              { id: 'tblNode', name: '项目节点表' },
            ],
          },
        }),
      }
    }
    if (args[0] === 'base' && args[1] === '+record-list') {
      assert.ok(args.includes('--as') && args[args.indexOf('--as') + 1] === 'user')
      const tableId = args[args.indexOf('--table-id') + 1]
      const outFile = args[args.indexOf('--output') + 1]
      const target = opts.cwd ? join(opts.cwd, outFile) : outFile
      const row = tableId === 'tblProj'
        ? { record_id: 'recP', 项目名称: '测试项目', 项目状态: ['进行中'], 优先级: ['P0'] }
        : { record_id: 'recN', 节点名称: '测试节点', 所属项目: [{ id: 'recP' }], 节点状态: ['进行中'], 优先级: ['P0'], 节点当前卡点人工说明: '等待审批' }
      await writeFile(target, JSON.stringify(row) + '\n', 'utf8')
      return { stdout: JSON.stringify({ has_more: false, records_count: 1 }) }
    }
    throw new Error('Unexpected args: ' + args.join(' '))
  }

  const loader = createProjectLoader({ runner, cacheTtlMs: 60_000 })
  const registeredRoutes = []
  registerProjectRoutes({
    connection: { fetch: { register: route => { registeredRoutes.push(route) } } },
  }, loader)

  const registeredRoute = registeredRoutes.find(route => route.path === PROJECTS_API_PATH)
  assert.ok(registeredRoute, 'projects route is registered')
  assert.deepEqual(registeredRoute.methods, ['GET', 'POST'])

  const res1 = await registeredRoute.fetch(new Request('http://127.0.0.1/api/cloudhouse/projects'))
  assert.equal(res1.status, 200)
  const body1 = await res1.json()
  assert.equal(body1.ok, true)
  assert.equal(body1.cached, false)
  assert.equal(body1.summary.activeBlockedNodes, 1)
  assert.equal(calls.length, 4)

  const res2 = await registeredRoute.fetch(new Request('http://127.0.0.1/api/cloudhouse/projects'))
  const body2 = await res2.json()
  assert.equal(body2.cached, true)
  assert.equal(calls.length, 5) // Verify identity before serving a cached project list.

  const res3 = await registeredRoute.fetch(new Request('http://127.0.0.1/api/cloudhouse/projects?refresh=1'))
  const body3 = await res3.json()
  assert.equal(body3.cached, false)
  assert.equal(calls.length, 8) // Tables metadata is cached across refresh.
})

test('createProjectLoader enriches unique user avatars with cache and fallback', async () => {
  const avatarCalls = []
  const runner = async (args, opts = {}) => {
    if (args[0] === 'auth' && args[1] === 'status') {
      return { stdout: JSON.stringify({ identities: { user: { available: true, status: 'ready', openId: 'ou_u1', userName: '林' } } }) }
    }
    if (args[0] === 'base' && args[1] === '+table-list') {
      return { stdout: JSON.stringify({ ok: true, data: { tables: [{ id: 'tblProj', name: '项目表' }, { id: 'tblNode', name: '项目节点表' }] } }) }
    }
    if (args[0] === 'base' && args[1] === '+record-list') {
      const tableId = args[args.indexOf('--table-id') + 1]
      const outFile = args[args.indexOf('--output') + 1]
      const target = opts.cwd ? join(opts.cwd, outFile) : outFile
      const row = tableId === 'tblProj'
        ? { record_id: 'recP', 项目名称: '头像项目', 项目状态: ['进行中'], 项目实际负责人: [{ id: 'ou_u1', name: '林' }] }
        : {
            record_id: 'recN', 节点名称: '头像节点', 所属项目: [{ id: 'recP' }], 节点状态: ['进行中'],
            节点负责人: [{ id: 'ou_u1', name: '林' }], 节点成员: [{ id: 'ou_u2', name: '陈' }],
          }
      await writeFile(target, JSON.stringify(row) + '\n', 'utf8')
      return { stdout: JSON.stringify({ has_more: false, records_count: 1 }) }
    }
    if (args[0] === 'api' && args[1] === 'GET' && args[2] === '/open-apis/contact/v3/users/batch') {
      const params = JSON.parse(args[args.indexOf('--params') + 1])
      avatarCalls.push(...params.user_ids)
      return {
        stdout: JSON.stringify({
          ok: true,
          data: {
            items: [
              { open_id: 'ou_u1', avatar: { avatar_72: 'https://s1-imfile.feishucdn.com/avatar-u1.webp' } },
            ],
          },
        }),
      }
    }
    throw new Error('Unexpected args: ' + args.join(' '))
  }

  const loader = createProjectLoader({ runner, cacheTtlMs: 60_000 })
  const first = await loader.load()
  assert.deepEqual(avatarCalls.sort(), ['ou_u1', 'ou_u2'])
  assert.equal(first.projects[0].lead.avatar, 'https://s1-imfile.feishucdn.com/avatar-u1.webp')
  assert.equal(first.nodes[0].lead.avatar, 'https://s1-imfile.feishucdn.com/avatar-u1.webp')
  assert.equal(first.nodes[0].members[0].avatar, undefined)

  await loader.load({ refresh: true })
  assert.equal(avatarCalls.length, 2)
})

test('createUpdateChecker compares releases, caches result and fails silently', async () => {
  assert.equal(isNewerVersion('0.3.6', '0.3.5'), true)
  assert.equal(isNewerVersion('0.3.5', '0.3.5'), false)
  assert.equal(isNewerVersion('0.3.5', '0.3.5-rc.1'), true)

  let calls = 0
  const checkUpdate = createUpdateChecker({
    currentVersion: '0.3.5',
    fetchImpl: async () => {
      calls++
      return new Response(JSON.stringify({
        tag_name: 'v0.3.7',
        html_url: 'https://github.com/cloudhouse-org/dsh-cloudhouse-personal-workspace/releases/tag/v0.3.7',
      }), { status: 200 })
    },
  })
  const routes = new Map()
  registerProjectRoutes({
    connection: { fetch: { register: def => routes.set(def.path, def) } },
  }, createProjectLoader({ runner: async () => ({ stdout: '{}' }) }), { updateChecker: checkUpdate })

  const r1 = await routes.get('/api/cloudhouse/update').fetch(new Request('http://127.0.0.1/api/cloudhouse/update'))
  const b1 = await r1.json()
  assert.equal(b1.hasUpdate, true)
  assert.equal(b1.latest, '0.3.7')
  const r2 = await routes.get('/api/cloudhouse/update').fetch(new Request('http://127.0.0.1/api/cloudhouse/update'))
  const b2 = await r2.json()
  assert.equal(b2.hasUpdate, true)
  assert.equal(calls, 1)
  const r3 = await routes.get('/api/cloudhouse/update').fetch(new Request('http://127.0.0.1/api/cloudhouse/update?refresh=1'))
  const b3 = await r3.json()
  assert.equal(b3.hasUpdate, true)
  assert.equal(calls, 2)

  const checkFail = createUpdateChecker({
    currentVersion: '0.3.5',
    fetchImpl: async () => { throw new Error('offline') },
  })
  const failed = await checkFail()
  assert.deepEqual(failed, { ok: true, current: '0.3.5', hasUpdate: false })
})
