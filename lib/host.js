import { readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createProjectLoader, ProjectServiceError } from './projects.js'

export const name = 'cloudhouse-workbench'
export const inject = ['skills']
export const PROJECTS_API_PATH = '/api/cloudhouse/projects'

function errorStatus(code) {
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
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => async () => {
      lifetime.abort()
      await Promise.allSettled(pending)
    })
  }
  ctx.connection.fetch.register({
    path: PROJECTS_API_PATH,
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: (request) => {
      const task = (async () => {
        const signal = request?.signal
          ? AbortSignal.any([request.signal, lifetime.signal])
          : lifetime.signal
        try {
          const parsed = new URL(request.url)
          const refresh = parsed.searchParams.get('refresh') === '1'
          const url = parsed.searchParams.get('url') || undefined
          const data = await loader.load({ url, refresh, signal })
          return Response.json(data, { headers: { 'cache-control': 'no-store' } })
        } catch (error) {
          if (error instanceof ProjectServiceError) {
            return Response.json(
              { ok: false, code: error.code, message: error.message, hint: error.hint },
              { status: errorStatus(error.code), headers: { 'cache-control': 'no-store' } },
            )
          }
          return Response.json(
            { ok: false, code: 'internal', message: error?.message || '读取项目数据失败', hint: '' },
            { status: 500, headers: { 'cache-control': 'no-store' } },
          )
        }
      })()
      pending.add(task)
      task.finally(() => pending.delete(task))
      return task
    },
  })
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
