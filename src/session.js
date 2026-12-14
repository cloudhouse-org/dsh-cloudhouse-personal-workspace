import { tasks } from './catalog.js'

const emptyTemplates = new Set(tasks.map(task => task.prompt))
export class LaunchError extends Error {}

// The host UI owns retention, cancellation and final navigation. Its blank session
// can already hold a draft, even when the user came here from an unrelated chat.
function workspaceFor(workspaces, sessions) {
  if (workspaces.phase !== 'ready' || sessions.phase !== 'ready')
    throw new LaunchError('工作区正在加载，请稍后再试。')
  const current = sessions.current ?? Object.values(sessions.byId)
    .find(row => row.retainedBy?.mainView > 0)?.id
  const selected = workspaces.items.find(item => item.sessionIds.includes(current))
  if (selected) return selected.workspaceId

  let recent
  let last = -Infinity
  for (const item of workspaces.items) {
    let time = -Infinity
    for (const id of item.sessionIds) time = Math.max(time, sessions.byId[id]?.updatedAt ?? -Infinity)
    if (time === -Infinity) time = Date.parse(item.createdAt) || 0
    if (time > last) {
      last = time
      recent = item.workspaceId
    }
  }
  if (recent === undefined) throw new LaunchError('请先在 DSH 添加一个工作区，再打开任务。')
  return recent
}

const conflict = Symbol('existing draft')

export async function openTask(ctx, task, decision) {
  if (!tasks.includes(task)) throw new LaunchError('找不到这个任务，请重新选择。')
  const sessions = ctx.get('sessions')
  const input = ctx.get('conversation').input
  const workspace = workspaceFor(ctx.get('workspaces').list.getSnapshot(), sessions.list.getSnapshot())
  let pending
  try {
    await ctx.uiWorkspace.openWorkspace(workspace, id => {
      const binding = sessions.binding(id)
      if (!binding) throw new LaunchError('无法连接会话，请重试。')
      const composer = input.for(binding.ctx)
      const state = composer.state.getSnapshot()
      if (state.phase !== 'plain') throw new LaunchError('会话正在处理其他输入，请稍后再试。')
      if (decision && decision.id !== id) throw new LaunchError('目标会话已切换，请重新选择任务。')
      if (decision?.action === 'resume') return
      const prefix = state.draft ? state.draft + '\n\n' : ''
      const hasAttachments = state.attachmentIds.length > 0
      const hasReferences = Boolean(state.occurrences?.length)
      const hasProtectedDraft = hasAttachments || hasReferences || (state.draft !== '' && !emptyTemplates.has(state.draft))
      if (state.draft === task.prompt) return

      // Consent only applies to the same draft revision. Never put its contents
      // in the page, logs, clipboard or browser storage.
      if (hasProtectedDraft || decision) {
        const canAppend = typeof input.requestDraftInitialization === 'function' || !hasReferences
        const attachments = JSON.stringify(state.attachmentIds)
        if (!decision || decision.rev !== state.draftRev || decision.attachments !== attachments ||
            decision.taskId !== task.id) {
          const otherCommand = state.draft.split(/\s+/)
            .some(word => /^\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(word) && word !== '/' + task.skill)
          pending = { id, rev: state.draftRev, attachments, taskId: task.id, canAppend, otherCommand }
          throw conflict
        }
        if (decision.action !== 'append' || !canAppend) throw new LaunchError('请先处理已有草稿。')
      }
      if (typeof input.requestDraftInitialization === 'function') {
        let result = input.requestDraftInitialization(binding, hasProtectedDraft
          ? { prompt: task.prompt, whenDraftExists: 'append' }
          : { prompt: task.prompt, clearPreviousDraft: true })
        // 0.2.1 knows only keep/clear. Never flatten structured references.
        if (result === 'preserved' && hasProtectedDraft && !hasReferences) {
          result = input.requestDraftInitialization(binding, {
            prompt: prefix + task.prompt, clearPreviousDraft: true,
          })
        }
        if (result === 'preserved' && hasReferences)
          throw new LaunchError('当前 DSH 版本无法保留引用并追加模板，请复制模板到原稿。')
        if (result !== 'applied') throw new LaunchError('未能填入模板，请稍后重试。')
      } else {
        // Earlier Web releases expose only the session-scoped draft setter.
        composer.setDraft((hasProtectedDraft ? prefix : '') + task.prompt)
      }
    })
  } catch (error) {
    if (error === conflict) return pending
    throw error
  }
}
