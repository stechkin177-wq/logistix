import type { ReactNode } from 'react'
import { Link } from 'react-router'
import type { LucideIcon } from './icons'

/** Ссылка, оформленная как кнопка: действие пустого состояния, ведущее на другой экран. */
export function LinkButton({ to, icon: Icon, variant = 'primary', children }: { to: string; icon?: LucideIcon; variant?: 'primary' | 'secondary'; children: ReactNode }) {
  const look =
    variant === 'primary'
      ? 'bg-brand-600 text-brand-fg shadow-sm hover:bg-brand-solid-hover'
      : 'border border-line bg-surface text-ink shadow-sm hover:bg-surface-2'
  return (
    <Link to={to} className={`inline-flex h-9 items-center max-md:min-h-10 max-md:min-w-10 justify-center gap-1.5 whitespace-nowrap rounded-control px-3.5 text-sm font-medium transition-colors ${look}`}>
      {Icon ? <Icon className="size-4 shrink-0" aria-hidden="true" /> : null}
      {children}
    </Link>
  )
}
