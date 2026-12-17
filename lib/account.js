import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { cliEnvironment, projectScopes, resolveLark, userIdentity } from './lark-runtime.js'
import { parseJsonOutput, ProjectServiceError, runLarkCli } from './projects.js'

async function qrImage(bin, url) {
  const cwd = await mkdtemp(join(tmpdir(), 'cloudhouse-qr-'))
  try {
    await runLarkCli(['auth', 'qrcode', url, '--output', 'login.png', '--size', '320'], { bin, cwd, timeout: 7000 })
    return 'data:image/png;base64,' + (await readFile(join(cwd, 'login.png'))).toString('base64')
  } finally {
    await rm(cwd, { recursive: true, force: true }).catch(() => {})
  }
}

function trustedUrl(value) {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password &&
      /(^|\.)(feishu\.cn|larksuite\.com|larkoffice\.com)$/i.test(url.hostname)
  } catch {
    return false
  }
}

// The CLI owns device polling and credential storage. The client only sees the public verification link.
function launch(bin, configuring) {
  const args = configuring ? ['config', 'init', '--new'] : ['auth', 'login', '--scope', projectScopes.join(' '), '--json']
  const child = spawn(bin, args, {
    env: cliEnvironment(), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, timeout: 600_000,
  })
  const flow = { id: randomUUID(), state: 'starting', stop: () => child.kill() }
  const expire = setTimeout(() => {
    if (flow.state === 'starting') child.kill()
  }, 35_000)
  expire.unref()
  function finish(success) {
    clearTimeout(expire)
    flow.state = success ? 'done' : 'failed'
    delete flow.url
    delete flow.qr
  }
  child.once('error', () => finish(false))
  child.once('close', code => finish(code === 0))
  const lines = createInterface({ input: configuring ? child.stderr : child.stdout })
  ;(configuring ? child.stdout : child.stderr).resume()
  lines.on('line', line => {
    if (flow.state !== 'starting') return
    const link = configuring ? line.trim() : parseJsonOutput(line)?.verification_uri_complete
    if (!link || !trustedUrl(link)) return
    clearTimeout(expire)
    flow.state = 'waiting'
    flow.url = link
    qrImage(bin, link).then(image => {
      if (flow.state === 'waiting') flow.qr = image
    }).catch(() => { /* Browser link remains usable when QR generation fails. */ })
  })
  return flow
}

export function createAccountService(loader) {
  let flow
  let starting = false
  async function inspect(signal, verify) {
    const runtime = await resolveLark(verify).catch(() => null)
    if (!runtime) return { ok: true, state: 'missing' }
    const cli = { source: runtime.source, version: runtime.version }
    let status
    try {
      const args = ['auth', 'status', '--json']
      if (verify) args.push('--verify')
      status = parseJsonOutput((await runLarkCli(args, { bin: runtime.path, signal })).stdout)
    } catch (err) {
      if (err.code === 'not_configured') return { ok: true, cli, state: 'configure' }
      if (err.code === 'auth_required') return { ok: true, cli, state: 'login' }
      throw err
    }
    const user = userIdentity(status)
    if (!user.available) return { ok: true, cli, state: 'login' }
    const result = { ok: true, cli, state: 'connected', user }
    if (verify) {
      try {
        const data = await loader.load({ refresh: true, signal })
        result.readable = true
        result.fetchedAt = data.fetchedAt
      } catch (err) {
        result.readable = false
        result.hint = err instanceof ProjectServiceError ? err.message : '读取项目失败，请重试。'
      }
    }
    return result
  }
  const publicFlow = () => ({ ok: true, id: flow.id, state: flow.state, url: flow.url, qr: flow.qr })
  function cancel() {
    flow?.stop()
    flow = null
  }
  async function act(body, signal) {
    if (body?.action === 'poll' || body?.action === 'cancel') {
      if (!flow || flow.id !== body.id) throw new ProjectServiceError('expired', '本次授权已结束，请重新检测。')
      if (body.action === 'cancel') {
        cancel()
        return { ok: true, state: 'cancelled' }
      }
      if (flow.state === 'done') loader.clearCache()
      return publicFlow()
    }
    if (!['configure', 'login'].includes(body?.action)) throw new ProjectServiceError('invalid_edit', '未知的授权操作。')
    if (starting || ['starting', 'waiting'].includes(flow?.state)) throw new ProjectServiceError('busy', '另一个授权流程正在进行，请稍后重新检测。')
    starting = true
    try {
      const config = await inspect(signal, false)
      if (!config.cli || (config.state === 'configure') !== (body.action === 'configure')) {
        throw new ProjectServiceError('conflict', '当前配置已变化，请重新检测。')
      }
      const { path } = await resolveLark()
      signal?.throwIfAborted()
      flow = launch(path, body.action === 'configure')
      return publicFlow()
    } finally {
      starting = false
    }
  }
  return { inspect, act, cancel }
}
