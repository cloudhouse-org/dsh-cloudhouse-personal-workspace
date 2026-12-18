import React, { useLayoutEffect, useRef, useState } from 'react'
import { Icon } from './icons.jsx'
import { request } from './project-api.js'

const defaults = {
  status: '未开始', priority: '', startDate: '', dueDate: '', actualEndDate: '', manualProgress: '', blocker: '',
}

export function NodeEditor({ node, project, projects, preset, hint, requireBlocker, viewer, tableId, onClose, onSaved, onRefresh, onDenied }) {
  const dialog = useRef(null)
  const [values, setValues] = useState(() => ({ ...defaults, ...node, ...preset, name: node?.name || '' }))
  const [projectId, setProjectId] = useState(project?.id || '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const creating = !node
  const delta = Object.fromEntries(Object.keys(defaults)
    .filter(key => creating ? values[key].trim() : values[key].trim() !== node[key])
    .map(key => [key, values[key].trim()]))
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

  async function save(event) {
    event.preventDefault()
    if (saving || !dirty || invalidDate || missingBlocker || reload) return
    setSaving(true)
    setError(null)
    try {
      const result = await request('projects', {
        action: creating ? 'create' : 'update', viewerId: viewer.openId, tableId,
        projectId: creating ? projectId : node.projectId,
        nodeId: node?.id, name: creating ? values.name.trim() : undefined, changes: delta,
        expected: creating ? undefined : Object.fromEntries(Object.keys(delta).map(key => [key, node[key]])),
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
