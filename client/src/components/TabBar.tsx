import { ClockIcon, CartIcon, HomeIcon, TempleIcon } from './Icons'

export type Tab = 'shopping' | 'thailand' | 'reminders' | 'family'

const tabs: { id: Tab; Icon: typeof CartIcon; label: string }[] = [
  { id: 'shopping', Icon: CartIcon, label: 'Shopping' },
  { id: 'thailand', Icon: TempleIcon, label: 'Thailand' },
  { id: 'reminders', Icon: ClockIcon, label: 'Reminders' },
  { id: 'family', Icon: HomeIcon, label: 'Family' },
]

export function TabBar({ current, onChange }: { current: Tab; onChange: (tab: Tab) => void }) {
  return (
    <nav className="tabs">
      {tabs.map((tab) => (
        <button key={tab.id} aria-current={current === tab.id ? 'page' : undefined} onClick={() => onChange(tab.id)}>
          <span>
            <tab.Icon />
          </span>
          {tab.label}
        </button>
      ))}
    </nav>
  )
}
