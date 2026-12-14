import React from 'react'
import logo from './assets/cloudhouse.svg'

const paths = {
  home: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  finance: 'M4 3h16v18l-3-2-2.5 2-2.5-2-2.5 2L7 19l-3 2zM8 7h8M8 11h8M8 15h4',
  attendance: 'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM7 3v4M17 3v4M3 10h18',
  wiki: 'm12 3 10 5-10 5L2 8zm-10 9 10 5 10-5M2 16l10 5 10-5',
  development: 'm6.5 6.5-5 5.5 5 5.5M17.5 6.5l5 5.5-5 5.5M14 4l-4 16',
  arrow: 'M5 19 19 5M6 5h13v13',
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5',
  close: 'M5 5l14 14M19 5 5 19',
}

export function Icon({ name, size = 18 }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.65" strokeLinejoin="round" strokeLinecap="round">
    <path d={paths[name]} />
  </svg>
}

export function SidebarIcon({ size = 18 }) {
  return <img src={logo} width={size} height={size} alt="" draggable={false} aria-hidden="true" />
}
