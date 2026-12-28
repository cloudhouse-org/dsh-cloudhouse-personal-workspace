import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  clearCloudSession,
  createCloudAuthService,
  readCloudSession,
  saveCloudSession,
} from '../lib/cloud-session.js'
import { recognitionStatus } from '../lib/expense-service.js'

test('cloud session writes 0600, hides token by default, expires cleanly, and integrates with recognitionStatus', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cloudhouse-session-'))
  const file = join(dir, 'session.json')
  const prevSessionFile = process.env.CLOUDHOUSE_SESSION_FILE
  const prevAgentToken = process.env.CLOUDHOUSE_AGENT_TOKEN
  const prevAgentTokenFile = process.env.CLOUDHOUSE_AGENT_TOKEN_FILE
  const prevUserToken = process.env.CLOUDHOUSE_FEISHU_USER_TOKEN
  const prevUserTokenFile = process.env.CLOUDHOUSE_FEISHU_USER_TOKEN_FILE

  try {
    process.env.CLOUDHOUSE_SESSION_FILE = file
    delete process.env.CLOUDHOUSE_AGENT_TOKEN
    delete process.env.CLOUDHOUSE_AGENT_TOKEN_FILE
    delete process.env.CLOUDHOUSE_FEISHU_USER_TOKEN
    delete process.env.CLOUDHOUSE_FEISHU_USER_TOKEN_FILE

    assert.deepEqual(await recognitionStatus(), { configured: false, mode: 'none' })

    const future = new Date(Date.now() + 3600_000).toISOString()
    await saveCloudSession({
      token: 'chp_secret_123',
      expiresAt: future,
      user: { openId: 'ou_1', name: '罗霖' },
    })
    if (process.platform !== 'win32') {
      const info = await stat(file)
      assert.equal(info.mode & 0o077, 0)
    }

    const publicView = await readCloudSession({ includeToken: false })
    assert.equal(publicView.token, undefined)
    assert.equal(publicView.user.name, '罗霖')

    const status = await recognitionStatus()
    assert.equal(status.configured, true)
    assert.equal(status.mode, 'cloud_session')
    assert.equal(status.token, undefined)

    // Expired session is ignored.
    await saveCloudSession({
      token: 'chp_expired',
      expiresAt: new Date(Date.now() - 1000).toISOString(),
      user: { openId: 'ou_1', name: '罗霖' },
    })
    assert.equal(await readCloudSession(), null)
    assert.equal((await recognitionStatus()).configured, false)

    await clearCloudSession()
  } finally {
    if (prevSessionFile === undefined) delete process.env.CLOUDHOUSE_SESSION_FILE; else process.env.CLOUDHOUSE_SESSION_FILE = prevSessionFile
    if (prevAgentToken !== undefined) process.env.CLOUDHOUSE_AGENT_TOKEN = prevAgentToken
    if (prevAgentTokenFile !== undefined) process.env.CLOUDHOUSE_AGENT_TOKEN_FILE = prevAgentTokenFile
    if (prevUserToken !== undefined) process.env.CLOUDHOUSE_FEISHU_USER_TOKEN = prevUserToken
    if (prevUserTokenFile !== undefined) process.env.CLOUDHOUSE_FEISHU_USER_TOKEN_FILE = prevUserTokenFile
    await rm(dir, { recursive: true, force: true })
  }
})

test('createCloudAuthService start/poll never leaks raw token to caller', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cloudhouse-auth-'))
  const file = join(dir, 'session.json')
  const prevSessionFile = process.env.CLOUDHOUSE_SESSION_FILE
  try {
    process.env.CLOUDHOUSE_SESSION_FILE = file
    const service = createCloudAuthService({
      fetchImpl: async url => {
        if (url.endsWith('/auth/plugin/start')) {
          return new Response(JSON.stringify({
            ok: true,
            flowId: 'flow-1234',
            authorizeUrl: 'https://cloudhouse.com.cn/cloudhouse-agent/auth/plugin/entry/flow-1234',
          }), { status: 200 })
        }
        if (url.endsWith('/auth/plugin/poll')) {
          return new Response(JSON.stringify({
            ok: true,
            status: 'done',
            token: 'chp_never_leak',
            expiresAt: new Date(Date.now() + 3600_000).toISOString(),
            user: { openId: 'ou_1', name: '林知夏' },
          }), { status: 200 })
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      },
    })

    const started = await service.act({ action: 'start' })
    assert.equal(started.flowId, 'flow-1234')
    assert.equal(started.url, 'https://cloudhouse.com.cn/cloudhouse-agent/auth/plugin/entry/flow-1234')
    assert.equal(started.qr, undefined)

    const polled = await service.act({ action: 'poll', flowId: 'flow-1234' })
    assert.equal(polled.status, 'done')
    assert.equal(polled.token, undefined)
    assert.equal(polled.user.name, '林知夏')

    const stored = await readCloudSession({ includeToken: true })
    assert.equal(stored.token, 'chp_never_leak')
  } finally {
    if (prevSessionFile === undefined) delete process.env.CLOUDHOUSE_SESSION_FILE; else process.env.CLOUDHOUSE_SESSION_FILE = prevSessionFile
    await rm(dir, { recursive: true, force: true })
  }
})
