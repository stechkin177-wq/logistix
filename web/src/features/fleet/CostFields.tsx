import { useTranslation } from 'react-i18next'
import { useSession } from '../../shared/auth/useSession'
import { DateInput } from '../../shared/ui/DateInput'
import { Select } from '../../shared/ui/Select'
import { TextField } from '../../shared/ui/TextField'
import { useCurrencies } from '../orders/hooks'

export interface Cost { cost: string; cost_currency: string; paid_on: string }
export const NO_COST: Cost = { cost: '', cost_currency: 'KZT', paid_on: '' }

/** Стоимость страховки и ремонта видна и вносится только с финансами: она сразу становится расходом. */
export function useCanCost() {
  const { hasModule, hasPermission } = useSession()
  return hasModule('finance') && hasPermission('finance.view') && hasPermission('finance.create')
}

/** Стоимость, валюта и дата оплаты (пустая дата - день работ или сегодня). */
export function CostFields({ value, onChange }: { value: Cost; onChange: (next: Cost) => void }) {
  const { t } = useTranslation()
  const { currencies } = useCurrencies()
  const codes = currencies.length > 0 ? currencies.map((c) => c.code) : ['KZT']
  return (
    <div className="grid grid-cols-2 gap-2">
      <TextField label={t('finance.profit.cost')} inputMode="decimal" value={value.cost} onChange={(e) => { onChange({ ...value, cost: e.target.value }) }} />
      <Select label={t('finance.profit.costCurrency')} value={value.cost_currency} options={codes.map((c) => ({ value: c, label: c }))} onChange={(cost_currency) => { onChange({ ...value, cost_currency }) }} />
      <DateInput label={t('finance.profit.paidOn')} value={value.paid_on} onChange={(paid_on) => { onChange({ ...value, paid_on }) }} />
      <p className="col-span-2 text-xs text-muted">{t('finance.profit.costHint')}</p>
    </div>
  )
}

/** Тело запроса: без суммы стоимость не отправляется; clear - пустая сумма убирает прежнюю. */
export const costBody = (c: Cost, clear = false) =>
  c.cost.trim() === '' ? (clear ? { cost: '' } : {}) : { cost: c.cost.trim(), cost_currency: c.cost_currency, ...(c.paid_on ? { paid_on: c.paid_on } : {}) }
