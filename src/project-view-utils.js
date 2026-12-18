// A blocker is a note on an unfinished node, never a fourth Feishu status.
export const blockedColumn = '有卡点'
export function laneFor(node, splitBlocked = true) {
  if (node.status === '已结束') return '已结束'
  return splitBlocked && node.hasBlocker ? blockedColumn : node.status
}

export function boardColumns(nodes, splitBlocked) {
  const labels = ['未开始', '进行中', ...(splitBlocked ? [blockedColumn] : []), '已结束']
  const lanes = new Map(labels.map(label => [label, []]))
  for (const node of nodes) {
    const key = laneFor(node, splitBlocked)
    if (!lanes.has(key)) lanes.set(key, [])
    lanes.get(key).push(node)
  }
  return Array.from(lanes, ([label, items]) => ({ label, items }))
}

// A drop only prepares a draft. Saving still uses the original node for conflict checks.
export function boardDraft(node, target, splitBlocked) {
  const source = node && laneFor(node, splitBlocked)
  if (source === target) return null
  if (target === blockedColumn) {
    return {
      preset: { status: !node || node.status === '已结束' ? '进行中' : node.status },
      requireBlocker: true,
      hint: node?.status === '已结束' ? '将重新打开节点，保留原有实际结束日期。请核对卡点。' : '填写当前卡点后，该节点会出现在「有卡点」列。',
    }
  }
  const preset = { status: target }
  if (!node) return { preset }
  if (source === blockedColumn && target !== '已结束') {
    return { preset: { ...preset, blocker: '' }, hint: '移出卡点列将清空原说明「' + node.blocker + '」。请确认卡点已解决。' }
  }
  return { preset, hint: '将节点状态改为「' + target + '」。请核对排期和实际结束时间。' }
}

// Day numbers are UTC calendar dates, not local instants. DST cannot shift a bar or day cell.
const DAY = 86400000
export function dayNumber(ymd) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null
  const n = Date.parse(ymd) / DAY
  return Number.isFinite(n) && isoDay(n) === ymd ? n : null
}
export const isoDay = n => new Date(n * DAY).toISOString().slice(0, 10)
const parts = n => {
  const d = new Date(n * DAY)
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, date: d.getUTCDate(), weekday: (d.getUTCDay() + 6) % 7 }
}
export const monthTitle = n => {
  const { year, month } = parts(n)
  return year + ' 年 ' + month + ' 月'
}
export const shortDay = n => {
  const { month, date } = parts(n)
  return month + '月' + date + '日'
}
export function axisLabel(start, end) {
  if (parts(start).year !== parts(end).year) {
    return isoDay(start).replaceAll('-', '.') + ' – ' + isoDay(end).replaceAll('-', '.')
  }
  return shortDay(start) + ' – ' + shortDay(end)
}
export const monthStart = (n, shift = 0) => {
  const { year, month } = parts(n)
  return Date.UTC(year, month - 1 + shift, 1) / DAY
}
const monday = n => n - parts(n).weekday
export const weekdays = ['一', '二', '三', '四', '五', '六', '日']

export function monthGrid(n) {
  const start = monthStart(n)
  const next = monthStart(n, 1)
  const first = monday(start)
  return Array.from({ length: monday(next - 1) + 7 - first }, (_, i) => first + i)
}

export function schedule(node) {
  const start = dayNumber(node.startDate)
  const due = dayNumber(node.dueDate)
  const actual = dayNumber(node.actualEndDate)
  const end = due ?? actual
  const invalid = start != null && [due, actual].some(day => day != null && day < start)
  return { start, due, actual, end, invalid }
}

export function extent(items) {
  let min = Infinity, max = -Infinity
  for (const { start, due, actual } of items) {
    for (const day of [start, due, actual]) {
      if (day == null) continue
      min = Math.min(min, day)
      max = Math.max(max, day)
    }
  }
  return min > max ? null : { min, max }
}

// Use a bounded number of time labels even for schedules spanning multiple years.
// The right edge is exclusive. A one-day task occupies a whole day.
export function timelineAxis({ mode, anchor, bounds, width }) {
  const room = Math.max(155, width)
  const dayCount = Math.max(5, Math.floor(room / 29))
  const weekCount = Math.max(3, Math.floor(room / 65))
  const monthCount = Math.max(3, Math.floor(room / 62))
  let unit = mode
  let start, end, stride = 1
  if (mode === 'fit') {
    const low = bounds?.min ?? anchor
    const high = bounds?.max ?? anchor
    const margin = Math.max(1, Math.ceil((Math.min(dayCount, 14) - (high - low + 1)) / 2))
    start = low - margin
    end = high + margin + 1
    if (end - start <= dayCount) unit = 'day'
    else if (end - start <= weekCount * 7) {
      unit = 'week'
      start = monday(start)
      end = monday(end - 1) + 7
    } else {
      unit = 'month'
      start = monthStart(start)
      end = monthStart(end - 1, 1)
      const a = parts(start), b = parts(end)
      stride = Math.max(1, Math.ceil(((b.year - a.year) * 12 + b.month - a.month) / monthCount))
    }
  } else if (mode === 'day') {
    start = anchor - Math.floor(dayCount / 2)
    end = start + dayCount
  } else if (mode === 'week') {
    start = monday(anchor) - Math.floor(weekCount / 2) * 7
    end = start + weekCount * 7
  } else {
    start = monthStart(anchor, -Math.floor(monthCount / 2))
    end = monthStart(start, monthCount)
  }
  const ticks = [], groups = []
  for (let at = start; at < end;) {
    const { year, month, date, weekday } = parts(at)
    const to = Math.min(end, unit === 'month' ? monthStart(at, stride) : at + (unit === 'week' ? 7 : 1))
    const label = month + '/' + date
    const lastDay = parts(to - 1)
    const title = unit === 'day' ? String(date) : unit === 'week' ?
      (room * 7 / (end - start) >= 97 ? label + ' – ' + lastDay.month + '/' + lastDay.date : label)
      : month + '月'
    const group = unit === 'day' ? monthTitle(at) : year + ' 年'
    const last = groups.at(-1)
    if (last?.title === group) last.to = to
    else groups.push({ at, to, title: group })
    ticks.push({ at, to, title, weekend: unit === 'day' && weekday >= 5, sub: unit === 'day' ? weekdays[weekday] : '' })
    at = to
  }
  if (unit !== 'day' && groups.length === 1 && parts(start).year !== parts(end - 1).year) {
    groups[0].title = parts(start).year + ' – ' + parts(end - 1).year + ' 年'
  }
  return { start, end, unit, ticks, groups, days: end - start }
}

export function shiftPlan(plan, delta) {
  const preset = {}
  if (plan.start != null) preset.startDate = isoDay(plan.start + delta)
  if (plan.due != null) preset.dueDate = isoDay(plan.due + delta)
  return preset
}
