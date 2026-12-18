import test from 'node:test'
import assert from 'node:assert/strict'
import { axisLabel, boardColumns, boardDraft, dayNumber, extent, isoDay, monthGrid, monthStart, schedule, shiftPlan, timelineAxis } from '../src/project-view-utils.js'

test('看板单列活跃卡点，已结束的节点保留历史卡点且不重复计数', () => {
  const blocked = { status: '进行中', hasBlocker: true, blocker: '待联调' }
  const done = { ...blocked, status: '已结束' }
  const nodes = [blocked, done, { status: '未开始' }, { status: '进行中' }]
  const counts = split => boardColumns(nodes, split).map(({ items }) => items.length)
  assert.deepEqual(counts(true), [1, 1, 1, 1])
  assert.deepEqual(counts(false), [1, 2, 1])
  assert.equal(boardDraft(blocked, '有卡点', true), null)
  assert.equal(boardDraft(nodes[2], '有卡点', true).requireBlocker, true)
  const move = boardDraft(blocked, '进行中', true)
  assert.match(move.hint, /待联调/)
  assert.equal(move.preset.blocker, '')
  assert.equal(blocked.blocker, '待联调')
  assert.deepEqual(boardDraft(blocked, '已结束', true).preset, { status: '已结束' })
})

test('甘特图按自然日计算，拖动计划不改实际结束日期，缺失日期不补齐', () => {
  const plan = schedule({ startDate: '2028-02-28', dueDate: '2028-03-01', actualEndDate: '2028-03-03' })
  assert.equal(plan.end - plan.start + 1, 3)
  assert.deepEqual(shiftPlan(plan, 1), { startDate: '2028-02-29', dueDate: '2028-03-02' })
  assert.deepEqual(extent([plan]), { min: plan.start, max: plan.actual })
  assert.equal(schedule({ dueDate: '2026-01-31' }).start, null)
  assert.equal(extent([schedule({})]), null)
  assert.equal(schedule({ startDate: '2026-12-18', actualEndDate: '2026-12-17' }).invalid, true)
  assert.equal(dayNumber('2026-02-29'), null)
})

test('甘特图时段覆盖全部排期，周一对齐并可完整显示跨年区间', () => {
  const min = dayNumber('2026-12-01')
  const max = dayNumber('2026-12-31')
  const week = timelineAxis({ mode: 'fit', bounds: { min, max }, anchor: min, width: 660 })
  assert.equal(week.unit, 'week')
  assert.equal(isoDay(week.start), '2026-11-30')
  assert.equal(axisLabel(week.start, week.end - 1), '2026.11.30 – 2027.01.03')
  for (const mode of ['day', 'week', 'month', 'fit']) {
    const axis = timelineAxis({ mode, bounds: { min, max }, anchor: max, width: 170 })
    assert.ok(axis.start <= max && max < axis.end)
    assert.equal(axis.ticks.reduce((n, tick) => n + tick.to - tick.at, 0), axis.days)
    assert.equal(axis.groups.reduce((n, group) => n + group.to - group.at, 0), axis.days)
  }
})

test('日历以周一开头，包含闰日和完整的跨年周', () => {
  const dec = dayNumber('2026-12-17')
  assert.equal(isoDay(monthStart(dec, 1)), '2027-01-01')
  const days = monthGrid(dec)
  assert.equal(isoDay(days[0]), '2026-11-30')
  assert.equal(isoDay(days.at(-1)), '2027-01-03')
  assert.equal(days.length % 7, 0)
  assert.ok(monthGrid(dayNumber('2028-02-01')).includes(dayNumber('2028-02-29')))
})
