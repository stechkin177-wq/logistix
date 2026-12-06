import { useState } from 'react'
import { Plus } from '../../../shared/ui/icons'

export interface ChipDef {
  key: string
  label: string
}

/**
 * Необязательные поля формы по-TransPRO: пока поле пусто, оно не занимает места, а предлагается кнопкой «+ Название».
 * После нажатия поле появляется в форме; заполненные поля показываются сразу; открытое поле не скрывается, пока форма жива.
 */
export function useOptionalFields(filled: string[]) {
  const [shown, setShown] = useState<string[]>(filled)
  const open = (key: string) => { setShown((o) => (o.includes(key) ? o : [...o, key])) }
  return { isShown: (key: string) => shown.includes(key), open }
}

/** Ряд кнопок «+ Название». Пустой ряд не рисуется. */
export function AddChips({ items, onAdd, className = '' }: { items: ChipDef[]; onAdd: (key: string) => void; className?: string }) {
  if (items.length === 0) return null
  return (
    <div className={`flex flex-wrap gap-1.5 ${className}`}>
      {items.map((c) => (
        <button
          key={c.key}
          type="button"
          onClick={() => { onAdd(c.key) }}
          className="inline-flex h-6 items-center gap-1 rounded-md border border-line bg-surface px-2 text-xs font-medium text-slate-700 transition-colors hover:border-brand-400 hover:text-brand-700 dark:text-slate-200 dark:hover:text-brand-300"
        >
          <Plus className="size-3.5" aria-hidden="true" />
          {c.label}
        </button>
      ))}
    </div>
  )
}
