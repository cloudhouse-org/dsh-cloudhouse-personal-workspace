import { readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createAccountService } from './account.js'
import { createNodeWriter } from './node-writes.js'
import { createProjectLoader, ProjectServiceError } from './projects.js'

export const name = 'cloudhouse-workbench'
export const inject = ['skills']
export const PROJECTS_API_PATH = '/api/cloudhouse/projects'

const ACCOUNT_API_PATH = '/api/cloudhouse/account'

function errorStatus(code) {
  if (code === 'invalid_edit') return 400
  if (code === 'conflict' || code === 'busy') return 409
  if (code === 'not_configured') return 401
  if (code === 'invalid_url') return 400
  if (code === 'auth_required') return 401
  if (code === 'permission_denied') return 403
  if (code === 'cli_missing') return 503
  return 502
}

export function registerProjectRoutes(ctx, loader = createProjectLoader()) {
  if (!ctx?.connection?.fetch?.register) return
  const lifetime = new AbortController()
  const pending = new Set()
  const account = createAccountService(loader)
  const writeNode = createNodeWriter(loader)
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => async () => {
      lifetime.abort()
      account.cancel()
      await Promise.allSettled(pending)
    })
  }
  const reply = (data, status = 200) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } })
  async function handle(request, path) {
    const signal = AbortSignal.any([request.signal, lifetime.signal])
    try {
      const { searchParams } = new URL(request.url)
      if (request.method === 'GET') {
        if (path === ACCOUNT_API_PATH) return reply(await account.inspect(signal, searchParams.get('verify') === '1'))
        return reply(await loader.load({ refresh: searchParams.get('refresh') === '1', signal }))
      }
      if (request.method !== 'POST' || request.headers.get('x-cloudhouse-action') !== '1' ||
          !request.headers.get('content-type')?.startsWith('application/json') ||
          request.headers.get('sec-fetch-site') === 'cross-site') {
        return reply({ ok: false, code: 'forbidden', message: '请在工作台中操作。' }, 403)
      }
      const body = await request.json().catch(() => null)
      return reply(path === ACCOUNT_API_PATH ? await account.act(body, signal) : await writeNode(body, signal))
    } catch (error) {
      if (error instanceof ProjectServiceError) {
        return reply({ ok: false, code: error.code, message: error.message, hint: error.hint }, errorStatus(error.code))
      }
      return reply({ ok: false, code: 'internal', message: '无法完成操作，请重新检测连接。' }, 500)
    }
  }
  for (const path of [ACCOUNT_API_PATH, PROJECTS_API_PATH]) {
    ctx.connection.fetch.register({
      path, methods: ['GET', 'POST'], requestBody: 'buffered',
      fetch(request) {
        const task = handle(request, path)
        pending.add(task)
        task.finally(() => pending.delete(task))
        return task
      },
    })
  }
}

// Runtime registration is scoped by Cordis. Project skills still take priority,
// while an older user-level copy does not shadow the version shipped here.
export function apply(ctx) {
  const catalog = JSON.parse(readFileSync(new URL('../dist/skills.json', import.meta.url), 'utf8'))
  const definitions = catalog.map(({ name, description, metadata }) => {
    if (!/^cloudhouse-[a-z0-9-]+$/.test(name)) throw new Error('Invalid CloudHouse skill name')
    const path = fileURLToPath(new URL('../skills/' + name + '/SKILL.md', import.meta.url))
    const content = readFileSync(path, 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim()
    if (!content || content.startsWith('---')) throw new Error('Invalid SKILL.md for ' + name)
    return {
      name, description, content, path, metadata, source: 'bundled',
      resourceBase: { kind: 'directory', path: dirname(path) },
      invocation: { modelInvocable: true, userInvocable: true },
    }
  })
  for (const definition of definitions) ctx.skills.register(definition)

  // Register authenticated Feishu Base project route when host Connection is present.
  const loader = createProjectLoader()
  if (typeof ctx.inject === 'function') {
    ctx.inject(['connection'], connCtx => registerProjectRoutes(connCtx, loader))
  } else if (ctx.connection?.fetch?.register) {
    registerProjectRoutes(ctx, loader)
  }
}
