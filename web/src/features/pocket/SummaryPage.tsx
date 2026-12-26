import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { errorMessage } from '../../shared/api/errors'
import { useFormat } from '../../shared/format/useFormat'
import { Banner } from '../../shared/ui/Banner'
import { Card } from '../../shared/ui/Card'
import { Spinner } from '../../shared/ui/Spinner'
import { MonthSwitch } from './MonthSwitch'
import { OtherCurrencies } from './OtherCurrencies'
import { useSummary } from './hooks'
import { currentMonth } from './usePocket'

/** «Итоги»: доход, расходы и прибыль месяца, расход топлива на 100 км, стоимость километра, прибыль по рейсам. */
export function SummaryPage() {
  const { t } = useTranslation()
  const { money } = useFormat()
  const [month, setMonth] = useState(currentMonth())
  const summary = useSummary(month)
  const s = summary.data
  const profit = Number(s?.profit ?? 0)
  return (
    <div className="space-y-3">
      <h1 className="text-lg font-semibold">{t('driver.tabs.summary')}</h1>
      <MonthSwitch month={month} onChange={setMonth} />
      {summary.isPending ? <Spinner /> : null}
      {summary.isError ? <Banner kind="error">{errorMessage(summary.error, t)}</Banner> : null}
      {s ? (
        <>
          <Card className="space-y-1 p-3">
            <p className="text-xs text-muted">{t('pocket.summary.profit')}</p>
            <p className={`text-3xl font-extrabold ${profit < 0 ? 'text-red-700' : 'text-green-700'}`} data-testid="profit">{profit > 0 ? '+ ' : ''}{money(s.profit, s.currency)}</p>
            <div className="flex justify-between border-t border-line pt-1 text-sm"><span>{t('pocket.summary.income', { count: s.trips_count })}</span><b>{money(s.income, s.currency)}</b></div>
            <div className="flex justify-between text-sm"><span>{t('pocket.summary.expenses')}</span><b className="text-red-700">- {money(s.expenses, s.currency)}</b></div>
            <OtherCurrencies rows={s.other} />
          </Card>
          <Card className="grid grid-cols-2 gap-3 p-3">
            <div><p className="text-xs text-muted">{t('pocket.summary.fuel100')}</p><p className="text-xl font-extrabold">{s.fuel_per_100km ? `${s.fuel_per_100km.replace(/\.00$/, '')} ${t('pocket.summary.liters')}` : '-'}</p></div>
            <div><p className="text-xs text-muted">{t('pocket.summary.costKm')}</p><p className="text-xl font-extrabold">{s.cost_per_km ? money(s.cost_per_km, s.currency) : '-'}</p></div>
            <p className="col-span-2 text-xs text-muted">{t('pocket.summary.km', { km: s.km })}</p>
          </Card>
          {s.trips.length > 0 ? (
            <Card className="divide-y divide-line px-3">
              <p className="py-2 text-xs text-muted">{t('pocket.summary.byTrips')}</p>
              {s.trips.map((tr) => (
                <Link key={tr.id} to={`/driver/trips/${String(tr.id)}`} className="flex items-center justify-between gap-2 py-2 text-sm" data-testid="summary-trip">
                  <span className="min-w-0"><span className="block truncate">{tr.route || tr.number}</span><span className="block text-xs text-muted">{tr.number}</span></span>
                  <b className={Number(tr.profit) < 0 ? 'text-red-700' : 'text-green-700'}>{Number(tr.profit) > 0 ? '+ ' : ''}{money(tr.profit)}</b>
                </Link>
              ))}
            </Card>
          ) : <p className="text-sm text-muted">{t('pocket.summary.noTrips')}</p>}
        </>
      ) : null}
    </div>
  )
}
