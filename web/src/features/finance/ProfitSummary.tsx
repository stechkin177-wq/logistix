import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { HaulBadge } from '../company/HaulBadge'
import { useHaul } from '../company/haul'
import { dmy, pct, useCostName, useProfitTitles, useShortMoney, type FullProfit } from './profit'

function Row({ label, note, value }: { label: ReactNode; note?: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="min-w-0">{label}{note ? <span className="block text-xs text-muted first-letter:lowercase">{note}</span> : null}</dt>
      <dd className="shrink-0 whitespace-nowrap font-medium tabular-nums">{value}</dd>
    </div>
  )
}

const some = (v: string) => Number(v) !== 0
const names = (list: string[]) => list.slice(0, 4).map((n) => n.toLowerCase()).join(', ')

/** Полная прибыль периода: крупная сумма, рентабельность и из чего она сложилась - по типу компании. */
export function ProfitSummary({ data }: { data: FullProfit }) {
  const { t } = useTranslation()
  const short = useShortMoney()
  const costName = useCostName()
  const { mixed, onlyOwn } = useHaul()
  const title = useProfitTitles(data.period_from, data.period_to).profit
  const { own, hired, rest } = data.parts
  const sides = Math.max(0, Number(own.profit)) + Math.max(0, Number(hired.profit))
  const carrierPay = data.costs.filter((c) => c.kind === 'carrier').reduce((a, c) => a + Number(c.value), 0)
  const formula = (p: typeof own) => [
    short(p.income),
    ...(some(p.trip_costs) ? [t('finance.profit.minusTrips', { value: short(p.trip_costs) })] : []),
    ...(some(p.other_costs) ? [t('finance.profit.minusOther', { value: short(p.other_costs) })] : []),
  ].join(' − ')

  return (
    <div className="rounded-card border border-line bg-surface p-5 shadow-card" data-testid="profit-summary">
      <p className="text-sm font-semibold">{title}</p>
      <p className={`mt-1 whitespace-nowrap text-3xl font-bold tabular-nums tracking-tight md:text-4xl ${Number(data.profit) < 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}`}>{short(data.profit, data.currency)}</p>
      {data.margin_pct === null ? null : <p className="mt-1 text-sm text-muted">{t('reports.tripMoney.margin', { pct: pct(data.margin_pct) })}</p>}
      {mixed && sides > 0 ? (
        <div className="mt-3 flex h-2 overflow-hidden rounded-full" aria-hidden="true">
          <span className="bg-brand-500" style={{ width: `${String((Math.max(0, Number(own.profit)) / sides) * 100)}%` }} />
          <span className="flex-1 bg-amber-400" />
        </div>
      ) : null}
      <dl className="mt-3 space-y-2 border-t border-line pt-3 text-sm">
        {mixed ? (
          <>
            <Row label={<HaulBadge haul="own" />} note={formula(own)} value={short(own.profit)} />
            <Row label={<HaulBadge haul="hired" />} note={`${short(hired.income)}${some(hired.trip_costs) ? ` − ${short(hired.trip_costs)}` : ''}`} value={short(hired.profit)} />
            {some(rest.profit) || some(rest.income) ? <Row label={t('finance.profit.rest')} note={formula(rest)} value={short(rest.profit)} /> : null}
          </>
        ) : onlyOwn ? (
          <>
            <Row label={t('reports.tripMoney.income')} value={short(data.income)} />
            <Row label={t('finance.profit.tripCosts')} note={names(data.costs.map(costName))} value={short(data.trip_costs)} />
            {some(data.other_costs) ? <Row label={t('finance.profit.noTrip')} note={names(data.other.map((o) => o.title))} value={short(data.other_costs)} /> : null}
          </>
        ) : (
          <>
            <Row label={t('finance.profit.clientPrices')} value={short(data.income)} />
            <Row label={t('finance.profit.carrierPays')} value={short(carrierPay.toFixed(2))} />
            {(() => {
              const other = (Number(data.trip_costs) + Number(data.other_costs) - carrierPay).toFixed(2)
              return some(other) ? <Row label={t('finance.profit.otherCosts')} value={short(other)} /> : null
            })()}
          </>
        )}
        {data.old ? <Row label={t('finance.profit.old', { date: dmy(data.old.to) })} note={`${short(data.old.income)} − ${short(data.old.cost)}`} value={short(data.old.profit)} /> : null}
      </dl>
      <NoFx sums={data.no_fx} />
      <SalaryTwice value={data.salary_twice} />
    </div>
  )
}

/** Зарплата начислена по рейсам и ещё раз внесена общим расходом. */
export function SalaryTwice({ value }: { value?: string }) {
  const { t } = useTranslation()
  const short = useShortMoney()
  if (!value || Number(value) === 0) return null
  return <p className="mt-2 text-xs text-amber-800 dark:text-amber-300">{t('finance.profit.salaryTwice', { sum: short(value) })}</p>
}

/** Суммы, которые не вошли в прибыль: на их дату нет курса. */
export function NoFx({ sums }: { sums: Record<string, string> }) {
  const { t } = useTranslation()
  const short = useShortMoney()
  const list = Object.entries(sums)
  if (list.length === 0) return null
  return <p className="mt-2 text-xs text-amber-800 dark:text-amber-300">{t('reports.tripMoney.issue.no_fx', { sums: list.map(([c, v]) => short(v, c)).join(', ') })}</p>
}
