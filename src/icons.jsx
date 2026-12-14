import React from 'react'
import logo from './assets/cloudhouse.svg'

const paths = {
  home: 'M4 10.5 12 4l8 6.5V20h-5.5v-5.5h-5V20H4z',
  finance: 'M4 3h16v18l-3-2-2.5 2-2.5-2-2.5 2L7 19l-3 2zM8 7h8M8 11h8M8 15h4',
  attendance: 'M5 5h14v15H5zM8 3v4M16 3v4M5 10h14',
  wiki: 'M4 5.5C7 4.5 9.5 4.5 12 6.5c2.5-2 5-2 8-1V19c-3-1-5.5-1-8 1-2.5-2-5-2-8-1zM12 6.5V20',
  development: 'm7 7-4 5 4 5M17 7l4 5-4 5M14 4l-4 16',
  arrow: 'M7 17 17 7M8 7h9v9',
  search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5 20 20',
  close: 'M6 6l12 12M18 6 6 18',
}

export function Icon({ name, size = 16 }) {
  return <svg className="chw-ic" aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.5" strokeLinejoin="miter" strokeLinecap="square">
    <path d={paths[name]} />
  </svg>
}

export function SidebarIcon({ size = 18 }) {
  return <img src={logo} width={size} height={size} alt="" draggable={false} aria-hidden="true" />
}
