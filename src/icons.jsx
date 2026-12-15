import React from 'react'
import logo from './assets/cloudhouse.svg'

const paths = {
  home: 'M3.75 10.5 12 4l8.25 6.5V19a1.5 1.5 0 0 1-1.5 1.5h-4.25v-5.25a1 1 0 0 0-1-1h-3a1 1 0 0 0-1 1v5.25H5.25a1.5 1.5 0 0 1-1.5-1.5v-8.5Z',
  finance: 'M5 3.75h14v16.5l-2.33-1.55-2.34 1.55L12 18.7l-2.33 1.55-2.34-1.55L5 20.25V3.75ZM8.5 8.5h7M8.5 12h7M8.5 15.5h4',
  attendance: 'M4.75 6.25a1.5 1.5 0 0 1 1.5-1.5h11.5a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5H6.25a1.5 1.5 0 0 1-1.5-1.5v-12ZM8.25 3v3M15.75 3v3M4.75 9.75h14.5M9.5 14l1.75 1.75 3.5-3.5',
  wiki: 'M4.5 6.25c2.6-.9 5.1-.6 7.5 1 2.4-1.6 4.9-1.9 7.5-1v12c-2.6-.9-5.1-.6-7.5 1-2.4-1.6-4.9-1.9-7.5-1v-12ZM12 7.25v12',
  development: 'm7.75 8.25-3.75 3.75 3.75 3.75M16.25 8.25 20 12l-3.75 3.75M13.75 5.25l-3.5 13.5',
  arrow: 'M7 17 17 7M8.5 7H17v8.5',
  search: 'M10.75 17.5a6.75 6.75 0 1 0 0-13.5 6.75 6.75 0 0 0 0 13.5ZM15.75 15.75 20 20',
  close: 'M6.5 6.5 17.5 17.5M17.5 6.5 6.5 17.5',
  copy: 'M9 9.5A1.5 1.5 0 0 1 10.5 8h8A1.5 1.5 0 0 1 20 9.5v9a1.5 1.5 0 0 1-1.5 1.5h-8A1.5 1.5 0 0 1 9 18.5v-9ZM6 15.5h-.5A1.5 1.5 0 0 1 4 14V5.5A1.5 1.5 0 0 1 5.5 4H14a1.5 1.5 0 0 1 1.5 1.5V6',
  check: 'm5.5 12.5 4.25 4.25L18.5 7.5',
  template: 'M6.25 3.75h8.25L18.75 8v12.25a1 1 0 0 1-1 1H6.25a1 1 0 0 1-1-1V4.75a1 1 0 0 1 1-1ZM14 3.75V8.5h4.75M8.5 12h7M8.5 15.5h4.75',
  help: 'M12 20.25a8.25 8.25 0 1 0 0-16.5 8.25 8.25 0 0 0 0 16.5ZM9.75 9.5a2.25 2.25 0 1 1 3.45 1.9c-.72.45-1.2.95-1.2 1.85M12 16.5h.01',
  shield: 'M12 3.75 18.75 6.5v5.1c0 4.25-2.85 7.6-6.75 8.65-3.9-1.05-6.75-4.4-6.75-8.65V6.5L12 3.75Z',
  sliders: 'M4.5 7.5h15M4.5 16.5h15M9 5v5M15 14v5',
  plus: 'M12 5.5v13M5.5 12h13',
  swap: 'M7 7h11l-3-3M17 17H6l3 3',
}

export function Icon({ name, size = 16 }) {
  return <svg className="chw-ic" aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.65" strokeLinejoin="round" strokeLinecap="round">
    <path d={paths[name]} />
  </svg>
}

export function SidebarIcon({ size = 18 }) {
  return <img src={logo} width={size} height={size} alt="" draggable={false} aria-hidden="true" />
}
