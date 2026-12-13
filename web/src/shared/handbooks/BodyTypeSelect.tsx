import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Select } from '../ui/Select'
import { TextField } from '../ui/TextField'
import { selectableValues, useHandbookValues } from './useHandbook'

interface Props {
  label: string
  value: string
  onChange: (value: string) => void
  error?: string
  hint?: string
  hideLabel?: boolean
  placeholder?: string
}

/**
 * Тип кузова: выпадающий список из справочника «Типы кузова» (Настройки → Справочники, группа «Транспорт»).
 * Значение хранится названием: старый свободный текст остаётся в списке как текущий выбор.
 * Без права на справочники (или пока он пуст) деградирует до обычного текстового поля.
 */
export function BodyTypeSelect({ label, value, onChange, error, hint, hideLabel, placeholder }: Props) {
  const { t } = useTranslation()
  const { all, allowed } = useHandbookValues('body_type')
  const options = useMemo(() => {
    const names = selectableValues(all, null).map((v) => v.name)
    if (value && !names.includes(value)) names.push(value)
    return names.map((n) => ({ value: n, label: n }))
  }, [all, value])

  if (!allowed || options.length === 0) {
    return <TextField label={label} hint={hint} hideLabel={hideLabel} placeholder={placeholder} value={value} error={error} maxLength={64} onChange={(e) => { onChange(e.target.value) }} />
  }
  return <Select label={label} hint={hint} hideLabel={hideLabel} error={error} value={value} placeholder={placeholder ?? t('common.notSelected')} options={options} onChange={onChange} />
}
