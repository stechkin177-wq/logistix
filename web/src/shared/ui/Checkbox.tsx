import type { ReactNode } from 'react'
import { Toggle, type ToggleProps } from './Toggle'

/**
 * Логический флаг. Обёртка над Toggle с прежним API: теперь это включатель (как в TransPRO), а не галочка.
 * Классическая галочка остаётся только для выбора строк таблицы: variant="check"; чекбокс без видимой подписи
 * (hideLabel - это выбор строки/«выбрать все») по умолчанию тоже галочка.
 */
export function Checkbox({ label, hideLabel, variant, ...rest }: Omit<ToggleProps, 'label'> & { label: ReactNode }) {
  return <Toggle label={label} hideLabel={hideLabel} variant={variant ?? (hideLabel ? 'check' : 'switch')} {...rest} />
}
