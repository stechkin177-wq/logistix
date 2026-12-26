import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { errorMessage } from '../../shared/api/errors'
import { useSession } from '../../shared/auth/useSession'
import { useFormat } from '../../shared/format/useFormat'
import { Badge } from '../../shared/ui/Badge'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog'
import { DateInput } from '../../shared/ui/DateInput'
import { Dialog } from '../../shared/ui/Dialog'
import { IconButton } from '../../shared/ui/IconButton'
import { Select } from '../../shared/ui/Select'
import { TextField } from '../../shared/ui/TextField'
import { Banknote, Check, Pencil, Trash2 } from '../../shared/ui/icons'
import { useAddPayout, useDeleteAdvance, useDeletePayout, useRates, useSaveRate } from './hooks'
import type { PayrollHeld, PayrollRow } from './types'

const clean = (v: string) => v.replace(/[^\d.,]/g, '')
const show = (v: string) => (Number(v) > 0 ? String(Number(v)) : '')

/** Месяцы для «Действует с»: открытый и соседние, новые снизу. */
const monthsAround = (month: string) => {
  const [y = 0, m = 1] = month.split('-').map(Number)
  return Array.from({ length: 8 }, (_, i) => { const d = new Date(y, m - 6 + i, 1); return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}` })
}

/** Ставка с месяца: прошлые месяцы не пересчитываются. Самая первая действует и на них. */
function RateForm({ row, month, onDone }: { row: PayrollRow; month: string; onDone: () => void }) {
  const { t, i18n } = useTranslation()
  const [since, setSince] = useState(month)
  const named = (v: string) => { const s = new Date(`${v}-01T00:00`).toLocaleDateString(i18n.language, { month: 'long', year: 'numeric' }); return s.charAt(0).toUpperCase() + s.slice(1) }
  const save = useSaveRate()
  const rates = useRates()
  const [form, setForm] = useState({ per_km: show(row.rate.per_km), per_day: show(row.rate.per_day), per_trip: show(row.rate.per_trip), currency: row.rate.currency })
  const currencies = rates.data?.currencies ?? []
  const currency = form.currency || currencies[0]?.code || ''
  const num = (v: string) => (v.trim() === '' ? '0' : v.replace(',', '.'))
  const empty = [form.per_km, form.per_day, form.per_trip].every((v) => Number(num(v)) <= 0)
  return (
    <div className="mt-2 space-y-2 rounded-card border border-line p-3" data-testid="rate-form">
      {save.isError ? <Banner kind="error">{errorMessage(save.error, t)}</Banner> : null}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {(['per_km', 'per_day', 'per_trip'] as const).map((k) => (
          <TextField key={k} label={t(`reports.money.${k === 'per_km' ? 'perKmRate' : k === 'per_day' ? 'perDay' : 'perTrip'}`)} inputMode="decimal" value={form[k]} onChange={(e) => { setForm({ ...form, [k]: clean(e.target.value) }) }} />
        ))}
        <Select label={t('reports.lines.currency')} value={currency} options={currencies.map((c) => ({ value: c.code, label: c.code }))} onChange={(v) => { setForm({ ...form, currency: v }) }} />
      </div>
      <div className="flex items-end justify-between gap-2">
        {row.currency ? <div className="min-w-0 max-w-60 flex-1"><Select label={t('reports.pay.since')} value={since} options={monthsAround(month).map((v) => ({ value: v, label: named(v) }))} onChange={setSince} /></div> : <span />}
        <Button variant="primary" icon={Check} aria-label={t('reports.pay.saveRate')} title={t('reports.pay.saveRate')} disabled={empty || currency === '' || save.isPending}
          onClick={() => { save.mutate({ driver: row.driver_id, since, currency, per_km: num(form.per_km), per_day: num(form.per_day), per_trip: num(form.per_trip) }, { onSuccess: onDone }) }} />
      </div>
      {row.currency ? <p className="text-xs text-muted">{t('reports.pay.sinceHint')}</p> : null}
    </div>
  )
}

const today = () => { const d = new Date(); return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

/** Выплата месяца: сумма и дата; разница с расчётом переходит на следующий месяц. */
function Payout({ row, month, canPay, money }: { row: PayrollRow; month: string; canPay: boolean; money: (v: string | undefined, c?: string) => string }) {
  const { t } = useTranslation()
  const { date } = useFormat()
  const add = useAddPayout()
  const undo = useDeletePayout()
  const [amount, setAmount] = useState(String(row.to_pay ?? ''))
  const [paidOn, setPaidOn] = useState(today)
  const [undoing, setUndoing] = useState(false)
  const cur = row.currency ?? ''
  if (row.to_pay === null) return null
  const next = (left: number) => (Math.abs(left) < 0.005 ? null
    : <p className="text-sm text-muted">{t(left < 0 ? 'reports.pay.nextDebt' : 'reports.pay.nextUnderpaid', { sum: money(String(Math.abs(left)), cur) })}</p>)
  const noFx = Object.keys(row.no_rate_for)
  if (row.payout) {
    const { id, amount: sum, paid_on } = row.payout
    return (
      <section className="space-y-1" data-testid="payout">
        <div className="flex items-center justify-between gap-2">
          <p className="flex flex-wrap items-center gap-2 text-sm"><Badge tone="success">{t('reports.pay.paid')}</Badge><b className="tabular-nums">{money(String(sum), cur)}</b><span className="text-muted">{date(paid_on)}</span></p>
          {canPay ? <IconButton icon={Trash2} tone="danger" label={t('reports.pay.undoPayout')} onClick={() => { setUndoing(true) }} /> : null}
        </div>
        {next(row.left ?? 0)}
        <ConfirmDialog open={undoing} danger title={t('reports.pay.undoPayout')} message={`${date(paid_on)} · ${money(String(sum), cur)}`} busy={undo.isPending} error={undo.isError ? errorMessage(undo.error, t) : undefined}
          onCancel={() => { setUndoing(false) }} onConfirm={() => { undo.mutate(id, { onSuccess: () => { setUndoing(false) } }) }} />
      </section>
    )
  }
  if (noFx.length > 0) return <Banner kind="warning">{t('reports.pay.payNoFx', { codes: noFx.join(', ') })}</Banner>
  if (row.to_pay <= 0) return next(row.to_pay)
  if (!canPay) return null
  const value = Number(amount.replace(',', '.'))
  return (
    <section className="space-y-2" data-testid="payout">
      {add.isError ? <Banner kind="error">{errorMessage(add.error, t)}</Banner> : null}
      {row.trip_rows.some((r) => r.issues.length > 0) ? <p className="text-sm text-amber-800 dark:text-amber-300">{t('reports.pay.payIssues')}</p> : null}
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1"><TextField label={t('reports.pay.amount', { currency: cur })} inputMode="decimal" value={amount} onChange={(e) => { setAmount(clean(e.target.value)) }} /></div>
        <div className="min-w-0 flex-1"><DateInput label={t('reports.pay.paidOn')} value={paidOn} onChange={setPaidOn} /></div>
        <Button variant="primary" icon={Banknote} aria-label={t('reports.pay.payOut')} title={t('reports.pay.payOut')} disabled={!(value > 0) || paidOn === '' || add.isPending}
          onClick={() => { add.mutate({ driver: row.driver_id, month, amount: amount.replace(',', '.'), expected: String(row.to_pay), paid_on: paidOn }) }} />
      </div>
      {value > 0 ? next(row.to_pay - value) : null}
    </section>
  )
}

/** Расчёт водителя за месяц: рейсы, удержания (авансы помечены) и итог. */
export function PayrollDialog({ row, month, title, onClose }: { row: PayrollRow; month: string; title: string; onClose: () => void }) {
  const { t } = useTranslation()
  const { money: full, date } = useFormat()
  const money = (v: string | undefined, c?: string) => full(v, c).replace(/,00(?=\D|$)/, '')
  const { session } = useSession()
  const can = (p: string) => Boolean(session?.permissions.includes(p))
  const [editing, setEditing] = useState(false)
  const [removing, setRemoving] = useState<PayrollHeld | null>(null)
  const remove = useDeleteAdvance()
  const cur = row.currency ?? ''
  const rateText = [[row.rate.per_km, 'kmShort'], [row.rate.per_day, 'dayShort'], [row.rate.per_trip, 'tripShort']].filter(([v]) => Number(v) > 0).map(([v, k]) => `${money(v, cur)} / ${t(`reports.money.${String(k)}`)}`).join(' + ')
  const total = (label: string, value: number | null, sign = '') => (value ? <div className="flex justify-between gap-2"><dt className="text-muted">{label}</dt><dd className="tabular-nums">{sign}{money(String(value), cur)}</dd></div> : null)
  return (
    <Dialog open fullOnMobile width="max-w-2xl" title={`${row.driver_name} · ${title}`} onClose={onClose}>
      <div className="space-y-4" data-testid="payroll-dialog">
        <section>
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm">{row.currency ? <><span className="text-muted">{t('reports.pay.rate')}: </span>{rateText || t('reports.money.noRate')}</> : <Badge tone="warning">{t('reports.money.noRate')}</Badge>}</p>
            {can('finance.update') && !editing && !row.payout ? <IconButton icon={Pencil} label={t('reports.pay.editRate')} onClick={() => { setEditing(true) }} /> : null}
          </div>
          {editing ? <RateForm row={row} month={month} onDone={() => { setEditing(false) }} /> : null}
        </section>
        {row.trip_rows.length > 0 ? (
          <section>
            <h3 className="mb-1 text-sm font-semibold">{t('reports.pay.trips')}</h3>
            <ul className="divide-y divide-line rounded-card border border-line text-sm">
              {row.trip_rows.map((r) => (
                <li key={r.trip_id} className="space-y-1 p-2">
                  <div className="flex items-start justify-between gap-2">
                    <span className="min-w-0"><Link className="font-medium text-brand-700 hover:underline dark:text-brand-200" to={`/trips/${String(r.trip_id)}`}>{r.trip_number}</Link><span className="text-muted"> · {date(r.completed_on)} · {t('reports.pay.tripWork', { km: r.km.toLocaleString('ru-RU'), days: r.days })}</span></span>
                    {r.amount !== undefined ? <span className="whitespace-nowrap tabular-nums">{money(String(r.amount), cur)}</span> : null}
                  </div>
                  {r.issues.length > 0 ? <p className="text-xs text-amber-800 dark:text-amber-300">{r.issues.map((i) => t(`reports.pay.issue.${i}`)).join(' · ')}</p> : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {row.held.length > 0 ? (
          <section>
            <h3 className="mb-1 text-sm font-semibold">{t('reports.pay.held')}</h3>
            <ul className="divide-y divide-line rounded-card border border-line text-sm">
              {row.held.map((h) => (
                <li key={`${h.kind}-${String(h.id)}`} className="flex items-center justify-between gap-2 p-2">
                  <span className="min-w-0 space-x-1.5"><Badge tone={h.kind === 'shortage' ? 'danger' : h.kind === 'advance' ? 'info' : h.kind === 'own' ? 'success' : 'neutral'}>{t(`reports.pay.kind.${h.kind}`)}</Badge><span className="text-muted">{[date(h.date), h.trip_number, h.note].filter(Boolean).join(' · ')}</span></span>
                  <span className="flex shrink-0 items-center gap-1 text-right tabular-nums">
                    <span>{(h.kind === 'carry' ? h.amount > 0 : h.kind === 'own') ? '+ ' : '− '}{money(String(Math.abs(h.converted ?? h.amount)), h.converted === null ? h.currency : cur)}
                      {h.rate !== null ? <span className="block text-xs text-muted">{money(String(Math.abs(h.amount)), h.currency)} × {h.rate.replace('.', ',')}</span> : null}
                      {row.currency && h.converted === null ? <span className="block text-xs text-amber-800 dark:text-amber-300">{t('reports.pay.noFx')}</span> : null}
                    </span>
                    {h.kind === 'advance' && can('finance.create') ? <IconButton size="sm" tone="danger" icon={Trash2} label={t('reports.pay.removeAdvance')} onClick={() => { setRemoving(h) }} /> : null}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {row.to_pay !== null ? (
          <dl className="space-y-1 rounded-card bg-surface-2 p-3 text-sm">
            <div className="flex justify-between gap-2"><dt className="text-muted">{t('reports.money.accrued')}</dt><dd className="tabular-nums">{money(String(row.accrued ?? 0), cur)}</dd></div>
            {row.carry_total ? total(t(row.carry_total < 0 ? 'reports.pay.debt' : 'reports.pay.underpaid'), Math.abs(row.carry_total), row.carry_total < 0 ? '− ' : '+ ') : null}
            {total(t('reports.money.advances'), row.advances_total, '− ')}
            {total(t('reports.pay.shortages'), row.shortages_total, '− ')}
            {total(t('reports.pay.kind.own'), row.own_total, '+ ')}
            <div className="flex justify-between gap-2 border-t border-line pt-1 text-base font-semibold"><dt>{t('reports.money.toPay')}</dt><dd className={`tabular-nums ${row.to_pay < 0 ? 'text-red-700 dark:text-red-300' : ''}`}>{money(String(row.to_pay), cur)}</dd></div>
          </dl>
        ) : null}
        <Payout key={String(row.to_pay)} row={row} month={month} canPay={can('finance.create')} money={money} />
      </div>
      <ConfirmDialog open={removing !== null} danger title={t('reports.pay.removeAdvance')} message={removing ? `${date(removing.date)} · ${money(String(removing.amount), removing.currency)}` : ''} busy={remove.isPending} error={remove.isError ? errorMessage(remove.error, t) : undefined}
        onCancel={() => { setRemoving(null) }} onConfirm={() => { if (removing) remove.mutate(removing.id, { onSuccess: () => { setRemoving(null) } }) }} />
    </Dialog>
  )
}
