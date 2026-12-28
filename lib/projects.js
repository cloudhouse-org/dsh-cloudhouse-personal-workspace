import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { cliEnvironment, resolveLark, userIdentity } from './lark-runtime.js'

const execFileAsync = promisify(execFile)

export const DEFAULT_PROJECT_BASE_URL =
  'https://cloudhouse.feishu.cn/base/BsXBbG1XMarbmasDJlWcKuLqnRf?table=tbln3U2VPgQt1jhI&view=vewG43IgOV'

const ALLOWED_HOST = /(?:^|\.)(?:feishu\.cn|larkoffice\.com|larksuite\.com)$/i
const PRIORITY_RANK = { P0: 0, P1: 1, P2: 2 }
const NODE_STATUS_RANK = { 进行中: 0, 未开始: 1, 已结束: 2 }
const PROJECT_STATUS_RANK = {
  进行中: 0,
  '已立项（未开始）': 1,
  立项中: 2,
  申请中: 3,
  待申报: 4,
  已申报: 5,
  已结束: 6,
  已关闭: 7,
}
const ACTIVE_PROJECT_STATUSES = new Set(['进行中', '立项中', '申请中', '已立项（未开始）', '待申报', '已申报'])

export class ProjectServiceError extends Error {
  constructor(code, message, hint = '') {
    super(message)
    this.name = 'ProjectServiceError'
    this.code = code
    this.hint = hint
  }
}

export function parseBaseUrl(rawUrl) {
  const input = String(rawUrl || DEFAULT_PROJECT_BASE_URL).trim()
  let parsed
  try {
    parsed = new URL(input)
  } catch {
    throw new ProjectServiceError('invalid_url', '无效的飞书多维表格链接。', '请提供完整的飞书 Base URL（例如 https://xxx.feishu.cn/base/...）。')
  }
  if (parsed.protocol !== 'https:' || !ALLOWED_HOST.test(parsed.hostname)) {
    throw new ProjectServiceError('invalid_url', '仅支持飞书/Lark 多维表格链接。', '请检查链接域名是否为 feishu.cn / larkoffice.com。')
  }
  const match = parsed.pathname.match(/\/base\/([A-Za-z0-9]+)/)
  if (!match) {
    throw new ProjectServiceError('invalid_url', '链接中未找到多维表格 token。', '请复制多维表格地址栏中的完整链接。')
  }
  return {
    url: parsed.toString(),
    baseToken: match[1],
    tableId: parsed.searchParams.get('table') || '',
    viewId: parsed.searchParams.get('view') || '',
  }
}

export function parseJsonOutput(text) {
  const trimmed = String(text || '').trim()
  if (!trimmed) return null
  try {
    return JSON.parse(trimmed)
  } catch {
    const start = trimmed.indexOf('{')
    const end = trimmed.lastIndexOf('}')
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1))
      } catch {
        return null
      }
    }
    return null
  }
}

export function classifyCliError(error, stderr = '', stdout = '') {
  if (error?.code === 'ENOENT') {
    return new ProjectServiceError(
      'cli_missing',
      '未找到兼容的飞书 CLI。',
      '请使用最新版完整安装包，或在「环境与账号」中重新检测。',
    )
  }
  if (error?.name === 'AbortError' || error?.code === 'ABORT_ERR') {
    return new ProjectServiceError('aborted', '请求已取消。')
  }
  const combined = [stderr, stdout, error?.message].filter(Boolean).join('\n')
  const parsed = parseJsonOutput(stdout) || parseJsonOutput(stderr)
  if (parsed?.error?.subtype === 'not_configured') {
    return new ProjectServiceError('not_configured', '首次使用需要配置飞书应用。', '前往「环境与账号」打开链接完成配置。')
  }
  if (error?.code === 10) return new ProjectServiceError('confirmation_required', '飞书要求额外确认，本次操作已停止。')
  const apiMessage = parsed?.error?.message || parsed?.msg || parsed?.message || ''
  const lower = (combined + ' ' + apiMessage).toLowerCase()

  if (
    lower.includes('not logged in') ||
    lower.includes('login required') ||
    lower.includes('user_access_token') ||
    lower.includes('token expired') ||
    lower.includes('unauthorized') ||
    lower.includes('未登录') ||
    lower.includes('登录已过期') ||
    lower.includes('user identity')
  ) {
    return new ProjectServiceError(
      'auth_required',
      '当前飞书用户身份未登录或授权已过期。',
      '请前往「环境与账号」登录飞书。',
    )
  }
  if (
    lower.includes('permission') ||
    lower.includes('forbidden') ||
    lower.includes('no access') ||
    lower.includes('scope') ||
    lower.includes('1254302') ||
    lower.includes('99991672') ||
    lower.includes('无权限')
  ) {
    return new ProjectServiceError(
      'permission_denied',
      '当前飞书账号缺少所需权限。',
      '请在「环境与账号」检查授权，并向表格管理员确认协作权限。',
    )
  }
  return new ProjectServiceError(
    'cli_error',
    '飞书请求未能完成。',
    '请检查网络连接或重新检测飞书账号。',
  )
}

export async function runLarkCli(args, { signal, timeout = 25000, bin, cwd } = {}) {
  try {
    const executable = bin || (await resolveLark()).path
    const { stdout, stderr } = await execFileAsync(executable, args, {
      windowsHide: true,
      timeout,
      signal,
      cwd,
      maxBuffer: 16 * 1024 * 1024,
      encoding: 'utf8',
      env: cliEnvironment(),
    })
    return { stdout, stderr }
  } catch (error) {
    throw classifyCliError(error, error?.stderr, error?.stdout)
  }
}

function firstSelect(value) {
  if (Array.isArray(value)) return String(value[0] || '').trim()
  if (typeof value === 'string') return value.trim()
  return ''
}

function multiSelect(value) {
  if (!Array.isArray(value)) return []
  return value.map(item => String(item || '').trim()).filter(Boolean)
}

function cleanText(value) {
  if (value === null || value === undefined) return ''
  return String(value).trim()
}

function safeAvatarUrl(value) {
  const url = cleanText(value)
  return /^https:\/\/[^\s]+$/i.test(url) ? url : ''
}

function normalizeUsers(value) {
  if (!Array.isArray(value)) return []
  return value
    .filter(item => item && (item.id || item.name))
    .map(item => {
      const user = { id: String(item.id || ''), name: String(item.name || item.id || '') }
      const avatar = safeAvatarUrl(item.avatar || item.avatar_thumb || item.avatar_url)
      if (avatar) user.avatar = avatar
      return user
    })
}

function normalizeChat(value) {
  if (!Array.isArray(value) || !value.length) return null
  const item = value[0]
  if (!item) return null
  return { id: String(item.id || ''), name: String(item.name || item.id || '') }
}

export function parseMarkdownLink(value) {
  const text = cleanText(value)
  if (!text) return null
  const md = text.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/)
  if (md) return { title: md[1].trim(), url: md[2].trim() }
  const bare = text.match(/https?:\/\/[^\s)]+/)
  if (bare) return { title: text === bare[0] ? '查看文档' : text, url: bare[0] }
  return null
}

function normalizeDate(value) {
  const text = cleanText(value)
  if (!text) return ''
  const match = text.match(/^(\d{4}-\d{2}-\d{2})/)
  return match ? match[1] : text
}

function todayYmd(now = new Date()) {
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function compareNullableDate(a, b) {
  if (a && b) return a.localeCompare(b)
  if (a) return -1
  if (b) return 1
  return 0
}

function extractLinkIds(value) {
  if (!Array.isArray(value)) return []
  return value.map(item => (typeof item === 'string' ? item : item?.id)).filter(Boolean)
}

function normalizeNodeRecord(row, projectMap, viewerId, today) {
  const projectIds = extractLinkIds(row['所属项目'])
  const projectId = projectIds[0] || ''
  const parentProject = projectMap.get(projectId)
  const lead = normalizeUsers(row['节点负责人'])[0] || null
  const members = normalizeUsers(row['节点成员'])
  const status = firstSelect(row['节点状态']) || '未开始'
  const priority = firstSelect(row['优先级'])
  const blocker = cleanText(row['节点当前卡点人工说明'])
  const progress = cleanText(row['节点进度'])
  const manualProgress = cleanText(row['节点进度人工说明'])
  const startDate = normalizeDate(row['开始时间'])
  const dueDate = normalizeDate(row['预计结束时间'])
  const actualEndDate = normalizeDate(row['实际结束时间'])
  const isOverdue = Boolean(dueDate && status !== '已结束' && dueDate < today)
  const isMine = Boolean(
    viewerId && (lead?.id === viewerId || members.some(m => m.id === viewerId)),
  )

  return {
    id: String(row.record_id || ''),
    projectId,
    projectName: parentProject?.name || '未关联项目',
    projectStatus: parentProject?.status || '',
    projectGroups: parentProject?.groups || [],
    name: cleanText(row['节点名称']) || '未命名节点',
    status,
    priority,
    lead,
    members,
    startDate,
    dueDate,
    actualEndDate,
    doc: parseMarkdownLink(row['节点文档']),
    chat: normalizeChat(row['节点群']),
    progress,
    manualProgress,
    blocker,
    hasBlocker: Boolean(blocker),
    isOverdue,
    isMine,
  }
}

function sortNodesList(a, b) {
  const blockerDiff = Number(b.hasBlocker) - Number(a.hasBlocker)
  if (blockerDiff !== 0) return blockerDiff
  const statusDiff = (NODE_STATUS_RANK[a.status] ?? 9) - (NODE_STATUS_RANK[b.status] ?? 9)
  if (statusDiff !== 0) return statusDiff
  const prioDiff = (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9)
  if (prioDiff !== 0) return prioDiff
  const dueDiff = compareNullableDate(a.dueDate, b.dueDate)
  if (dueDiff !== 0) return dueDiff
  return a.name.localeCompare(b.name, 'zh-CN')
}

function recomputeProjectStats(projects, nodes, viewerId = '') {
  const projectMap = new Map()
  for (const project of projects) {
    project.nodes = []
    project.isMine = Boolean(
      viewerId && (
        project.lead?.id === viewerId ||
        project.applicant?.id === viewerId ||
        project.advisor?.id === viewerId ||
        (project.members || []).some(m => m.id === viewerId)
      ),
    )
    projectMap.set(project.id, project)
  }

  for (const node of nodes) {
    const parentProject = projectMap.get(node.projectId)
    if (parentProject) {
      parentProject.nodes.push(node)
      if (node.isMine) parentProject.isMine = true
    }
  }

  for (const project of projects) {
    project.nodes.sort(sortNodesList)
    project.totalNodes = project.nodes.length
    project.doneNodes = project.nodes.filter(n => n.status === '已结束').length
    project.inProgressNodes = project.nodes.filter(n => n.status === '进行中').length
    project.notStartedNodes = project.nodes.filter(n => n.status === '未开始').length
    project.blockerCount = project.nodes.filter(n => n.hasBlocker).length
    project.overdueCount = project.nodes.filter(n => n.isOverdue).length
    if (project.totalNodes > 0) {
      project.progressPercent = Math.round((project.doneNodes / project.totalNodes) * 100)
    } else if (project.status === '已结束') {
      project.progressPercent = 100
    } else {
      project.progressPercent = 0
    }
  }

  projects.sort((a, b) => {
    const statusDiff = (PROJECT_STATUS_RANK[a.status] ?? 9) - (PROJECT_STATUS_RANK[b.status] ?? 9)
    if (statusDiff !== 0) return statusDiff
    const blockerDiff = b.blockerCount - a.blockerCount
    if (blockerDiff !== 0) return blockerDiff
    const prioDiff = (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9)
    if (prioDiff !== 0) return prioDiff
    const nodeDiff = b.inProgressNodes - a.inProgressNodes
    if (nodeDiff !== 0) return nodeDiff
    return a.name.localeCompare(b.name, 'zh-CN')
  })

  nodes.sort(sortNodesList)

  return {
    totalProjects: projects.length,
    activeProjects: projects.filter(p => p.status === '进行中').length,
    totalNodes: nodes.length,
    inProgressNodes: nodes.filter(n => n.status === '进行中').length,
    doneNodes: nodes.filter(n => n.status === '已结束').length,
    notStartedNodes: nodes.filter(n => n.status === '未开始').length,
    blockedNodes: nodes.filter(n => n.hasBlocker).length,
    activeBlockedNodes: nodes.filter(n => n.hasBlocker && n.status !== '已结束').length,
    overdueNodes: nodes.filter(n => n.isOverdue).length,
    myNodes: nodes.filter(n => n.isMine).length,
    myProjects: projects.filter(p => p.isMine).length,
  }
}

function collectPeople(projects, nodes, viewer) {
  const byId = new Map()
  const add = user => {
    if (!user?.id || byId.has(user.id)) return
    byId.set(user.id, { id: user.id, name: user.name || user.id, ...(user.avatar ? { avatar: user.avatar } : {}) })
  }
  if (viewer?.openId) add({ id: viewer.openId, name: viewer.name || viewer.openId })
  for (const project of projects) {
    add(project.lead)
    add(project.applicant)
    add(project.advisor)
    for (const member of project.members || []) add(member)
  }
  for (const node of nodes) {
    add(node.lead)
    for (const member of node.members || []) add(member)
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
}

export function normalizeProjectData({
  projectRecords = [],
  nodeRecords = [],
  viewer = null,
  meta = {},
  now = new Date(),
}) {
  const today = todayYmd(now)
  const viewerId = viewer?.openId || ''

  const projectMap = new Map()
  const projects = projectRecords.map(row => {
    const leadList = normalizeUsers(row['项目实际负责人'])
    const members = normalizeUsers(row['项目实际成员'])
    const applicantList = normalizeUsers(row['申请人'])
    const advisorList = normalizeUsers(row['指导老师'])
    const lead = leadList[0] || null
    const applicant = applicantList[0] || null
    const advisor = advisorList[0] || null
    const status = firstSelect(row['项目状态']) || '未设置'
    const priority = firstSelect(row['优先级'])
    const project = {
      id: String(row.record_id || ''),
      name: cleanText(row['项目名称']) || '未命名项目',
      status,
      priority,
      category: firstSelect(row['项目类别']),
      source: firstSelect(row['项目来源']),
      groups: multiSelect(row['参与组别']),
      lead,
      members,
      applicant,
      advisor,
      startDate: normalizeDate(row['开始时间']),
      dueDate: normalizeDate(row['预计结束时间']),
      actualEndDate: normalizeDate(row['实际结束时间']),
      doc: parseMarkdownLink(row['项目文档']),
      chat: normalizeChat(row['项目群']),
      outcome: cleanText(row['项目成果']),
      notes: cleanText(row['备注']),
      linkedNodeIds: extractLinkIds(row['项目节点']),
      nodes: [],
      totalNodes: 0,
      doneNodes: 0,
      inProgressNodes: 0,
      notStartedNodes: 0,
      blockerCount: 0,
      overdueCount: 0,
      progressPercent: 0,
      isActive: ACTIVE_PROJECT_STATUSES.has(status),
      isOverdue: false,
      isMine: false,
    }
    project.isOverdue = Boolean(
      project.dueDate &&
      project.isActive &&
      project.dueDate < today,
    )
    projectMap.set(project.id, project)
    return project
  })

  const nodes = nodeRecords.map(row => normalizeNodeRecord(row, projectMap, viewerId, today))
  const summary = recomputeProjectStats(projects, nodes, viewerId)
  const people = collectPeople(projects, nodes, viewer)

  return {
    ok: true,
    identity: 'user',
    fetchedAt: now.toISOString(),
    today,
    viewer,
    meta,
    summary,
    projects,
    nodes,
    people,
  }
}

async function fetchAllTableRecords(baseToken, tableId, { runner, signal }) {
  const dir = await mkdtemp(join(tmpdir(), 'cloudhouse-base-'))
  try {
    const records = []
    let offset = 0
    for (let page = 0; page < 10; page++) {
      const fileName = `${tableId}-${page}.ndjson`
      const outPath = join(dir, fileName)
      const args = [
        'base', '+record-list',
        '--base-token', baseToken,
        '--table-id', tableId,
        '--format', 'ndjson',
        '--output', fileName,
        '--as', 'user',
      ]
      if (offset > 0) args.push('--offset', String(offset))
      const { stdout } = await runner(args, { signal, cwd: dir })
      const manifest = parseJsonOutput(stdout)
      const content = await readFile(outPath, 'utf8')
      for (const line of content.split(/\r?\n/)) {
        if (!line.trim()) continue
        records.push(JSON.parse(line))
      }
      if (!manifest?.has_more || !manifest?.next_offset) break
      offset = manifest.next_offset
    }
    return records
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

async function readViewerStatus({ runner, signal }) {
  const { stdout } = await runner(['auth', 'status', '--json'], { signal, timeout: 10000 })
  const viewer = userIdentity(parseJsonOutput(stdout))
  if (!viewer.available) {
    throw new ProjectServiceError('auth_required', '请登录飞书后查看项目。', '前往「环境与账号」完成授权。')
  }
  return viewer
}

function selectTables(tables, preferredTableId) {
  const projectsTable = tables.find(t => t.name === '项目表')
  const nodesTable = tables.find(t => t.id === preferredTableId && t.name === '项目节点表') ||
    tables.find(t => t.name === '项目节点表')
  if (!projectsTable || !nodesTable) {
    throw new ProjectServiceError('schema_mismatch', '多维表格中未找到「项目表」或「项目节点表」。', '请检查大云屋项目管理系统的表格链接。')
  }
  return { projectsTable, nodesTable }
}

const AVATAR_CACHE_TTL_MS = 30 * 60_000

async function enrichUserAvatars(data, { runner, signal, avatarCache, ttlMs = AVATAR_CACHE_TTL_MS }) {
  const users = []
  for (const project of data.projects) {
    if (project.lead) users.push(project.lead)
    for (const member of project.members || []) users.push(member)
  }
  for (const node of data.nodes) {
    if (node.lead) users.push(node.lead)
    for (const member of node.members || []) users.push(member)
  }

  const now = Date.now()
  const missing = []
  const seen = new Set()
  for (const user of users) {
    const id = user.id
    if (!/^ou_[a-zA-Z0-9]+$/.test(id) || user.avatar || seen.has(id)) continue
    seen.add(id)
    const cached = avatarCache.get(id)
    if (!cached || now - cached.ts >= ttlMs) missing.push(id)
  }

  if (missing.length) {
    for (let i = 0; i < missing.length; i += 50) {
      if (signal?.aborted) break
      const chunk = missing.slice(i, i + 50)
      try {
        const { stdout } = await runner(
          [
            'api', 'GET', '/open-apis/contact/v3/users/batch',
            '--params', JSON.stringify({ user_ids: chunk, user_id_type: 'open_id' }),
            '--as', 'user',
          ],
          { signal, timeout: 8000 },
        )
        const parsed = parseJsonOutput(stdout)
        const items = Array.isArray(parsed?.data?.items) ? parsed.data.items : []
        const byId = new Map()
        for (const item of items) {
          const openId = item?.open_id
          if (!openId) continue
          const avatar = safeAvatarUrl(
            item?.avatar?.avatar_72 || item?.avatar?.avatar_240 || item?.avatar_thumb || item?.avatar_url,
          )
          byId.set(openId, avatar)
        }
        const ts = Date.now()
        for (const id of chunk) {
          avatarCache.set(id, { avatar: byId.get(id) || '', ts })
        }
      } catch {
        const ts = Date.now()
        for (const id of chunk) {
          avatarCache.set(id, { avatar: '', ts })
        }
      }
    }
  }

  for (const user of users) {
    if (user.avatar) continue
    const avatar = avatarCache.get(user.id)?.avatar
    if (avatar) user.avatar = avatar
  }
}

const SCHEMA_CACHE_TTL_MS = 10 * 60_000

export function createProjectLoader({ runner = runLarkCli, cacheTtlMs = 60_000, nowFn = () => new Date() } = {}) {
  const cache = new Map()
  const inflight = new Map()
  const avatarCache = new Map()
  const tablesCache = new Map()
  const schemaCache = new Map()

  function peek({ url } = {}) {
    const target = parseBaseUrl(url || process.env.CLOUDHOUSE_PROJECT_BASE_URL || DEFAULT_PROJECT_BASE_URL)
    for (const [key, entry] of cache.entries()) {
      if (key.startsWith(JSON.stringify([target.url]) .slice(0, -1))) {
        return { ...entry.data, cached: true }
      }
    }
    return null
  }

  async function resolveTables(target, signal) {
    const tableKey = `${target.baseToken}:${target.tableId}`
    const cachedTables = tablesCache.get(tableKey)
    if (cachedTables && Date.now() - cachedTables.ts < SCHEMA_CACHE_TTL_MS) {
      return cachedTables.value
    }
    const { stdout: tableStdout } = await runner(
      ['base', '+table-list', '--base-token', target.baseToken, '--as', 'user'],
      { signal },
    )
    const tablePayload = parseJsonOutput(tableStdout)
    const tables = tablePayload?.data?.tables
    if (!Array.isArray(tables) || !tables.length) {
      throw new ProjectServiceError(
        'schema_mismatch',
        '未能读取到多维表格的数据表列表。',
        '请确认当前飞书账号对该多维表格有读取权限。',
      )
    }
    const selected = selectTables(tables, target.tableId)
    tablesCache.set(tableKey, { ts: Date.now(), value: selected })
    return selected
  }

  async function getSchema({ baseToken, tableId, signal, refresh = false } = {}) {
    const key = `${baseToken}:${tableId}`
    if (!refresh) {
      const cached = schemaCache.get(key)
      if (cached && Date.now() - cached.ts < SCHEMA_CACHE_TTL_MS) {
        return cached.fields
      }
    }
    const { stdout } = await runner(
      ['base', '+field-list', '--base-token', baseToken, '--table-id', tableId, '--as', 'user'],
      { signal },
    )
    const fields = parseJsonOutput(stdout)?.data?.fields
    if (Array.isArray(fields)) {
      schemaCache.set(key, { ts: Date.now(), fields })
    }
    return fields
  }

  async function readNode({ baseToken, tableId, nodeId, projects = [], viewerId = '', signal } = {}) {
    const dir = await mkdtemp(join(tmpdir(), 'cloudhouse-node-read-'))
    try {
      const outName = 'node.ndjson'
      const outPath = join(dir, outName)
      await runner(
        [
          'base', '+record-get',
          '--base-token', baseToken,
          '--table-id', tableId,
          '--record-id', nodeId,
          '--format', 'ndjson',
          '--output', outName,
          '--as', 'user',
        ],
        { signal, cwd: dir },
      )
      const content = await readFile(outPath, 'utf8')
      const line = content.split(/\r?\n/).find(l => l.trim())
      if (!line) return null
      const row = JSON.parse(line)
      const projectMap = new Map(projects.map(p => [p.id, p]))
      return normalizeNodeRecord(row, projectMap, viewerId, todayYmd(nowFn()))
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {})
    }
  }

  function applyNodeMutation({ snapshot, action, id, projectId, name, delta }) {
    const now = nowFn()
    const today = todayYmd(now)
    const viewerId = snapshot.viewer?.openId || ''
    const peopleById = new Map((snapshot.people || []).map(p => [p.id, p]))
    const resolveUser = uid => (uid ? peopleById.get(uid) || { id: uid, name: uid } : null)

    const projects = snapshot.projects.map(p => ({ ...p, nodes: [] }))
    const projectMap = new Map(projects.map(p => [p.id, p]))
    const parentProject = projectMap.get(projectId)
    let nodes = snapshot.nodes.map(n => ({ ...n }))

    if (action === 'create') {
      const lead = delta.leadId ? resolveUser(delta.leadId) : null
      const members = Array.isArray(delta.memberIds) ? delta.memberIds.map(resolveUser).filter(Boolean) : []
      const status = delta.status || '未开始'
      const dueDate = delta.dueDate || ''
      const blocker = delta.blocker || ''
      const node = {
        id,
        projectId,
        projectName: parentProject?.name || '未关联项目',
        projectStatus: parentProject?.status || '',
        projectGroups: parentProject?.groups || [],
        name,
        status,
        priority: delta.priority || '',
        lead,
        members,
        startDate: delta.startDate || '',
        dueDate,
        actualEndDate: delta.actualEndDate || '',
        doc: null,
        chat: null,
        progress: '',
        manualProgress: delta.manualProgress || '',
        blocker,
        hasBlocker: Boolean(blocker),
        isOverdue: Boolean(dueDate && status !== '已结束' && dueDate < today),
        isMine: Boolean(viewerId && (lead?.id === viewerId || members.some(m => m.id === viewerId))),
      }
      nodes.push(node)
    } else {
      nodes = nodes.map(n => {
        if (n.id !== id) return n
        const next = { ...n }
        if (Object.hasOwn(delta, 'status')) next.status = delta.status
        if (Object.hasOwn(delta, 'priority')) next.priority = delta.priority
        if (Object.hasOwn(delta, 'startDate')) next.startDate = delta.startDate
        if (Object.hasOwn(delta, 'dueDate')) next.dueDate = delta.dueDate
        if (Object.hasOwn(delta, 'actualEndDate')) next.actualEndDate = delta.actualEndDate
        if (Object.hasOwn(delta, 'manualProgress')) next.manualProgress = delta.manualProgress
        if (Object.hasOwn(delta, 'blocker')) {
          next.blocker = delta.blocker
          next.hasBlocker = Boolean(delta.blocker)
        }
        if (Object.hasOwn(delta, 'leadId')) {
          next.lead = delta.leadId ? resolveUser(delta.leadId) : null
        }
        if (Object.hasOwn(delta, 'memberIds')) {
          next.members = delta.memberIds.map(resolveUser).filter(Boolean)
        }
        next.isOverdue = Boolean(next.dueDate && next.status !== '已结束' && next.dueDate < today)
        next.isMine = Boolean(viewerId && (next.lead?.id === viewerId || (next.members || []).some(m => m.id === viewerId)))
        return next
      })
    }

    const summary = recomputeProjectStats(projects, nodes, viewerId)
    const people = collectPeople(projects, nodes, snapshot.viewer)
    const updated = {
      ...snapshot,
      fetchedAt: now.toISOString(),
      today,
      summary,
      projects,
      nodes,
      people,
    }
    const cacheKey = JSON.stringify([snapshot.meta.baseUrl, snapshot.viewer])
    cache.set(cacheKey, { ts: Date.now(), data: updated })
    return { ...updated, cached: false }
  }

  async function load({ url, refresh = false, signal } = {}) {
    const target = parseBaseUrl(url || process.env.CLOUDHOUSE_PROJECT_BASE_URL || DEFAULT_PROJECT_BASE_URL)
    const viewer = await readViewerStatus({ runner, signal })
    const key = JSON.stringify([target.url, viewer])
    if (refresh) cache.delete(key)
    const cached = cache.get(key)
    if (!refresh && cached && Date.now() - cached.ts < cacheTtlMs) {
      return { ...cached.data, cached: true }
    }
    if (!refresh && inflight.has(key)) {
      return inflight.get(key)
    }

    const promise = (async () => {
      const { projectsTable, nodesTable } = await resolveTables(target, signal)

      const [projectRecords, nodeRecords] = await Promise.all([
        fetchAllTableRecords(target.baseToken, projectsTable.id, { runner, signal }),
        fetchAllTableRecords(target.baseToken, nodesTable.id, { runner, signal }),
      ])

      const data = normalizeProjectData({
        projectRecords,
        nodeRecords,
        viewer,
        meta: {
          baseUrl: target.url,
          baseToken: target.baseToken,
          projectsTableId: projectsTable.id,
          projectsTableName: projectsTable.name,
          nodesTableId: nodesTable.id,
          nodesTableName: nodesTable.name,
          viewId: target.viewId,
        },
        now: nowFn(),
      })

      await enrichUserAvatars(data, { runner, signal, avatarCache })
      data.people = collectPeople(data.projects, data.nodes, data.viewer)

      if (inflight.get(key) === promise) cache.set(key, { ts: Date.now(), data })
      return { ...data, cached: false }
    })()

    inflight.set(key, promise)
    try {
      return await promise
    } finally {
      if (inflight.get(key) === promise) inflight.delete(key)
    }
  }

  return {
    load,
    peek,
    getSchema,
    readNode,
    applyNodeMutation,
    runner,
    clearCache() {
      cache.clear()
      inflight.clear()
      avatarCache.clear()
      tablesCache.clear()
      schemaCache.clear()
    },
  }
}
