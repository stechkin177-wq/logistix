import type { ReactNode } from 'react'

export interface QuickTab {
  key: string
  label: ReactNode
  count?: number
  active: boolean
  onClick: () => void
  /** предупреждение (жёлтым), например «Без перевозчика» */
  warn?: boolean
}

/** Быстрые вкладки над списком: подпись и число; на телефоне ряд листается вбок. */
export function QuickTabs({ label, tabs }: { label: string; tabs: QuickTab[] }) {
  return (
    <div role="toolbar" aria-label={label} className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-0.5 thin-scroll">
      {tabs.map((tab) => (
        <button
          key={tab.key}
          type="button"
          aria-pressed={tab.active}
          onClick={tab.onClick}
          className={`inline-flex h-9 shrink-0 max-md:h-10 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 text-sm transition-colors ${
            tab.active ? 'border-transparent bg-brand-100 font-medium text-brand-800 dark:bg-brand-900 dark:text-brand-100' : `border-line bg-surface hover:border-brand-400 ${tab.warn ? 'text-amber-700 dark:text-amber-300' : 'text-ink'}`
          }`}
        >
          {tab.label}
          {tab.count !== undefined ? ' ' : null}
          {tab.count !== undefined ? <span className={`tabular-nums ${tab.active ? 'opacity-80' : 'text-muted'}`}>{tab.count}</span> : null}
        </button>
      ))}
    </div>
  )
}
