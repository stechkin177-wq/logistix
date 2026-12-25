import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useSession } from '../../shared/auth/useSession'
import { useFormat } from '../../shared/format/useFormat'
import { financePeriodQuery, usePeriod } from '../dashboard/profitPeriod'
import { useFinanceSummary } from './hooks'

/** Прибыль периода до начала полной прибыли: общий доход и расход из операций, маржа. */
export function OldProfit() {
  const { t } = useTranslation()
  const { money } = useFormat()
  const { session } = useSession()
  const [period] = usePeriod()
  const f = useFinanceSummary(true, financePeriodQuery(period, session?.company.timezone ?? 'UTC') ?? undefined).data
  if (!f) return null
  const negative = Number(f.month_profit_kzt) < 0
  const i = Math.max(0, Number(f.income_kzt ?? 0))
  const e = Math.max(0, Number(f.expense_kzt ?? 0))
  return (
    <div className="rounded-card border border-line bg-surface p-5 shadow-card">
      <p className="text-xs font-medium text-muted">{t('dashboard.profit')}</p>
      <p className={`mt-1 whitespace-nowrap text-3xl font-bold tabular-nums tracking-tight md:text-4xl ${negative ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}`}>{money(f.month_profit_kzt, f.currency)}</p>
      {f.month_margin_pct === null ? null : <p className="mt-2 inline-block rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">{t('dashboard.marginInline', { value: money(f.month_margin_pct) })}</p>}
      {f.income_kzt !== undefined && f.expense_kzt !== undefined ? (
        <div className="mt-4 space-y-2 text-sm text-muted">
          <div className="h-2 overflow-hidden rounded-full bg-red-100 dark:bg-red-950" aria-hidden="true">
            <div className="h-full rounded-full bg-emerald-500" style={{ width: `${String(i + e > 0 ? Math.round((i / (i + e)) * 100) : 0)}%` }} />
          </div>
          <Link to="/finance?tab=incomes" className="flex justify-between gap-3 hover:text-ink"><span>{t('dashboard.totalIncome')}</span> <span className="font-medium text-ink tabular-nums">{money(f.income_kzt, f.currency)}</span></Link>
          <Link to="/finance?tab=expenses" className="flex justify-between gap-3 hover:text-ink"><span>{t('dashboard.totalExpense')}</span> <span className="font-medium text-ink tabular-nums">{money(f.expense_kzt, f.currency)}</span></Link>
        </div>
      ) : null}
    </div>
  )
}
