import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { ChevronRight, type LucideIcon } from './icons'

export interface LinkRow { key: string; icon: LucideIcon; label: string; sub?: ReactNode; end?: ReactNode; to?: string; onClick?: () => void }

/** Телефон: список строк «значок, название, подпись, стрелка» - разделы карточки или страницы. */
export function LinkRows({ rows, label }: { rows: LinkRow[]; label?: string }) {
  if (rows.length === 0) return null
  return (
    <ul aria-label={label} className="overflow-hidden rounded-card border border-line bg-surface shadow-card">
      {rows.map(({ icon: Icon, ...r }) => {
        const body = (
          <>
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-surface-2 text-ink"><Icon className="size-[18px]" aria-hidden="true" /></span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-ink">{r.label}</span>
              {r.sub ? <span className="block truncate text-[13px] text-muted">{r.sub}</span> : null}
            </span>
            {r.end}
            <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden="true" />
          </>
        )
        const cls = 'flex w-full items-center gap-3 px-4 py-2.5 text-left active:bg-surface-2'
        return (
          <li key={r.key} className="border-t border-line first:border-t-0">
            {r.to ? <Link to={r.to} className={cls}>{body}</Link> : <button type="button" onClick={r.onClick} className={cls}>{body}</button>}
          </li>
        )
      })}
    </ul>
  )
}
