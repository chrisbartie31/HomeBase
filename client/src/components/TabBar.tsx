export type Tab = 'shopping' | 'reminders' | 'family'

const tabs: { id: Tab; icon: string; label: string }[] = [
  { id: 'shopping', icon: '🛒', label: 'Shopping' },
  { id: 'reminders', icon: '⏰', label: 'Reminders' },
  { id: 'family', icon: '🏠', label: 'Family' },
]

export function TabBar({ current, onChange }: { current: Tab; onChange: (tab: Tab) => void }) {
  return (
    <nav className="tabs">
      {tabs.map((tab) => (
        <button key={tab.id} aria-current={current === tab.id ? 'page' : undefined} onClick={() => onChange(tab.id)}>
          <span aria-hidden="true">{tab.icon}</span>
          {tab.label}
        </button>
      ))}
    </nav>
  )
}
