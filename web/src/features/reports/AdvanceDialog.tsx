import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Check } from '../../shared/ui/icons'
import { Dialog } from '../../shared/ui/Dialog'
import { Select } from '../../shared/ui/Select'
import { Spinner } from '../../shared/ui/Spinner'
import { TextField } from '../../shared/ui/TextField'
import { useAddAdvance, useRates } from './hooks'
import type { AdvancePurpose } from './types'

const iso = (d: Date) => `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const decimal = (v: string) => v.replace(/[^\d.,]/g, '')
const METHODS = ['card', 'cash'] as const
const PURPOSES = ['salary', 'trip'] as const

function Chips<T extends string>({ label, items, value, onPick }: { label: string; items: readonly T[]; value: T; onPick: (v: T) => void }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={label}>
      {items.map((x) => (
        <button key={x} type="button" role="radio" aria-checked={value === x} onClick={() => { onPick(x) }}
          className={`min-h-11 cursor-pointer rounded-full border px-4 text-sm font-medium ${value === x ? 'border-brand-600 bg-brand-50 text-brand-800 dark:bg-brand-950 dark:text-brand-200' : 'border-line bg-surface'}`}>
          {t(`reports.advance.${x}`)}
        </button>
      ))}
    </div>
  )
}

/** Выдать деньги водителю: на что, сумма, как выданы. Дата - сегодня, рейс - рейс водителя (если не задан).
 * «В счёт зарплаты» вычтется из зарплаты, «на рейс» прибавится к деньгам рейса и в зарплату не попадёт. */
export function AdvanceDialog({ driver, trip, onClose }: { driver?: number; trip?: number; onClose: () => void }) {
  const { t } = useTranslation()
  const rates = useRates()
  const add = useAddAdvance()
  const [form, setForm] = useState({ driver: driver ? String(driver) : '', amount: '', method: 'card' as (typeof METHODS)[number], purpose: 'salary' as AdvancePurpose, currency: '' })
  const set = (patch: Partial<typeof form>) => { setForm({ ...form, ...patch }) }
  const currencies = rates.data?.currencies ?? []
  const currency = form.currency || currencies[0]?.code || ''
  const drivers = rates.data?.results ?? []
  const driverId = form.driver || (drivers.length === 1 ? String(drivers[0]?.driver_id) : '')
  const ready = driverId !== '' && Number(form.amount.replace(',', '.')) > 0 && currency !== ''
  const submit = () => {
    add.mutate(
      { driver: Number(driverId), trip: trip ?? null, amount: form.amount.replace(',', '.'), currency, given_on: iso(new Date()), note: t(`reports.advance.${form.method}`), purpose: form.purpose },
      { onSuccess: onClose },
    )
  }
  return (
    <Dialog open title={t('reports.money.advanceTitle')} onClose={onClose} busy={add.isPending}
      footer={<><Button onClick={onClose}>{t('common.cancel')}</Button><Button variant="primary" icon={Check} aria-label={t('reports.advance.save')} title={t('reports.advance.save')} disabled={!ready || add.isPending} onClick={submit} /></>}
    >
      {rates.isPending ? <Spinner /> : (
        <div className="space-y-3">
          {add.isError ? <Banner kind="error">{errorMessage(add.error, t)}</Banner> : null}
          {driver ? null : <Select label={t('reports.money.driver')} value={driverId} placeholder={t('reports.money.driver')} options={drivers.map((r) => ({ value: String(r.driver_id), label: r.driver_name }))} onChange={(v) => { set({ driver: v }) }} />}
          <div className="space-y-1.5">
            <Chips label={t('reports.advance.purpose')} items={PURPOSES} value={form.purpose} onPick={(purpose) => { set({ purpose }) }} />
            <p className="text-sm text-muted">{t(`reports.advance.${form.purpose}Hint`)}</p>
          </div>
          <div className="grid grid-cols-[1fr_6rem] gap-2">
            <TextField label={t('reports.lines.amount')} inputMode="decimal" autoFocus required value={form.amount} onChange={(e) => { set({ amount: decimal(e.target.value) }) }} />
            <Select label={t('reports.lines.currency')} value={currency} options={currencies.map((c) => ({ value: c.code, label: c.code }))} onChange={(v) => { set({ currency: v }) }} />
          </div>
          <Chips label={t('reports.advance.how')} items={METHODS} value={form.method} onPick={(method) => { set({ method }) }} />
        </div>
      )}
    </Dialog>
  )
}
