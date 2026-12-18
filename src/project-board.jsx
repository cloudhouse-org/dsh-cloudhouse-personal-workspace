import React, { useEffect, useRef, useState } from 'react'
import { Icon } from './icons.jsx'
import { boardColumns, boardDraft, dayNumber, laneFor, shortDay } from './project-view-utils.js'

const modes = [['list', '列表'], ['board', '看板'], ['gantt', '甘特图'], ['calendar', '日历']]
export function ViewSwitcher({ value, onChange }) {
  return <div className="chw-views" role="group" aria-label="展示方式">
    {modes.map(([key, title]) => <button key={key} aria-pressed={value === key} onClick={() => onChange(key)}>
      <Icon name={key} size={16} />{title}
    </button>)}
  </div>
}

export const boardDefaults = { split: true, owners: true, groups: true, dates: true }
export function BoardOptions({ options, change }) {
  const menu = useRef(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    function dismiss(event) {
      if (!menu.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('focusin', dismiss)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('focusin', dismiss)
    }
  }, [open])
  return <div ref={menu} className="chw-board-settings" onKeyDown={e => {
    if (e.key === 'Escape') {
      setOpen(false)
      menu.current.querySelector('button').focus()
    }
  }}>
    <button onClick={() => setOpen(!open)} aria-expanded={open} aria-label="看板显示设置">
      <Icon name="sliders" size={16} />显示
    </button>
    {open && <div className="chw-board-options">
      {Object.entries({ split: '卡点单独成列', owners: '显示负责人', groups: '显示参与组别', dates: '显示日期' }).map(([key, label]) =>
        <label key={key}><input type="checkbox" checked={options[key]} onChange={e => change({ ...options, [key]: e.target.checked })}/>{label}</label>)}
    </div>}
  </div>
}

export function Avatar({ lead }) {
  const name = lead?.name
  const avatar = lead?.avatar
  const [failed, setFailed] = useState(false)
  useEffect(() => { setFailed(false) }, [avatar])
  if (!name) return <span className="chw-view-avatar" title="未指派" aria-label="未指派"><Icon name="user" size={14} /></span>
  if (avatar && !failed) {
    return <span className="chw-view-avatar chw-view-avatar-img" title={'负责人 · ' + name} aria-label={'负责人 ' + name}>
      <img src={avatar} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
    </span>
  }
  let hash = 0
  for (const char of lead.id || name) hash = hash * 31 + char.codePointAt(0) | 0
  const label = /[\u3400-\u9fff]/.test(name) ? Array.from(name).slice(-2).join('') : Array.from(name)[0].toUpperCase()
  return <span className="chw-view-avatar" title={'负责人 · ' + name} aria-label={'负责人 ' + name} data-color={Math.abs(hash) % 6}>{label}</span>
}

function priorityTone(priority) {
  if (priority === 'P0') return 'p0'
  if (priority === 'P1') return 'p1'
  if (priority === 'P2') return 'p2'
  return 'none'
}

export function Priority({ value }) {
  return value ? <span className="chw-pm-prio" data-prio={priorityTone(value)} title={'优先级 ' + value}>{value}</span> : null
}

export function StatusMark({ status }) {
  return <span className="chw-lane-mark" data-lane={status} aria-hidden="true">
    {status === '已结束' && <Icon name="check" size={13} />}
    {status === '有卡点' && '!'}
  </span>
}

function BoardCard({ node, options, onSelect, onDrag, dragging }) {
  const actual = node.status === '已结束' && node.actualEndDate
  const date = actual || node.dueDate
  const time = dayNumber(date)
  const groups = options.groups && node.projectGroups
  return <button className="chw-board-card" aria-haspopup="dialog" onClick={() => onSelect(node)}
    data-dragging={dragging} draggable={Boolean(onDrag)}
    onDragStart={onDrag ? event => {
      event.dataTransfer.effectAllowed = 'move'
      event.dataTransfer.setData('application/x-cloudhouse-node', node.id)
      onDrag(node)
    } : undefined} onDragEnd={() => onDrag?.(null)}>
    <span className="chw-board-id">
      <span title={node.projectName}>{node.projectName}</span>
      {options.owners && <Avatar lead={node.lead} />}
    </span>
    <strong>{node.name}</strong>
    {node.hasBlocker && node.status !== '已结束' && <span className="chw-board-blocker" title={node.blocker}>
      <Icon name="alert" size={13} /><span>{node.blocker}</span>
    </span>}
    <span className="chw-board-meta">
      <Priority value={node.priority} />
      {groups?.length > 0 && <span className="chw-board-tags" title={groups.join(' / ')}>
        <span>{groups[0]}</span>
      </span>}
      {options.dates && <span className="chw-board-deadline" data-late={node.isOverdue} data-empty={time == null}
        title={date ? (actual ? '实际结束 ' : '预计结束 ') + date : '未设置结束时间'}>
        {node.isOverdue && <Icon name="clock" size={12} />}
        {time != null ? shortDay(time) : '未排期'}
      </span>}
    </span>
  </button>
}

export function ProjectBoard({ nodes, options, onSelect, onCreate, onEdit }) {
  const [drag, setDrag] = useState(null)
  const [over, setOver] = useState('')
  const columns = boardColumns(nodes, options.split)
  function move(label) {
    if (drag && onEdit) {
      const draft = boardDraft(drag, label, options.split)
      if (draft) onEdit(drag, draft)
    }
    setDrag(null)
    setOver('')
  }
  return <section className="chw-board" aria-label="节点看板" style={{ '--lanes': columns.length }}>
    {columns.map(({ label, items }) => {
      const droppable = onEdit && drag && laneFor(drag, options.split) !== label
      return <section key={label} className="chw-board-lane" data-lane={label} aria-label={label + ' · ' + items.length}
        data-target={Boolean(droppable && over === label)}
        onDragOver={event => {
          if (!droppable) return
          event.preventDefault()
          event.dataTransfer.dropEffect = 'move'
          if (over !== label) setOver(label)
        }}
        onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOver('') }}
        onDrop={event => { event.preventDefault(); if (droppable) move(label) }}>
        <header>
          <StatusMark status={label} />
          <h3>{label}</h3>
          <span>{items.length}</span>
          {onCreate && <button title={'新建' + label + '节点'} aria-label={'新建' + label + '节点'}
            onClick={() => onCreate(boardDraft(null, label, options.split))}><Icon name="plus" size={18} /></button>}
        </header>
        {!items.length && <div className="chw-board-empty">{droppable ? '拖到这里' : '暂无节点'}</div>}
        {items.map(node => <BoardCard key={node.id} node={node} onSelect={onSelect} options={options}
          dragging={drag?.id === node.id} onDrag={onEdit ? setDrag : null} />)}
      </section>
    })}
  </section>
}
