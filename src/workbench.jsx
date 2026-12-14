import React, { useEffect, useRef, useState } from 'react'
import { categories, findTasks, tasks } from './catalog.js'
import { LaunchError } from './session.js'
import { Icon } from './icons.jsx'
import logo from './assets/cloudhouse.svg'
import art from './assets/tasks.webp'
import css from './workbench.css'

const primaryCount = tasks.filter(task => task.kind === 'primary').length
const secondaryCount = tasks.filter(task => task.kind === 'secondary').length

function Navigation({ category, select, help }) {
  return <aside className="chw-rail">
    <div className="chw-brand">
      <img src={logo} alt="" />
      <div>
        <span className="chw-brand-name">大云屋</span>
        <span className="chw-brand-sub">dsh-cloudhouse</span>
      </div>
    </div>
    <nav aria-label="工作台导航">
      <span className="chw-caption">概览</span>
      <button aria-current={!category ? 'page' : undefined} onClick={() => select('')}>
        <Icon name="home" />
        <span>工作台</span>
        <span className="chw-nav-count" aria-hidden="true">{tasks.length}</span>
      </button>
      <span className="chw-caption">功能分类</span>
      {categories.map(item => <button key={item.id} aria-current={category === item.id ? 'page' : undefined}
        onClick={() => select(item.id)}>
        <Icon name={item.id} />
        <span>{item.name}</span>
        <span className="chw-nav-count" aria-hidden="true">2</span>
      </button>)}
    </nav>
    <div className="chw-footer">
      <div className="chw-meta-head">插件 v{__WORKBENCH_VERSION__}</div>
      <div className="chw-meta-list" aria-hidden="true">
        {categories.map(item => <div key={item.id} className="chw-meta-row" title={'/' + item.skill}>
          <span>{item.name}</span>
          <span>2 项</span>
        </div>)}
      </div>
      <button className="chw-help-btn" onClick={help}>使用说明</button>
    </div>
  </aside>
}

function Search({ value, update, onEnter }) {
  const field = useRef(null)
  useEffect(() => {
    function handle(event) {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey ||
        event.defaultPrevented || event.isComposing || event.target.closest?.('input,textarea,[contenteditable],dialog') ||
        !field.current?.getClientRects().length) return
      event.preventDefault()
      field.current.focus()
      field.current.select()
    }
    document.addEventListener('keydown', handle)
    return () => document.removeEventListener('keydown', handle)
  }, [])
  return <div className="chw-search" role="search">
    <Icon name="search" size={15} />
    <input aria-label="搜索任务" ref={field} value={value} placeholder="搜索任务" autoComplete="off"
      onChange={e => update(e.target.value)}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Escape') {
          e.stopPropagation()
          update('')
        }
        if (e.key === 'Enter') {
          e.preventDefault()
          onEnter()
        }
      }} />
    {value ? <button aria-label="清空搜索" onClick={() => { update(''); field.current.focus() }}>
      <Icon name="close" size={14} />
    </button> : <kbd aria-hidden="true">/</kbd>}
  </div>
}

function Stats() {
  return <div className="chw-stats" aria-label="工作台概览">
    <div className="chw-stat">
      <span className="chw-mono">功能分类</span>
      <div className="chw-stat-val">{categories.length}</div>
      <div className="chw-stat-sub">报销 · 考勤 · 知识库 · 文档</div>
    </div>
    <div className="chw-stat">
      <span className="chw-mono">常用功能</span>
      <div className="chw-stat-val">{primaryCount}</div>
      <div className="chw-stat-sub">一键填入任务草稿</div>
    </div>
    <div className="chw-stat">
      <span className="chw-mono">更多任务</span>
      <div className="chw-stat-val">{secondaryCount}</div>
      <div className="chw-stat-sub">查重 · 汇总 · 巡检 · 校验</div>
    </div>
    <div className="chw-stat">
      <span className="chw-mono">会话模式</span>
      <div className="chw-stat-val">草稿</div>
      <div className="chw-stat-sub">补全后由你确认发送</div>
    </div>
  </div>
}

function Heading({ number, children }) {
  return <div className="chw-sec-head">
    <span className="chw-num">{number}</span>
    <h2>{children}</h2>
  </div>
}

function TaskButton({ task, card = false, onSelect, busy }) {
  if (card) {
    return <button className="chw-card" data-category={task.category}
      aria-label={task.title} aria-describedby={'chw-' + task.id} aria-disabled={busy}
      onClick={() => onSelect(task)}>
      <span className="chw-card-text">
        <span className="chw-task-title">{task.title}</span>
        <span className="chw-description" id={'chw-' + task.id}>{task.description}</span>
        <span className="chw-task-cmd">/{task.skill}</span>
      </span>
      <span className="chw-art" aria-hidden="true">
        <span className="chw-arrow"><Icon name="arrow" size={15} /></span>
      </span>
    </button>
  }
  return <button className="chw-row" data-category={task.category}
    aria-label={task.title} aria-describedby={'chw-' + task.id} aria-disabled={busy}
    onClick={() => onSelect(task)}>
    <span className="chw-row-main">
      <span className="chw-row-head">
        <span className="chw-chip" aria-hidden="true" />
        <span className="chw-task-title">{task.title}</span>
        <span className="chw-row-tag">{task.label}</span>
      </span>
      <span className="chw-description" id={'chw-' + task.id}>{task.description}</span>
    </span>
    <span className="chw-row-cmd">/{task.skill}</span>
    <span className="chw-arrow"><Icon name="arrow" size={15} /></span>
  </button>
}

function Template({ task }) {
  const [notice, setNotice] = useState('')
  const text = useRef(null)
  async function copy() {
    try {
      await navigator.clipboard.writeText(task.prompt)
      setNotice('已复制')
    } catch {
      text.current?.select()
      setNotice('请手动复制选中的模板')
    }
  }
  return <section className="chw-template">
    <div className="chw-template-head">
      <div>
        <span className="chw-mono">会话模板</span>
        <span className="chw-template-status" role="status">{notice}</span>
      </div>
      <button className="chw-btn chw-btn-ghost" onClick={copy}>复制模板</button>
    </div>
    <textarea readOnly ref={text} aria-label="会话模板" value={task.prompt} spellCheck={false} />
  </section>
}

function Dialog({ state, dismiss, decide }) {
  const dialog = useRef(null)
  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])
  return <dialog ref={dialog} aria-labelledby="chw-dialog-title" onCancel={dismiss}
    onClick={e => { if (e.target === e.currentTarget) dismiss() }}>
    <div className="chw-content">
      <button className="chw-close" aria-label="关闭" onClick={dismiss}><Icon name="close" size={16} /></button>
      {state.kind === 'help' && <>
        <span className="chw-eyebrow">使用说明</span>
        <h2 id="chw-dialog-title">使用说明</h2>
        <p>在 DSH 选择工作区，再点任务。工作台会在新会话填入模板，补全后由你发送。按 / 搜索任务，按 Esc 清空搜索。</p>
        <p>每个分类都可以查看和复制模板。你也可以在会话里直接输入以下命令。</p>
        <dl>{categories.map(item => <div key={item.id}>
          <dt>{item.name}</dt><dd>/{item.skill}</dd>
        </div>)}</dl>
        <p>报销支持 PDF、图片、ZIP 和文件夹。提交前会核对项目、金额和重复记录。只想核对发票或导出工时，请选择「发票查重」或「考勤汇总」。</p>
        <p>飞书任务需要已授权的 lark-cli。报销提取需要 Python 和 pdftotext，导出考勤表需要 openpyxl。面板本身不会发送消息或读写飞书。</p>
      </>}
      {state.kind === 'conflict' && <>
        <span className="chw-eyebrow">草稿保护</span>
        <h2 id="chw-dialog-title">有未发送的草稿</h2>
        <p>当前工作区已有文字或附件。{state.pending.canAppend
          ? <>你可以回到原稿，或在末尾追加<span className="chw-nowrap">「{state.task.title}」</span>模板。发送前请核对内容和附件。</>
          : '为保留原有引用，请先回到原稿处理。'}</p>
        {state.pending.canAppend && state.pending.otherCommand &&
          <p><strong>原稿中还有其他斜杠指令，发送后可能同时调用多个技能。</strong></p>}
        <div className="chw-actions">
          <button className="chw-btn chw-btn-ghost" onClick={dismiss}>取消</button>
          <button className="chw-btn chw-btn-ghost" onClick={() => decide('resume')}>回到原稿</button>
          {state.pending.canAppend && <button className="chw-btn" onClick={() => decide('append')}>追加模板</button>}
        </div>
      </>}
      {state.kind === 'error' && <>
        <span className="chw-eyebrow">打开失败</span>
        <h2 id="chw-dialog-title">未能打开任务</h2>
        <p role="alert">{state.message}</p>
        <Template task={state.task} />
        <div className="chw-actions"><button className="chw-btn" onClick={() => decide()}>重试</button></div>
      </>}
    </div>
  </dialog>
}

export function Workbench({ scheme, launch }) {
  const [category, setCategory] = useState('')
  const [query, setQuery] = useState('')
  const [modal, setModal] = useState(null)
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const main = useRef(null)
  const current = categories.find(entry => entry.id === category)
  const results = findTasks(category, query)
  const primary = results.filter(task => task.kind === 'primary')
  const secondary = results.filter(task => task.kind === 'secondary')
  const isOverview = !current && !query.trim()
  function select(id) {
    setCategory(id)
    setQuery('')
    main.current.scrollTop = 0
  }
  async function open(task, decision) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setModal(null)
    try {
      const pending = await launch(task, decision)
      if (pending) setModal({ kind: 'conflict', task, pending })
    } catch (error) {
      const message = error instanceof LaunchError
        ? error.message : '请检查工作区和 DSH 连接。也可以复制模板，粘贴到新会话中。'
      setModal({ kind: 'error', task, message })
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  const action = { busy, onSelect: open }
  return <div className="chw" data-scheme={scheme} lang="zh-CN" style={{ '--chw-art': 'url(' + art + ')' }}>
    <style>{css}</style>
    <div className="chw-layout">
      <Navigation category={category} select={select} help={() => setModal({ kind: 'help' })} />
      <main ref={main} aria-busy={busy}>
        <div className="chw-page">
          <header className="chw-head">
            <div className="chw-head-copy">
              <span className="chw-eyebrow">{current ? `${current.name} · /${current.skill}` : '大云屋 · 插件'}</span>
              <h1>{current?.name ?? '大云屋工作台'}</h1>
              <p>选择任务，在新会话中补全模板后发送。</p>
            </div>
            <Search value={query} update={setQuery}
              onEnter={() => { if (results.length === 1) open(results[0]) }} />
          </header>
          {isOverview && <Stats />}
          {query.trim() ? <section className="chw-section">
            <Heading number="01">搜索结果</Heading>
            <div aria-live="polite">
              {results.length ? <div className="chw-table">
                {results.map(task => <TaskButton key={task.id} task={task} {...action} />)}
              </div> : <div className="chw-empty">
                <strong>没有找到匹配的任务</strong>
                <button className="chw-btn chw-btn-ghost" onClick={() => select('')}>查看全部任务</button>
              </div>}
            </div>
          </section> : <>
            <section className="chw-section">
              <Heading number="01">常用功能</Heading>
              <div className="chw-grid">
                {primary.map(task => <TaskButton key={task.id} task={task} card {...action} />)}
                {current && <Template key={current.id} task={primary[0]} />}
              </div>
            </section>
            <section className="chw-section">
              <Heading number="02">更多任务</Heading>
              <div className="chw-table">
                {secondary.map(task => <TaskButton key={task.id} task={task} {...action} />)}
              </div>
            </section>
          </>}
        </div>
      </main>
    </div>
    {modal && <Dialog state={modal} dismiss={() => setModal(null)}
      decide={action => open(modal.task, action ? { ...modal.pending, action } : undefined)} />}
  </div>
}
