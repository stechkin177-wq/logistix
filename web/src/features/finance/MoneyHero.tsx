import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useSession } from '../../shared/auth/useSession'
import { PeriodPicker } from '../dashboard/PeriodPicker'
import { financePeriodQuery, usePeriod } from '../dashboard/profitPeriod'
import { DebtsExcludedHint } from './DebtsExcludedHint'
import { useFinanceSummary } from './hooks'
import { pct, useProfit, useProfitTitles, useShortMoney } from './profit'
import { ProfitChart, useProfitMonths } from './ProfitChart'
import { NoFx } from './ProfitSummary'

/** Тёмная шапка дашборда: прибыль крупно, рядом сравнение, ниже - график. bleed - во всю ширину телефона под верхней полосой. */
export function DarkHero({ title, value, negative = false, to, change, note, bleed = false, under = false, children }: {
  title: string; value: string; negative?: boolean; to?: string; change?: ReactNode; note?: string
  bleed?: boolean
  /** Снизу на шапку заходят белые карточки. */
  under?: boolean
  children?: ReactNode
}) {
  const head = (
    <>
      <span className="block text-sm text-slate-300">{title}</span>
      <span className={`mt-0.5 block whitespace-nowrap text-[2rem] font-bold leading-tight tracking-tight tabular-nums md:text-4xl ${negative ? 'text-red-300' : 'text-white'}`}>{value}</span>
    </>
  )
  return (
    <div data-testid="money-hero" className={`bg-[#0b1430] text-white dark:bg-[#111c3d] ${bleed ? '-mx-3 -mt-3 px-4 pt-4' : 'rounded-card px-4 pt-4 md:px-5'} ${under ? 'pb-12' : 'pb-4'}`}>
      <div className="flex items-start justify-between gap-3">
        {to ? <Link to={to} className="min-w-0">{head}</Link> : <div className="min-w-0">{head}</div>}
        <div className="flex shrink-0 flex-col items-end gap-2">
          <PeriodPicker dark />
          {change}
        </div>
      </div>
      {note ? <p className="mt-0.5 text-xs text-slate-300">{note}</p> : null}
      {children}
    </div>
  )
}

function Debt({ label, value, to, sub, subTo, alarm = false }: { label: string; value: string; to: string; sub?: string; subTo?: string; alarm?: boolean }) {
  return (
    <div className="relative min-w-0 rounded-card border border-line bg-surface px-3 py-3 shadow-card transition-colors hover:border-brand-400 md:px-4">
      <Link to={to} className="block after:absolute after:inset-0 after:rounded-card">
        <span className="block text-sm text-muted">{label}</span>
        <span className={`block whitespace-nowrap text-[17px] font-bold leading-snug tracking-tight tabular-nums md:text-2xl ${alarm ? 'text-red-700 dark:text-red-400' : 'text-ink'}`}>{value}</span>
      </Link>
      {sub ? subTo
        ? <Link to={subTo} className="relative z-10 block text-[13px] tabular-nums text-red-700 dark:text-red-400">{sub}</Link>
        : <span className="block text-[13px] text-muted">{sub}</span> : null}
    </div>
  )
}

/**
 * «Деньги» дашборда: прибыль периода с графиком за полгода и две карточки - сколько должны нам и сколько мы.
 * Одинаково на телефоне и компьютере. Разбор прибыли («из чего сложилась») - на отдельной странице по нажатию.
 */
export function MoneyHero({ bleed = false }: { bleed?: boolean }) {
  const { t } = useTranslation()
  const short = useShortMoney()
  const { session, hasModule } = useSession()
  const [period] = usePeriod()
  const finance = useFinanceSummary(true, financePeriodQuery(period, session?.company.timezone ?? 'UTC') ?? undefined).data
  const profit = useProfit()
  const months = useProfitMonths().data
  const full = profit.data?.full ? profit.data : null
  const title = useProfitTitles(full?.period_from ?? finance?.period_from, full?.period_to ?? finance?.period_to).profit
  // что показывать, зависит от даты начала полной прибыли: ждём ответ, чтобы цифра не менялась на глазах
  if (!finance || profit.isLoading) return <div className={`h-64 animate-pulse bg-[#0b1430] dark:bg-[#111c3d] ${bleed ? '-mx-3 -mt-3' : 'rounded-card'}`} aria-hidden="true" />

  const amount = full ? full.profit : finance.month_profit_kzt
  const currency = full ? full.currency : finance.currency
  const margin = full ? full.margin_pct : finance.month_margin_pct
  const before = months && period.preset === 'month' && months.currency === currency ? months.prev_same_days : null
  const delta = before && Number(before.profit) > 0 ? Math.round((Number(amount) / Number(before.profit) - 1) * 100) : null
  const change = before && delta !== null && Math.abs(delta) < 1000 ? (
    <span title={t('dashboard.hero.changeHint', { date: before.to.split('-').reverse().join('.'), value: short(before.profit, currency) })}
      className={`rounded-full px-2.5 py-1 text-[13px] font-semibold leading-none tabular-nums ${delta >= 0 ? 'bg-emerald-400/15 text-emerald-300' : 'bg-red-400/20 text-red-200'}`}>
      {delta > 0 ? '+' : delta < 0 ? '−' : ''}{Math.abs(delta)}%<span className="sr-only"> {t('dashboard.hero.change')}</span>
    </span>
  ) : null

  const base = finance.base_currency
  const cur = base ?? finance.debts_currency ?? finance.currency
  const debt = (base ? finance.client_debt_base : finance.client_debt_kzt) ?? '0'
  const overdue = (base ? finance.overdue_base : finance.overdue_kzt) ?? '0'
  const payable = (base ? finance.payable_base : finance.payable_kzt) ?? '0'
  const late = Number(overdue) > 0
  const overdueTo = '/finance?tab=invoices&status=overdue&direction=out'
  return (
    <section aria-label={t('finance.summaryTitle')} className="space-y-3">
      <DarkHero bleed={bleed} under title={title} value={short(amount, currency)} negative={Number(amount) < 0} to="/finance/profit" change={change}
        note={margin === null ? undefined : t('dashboard.marginInline', { value: pct(margin) })}>
        {months ? <ProfitChart data={months} /> : null}
      </DarkHero>
      <div className={`relative !-mt-10 grid grid-cols-2 gap-2.5 md:gap-4 ${bleed ? '' : 'px-3 md:px-5'}`}>
        <Debt label={t('dashboard.hero.owedToUs')} value={short(debt, cur)} to="/finance?tab=debts"
          sub={hasModule('forwarding') ? (late ? t('dashboard.hero.overdue', { value: short(overdue) }) : t('dashboard.hero.noOverdue')) : t('dashboard.hero.clients')}
          subTo={hasModule('forwarding') && late ? overdueTo : undefined} />
        {hasModule('forwarding')
          ? <Debt label={t('dashboard.hero.weOwe')} value={short(payable, cur)} to="/finance?tab=debts&kind=carriers" sub={t('dashboard.hero.carriers')} />
          : <Debt label={t('finance.tiles.overdue')} value={short(overdue, cur)} to={overdueTo} alarm={late} sub={late ? t('dashboard.hero.overdueHint') : t('dashboard.hero.noOverdue')} />}
      </div>
      {base ? (
        <dl className="flex flex-wrap gap-x-5 gap-y-1 px-1 text-xs text-muted">
          {([['finance.fx.dashboardRealized', finance.fx_realized_base, '/finance?tab=payments'], ['finance.fx.dashboardUnrealized', finance.fx_unrealized_base, '/finance?tab=debts']] as const).map(([key, value, to]) => (
            <Link key={key} to={to} className="hover:text-ink">{t(key)}: <span className="font-medium tabular-nums text-ink">{short(value ?? '0', base)}</span></Link>
          ))}
        </dl>
      ) : null}
      {full ? <NoFx sums={full.no_fx} /> : null}
      {period.preset !== 'month' ? <p className="px-1 text-xs text-muted">{t('dashboard.debtsAsOfEnd')}</p> : null}
      {base ? <DebtsExcludedHint excluded={finance.debts_excluded} /> : null}
      {finance.fx_realized_partial ? <p className="px-1 text-xs text-amber-700 dark:text-amber-300">{t('finance.fx.realizedPartial')}</p> : null}
      {finance.is_partial ? <p className="px-1 text-xs text-amber-700 dark:text-amber-300">{t('finance.summaryPartial')}</p> : null}
    </section>
  )
}
