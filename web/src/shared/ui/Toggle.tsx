import { useId, type InputHTMLAttributes, type ReactNode } from 'react'

export interface ToggleProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'size'> {
  /** Подпись справа от переключателя (для чисто значкового переключателя - с hideLabel). */
  label: ReactNode
  /** Подпись только для скринридера. */
  hideLabel?: boolean
  /** switch - включатель (по умолчанию); check - обычная галочка (выбор строк таблицы). */
  variant?: 'switch' | 'check'
}

/**
 * Включатель как в TransPRO (Nuxt UI Switch): дорожка 36x20, белый бегунок, цвет бренда во включённом состоянии.
 * Под капотом - настоящий <input type="checkbox"> (роль checkbox сохранена намеренно: так работают клавиатура Space, фокус, формы и
 * существующие тесты/вспомогательные технологии); бегунок и дорожка - чистый CSS по состоянию peer-checked.
 * variant="check" оставляет классическую галочку - для выбора строк таблицы.
 */
export function Toggle({ label, hideLabel, variant = 'switch', className = '', id, ...rest }: ToggleProps) {
  const generated = useId()
  const inputId = id ?? generated
  const isSwitch = variant === 'switch'
  return (
    <label
      htmlFor={inputId}
      className={`group/toggle inline-flex min-h-8 items-center gap-2 text-sm has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60 ${className}`}
    >
      {isSwitch ? (
        <span className="relative inline-flex h-5 w-9 shrink-0 items-center">
          <input
            id={inputId}
            type="checkbox"
            className="peer absolute inset-0 z-10 m-0 size-full cursor-pointer appearance-none rounded-full opacity-0 disabled:cursor-not-allowed"
            {...rest}
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-full bg-slate-300 transition-colors duration-200 ease-out peer-checked:bg-brand-600 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand-500 group-hover/toggle:bg-slate-400 group-hover/toggle:peer-checked:bg-brand-solid-hover dark:bg-white/20 dark:group-hover/toggle:bg-white/30 dark:group-hover/toggle:peer-checked:bg-brand-solid-hover"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-0.5 size-4 rounded-full bg-white shadow-md transition-transform duration-200 ease-out peer-checked:translate-x-4 motion-reduce:transition-none"
          />
        </span>
      ) : (
        <input type="checkbox" id={inputId} className="size-4 rounded accent-brand-600" {...rest} />
      )}
      <span className={hideLabel ? 'sr-only' : ''}>{label}</span>
    </label>
  )
}
