import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Icon } from './icons.jsx'
import { request } from './project-api.js'
import css from './projects.css'

function CheckRow({ icon, label, value, ready }) {
  return <div className="chw-account-check" data-ready={ready}>
    <Icon name={icon} size={17} />
    <span>{label}</span>
    <strong>{ready && <Icon name="check" size={15} />}{value}</strong>
  </div>
}

export function AccountView({ onStatus, openProjects, onInstallCli, onCheckUpdate }) {
  const [info, setInfo] = useState(null)
  const [recognition, setRecognition] = useState(null)
  const [recognitionMode, setRecognitionMode] = useState('none')
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [flow, setFlow] = useState(null)
  const active = useRef(null)
  const mounted = useRef(false)
  const check = useCallback(async signal => {
    setBusy(true)
    setError('')
    try {
      const result = await request('account?verify=1', null, signal)
      if (signal?.aborted) return
      setInfo(result)
      onStatus(result.state, result.user)
    } catch (err) {
      if (!signal?.aborted) setError(err.code ? err.message : '暂时无法检测，请检查 DSH 连接。')
    } finally {
      if (!signal?.aborted) setBusy(false)
    }
  }, [onStatus])

  useEffect(() => {
    const controller = new AbortController()
    request('expenses', null, controller.signal)
      .then(result => {
        if (!controller.signal.aborted) {
          setRecognition(Boolean(result.configured))
          setRecognitionMode(result.mode || 'none')
        }
      })
      .catch(() => { if (!controller.signal.aborted) setRecognition(false) })
    return () => controller.abort()
  }, [])

  const cancel = useCallback(() => {
    const id = active.current
    active.current = null
    if (id) request('account', { action: 'cancel', id }).catch(() => {})
  }, [])

  useEffect(() => {
    mounted.current = true
    const controller = new AbortController()
    check(controller.signal)
    return () => { mounted.current = false; controller.abort(); cancel() }
  }, [check, cancel])

  useEffect(() => {
    const id = flow?.id
    if (!id) return
    let timer
    let disposed = false
    async function poll() {
      try {
        const result = await request('account', { action: 'poll', id })
        if (disposed || active.current !== id) return
        if (result.state === 'done' || result.state === 'failed') {
          active.current = null
          setFlow(null)
          if (result.state === 'done') await check()
          else setError('授权未完成或二维码已过期，请重新检测后再试。')
          return
        }
        setFlow(result)
        timer = setTimeout(poll, result.qr ? 1600 : 700)
      } catch {
        if (!disposed) {
          cancel()
          setFlow(null)
          setError('授权连接已中断，请重新检测。')
        }
      }
    }
    poll()
    return () => { disposed = true; clearTimeout(timer) }
  }, [flow?.id, check, cancel])

  async function start() {
    setBusy(true)
    setError('')
    try {
      const result = await request('account', { action: info.state === 'configure' ? 'configure' : 'login' })
      active.current = result.id
      if (!mounted.current) return cancel()
      setFlow(result)
    } catch (err) {
      setError(err.code ? err.message : '暂时无法发起授权。')
    } finally {
      setBusy(false)
    }
  }

  const cli = info?.cli
  const user = info?.user
  const needsSetup = info?.state === 'configure'
  const missing = info?.state === 'missing'
  const read = info?.readable
  const granted = user?.canCreate && user?.canUpdate
  const ready = read && granted
  const label = !info ? (busy ? '正在检测飞书环境' : '暂时无法连接飞书') : missing ? '需要安装飞书 CLI' : needsSetup ? '配置飞书应用'
    : !user ? '登录飞书账号' : !read ? '检查项目访问权限' : !granted ? '补充节点写入权限' : '已连接飞书'
  return <div className="chw-page chw-pm">
    <style>{css}</style>
    <header className="chw-pm-head">
      <h1>环境与账号</h1>
      <div className="chw-pm-actions">
        <button className="chw-btn chw-btn-ghost" onClick={() => { check(); onCheckUpdate?.() }} disabled={busy || Boolean(flow)}>
          <Icon name="refresh" size={15} />{busy ? '检测中' : '重新检测'}
        </button>
      </div>
    </header>
    <div className="chw-account">
      <section className="chw-account-hero" aria-live="polite">
        <div className="chw-account-copy">
          <span className="chw-account-icon"><Icon name={ready ? 'check' : 'user'} size={24} /></span>
          <h2>{label}</h2>
          <p>{!info ? '检查本机 CLI、登录状态和项目表权限。'
            : missing ? '未检测到兼容的飞书 CLI（需 v1.0.101 及以上）。可通过 DSH 引导安装或从官方渠道下载，完成后点击「重新检测」。'
            : needsSetup ? '首次使用需创建飞书应用。扫码完成配置后，再登录自己的飞书账号。'
            : !user ? '登录后可读取项目和字段、创建和更新节点。请用有项目表权限的账号授权。'
            : info.hint || (ready ? '以' + (user.name || '个人飞书账号') + '的身份访问项目。可写范围由飞书表格权限决定。'
              : '可继续查看项目。补充授权后可创建或编辑节点，实际可写范围由飞书决定。')}</p>
          {error && <p role="alert">{error}</p>}
          <div className="chw-account-actions">
            {flow ? <>
              {flow.url && <a href={flow.url} target="_blank" rel="noreferrer" className="chw-btn">
                打开飞书授权<Icon name="external" size={14} /></a>}
              <button className="chw-btn chw-btn-ghost" onClick={() => { cancel(); setFlow(null) }}>取消授权流程</button>
            </> : <>
              {missing && onInstallCli && <button className="chw-btn" onClick={onInstallCli}>用 DSH 引导安装</button>}
              {missing && <a className={'chw-btn' + (onInstallCli ? ' chw-btn-ghost' : '')} target="_blank" rel="noreferrer" href="https://github.com/larksuite/cli/releases/latest">
                下载飞书 CLI<Icon name="external" size={14} /></a>}
              {info && !missing && !ready && <button className="chw-btn" disabled={busy} onClick={start}>
                {needsSetup ? '扫码配置应用' : user ? '重新授权' : '扫码登录'}
              </button>}
              {read && <button className={'chw-btn' + (ready ? '' : ' chw-btn-ghost')} onClick={openProjects}>进入项目管理<Icon name="arrow" size={15} /></button>}
            </>}
          </div>
        </div>
        {flow && <div className="chw-account-qr">
          {flow.qr && <img width="168" height="168" alt="飞书授权二维码" src={flow.qr} />}
          <span>{flow.url ? '请用飞书扫码，完成后自动检测' : '正在获取二维码…'}</span>
        </div>}
      </section>
      <section className="chw-account-checks" aria-label="连接状态">
        <CheckRow icon="development" label="飞书 CLI" ready={Boolean(cli)}
          value={cli ? '本机安装 · ' + cli.version : missing ? '未检测到' : '待检测'} />
        <CheckRow icon="user" label="飞书账号" ready={Boolean(user)}
          value={user ? user.name || '已登录' : needsSetup ? '待配置应用' : cli ? '未登录' : '待检测'} />
        <CheckRow icon="projects" label="项目数据" ready={read}
          value={read ? '读取正常' : user ? '无法读取' : '待检测'} />
        <CheckRow icon="edit" label="节点写入授权" ready={Boolean(granted)}
          value={!user ? '待检测' : granted ? '创建与编辑' : user.canCreate ? '仅创建' : user.canUpdate ? '仅编辑' : '未授权'} />
        <CheckRow icon="clock" label="上次读取" value={info?.fetchedAt ? new Date(info.fetchedAt).toLocaleString('zh-CN') : '—'} />
        <CheckRow icon="finance" label="发票识别服务" ready={recognition === true}
          value={recognition === null ? '待检测'
            : recognition ? (recognitionMode === 'cloud_session' ? '飞书授权已就绪' : '已配置')
            : '未授权（前往项目报销启用）'} />
      </section>
    </div>
  </div>
}
