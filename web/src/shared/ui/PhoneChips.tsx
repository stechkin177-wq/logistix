import type { ReactNode } from 'react'

export interface Chip { key: string; label: string; count?: number; active: boolean; onClick: () => void }

/** Телефон: ряд кнопок-вкладок над списком, справа значок (фильтры, настройки). */
export function PhoneChips({ label, chips, end }: { label: string; chips: Chip[]; end?: ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <div role="toolbar" aria-label={label} className="flex min-w-0 flex-1 gap-2 overflow-x-auto thin-scroll">
        {chips.map((c) => (
          <button key={c.key} type="button" aria-pressed={c.active} onClick={c.onClick}
            className={`inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 text-sm font-medium ${c.active ? 'border-transparent bg-brand-100 text-brand-800 dark:bg-brand-900 dark:text-brand-100' : 'border-line bg-surface text-ink'}`}>
            {c.label}{c.count !== undefined ? <span className={`tabular-nums ${c.active ? 'opacity-80' : 'text-muted'}`}>{c.count}</span> : null}
          </button>
        ))}
      </div>
      {end}
    </div>
  )
}

/** Круглый значок справа от вкладок. */
export const CHIP_ICON = 'inline-flex size-10 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-ink aria-expanded:border-brand-600 aria-expanded:text-brand-700 dark:aria-expanded:text-brand-200'
