import React, { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Icon } from './icons.jsx'
import { Avatar, StatusMark } from './project-board.jsx'
import { axisLabel, dayNumber, extent, isoDay, laneFor, monthStart, schedule, shiftPlan, shortDay, timelineAxis } from './project-view-utils.js'

export function PeriodControls({ onStep, onToday, period }) {
  return <div className="chw-period">
    <button aria-label={'上一' + period} onClick={() => onStep(-1)}><Icon name="chevron" size={16} /></button>
    <button onClick={onToday}>今天</button>
    <button aria-label={'下一' + period} onClick={() => onStep(1)}><Icon name="chevron" size={16} /></button>
  </div>
}

function position(day, axis) {
  return (day - axis.start) * 100 / axis.days + '%'
}

function segment(from, to, axis) {
  const left = Math.max(from, axis.start)
  return { left: position(left, axis), width: (Math.min(to, axis.end) - left) * 100 / axis.days + '%' }
}

function TimelineHeader({ axis, today, measure }) {
  return <div className="chw-time-axis" ref={measure}>
    {axis.groups.map(({ at, to, title }) =>
      <span key={at} className="chw-axis-group" style={segment(at, to, axis)} title={title}>{title}</span>)}
    {axis.ticks.map(({ at, to, title, sub, weekend }) =>
      <span key={at} className="chw-axis-tick" data-weekend={weekend} data-current={at <= today && today < to}
        style={segment(at, to, axis)} title={isoDay(at) + (to > at + 1 ? ' 至 ' + isoDay(to - 1) : '')}>
        {sub && <small>{sub}</small>}{title}
      </span>)}
  </div>
}

function TimelineGrid({ axis, today }) {
  return <div className="chw-time-grid" aria-hidden="true">
    {axis.ticks.map(({ at, to, weekend }) =>
      <i key={at} data-weekend={weekend} style={segment(at, to, axis)} />)}
    {today >= axis.start && today < axis.end && <span style={{ left: position(today + .5, axis) }} />}
  </div>
}

function Jump({ day, left, onFocus }) {
  return <button className="chw-time-jump" data-left={left} onClick={() => onFocus(day)}
    aria-label={'定位到 ' + isoDay(day)} title={'定位到 ' + isoDay(day)}>
    <Icon name="chevron" size={14} />{shortDay(day)}
  </button>
}

function PlanBar({ node, plan, axis, onSelect, onEdit }) {
  const gesture = useRef(null)
  const suppressClick = useRef(false)
  const [offset, setOffset] = useState(0)
  const { start, end, due } = plan
  const duration = end - start + 1
  const draggable = onEdit && due != null
  const label = node.name + ' · ' + isoDay(start) + ' 至 ' + isoDay(end) + (due == null ? '（实际）' : '（计划）')
  function finish(event, save) {
    if (gesture.current?.id !== event.pointerId) return
    const delta = gesture.current.delta
    gesture.current = null
    setOffset(0)
    if (!save || !delta) return
    suppressClick.current = true
    onEdit(node, {
      preset: shiftPlan(plan, delta),
      hint: '计划' + (delta > 0 ? '推迟 ' : '提前 ') + Math.abs(delta) + ' 天。实际结束时间保持不变。',
    })
  }
  return <button className="chw-time-bar" data-movable={Boolean(draggable)} data-moving={!!offset}
    style={{ ...segment(start, end + 1, axis), transform: 'translateX(' + offset * 100 / Math.max(1, Math.min(end + 1, axis.end) - Math.max(start, axis.start)) + '%)' }}
    data-prev={start < axis.start} data-next={end >= axis.end} aria-label={label} aria-haspopup="dialog"
    title={label + (draggable ? ' · 拖动调整计划' : '')}
    onClick={event => {
      if (!suppressClick.current || event.detail === 0) onSelect(node)
      suppressClick.current = false
    }}
    onPointerDown={event => {
      suppressClick.current = false
      if (!draggable || event.button !== 0 || !event.isPrimary) return
      event.currentTarget.setPointerCapture(event.pointerId)
      const width = event.currentTarget.parentElement.getBoundingClientRect().width
      gesture.current = { id: event.pointerId, x: event.clientX, scale: axis.days / width, delta: 0 }
    }}
    onPointerMove={event => {
      const current = gesture.current
      if (current?.id !== event.pointerId) return
      const diff = event.clientX - current.x
      const delta = Math.abs(diff) < 4 ? 0 : Math.round(diff * current.scale)
      current.delta = delta
      setOffset(delta)
    }}
    onPointerCancel={event => finish(event, false)}
    onPointerUp={event => finish(event, true)}>
    <span>{duration} 天</span>
    {offset !== 0 && <strong>{shortDay(start + offset)} – {shortDay(end + offset)}</strong>}
  </button>
}

function NodeTrack({ node, plan, axis, onFocus, onSelect, onEdit }) {
  const { start, due, actual, end, invalid } = plan
  const range = extent([plan])
  if (!range || invalid) {
    const label = invalid ? '日期异常' : '未排期'
    return <button className="chw-time-empty" data-invalid={invalid} aria-label={node.name + ' · ' + label}
      onClick={() => onEdit ? onEdit(node, { hint: invalid ? '结束日期早于开始日期，请核对。' : '填写起止日期，将节点加入排期。' }) : onSelect(node)}>
      {onEdit && <Icon name="calendar" size={14} />}{label}
    </button>
  }
  if (range.max < axis.start) return <Jump day={range.max} left onFocus={onFocus} />
  if (range.min >= axis.end) return <Jump day={range.min} left={false} onFocus={onFocus} />
  const hasPeriod = start != null && end != null
  const single = start ?? due
  function marker(day, title, completed = false) {
    if (day == null || day < axis.start || day >= axis.end) return null
    const text = node.name + ' · ' + title + ' ' + isoDay(day)
    return <button className="chw-time-dot" data-actual={completed} style={{ left: position(day + .5, axis) }}
      aria-label={text} title={text} aria-haspopup="dialog" onClick={() => onSelect(node)} />
  }
  return <>
    {hasPeriod && start < axis.end && end >= axis.start &&
      <PlanBar {...{ node, plan, axis, onSelect, onEdit }} />}
    {!hasPeriod && marker(single, start != null ? '开始' : '预计结束')}
    {marker(actual, '实际结束', true)}
  </>
}

function groupRows(nodes, projects) {
  const groups = new Map(projects.map(project => [project.id, { project, linked: true, items: [] }]))
  for (const node of nodes) {
    if (!groups.has(node.projectId)) groups.set(node.projectId, { project: { id: node.projectId, name: node.projectName }, items: [] })
    groups.get(node.projectId).items.push({ node, plan: schedule(node) })
  }
  return Array.from(groups.values()).filter(group => group.items.length).map(group => ({
    ...group, range: extent(group.items.map(row => row.plan)),
  }))
}

const scales = { day: '日', week: '周', month: '月', fit: '全览' }

export function ProjectGantt({ nodes, projects, today, onSelect, onEdit, onCreate, view, update }) {
  const now = dayNumber(today)
  const { mode, focus = now, folded } = view
  const measure = useRef(null)
  const [width, setWidth] = useState(640)
  useLayoutEffect(() => {
    const element = measure.current
    function resize() { setWidth(element.clientWidth) }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const groups = useMemo(() => groupRows(nodes, projects), [nodes, projects])
  const bounds = useMemo(() => extent(groups.flatMap(group => group.items.map(item => item.plan))), [groups])
  const axis = timelineAxis({ mode, anchor: focus, bounds, width })
  const center = mode !== 'fit' ? focus
    : now >= axis.start && now < axis.end ? now : Math.floor((axis.start + axis.end) / 2)
  function locate(day, scale = mode === 'fit' ? 'day' : mode) {
    update({ ...view, mode: scale, focus: day })
  }
  function step(direction) {
    const edge = direction > 0 ? axis.end : axis.start
    const count = timelineAxis({ mode: axis.unit, anchor: edge, width }).ticks.length
    const shift = direction > 0 ? Math.floor(count / 2) : -Math.ceil(count / 2)
    locate(axis.unit === 'month' ? monthStart(edge, shift) : edge + shift * (axis.unit === 'week' ? 7 : 1), axis.unit)
  }
  return <section className="chw-schedule chw-gantt" aria-label="节点甘特图">
    <div className="chw-schedule-head">
      <PeriodControls period="时段" onStep={step} onToday={() => locate(now)} />
      <span className="chw-period-label" aria-live="polite">{axisLabel(axis.start, axis.end - 1)}</span>
      <div className="chw-views chw-time-scales" role="group" aria-label="甘特图时间尺度">
        {Object.entries(scales).map(([key, label]) => <button key={key} aria-pressed={mode === key}
          onClick={() => locate(center, key)}>{label}</button>)}
      </div>
    </div>
    <div className="chw-time-scroll" tabIndex={0} role="region" aria-label="项目排期">
      <div className="chw-time-sheet">
        <div className="chw-time-head">
          <div className="chw-time-name">项目 / 节点<span>{nodes.length}</span></div>
          <TimelineHeader axis={axis} today={now} measure={measure} />
        </div>
        <TimelineGrid axis={axis} today={now} />
        {groups.map(({ project, items, range, linked }) => <React.Fragment key={project.id}>
          <div className="chw-time-row chw-time-project">
            <div className="chw-time-name">
              <button aria-expanded={!folded[project.id]} title={project.name}
                onClick={() => update({ ...view, folded: { ...folded, [project.id]: !folded[project.id] } })}>
                <Icon name="chevron" size={14} /><strong>{project.name}</strong><span>{items.length}</span>
              </button>
              {onCreate && linked && <button title="新建节点" aria-label={'为' + project.name + '新建节点'}
                onClick={() => onCreate({ project })}><Icon name="plus" size={16} /></button>}
            </div>
            <div className="chw-time-track">
              {range && range.min < axis.end && range.max >= axis.start &&
                <i className="chw-time-span" style={segment(range.min, range.max + 1, axis)} />}
            </div>
          </div>
          {!folded[project.id] && items.map(({ node, plan }) => <div className="chw-time-row" key={node.id}
            data-lane={laneFor(node)} data-late={node.isOverdue}>
            <button className="chw-time-name" aria-haspopup="dialog" title={node.name} onClick={() => onSelect(node)}>
              <StatusMark status={laneFor(node)} /><strong>{node.name}</strong>
              <Avatar lead={node.lead} />
            </button>
            <div className="chw-time-track">
              <NodeTrack {...{ node, plan, axis, onSelect, onEdit }} onFocus={locate} />
            </div>
          </div>)}
        </React.Fragment>)}
      </div>
    </div>
    <footer className="chw-time-key">
      <span><i />排期</span><span><i />单个日期</span><span><i />实际结束</span><span><i />今天</span>
      {onEdit && <small>拖动排期条可调整计划</small>}
    </footer>
  </section>
}
