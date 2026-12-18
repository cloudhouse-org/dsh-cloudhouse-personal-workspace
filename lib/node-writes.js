import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { ProjectServiceError, parseJsonOutput } from './projects.js'

// The automatic progress field is deliberately absent. Only creation can set the parent and name.
const fields = {
  manualProgress: ['节点进度人工说明', 'text'],
  blocker: ['节点当前卡点人工说明', 'text'],
  startDate: ['开始时间', 'datetime'],
  dueDate: ['预计结束时间', 'datetime'],
  actualEndDate: ['实际结束时间', 'datetime'],
  priority: ['优先级', 'select'],
  status: ['节点状态', 'select'],
  leadId: ['节点负责人', 'user'],
  memberIds: ['节点成员', 'user_list'],
}
const invalid = message => new ProjectServiceError('invalid_edit', message)
const conflict = message => new ProjectServiceError('conflict', message, '请保留需要的文字，重新加载后再编辑。')
const unverified = () => new ProjectServiceError('unverified', '无法确认本次写入结果。', '请刷新核对飞书记录，避免重复提交。')

function normalizeIdList(value) {
  if (!Array.isArray(value)) throw invalid('成员格式无效。')
  const seen = new Set()
  const out = []
  for (const item of value) {
    if (typeof item !== 'string') throw invalid('成员格式无效。')
    const id = item.trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push(id)
  }
  return out
}

function sameIdList(a = [], b = []) {
  if (a.length !== b.length) return false
  const left = [...a].sort()
  const right = [...b].sort()
  return left.every((id, index) => id === right[index])
}

function nodeFieldValue(node, key) {
  if (!node) return key === 'memberIds' ? [] : ''
  if (key === 'leadId') return node.lead?.id || ''
  if (key === 'memberIds') return (node.members || []).map(m => m.id).filter(Boolean)
  return node[key] ?? ''
}

function changes(input, creating) {
  if (!input.changes || typeof input.changes !== 'object' || Array.isArray(input.changes)) throw invalid('缺少修改内容。')
  const result = {}
  for (const [key, value] of Object.entries(input.changes)) {
    if (!Object.hasOwn(fields, key)) throw invalid('包含不支持的字段。')
    const [label, type] = fields[key]
    if (type === 'user_list') {
      const next = normalizeIdList(value)
      if (!creating) {
        const prev = normalizeIdList(input.expected?.[key] ?? [])
        if (!sameIdList(next, prev)) result[key] = next
      } else if (next.length) {
        result[key] = next
      }
      continue
    }
    if (typeof value !== 'string') throw invalid('包含不支持的字段。')
    const text = value.trim()
    if (type === 'datetime' && text && (!/^\d{4}-\d{2}-\d{2}$/.test(text) ||
        !Number.isFinite(Date.parse(text)) || new Date(text).toISOString().slice(0, 10) !== text)) throw invalid(label + '无效。')
    if (key === 'priority' && !['', 'P0', 'P1', 'P2'].includes(text)) throw invalid('优先级无效。')
    if (key === 'status' && !['未开始', '进行中', '已结束'].includes(text)) throw invalid('节点状态无效。')
    if (!creating && typeof input.expected?.[key] !== 'string') throw invalid('缺少编辑前的字段值。')
    if (creating ? text : text !== input.expected[key]) result[key] = text
  }
  if (creating) {
    if (typeof input.name !== 'string' || !input.name.trim()) throw invalid('请填写节点名称。')
    result.status ||= '未开始'
  } else if (!Object.keys(result).length) throw invalid('没有需要保存的更改。')
  return result
}

function buildRecord(schema, delta, projectId, projectTableId, name) {
  const record = {}
  function field(label, type) {
    const item = schema.find(f => f.name === label)
    if (item?.type !== type) throw new ProjectServiceError('schema_mismatch', '请检查飞书字段「' + label + '」的名称和类型。')
    return item
  }
  if (name) {
    field('节点名称', 'text')
    if (field('所属项目', 'link').link_table !== projectTableId) throw invalid('节点表与项目表的关联不匹配。')
    record['节点名称'] = name
    record['所属项目'] = [{ id: projectId }]
  }
  for (const [key, value] of Object.entries(delta)) {
    const [label, type] = fields[key]
    const spec = field(label, type === 'user_list' ? 'user' : type)
    if (type === 'user_list') {
      if (spec.multiple === false) throw new ProjectServiceError('schema_mismatch', '请检查飞书字段「' + label + '」是否允许多选。')
      record[label] = value.length ? value.map(id => ({ id })) : null
    } else if (type === 'user') {
      record[label] = value ? [{ id: value }] : null
    } else {
      if (type === 'select' && value && !spec.options?.some(o => o.name === value)) throw invalid(label + '选项已变化，请刷新。')
      record[label] = !value ? null : type === 'select' ? [value] : type === 'datetime' ? value + ' 00:00' : value
    }
  }
  return record
}

async function submit(loader, args, body, signal, keepCache = false) {
  const cwd = await mkdtemp(join(tmpdir(), 'cloudhouse-node-'))
  try {
    // Keep user-entered text out of the command line and process listings.
    await writeFile(join(cwd, 'edit.json'), JSON.stringify(body), { mode: 0o600 })
    const { stdout } = await loader.runner([...args, '--json', '@edit.json'], { signal, cwd })
    const result = parseJsonOutput(stdout)
    const ignored = result?.data?.ignored_fields ?? result?.ignored_fields
    if (!result?.ok || (ignored && Object.keys(ignored).length)) throw unverified()
    return result.data
  } catch (err) {
    if (['auth_required', 'permission_denied', 'confirmation_required', 'not_configured'].includes(err.code)) throw err
    throw unverified()
  } finally {
    if (!keepCache) loader.clearCache()
    await rm(cwd, { recursive: true, force: true }).catch(() => {})
  }
}

function valuesMatch(current, key, expectedValue) {
  const actual = nodeFieldValue(current, key)
  if (key === 'memberIds') return sameIdList(actual, expectedValue)
  return actual === expectedValue
}

async function saveNode(loader, input, signal) {
  const creating = input?.action === 'create'
  if (!creating && input?.action !== 'update') throw invalid('请选择创建或编辑节点。')
  const delta = changes(input, creating)
  const load = () => loader.load({ signal, refresh: true })
  const fastMode = Boolean(loader.applyNodeMutation && loader.peek)
  // Resolve tables and the user on the host, independent of client-supplied paths.
  const snapshot = (fastMode && loader.peek()) || (await load())
  const { viewer, meta } = snapshot
  if (input.viewerId !== viewer.openId || input.tableId !== meta.nodesTableId) throw conflict('账号或数据表已更换。')
  if (!(creating ? viewer.canCreate : viewer.canUpdate)) {
    throw new ProjectServiceError('permission_denied', '请在「环境与账号」补充节点写入授权。')
  }

  let node = null
  if (creating) {
    if (!snapshot.projects.some(p => p.id === input.projectId)) throw conflict('找不到所属项目。')
  } else {
    node = fastMode && loader.readNode
      ? await loader.readNode({
        baseToken: meta.baseToken, tableId: meta.nodesTableId, nodeId: input.nodeId,
        projects: snapshot.projects, viewerId: viewer.openId, signal,
      })
      : snapshot.nodes.find(n => n.id === input.nodeId)
    if (!node || node.projectId !== input.projectId) throw conflict('节点不存在或已更换所属项目。')
    const stale = Object.keys(delta).filter(k => !valuesMatch(node, k, input.expected[k]))
    if (stale.length) throw conflict('飞书中的' + stale.map(k => '「' + fields[k][0] + '」').join('、') + '已更新。')
  }
  const next = { ...node, ...delta }
  if (next.startDate && (next.dueDate && next.dueDate < next.startDate ||
    next.actualEndDate && next.actualEndDate < next.startDate)) throw invalid('结束日期不能早于开始日期。')

  const target = ['--base-token', meta.baseToken, '--table-id', meta.nodesTableId, '--as', 'user']
  const schema = loader.getSchema
    ? await loader.getSchema({ baseToken: meta.baseToken, tableId: meta.nodesTableId, signal })
    : parseJsonOutput((await loader.runner(['base', '+field-list', ...target], { signal })).stdout)?.data?.fields
  if (!Array.isArray(schema)) throw invalid('无法确认节点表字段，请检查字段读取权限。')
  const name = creating ? input.name.trim() : ''
  const record = buildRecord(schema, delta, input.projectId, meta.projectsTableId, name)
  const operation = creating ? '+record-batch-create' : '+record-batch-update'
  const body = creating ? { create_records: [record] } : { update_records: { [node.id]: record } }
  const saved = await submit(loader, ['base', operation, ...target], body, signal, fastMode)
  const id = creating ? saved?.record_id_list?.[0] : node.id
  if (!id) throw unverified()

  if (fastMode) {
    const data = loader.applyNodeMutation({ snapshot, action: creating ? 'create' : 'update', id, projectId: input.projectId, name, delta })
    return { ok: true, id, data }
  }

  // Only retry the read. A successful create must never be repeated on a slow Base sync.
  for (const wait of [0, 850]) {
    if (wait) await delay(wait, null, { signal })
    const data = await load().catch(() => null)
    const current = data?.nodes.find(n => n.id === id)
    if (data?.viewer.openId === viewer.openId && current && current.projectId === input.projectId &&
        (!creating || current.name === name) && Object.keys(delta).every(k => valuesMatch(current, k, delta[k]))) {
      return { ok: true, id, data }
    }
  }
  throw unverified()
}

export function createNodeWriter(loader) {
  let saving = false
  return async (input, signal) => {
    if (saving) throw new ProjectServiceError('busy', '有节点正在保存，请稍后再试。')
    saving = true
    try {
      return await saveNode(loader, input, signal)
    } finally {
      saving = false
    }
  }
}
