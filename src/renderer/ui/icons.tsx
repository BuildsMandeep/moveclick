// Inline icons (no icon font: the CSP only allows our own files, and these are tiny).

import type { SVGProps } from 'react'

const base = (p: SVGProps<SVGSVGElement>) => ({
  viewBox: '0 0 20 20',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.6,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
  ...p,
  className: `size-[18px] shrink-0 ${p.className ?? ''}`
})

/** The MoveClick mark: a pointer arrow. */
export function PointerMark(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(p)} viewBox="0 0 20 20" stroke="none">
      <path d="M4.2 2.6 15.6 9.4c.6.4.5 1.3-.2 1.5l-4.6 1.2-2.4 4.4c-.3.6-1.2.5-1.4-.1L3 3.6c-.2-.7.6-1.3 1.2-1z" fill="currentColor" />
    </svg>
  )
}

export function HomeIcon(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(p)}>
      <path d="M3.5 9 10 3.5 16.5 9v7a.5.5 0 0 1-.5.5h-3.5v-4.5h-5v4.5H4a.5.5 0 0 1-.5-.5z" />
    </svg>
  )
}

export function HistoryIcon(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(p)}>
      <path d="M3.5 10a6.5 6.5 0 1 0 1.9-4.6" />
      <path d="M3.5 3.5v3h3" />
      <path d="M10 6.5V10l2.5 1.5" />
    </svg>
  )
}

export function SettingsIcon(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(p)}>
      <path d="M4 5.5h7M15 5.5h1M4 10h2M10 10h6M4 14.5h7M15 14.5h1" />
      <circle cx="13" cy="5.5" r="1.8" />
      <circle cx="8" cy="10" r="1.8" />
      <circle cx="13" cy="14.5" r="1.8" />
    </svg>
  )
}

export function PauseIcon(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(p)}>
      <path d="M7.5 5v10M12.5 5v10" strokeWidth={2} />
    </svg>
  )
}

export function PlayIcon(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(p)} stroke="none">
      <path d="M6.5 4.6v10.8c0 .5.6.8 1 .5l8-5.4a.6.6 0 0 0 0-1l-8-5.4c-.4-.3-1 0-1 .5z" fill="currentColor" />
    </svg>
  )
}

export function StopIcon(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(p)} stroke="none">
      <rect x="5" y="5" width="10" height="10" rx="2" fill="currentColor" />
    </svg>
  )
}

export function CheckIcon(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(p)}>
      <path d="m4.5 10.5 3.5 3.5 7.5-8" strokeWidth={2} />
    </svg>
  )
}

export function CloseIcon(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(p)}>
      <path d="m5.5 5.5 9 9M14.5 5.5l-9 9" />
    </svg>
  )
}

export function ArrowUpIcon(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(p)}>
      <path d="M10 16V4.5M5 9.5l5-5 5 5" strokeWidth={2} />
    </svg>
  )
}

export function RetryIcon(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(p)}>
      <path d="M16 10a6 6 0 1 1-1.8-4.3" />
      <path d="M16 3.5v3h-3" />
    </svg>
  )
}

export function TrashIcon(p: SVGProps<SVGSVGElement>) {
  return (
    <svg {...base(p)}>
      <path d="M4 6h12M8 6V4.5h4V6M5.5 6l.7 9.5a1 1 0 0 0 1 .9h5.6a1 1 0 0 0 1-.9l.7-9.5" />
    </svg>
  )
}
