import type { SVGProps } from 'react'

type IconProps = SVGProps<SVGSVGElement>

const baseStroke = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.9,
  strokeLinecap: 'square' as const,
  strokeLinejoin: 'miter' as const,
  'aria-hidden': true as const,
}

export function HashIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" {...baseStroke} {...props}>
      <line x1="4" y1="9" x2="20" y2="9" />
      <line x1="4" y1="15" x2="20" y2="15" />
      <line x1="10" y1="3" x2="8" y2="21" />
      <line x1="16" y1="3" x2="14" y2="21" />
    </svg>
  )
}

export function PlusIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" {...baseStroke} strokeWidth={2.1} {...props}>
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  )
}

export function InviteCodeIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" {...baseStroke} {...props}>
      <path d="M3 6h18v4a2 2 0 0 0 0 4v4H3v-4a2 2 0 0 0 0-4V6z" />
      <line x1="9" y1="9" x2="9" y2="15" />
      <line x1="13" y1="10" x2="17" y2="10" />
      <line x1="13" y1="14" x2="17" y2="14" />
    </svg>
  )
}

export function ChevronDownIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" {...baseStroke} {...props}>
      <polyline points="6 9 12 15 18 9" />
    </svg>
  )
}

export function EditIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" {...baseStroke} {...props}>
      <path d="M11 4H4v16h16v-7" />
      <path d="M18.5 2.5L21.5 5.5 12 15l-4 1 1-4 9.5-9.5z" />
    </svg>
  )
}

export function TrashIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" {...baseStroke} {...props}>
      <line x1="3" y1="6" x2="21" y2="6" />
      <path d="M19 6l-1 14H6L5 6" />
      <line x1="10" y1="10.5" x2="10" y2="16.5" />
      <line x1="14" y1="10.5" x2="14" y2="16.5" />
      <path d="M9 6V3h6v3" />
    </svg>
  )
}

export function UserPlusIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" {...baseStroke} {...props}>
      <path d="M15 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="8" cy="7" r="3.5" />
      <line x1="19.5" y1="8" x2="19.5" y2="14" />
      <line x1="22.5" y1="11" x2="16.5" y2="11" />
    </svg>
  )
}

export function UsersIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" {...baseStroke} {...props}>
      <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="8.5" cy="7" r="3.5" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.8" />
      <path d="M16 3.5a3.5 3.5 0 0 1 0 7" />
    </svg>
  )
}

export function LogOutIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" {...baseStroke} {...props}>
      <path d="M9 21H4V3h5" />
      <polyline points="16 17 21 12 16 7" />
      <line x1="20" y1="12" x2="9" y2="12" />
    </svg>
  )
}

export function CopyIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" {...baseStroke} {...props}>
      <rect x="9" y="9" width="12" height="12" />
      <path d="M5 15H3V3h12v2" />
    </svg>
  )
}

export function CheckIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" {...baseStroke} strokeWidth={2.2} {...props}>
      <polyline points="20 6 9 17 4 12" />
    </svg>
  )
}

export function CloseIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" {...baseStroke} {...props}>
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  )
}

export function SettingsIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" {...baseStroke} {...props}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06-2.83 2.83-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21h-4v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06-2.83-2.83.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3v-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06 2.83-2.83.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3h4v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06 2.83 2.83-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21v4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  )
}

export function SunIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" {...baseStroke} {...props}>
      <circle cx="12" cy="12" r="4" />
      <line x1="12" y1="2" x2="12" y2="5" />
      <line x1="12" y1="19" x2="12" y2="22" />
      <line x1="4.93" y1="4.93" x2="7.05" y2="7.05" />
      <line x1="16.95" y1="16.95" x2="19.07" y2="19.07" />
      <line x1="2" y1="12" x2="5" y2="12" />
      <line x1="19" y1="12" x2="22" y2="12" />
      <line x1="4.93" y1="19.07" x2="7.05" y2="16.95" />
      <line x1="16.95" y1="7.05" x2="19.07" y2="4.93" />
    </svg>
  )
}

export function MoonIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" {...baseStroke} {...props}>
      <path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11z" />
    </svg>
  )
}

export function MenuIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" {...baseStroke} {...props}>
      <line x1="3" y1="6" x2="21" y2="6" />
      <line x1="3" y1="12" x2="21" y2="12" />
      <line x1="3" y1="18" x2="21" y2="18" />
    </svg>
  )
}

export function PanelLeftIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" {...baseStroke} {...props}>
      <rect x="3" y="4" width="18" height="16" />
      <line x1="9" y1="4" x2="9" y2="20" />
    </svg>
  )
}

export function EyeIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" {...baseStroke} {...props}>
      <path d="M2 12s3.8-6 10-6 10 6 10 6-3.8 6-10 6-10-6-10-6z" />
      <circle cx="12" cy="12" r="2.6" />
    </svg>
  )
}

export function EyeOffIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" {...baseStroke} {...props}>
      <path d="M3 3l18 18" />
      <path d="M10.6 6.2A10.7 10.7 0 0 1 12 6c6.2 0 10 6 10 6a17.4 17.4 0 0 1-3.3 3.9" />
      <path d="M6.5 6.5A17 17 0 0 0 2 12s3.8 6 10 6c1.5 0 2.9-.3 4.1-.8" />
    </svg>
  )
}

export function AlertCircleIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" {...baseStroke} {...props}>
      <circle cx="12" cy="12" r="9.5" />
      <line x1="12" y1="8" x2="12" y2="13" />
      <line x1="12" y1="16.2" x2="12.01" y2="16.2" />
    </svg>
  )
}

export function RefreshIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" {...baseStroke} {...props}>
      <polyline points="21 4 21 10 15 10" />
      <path d="M19.5 14a8 8 0 1 1-2.1-8.2L21 10" />
    </svg>
  )
}

export function SendIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" {...baseStroke} {...props}>
      <polygon points="3 11 21 3 13 21 11 13 3 11" />
    </svg>
  )
}

export function ReplyIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" {...baseStroke} {...props}>
      <polyline points="9 14 4 9 9 4" />
      <path d="M20 20v-7a4 4 0 0 0-4-4H4" />
    </svg>
  )
}

export function SmileIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" {...baseStroke} {...props}>
      <circle cx="12" cy="12" r="9.5" />
      <path d="M8.5 14.5a4.5 4.5 0 0 0 7 0" />
      <line x1="9" y1="9.5" x2="9.01" y2="9.5" strokeWidth={2.4} />
      <line x1="15" y1="9.5" x2="15.01" y2="9.5" strokeWidth={2.4} />
    </svg>
  )
}

export function SearchIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" {...baseStroke} {...props}>
      <circle cx="11" cy="11" r="7" />
      <line x1="16.5" y1="16.5" x2="21" y2="21" />
    </svg>
  )
}

export function MessageCircleIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" {...baseStroke} {...props}>
      <path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8A8.5 8.5 0 1 1 21 11.5Z" />
    </svg>
  )
}

export function ImagePlusIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" {...baseStroke} {...props}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="8.5" cy="9.5" r="1.5" />
      <path d="M21 15l-5-5L5 20" />
    </svg>
  )
}

export function DownloadIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" {...baseStroke} {...props}>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  )
}

export function ChevronLeftIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" {...baseStroke} {...props}>
      <polyline points="15 18 9 12 15 6" />
    </svg>
  )
}

export function ChevronRightIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" {...baseStroke} {...props}>
      <polyline points="9 18 15 12 9 6" />
    </svg>
  )
}

export function MoreHorizontalIcon(props: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="currentColor"
      aria-hidden="true"
      {...props}
    >
      <circle cx="5.5" cy="12" r="1.8" />
      <circle cx="12" cy="12" r="1.8" />
      <circle cx="18.5" cy="12" r="1.8" />
    </svg>
  )
}

export function MoreVerticalIcon(props: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="currentColor"
      aria-hidden="true"
      {...props}
    >
      <circle cx="12" cy="5.5" r="1.8" />
      <circle cx="12" cy="12" r="1.8" />
      <circle cx="12" cy="18.5" r="1.8" />
    </svg>
  )
}

export function Volume2Icon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" {...baseStroke} {...props}>
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
      <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
      <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
    </svg>
  )
}

export function MicIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" {...baseStroke} {...props}>
      <rect x="9" y="2" width="6" height="11" rx="3" />
      <path d="M5 10v2a7 7 0 0 0 14 0v-2" />
      <line x1="12" y1="19" x2="12" y2="22" />
      <line x1="8" y1="22" x2="16" y2="22" />
    </svg>
  )
}

export function MicOffIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" {...baseStroke} {...props}>
      <line x1="2" y1="2" x2="22" y2="22" />
      <path d="M18.89 13.23A7.12 7.12 0 0 0 19 12v-2" />
      <path d="M5 10v2a7 7 0 0 0 12 5" />
      <path d="M15 9.34V5a3 3 0 0 0-5.68-1.33" />
      <path d="M9 9v3a3 3 0 0 0 5.12 2.12" />
      <line x1="12" y1="19" x2="12" y2="22" />
    </svg>
  )
}

export function HeadphonesIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" {...baseStroke} {...props}>
      <path d="M3 18v-6a9 9 0 0 1 18 0v6" />
      <path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z" />
    </svg>
  )
}

export function HeadphoneOffIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" {...baseStroke} {...props}>
      <line x1="2" y1="2" x2="22" y2="22" />
      <path d="M21 14v-2a9 9 0 0 0-9-9c-1.85 0-3.57.56-5 1.51" />
      <path d="M3 12v7a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3" />
      <path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3" />
    </svg>
  )
}

export function PhoneOffIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" {...baseStroke} {...props}>
      <path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-3.33-2.67m-2.67-3.34a19.79 19.79 0 0 1-3.07-8.63A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91" />
      <line x1="22" y1="2" x2="2" y2="22" />
    </svg>
  )
}

export function SlidersIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" {...baseStroke} {...props}>
      <line x1="4" y1="21" x2="4" y2="14" />
      <line x1="4" y1="10" x2="4" y2="3" />
      <line x1="12" y1="21" x2="12" y2="12" />
      <line x1="12" y1="8" x2="12" y2="3" />
      <line x1="20" y1="21" x2="20" y2="16" />
      <line x1="20" y1="12" x2="20" y2="3" />
      <line x1="1" y1="14" x2="7" y2="14" />
      <line x1="9" y1="8" x2="15" y2="8" />
      <line x1="17" y1="16" x2="23" y2="16" />
    </svg>
  )
}
