import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { sign } from '../../../shared/format/sum'
import { ArrowLeft, ChevronDown, ChevronRight, type LucideIcon } from '../../../shared/ui/icons'
import { today } from './draft'

const BOX = 'relative flex min-h-12 items-center justify-between gap-3 rounded-control border border-line bg-surface px-3.5 focus-within:border-brand-500 focus-within:outline-2 focus-within:outline-brand-500'
export const digitsOnly = (v: string) => v.replace(/[^\d.,\s]/g, '')

/** Шапка экрана: назад, название, пояснение справа. */
export function Head({ title, note, onBack }: { title: string; note?: ReactNode; onBack?: () => void }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-h-9 items-center gap-1.5">
      {onBack ? <button type="button" aria-label={t('common.back')} title={t('common.back')} onClick={onBack} className="-ml-2 grid size-10 place-items-center rounded-control text-muted hover:text-ink"><ArrowLeft className="size-5" aria-hidden="true" /></button> : null}
      <h1 className="min-w-0 flex-1 truncate text-lg font-semibold">{title}</h1>
      {note ? <span className="shrink-0 text-sm text-muted">{note}</span> : null}
    </div>
  )
}

/** Поле одной строкой: подпись слева, значение справа. */
export function InputRow({ label, value, onChange, mode, big, invalid }: { label: string; value: string; onChange: (v: string) => void; mode?: 'decimal' | 'numeric'; big?: boolean; invalid?: boolean }) {
  return (
    <label className={`${BOX} ${big ? 'min-h-14' : ''} ${invalid ? 'border-red-500' : ''}`}>
      <span className="shrink-0 text-sm text-muted">{label}</span>
      <input aria-label={label} aria-invalid={invalid} inputMode={mode} autoComplete="off" value={value} className={`min-w-0 flex-1 bg-transparent py-2 text-right font-semibold text-ink outline-none! ${big ? 'text-2xl' : 'text-base'}`}
        onChange={(e) => { onChange(mode === 'numeric' ? e.target.value.replace(/\D/g, '') : mode === 'decimal' ? digitsOnly(e.target.value) : e.target.value) }} />
    </label>
  )
}

export function PickRow({ label, value, options, onChange, bare }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void; bare?: boolean }) {
  return (
    <label className={BOX}>
      {bare ? null : <span className="shrink-0 text-sm text-muted">{label}</span>}
      <span className={`flex min-w-0 items-center gap-1 ${bare ? 'flex-1 justify-between' : ''}`}>
        <span className="truncate font-semibold">{options.find((o) => o.value === value)?.label ?? '-'}</span>
        <ChevronDown className="size-4 shrink-0 text-muted" aria-hidden="true" />
      </span>
      <select aria-label={label} value={value} onChange={(e) => { onChange(e.target.value) }} className="absolute inset-0 size-full cursor-pointer appearance-none opacity-0">
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  )
}

export function useDayText() {
  const { t, i18n } = useTranslation()
  return (iso: string | null | undefined): string => {
    if (!iso) return '-'
    if (iso === today()) return t('driver.money.today')
    const [y = 0, m = 1, d = 1] = iso.split('-').map(Number)
    return new Date(y, m - 1, d).toLocaleDateString(i18n.language, { day: 'numeric', month: 'long', ...(iso.slice(0, 4) === today().slice(0, 4) ? {} : { year: 'numeric' }) })
  }
}

/** Дата словами, по нажатию - родной календарь телефона. */
export function DayRow({ label, value, onChange, max, bare }: { label: string; value: string; onChange: (v: string) => void; max?: string; bare?: boolean }) {
  const day = useDayText()
  return (
    <label className={BOX}>
      {bare ? null : <span className="shrink-0 text-sm text-muted">{label}</span>}
      <span className={`flex min-w-0 items-center gap-1 font-semibold ${bare ? 'flex-1 justify-between' : ''}`}>{day(value)}<ChevronDown className="size-4 shrink-0 text-muted" aria-hidden="true" /></span>
      <input type="date" aria-label={label} value={value} max={max} onClick={(e) => { try { e.currentTarget.showPicker() } catch { /* не поддерживается */ } }}
        onChange={(e) => { if (e.target.value) onChange(e.target.value) }} className="absolute inset-0 size-full cursor-pointer opacity-0" />
    </label>
  )
}

/** Большая сумма и валюта рядом. */
export function AmountRow({ label, amount, onAmount, currency, onCurrency, codes }: { label: string; amount: string; onAmount: (v: string) => void; currency: string; onCurrency: (v: string) => void; codes: string[] }) {
  const { t } = useTranslation()
  return (
    <div className="flex gap-2">
      <div className="min-w-0 flex-1"><InputRow big label={label} mode="decimal" value={amount} onChange={onAmount} /></div>
      <label className={`${BOX} min-h-14`}>
        <span className="text-xl font-semibold">{sign(currency)}</span>
        <ChevronDown className="size-4 text-muted" aria-hidden="true" />
        <select aria-label={t('reports.lines.currency')} value={currency} onChange={(e) => { onCurrency(e.target.value) }} className="absolute inset-0 size-full cursor-pointer appearance-none opacity-0">
          {codes.map((c) => <option key={c} value={c}>{`${sign(c)} ${c}`}</option>)}
        </select>
      </label>
    </div>
  )
}

export function Chips({ items, value, onPick, label }: { items: { value: string; label: string }[]; value?: string; onPick: (v: string) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {items.map((x) => (
        <button key={x.value} type="button" aria-pressed={x.value === value} onClick={() => { onPick(x.value) }}
          className={`min-h-9 rounded-full border px-3.5 text-sm ${x.value === value ? 'border-brand-600 bg-brand-600 text-brand-fg' : 'border-line bg-surface text-ink'}`}>{x.label}</button>
      ))}
    </div>
  )
}

/** Выбор из двух: «Деньгами | Топливной картой». */
export function Switch({ label, options, value, onChange }: { label: string; options: { value: string; label: string }[]; value: string; onChange: (v: string) => void }) {
  return (
    <div role="group" aria-label={label} className="grid grid-cols-2 gap-1 rounded-control border border-line bg-surface-2 p-1">
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => { onChange(o.value) }}
          className={`min-h-10 rounded-[0.4rem] px-2 text-sm font-medium ${o.value === value ? 'bg-surface text-ink shadow-sm' : 'text-muted'}`}>{o.label}</button>
      ))}
    </div>
  )
}

/** Главная кнопка внизу экрана. */
export function Primary({ children, disabled, onClick, quiet }: { children: ReactNode; disabled?: boolean; onClick: () => void; quiet?: boolean }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick}
      className={`flex min-h-13 w-full items-center justify-center gap-2 rounded-control px-4 text-base font-semibold disabled:opacity-50 ${quiet ? 'border border-line bg-surface text-ink' : 'bg-brand-600 text-brand-fg'}`}>{children}</button>
  )
}

export function Tile({ icon: Icon, label, onClick }: { icon: LucideIcon; label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex min-h-[4.5rem] flex-col items-center justify-center gap-1.5 rounded-card bg-brand-50 text-[13px] font-medium text-brand-800 dark:bg-brand-950/40 dark:text-brand-200">
      <Icon className="size-[1.375rem]" aria-hidden="true" />{label}
    </button>
  )
}

/** Строка записи: что, пояснение, сумма справа; нажатие открывает правку. */
export function Row({ title, note, value, onClick, warn, testId }: { title: string; note?: string; value?: ReactNode; onClick?: () => void; warn?: boolean; testId?: string }) {
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{title}</span>
        {note ? <span className={`block truncate text-xs ${warn ? 'text-amber-800 dark:text-amber-300' : 'text-muted'}`}>{note}</span> : null}
      </span>
      <span className="shrink-0 font-semibold tabular-nums">{value}</span>
      {onClick ? <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden="true" /> : null}
    </>
  )
  const cls = 'flex min-h-13 w-full items-center gap-2 border-b border-line py-2 text-left text-[15px] last:border-0'
  return onClick ? <button type="button" data-testid={testId} onClick={onClick} className={`${cls} cursor-pointer`}>{body}</button> : <div data-testid={testId} className={cls}>{body}</div>
}
export const Rows = ({ children, label }: { children: ReactNode; label?: string }) => <section aria-label={label} className="rounded-card border border-line bg-surface px-3.5">{children}</section>
