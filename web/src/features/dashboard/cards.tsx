import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { api } from '../../shared/api/client'
import type { DashboardSummary } from '../../shared/api/types'
import { useSession } from '../../shared/auth/useSession'
import { useFormat } from '../../shared/format/useFormat'
import { ExcludedHint } from '../../shared/ui/ExcludedHint'
import { Building2, ChevronRight, CircleCheck, Package, Truck, TriangleAlert } from '../../shared/ui/icons'
import type { LucideIcon } from '../../shared/ui/icons'
import { FinanceSummaryCards, ProfitHero } from '../finance/FinanceSummaryCards'
import { useFinanceSummary } from '../finance/hooks'
import { useReminders } from '../fleet/hooks'
import { useConversations, useUnread } from '../messenger/hooks'
import type { CardId } from './board'
import { PeriodPicker } from './PeriodPicker'
import { financePeriodQuery, usePeriod } from './profitPeriod'

/** Рамка карточки: заголовок (ссылкой в раздел, если есть куда вести) и содержимое. */
export function CardFrame({ title, to, children, id }: { title: string; to?: string; children: ReactNode; id: string }) {
  return (
    <section aria-labelledby={`card-${id}`} className="h-full rounded-card border border-line bg-surface p-4 shadow-card">
      <h2 id={`card-${id}`} className="mb-2 text-sm font-semibold">
        {to ? (
          <Link to={to} className="inline-flex items-center gap-1 hover:text-brand-700 dark:hover:text-brand-100">
            {title}
            <ChevronRight className="size-3.5 text-muted" aria-hidden="true" />
          </Link>
        ) : title}
      </h2>
      {children}
    </section>
  )
}

const Empty = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted">{children}</p>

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

/** готовые фильтры списка заказов: активные - все статусы «в работе», завершённые - статус completed */
const statusLink = (data: DashboardSummary, pick: (r: DashboardSummary['orders_by_status'][number]) => boolean) =>
  `/orders?status=${data.orders_by_status.filter(pick).map((r) => r.status_id).join(',')}`

function WorkCard({ data }: { data: DashboardSummary }) {
  const { t } = useTranslation()
  const trendLink = (kind: 'clients' | 'carriers') => `/${kind}?created_from=${data.trend_since}`
  const trend = (count: number) => (count > 0 ? t('dashboard.newInDays', { count }) : undefined)
  return (
    <section aria-label={t('dashboard.workTitle')} className="space-y-2">
      <h2 className="text-sm font-semibold">{t('dashboard.workTitle')}</h2>
      <div className="flex flex-wrap items-center gap-2 md:gap-3">
        <Pill icon={Package} label={t('dashboard.activeOrders')} value={data.active_orders} to={statusLink(data, (r) => !r.is_final)} />
        <Pill icon={CircleCheck} label={t('dashboard.completedOrders')} value={data.completed_orders} to={statusLink(data, (r) => r.code === 'completed')} />
        <Pill icon={Building2} label={t('dashboard.clients')} value={data.clients} to="/clients" sub={trend(data.new_clients)} subTo={trendLink('clients')} />
        <Pill icon={Truck} label={t('dashboard.carriers')} value={data.carriers} to="/carriers" sub={trend(data.new_carriers)} subTo={trendLink('carriers')} />
        <Link
          to="/orders?unassigned=1"
          title={t('dashboard.unassignedHint')}
          className="inline-flex h-10 items-center gap-2 rounded-full border border-amber-500/30 bg-amber-500/10 pl-3.5 pr-2 text-sm font-medium text-amber-700 transition-colors hover:bg-amber-500/20 max-sm:w-full dark:text-amber-300"
        >
          <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
          {t('dashboard.unassignedOrders')}
          <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-500 px-1.5 text-xs font-semibold tabular-nums text-white">{data.unassigned_orders}</span>
        </Link>
      </div>
    </section>
  )
}

function StatusCard({ data }: { data: DashboardSummary }) {
  const { t } = useTranslation()
  const max = Math.max(0, ...data.orders_by_status.map((s) => s.count))
  return (
    <CardFrame id="status" title={t('dashboard.byStatus')} to="/orders">
      <ul className="space-y-1.5">
        {data.orders_by_status.map((row) => (
          <li key={row.status_id}>
            <Link to={`/orders?status=${row.status_id}`} className="grid grid-cols-[8rem_1fr_2.5rem] items-center gap-2 text-sm name-link-host">
              <span className="name-link truncate">{row.status}</span>
              <span className="h-2 rounded bg-slate-100 dark:bg-slate-800" aria-hidden="true">
                <span className="block h-2 rounded bg-brand-500" style={{ width: max > 0 ? `${String((row.count / max) * 100)}%` : '0%' }} />
              </span>
              <span className="text-right tabular-nums">{row.count}</span>
            </Link>
          </li>
        ))}
      </ul>
    </CardFrame>
  )
}

type TopCarrierRow = NonNullable<DashboardSummary['top_carriers']>[number]

/** Топ перевозчиков за 30 дней: полоса пропорциональна сумме (без finance.view - числу рейсов); строка ведёт в рейсы перевозчика. */
function TopCard({ data }: { data: DashboardSummary }) {
  const { t } = useTranslation()
  const { money } = useFormat()
  const rows = data.top_carriers ?? []
  const weight = (r: TopCarrierRow) => (r.amount === null ? r.trips : Number(r.amount))
  const max = Math.max(0, ...rows.map(weight))
  return (
    <CardFrame id="top" title={t('dashboard.topCarriers')} to="/carriers">
      {rows.length === 0 ? (
        <Empty>{t('dashboard.topCarriersEmpty')}</Empty>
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
    </CardFrame>
  )
}

/** «Деньги»: с модулем финансов - сводка финансов; без него карточку не предлагаем. */
function MoneyCard() {
  return <FinanceSummaryCards withFx />
}

/** Без модуля финансов - прибыль из сводки заказов за тот же период (как раньше на дашборде). */
export function ProfitOnly({ data }: { data: DashboardSummary }) {
  const { t } = useTranslation()
  const { money } = useFormat()
  if (data.month_profit === null) return null
  return (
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
  )
}

interface DriverReminder { state: 'overdue' | 'due_soon'; driver: number; full_name: string; title: string; due_date: string | null }

function useDriverReminders(enabled: boolean) {
  return useQuery({
    queryKey: ['drivers', 'reminders'],
    queryFn: ({ signal }) => api.get<{ count: number; results: DriverReminder[] }>('/drivers/reminders/', undefined, { signal }),
    enabled,
  })
}

/** Какие сроки видны: техника - при модуле автопарка и праве, документы водителей - при модуле водителей и праве. */
function useTermsAccess() {
  const { hasModule, hasPermission } = useSession()
  return {
    fleet: hasModule('fleet') && hasPermission('fleet.view'),
    drivers: hasModule('drivers') && hasPermission('drivers.view'),
  }
}

const ruDate = (iso: string) => iso.slice(0, 10).split('-').reverse().join('.')

/** «Сроки и ТО»: просроченное и скоро истекающее у техники (ТО, документы, страховки) и у водителей. */
function TermsCard() {
  const { t } = useTranslation()
  const access = useTermsAccess()
  const fleet = useReminders(access.fleet)
  const drivers = useDriverReminders(access.drivers)
  const rows = [
    ...(fleet.data?.results ?? []).map((r) => ({ key: `v${String(r.vehicle)}-${r.type}-${r.title}`, who: r.plate, what: r.title, state: r.state, when: r.due_date ? ruDate(r.due_date) : r.due_km !== null ? t('dashboard.cards.terms.km', { km: r.due_km }) : '', to: `/vehicles?q=${encodeURIComponent(r.plate)}` })),
    ...(drivers.data?.results ?? []).map((r) => ({ key: `d${String(r.driver)}-${r.title}`, who: r.full_name, what: r.title, state: r.state, when: r.due_date ? ruDate(r.due_date) : '', to: `/drivers?q=${encodeURIComponent(r.full_name)}` })),
  ].sort((a, b) => Number(b.state === 'overdue') - Number(a.state === 'overdue'))
  const loading = (access.fleet && fleet.isPending) || (access.drivers && drivers.isPending)
  const shown = rows.slice(0, 6)
  return (
    <CardFrame id="terms" title={t('dashboard.cards.terms.title')} to={access.fleet ? '/maintenance' : '/drivers'}>
      {loading ? <Empty>{t('common.loading')}</Empty> : rows.length === 0 ? <Empty>{t('dashboard.cards.terms.empty')}</Empty> : (
        <ul className="divide-y divide-line">
          {shown.map((r) => (
            <li key={r.key}>
              <Link to={r.to} className="flex items-center gap-2 py-1.5 text-sm hover:text-brand-700 dark:hover:text-brand-100">
                <span className={`size-2 shrink-0 rounded-full ${r.state === 'overdue' ? 'bg-red-500' : 'bg-amber-500'}`} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate"><span className="font-medium">{r.who}</span> <span className="text-muted">· {r.what}</span></span>
                <span className={`shrink-0 text-xs tabular-nums ${r.state === 'overdue' ? 'text-red-600 dark:text-red-400' : 'text-muted'}`}>
                  {r.state === 'overdue' ? t('dashboard.cards.terms.overdue') : r.when}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {rows.length > shown.length ? <p className="pt-1 text-xs text-muted">{t('dashboard.cards.terms.more', { count: rows.length - shown.length })}</p> : null}
    </CardFrame>
  )
}

/** «Сообщения»: разговоры с непрочитанным. */
function ChatCard() {
  const { t } = useTranslation()
  const list = useConversations().data ?? []
  const unread = list.filter((c) => c.unread > 0).slice(0, 5)
  return (
    <CardFrame id="chat" title={t('dashboard.cards.chat.title')} to="/messenger">
      {unread.length === 0 ? <Empty>{t('dashboard.cards.chat.empty')}</Empty> : (
        <ul className="space-y-1">
          {unread.map((c) => (
            <li key={c.id}>
              <Link to={`/messenger?c=${String(c.id)}`} className="flex items-center gap-2 text-sm hover:text-brand-700 dark:hover:text-brand-100">
                <span className="min-w-0 flex-1 truncate">{c.title}</span>
                <span className="min-w-5 rounded-full bg-brand-600 px-1.5 text-center text-[11px] font-semibold leading-5 text-brand-fg">{c.unread}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </CardFrame>
  )
}

/** «Требует решения»: всё, что ждёт человека, одним списком; пустой список - «всё спокойно». */
function TodoCard({ data }: { data: DashboardSummary | undefined }) {
  const { t } = useTranslation()
  const { money } = useFormat()
  const { session, hasModule, hasPermission } = useSession()
  const [period] = usePeriod()
  const canFinance = hasModule('finance') && hasPermission('finance.view')
  const finance = useFinanceSummary(canFinance, financePeriodQuery(period, session?.company.timezone ?? 'UTC') ?? undefined).data
  const access = useTermsAccess()
  const fleet = useReminders(access.fleet).data?.results ?? []
  const drivers = useDriverReminders(access.drivers).data?.results ?? []
  const chat = useUnread().data?.total ?? 0
  const items: { key: string; text: string; to: string; tone: 'red' | 'amber' | 'blue' }[] = []
  if (data && data.unassigned_orders > 0) items.push({ key: 'unassigned', text: t('dashboard.cards.todo.unassigned', { count: data.unassigned_orders }), to: '/orders?unassigned=1', tone: 'amber' })
  if (finance) {
    const overdue = finance.base_currency ? finance.overdue_base : finance.overdue_kzt
    const cur = finance.base_currency ?? finance.debts_currency ?? finance.currency
    if (Number(overdue) > 0) items.push({ key: 'overdue', text: t('dashboard.cards.todo.overdue', { amount: money(overdue, cur) }), to: '/finance?tab=invoices&status=overdue&direction=out', tone: 'red' })
  }
  const vehOverdue = fleet.filter((r) => r.state === 'overdue').length
  if (vehOverdue > 0) items.push({ key: 'fleet', text: t('dashboard.cards.todo.fleet', { count: vehOverdue }), to: '/maintenance', tone: 'red' })
  const drvOverdue = drivers.filter((r) => r.state === 'overdue').length
  if (drvOverdue > 0) items.push({ key: 'drivers', text: t('dashboard.cards.todo.drivers', { count: drvOverdue }), to: '/drivers', tone: 'red' })
  if (chat > 0) items.push({ key: 'chat', text: t('dashboard.cards.todo.chat', { count: chat }), to: '/messenger', tone: 'blue' })
  const dot = { red: 'bg-red-500', amber: 'bg-amber-500', blue: 'bg-brand-500' }
  return (
    <CardFrame id="todo" title={t('dashboard.cards.todo.title')}>
      {items.length === 0 ? <Empty>{t('dashboard.cards.todo.empty')}</Empty> : (
        <ul className="space-y-1">
          {items.map((i) => (
            <li key={i.key}>
              <Link to={i.to} className="flex items-center gap-2 rounded-control py-1 text-sm hover:text-brand-700 dark:hover:text-brand-100">
                <span className={`size-2 shrink-0 rounded-full ${dot[i.tone]}`} aria-hidden="true" />
                <span className="min-w-0 flex-1">{i.text}</span>
                <ChevronRight className="size-3.5 shrink-0 text-muted" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </CardFrame>
  )
}

/** Содержимое карточки по id; null - данных для неё нет (например, сводка заказов недоступна). */
export function CardBody({ id, data }: { id: CardId; data: DashboardSummary | undefined }) {
  switch (id) {
    case 'todo': return <TodoCard data={data} />
    case 'money': return <MoneyCard />
    case 'work': return data ? <WorkCard data={data} /> : null
    case 'status': return data ? <StatusCard data={data} /> : null
    // без модуля экспедирования сервер не отдаёт top_carriers - карточки нет
    case 'top': return data?.top_carriers ? <TopCard data={data} /> : null
    case 'terms': return <TermsCard />
    case 'chat': return <ChatCard />
  }
}
