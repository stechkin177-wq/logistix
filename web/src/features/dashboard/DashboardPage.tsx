import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { errorMessage } from '../../shared/api/errors'
import type { DashboardSummary } from '../../shared/api/types'
import { useCanWrite } from '../../shared/auth/useCanWrite'
import { useFormat } from '../../shared/format/useFormat'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { EmptyState } from '../../shared/ui/EmptyState'
import { Building2, CircleCheck, Package, Truck, TriangleAlert } from '../../shared/ui/icons'
import type { LucideIcon } from '../../shared/ui/icons'
import { ExcludedHint } from '../../shared/ui/ExcludedHint'
import { Spinner } from '../../shared/ui/Spinner'
import { useSession } from '../../shared/auth/useSession'
import { FinanceSummaryCards, ProfitHero } from '../finance/FinanceSummaryCards'
import { useDashboardSummary } from './hooks'
import { PeriodPicker } from './PeriodPicker'
import { periodQuery, usePeriod } from './profitPeriod'
import { PageHeader } from '../../shared/ui/PageHeader'
import { LayoutDashboard } from '../../shared/ui/icons'
import { SetupPrompt } from '../welcome/SetupPrompt'
import { NewOrderLink } from '../orders/components/NewOrderLink'

/** Показатель «Работы» таблеткой: значок, подпись и число; динамика «+N за 30 дней» - отдельной ссылкой рядом. */
function Pill({ icon: Icon, label, value, to, sub, subTo }: { icon: LucideIcon; label: string; value: number; to: string; sub?: string; subTo?: string }) {
  return (
    <div className="inline-flex h-10 items-center gap-2 rounded-full border border-line bg-surface pl-3.5 pr-4 shadow-sm transition-colors hover:border-brand-400 max-sm:w-full">
      <Link to={to} className="inline-flex items-baseline gap-2 text-sm max-sm:flex-1">
        <Icon className="size-4 shrink-0 self-center text-muted/70" aria-hidden="true" />
        <span className="text-muted">{label}</span>
        <span className="text-base font-semibold tabular-nums max-sm:ml-auto">{value}</span>
      </Link>
      {sub && subTo ? <Link to={subTo} className="whitespace-nowrap text-xs font-medium text-emerald-600 hover:underline dark:text-emerald-400">{sub}</Link> : null}
    </div>
  )
}

function StatusBars({ data }: { data: DashboardSummary }) {
  const { t } = useTranslation()
  const max = Math.max(0, ...data.orders_by_status.map((s) => s.count))
  return (
    <section aria-labelledby="by-status" className="rounded-card border border-line bg-surface p-4 shadow-card">
      <h2 id="by-status" className="mb-2 text-sm font-semibold">
        {t('dashboard.byStatus')}
      </h2>
      <ul className="space-y-1.5">
        {data.orders_by_status.map((row) => (
          <li key={row.status_id}>
            <Link to={`/orders?status=${row.status_id}`} className="grid grid-cols-[8rem_1fr_2.5rem] items-center gap-2 text-sm name-link-host">
              <span className="name-link truncate">{row.status}</span>
              <span className="h-2 rounded bg-slate-100 dark:bg-slate-800" aria-hidden="true">
                <span
                  className="block h-2 rounded bg-brand-500"
                  style={{ width: max > 0 ? `${String((row.count / max) * 100)}%` : '0%' }}
                />
              </span>
              <span className="text-right tabular-nums">{row.count}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

type TopCarrierRow = NonNullable<DashboardSummary['top_carriers']>[number]

/** Топ перевозчиков за 30 дней (только при модуле forwarding: иначе сервер не отдаёт top_carriers): полоса пропорциональна сумме (без finance.view - числу рейсов); строка ведёт в рейсы перевозчика. */
function TopCarriers({ data, rows }: { data: DashboardSummary; rows: TopCarrierRow[] }) {
  const { t } = useTranslation()
  const { money } = useFormat()
  const weight = (r: TopCarrierRow) => (r.amount === null ? r.trips : Number(r.amount))
  const max = Math.max(0, ...rows.map(weight))
  return (
    <section aria-labelledby="top-carriers" className="rounded-card border border-line bg-surface p-4 shadow-card">
      <h2 id="top-carriers" className="mb-2 text-sm font-semibold">
        {t('dashboard.topCarriers')}
      </h2>
      {rows.length === 0 ? (
        <p className="text-sm text-muted">{t('dashboard.topCarriersEmpty')}</p>
      ) : (
        <ul className="space-y-1.5">
          {rows.map((row) => (
            <li key={row.carrier_id}>
              <Link to={`/trips?carrier=${String(row.carrier_id)}`} className="grid grid-cols-[8rem_1fr_7rem] items-center gap-2 text-sm name-link-host">
                <span className="name-link truncate">{row.name}</span>
                <span className="h-2 rounded bg-slate-100 dark:bg-slate-800" aria-hidden="true">
                  <span className="block h-2 rounded bg-brand-500" style={{ width: max > 0 ? `${String((weight(row) / max) * 100)}%` : '0%' }} />
                </span>
                <span className="text-right tabular-nums">
                  {row.amount === null ? t('dashboard.tripsCount', { count: row.trips }) : money(row.amount, data.top_carriers_currency ?? undefined)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export function DashboardPage() {
  const { t } = useTranslation()
  const { money } = useFormat()
  const canCreate = useCanWrite('orders.create')
  const { hasPermission, hasModule, session } = useSession()
  const [period] = usePeriod()
  const query = useDashboardSummary(true, periodQuery(period, session?.company.timezone ?? 'UTC') ?? undefined)
  const canFinance = hasPermission('finance.view') && hasModule('finance')
  const data = query.data
  // без модуля финансов остаётся прибыль из сводки заказов (за тот же период)
  const profitOnly = !canFinance && data !== undefined && data.month_profit !== null

  // готовые фильтры списка заказов: активные - все статусы «в работе», завершённые - статус completed
  const statusLink = (pick: (r: DashboardSummary['orders_by_status'][number]) => boolean) =>
    data ? `/orders?status=${data.orders_by_status.filter(pick).map((r) => r.status_id).join(',')}` : '/orders'
  const trendLink = (kind: 'clients' | 'carriers') => `/${kind}?created_from=${data?.trend_since ?? ''}`
  const trend = (count: number) => (count > 0 ? t('dashboard.newInDays', { count }) : undefined)

  const empty =
    data !== undefined &&
    data.active_orders === 0 &&
    data.completed_orders === 0 &&
    data.clients === 0 &&
    data.carriers === 0 &&
    data.orders_by_status.every((s) => s.count === 0)

  return (
    <div className="space-y-4">
      <PageHeader icon={LayoutDashboard} title={t('nav.dashboard')} />
      <SetupPrompt />
      {query.isPending ? <Spinner label={t('common.loading')} /> : null}
      {query.isError ? (
        <div className="space-y-2">
          <Banner kind="error">{errorMessage(query.error, t)}</Banner>
          <Button onClick={() => void query.refetch()}>{t('common.retry')}</Button>
        </div>
      ) : null}
      {data ? (
        <>
          {/* сначала деньги: доход, расход, прибыль, просрочка, долги - за выбранный период */}
          {canFinance ? <FinanceSummaryCards withFx /> : null}
          {profitOnly ? (
            <section aria-label={t('dashboard.moneyTitle')} className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-sm font-semibold">{t('dashboard.moneyTitle')}</h2>
                <PeriodPicker labelAlways />
              </div>
              <div className="max-w-sm">
                <ProfitHero value={money(data.month_profit, data.currency ?? undefined)} margin={data.month_margin_pct === null ? undefined : t('dashboard.marginInline', { value: money(data.month_margin_pct) })} />
              </div>
              {data.excluded ? <ExcludedHint excluded={data.excluded} /> : null}
              {!data.excluded && (data.excluded_orders ?? 0) > 0 ? (
                <p className="text-xs text-muted">{t('dashboard.excludedOrders', { count: data.excluded_orders ?? 0, currency: data.currency ?? '' })}</p>
              ) : null}
            </section>
          ) : null}
          {/* ниже - работа: заказы, клиенты, перевозчики */}
          <section aria-label={t('dashboard.workTitle')} className="space-y-2">
            <h2 className="text-sm font-semibold">{t('dashboard.workTitle')}</h2>
            <div className="flex flex-wrap items-center gap-2 md:gap-3">
              <Pill icon={Package} label={t('dashboard.activeOrders')} value={data.active_orders} to={statusLink((r) => !r.is_final)} />
              <Pill icon={CircleCheck} label={t('dashboard.completedOrders')} value={data.completed_orders} to={statusLink((r) => r.code === 'completed')} />
              <Pill icon={Building2} label={t('dashboard.clients')} value={data.clients} to="/clients" sub={trend(data.new_clients)} subTo={trendLink('clients')} />
              <Pill icon={Truck} label={t('dashboard.carriers')} value={data.carriers} to="/carriers" sub={trend(data.new_carriers)} subTo={trendLink('carriers')} />
              <Link
                to="/orders?unassigned=1"
                title={t('dashboard.unassignedHint')}
                className="inline-flex h-10 items-center gap-2 rounded-full border border-amber-500/30 max-sm:w-full bg-amber-500/10 pl-3.5 pr-2 text-sm font-medium text-amber-700 transition-colors hover:bg-amber-500/20 dark:text-amber-300"
              >
                <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
                {t('dashboard.unassignedOrders')}
                <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-500 px-1.5 text-xs font-semibold tabular-nums text-white">{data.unassigned_orders}</span>
              </Link>
            </div>
          </section>
          {empty ? (
            <EmptyState title={t('dashboard.emptyTitle')} hint={t('dashboard.emptyHint')}>
              {canCreate ? (
                <NewOrderLink />
              ) : null}
            </EmptyState>
          ) : null}
          {/* статусы и топ перевозчиков - рядом на широком экране, чтобы не прокручивать вниз */}
          <div className="grid items-start gap-3 lg:grid-cols-2">
            <StatusBars data={data} />
            {data.top_carriers !== undefined && (data.top_carriers.length > 0 || !empty) ? <TopCarriers data={data} rows={data.top_carriers} /> : null}
          </div>
        </>
      ) : null}
    </div>
  )
}
