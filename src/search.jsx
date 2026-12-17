import React, { useEffect, useRef } from 'react'
import { Icon } from './icons.jsx'

export function Search({ value, update, onKeyAction, count, label = '搜索任务', placeholder = '搜索任务、关键词或指令' }) {
  const field = useRef(null)
  useEffect(() => {
    function handle(event) {
      const isSlash = event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey
      const isCmdK = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k'
      if ((!isSlash && !isCmdK) || event.defaultPrevented || event.isComposing) return
      if (event.target.closest?.('dialog,select') || (isSlash && event.target.closest?.('input,textarea,[contenteditable]'))) return
      if (!field.current?.getClientRects().length) return
      event.preventDefault()
      field.current.focus()
      field.current.select()
    }
    document.addEventListener('keydown', handle)
    return () => document.removeEventListener('keydown', handle)
  }, [])

  return <div className="chw-search" role="search">
    <Icon name="search" size={15} />
    <input
      aria-label={label}
      ref={field}
      value={value}
      placeholder={placeholder}
      autoComplete="off"
      onChange={e => update(e.target.value)}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Escape') {
          e.stopPropagation()
          update('')
          field.current?.blur()
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter') {
          onKeyAction?.(e)
        }
      }}
    />
    {value ? <div className="chw-search-end">
      <span className="chw-search-count" aria-live="polite">{count}</span>
      <button className="chw-search-clear" aria-label="清空搜索" onClick={() => { update(''); field.current?.focus() }}>
        <Icon name="close" size={13} />
      </button>
    </div> : <kbd className="chw-kbd" aria-hidden="true">/</kbd>}
  </div>
}
