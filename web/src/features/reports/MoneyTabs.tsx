import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { useFormat } from '../../shared/format/useFormat'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Card } from '../../shared/ui/Card'
import { Checkbox } from '../../shared/ui/Checkbox'
import { useSession } from '../../shared/auth/useSession'
import { DataTable, type Column } from '../../shared/ui/DataTable'
import { DateInput } from '../../shared/ui/DateInput'
import { Dialog } from '../../shared/ui/Dialog'
import { Select } from '../../shared/ui/Select'
import { Spinner } from '../../shared/ui/Spinner'
import { TextField } from '../../shared/ui/TextField'
import { WriteButton } from '../../shared/ui/WriteButton'
import { Plus } from '../../shared/ui/icons'
import { useAddAdvance, useAdvances, useDeleteAdvance, usePayroll, useRates, useRating, useSaveRate, useSaveRatingSettings, useTripCosts } from './hooks'
import type { DriverRate, Money, PayrollRow, Period, RatingRow, TripCost } from './types'
import { DeleteButton, EditButton } from '../../shared/ui/IconButton'

const iso = (d: Date) => `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const defaultPeriod = (): Period => { const now = new Date(); return { from: iso(new Date(now.getFullYear(), now.getMonth(), 1)), to: iso(now) } }
const num = (v: number) => v.toLocaleString('ru-RU')
export const moneyText = (m: Money): string => { const parts = Object.entries(m).map(([cur, v]) => `${num(v)} ${cur}`); return parts.length ? parts.join(' · ') : '-' }
const decimal = (v: string) => v.replace(/[^\d.,]/g, '')

function PeriodBar({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-wrap items-end gap-2">
      <DateInput label={t('reports.money.from')} placeholder={t('reports.money.from')} hideLabel value={value.from} onChange={(from) => { if (from) onChange({ ...value, from }) }} />
      <DateInput label={t('reports.money.to')} placeholder={t('reports.money.to')} hideLabel value={value.to} onChange={(to) => { if (to) onChange({ ...value, to }) }} />
    </div>
  )
}

export function CostsTab() {
  const { t } = useTranslation()
  const [period, setPeriod] = useState(defaultPeriod)
  const query = useTripCosts(period)
  const columns: Column<TripCost>[] = [
    { key: 'trip', header: t('reports.money.trip'), cell: (r) => <span className="font-medium">{r.trip_number}</span> },
    { key: 'driver', header: t('reports.money.driver'), cell: (r) => r.driver_name || '-' },
    { key: 'km', header: t('reports.money.km'), align: 'right', cell: (r) => (r.km ? num(r.km) : '-') },
    { key: 'exp', header: t('reports.money.expenses'), align: 'right', cell: (r) => <span title={Object.entries(r.categories).map(([k, v]) => `${k}: ${num(v)}`).join('\n')}>{moneyText(r.expenses)}</span> },
    { key: 'pending', header: t('reports.money.pending'), align: 'right', cell: (r) => moneyText(r.pending) },
    { key: 'perkm', header: t('reports.money.perKm'), align: 'right', cell: (r) => (r.per_km ? `${num(r.per_km.value)} ${r.per_km.currency}` : '-') },
  ]
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">{t('reports.money.costsHint')}</p>
      <PeriodBar value={period} onChange={setPeriod} />
      <DataTable caption={t('reports.money.costsTitle')} columns={columns} rows={query.data?.results} rowKey={(r) => r.trip_id} loading={query.isPending} error={query.isError ? errorMessage(query.error, t) : undefined} empty={<p className="p-6 text-center text-sm text-muted">{t('reports.money.empty')}</p>} />
    </div>
  )
}

function RateDialog({ rate, currencies, onClose }: { rate: DriverRate; currencies: { code: string; name: string }[]; onClose: () => void }) {
  const { t } = useTranslation()
  const save = useSaveRate()
  const [form, setForm] = useState({ per_km: rate.per_km, per_day: rate.per_day, per_trip: rate.per_trip, currency: rate.currency || currencies[0]?.code || '' })
  const set = (patch: Partial<typeof form>) => { setForm({ ...form, ...patch }) }
  return (
    <Dialog open title={t('reports.money.rateTitle', { name: rate.driver_name })} onClose={onClose} busy={save.isPending}
      footer={<><Button onClick={onClose}>{t('common.cancel')}</Button><Button variant="primary" disabled={save.isPending || form.currency === ''} onClick={() => { save.mutate({ driver: rate.driver_id, ...form }, { onSuccess: onClose }) }}>{t('common.save')}</Button></>}>
      <div className="space-y-2">
        {save.isError ? <Banner kind="error">{errorMessage(save.error, t)}</Banner> : null}
        <p className="text-xs text-muted">{t('reports.money.rateHint')}</p>
        <TextField label={t('reports.money.perKmRate')} inputMode="decimal" value={form.per_km} onChange={(e) => { set({ per_km: decimal(e.target.value) }) }} />
        <TextField label={t('reports.money.perDay')} inputMode="decimal" value={form.per_day} onChange={(e) => { set({ per_day: decimal(e.target.value) }) }} />
        <TextField label={t('reports.money.perTrip')} inputMode="decimal" value={form.per_trip} onChange={(e) => { set({ per_trip: decimal(e.target.value) }) }} />
        <Select label={t('reports.lines.currency')} value={form.currency} options={currencies.map((c) => ({ value: c.code, label: c.code }))} onChange={(currency) => { set({ currency }) }} />
      </div>
    </Dialog>
  )
}

function AdvanceDialog({ rates, currencies, onClose }: { rates: DriverRate[]; currencies: { code: string; name: string }[]; onClose: () => void }) {
  const { t } = useTranslation()
  const add = useAddAdvance()
  const [form, setForm] = useState({ driver: rates[0] ? String(rates[0].driver_id) : '', amount: '', currency: currencies[0]?.code ?? '', given_on: iso(new Date()), note: '' })
  const set = (patch: Partial<typeof form>) => { setForm({ ...form, ...patch }) }
  const ready = form.driver !== '' && Number(form.amount.replace(',', '.')) > 0 && form.currency !== ''
  return (
    <Dialog open title={t('reports.money.advanceTitle')} onClose={onClose} busy={add.isPending}
      footer={<><Button onClick={onClose}>{t('common.cancel')}</Button><Button variant="primary" disabled={!ready || add.isPending} onClick={() => { add.mutate({ ...form, driver: Number(form.driver), amount: form.amount.replace(',', '.') }, { onSuccess: onClose }) }}>{t('common.save')}</Button></>}>
      <div className="space-y-2">
        {add.isError ? <Banner kind="error">{errorMessage(add.error, t)}</Banner> : null}
        <Select label={t('reports.money.driver')} value={form.driver} options={rates.map((r) => ({ value: String(r.driver_id), label: r.driver_name }))} onChange={(driver) => { set({ driver }) }} />
        <TextField label={t('reports.lines.amount')} inputMode="decimal" required value={form.amount} onChange={(e) => { set({ amount: decimal(e.target.value) }) }} />
        <Select label={t('reports.lines.currency')} value={form.currency} options={currencies.map((c) => ({ value: c.code, label: c.code }))} onChange={(currency) => { set({ currency }) }} />
        <DateInput label={t('reports.lines.date')} value={form.given_on} onChange={(given_on) => { set({ given_on }) }} />
        <TextField label={t('reports.lines.note')} value={form.note} onChange={(e) => { set({ note: e.target.value }) }} />
      </div>
    </Dialog>
  )
}

export function PayrollTab() {
  const { t } = useTranslation()
  const { date } = useFormat()
  const [period, setPeriod] = useState(defaultPeriod)
  const payroll = usePayroll(period)
  const advances = useAdvances(period)
  const rates = useRates()
  const remove = useDeleteAdvance()
  const [editRate, setEditRate] = useState<DriverRate | null>(null)
  const [adding, setAdding] = useState(false)
  const columns: Column<PayrollRow>[] = [
    { key: 'driver', header: t('reports.money.driver'), cell: (r) => <span className="font-medium">{r.driver_name}</span> },
    { key: 'trips', header: t('reports.money.trips'), align: 'right', cell: (r) => r.trips },
    { key: 'km', header: t('reports.money.km'), align: 'right', cell: (r) => (r.km ? num(r.km) : '-') },
    { key: 'days', header: t('reports.money.days'), align: 'right', cell: (r) => r.days },
    { key: 'accrued', header: t('reports.money.accrued'), align: 'right', cell: (r) => (r.accrued === null ? <span className="text-muted">{t('reports.money.noRate')}</span> : `${num(r.accrued)} ${r.currency ?? ''}`) },
    { key: 'adv', header: t('reports.money.advances'), align: 'right', cell: (r) => moneyText(r.advances) },
    { key: 'pay', header: t('reports.money.toPay'), align: 'right', cell: (r) => (r.to_pay === null ? '-' : <span className="font-semibold">{num(r.to_pay)} {r.currency ?? ''}</span>) },
  ]
  const currencies = rates.data?.currencies ?? []
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">{t('reports.money.payrollHint')}</p>
      <PeriodBar value={period} onChange={setPeriod} />
      <DataTable caption={t('reports.money.payrollTitle')} columns={columns} rows={payroll.data?.results} rowKey={(r) => r.driver_id} loading={payroll.isPending} error={payroll.isError ? errorMessage(payroll.error, t) : undefined} empty={<p className="p-6 text-center text-sm text-muted">{t('reports.money.empty')}</p>} />
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">{t('reports.money.advancesTitle')}</h2>
          <WriteButton permission="finance.create" icon={Plus} disabled={!rates.data} onClick={() => { setAdding(true) }}>{t('reports.money.addAdvance')}</WriteButton>
        </div>
        {advances.isPending ? <Spinner /> : advances.data?.results.length === 0 ? <p className="text-sm text-muted">{t('reports.money.noAdvances')}</p> : (
          <ul className="divide-y divide-line rounded-card border border-line bg-surface">
            {advances.data?.results.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 p-2 text-sm" data-testid="advance">
                <span>{date(a.given_on)} · {a.driver_name}{a.trip_number ? ` · ${a.trip_number}` : ''}{a.note ? ` · ${a.note}` : ''}</span>
                <span className="flex items-center gap-2 font-medium">{num(Number(a.amount))} {a.currency}
                  <DeleteButton permission="finance.create" label={t('common.delete')} onClick={() => { remove.mutate(a.id) }} disabled={remove.isPending} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="space-y-2">
        <h2 className="text-sm font-semibold">{t('reports.money.ratesTitle')}</h2>
        {rates.isPending ? <Spinner /> : (
          <div className="grid gap-2 sm:grid-cols-2">
            {rates.data?.results.map((r) => (
              <Card key={r.driver_id} className="flex items-center justify-between gap-2 p-3" data-testid="rate-card">
                <div>
                  <p className="font-medium">{r.driver_name}</p>
                  <p className="text-xs text-muted">{r.currency ? `${r.per_km} / ${t('reports.money.kmShort')} · ${r.per_day} / ${t('reports.money.dayShort')} · ${r.per_trip} / ${t('reports.money.tripShort')} ${r.currency}` : t('reports.money.noRate')}</p>
                </div>
                <EditButton permission="finance.update" label={t('common.edit')} onClick={() => { setEditRate(r) }} />
              </Card>
            ))}
          </div>
        )}
      </section>
      {editRate ? <RateDialog rate={editRate} currencies={currencies} onClose={() => { setEditRate(null) }} /> : null}
      {adding && rates.data ? <AdvanceDialog rates={rates.data.results} currencies={currencies} onClose={() => { setAdding(false) }} /> : null}
    </div>
  )
}

export function RatingTab() {
  const { t } = useTranslation()
  const [period, setPeriod] = useState(defaultPeriod)
  const query = useRating(period)
  const save = useSaveRatingSettings()
  const { session } = useSession()
  const canEdit = Boolean(session?.permissions.includes('drivers.update'))
  const s = query.data?.settings
  const [draft, setDraft] = useState<{ report_due_days: string; weight_on_time: string; weight_clean: string } | null>(null)
  const form = draft ?? (s ? { report_due_days: String(s.report_due_days), weight_on_time: String(s.weight_on_time), weight_clean: String(s.weight_clean) } : null)
  const pct = (n: number, of: number) => (of ? `${String(Math.round((n / of) * 100))}%` : '-')
  const columns: Column<RatingRow>[] = [
    { key: 'driver', header: t('reports.money.driver'), cell: (r) => <span className="font-medium">{r.driver_name}</span> },
    { key: 'score', header: t('reports.money.score'), align: 'right', cell: (r) => (r.score === null ? <span className="text-muted">{t('reports.money.noScore')}</span> : <span className="font-semibold">{r.score}</span>) },
    { key: 'trips', header: t('reports.money.trips'), align: 'right', cell: (r) => r.trips },
    { key: 'km', header: t('reports.money.km'), align: 'right', cell: (r) => (r.km ? num(r.km) : '-') },
    { key: 'ontime', header: t('reports.money.onTime'), align: 'right', cell: (r) => pct(r.on_time, r.evaluated) },
    { key: 'clean', header: t('reports.money.clean'), align: 'right', cell: (r) => pct(r.clean, r.evaluated) },
    { key: 'fuel', header: t('reports.money.fuel'), align: 'right', cell: (r) => (r.l_per_100km === null ? '-' : String(r.l_per_100km)) },
  ]
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">{t('reports.money.ratingHint')}</p>
      <PeriodBar value={period} onChange={setPeriod} />
      <DataTable caption={t('reports.money.ratingTitle')} columns={columns} rows={query.data?.results} rowKey={(r) => r.driver_id} loading={query.isPending} error={query.isError ? errorMessage(query.error, t) : undefined} empty={<p className="p-6 text-center text-sm text-muted">{t('reports.money.empty')}</p>} />
      {form ? (
        <Card className="space-y-2 p-3">
          <h2 className="text-sm font-semibold">{t('reports.money.ratingSettings')}</h2>
          {save.isError ? <Banner kind="error">{errorMessage(save.error, t)}</Banner> : null}
          <div className="grid gap-2 sm:grid-cols-3">
            <TextField label={t('reports.money.dueDays')} inputMode="numeric" value={form.report_due_days} onChange={(e) => { setDraft({ ...form, report_due_days: e.target.value.replace(/\D/g, '') }) }} />
            <TextField label={t('reports.money.weightOnTime')} inputMode="numeric" value={form.weight_on_time} onChange={(e) => { setDraft({ ...form, weight_on_time: e.target.value.replace(/\D/g, '') }) }} />
            <TextField label={t('reports.money.weightClean')} inputMode="numeric" value={form.weight_clean} onChange={(e) => { setDraft({ ...form, weight_clean: e.target.value.replace(/\D/g, '') }) }} />
          </div>
          <WriteButton permission="drivers.update" variant="primary" disabled={draft === null || save.isPending}
            onClick={() => { save.mutate({ report_due_days: Number(form.report_due_days), weight_on_time: Number(form.weight_on_time), weight_clean: Number(form.weight_clean) }, { onSuccess: () => { setDraft(null) } }) }}>
            {save.isPending ? t('common.saving') : t('common.save')}
          </WriteButton>
        </Card>
      ) : null}
      {s ? (
        <Card className="space-y-3 p-3" data-testid="report-flow-settings">
          <h2 className="text-sm font-semibold">{t('reports.money.flowTitle')}</h2>
          {(['auto_accept', 'remind_driver', 'notify_office_overdue', 'block_departure'] as const).map((key) => (
            <div key={key}>
              <Checkbox label={t(`reports.money.flow.${key}`)} checked={Boolean(s[key])} disabled={save.isPending || !canEdit} onChange={(e) => { save.mutate({ [key]: e.target.checked }) }} />
              <p className="mt-0.5 pl-12 text-xs text-muted">{t(`reports.money.flow.${key}Hint`)}</p>
            </div>
          ))}
        </Card>
      ) : null}
    </div>
  )
}
