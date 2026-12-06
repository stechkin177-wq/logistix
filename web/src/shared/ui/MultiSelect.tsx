import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FIELD_CLASS } from './fieldStyles'
import { FormField } from './FormField'
import { Check, ChevronDown } from './icons'

export interface MultiOption {
  value: number
  label: string
}

interface Props {
  label: string
  options: MultiOption[]
  value: number[]
  onChange: (value: number[]) => void
  /** Текст в закрытом поле, когда ничего не выбрано. */
  placeholder?: string
  error?: string
  hint?: string
  disabled?: boolean
  fieldClassName?: string
}

/**
 * Выпадающий список с множественным выбором (как «Ответственные менеджеры» в TransPRO): закрытое поле показывает выбранное
 * через запятую, список открывается по клику, выбор отмечается галочкой, закрывается по клику снаружи и Escape.
 */
export function MultiSelect({ label, options, value, onChange, placeholder, error, hint, disabled, fieldClassName }: Props) {
  const { t } = useTranslation()
  const listId = useId()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => { document.removeEventListener('mousedown', onDown) }
  }, [open])
  const chosen = options.filter((o) => value.includes(o.value))
  const toggle = (id: number) => { onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]) }
  return (
    <FormField label={label} error={error} hint={hint} className={fieldClassName}>
      {(aria) => (
        <div ref={root} className="relative" onKeyDown={(event) => { if (event.key === 'Escape' && open) { event.stopPropagation(); setOpen(false) } }}>
          <button
            {...aria}
            type="button"
            role="combobox"
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-controls={listId}
            disabled={disabled}
            onClick={() => { setOpen(!open) }}
            className={`${FIELD_CLASS} flex items-center justify-between gap-2 pr-3 text-left`}
          >
            <span className={`truncate ${chosen.length === 0 ? 'text-slate-400 dark:text-slate-500' : ''}`}>
              {chosen.length === 0 ? (placeholder ?? t('common.none')) : chosen.map((o) => o.label).join(', ')}
            </span>
            <ChevronDown className={`size-4 shrink-0 text-muted transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
          {open ? (
            <ul
              id={listId}
              role="listbox"
              aria-multiselectable="true"
              aria-label={label}
              className="absolute z-30 mt-1 max-h-60 w-full overflow-auto rounded-control border border-line bg-surface py-1 text-sm shadow-lg"
            >
              {options.length === 0 ? <li className="px-3 py-2 text-muted">{t('common.noResults')}</li> : null}
              {options.map((o) => {
                const on = value.includes(o.value)
                return (
                  <li key={o.value} role="option" aria-selected={on}>
                    <button type="button" onClick={() => { toggle(o.value) }} className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-surface-2">
                      <span className={`inline-flex size-4 shrink-0 items-center justify-center rounded border ${on ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 dark:border-slate-600'}`}>
                        {on ? <Check className="size-3" aria-hidden="true" /> : null}
                      </span>
                      <span className="truncate">{o.label}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          ) : null}
        </div>
      )}
    </FormField>
  )
}
