import { useTranslation } from 'react-i18next'
import { DateInput } from '../../../shared/ui/DateInput'
import { Select } from '../../../shared/ui/Select'
import { TextField } from '../../../shared/ui/TextField'
import type { ReportField } from '../../reports/types'

/** Вопрос формы отчёта: набор вопросов настраивает офис. */
export function FieldInput({ field, value, onChange }: { field: ReportField; value: string | boolean | undefined; onChange: (v: string | boolean) => void }) {
  const { t } = useTranslation()
  if (field.kind === 'yesno') {
    return (
      <Select label={field.label} required={field.required} value={value === undefined ? '' : value === true ? 'yes' : 'no'} placeholder="-"
        options={[{ value: 'yes', label: t('common.yes') }, { value: 'no', label: t('common.no') }]} onChange={(v) => { onChange(v === 'yes') }} />
    )
  }
  if (field.kind === 'choice') {
    return <Select label={field.label} required={field.required} value={typeof value === 'string' ? value : ''} placeholder="-" options={field.options.map((o) => ({ value: o, label: o }))} onChange={onChange} />
  }
  if (field.kind === 'date') return <DateInput label={field.label} required={field.required} value={typeof value === 'string' ? value : ''} onChange={onChange} />
  return (
    <TextField label={field.label} required={field.required} inputMode={field.kind === 'number' ? 'decimal' : undefined}
      value={typeof value === 'string' ? value : ''} onChange={(e) => { onChange(field.kind === 'number' ? e.target.value.replace(/[^\d.,]/g, '') : e.target.value) }} />
  )
}
