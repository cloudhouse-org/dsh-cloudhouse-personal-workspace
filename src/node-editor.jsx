import React, { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Icon } from './icons.jsx'
import { request } from './project-api.js'

const defaults = {
  status: '未开始', priority: '', startDate: '', dueDate: '', actualEndDate: '',
  manualProgress: '', blocker: '', leadId: '', memberIds: [],
}

function sameIdSet(a = [], b = []) {
  if (a.length !== b.length) return false
  const left = [...a].sort()
  const right = [...b].sort()
  return left.every((id, index) => id === right[index])
}

export function NodeEditor({ node, project, projects, people = [], preset, hint, requireBlocker, viewer, tableId, onClose, onSaved, onRefresh, onDenied }) {
  const dialog = useRef(null)
  const initialLeadId = node?.lead?.id || ''
  const initialMemberIds = useMemo(() => (node?.members || []).map(m => m.id).filter(Boolean), [node])
  const [values, setValues] = useState(() => ({
    ...defaults,
    ...node,
    ...preset,
    name: node?.name || '',
    leadId: preset?.leadId ?? initialLeadId,
    memberIds: preset?.memberIds ?? initialMemberIds,
  }))
  const [projectId, setProjectId] = useState(project?.id || '')
  const [memberQuery, setMemberQuery] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const creating = !node

  const selectedProject = useMemo(
    () => project || projects.find(item => item.id === (creating ? projectId : node.projectId)) || null,
    [project, projects, creating, projectId, node],
  )

  const candidates = useMemo(() => {
    const projectIds = new Set()
    const addProjectUser = u => { if (u?.id) projectIds.add(u.id) }
    if (selectedProject) {
      addProjectUser(selectedProject.lead)
      addProjectUser(selectedProject.applicant)
      addProjectUser(selectedProject.advisor)
      for (const m of selectedProject.members || []) addProjectUser(m)
      for (const n of selectedProject.nodes || []) {
        addProjectUser(n.lead)
        for (const m of n.members || []) addProjectUser(m)
      }
    }
    const byId = new Map()
    const add = u => {
      if (!u?.id || byId.has(u.id)) return
      byId.set(u.id, { id: u.id, name: u.name || u.id, inProject: projectIds.has(u.id) })
    }
    if (viewer?.openId) add({ id: viewer.openId, name: viewer.name || viewer.openId })
    for (const p of people) add(p)
    if (node?.lead) add(node.lead)
    for (const m of node?.members || []) add(m)
    return [...byId.values()].sort((a, b) => {
      if (a.inProject !== b.inProject) return a.inProject ? -1 : 1
      return a.name.localeCompare(b.name, 'zh-CN')
    })
  }, [people, selectedProject, viewer, node])

  const filteredMembers = useMemo(() => {
    const q = memberQuery.trim().toLowerCase()
    const selected = new Set(values.memberIds)
    return candidates
      .filter(p => !q || p.name.toLowerCase().includes(q))
      .sort((a, b) => {
        const aSel = selected.has(a.id)
        const bSel = selected.has(b.id)
        if (aSel !== bSel) return aSel ? -1 : 1
        return 0
      })
  }, [candidates, memberQuery, values.memberIds])

  const delta = {}
  for (const key of Object.keys(defaults)) {
    if (key === 'memberIds') {
      const next = values.memberIds
      if (creating ? next.length > 0 : !sameIdSet(next, initialMemberIds)) delta.memberIds = next
    } else {
      const next = String(values[key] ?? '').trim()
      const prev = key === 'leadId' ? initialLeadId : String(node?.[key] ?? '')
      if (creating ? next : next !== prev) delta[key] = next
    }
  }
  const dirty = creating ? Boolean(projectId && values.name.trim()) : Object.keys(delta).length > 0
  const missingBlocker = requireBlocker && !values.blocker.trim()
  const invalidDate = values.startDate && [values.dueDate, values.actualEndDate].some(date => date && date < values.startDate)
  const reload = ['conflict', 'unverified', 'permission_denied', 'auth_required'].includes(error?.code)

  useLayoutEffect(() => {
    const el = dialog.current
    el.showModal()
    return () => el.close()
  }, [])

  function field(key) {
    return {
      value: values[key],
      onChange: event => {
        setValues({ ...values, [key]: event.target.value })
        if (!reload) setError(null)
      },
    }
  }

  function toggleMember(id) {
    const exists = values.memberIds.includes(id)
    const next = exists ? values.memberIds.filter(item => item !== id) : [...values.memberIds, id]
    setValues({ ...values, memberIds: next })
    if (!reload) setError(null)
  }

  async function save(event) {
    event.preventDefault()
    if (saving || !dirty || invalidDate || missingBlocker || reload) return
    setSaving(true)
    setError(null)
    try {
      const expected = creating ? undefined : Object.fromEntries(Object.keys(delta).map(key => [
        key,
        key === 'leadId' ? initialLeadId : key === 'memberIds' ? initialMemberIds : node[key],
      ]))
      const result = await request('projects', {
        action: creating ? 'create' : 'update', viewerId: viewer.openId, tableId,
        projectId: creating ? projectId : node.projectId,
        nodeId: node?.id, name: creating ? values.name.trim() : undefined, changes: delta,
        expected,
      })
      onSaved(result, creating)
    } catch (err) {
      if (err.code === 'permission_denied') onDenied()
      setError(err.code ? err : { code: 'unverified', message: '连接中断，保存结果待确认。请先刷新核对。' })
      setSaving(false)
    }
  }

  return <dialog ref={dialog} className="chw-pm-dialog chw-editor" aria-labelledby="chw-edit-title"
    onCancel={event => { event.preventDefault(); if (!saving) onClose() }}>
    <form className="chw-content chw-pm-detail" onSubmit={save}>
      <button type="button" className="chw-close" aria-label="关闭编辑" disabled={saving} onClick={onClose}>
        <Icon name="close" size={16} />
      </button>
      {(project || node) && <div className="chw-edit-project"><Icon name="projects" size={16} />{project?.name || node?.projectName}</div>}
      <h2 id="chw-edit-title">{creating ? '新建节点' : node.name}</h2>
      {hint && <p className="chw-edit-hint">{hint}</p>}
      <fieldset disabled={saving}>
        {creating && !project && <label>所属项目<select required value={projectId} onChange={e => setProjectId(e.target.value)}>
          <option value="" disabled>选择所属项目</option>
          {projects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>}
        {creating && <label>节点名称<input autoFocus required placeholder="填写要交付的工作" {...field('name')} /></label>}
        <div className="chw-edit-grid">
          <label>节点状态<select {...field('status')}>
            {['未开始', '进行中', '已结束'].map(s => <option key={s}>{s}</option>)}
          </select></label>
          <label>优先级<select {...field('priority')}>
            <option value="">未设置</option>
            {['P0', 'P1', 'P2'].map(s => <option key={s}>{s}</option>)}
          </select></label>
        </div>
        <div className="chw-edit-grid">
          <label>节点负责人<select {...field('leadId')}>
            <option value="">未指定</option>
            {candidates.map(person => <option key={person.id} value={person.id}>
              {person.name}{person.id === viewer?.openId ? '（我）' : person.inProject ? ' · 本项目' : ''}
            </option>)}
          </select></label>
          <div className="chw-edit-members-field">
            <div className="chw-edit-members-head">
              <span>节点成员{values.memberIds.length ? `（已选 ${values.memberIds.length}）` : ''}</span>
              {values.memberIds.length > 0 && <button type="button" className="chw-edit-clear" onClick={() => setValues({ ...values, memberIds: [] })}>清空</button>}
            </div>
            {candidates.length > 6 && <input
              type="search" className="chw-edit-member-search" placeholder="筛选成员…"
              value={memberQuery} onChange={e => setMemberQuery(e.target.value)}
            />}
            <div className="chw-member-chips" role="group" aria-label="选择节点成员">
              {filteredMembers.map(person => {
                const active = values.memberIds.includes(person.id)
                return <button
                  key={person.id} type="button" className="chw-member-chip" aria-pressed={active}
                  onClick={() => toggleMember(person.id)}
                >{person.name}</button>
              })}
              {!filteredMembers.length && <span className="chw-member-empty">无匹配成员</span>}
            </div>
          </div>
        </div>
        <div className="chw-edit-grid chw-edit-dates">
          <label>开始时间<input type="date" {...field('startDate')} /></label>
          <label>预计结束时间<input type="date" {...field('dueDate')} /></label>
          <label>实际结束时间<input type="date" {...field('actualEndDate')} /></label>
        </div>
        {invalidDate && <div role="alert">结束日期不能早于开始日期。</div>}
        <label>节点进度人工说明<textarea rows="3" autoFocus={!creating && !hint} placeholder="已完成的工作、下一步计划…" {...field('manualProgress')} /></label>
        <label>节点当前卡点人工说明<textarea rows="2" autoFocus={!creating && requireBlocker} required={requireBlocker}
          placeholder={requireBlocker ? '请填写当前卡点' : '简要说明阻碍，解决后可清空'} {...field('blocker')} /></label>
      </fieldset>
      {error && <div role="alert">{error.message} {error.hint}</div>}
      <div className="chw-actions">
        <span className="chw-edit-caption">{saving ? '正在写入并核对飞书…' : '保存后同步至飞书'}</span>
        <button type="button" className="chw-btn chw-btn-ghost" disabled={saving} onClick={onClose}>取消</button>
        {reload ? <button type="button" className="chw-btn" onClick={onRefresh}>重新加载</button>
          : <button type="submit" className="chw-btn" disabled={saving || !dirty || invalidDate || missingBlocker}>
            {saving ? '提交中…' : creating ? '创建节点' : '保存更改'}
          </button>}
      </div>
    </form>
  </dialog>
}
