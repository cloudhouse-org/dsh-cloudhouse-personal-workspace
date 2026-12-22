import React, { useEffect, useRef, useState } from 'react'
import { categories, findTasks, tasks } from './catalog.js'
import { LaunchError } from './session.js'
import { Icon } from './icons.jsx'
import { Search } from './search.jsx'
import { AccountView } from './account.jsx'
import { request } from './project-api.js'
import { ProjectsView } from './projects.jsx'
import { ExpensesView } from './expenses.jsx'
import logo from './assets/cloudhouse.svg'
import art from './assets/tasks.webp'
import css from './workbench.css'

const DEFAULT_QUICK_IDS = ['reimburse', 'deduplicate', 'summary', 'review']

async function copyText(text, fallbackInput) {
  try {
    if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable')
    await navigator.clipboard.writeText(text)
    return { ok: true, message: '已复制' }
  } catch {
    fallbackInput?.focus()
    fallbackInput?.select()
    const ok = typeof document.execCommand === 'function' && document.execCommand('copy')
    return { ok, message: ok ? '已复制' : '请手动复制选中的模板' }
  }
}

const installCliTask = {
  id: 'install-lark-cli',
  title: '安装飞书 CLI',
  prompt: '请帮我检查本机是否已安装兼容的飞书 CLI（lark-cli >= 1.0.101）。若已安装请告知路径与版本；若未安装或版本过低，请引导我通过官方渠道或 npm（npm install -g @larksuite/cli）安装，避免重复安装。完成后我会回到大云屋工作台「环境与账号」点击重新检测。',
}

function Navigation({ category, select, help, projectSummary, account, viewerName, updateInfo }) {
  return <aside className="chw-rail">
    <div className="chw-brand">
      <span className="chw-brand-mark" aria-hidden="true">
        <img src={logo} alt="" />
      </span>
      <div className="chw-brand-meta">
        <span className="chw-brand-name">大云屋</span>
        <span className="chw-brand-sub">dsh-cloudhouse</span>
      </div>
    </div>

    <nav aria-label="工作台导航">
      <span className="chw-caption">概览</span>
      <button className="chw-nav-item" aria-current={!category ? 'page' : undefined} onClick={() => select('')}>
        <Icon name="home" size={15} />
        <span className="chw-nav-label">工作台</span>
        <span className="chw-nav-count" aria-hidden="true">{tasks.length}</span>
      </button>
      <button className="chw-nav-item" data-view="projects" aria-current={category === 'projects' ? 'page' : undefined} onClick={() => select('projects')}>
        <Icon name="projects" size={15} />
        <span className="chw-nav-label">项目管理</span>
        {projectSummary && (projectSummary.activeBlockedNodes > 0
          ? <span className="chw-nav-count chw-nav-count-warn" title="当前活跃卡点">{projectSummary.activeBlockedNodes}</span>
          : <span className="chw-nav-count" aria-hidden="true">{projectSummary.activeProjects}</span>)}
      </button>

      <button className="chw-nav-item" data-view="expenses" aria-current={category === 'expenses' ? 'page' : undefined} onClick={() => select('expenses')}>
        <Icon name="finance" size={15} />
        <span className="chw-nav-label">项目报销</span>
      </button>

      <span className="chw-caption">功能分类</span>
      {categories.map(item => <button
        key={item.id}
        className="chw-nav-item"
        data-category={item.id}
        aria-current={category === item.id ? 'page' : undefined}
        onClick={() => select(item.id)}
      >
        <Icon name={item.id} size={15} />
        <span className="chw-nav-label">{item.name}</span>
        <span className="chw-nav-count" aria-hidden="true">2</span>
      </button>)}
      <button className="chw-nav-item" aria-current={category === 'account' ? 'page' : undefined} onClick={() => select('account')}>
        <Icon name="user" size={15} />
        <span className="chw-nav-label">环境与账号</span>
        {account && account !== 'connected' && <span className="chw-nav-count chw-nav-count-warn" aria-hidden="true">待连接</span>}
      </button>
    </nav>

    <div className="chw-footer">
      <div className="chw-meta-head">
        <span>插件 v{__WORKBENCH_VERSION__}</span>
        {updateInfo ? <a
          className="chw-meta-pill chw-meta-update"
          href={updateInfo.url}
          target="_blank"
          rel="noreferrer"
          title={`点击前往 GitHub 下载 v${updateInfo.latest}`}
        >发现 v{updateInfo.latest}</a>
          : category !== 'projects' && category !== 'expenses' && category !== 'account' && <span className="chw-meta-pill">草稿模式</span>}
      </div>
      {(viewerName || (account && account !== 'connected')) && <button
        className={'chw-footer-user' + (viewerName ? '' : ' chw-footer-user-warn')}
        onClick={() => select('account')}
        title="查看环境与账号"
      >
        <Icon name="user" size={13} />
        <span>{viewerName || '未登录飞书'}</span>
      </button>}
      {category !== 'account' && category !== 'projects' && category !== 'expenses' && <div className="chw-draft-note">
        <Icon name="shield" size={13} />
        <span>填入草稿，发送前确认</span>
      </div>}
      <button className="chw-help-btn" onClick={help}>
        <Icon name="help" size={14} />
        <span>使用说明</span>
      </button>
    </div>
  </aside>
}

function QuickTools({ slotIds, onSelect, onCustomize, launchingId, busy }) {
  const filledCount = slotIds.filter(Boolean).length
  return <section className="chw-quick-wrap" aria-label="自定义快捷工具">
    <div className="chw-quick-bar">
      <div className="chw-quick-head">
        <span className="chw-mono">快捷工具</span>
        <span className="chw-quick-meta">已固定 {filledCount}/4 · 点击直接调用</span>
      </div>
      <button className="chw-quick-edit-btn" onClick={() => onCustomize(0)}>
        <Icon name="sliders" size={13} />
        <span>自定义</span>
      </button>
    </div>

    <div className="chw-quick-grid">
      {slotIds.map((id, index) => {
        const task = id ? tasks.find(t => t.id === id) : null
        const slotNum = '0' + (index + 1)
        if (!task) {
          return <div key={index} className="chw-quick-slot chw-quick-empty">
            <button className="chw-quick-add" onClick={() => onCustomize(index)}>
              <span className="chw-quick-add-ic" aria-hidden="true"><Icon name="plus" size={14} /></span>
              <span>添加快捷工具</span>
            </button>
          </div>
        }
        return <div
          key={index}
          className="chw-quick-slot"
          data-category={task.category}
          data-launching={launchingId === task.id || undefined}
        >
          <button
            className="chw-quick-trigger"
            aria-label={`快捷调用：${task.title}`}
            aria-disabled={busy}
            onClick={() => onSelect(task)}
          >
            <span className="chw-quick-top">
              <span className="chw-dot" aria-hidden="true" />
              <span className="chw-quick-cat">{task.label}</span>
              <span className="chw-quick-num" aria-hidden="true">{slotNum}</span>
            </span>
            <span className="chw-quick-title-row">
              <span className="chw-quick-title">{task.title}</span>
              <span className="chw-quick-arrow" aria-hidden="true"><Icon name="arrow" size={13} /></span>
            </span>
            <span className="chw-quick-sub">{task.description}</span>
          </button>
          <button
            className="chw-quick-swap-btn"
            aria-label={`替换槽位 ${slotNum} 的快捷工具`}
            title="替换此快捷工具"
            onClick={() => onCustomize(index)}
          >
            <Icon name="swap" size={12} />
          </button>
        </div>
      })}
    </div>
  </section>
}

function Heading({ number, children, meta }) {
  return <div className="chw-sec-head">
    <div className="chw-sec-left">
      <span className="chw-num">{number}</span>
      <h2>{children}</h2>
    </div>
    {meta && <span className="chw-sec-meta">{meta}</span>}
  </div>
}

function PrimaryCard({ task, onSelect, onPreview, previewing, launching, busy }) {
  return <article className="chw-card" data-category={task.category} data-previewing={previewing || undefined} data-launching={launching || undefined}>
    <button
      className="chw-card-trigger"
      aria-label={task.title}
      aria-describedby={'chw-' + task.id}
      aria-disabled={busy}
      onClick={() => onSelect(task)}
    >
      <span className="chw-card-text">
        <span className="chw-card-kicker">
          <span className="chw-dot" aria-hidden="true" />
          <span>{task.label}</span>
        </span>
        <span className="chw-task-title">{task.title}</span>
        <span className="chw-description" id={'chw-' + task.id}>{task.description}</span>
        <span className="chw-task-cmd">/{task.skill}</span>
      </span>

      <span className="chw-art-wrap" aria-hidden="true">
        <span className="chw-art">
          <span className="chw-arrow"><Icon name="arrow" size={14} /></span>
        </span>
      </span>
    </button>

    <button
      className="chw-card-preview-btn"
      aria-label={`预览「${task.title}」模板`}
      aria-pressed={previewing}
      title="预览模板"
      onClick={() => onPreview(task)}
    >
      <Icon name="template" size={14} />
    </button>
  </article>
}

function TaskRow({ task, onSelect, onPreview, active, previewing, launching, busy }) {
  return <div
    className="chw-row"
    data-category={task.category}
    data-active={active || undefined}
    data-previewing={previewing || undefined}
    data-launching={launching || undefined}
  >
    <button
      className="chw-row-trigger"
      aria-label={task.title}
      aria-describedby={'chw-' + task.id}
      aria-disabled={busy}
      onClick={() => onSelect(task)}
    >
      <span className="chw-row-main">
        <span className="chw-row-head">
          <span className="chw-chip" aria-hidden="true" />
          <span className="chw-task-title">{task.title}</span>
          <span className="chw-row-tag">{task.label}</span>
        </span>
        <span className="chw-description" id={'chw-' + task.id}>{task.description}</span>
      </span>
      <span className="chw-row-cmd">/{task.skill}</span>
      <span className="chw-row-arrow" aria-hidden="true"><Icon name="arrow" size={14} /></span>
    </button>

    <button
      className="chw-row-preview-btn"
      aria-label={`预览「${task.title}」模板`}
      aria-pressed={previewing}
      title="预览模板"
      onClick={() => onPreview(task)}
    >
      <Icon name="template" size={14} />
    </button>
  </div>
}

function TemplatePanel({ task, tabs, onSwitchTab, onSelect, onClose, onCopied, busy, compact = false }) {
  const [copied, setCopied] = useState(false)
  const [notice, setNotice] = useState('')
  const text = useRef(null)
  const timer = useRef(null)

  useEffect(() => {
    setCopied(false)
    setNotice('')
    return () => clearTimeout(timer.current)
  }, [task.id])

  async function handleCopy() {
    const res = await copyText(task.prompt, text.current)
    setNotice(res.message)
    if (res.ok) {
      setCopied(true)
      onCopied?.(`已复制「${task.title}」模板`)
      clearTimeout(timer.current)
      timer.current = setTimeout(() => { setCopied(false); setNotice('') }, 2000)
    }
  }

  return <section className="chw-template" data-compact={compact || undefined} data-category={task.category}>
    <div className="chw-template-head">
      <div className="chw-template-title-wrap">
        <span className="chw-chip" aria-hidden="true" />
        <span className="chw-mono">会话模板</span>
        {!tabs && <span className="chw-template-task">{task.title}</span>}
        {tabs && <div className="chw-seg" role="tablist" aria-label="切换任务模板">
          {tabs.map(item => <button
            key={item.id}
            role="tab"
            aria-selected={item.id === task.id}
            className="chw-seg-btn"
            onClick={() => onSwitchTab(item)}
          >{item.title}</button>)}
        </div>}
      </div>

      <div className="chw-template-tools">
        {notice && <span className="chw-template-status" role="status">{notice}</span>}
        <button className="chw-btn chw-btn-ghost chw-btn-sm" onClick={handleCopy}>
          <Icon name={copied ? 'check' : 'copy'} size={13} />
          <span>{copied ? '已复制' : '复制模板'}</span>
        </button>
        {onSelect && <button className="chw-btn chw-btn-sm" aria-disabled={busy} onClick={() => onSelect(task)}>
          <span>填入草稿</span>
          <Icon name="arrow" size={13} />
        </button>}
        {onClose && <button className="chw-icon-btn" aria-label="收起模板预览" onClick={onClose}>
          <Icon name="close" size={14} />
        </button>}
      </div>
    </div>

    <textarea
      readOnly
      ref={text}
      aria-label="会话模板"
      value={task.prompt}
      spellCheck={false}
      rows={Math.min(6, Math.max(3, task.prompt.split('\n').length))}
    />
  </section>
}

function QuickCustomizeBody({ slotIds, initialSlot, onUpdate, onDone }) {
  const [activeSlot, setActiveSlot] = useState(initialSlot ?? 0)

  function assign(taskId) {
    const next = [...slotIds]
    const existingIdx = next.indexOf(taskId)
    if (existingIdx === activeSlot) {
      next[activeSlot] = ''
    } else if (existingIdx !== -1) {
      // Swap positions if already pinned in another slot
      const prev = next[activeSlot]
      next[activeSlot] = taskId
      next[existingIdx] = prev
    } else {
      next[activeSlot] = taskId
    }
    onUpdate(next)
  }

  function clearSlot(idx, e) {
    e.stopPropagation()
    const next = [...slotIds]
    next[idx] = ''
    onUpdate(next)
    setActiveSlot(idx)
  }

  return <>
    <span className="chw-eyebrow">自定义快捷工具</span>
    <h2 id="chw-dialog-title">固定常用工具到顶部</h2>
    <p>选择下方任意槽位，再点选任务即可固定或替换；再次点击已选中任务可清空该槽位。</p>

    <div className="chw-slot-tabs" role="tablist" aria-label="快捷工具槽位">
      {slotIds.map((id, idx) => {
        const task = id ? tasks.find(t => t.id === id) : null
        return <button
          key={idx}
          role="tab"
          aria-selected={activeSlot === idx}
          className="chw-slot-tab"
          data-category={task?.category}
          onClick={() => setActiveSlot(idx)}
        >
          <span className="chw-slot-tab-head">
            <span className="chw-mono">0{idx + 1}</span>
            {task && <span className="chw-slot-clear" role="button" tabIndex={-1} aria-label={`清空槽位 0${idx + 1}`}
              onClick={e => clearSlot(idx, e)}>×</span>}
          </span>
          <span className="chw-slot-tab-name">{task ? task.title : '空槽位'}</span>
        </button>
      })}
    </div>

    <div className="chw-picker-grid">
      {tasks.map(task => {
        const pinnedIdx = slotIds.indexOf(task.id)
        const isCurrent = pinnedIdx === activeSlot
        return <button
          key={task.id}
          className="chw-picker-item"
          data-category={task.category}
          data-current={isCurrent || undefined}
          data-pinned={pinnedIdx !== -1 || undefined}
          onClick={() => assign(task.id)}
        >
          <span className="chw-picker-main">
            <span className="chw-picker-head">
              <span className="chw-dot" aria-hidden="true" />
              <span className="chw-picker-title">{task.title}</span>
              <span className="chw-picker-cat">{task.label}</span>
            </span>
            <span className="chw-picker-desc">{task.description}</span>
          </span>
          <span className="chw-picker-mark" aria-hidden="true">
            {pinnedIdx !== -1 ? <span className="chw-picker-slot-badge">0{pinnedIdx + 1}</span> : <Icon name="plus" size={13} />}
          </span>
        </button>
      })}
    </div>

    <div className="chw-actions">
      <button className="chw-btn chw-btn-ghost" onClick={() => onUpdate([...DEFAULT_QUICK_IDS])}>恢复默认</button>
      <button className="chw-btn" onClick={onDone}>完成</button>
    </div>
  </>
}

function Dialog({ state, dismiss, decide, onCopied, slotIds, onUpdateQuickIds }) {
  const dialog = useRef(null)
  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])
  return <dialog ref={dialog} aria-labelledby="chw-dialog-title" onCancel={dismiss}
    onClick={e => { if (e.target === e.currentTarget) dismiss() }}>
    <div className="chw-content">
      <button className="chw-close" aria-label="关闭" onClick={dismiss}><Icon name="close" size={15} /></button>
      {state.kind === 'help' && <>
        <span className="chw-eyebrow">使用说明</span>
        <h2 id="chw-dialog-title">使用说明</h2>
        <p>在 DSH 选择工作区，再点任务。工作台会在新会话填入模板，补全后由你发送。</p>

        <div className="chw-shortcut-bar">
          <div className="chw-shortcut-item"><kbd className="chw-kbd">/</kbd><span>或</span><kbd className="chw-kbd">⌘K</kbd><span>搜索任务</span></div>
          <div className="chw-shortcut-item"><kbd className="chw-kbd">↑</kbd><kbd className="chw-kbd">↓</kbd><span>选择结果</span></div>
          <div className="chw-shortcut-item"><kbd className="chw-kbd">Esc</kbd><span>清空搜索</span></div>
        </div>

        <dl>{categories.map(item => <div key={item.id} data-category={item.id}>
          <dt><span className="chw-chip" aria-hidden="true" /><span>{item.name}</span></dt>
          <dd>/{item.skill}</dd>
        </div>)}</dl>

        <p>报销支持 PDF、图片、ZIP 和文件夹。提交前会核对项目、金额和重复记录。只想核对发票或导出工时，请选择「发票查重」或「考勤汇总」。</p>
        <p>在「环境与账号」连接飞书后，打开「项目管理」切换列表、看板、甘特图和日历。拖动卡片或排期条会打开编辑草稿，点击保存或创建节点后才同步至飞书。</p>
        <p>报销提取需要 Python 和 pdftotext，导出考勤表需要 openpyxl。</p>
      </>}

      {state.kind === 'conflict' && <>
        <span className="chw-eyebrow">草稿保护</span>
        <h2 id="chw-dialog-title">有未发送的草稿</h2>
        <p>当前工作区已有文字或附件。{state.pending.canAppend
          ? <>你可以回到原稿，或在末尾追加<span className="chw-nowrap">「{state.task.title}」</span>模板。发送前请核对内容和附件。</>
          : '为保留原有引用，请先回到原稿处理。'}</p>
        {state.pending.canAppend && state.pending.otherCommand &&
          <p className="chw-warn-box">原稿中还有其他斜杠指令，发送后可能同时调用多个技能。</p>}
        <div className="chw-actions">
          <button className="chw-btn chw-btn-ghost" onClick={dismiss}>取消</button>
          <button className="chw-btn chw-btn-ghost" onClick={() => decide('resume')}>回到原稿</button>
          {state.pending.canAppend && <button className="chw-btn" onClick={() => decide('append')}>追加模板</button>}
        </div>
      </>}

      {state.kind === 'error' && <>
        <span className="chw-eyebrow">打开失败</span>
        <h2 id="chw-dialog-title">未能打开任务</h2>
        <p className="chw-err-msg" role="alert">{state.message}</p>
        <TemplatePanel task={state.task} compact onCopied={onCopied} />
        <div className="chw-actions">
          <button className="chw-btn chw-btn-ghost" onClick={dismiss}>关闭</button>
          <button className="chw-btn" onClick={() => decide()}>重试</button>
        </div>
      </>}

      {state.kind === 'customize' && <QuickCustomizeBody
        slotIds={slotIds}
        initialSlot={state.slotIndex}
        onUpdate={onUpdateQuickIds}
        onDone={dismiss}
      />}
    </div>
  </dialog>
}

export function Workbench({ scheme, launch }) {
  const [category, setCategory] = useState('')
  const [query, setQuery] = useState('')
  const [modal, setModal] = useState(null)
  const [busy, setBusy] = useState(false)
  const [launchingId, setLaunchingId] = useState('')
  const [previewId, setPreviewId] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [toast, setToast] = useState('')
  const [skillCopied, setSkillCopied] = useState(false)
  const [quickIds, setQuickIds] = useState(DEFAULT_QUICK_IDS)
  const [projectSummary, setProjectSummary] = useState(null)
  const [account, setAccount] = useState(null)
  const [viewerName, setViewerName] = useState('')
  const [updateInfo, setUpdateInfo] = useState(null)
  const checkUpdate = (refresh = false, signal) => {
    const url = refresh ? 'update?refresh=1' : 'update'
    return request(url, null, signal).then(result => {
      if (result?.hasUpdate && result.url) setUpdateInfo(result)
    }).catch(() => {})
  }

  useEffect(() => {
    const controller = new AbortController()
    request('account', null, controller.signal).then(result => {
      setAccount(result.state)
      if (result.user?.name) setViewerName(result.user.name)
    }).catch(() => {})
    checkUpdate(false, controller.signal)
    return () => controller.abort()
  }, [])

  const lock = useRef(false)
  const main = useRef(null)
  const toastTimer = useRef(null)
  const skillTimer = useRef(null)

  const current = categories.find(entry => entry.id === category)
  const results = findTasks(category, query)
  const primary = results.filter(task => task.kind === 'primary')
  const secondary = results.filter(task => task.kind === 'secondary')
  const trimmed = query.trim()
  const isOverview = !current && !trimmed

  useEffect(() => {
    setActiveIndex(0)
  }, [query, category])

  useEffect(() => () => {
    clearTimeout(toastTimer.current)
    clearTimeout(skillTimer.current)
  }, [])

  function showToast(message) {
    setToast(message)
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(''), 2400)
  }

  function select(id) {
    setCategory(id)
    setQuery('')
    setPreviewId('')
    setSkillCopied(false)
    if (main.current) main.current.scrollTop = 0
  }

  function togglePreview(task) {
    setPreviewId(prev => prev === task.id ? '' : task.id)
  }

  async function copyMessage(text, message) {
    const res = await copyText(text)
    const feedback = res.ok ? message : res.message
    showToast(feedback)
    return feedback
  }

  async function copySkill(skill) {
    const res = await copyText('/' + skill)
    if (res.ok) {
      setSkillCopied(true)
      showToast(`已复制指令 /${skill}`)
      clearTimeout(skillTimer.current)
      skillTimer.current = setTimeout(() => setSkillCopied(false), 1800)
    }
  }

  async function open(task, decision) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setLaunchingId(task.id)
    setModal(null)
    try {
      const pending = await launch(task, decision)
      if (pending) {
        setModal({ kind: 'conflict', task, pending })
      } else {
        showToast(decision?.action === 'resume' ? '已回到原草稿' : `已填入「${task.title}」草稿`)
      }
    } catch (error) {
      const message = error instanceof LaunchError
        ? error.message : '请检查工作区和 DSH 连接。也可以复制模板，粘贴到新会话中。'
      setModal({ kind: 'error', task, message })
    } finally {
      lock.current = false
      setBusy(false)
      setLaunchingId('')
    }
  }

  function handleSearchKey(event) {
    if (!trimmed || !results.length) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex(i => (i + 1) % results.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex(i => (i - 1 + results.length) % results.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const target = results[activeIndex] ?? results[0]
      if (target) open(target)
    }
  }

  const previewTask = previewId ? tasks.find(t => t.id === previewId) : null
  const categoryPreviewTask = current
    ? (results.find(t => t.id === previewId) ?? primary[0])
    : null

  return <div className="chw" data-scheme={scheme} lang="zh-CN" style={{ '--chw-art': 'url(' + art + ')' }}>
    <style>{css}</style>
    <div className="chw-layout">
      <Navigation category={category} select={select} help={() => setModal({ kind: 'help' })} projectSummary={projectSummary} account={account} viewerName={viewerName} updateInfo={updateInfo} />

      <main ref={main} aria-busy={busy}>
        {category === 'account' ? <AccountView onStatus={(state, user) => { setAccount(state); if (user?.name) setViewerName(user.name) }} openProjects={() => select('projects')} onInstallCli={() => open(installCliTask)} onCheckUpdate={() => checkUpdate(true)} />
          : category === 'projects' ? <ProjectsView
          onAccount={() => select('account')}
          onCopy={copyMessage}
          onSummaryChange={setProjectSummary}
          onViewerChange={name => { if (name) setViewerName(name) }}
        /> : category === 'expenses' ? <ExpensesView onAccount={() => select('account')} /> : <div className="chw-page">
          <header className="chw-head">
            <div className="chw-head-copy">
              {current && <button
                className="chw-eyebrow chw-eyebrow-btn"
                onClick={() => copySkill(current.skill)}
                title="点击复制斜杠指令"
              >
                <span>/{current.skill}</span>
                <Icon name={skillCopied ? 'check' : 'copy'} size={11} />
              </button>}
              <h1 data-no-eyebrow={!current || undefined}>{current?.name ?? '大云屋工作台'}</h1>
              <p>选择任务，在新会话中补全模板后发送。</p>
            </div>

            <Search
              value={query}
              update={setQuery}
              onKeyAction={handleSearchKey}
              count={results.length}
            />
          </header>

          {isOverview && account && account !== 'connected' && <button className="chw-account-invite" onClick={() => select('account')}>
            <Icon name="user" size={15} /><span>连接飞书，启用项目管理</span><span>去设置</span><Icon name="arrow" size={14} />
          </button>}
          {isOverview && <QuickTools
            slotIds={quickIds}
            onSelect={open}
            onCustomize={slotIndex => setModal({ kind: 'customize', slotIndex })}
            launchingId={launchingId}
            busy={busy}
          />}

          {trimmed ? <section className="chw-section">
            <Heading number="01" meta={`${results.length} 项匹配 · 按 Enter 填入`}>搜索结果</Heading>
            <div aria-live="polite">
              {results.length ? <div className="chw-table">
                {results.map((task, idx) => <TaskRow
                  key={task.id}
                  task={task}
                  active={idx === activeIndex}
                  previewing={previewId === task.id}
                  launching={launchingId === task.id}
                  busy={busy}
                  onSelect={open}
                  onPreview={togglePreview}
                />)}
              </div> : <div className="chw-empty">
                <strong>没有找到与「{trimmed}」匹配的任务</strong>
                <button className="chw-btn chw-btn-ghost" onClick={() => select('')}>查看全部任务</button>
              </div>}
            </div>
            {previewTask && <div className="chw-drawer-wrap">
              <TemplatePanel
                task={previewTask}
                busy={busy}
                onSelect={open}
                onClose={() => setPreviewId('')}
                onCopied={showToast}
              />
            </div>}
          </section> : <>
            <section className="chw-section">
              <Heading number="01" meta="点按卡片填入草稿 · 点文档图标预览模板">常用功能</Heading>
              <div className="chw-grid" data-category-view={Boolean(current) || undefined}>
                {primary.map(task => <PrimaryCard
                  key={task.id}
                  task={task}
                  previewing={previewId === task.id}
                  launching={launchingId === task.id}
                  busy={busy}
                  onSelect={open}
                  onPreview={togglePreview}
                />)}
                {current && categoryPreviewTask && <TemplatePanel
                  key={current.id}
                  task={categoryPreviewTask}
                  tabs={results}
                  onSwitchTab={item => setPreviewId(item.id)}
                  busy={busy}
                  onSelect={open}
                  onCopied={showToast}
                />}
              </div>
              {!current && previewTask && <div className="chw-drawer-wrap">
                <TemplatePanel
                  task={previewTask}
                  busy={busy}
                  onSelect={open}
                  onClose={() => setPreviewId('')}
                  onCopied={showToast}
                />
              </div>}
            </section>

            <section className="chw-section">
              <Heading number="02" meta="只读核查与导出，不写入外部数据">更多任务</Heading>
              <div className="chw-table">
                {secondary.map(task => <TaskRow
                  key={task.id}
                  task={task}
                  previewing={previewId === task.id}
                  launching={launchingId === task.id}
                  busy={busy}
                  onSelect={open}
                  onPreview={togglePreview}
                />)}
              </div>
            </section>
          </>}
        </div>}
      </main>
    </div>

    {toast && <div className="chw-toast" role="status" aria-live="polite">
      <Icon name="check" size={14} />
      <span>{toast}</span>
    </div>}

    {modal && <Dialog
      state={modal}
      dismiss={() => setModal(null)}
      decide={action => open(modal.task, action ? { ...modal.pending, action } : undefined)}
      onCopied={showToast}
      slotIds={quickIds}
      onUpdateQuickIds={next => {
        setQuickIds(next)
        showToast('已更新快捷工具')
      }}
    />}
  </div>
}
