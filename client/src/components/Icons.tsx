import type { ReactNode } from 'react'

// Decoration only: the button around an icon carries the label.
const Icon = ({ children }: { children: ReactNode }) => (
  <svg
    viewBox="0 0 24 24"
    width="22"
    height="22"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    {children}
  </svg>
)

export const CartIcon = () => (
  <Icon>
    <path d="M3 4h2l2.4 11h10.2l2.4-8H6" />
    <circle cx="9.5" cy="19.5" r="1.3" />
    <circle cx="16.5" cy="19.5" r="1.3" />
  </Icon>
)
export const ClockIcon = () => (
  <Icon>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </Icon>
)
export const HomeIcon = () => (
  <Icon>
    <path d="m3.5 11 8.5-7 8.5 7" />
    <path d="M6 9.5V20h12V9.5M10 20v-5h4v5" />
  </Icon>
)
/** A Thai temple: a spire over two swept roofs. */
export const TempleIcon = () => (
  <Icon>
    <path d="M12 2.5v3" />
    <path d="M12 5.5c-.6 2.6-2.2 4.2-5 5h10c-2.8-.8-4.4-2.4-5-5Z" />
    <path d="M7.5 10.5C6.7 12.8 5.2 14.4 3 15.2h18c-2.2-.8-3.7-2.4-4.5-4.7" />
    <path d="M5.5 15.2V20.5h13V15.2M10 20.5v-2.3a2 2 0 0 1 4 0v2.3" />
  </Icon>
)
export const PencilIcon = () => (
  <Icon>
    <path d="M4 20l1-4L16 5a2.1 2.1 0 0 1 3 3L8 19l-4 1ZM14.5 6.5l3 3" />
  </Icon>
)
export const CloseIcon = () => (
  <Icon>
    <path d="m6.5 6.5 11 11m0-11-11 11" />
  </Icon>
)
export const PlusIcon = () => (
  <Icon>
    <path d="M12 5v14M5 12h14" />
  </Icon>
)
export const CameraIcon = () => (
  <Icon>
    <path d="M4 8h3.5L9 5.5h6L16.5 8H20a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z" />
    <circle cx="12" cy="13.5" r="3.5" />
  </Icon>
)
export const WhatsAppIcon = () => (
  <Icon>
    <path d="m3 21 1.65-3.8a9 9 0 1 1 3.4 2.9L3 21" />
    <path d="M9 10a.5.5 0 0 0 1 0V9a.5.5 0 0 0-1 0v1a5 5 0 0 0 5 5h1a.5.5 0 0 0 0-1h-1a.5.5 0 0 0 0 1" />
  </Icon>
)
