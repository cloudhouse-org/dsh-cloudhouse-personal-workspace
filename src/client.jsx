import React from 'react'
import { Workbench } from './workbench.jsx'
import { SidebarIcon } from './icons.jsx'
import { openTask } from './session.js'

const panel = 'cloudhouse-workbench'
export const isPlugin = true
export const inject = ['slots', 'uiWorkspace', 'sessions', 'workspaces', 'conversation', 'theme']

export function apply(ctx) {
  const subscriptions = new Set()
  const theme = {
    read: () => ctx.theme.getTheme().active.colorScheme,
    subscribe(callback) {
      subscriptions.add(callback)
      return () => subscriptions.delete(callback)
    },
  }
  ctx.on('theme/change', () => subscriptions.forEach(notify => notify()))
  const launch = (task, decision) => openTask(ctx, task, decision)
  function Panel() {
    const scheme = React.useSyncExternalStore(theme.subscribe, theme.read)
    return <Workbench scheme={scheme} launch={launch} />
  }
  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register({ name: 'sidebar.panellist', id: panel, order: 6, label: () => '大云屋工作台' }, SidebarIcon))
  ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: panel }, Panel))
}
