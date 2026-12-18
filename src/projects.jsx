import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from './icons.jsx'
import { NodeEditor } from './node-editor.jsx'
import { Search } from './search.jsx'
import { Avatar, BoardOptions, Priority, ProjectBoard, ViewSwitcher, boardDefaults } from './project-board.jsx'
import { ProjectGantt } from './project-gantt.jsx'
import { ProjectCalendar } from './project-calendar.jsx'
import css from './projects.css'
import viewCss from './project-views.css'

const API_PATH = '/api/cloudhouse/projects'

function normalizeQuery(text) {
  return String(text || '').normalize('NFKC').toLowerCase().trim()
}

function formatSyncTime(iso) {
  if (!iso) return ''
  try {
    const date = new Date(iso)
    if (Number.isNaN(date.getTime())) return ''
    return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
  } catch {
    return ''
  }
}

function overdueDays(dueDate, today) {
  if (!dueDate || !today || dueDate >= today) return 0
  const due = Date.parse(dueDate + 'T00:00:00Z')
  const now = Date.parse(today + 'T00:00:00Z')
  if (Number.isNaN(due) || Number.isNaN(now)) return 0
  return Math.max(1, Math.round((now - due) / 86400000))
}

function statusTone(status) {
  if (status === '进行中') return 'active'
  if (status === '已结束' || status === '已关闭') return 'done'
  if (status === '未开始' || status === '已立项（未开始）') return 'pending'
  return 'neutral'
}

function buildNodeSummaryText(node) {
  const lines = [
    `【项目节点】${node.name}`,
    `所属项目：${node.projectName}`,
    `状态：${node.status}${node.priority ? ` · ${node.priority}` : ''}`,
    `负责人：${node.lead?.name || '未指派'}${node.members?.length ? `（成员：${node.members.map(m => m.name).join('、')}）` : ''}`,
  ]
  if (node.startDate || node.dueDate || node.actualEndDate) {
    lines.push(`排期：${node.startDate || '未设'} ~ ${node.dueDate || '未设'}${node.actualEndDate ? `（实际完成：${node.actualEndDate}）` : ''}`)
  }
  if (node.blocker) lines.push(`当前卡点：${node.blocker}`)
  if (node.manualProgress) lines.push(`人工进度说明：${node.manualProgress}`)
  if (node.progress) lines.push(`最新进展：${node.progress}`)
  if (node.doc?.url) lines.push(`节点文档：${node.doc.url}`)
  return lines.join('\n')
}

function matchesSearch(haystackParts, words) {
  if (!words.length) return true
  const hay = normalizeQuery(haystackParts.filter(Boolean).join(' '))
  return words.every(word => hay.includes(word))
}

function NodeDetailDialog({ node, today, onClose, onCopy, onEdit, notice }) {
  const dialog = useRef(null)
  const [feedback, setFeedback] = useState(notice)
  React.useLayoutEffect(() => {
    const el = dialog.current
    if (!el) return
    el.showModal()
    return () => { if (el.open) el.close() }
  }, [])

  const lateDays = node.isOverdue ? overdueDays(node.dueDate, today) : 0

  return <dialog
    ref={dialog}
    className="chw-pm-dialog"
    aria-labelledby="chw-pm-dialog-title"
    onCancel={onClose}
    onClick={e => { if (e.target === e.currentTarget) onClose() }}
  >
    <div className="chw-content chw-pm-detail">
      <button className="chw-close" aria-label="关闭" onClick={onClose}><Icon name="close" size={15} /></button>

      <div className="chw-pm-detail-badges">
        <Priority value={node.priority} />
        <Status value={node.status} />
        {node.hasBlocker && <span className="chw-pm-flag-blocker"><Icon name="alert" size={12} />有卡点</span>}
        {node.isOverdue && <span className="chw-pm-flag-overdue"><Icon name="clock" size={12} />逾期 {lateDays} 天</span>}
      </div>

      <h2 id="chw-pm-dialog-title">{node.name}</h2>
      <p className="chw-pm-detail-proj">所属项目：{node.projectName}{node.projectGroups?.length ? ` · ${node.projectGroups.join(' / ')}` : ''}</p>

      <div className="chw-pm-detail-meta">
        <div>
          <span className="chw-mono">负责人</span>
          <strong>{node.lead?.name || '未指派'}</strong>
        </div>
        <div>
          <span className="chw-mono">计划周期</span>
          <strong>{node.startDate && node.dueDate ? node.startDate + ' 至 ' + node.dueDate
            : node.dueDate ? '截至 ' + node.dueDate : node.startDate ? node.startDate + ' 开始' : '未排期'}</strong>
        </div>
        {node.actualEndDate && <div>
          <span className="chw-mono">实际结束</span>
          <strong>{node.actualEndDate}</strong>
        </div>}
        {node.members?.length > 0 && <div>
          <span className="chw-mono">参与成员</span>
          <strong>{node.members.map(m => m.name).join('、')}</strong>
        </div>}
        {node.chat?.name && <div>
          <span className="chw-mono">节点群</span>
          <strong>{node.chat.name}</strong>
        </div>}
      </div>

      {node.blocker && <div className="chw-pm-callout chw-pm-callout-blocker">
        <div className="chw-pm-callout-head">
          <Icon name="alert" size={14} />
          <span>卡点说明</span>
        </div>
        <p>{node.blocker}</p>
      </div>}

      {node.manualProgress && <div className="chw-pm-callout">
        <div className="chw-pm-callout-head">
          <Icon name="user" size={14} />
          <span>人工进度说明</span>
        </div>
        <p>{node.manualProgress}</p>
      </div>}

      <div className="chw-pm-callout">
        <div className="chw-pm-callout-head">
          <Icon name="template" size={14} />
          <span>最新进展 · 智能体每日整理</span>
        </div>
        <p>{node.progress || '暂无自动整理的进度记录。'}</p>
      </div>

      <div className="chw-actions">
        <span role="status">{feedback}</span>
        {node.doc?.url && <a
          className="chw-btn chw-btn-ghost"
          href={node.doc.url}
          target="_blank"
          rel="noreferrer"
        >
          <Icon name="external" size={13} />
          <span>打开节点文档</span>
        </a>}
        <button className="chw-btn chw-btn-ghost" onClick={async () => setFeedback(await onCopy(buildNodeSummaryText(node), '已复制节点进展摘要'))}>
          <Icon name="copy" size={13} />
          <span>复制进展摘要</span>
        </button>
        {onEdit && <button className="chw-btn" onClick={onEdit}><Icon name="edit" size={14} />编辑节点</button>}
      </div>
    </div>
  </dialog>
}

function Status({ value }) {
  return <span className="chw-pm-status" data-tone={statusTone(value)}>{value}</span>
}

function NodeInlineRow({ node, today, onSelect, showProject }) {
  const days = node.isOverdue && overdueDays(node.dueDate, today)
  const note = node.blocker || node.manualProgress || node.progress
  return <button className="chw-pm-node" onClick={() => onSelect(node)} aria-haspopup="dialog">
    <span className="chw-pm-description">
      <span className="chw-pm-title">
        <Priority value={node.priority} />
        <strong>{node.name}</strong>
      </span>
      {showProject && <span className="chw-pm-sub">{node.projectName}</span>}
      {note && <span className="chw-pm-note" data-blocked={node.hasBlocker}>
        {node.hasBlocker && <Icon name="alert" size={14} />}
        <span>{node.blocker ? note : node.manualProgress ? '人工说明：' + note : note}</span>
      </span>}
    </span>
    <Status value={node.status} />
    <span className="chw-pm-owner" title={'负责人：' + (node.lead?.name || '未指派')}>
      {node.lead?.name && (node.lead?.avatar
        ? <Avatar lead={node.lead} />
        : <span aria-hidden="true">{Array.from(node.lead.name)[0]}</span>)}
      <span>{node.lead?.name || '未指派'}</span>
    </span>
    <span className="chw-pm-date" data-overdue={node.isOverdue} title={node.dueDate}>
      {days > 0 && <strong>逾期 {days} 天</strong>}
      {node.dueDate || '未排期'}
    </span>
    <Icon name="chevron" size={15} />
  </button>
}

function NodeList({ nodes, today, onSelect, showProject = false }) {
  return <div className="chw-pm-rows">
    <div className="chw-pm-labels" aria-hidden="true">
      <span>{showProject ? '节点 / 所属项目' : '项目节点'} · {nodes.length}</span>
      <span>状态</span><span>负责人</span><span>预计结束</span>
    </div>
    {nodes.map(node => <NodeInlineRow key={node.id} node={node} today={today} onSelect={onSelect} showProject={showProject} />)}
  </div>
}

function ProjectCard({ project, nodes, today, expanded, onToggle, onSelectNode, foldDone, onCreate }) {
  const [showDone, setShowDone] = useState(false)
  const pending = nodes.filter(n => n.status !== '已结束')
  const hidden = foldDone && pending.length ? nodes.length - pending.length : 0
  const blocked = pending.filter(n => n.hasBlocker).length
  const overdue = pending.filter(n => n.isOverdue).length
  const { totalNodes, doneNodes, progressPercent } = project
  return <article className="chw-pm-card">
    <header className="chw-pm-card-head">
      <div className="chw-pm-card-main">
        <div className="chw-pm-title">
          <h3><button aria-expanded={expanded} onClick={onToggle}>
            <Icon name="chevron" size={17} />{project.name}
          </button></h3>
          <Priority value={project.priority} />
          <Status value={project.status} />
          {blocked > 0 && <span className="chw-pm-flag-blocker"><Icon name="alert" size={14} />{blocked} 卡点</span>}
          {overdue > 0 && <span className="chw-pm-flag-overdue"><Icon name="clock" size={13} />{overdue} 逾期</span>}
        </div>
        <div className="chw-pm-meta">
          <span><Icon name="user" size={14} />{project.lead?.name || '未指派'}</span>
          {project.groups.length > 0 && <span>{project.groups.join(' / ')}</span>}
          {(project.startDate || project.dueDate) && <span><Icon name="attendance" size={14} />{project.startDate || '—'} 至 {project.dueDate || '—'}</span>}
          {project.doc?.url && <a href={project.doc.url} target="_blank" rel="noreferrer">
            项目文档<Icon name="external" size={13} />
          </a>}
          {onCreate && <button className="chw-pm-add" aria-label={'为' + project.name + '新建节点'} onClick={() => onCreate(project)}>
            <Icon name="plus" size={14} />新建节点
          </button>}
        </div>
      </div>
      <div className="chw-pm-progress">
        {totalNodes ? <>
          <span>已完成 {doneNodes} / {totalNodes}</span><strong>{progressPercent}%</strong>
          <progress aria-label={project.name + '节点完成率'} value={progressPercent} max="100" />
        </> : <span>暂无关联节点</span>}
      </div>
    </header>
    {expanded && <>
      {nodes.length ? <NodeList nodes={hidden && !showDone ? pending : nodes} today={today} onSelect={onSelectNode} />
        : <div className="chw-pm-foot">{totalNodes ? '没有匹配的节点' : '项目尚未添加节点'}</div>}
      <footer className="chw-pm-foot">
        {project.category && <span>{project.category}</span>}
        {project.chat?.name && <span><Icon name="chat" size={14} />{project.chat.name}</span>}
        {project.inProgressNodes > 0 && <span>{project.inProgressNodes} 个节点进行中</span>}
        {hidden > 0 && <button onClick={() => setShowDone(!showDone)} aria-expanded={showDone}>
          {showDone ? '隐藏' : '显示'}已结束节点（{hidden}）
        </button>}
      </footer>
    </>}
  </article>
}

function MetricArt({ kind }) {
  return <svg className="chw-pm-art" aria-hidden="true" viewBox="0 0 72 72" fill="currentColor" stroke="currentColor" strokeLinejoin="round" strokeWidth="1.6">
    {kind === 'projects' && <g transform="rotate(-12 36 36)">
      <path d="M10 53V18Q10 14 14 14H30L36 21H57Q61 21 61 25V53Z" fillOpacity=".18"/>
      <path d="M17 28V22H48V28M22 28V26H55V31" fillOpacity=".48"/>
      <path d="M8 31Q8 29 11 29H61Q65 29 64 33L61 53Q60 57 56 57H15Q11 57 11 53Z" fillOpacity=".35"/>
      <path d="M19 37H34" strokeWidth="3" strokeLinecap="round" />
    </g>}
    {kind === 'nodes' && [16, 8, 0].map((y,i) => <path key={y} transform={'translate(0 ' + y + ')'} d="M36 10L65 25L36 40L7 25Z" fillOpacity={.12 + i * .14}/>)}
    {kind === 'blocked' && <g transform="rotate(9 36 36)">
      <rect x="17" y="14" width="39" height="39" rx="7" transform="translate(4 5) rotate(45 36 34)" opacity=".25"/>
      <rect x="17" y="14" width="39" height="39" rx="7" transform="rotate(45 36 34)" fillOpacity=".14"/>
      <path d="M36 23V36M36 44v.2" strokeWidth="4.5" strokeLinecap="round"/>
    </g>}
    {kind === 'overdue' && <>
      <circle cx="40" cy="39" r="24" opacity=".22"/>
      <circle cx="34" cy="35" r="24" fillOpacity=".12"/>
      <path d="M34 19V35L45 41" fill="none" strokeWidth="3.5" strokeLinecap="round"/>
      <path d="M34 35V11A24 24 0 0 1 55 47Z" stroke="none" opacity=".2"/>
    </>}
  </svg>
}

function Filter({ label, value, options, change, active }) {
  return <label className="chw-pm-filter" data-active={active}>
    <span>{options[value]}</span><Icon name="chevron" size={14} />
    <select aria-label={label} value={value} onChange={e => change(e.target.value)}>
      {Object.entries(options).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
    </select>
  </label>
}

function matchesRisk(node, risk) {
  if (risk === 'blocked') return node.hasBlocker
  if (risk === 'overdue') return node.isOverdue
  if (risk === 'both') return node.hasBlocker && node.isOverdue
  return true
}

function matchesNode(node, words) {
  return matchesSearch([
    node.name, node.projectName, node.lead?.name, node.status, node.priority,
    node.blocker, node.progress, node.manualProgress,
    ...node.members.map(m => m.name), ...node.projectGroups,
  ], words)
}

function matchesStatus(item, status) {
  if (status === 'all') return true
  if (status === 'active') return item.isActive ?? item.status !== '已结束'
  if (status === '未开始') return statusTone(item.status) === 'pending' || ['申请中', '立项中', '待申报', '已申报'].includes(item.status)
  if (status === '已结束') return statusTone(item.status) === 'done'
  return item.status === status
}

export function ProjectsView({ onCopy, onSummaryChange, onAccount }) {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  const [tab, setTab] = useState('projects')
  const [layout, setLayout] = useState('list')
  const [boardOptions, setBoardOptions] = useState(boardDefaults)
  const [timeline, setTimeline] = useState({ mode: 'fit', folded: {} })
  const [calendar, setCalendar] = useState({ field: 'dueDate' })
  const [focused, setFocused] = useState(false)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [projectId, setProjectId] = useState('all')
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('active')
  const [priorityFilter, setPriorityFilter] = useState('all')
  const [onlyMine, setOnlyMine] = useState(false)
  const [risk, setRisk] = useState('all')
  const [expandedIds, setExpandedIds] = useState({})
  const [editor, setEditor] = useState(null)
  const [denied, setDenied] = useState(false)
  const [selectedId, setSelectedId] = useState(null)
  const [notice, setNotice] = useState('')
  const selectedNode = selectedId && data?.nodes.find(n => n.id === selectedId)
  const selectNode = node => { setNotice(''); setSelectedId(node.id) }

  const abortRef = useRef(null)
  const toolbar = useRef(null)

  function revealResults() {
    // Keep sticky filters in place but bring the first match back into view.
    const tools = toolbar.current
    const main = tools?.closest('main')
    if (main && main.scrollTop > 0 && tools.getBoundingClientRect().top <= main.getBoundingClientRect().top + 1) {
      main.scrollTop += tools.nextElementSibling.getBoundingClientRect().top - tools.getBoundingClientRect().bottom
    }
  }

  const loadData = useCallback(async (forceRefresh = false) => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setLoading(true)
    setError(null)
    try {
      const response = await fetch(forceRefresh ? `${API_PATH}?refresh=1` : API_PATH, {
        signal: controller.signal,
        headers: { accept: 'application/json' },
      })
      const payload = await response.json().catch(() => null)
      if (controller.signal.aborted) return
      if (!response.ok || !payload?.ok) {
        if ([401, 403].includes(response.status) || ['auth_required', 'permission_denied'].includes(payload?.code)) {
          setData(null)
          setSelectedId(null)
          onSummaryChange?.(null)
        }
        setError({
          code: payload?.code || 'http_' + response.status,
          message: payload?.message || `读取项目数据失败（HTTP ${response.status}）`,
          hint: payload?.hint || '请检查飞书 CLI 登录状态后重试。',
        })
        return
      }
      if (!payload.viewer?.openId) setOnlyMine(false)
      setProjectId(id => payload.projects.some(item => item.id === id) ? id : 'all')
      setSelectedId(id => id && payload.nodes.some(node => node.id === id) ? id : null)
      setData(payload)
      setDenied(false)
      onSummaryChange?.(payload.summary)
    } catch (err) {
      if (err?.name === 'AbortError') return
      setError({
        code: 'network',
        message: '无法连接本地工作台服务，请检查 DSH 连接。',
        hint: '请刷新面板或重启 DSH 后重试。',
      })
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }, [onSummaryChange])

  useEffect(() => {
    loadData(false)
    return () => abortRef.current?.abort()
  }, [loadData])

  const words = useMemo(() => normalizeQuery(query).split(/\s+/).filter(Boolean), [query])

  // Count each view independently, including nodes that have both kinds of risk.
  const filteredNodes = useMemo(() => (data?.nodes || []).filter(node =>
    (projectId === 'all' || projectId === node.projectId) &&
    (!onlyMine || node.isMine) &&
    (priorityFilter === 'all' || node.priority === priorityFilter) &&
    matchesStatus(node, statusFilter) && matchesRisk(node, risk) && matchesNode(node, words)
  ), [data, projectId, onlyMine, priorityFilter, risk, statusFilter, words])
  const risks = useMemo(() => filteredNodes.filter(n => n.hasBlocker || n.isOverdue), [filteredNodes])

  const filteredProjects = useMemo(() => (data?.projects || []).flatMap(project => {
    if (projectId !== 'all' && project.id !== projectId) return []
    if (!matchesStatus(project, statusFilter) || (onlyMine && !project.isMine)) return []
    const projectMatches = matchesSearch([
      project.name, project.lead?.name, project.status, project.category, project.priority,
      ...project.groups, ...project.members.map(m => m.name),
    ], words)
    const priorityMatches = priorityFilter === 'all' || project.priority === priorityFilter
    const nodes = project.nodes.filter(node =>
      (priorityMatches || node.priority === priorityFilter) &&
      (projectMatches || matchesNode(node, words)) && matchesRisk(node, risk) &&
      (risk === 'all' || statusFilter !== 'active' || node.status !== '已结束')
    )
    if (!nodes.length && (!priorityMatches || !projectMatches || risk !== 'all')) return []
    return [{ project, nodes }]
  }), [data, projectId, onlyMine, priorityFilter, risk, statusFilter, words])

  // The scope and the presentation are independent. In the project scope, include
  // completed children even when the list folds them under a project header.
  const viewNodes = useMemo(() => tab === 'projects' ? filteredProjects.flatMap(item => item.nodes)
    : tab === 'blockers' ? risks : filteredNodes, [tab, filteredProjects, risks, filteredNodes])
  const projectOptions = useMemo(() => ({
    all: '全部项目', ...Object.fromEntries((data?.projects || []).map(project => [project.id, project.name])),
  }), [data])

  const summary = data?.summary
  const canUpdate = data?.viewer?.canUpdate && !denied && !loading && !error
  const canCreate = data?.viewer?.canCreate && !denied && !loading && !error
  const create = canCreate && data.projects.length ? draft => setEditor({
    project: data.projects.find(item => item.id === projectId), ...draft,
  }) : null
  const viewProps = {
    nodes: viewNodes, today: data?.today, projects: data?.projects, onSelect: selectNode, onCreate: create,
    onEdit: canUpdate ? (node, draft) => setEditor({ node, ...draft }) : null,
  }
  function saved({ data: result, id }, creating) {
    setData(result)
    onSummaryChange?.(result.summary)
    setEditor(null)
    setSelectedId(id)
    setNotice(creating ? '已在飞书创建节点' : '已保存至飞书')
  }
  const counts = { projects: filteredProjects.length, blockers: risks.length, nodes: filteredNodes.length }
  const hasRecords = summary && {
    projects: summary.totalProjects > 0,
    blockers: summary.blockedNodes > 0 || summary.overdueNodes > 0,
    nodes: summary.totalNodes > 0,
  }[tab]
  const filterCount = [projectId !== 'all', statusFilter !== 'active', onlyMine, risk !== 'all', priorityFilter !== 'all'].filter(Boolean).length
  const hasFilters = Boolean(words.length || filterCount)
  const isOpen = ({ project }, index) => expandedIds[project.id] ?? (index === 0 || Boolean(words.length) || risk !== 'all')
  const allOpen = filteredProjects.every(isOpen)

  function reset(status = 'active', nextRisk = 'all') {
    revealResults()
    setStatusFilter(status)
    setProjectId('all')
    setRisk(nextRisk)
    setPriorityFilter('all')
    setOnlyMine(false)
    setQuery('')
    setExpandedIds({})
  }

  function change(setter) {
    return value => {
      revealResults()
      setter(value)
      setExpandedIds({})
    }
  }

  const affected = useMemo(() => {
    const count = matches => new Set(data?.nodes.filter(n => n.projectId && matches(n)).map(n => n.projectId)).size
    return {
      blocked: count(n => n.hasBlocker && n.status !== '已结束'),
      overdue: count(n => n.isOverdue),
    }
  }, [data])
  const metrics = summary && [
    ['projects', '进行中项目', summary.activeProjects, '共 ' + summary.totalProjects + ' 个项目', 'projects', '进行中', 'all'],
    ['nodes', '进行中节点', summary.inProgressNodes, '已完成 ' + summary.doneNodes + ' / ' + summary.totalNodes, 'nodes', '进行中', 'all'],
    ['blocked', '活跃卡点', summary.activeBlockedNodes, '涉及 ' + affected.blocked + ' 个项目', 'blockers', 'active', 'blocked'],
    ['overdue', '已逾期节点', summary.overdueNodes, '涉及 ' + affected.overdue + ' 个项目', 'blockers', 'active', 'overdue'],
  ]

  return <div className="chw-page chw-pm" data-layout={layout} data-focus={focused}
    onKeyDown={event => {
      if (focused && event.key === 'Escape' && !event.target.closest('dialog, input, select, .chw-board-settings')) {
        setFocused(false)
      }
    }}>
    <style>{css + viewCss}</style>
    <header className="chw-pm-head">
      <h1>项目管理</h1>
      <div className="chw-pm-sync">
        <Icon name="user" size={14} />{data?.viewer?.name || '飞书用户'}
        {data?.fetchedAt && <span>更新于 {formatSyncTime(data.fetchedAt)}</span>}
        {data && !loading && !canUpdate && !canCreate && <button className="chw-pm-readonly" onClick={onAccount}>只读 · 检查权限</button>}
      </div>
      <div className="chw-pm-actions">
        {data?.meta?.baseUrl && <a className="chw-btn chw-btn-ghost" href={data.meta.baseUrl} target="_blank" rel="noreferrer">
          飞书原表<Icon name="external" size={14} />
        </a>}
        <button className={'chw-btn' + (create ? ' chw-btn-ghost' : '')} disabled={loading} onClick={() => loadData(true)}>
          <Icon name="refresh" size={15} />{loading && data ? '刷新中' : '刷新'}
        </button>
        <button className="chw-btn chw-btn-ghost chw-view-focus" aria-pressed={focused}
          aria-label={focused ? '退出专注模式' : '专注模式'} title={focused ? '退出专注模式 (Esc)' : '专注模式 · 隐藏导航和概览'}
          onClick={() => setFocused(!focused)}>
          <Icon name={focused ? 'compact' : 'expand'} size={17} />
        </button>
      </div>
    </header>

    {!data && !error && <div role="status">
      <div className="chw-pm-metrics">{[1,2,3,4].map(key => <div key={key} className="chw-pm-skeleton" />)}</div>
      <div className="chw-pm-skeleton">正在读取飞书项目和节点…</div>
    </div>}

    {error && <section className="chw-pm-error" role="alert">
      <div className="chw-pm-error-head"><Icon name="alert" size={16} /><strong>{error.message}</strong></div>
      {data && <p>刷新失败，仍显示上次获取的数据。</p>}
      {error.hint && <p>{error.hint}</p>}
      <div className="chw-pm-error-actions">
        <button className="chw-btn chw-btn-ghost" onClick={onAccount}><Icon name="user" size={14} />检查环境与账号</button>
        <button className="chw-btn" onClick={() => loadData(true)}><Icon name="refresh" size={13} />重试</button>
      </div>
    </section>}

    {summary && <>
      <section className="chw-pm-metrics" aria-label="项目概览">
        {metrics.map(([kind, label, value, sub, view, status, nextRisk]) => {
          const active = tab === view && statusFilter === status && risk === nextRisk
            && projectId === 'all' && priorityFilter === 'all' && !onlyMine && !words.length
          return <button
            key={kind} data-kind={kind} className="chw-pm-metric" aria-pressed={active}
            onClick={() => { setTab(view); reset(status, nextRisk) }}
            title={'查看全部' + label}
          >
            <span>{label}</span><strong>{value}</strong><small>{sub}</small>
            <MetricArt kind={kind} />
          </button>
        })}
      </section>

      <div className="chw-pm-tools" ref={toolbar}>
        <div className="chw-pm-switch">
          <div className="chw-pm-tabs" role="group" aria-label="数据范围">
            {[['projects', '项目进度'], ['blockers', '风险聚焦'], ['nodes', '全部节点']].map(([id, label]) =>
              <button key={id} aria-pressed={tab === id} onClick={() => { revealResults(); setTab(id) }}>
                {label}<span>{counts[id]}</span>
              </button>)}
          </div>
          <div className="chw-view-actions">
            <ViewSwitcher value={layout} onChange={next => { revealResults(); setLayout(next) }} />
            {create && <button className="chw-btn" onClick={() => create()}><Icon name="plus" size={16} />新建节点</button>}
          </div>
        </div>
        <div className="chw-pm-filters" data-expanded={filtersOpen}>
          <Search label="搜索项目、节点、负责人或卡点" placeholder="搜索节点或项目"
            value={query} update={change(setQuery)} count={layout === 'list' ? counts[tab] : viewNodes.length} />
          <button className="chw-filter-toggle" aria-expanded={filtersOpen} data-active={filterCount > 0}
            onClick={() => setFiltersOpen(!filtersOpen)}>
            <Icon name="sliders" size={15} />筛选{filterCount > 0 && ' ' + filterCount}
          </button>
          <Filter label="所属项目筛选" value={projectId} active={projectId !== 'all'} change={change(setProjectId)} options={projectOptions} />
          <Filter label="状态筛选" value={statusFilter} active={statusFilter !== 'active'} change={change(setStatusFilter)}
            options={tab === 'projects'
              ? { active: '活跃项目', '进行中': '进行中项目', '未开始': '未开始项目', '已结束': '已结束项目', all: '全部状态' }
              : { active: '活跃节点', '进行中': '进行中', '未开始': '未开始', '已结束': '已结束', all: '全部状态' }} />
          <Filter label="优先级筛选" value={priorityFilter} active={priorityFilter !== 'all'} change={change(setPriorityFilter)}
            options={{ all: '优先级', P0: 'P0', P1: 'P1', P2: 'P2' }} />
          <Filter label="风险筛选" value={risk} active={risk !== 'all'} change={change(setRisk)}
            options={{ all: '风险类型', blocked: '有卡点', overdue: '已逾期', both: '卡点且逾期' }} />
          {data.viewer?.openId && <button className="chw-pm-mine" title={`共 ${summary.myProjects} 个相关项目，${summary.myNodes} 个相关节点`} aria-pressed={onlyMine} onClick={() => change(setOnlyMine)(!onlyMine)}>
            <Icon name={onlyMine ? 'check' : 'user'} size={15} />与我相关
          </button>}
          {hasFilters && <button className="chw-pm-reset" onClick={() => reset()}>重置</button>}
          {layout === 'board' && <BoardOptions options={boardOptions} change={setBoardOptions} />}
          {layout === 'list' && tab === 'projects' && filteredProjects.length > 1 && <button className="chw-pm-fold" data-open={allOpen}
            onClick={() => setExpandedIds(Object.fromEntries(filteredProjects.map(({ project }) => [project.id, !allOpen])))}>
            <Icon name="chevron" size={14} />{allOpen ? '全部收起' : '全部展开'}
          </button>}
        </div>
      </div>

      {(!counts[tab] || (layout !== 'list' && !viewNodes.length)) ? <div className="chw-empty">
        <Icon name={hasFilters ? 'search' : tab === 'blockers' ? 'check' : 'projects'} size={24} />
        <strong>{counts[tab] && !viewNodes.length ? '这些项目还没有节点'
          : hasFilters ? '没有匹配的结果' : tab === 'blockers' ? '当前没有卡点或逾期节点'
          : (hasRecords ? '暂无活跃' : '暂无') + (tab === 'projects' ? '项目' : '节点')}</strong>
        {hasFilters && <button className="chw-btn chw-btn-ghost" onClick={() => reset()}>重置筛选</button>}
        {!hasFilters && hasRecords && <button className="chw-btn chw-btn-ghost" onClick={() => reset('all')}>查看全部状态</button>}
      </div> : layout === 'board' ? <ProjectBoard {...viewProps} options={boardOptions} />
        : layout === 'gantt' ? <ProjectGantt {...viewProps} view={timeline} update={setTimeline} />
        : layout === 'calendar' ? <ProjectCalendar {...viewProps} view={calendar} update={setCalendar} />
        : <section className="chw-pm-list">
        {tab === 'projects' && filteredProjects.map((item, index) => <ProjectCard
          key={item.project.id} {...item} today={data.today} expanded={isOpen(item, index)}
          foldDone={statusFilter === 'active' && !words.length && risk === 'all' && priorityFilter === 'all'}
          onToggle={() => setExpandedIds({ ...expandedIds, [item.project.id]: !isOpen(item, index) })}
          onSelectNode={selectNode}
          onCreate={canCreate ? project => setEditor({ project }) : null}
        />)}
        {tab === 'nodes' && <NodeList nodes={filteredNodes} today={data.today} showProject onSelect={selectNode} />}
        {tab === 'blockers' && risks.map(node => <article className="chw-pm-risk" key={node.id}>
          <NodeInlineRow node={node} today={data.today} showProject onSelect={selectNode} />
          {node.manualProgress && <p>人工说明：{node.manualProgress}</p>}
          {node.progress && <p>最新进展：{node.progress}</p>}
          <div className="chw-pm-foot">
            <button onClick={() => selectNode(node)}>查看详情</button>
            {node.doc?.url && <a href={node.doc.url} target="_blank" rel="noreferrer"><Icon name="external" size={14} />节点文档</a>}
            <button onClick={() => onCopy(buildNodeSummaryText(node), '已复制节点进展摘要')}><Icon name="copy" size={14} />复制摘要</button>
          </div>
        </article>)}
      </section>}
    </>}

    {editor ? <NodeEditor {...editor} projects={data.projects} people={data.people || []} viewer={data.viewer} tableId={data.meta.nodesTableId}
      onClose={() => setEditor(null)} onSaved={saved}
      onRefresh={() => { setEditor(null); setSelectedId(null); loadData(true) }}
      onDenied={() => setDenied(true)} />
      : selectedNode && <NodeDetailDialog node={selectedNode} today={data.today}
        onClose={() => setSelectedId(null)} onCopy={onCopy} notice={notice}
        onEdit={canUpdate ? () => { setNotice(''); setEditor({ node: selectedNode }) } : null} />}
  </div>
}
