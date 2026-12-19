import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from './icons.jsx'
import { request } from './project-api.js'

const css = `
.chw-exp { display:flex; flex-direction:column; gap:16px; padding:20px 24px; max-width:920px; }
.chw-exp-head h1 { margin:0 0 4px; font-size:20px; }
.chw-exp-head p { margin:0; opacity:.72; font-size:13px; }
.chw-exp-card { border:1px solid var(--chw-line,#e3e3e3); border-radius:10px; padding:16px; background:var(--chw-card,#fff); }
.chw-exp-drop { border:1.5px dashed var(--chw-line,#cfcfcf); border-radius:10px; padding:26px; text-align:center; cursor:pointer; }
.chw-exp-drop[data-drag="1"] { border-color:#f5c518; background:rgba(245,197,24,.08); }
.chw-exp-files { list-style:none; margin:12px 0 0; padding:0; display:flex; flex-direction:column; gap:8px; }
.chw-exp-file { display:flex; align-items:center; gap:10px; padding:8px 10px; border:1px solid var(--chw-line,#e3e3e3); border-radius:8px; font-size:13px; }
.chw-exp-file-name { flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.chw-exp-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; margin-top:12px; }
.chw-exp-field { display:flex; flex-direction:column; gap:4px; font-size:12px; }
.chw-exp-field span { opacity:.7; }
.chw-exp-field input, .chw-exp-field select { padding:7px 9px; border:1px solid var(--chw-line,#d5d5d5); border-radius:7px; font:inherit; background:transparent; color:inherit; }
.chw-exp-field[data-wide="1"] { grid-column:1 / -1; }
.chw-exp-actions { display:flex; gap:10px; align-items:center; margin-top:14px; }
.chw-exp-btn { padding:8px 16px; border-radius:8px; border:1px solid var(--chw-line,#d5d5d5); background:transparent; color:inherit; font:inherit; cursor:pointer; }
.chw-exp-btn[data-primary="1"] { background:#f5c518; border-color:#f5c518; color:#1a1a1a; font-weight:600; }
.chw-exp-btn:disabled { opacity:.5; cursor:not-allowed; }
.chw-exp-warn { margin-top:10px; padding:9px 11px; border-radius:8px; background:rgba(245,197,24,.14); font-size:12.5px; }
.chw-exp-err { margin-top:10px; padding:9px 11px; border-radius:8px; background:rgba(220,60,60,.12); font-size:12.5px; }
.chw-exp-ok { margin-top:10px; padding:9px 11px; border-radius:8px; background:rgba(60,160,90,.12); font-size:12.5px; }
.chw-exp-note { font-size:12px; opacity:.65; }
`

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

function emptyInvoice() {
  return {
    invoiceNo: '', issueDate: '', sellerName: '', sellerTaxId: '', buyerName: '',
    items: [], amountExclTax: null, taxAmount: null, totalAmount: null, currency: 'CNY', invoiceType: '',
  }
}

export function ExpensesView({ onAccount }) {
  const inputRef = useRef(null)
  const [projects, setProjects] = useState([])
  const [viewerId, setViewerId] = useState('')
  const [configured, setConfigured] = useState(true)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [files, setFiles] = useState([])
  const [dragging, setDragging] = useState(false)
  const [recognizing, setRecognizing] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [invoice, setInvoice] = useState(emptyInvoice)
  const [confidence, setConfidence] = useState(null)
  const [warnings, setWarnings] = useState([])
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
        setProjects(Array.isArray(data.projects) ? data.projects : [])
        setViewerId(data.viewer?.openId || '')
      } catch (err) {
        if (!cancelled) setLoadError(err.message || '无法读取项目列表。')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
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
      // Only the first invoice is recognized; the rest default to supporting material.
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
    try {
      const payload = await request('expenses/recognize', {
        requestId: newRequestId(),
        file: { name: invoiceFile.name, mime: invoiceFile.mime, base64: invoiceFile.base64 },
      })
      setInvoice({ ...emptyInvoice(), ...(payload.invoice || {}) })
      setConfidence(payload.confidence ?? null)
      setWarnings(Array.isArray(payload.warnings) ? payload.warnings : [])
    } catch (err) {
      setError([err.message, err.hint].filter(Boolean).join(' '))
    } finally {
      setRecognizing(false)
    }
  }, [invoiceFile])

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
        files: files.map(file => ({ name: file.name, base64: file.base64, kind: file.kind })),
      })
      setResult(payload)
    } catch (err) {
      setError([err.message, err.hint].filter(Boolean).join(' '))
    } finally {
      setSubmitting(false)
    }
  }, [files, invoice, invoiceFile, projectId, viewerId])

  const update = (key, value) => setInvoice(prev => ({ ...prev, [key]: value }))
  const rawTotal = invoice.totalAmount
  const hasAmount = rawTotal !== null && rawTotal !== undefined && String(rawTotal).trim() !== '' && Number.isFinite(Number(rawTotal))
  const canSubmit = Boolean(invoiceFile && projectId && hasAmount && !submitting)

  if (loading) return <div className="chw-exp"><style>{css}</style><p className="chw-exp-note">正在加载报销环境…</p></div>
  if (loadError) {
    return <div className="chw-exp">
      <style>{css}</style>
      <div className="chw-exp-err">{loadError}</div>
      <div className="chw-exp-actions"><button className="chw-exp-btn" onClick={onAccount}>前往「环境与账号」</button></div>
    </div>
  }

  return <div className="chw-exp">
    <style>{css}</style>
    <header className="chw-exp-head">
      <h1>项目报销</h1>
      <p>上传发票图片或 PDF，识别票面信息后选择所属项目提交到飞书「项目报销」表。</p>
    </header>

    {!configured && <div className="chw-exp-warn">
      尚未配置发票识别服务凭证，发票仍可上传并手动填写，但无法自动识别。
    </div>}

    <section className="chw-exp-card">
      <div
        className="chw-exp-drop"
        data-drag={dragging ? '1' : undefined}
        onClick={() => inputRef.current?.click()}
        onDragOver={event => { event.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={event => { event.preventDefault(); setDragging(false); addFiles(event.dataTransfer?.files) }}
      >
        <Icon name="projects" size={18} />
        <div>拖入发票图片或 PDF，或点击选择文件</div>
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
          <span className="chw-exp-file-name" title={file.name}>{file.name}</span>
          <select
            value={file.kind}
            onChange={event => setFiles(prev => prev.map(item => item.id === file.id ? { ...item, kind: event.target.value } : item))}
          >
            <option value="invoice">发票</option>
            <option value="supporting">附件</option>
          </select>
          <button className="chw-exp-btn" onClick={() => setFiles(prev => prev.filter(item => item.id !== file.id))}>移除</button>
        </li>)}
      </ul>}

      <div className="chw-exp-actions">
        <button className="chw-exp-btn" data-primary="1" disabled={!invoiceFile || recognizing || !configured} onClick={recognize}>
          {recognizing ? '识别中…' : '识别票面'}
        </button>
        {confidence !== null && <span className="chw-exp-note">识别置信度 {Math.round(confidence * 100)}%</span>}
      </div>
      {warnings.length > 0 && <div className="chw-exp-warn">{warnings.join('；')}</div>}
    </section>

    <section className="chw-exp-card">
      <div className="chw-exp-grid">
        <label className="chw-exp-field" data-wide="1">
          <span>所属项目</span>
          <select value={projectId} onChange={event => setProjectId(event.target.value)}>
            <option value="">请选择项目</option>
            {projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
          </select>
        </label>
        <label className="chw-exp-field">
          <span>发票号码</span>
          <input value={invoice.invoiceNo} onChange={event => update('invoiceNo', event.target.value)} />
        </label>
        <label className="chw-exp-field">
          <span>开票日期</span>
          <input value={invoice.issueDate} onChange={event => update('issueDate', event.target.value)} placeholder="YYYY-MM-DD" />
        </label>
        <label className="chw-exp-field">
          <span>销售方</span>
          <input value={invoice.sellerName} onChange={event => update('sellerName', event.target.value)} />
        </label>
        <label className="chw-exp-field">
          <span>价税合计</span>
          <input
            value={invoice.totalAmount ?? ''}
            onChange={event => update('totalAmount', event.target.value)}
            inputMode="decimal"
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
        <button className="chw-exp-btn" data-primary="1" disabled={!canSubmit} onClick={submit}>
          {submitting ? '提交中…' : '提交报销'}
        </button>
        <span className="chw-exp-note">提交后由财务管理员审核，本操作不代表已批准或已付款。</span>
      </div>

      {error && <div className="chw-exp-err">{error}</div>}
      {result && <div className="chw-exp-ok">
        已提交报销记录 {result.recordId}，金额 {result.amount}。
        {result.attachments?.failed?.length > 0 && ` 有 ${result.attachments.failed.length} 个附件未上传成功，请稍后重试。`}
        {result.notified ? ' 小云通知已排队。' : ` 通知未送出：${result.notifyError || '未知原因'}。`}
      </div>}
    </section>
  </div>
}
