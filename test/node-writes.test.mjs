import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createNodeWriter } from '../lib/node-writes.js'

const context = { viewerId: 'me', tableId: 'nodes', projectId: 'project' }
const schema = [
  { name: '节点名称', type: 'text' },
  { name: '所属项目', type: 'link', link_table: 'projects' },
  { name: '节点状态', type: 'select', options: [{ name: '未开始' }] },
  { name: '节点进度人工说明', type: 'text' },
  { name: '节点当前卡点人工说明', type: 'text' },
  { name: '预计结束时间', type: 'datetime' },
]
function fixture(existing, after) {
  const submitted = []
  const snapshot = {
    viewer: { openId: 'me', canUpdate: true, canCreate: true },
    meta: { baseToken: 'test', projectsTableId: 'projects', nodesTableId: 'nodes' },
    projects: [{ id: 'project' }], nodes: existing,
  }
  const save = createNodeWriter({
    load: async ({ refresh }) => { assert.ok(refresh); return snapshot },
    clearCache() {},
    async runner(args, { cwd }) {
      assert.equal(args[args.indexOf('--as') + 1], 'user')
      if (args[1] === '+field-list') return { stdout: JSON.stringify({ data: { fields: schema } }) }
      assert.equal(args.at(-1), '@edit.json')
      submitted.push([args[1], JSON.parse(await readFile(join(cwd, 'edit.json'), 'utf8'))])
      snapshot.nodes = after
      return { stdout: JSON.stringify({ ok: true, data: { record_id_list: ['new'] } }) }
    },
  })
  return { submitted, save }
}

test('编辑仅提交变动字段，允许清空卡点，拒绝覆盖飞书中的新值', async () => {
  const node = { id: 'node', projectId: 'project', progress: '自动', manualProgress: '旧', blocker: '卡点', dueDate: '' }
  const changes = { manualProgress: '完成', blocker: '', dueDate: '2026-12-19' }
  const { save, submitted } = fixture([node], [{ ...node, ...changes }])
  const update = { ...context, action: 'update', nodeId: node.id, expected: node, changes }
  const result = await save(update)
  assert.equal(result.data.nodes[0].progress, '自动')
  await assert.rejects(save(update), { code: 'conflict' })
  assert.deepEqual(submitted, [['+record-batch-update', { update_records: { node: {
    节点进度人工说明: '完成', 节点当前卡点人工说明: null, 预计结束时间: '2026-12-19 00:00',
  } } }]])
})

test('创建节点关联所选项目，以回读记录确认结果', async () => {
  const node = { id: 'new', name: '验收', status: '未开始', projectId: 'project' }
  const { save, submitted } = fixture([], [node])
  const result = await save({ ...context, action: 'create', name: '验收', changes: {} })
  assert.equal(result.id, 'new')
  assert.deepEqual(submitted, [['+record-batch-create', { create_records: [
    { 节点名称: '验收', 所属项目: [{ id: 'project' }], 节点状态: ['未开始'] },
  ] }]])
})
