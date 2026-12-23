import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { errorMessage } from '../../shared/api/errors'
import { useFormat } from '../../shared/format/useFormat'
import { Banner } from '../../shared/ui/Banner'
import { Card } from '../../shared/ui/Card'
import { Spinner } from '../../shared/ui/Spinner'
import { useTripMoney } from './hooks'
import type { TripSalary } from './types'
import { pct } from '../finance/profit'

const WARN = 'text-amber-800 dark:text-amber-300'

function Row({ label, note, value, strong }: { label: ReactNode; note?: ReactNode; value: ReactNode; strong?: boolean }) {
  return (
    <div className={`flex items-start justify-between gap-3 ${strong ? 'font-semibold' : ''}`}>
      <dt className="min-w-0">{label}{note ? <span className="block text-xs font-normal text-muted">{note}</span> : null}</dt>
      <dd className="shrink-0 whitespace-nowrap tabular-nums">{value}</dd>
    </div>
  )
}

/** Деньги рейса: доход, расходы вместе с зарплатой водителя и прибыль. Считает сервер. */
export function TripMoneyBlock({ tripId, hired = false }: { tripId: number; hired?: boolean }) {
  const { t } = useTranslation()
  const { money: full } = useFormat()
  const query = useTripMoney(tripId)
  if (query.isError) return <Banner kind="error">{errorMessage(query.error, t)}</Banner>
  if (!query.data) return <Spinner label={t('table.loading')} />
  const d = query.data
  const money = (v: string, c = d.currency) => full(v, c).replace(/,00(?=\D|$)/, '')
  const sums = (s: Record<string, string> = {}) => Object.entries(s).map(([c, v]) => money(v, c)).join(' + ')

  const salaryRow = (s: TripSalary) => {
    if (s.state === 'off') return null
    const label = t('reports.tripMoney.salary')
    if (s.state !== 'ok') {
      const text = t(`reports.tripMoney.state.${s.state}`)
      return <Row label={label} note={s.state === 'no_rate' ? <Link className={`underline ${WARN}`} to="/reports?tab=payroll">{text}</Link> : text} value="—" />
    }
    const parts = [
      Number(s.per_km) > 0 ? t('reports.tripMoney.km', { km: s.km.toLocaleString('ru-RU'), rate: money(s.per_km, s.currency) }) : '',
      Number(s.per_day) > 0 ? t('reports.tripMoney.days', { days: s.days, rate: money(s.per_day, s.currency) }) : '',
      Number(s.per_trip) > 0 ? t('reports.tripMoney.trip', { rate: money(s.per_trip, s.currency) }) : '',
    ].filter(Boolean).join(' + ')
    const issues = [...s.issues.map((i) => t(`reports.pay.issue.${i}`)), ...(s.value === null ? [t('reports.tripMoney.state.no_fx')] : [])]
    return (
      <Row label={label} value={s.value === null ? '—' : money(s.value)}
        note={<>{parts}{issues.length > 0 ? <span className={`block ${WARN}`}>{issues.join(' · ')}</span> : null}</>} />
    )
  }
  const empty = d.costs.length === 0 && (d.salary === null || d.salary.state === 'off')
  return (
    <Card className="max-w-2xl p-4" data-testid="trip-money">
      <dl className="space-y-2 text-sm">
        <Row strong label={t(hired ? 'reports.tripMoney.clientPrice' : 'reports.tripMoney.income')} value={money(d.income_total)} />
        {d.income.map((o) => (
          <Row key={o.order_id} label={<Link className="name-link" to={`/orders/${String(o.order_id)}`}>{o.order_number}</Link>}
            note={o.parts > 1 ? t('reports.tripMoney.share', { parts: o.parts }) : undefined} value={money(o.value)} />
        ))}
        <div className="border-t border-line pt-2"><Row strong label={t('reports.tripMoney.costs')} value={money(d.costs_total)} /></div>
        {d.costs.map((c) => (
          <Row key={`${c.kind}-${c.title}`} label={c.kind === 'expense' ? c.title : t(`reports.tripMoney.${c.kind === 'carrier' ? 'carrierPay' : c.kind}`)} value={money(c.value)} />
        ))}
        {d.salary ? salaryRow(d.salary) : null}
        {empty ? <p className="text-muted">{t('reports.tripMoney.none')}</p> : null}
        {d.profit !== null ? (
          <div className="border-t border-line pt-2 text-base">
            <Row strong label={t('reports.tripMoney.profit')} note={d.margin_pct !== null ? t('reports.tripMoney.margin', { pct: pct(d.margin_pct) }) : undefined}
              value={<span className={Number(d.profit) < 0 ? 'text-red-700 dark:text-red-300' : ''}>{money(d.profit)}</span>} />
          </div>
        ) : null}
      </dl>
      {d.issues.length > 0 ? (
        <ul className={`mt-3 space-y-1 border-t border-line pt-3 text-sm ${WARN}`}>
          {d.issues.map((i) => <li key={i.code}>{t(`reports.tripMoney.issue.${i.code}`, { sums: sums(i.sums) })}</li>)}
        </ul>
      ) : null}
    </Card>
  )
}
