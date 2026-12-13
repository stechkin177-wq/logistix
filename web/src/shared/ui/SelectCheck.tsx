import { useEffect, useRef, type ChangeEvent, type ReactNode } from 'react'
import { Check, Minus } from './icons'

interface Props {
  /** Подпись для скринридера: «Выбрать груз X». */
  label: ReactNode
  checked: boolean
  /** Часть строк выбрана (флажок «выбрать все» на странице). */
  indeterminate?: boolean
  onChange: (event: ChangeEvent<HTMLInputElement>) => void
  disabled?: boolean
  /** Строчный флажок: на компьютере виден при наведении на строку, при фокусе или когда в списке уже что-то выбрано. */
  reveal?: boolean
  /** В списке уже есть выбранное: флажки видны у всех строк. */
  active?: boolean
}

/**
 * Современный выбор строк (как в Gmail, Linear, Notion): крупная цель нажатия, скруглённый квадрат с галочкой,
 * тире у частичного выбора, плавное появление. Под капотом настоящий <input type="checkbox">.
 */
export function SelectCheck({ label, checked, indeterminate = false, onChange, disabled, reveal = false, active = false }: Props) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => { if (ref.current) ref.current.indeterminate = indeterminate && !checked }, [indeterminate, checked])
  const visible = !reveal || checked || active
  return (
    <label className={`group/check relative -m-2 inline-flex size-9 cursor-pointer items-center justify-center has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50 ${visible ? '' : 'opacity-0 transition-opacity focus-within:opacity-100 group-hover/row:opacity-100 [@media(hover:none)]:opacity-100'}`}>
      <input
        ref={ref}
        type="checkbox"
        className="peer absolute inset-0 z-10 m-0 size-full cursor-pointer appearance-none opacity-0 disabled:cursor-not-allowed"
        checked={checked}
        disabled={disabled}
        onChange={onChange}
      />
      <span
        aria-hidden="true"
        className={`pointer-events-none inline-flex size-[18px] items-center justify-center rounded-[5px] border text-white transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand-500 ${
          checked || indeterminate
            ? 'border-brand-600 bg-brand-600'
            : 'border-slate-300 bg-surface group-hover/check:border-brand-500 dark:border-slate-600'
        }`}
      >
        {checked ? <Check className="size-3.5" strokeWidth={3} /> : indeterminate ? <Minus className="size-3.5" strokeWidth={3} /> : null}
      </span>
      <span className="sr-only">{label}</span>
    </label>
  )
}
