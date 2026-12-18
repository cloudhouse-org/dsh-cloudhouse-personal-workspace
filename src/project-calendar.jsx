import React, { useMemo, useRef } from 'react'
import { Icon } from './icons.jsx'
import { Avatar, StatusMark } from './project-board.jsx'
import { PeriodControls } from './project-gantt.jsx'
import { dayNumber, isoDay, laneFor, monthGrid, monthStart, monthTitle, shortDay, weekdays } from './project-view-utils.js'

const calendarFields = { dueDate: '预计结束', startDate: '开始时间', actualEndDate: '实际结束' }

function DayEvent({ node, onSelect }) {
  return <button className="chw-day-event" data-lane={laneFor(node)} data-late={node.isOverdue}
    title={node.projectName + ' · ' + node.name} onClick={() => onSelect(node)} aria-haspopup="dialog">
    <span>{node.name}</span>
  </button>
}

export function ProjectCalendar({ nodes, today, onCreate, onSelect, view, update }) {
  const now = dayNumber(today)
  const { field, chosen = now } = view
  const agenda = useRef(null)
  const byDay = useMemo(() => {
    const map = new Map()
    for (const node of nodes) {
      const day = dayNumber(node[field])
      if (!map.has(day)) map.set(day, [])
      map.get(day).push(node)
    }
    return map
  }, [nodes, field])
  const days = monthGrid(chosen)
  const missing = byDay.get(null)?.length || 0
  const undated = Boolean(view.undated && missing)
  const selected = byDay.get(undated ? null : chosen) || []
  const first = monthStart(chosen)
  const last = monthStart(chosen, 1)
  const scheduled = Array.from(byDay.keys()).filter(day => day != null)
  const emptyMonth = !scheduled.some(n => n >= first && n < last)
  function select(day, showAgenda = false) {
    update({ field, chosen: day ?? chosen, undated: day == null })
    if (showAgenda) requestAnimationFrame(() => {
      const title = agenda.current
      const firstItem = title?.nextElementSibling
      ;(firstItem ?? title)?.scrollIntoView({ block: 'nearest' })
    })
  }
  function step(direction) {
    const first = monthStart(chosen, direction)
    const last = monthStart(first, 1)
    const upcoming = scheduled.filter(n => n >= first && n < last)
    select(first <= now && now < last ? now : upcoming.length ? Math.min(...upcoming) : first)
  }
  return <section className="chw-schedule chw-calendar" aria-label="节点日历">
    <div className="chw-schedule-head">
      <PeriodControls period="个月" onStep={step} onToday={() => select(now)} />
      <strong className="chw-period-label" aria-live="polite">{monthTitle(chosen)}</strong>
      <div className="chw-calendar-fields">
        {missing > 0 && <button aria-pressed={undated} onClick={() => select(undated ? chosen : null, !undated)}>
          未设置 {missing}
        </button>}
        <label className="chw-pm-filter">
          <span>{calendarFields[field]}</span><Icon name="chevron" size={14} />
          <select aria-label="日历日期字段" value={field} onChange={event => update({ field: event.target.value, chosen })}>
            {Object.entries(calendarFields).map(([key, title]) => <option value={key} key={key}>{title}</option>)}
          </select>
        </label>
      </div>
    </div>
    <div className="chw-month">
      {weekdays.map(text => <span key={text} className="chw-weekday">周{text}</span>)}
      {days.map(day => {
        const items = byDay.get(day) || []
        const ymd = isoDay(day)
        return <div key={day} className="chw-day" data-outside={day < first || day >= last} data-today={day === now}
          data-selected={!undated && day === chosen}>
          <button className="chw-day-number" aria-current={day === now ? 'date' : undefined}
            aria-pressed={day === chosen && !undated} aria-label={ymd + ' · ' + items.length + ' 个节点'} onClick={() => select(day, true)}>
            <span>{Number(ymd.slice(-2))}</span>{items.length > 0 && <small>{items.length}</small>}
          </button>
          {items.slice(0, 2).map(node => <DayEvent key={node.id} node={node} onSelect={onSelect} />)}
          {items.length > 2 && <button className="chw-day-more" onClick={() => select(day, true)}>另有 {items.length - 2} 个</button>}
        </div>
      })}
    </div>
    <div className="chw-agenda" aria-live="polite">
      <div ref={agenda} className="chw-agenda-title">
        <strong>{undated ? '未设置' + calendarFields[field] : shortDay(chosen) + ' · ' + calendarFields[field]}</strong>
        <span>{selected.length} 个节点</span>
        {emptyMonth && !undated && scheduled.length > 0 && <button
          onClick={() => select(scheduled.reduce((a, b) => Math.abs(a - chosen) < Math.abs(b - chosen) ? a : b))}>
          定位最近节点
        </button>}
        {onCreate && !undated && field !== 'actualEndDate' && <button className="chw-pm-add"
          onClick={() => onCreate({ preset: { [field]: isoDay(chosen) } })}>
          <Icon name="plus" size={15} />当天新建
        </button>}
      </div>
      {selected.map(node => <button className="chw-agenda-item" key={node.id} onClick={() => onSelect(node)} aria-haspopup="dialog">
        <StatusMark status={laneFor(node)} />
        <strong>{node.name}</strong><span>{node.projectName}</span><Avatar lead={node.lead} />
      </button>)}
    </div>
  </section>
}
