import type { SelectHTMLAttributes } from 'react'
import { useTranslation } from 'react-i18next'
import { SELECT_CLASS } from './fieldStyles'
import { FormField } from './FormField'
import { SelectBox } from './SelectBox'

export interface Option {
  value: string
  label: string
}

interface Props extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange'> {
  label: string
  options: Option[]
  value: string
  onChange: (value: string) => void
  /** Пункт «не выбрано» (пустое значение); без него пустого пункта нет. */
  placeholder?: string
  error?: string
  hint?: string
  hideLabel?: boolean
  fieldClassName?: string
}

export function Select({
  label, options, value, onChange, placeholder, error, hint, hideLabel, fieldClassName, required, className = '', ...rest
}: Props) {
  const { t } = useTranslation()
  // прочерк вместо подсказки заменяем словами: пустое значение читается как «Не выбрано»
  const empty = placeholder === '—' || placeholder === t('common.none') ? t('common.notSelected') : placeholder
  return (
    <FormField label={label} error={error} hint={hint} hideLabel={hideLabel} required={required} className={fieldClassName}>
      {(aria) => (
        <SelectBox>
        <select
          {...aria}
          {...rest}
          value={value}
          onChange={(event) => {
            onChange(event.target.value)
          }}
          className={`${SELECT_CLASS} ${empty !== undefined && value === '' ? 'text-slate-400! dark:text-slate-500! [&>option]:text-slate-700 dark:[&>option]:text-slate-200' : ''} ${className}`}
        >
          {empty !== undefined ? <option value="">{empty}</option> : null}
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        </SelectBox>
      )}
    </FormField>
  )
}
