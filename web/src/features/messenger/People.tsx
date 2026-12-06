import type { ReactNode } from 'react'
import { Checkbox } from '../../shared/ui/Checkbox'
import { Search, X } from '../../shared/ui/icons'
import { Avatar } from './Avatar'
import { formatPhone } from './format'

/** Поле поиска мессенджера: лупа слева, очистка справа; на всю ширину колонки. */
export function SearchField({
  value, onChange, placeholder, label, autoFocus = false, clearLabel,
}: { value: string; onChange: (value: string) => void; placeholder: string; label: string; autoFocus?: boolean; clearLabel?: string }) {
  return (
    <div className="relative min-w-0 flex-1">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-[18px] -translate-y-1/2 text-muted" aria-hidden="true" />
      <input
        type="text"
        autoComplete="off"
        autoFocus={autoFocus}
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(e) => { onChange(e.target.value) }}
        className={`h-9 w-full rounded-control border border-line bg-surface pl-9 ${value && clearLabel ? 'pr-8' : 'pr-3'} text-sm text-ink outline-brand-500 transition-colors placeholder:text-muted hover:border-slate-300 focus:border-brand-500 dark:hover:border-slate-500`}
      />
      {value && clearLabel ? (
        <button type="button" aria-label={clearLabel} onClick={() => { onChange('') }} className="absolute right-1.5 top-1/2 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-ink">
          <X className="size-3.5" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  )
}

/** Строка человека: значок, имя и под ним телефон меньшим шрифтом. selected - выбор галочкой (для групп). */
export function PersonRow({
  name, phone, onClick, selected, disabled, right, as = 'button',
}: { name: string; phone?: string; onClick?: () => void; selected?: boolean; disabled?: boolean; right?: ReactNode; as?: 'button' | 'div' }) {
  const body = (
    <>
      <Avatar kind="direct" size="sm" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm text-ink">{name}</span>
        {phone ? <span className="block truncate text-xs text-muted">{formatPhone(phone)}</span> : null}
      </span>
      {right}
    </>
  )
  const cls = 'flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left transition-colors'
  if (selected !== undefined) {
    return (
      <Checkbox
        variant="check"
        checked={selected}
        disabled={disabled}
        onChange={() => { onClick?.() }}
        className={`${cls} hover:bg-surface-2 ${selected ? 'bg-brand-50/70 dark:bg-brand-900/30' : ''}`}
        label={<span className="flex min-w-0 flex-1 items-center gap-3">{body}</span>}
      />
    )
  }
  if (as === 'div') return <div className={cls}>{body}</div>
  return (
    <button type="button" disabled={disabled} onClick={onClick} className={`${cls} hover:bg-surface-2 disabled:opacity-60`}>
      {body}
    </button>
  )
}
