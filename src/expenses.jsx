import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from './icons.jsx'
import { request } from './project-api.js'
import projectsCss from './projects.css'
import expensesCss from './expenses.css'

const MAX_FILE_BYTES = 8 * 1024 * 1024

function readBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result || '')
      const comma = result.indexOf(',')
      resolve(comma === -1 ? result : result.slice(comma + 1))
    }
    reader.onerror = () => reject(new Error('读取文件失败。'))
    reader.readAsDataURL(file)
  })
}

function newRequestId() {
  if (typeof crypto?.randomUUID === 'function') return crypto.randomUUID()
  return 'req-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function emptyInvoice() {
  return {
    invoiceNo: '', issueDate: '', sellerName: '', sellerTaxId: '', buyerName: '',
    items: [], amountExclTax: null, taxAmount: null, totalAmount: null, currency: 'CNY', invoiceType: '',
    content: '',
  }
}

function WorkflowStepper({ steps }) {
  return <ol className="chw-exp-steps" aria-label="报销流程进度">
    {steps.map((step, index) => <li key={step.id} className="chw-exp-step" data-state={step.state}>
      <span className="chw-exp-step-idx" aria-hidden="true">
        {step.state === 'done' ? <Icon name="check" size={12} />
          : step.state === 'error' || step.state === 'warn' ? <Icon name="alert" size={12} />
          : index + 1}
      </span>
      <span className="chw-exp-step-label">{step.label}</span>
    </li>)}
  </ol>
}

export function ExpensesView({ onAccount }) {
  const inputRef = useRef(null)
  const [projects, setProjects] = useState([])
  const [viewerId, setViewerId] = useState('')
  const [viewerName, setViewerName] = useState('')
  const [configured, setConfigured] = useState(true)
  const [authMode, setAuthMode] = useState('none')
  const [authUser, setAuthUser] = useState(null)
  const [cloudFlow, setCloudFlow] = useState(null)
  const [cloudBusy, setCloudBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [files, setFiles] = useState([])
  const [dragging, setDragging] = useState(false)
  const [recognizing, setRecognizing] = useState(false)
  const [checkingDup, setCheckingDup] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [invoice, setInvoice] = useState(emptyInvoice)
  const [confidence, setConfidence] = useState(null)
  const [warnings, setWarnings] = useState([])
  const [duplicate, setDuplicate] = useState(null)
  const [confirmPossible, setConfirmPossible] = useState(false)
  const [projectId, setProjectId] = useState('')
  const [error, setError] = useState('')
  const [result, setResult] = useState(null)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const [status, data] = await Promise.all([request('expenses'), request('projects')])
        if (cancelled) return
        setConfigured(Boolean(status.configured))
        setAuthMode(status.mode || (status.configured ? 'plugin_token' : 'none'))
        setAuthUser(status.user || null)
        setProjects(Array.isArray(data.projects) ? data.projects : [])
        setViewerId(data.viewer?.openId || '')
        setViewerName(data.viewer?.name || '')
      } catch (err) {
        if (!cancelled) setLoadError(err.message || '无法读取项目列表。')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    const flowId = cloudFlow?.flowId
    if (!flowId || cloudFlow?.status !== 'waiting') return
    let timer
    let disposed = false
    async function poll() {
      try {
        const res = await request('expenses/auth', { action: 'poll', flowId })
        if (disposed) return
        if (res.status === 'done') {
          setCloudFlow(null)
          setConfigured(true)
          setAuthMode('cloud_session')
          setAuthUser(res.user || null)
          return
        }
        if (res.status === 'expired') {
          setCloudFlow(null)
          setError('飞书授权已过期，请重新点击授权。')
          return
        }
        timer = setTimeout(poll, 1600)
      } catch (err) {
        if (!disposed) {
          setCloudFlow(null)
          setError(err.message || '授权状态查询失败，请重试。')
        }
      }
    }
    timer = setTimeout(poll, 1400)
    return () => { disposed = true; clearTimeout(timer) }
  }, [cloudFlow?.flowId, cloudFlow?.status])

  const startCloudAuth = useCallback(async () => {
    setCloudBusy(true)
    setError('')
    try {
      const res = await request('expenses/auth', { action: 'start' })
      setCloudFlow({ flowId: res.flowId, url: res.url, qr: res.qr || '', status: 'waiting' })
    } catch (err) {
      setError([err.message, err.hint].filter(Boolean).join(' '))
    } finally {
      setCloudBusy(false)
    }
  }, [])

  const cancelCloudAuth = useCallback(async () => {
    setCloudFlow(null)
    await request('expenses/auth', { action: 'cancel' }).catch(() => {})
  }, [])

  const invoiceFile = useMemo(() => files.find(f => f.kind === 'invoice') || files[0] || null, [files])

  const addFiles = useCallback(async list => {
    setError('')
    const next = []
    for (const file of Array.from(list || [])) {
      if (file.size > MAX_FILE_BYTES) {
        setError(`「${file.name}」超过 8 MB，请压缩后重试。`)
        continue
      }
      next.push({
        id: newRequestId(),
        name: file.name,
        mime: file.type || 'application/octet-stream',
        size: file.size,
        base64: await readBase64(file).catch(() => null),
        kind: 'invoice',
      })
    }
    const valid = next.filter(item => {
      if (item.base64) return true
      setError(`读取「${item.name}」失败，请重试。`)
      return false
    })
    if (!valid.length) return
    setFiles(prev => {
      const merged = [...prev, ...valid]
      let seenInvoice = false
      return merged.map(item => {
        if (item.kind === 'invoice' && !seenInvoice) { seenInvoice = true; return item }
        return { ...item, kind: 'supporting' }
      })
    })
  }, [])

  const recognize = useCallback(async () => {
    if (!invoiceFile) return
    setRecognizing(true)
    setError('')
    setResult(null)
    setDuplicate(null)
    setConfirmPossible(false)
    try {
      const payload = await request('expenses/recognize', {
        requestId: newRequestId(),
        file: { name: invoiceFile.name, mime: invoiceFile.mime, base64: invoiceFile.base64 },
      })
      setInvoice({ ...emptyInvoice(), ...(payload.invoice || {}) })
      setConfidence(payload.confidence ?? null)
      setWarnings(Array.isArray(payload.warnings) ? payload.warnings : [])
      setDuplicate(payload.duplicate || null)
    } catch (err) {
      setError([err.message, err.hint].filter(Boolean).join(' '))
    } finally {
      setRecognizing(false)
    }
  }, [invoiceFile])

  const recheckDedup = useCallback(async () => {
    setCheckingDup(true)
    setError('')
    setConfirmPossible(false)
    try {
      const payload = await request('expenses/dedup', { invoice })
      setDuplicate(payload.duplicate || { status: 'clear' })
    } catch (err) {
      setError([err.message, err.hint].filter(Boolean).join(' '))
    } finally {
      setCheckingDup(false)
    }
  }, [invoice])

  const submit = useCallback(async () => {
    if (!invoiceFile) return
    setSubmitting(true)
    setError('')
    try {
      const payload = await request('expenses', {
        requestId: newRequestId(),
        viewerId,
        projectId,
        invoice,
        confirmPossibleDuplicate: confirmPossible,
        files: files.map(file => ({ name: file.name, base64: file.base64, kind: file.kind })),
      })
      setResult(payload)
    } catch (err) {
      setError([err.message, err.hint].filter(Boolean).join(' '))
    } finally {
      setSubmitting(false)
    }
  }, [confirmPossible, files, invoice, invoiceFile, projectId, viewerId])

  const resetForNext = useCallback(() => {
    setFiles([])
    setInvoice(emptyInvoice())
    setConfidence(null)
    setWarnings([])
    setDuplicate(null)
    setConfirmPossible(false)
    setError('')
    setResult(null)
  }, [])

  const update = (key, value) => {
    setInvoice(prev => ({ ...prev, [key]: value }))
    if (key === 'invoiceNo' || key === 'totalAmount' || key === 'sellerName') {
      setConfirmPossible(false)
    }
  }

  const rawTotal = invoice.totalAmount
  const hasAmount = rawTotal !== null && rawTotal !== undefined && String(rawTotal).trim() !== '' && Number.isFinite(Number(rawTotal))
  const isExactDup = duplicate?.status === 'duplicate'
  const needsPossibleConfirm = duplicate?.status === 'possible_duplicate' && !confirmPossible
  const canSubmit = Boolean(invoiceFile && projectId && hasAmount && !submitting && !isExactDup && !needsPossibleConfirm)
  const canRecheck = Boolean((invoice.invoiceNo?.trim() || hasAmount) && !checkingDup && !recognizing)

  const steps = useMemo(() => {
    const step1 = viewerId ? 'done' : 'active'
    const step2 = files.length > 0 ? 'done' : (viewerId ? 'active' : 'pending')
    const step3 = duplicate?.status === 'duplicate' ? 'error'
      : duplicate?.status === 'possible_duplicate' ? (confirmPossible ? 'done' : 'warn')
      : (duplicate?.status === 'clear' || confidence !== null) ? 'done'
      : (recognizing || checkingDup) ? 'active'
      : files.length > 0 ? 'active' : 'pending'
    const step4 = projectId && hasAmount ? 'done'
      : (confidence !== null || files.length > 0) ? 'active' : 'pending'
    const step5 = result?.recordId ? 'done' : submitting ? 'active' : (canSubmit ? 'active' : 'pending')
    const step6 = result ? (result.notified ? 'done' : 'warn') : 'pending'
    return [
      { id: 'login', label: '飞书登录', state: step1 },
      { id: 'upload', label: '提交发票', state: step2 },
      { id: 'ocr', label: 'OCR 与去重', state: step3 },
      { id: 'form', label: '填写信息', state: step4 },
      { id: 'submit', label: '提交报销', state: step5 },
      { id: 'feedback', label: '小云反馈', state: step6 },
    ]
  }, [canSubmit, checkingDup, confidence, confirmPossible, duplicate, files.length, hasAmount, projectId, recognizing, result, submitting, viewerId])

  const handleDropKey = event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      inputRef.current?.click()
    }
  }

  const ocrStatusLabel = configured
    ? (authMode === 'cloud_session'
      ? `识别已就绪${authUser?.name ? ' · ' + authUser.name : ''}`
      : authMode === 'feishu_user' ? '飞书身份 OCR 就绪' : '识别服务已就绪')
    : '识别服务未配置'

  if (loading) {
    return <div className="chw-page chw-pm chw-exp">
      <style>{projectsCss + '\n' + expensesCss}</style>
      <header className="chw-exp-head">
        <div className="chw-exp-head-copy">
          <h1>项目报销</h1>
          <p>正在加载报销环境…</p>
        </div>
      </header>
      <div className="chw-exp-skeleton-grid" aria-busy="true">
        <div className="chw-pm-skeleton" />
        <div className="chw-pm-skeleton" />
      </div>
    </div>
  }

  if (loadError) {
    return <div className="chw-page chw-pm chw-exp">
      <style>{projectsCss + '\n' + expensesCss}</style>
      <header className="chw-exp-head">
        <div className="chw-exp-head-copy">
          <h1>项目报销</h1>
          <p>飞书登录 → 提交发票 → 远端 OCR 与去重 → 填写信息 → 提交报销 → 小云反馈。</p>
        </div>
      </header>
      <section className="chw-pm-error" role="alert">
        <div className="chw-pm-error-head">
          <Icon name="alert" size={16} />
          <strong>无法加载报销环境</strong>
        </div>
        <p>{loadError}</p>
        <div className="chw-pm-error-actions">
          <button className="chw-btn chw-btn-ghost" onClick={onAccount}>前往「环境与账号」</button>
        </div>
      </section>
    </div>
  }

  return <div className="chw-page chw-pm chw-exp">
    <style>{projectsCss + '\n' + expensesCss}</style>
    <header className="chw-exp-head">
      <div className="chw-exp-head-copy">
        <h1>项目报销</h1>
        <p>上传发票图片或 PDF，自动完成远端 OCR 识别与去重后提交至飞书「项目报销」表。</p>
      </div>
      <div className="chw-exp-status-group">
        {viewerName && <span className="chw-exp-status-pill" data-ready="true">已登录 · {viewerName}</span>}
        <span className="chw-exp-status-pill" data-ready={configured ? 'true' : 'false'}>
          {ocrStatusLabel}
        </span>
      </div>
    </header>

    <WorkflowStepper steps={steps} />

    {!viewerId && <section className="chw-pm-error" role="status">
      <div className="chw-pm-error-head">
        <Icon name="user" size={16} />
        <strong>请先完成飞书登录</strong>
      </div>
      <p>登录后将使用你的个人飞书账号写入报销记录、上传附件并接收小云审批反馈。</p>
      <div className="chw-pm-error-actions">
        <button className="chw-btn" onClick={onAccount}>前往登录飞书</button>
      </div>
    </section>}

    {!configured && !cloudFlow && <div className="chw-exp-banner" role="status">
      <Icon name="alert" size={16} />
      <span className="chw-exp-banner-text">尚未配置发票识别服务凭证，发票仍可上传并手动填写，但无法自动识别。点击右侧按钮通过飞书企业账号授权后即可直接启用。</span>
      <button className="chw-btn chw-btn-sm" disabled={cloudBusy} onClick={startCloudAuth}>
        {cloudBusy ? '发起中…' : '飞书授权启用识别服务'}
      </button>
    </div>}

    {cloudFlow && <section className="chw-exp-auth-card" aria-live="polite">
      <div className="chw-exp-auth-copy">
        <strong>请使用飞书企业账号完成授权</strong>
        <p>授权完成后自动开通云端 OCR 发票识别与小云反馈通知，无需手动配置任何凭证。有效期 30 天，可随时退出或重新授权。</p>
        <div className="chw-exp-auth-actions">
          {cloudFlow.url && <a href={cloudFlow.url} target="_blank" rel="noreferrer" className="chw-btn chw-btn-sm">
            打开飞书授权<Icon name="external" size={13} />
          </a>}
          <button className="chw-btn chw-btn-ghost chw-btn-sm" onClick={cancelCloudAuth}>取消</button>
        </div>
      </div>
      {cloudFlow.qr && <div className="chw-exp-auth-qr">
        <img alt="飞书识别服务授权二维码" src={cloudFlow.qr} />
        <span>飞书扫码授权</span>
      </div>}
    </section>}

    <div className="chw-exp-grid-layout">
      <section className="chw-exp-card" aria-labelledby="chw-exp-step-1">
        <div className="chw-exp-card-head">
          <div className="chw-exp-card-title">
            <span className="chw-num">01</span>
            <h2 id="chw-exp-step-1">发票与附件</h2>
          </div>
          <span className="chw-exp-card-meta">PNG / JPG / WebP / PDF</span>
        </div>

        <div className="chw-exp-card-body">
          <div
            className="chw-exp-drop"
            role="button"
            tabIndex={0}
            data-drag={dragging ? '1' : undefined}
            onClick={() => inputRef.current?.click()}
            onKeyDown={handleDropKey}
            onDragOver={event => { event.preventDefault(); setDragging(true) }}
            onDragLeave={() => setDragging(false)}
            onDrop={event => { event.preventDefault(); setDragging(false); addFiles(event.dataTransfer?.files) }}
          >
            <span className="chw-exp-drop-ic" aria-hidden="true">
              <Icon name="upload" size={20} />
            </span>
            <div className="chw-exp-drop-title">拖入发票图片或 PDF，或点击选择文件</div>
            <div className="chw-exp-note">单个文件不超过 8 MB；PDF 会先转换为图片再识别</div>
            <input
              ref={inputRef}
              type="file"
              multiple
              accept="image/png,image/jpeg,image/webp,application/pdf"
              hidden
              onChange={event => { addFiles(event.target.files); event.target.value = '' }}
            />
          </div>

          {files.length > 0 && <ul className="chw-exp-files">
            {files.map(file => <li key={file.id} className="chw-exp-file">
              <span className="chw-exp-file-ic" aria-hidden="true">
                <Icon name={file.kind === 'invoice' ? 'finance' : 'template'} size={14} />
              </span>
              <span className="chw-exp-file-meta">
                <span className="chw-exp-file-name" title={file.name}>{file.name}</span>
                {file.size > 0 && <span className="chw-exp-file-size">{formatBytes(file.size)}</span>}
              </span>
              <select
                aria-label={`${file.name} 文件类型`}
                value={file.kind}
                onChange={event => setFiles(prev => prev.map(item => item.id === file.id ? { ...item, kind: event.target.value } : item))}
              >
                <option value="invoice">发票</option>
                <option value="supporting">附件</option>
              </select>
              <button
                className="chw-btn chw-btn-ghost chw-btn-sm"
                onClick={() => setFiles(prev => prev.filter(item => item.id !== file.id))}
              >移除</button>
            </li>)}
          </ul>}

          <div className="chw-exp-actions">
            <button
              className="chw-btn"
              data-busy={recognizing || undefined}
              disabled={!invoiceFile || recognizing || !configured}
              onClick={recognize}
            >
              <Icon name={recognizing ? 'refresh' : 'finance'} size={14} />
              <span>{recognizing ? '识别中…' : '识别票面'}</span>
            </button>
            <button
              className="chw-btn chw-btn-ghost"
              data-busy={checkingDup || undefined}
              disabled={!canRecheck}
              onClick={recheckDedup}
            >
              <Icon name="refresh" size={13} />
              <span>{checkingDup ? '查重中…' : '重新查重'}</span>
            </button>
            {confidence !== null && <span className="chw-exp-confidence">
              <Icon name="check" size={12} />
              <span>识别置信度 {Math.round(confidence * 100)}%</span>
            </span>}
          </div>

          {duplicate && <div className="chw-exp-dedup" data-status={duplicate.status} role="status">
            <div className="chw-exp-dedup-head">
              <Icon name={duplicate.status === 'clear' ? 'check' : 'alert'} size={14} />
              <span>
                {duplicate.status === 'clear' && '查重通过：未发现重复报销记录'}
                {duplicate.status === 'duplicate' && `检测到重复发票号码（记录 ${duplicate.match?.recordId || ''}）`}
                {duplicate.status === 'possible_duplicate' && `发现 ${duplicate.matches?.length || 1} 条相似报销记录，请人工核对`}
                {duplicate.status === 'unknown' && (duplicate.message || '暂无法完成自动查重，提交时将再次校验。')}
              </span>
            </div>
            {duplicate.status === 'duplicate' && <div className="chw-exp-note">为避免重复报销，已禁止提交。请核对飞书记录后再决定是否继续。</div>}
            {duplicate.status === 'possible_duplicate' && <>
              <ul className="chw-exp-dedup-list">
                {(duplicate.matches || []).map((item, idx) => <li key={item.recordId || idx}>
                  {item.recordId} · ¥{item.amount} · {item.content || '无内容描述'}
                </li>)}
              </ul>
              <label className="chw-exp-confirm">
                <input
                  type="checkbox"
                  checked={confirmPossible}
                  onChange={event => setConfirmPossible(event.target.checked)}
                />
                <span>我已核对非重复，继续提交</span>
              </label>
            </>}
          </div>}

          {warnings.length > 0 && <div className="chw-exp-warn" role="status">
            <Icon name="alert" size={15} />
            <span>{warnings.join('；')}</span>
          </div>}
        </div>
      </section>

      <section className="chw-exp-card" aria-labelledby="chw-exp-step-2">
        <div className="chw-exp-card-head">
          <div className="chw-exp-card-title">
            <span className="chw-num">02</span>
            <h2 id="chw-exp-step-2">票面与报销信息</h2>
          </div>
          <span className="chw-exp-card-meta">核对后提交</span>
        </div>

        <div className="chw-exp-card-body">
          <div className="chw-exp-grid">
            <label className="chw-exp-field" data-wide="1">
              <span>所属项目<em className="chw-exp-req" aria-hidden="true">*</em></span>
              <select value={projectId} onChange={event => setProjectId(event.target.value)}>
                <option value="">请选择项目</option>
                {projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
              </select>
            </label>
            <label className="chw-exp-field">
              <span>发票号码</span>
              <input value={invoice.invoiceNo} onChange={event => update('invoiceNo', event.target.value)} placeholder="自动识别或手动输入" />
            </label>
            <label className="chw-exp-field">
              <span>开票日期</span>
              <input value={invoice.issueDate} onChange={event => update('issueDate', event.target.value)} placeholder="YYYY-MM-DD" />
            </label>
            <label className="chw-exp-field">
              <span>销售方</span>
              <input value={invoice.sellerName} onChange={event => update('sellerName', event.target.value)} placeholder="开票单位名称" />
            </label>
            <label className="chw-exp-field">
              <span>价税合计<em className="chw-exp-req" aria-hidden="true">*</em></span>
              <input
                value={invoice.totalAmount ?? ''}
                onChange={event => update('totalAmount', event.target.value)}
                inputMode="decimal"
                placeholder="0.00"
              />
            </label>
            <label className="chw-exp-field" data-wide="1">
              <span>报销内容</span>
              <input
                value={invoice.content || ''}
                onChange={event => update('content', event.target.value)}
                placeholder="留空则按「品名（销售方/金额）」自动生成"
              />
            </label>
          </div>

          <div className="chw-exp-actions">
            <button
              className="chw-btn"
              data-busy={submitting || undefined}
              disabled={!canSubmit}
              onClick={submit}
            >
              <Icon name={submitting ? 'refresh' : 'check'} size={14} />
              <span>{submitting ? '提交中…' : '提交报销'}</span>
            </button>
            <span className="chw-exp-note">提交后由财务管理员审核，本操作不代表已批准或已付款。</span>
          </div>

          {error && <div className="chw-exp-err" role="alert">
            <Icon name="alert" size={15} />
            <span>{error}</span>
          </div>}

          {result && <div className="chw-exp-receipt" role="status">
            <div className="chw-exp-receipt-head">
              <span className="chw-exp-receipt-title">
                <Icon name="check" size={15} />
                <span>报销已提交</span>
              </span>
              <button className="chw-btn chw-btn-ghost chw-btn-sm" onClick={resetForNext}>继续报销下一张</button>
            </div>
            <div className="chw-exp-receipt-body">
              已提交报销记录 {result.recordId}，金额 {result.amount}。
              {result.attachments?.failed?.length > 0 && ` 有 ${result.attachments.failed.length} 个附件未上传成功，请稍后重试。`}
              {result.notified ? ' 小云通知已排队。' : ` 通知未送出：${result.notifyError || '未知原因'}。`}
            </div>
            <div className="chw-exp-receipt-meta">
              <span>附件已上传 {result.attachments?.uploaded ?? 0} 个</span>
              {result.receiptId && <span>· 通知回执 {result.receiptId}</span>}
            </div>
          </div>}
        </div>
      </section>
    </div>
  </div>
}
