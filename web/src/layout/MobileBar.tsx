import type { ReactNode } from 'react'
import { NavLink } from 'react-router'
import type { LucideIcon } from '../shared/ui/icons'

/** Кнопка нижней полосы телефона: значок, подпись и красный счётчик. */
export function BarTab({ to, end = false, icon: Icon, label, active, count = 0, countLabel }: {
  to: string; end?: boolean; icon?: LucideIcon; label: string; active?: boolean; count?: number; countLabel?: string
}) {
  return (
    <NavLink to={to} end={end}
      className={({ isActive }) => `flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-0.5 text-[11px] ${(active ?? isActive) ? 'font-semibold text-brand-700 dark:text-brand-200' : 'text-muted'}`}>
      <span className="relative">
        {Icon ? <Icon className="size-[22px]" aria-hidden="true" /> : null}
        {count > 0 ? <span title={countLabel} aria-label={countLabel} className="absolute -right-3 -top-1.5 min-w-[18px] rounded-full bg-red-600 px-1 text-center text-[11px] font-semibold leading-[18px] text-white">{count > 99 ? '99+' : count}</span> : null}
      </span>
      <span className="max-w-full truncate">{label}</span>
    </NavLink>
  )
}

export function BottomBar({ label, children }: { label: string; children: ReactNode }) {
  return (
    <nav aria-label={label} className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden">
      {children}
    </nav>
  )
}
