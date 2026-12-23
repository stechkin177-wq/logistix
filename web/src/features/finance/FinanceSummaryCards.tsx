import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useFormat } from '../../shared/format/useFormat'
import { useSession } from '../../shared/auth/useSession'
import { PeriodPicker } from '../dashboard/PeriodPicker'
import { financePeriodQuery, usePeriod } from '../dashboard/profitPeriod'
import { DebtsExcludedHint } from './DebtsExcludedHint'
import { useFinanceSummary } from './hooks'
import { ProfitSummary } from './ProfitSummary'
import { useProfit } from './profit'

/** Доля дохода в сумме «доход + расход» для полоски под прибылью. */
const incomeShare = (income: string, expense: string) => {
  const i = Math.max(0, Number(income))
  const e = Math.max(0, Number(expense))
  return i + e > 0 ? Math.round((i / (i + e)) * 100) : 0
}

/** Главная цифра: прибыль крупно, маржа плашкой; children - полоска «доход / расход». */
export function ProfitHero({ value, negative = false, margin, to, children }: { value: string; negative?: boolean; margin?: string; to?: string; children?: ReactNode }) {
  const { t } = useTranslation()
  const head = (
    <>
      <p className="text-xs font-medium text-muted">{t('dashboard.profit')}</p>
      <p className={`mt-1 whitespace-nowrap text-3xl font-bold tabular-nums tracking-tight md:text-4xl ${negative ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}`}>{value}</p>
    </>
  )
  return (
    <div className="rounded-card border border-line bg-surface p-5 shadow-card">
      {to ? <Link to={to} className="block">{head}</Link> : head}
      {margin ? <p className="mt-2 inline-block rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">{margin}</p> : null}
      {children}
    </div>
  )
}

function Row({ label, value, to }: { label: string; value: string; to: string }) {
  return (
    <Link to={to} className="flex flex-1 items-center justify-between gap-3 py-3 text-sm transition-colors hover:text-brand-700">
      <span className="text-muted">{label}</span>
      <span className="whitespace-nowrap font-semibold tabular-nums">{value}</span>
    </Link>
  )
}

const ruDate = (iso: string) => iso.split('-').reverse().join('.')

/**
 * Финансовые показатели за выбранный период: общий доход, общий расход, прибыль с маржой, просрочено,
 * долг клиентов и к оплате перевозчикам (долги - на конец периода). Период выбирается значком-фильтром
 * (PeriodPicker) и действует на дашборде и в «Финансах» одинаково. withFx добавляет курсовые разницы.
 */
export function FinanceSummaryCards({ withFx = false, className = '' }: { withFx?: boolean; className?: string }) {
  const { t } = useTranslation()
  const { money } = useFormat()
  const { session, hasModule } = useSession()
  const [period] = usePeriod()
  const finance = useFinanceSummary(true, financePeriodQuery(period, session?.company.timezone ?? 'UTC') ?? undefined).data
  const profit = useProfit()
  // вид карточки зависит от даты начала полной прибыли: ждём ответ, чтобы цифра не менялась на глазах
  if (!finance || profit.isLoading) return null
  const base = finance.base_currency
  const debtsCur = base ?? finance.debts_currency ?? finance.currency
  const debt = base ? finance.client_debt_base : finance.client_debt_kzt
  const overdue = base ? finance.overdue_base : finance.overdue_kzt
  const payable = base ? finance.payable_base : finance.payable_kzt
  const range = finance.period_from && finance.period_to ? `${ruDate(finance.period_from)} – ${ruDate(finance.period_to)}` : null
  return (
    <section aria-label={t('finance.summaryTitle')} className={`space-y-2 ${className}`}>
      <div className="flex items-center justify-between gap-x-3">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <h2 className="text-sm font-semibold">{t('dashboard.moneyTitle')}</h2>
          {range && period.preset !== 'custom' ? <p className="text-xs text-muted">{range}</p> : null}
        </div>
        <PeriodPicker labelAlways />
      </div>
      <div className="grid items-stretch gap-3 md:gap-5 lg:grid-cols-[minmax(0,26rem)_minmax(0,28rem)]">
        {profit.data?.full ? <ProfitSummary data={profit.data} /> : <ProfitHero
          value={money(finance.month_profit_kzt, finance.currency)}
          negative={Number(finance.month_profit_kzt) < 0}
          margin={finance.month_margin_pct === null ? undefined : t('dashboard.marginInline', { value: money(finance.month_margin_pct) })}
          to="/finance?tab=operations"
        >
          {finance.income_kzt !== undefined && finance.expense_kzt !== undefined ? (
            <div className="mt-4 space-y-1.5">
              <div className="h-2 overflow-hidden rounded-full bg-red-100 dark:bg-red-950" aria-hidden="true">
                <div className="h-full rounded-full bg-emerald-500" style={{ width: `${String(incomeShare(finance.income_kzt, finance.expense_kzt))}%` }} />
              </div>
              <div className="space-y-1 pt-1 text-sm text-muted">
                <Link to="/finance?tab=incomes" className="flex justify-between gap-3 hover:text-ink">
                  <span>{t('dashboard.totalIncome')}</span> <span className="font-medium text-ink tabular-nums">{money(finance.income_kzt, finance.currency)}</span>
                </Link>
                <Link to="/finance?tab=expenses" className="flex justify-between gap-3 hover:text-ink">
                  <span>{t('dashboard.totalExpense')}</span> <span className="font-medium text-ink tabular-nums">{money(finance.expense_kzt, finance.currency)}</span>
                </Link>
              </div>
            </div>
          ) : null}
        </ProfitHero>}
        <div className="flex flex-col divide-y divide-line rounded-card border border-line bg-surface px-4 shadow-card">
          <Row label={t('finance.dashboard.overdue')} value={money(overdue, debtsCur)} to="/finance?tab=invoices&status=overdue&direction=out" />
          <Row label={t('finance.dashboard.clientDebt')} value={money(debt, debtsCur)} to="/finance?tab=debts" />
          {hasModule('forwarding') ? <Row label={t('finance.dashboard.payable')} value={money(payable, debtsCur)} to="/finance?tab=debts&kind=carriers" /> : null}
          {withFx && base ? (
            <>
              <Row label={t('finance.fx.dashboardRealized')} value={money(finance.fx_realized_base, base)} to="/finance?tab=payments" />
              <Row label={t('finance.fx.dashboardUnrealized')} value={money(finance.fx_unrealized_base, base)} to="/finance?tab=debts" />
            </>
          ) : null}
        </div>
      </div>
      {period.preset !== 'month' ? <p className="text-xs text-muted">{t('dashboard.debtsAsOfEnd')}</p> : null}
      {base ? <DebtsExcludedHint excluded={finance.debts_excluded} /> : null}
      {withFx && finance.fx_realized_partial ? <p className="text-xs text-amber-700 dark:text-amber-300">{t('finance.fx.realizedPartial')}</p> : null}
      {finance.is_partial ? <p className="text-xs text-amber-700 dark:text-amber-300">{t('finance.summaryPartial')}</p> : null}
    </section>
  )
}
