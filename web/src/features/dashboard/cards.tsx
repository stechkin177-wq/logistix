import { lazy, Suspense, useMemo, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { api } from '../../shared/api/client'
import type { DashboardSummary } from '../../shared/api/types'
import { useSession } from '../../shared/auth/useSession'
import { useFormat } from '../../shared/format/useFormat'
import { useIsMobile } from '../../shared/hooks/useIsMobile'
import { Dialog } from '../../shared/ui/Dialog'
import { ExcludedHint } from '../../shared/ui/ExcludedHint'
import { IconButton } from '../../shared/ui/IconButton'
import { BellRing, Boxes, CarFront, ChevronRight, ClipboardList, Clock, MessageSquare, ReceiptText, RotateCcw, Route, Send, UserRound, Wrench, type LucideIcon } from '../../shared/ui/icons'
import { useFinanceSummary, useReadyInvoices } from '../finance/hooks'
import { DarkHero, MoneyHero } from '../finance/MoneyHero'
import { pct, useShortMoney } from '../finance/profit'
import { useReminders } from '../fleet/hooks'
import { listDrivers } from '../drivers/api'
import { DRIVER_STATUSES } from '../drivers/types'
import { listVehicles } from '../fleet/api'
import { VEHICLE_STATUSES } from '../fleet/types'
import { useGpsAutoRefresh, useGpsUnits } from '../gps/hooks'
import { TONE_COLOR, useUnitMarks, type UnitTone } from '../gps/marks'
import { useReportsToCheck } from '../reports/hooks'
import { getInspections } from '../maintenance/api'
import { useConversations, useUnread } from '../messenger/hooks'
import type { CardId } from './board'
import { financePeriodQuery, periodQuery, usePeriod } from './profitPeriod'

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

interface Loadable { isError: boolean; refetch: () => unknown }

/** Данных ещё нет: идёт загрузка или сервер не ответил (тогда - повторить). */
function Waiting({ q }: { q: Loadable }) {
  const { t } = useTranslation()
  if (!q.isError) return <Empty>{t('common.loading')}</Empty>
  return (
    <div role="alert" className="flex items-center gap-1 text-sm text-red-700 dark:text-red-300">
      {t('dashboard.cards.failed')}
      <IconButton icon={RotateCcw} label={t('common.retry')} onClick={() => { void q.refetch() }} />
    </div>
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

/** Без модуля финансов - прибыль из сводки заказов за тот же период: та же тёмная шапка, но без графика и долгов. */
export function ProfitOnly({ data, bleed = false }: { data: DashboardSummary; bleed?: boolean }) {
  const { t } = useTranslation()
  const { money } = useFormat()
  if (data.month_profit === null) return null
  return (
    <section aria-label={t('dashboard.moneyTitle')} className="space-y-2">
      <DarkHero bleed={bleed} title={t('dashboard.profit')} value={money(data.month_profit, data.currency ?? undefined)} negative={Number(data.month_profit) < 0}
        note={data.month_margin_pct === null ? undefined : t('dashboard.marginInline', { value: pct(data.month_margin_pct) })} />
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

/** «Сообщения»: разговоры с непрочитанным. */
function ChatCard() {
  const { t } = useTranslation()
  const q = useConversations()
  const list = q.data ?? []
  const unread = list.filter((c) => c.unread > 0).slice(0, 5)
  return (
    <CardFrame id="chat" title={t('dashboard.cards.chat.title')} to="/messenger">
      {!q.data && q.isError ? <Waiting q={q} /> : unread.length === 0 ? <Empty>{t('dashboard.cards.chat.empty')}</Empty> : (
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

interface TodoRow { key: string; icon: LucideIcon; title: string; detail: string; tone: 'red' | 'amber' | 'blue'; to: string; count?: number }
interface InvoiceRow { id: number; number: string; client: { name: string } | null; due_date: string | null; balance: string; currency: { code?: string } | null }

const TODO_TONE = {
  red: 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300',
  amber: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  blue: 'bg-brand-100 text-brand-700 dark:bg-brand-900 dark:text-brand-200',
}
const TODO_SHOWN = 5

/** Сколько грузов ждут машину. */
function useQueueCount() {
  const { hasModule, hasPermission } = useSession()
  return useQuery({
    queryKey: ['consignments', 'queue-count'],
    queryFn: ({ signal }) => api.get<{ count: number }>('/consignments/', { without_trip: 1, page_size: 1 }, { signal }),
    enabled: hasModule('logistics') && hasPermission('orders.view'),
  }).data?.count
}

/**
 * «Требует решения»: всё, что ждёт человека, одним списком - отчёты, которые не сходятся, просроченные счета и сроки,
 * сорванные погрузки, готовые к отправке счета, грузы без машины. Без кнопок: вся строка ведёт к самому делу.
 * Сразу видны пять самых важных, остальные - по нажатию.
 */
function TodoCard() {
  const { t } = useTranslation()
  const short = useShortMoney()
  const { hasModule, hasPermission } = useSession()
  const [all, setAll] = useState(false)
  const canFinance = hasModule('finance') && hasPermission('finance.view')
  const access = useTermsAccess()
  const terms = useReminders(access.fleet)
  const papers = useDriverReminders(access.drivers)
  const fleet = terms.data?.results ?? []
  const drivers = papers.data?.results ?? []
  const chat = useUnread().data?.total ?? 0
  const logistics = useLogistics()
  const loads = logistics.data?.loads ?? []
  const reports = useReportsToCheck()
  const ready = useReadyInvoices().data?.count ?? 0
  const queue = useQueueCount() ?? 0
  const late = useQuery({
    queryKey: ['dashboard', 'todo', 'overdue-invoices'],
    queryFn: ({ signal }) => api.get<{ count: number; results: InvoiceRow[] }>('/finance/invoices/', { direction: 'out', status: 'overdue', page_size: 3 }, { signal }),
    enabled: canFinance,
  })
  const invoices = late.data
  // часть списка не пришла: «всё в порядке» говорить нельзя
  const broken = [terms, papers, logistics, late].filter((x) => x.isError && !x.data)
  const T = 'dashboard.cards.todo'
  const rows: TodoRow[] = []
  const wrong = reports.filter((r) => (r.warnings ?? 0) > 0)
  for (const r of wrong.slice(0, 3)) rows.push({ key: `r${String(r.id)}`, icon: ClipboardList, title: t(`${T}.reportWrong`), detail: [r.driver_name, r.trip_number].filter(Boolean).join(', '), tone: 'red', to: `/reports?open=${String(r.id)}` })
  if (wrong.length > 3) rows.push({ key: 'r-more', icon: ClipboardList, title: t(`${T}.reportsMore`, { count: wrong.length - 3 }), detail: '', tone: 'red', to: '/reports', count: wrong.length - 3 })
  for (const l of loads.filter((r) => r.late).slice(0, 3)) rows.push({ key: `l${String(l.id)}`, icon: Clock, title: `${l.order}: ${l.name}`, detail: t(`${T}.loadLate`, { city: l.city || '—', when: ruDate(l.window_from) }), tone: 'red', to: l.url })
  for (const inv of invoices?.results ?? []) rows.push({ key: `i${String(inv.id)}`, icon: ReceiptText, title: `${t(`${T}.invoice`, { number: inv.number })}${inv.client ? ` · ${inv.client.name}` : ''}`, detail: t(`${T}.invoiceOverdue`, { amount: short(inv.balance, inv.currency?.code), date: inv.due_date ? ruDate(inv.due_date) : '—' }), tone: 'red', to: `/finance/invoices/${String(inv.id)}` })
  const invMore = (invoices?.count ?? 0) - (invoices?.results.length ?? 0)
  if (invMore > 0) rows.push({ key: 'i-more', icon: ReceiptText, title: t(`${T}.invoicesMore`, { count: invMore }), detail: '', tone: 'red', to: '/finance?tab=invoices&status=overdue&direction=out', count: invMore })
  if (ready > 0) rows.push({ key: 'ready', icon: Send, title: t(`${T}.ready`, { count: ready }), detail: t(`${T}.readyHint`), tone: 'blue', to: '/finance/ready', count: ready })
  if (reports.length > wrong.length) rows.push({ key: 'reports', icon: ClipboardList, title: t(`${T}.reports`, { count: reports.length - wrong.length }), detail: t(`${T}.reportsHint`), tone: 'blue', to: '/reports', count: reports.length - wrong.length })
  if (queue > 0) rows.push({ key: 'queue', icon: Boxes, title: t(`${T}.queue`, { count: queue }), detail: t(`${T}.queueHint`), tone: 'amber', to: '/consignments?withoutTrip=1', count: queue })
  const overdueVeh = fleet.filter((r) => r.state === 'overdue')
  for (const r of overdueVeh.slice(0, 3)) rows.push({ key: `v${String(r.vehicle)}-${r.title}`, icon: CarFront, title: `${r.plate}: ${r.title}`, detail: r.due_date ? t(`${T}.overdueSince`, { date: ruDate(r.due_date) }) : t(`${T}.overdueKm`), tone: 'red', to: `/vehicles/${String(r.vehicle)}` })
  if (overdueVeh.length > 3) rows.push({ key: 'v-more', icon: CarFront, title: t(`${T}.fleet`, { count: overdueVeh.length }), detail: '', tone: 'red', to: '/maintenance', count: overdueVeh.length - 3 })
  const overdueDrv = drivers.filter((r) => r.state === 'overdue')
  for (const r of overdueDrv.slice(0, 3)) rows.push({ key: `d${String(r.driver)}-${r.title}`, icon: UserRound, title: `${r.full_name}: ${r.title}`, detail: r.due_date ? t(`${T}.overdueSince`, { date: ruDate(r.due_date) }) : '', tone: 'red', to: `/drivers/${String(r.driver)}` })
  if (overdueDrv.length > 3) rows.push({ key: 'd-more', icon: UserRound, title: t(`${T}.drivers`, { count: overdueDrv.length }), detail: '', tone: 'red', to: '/drivers', count: overdueDrv.length - 3 })
  const soon: TodoRow[] = [
    ...fleet.filter((r) => r.state !== 'overdue').map((r) => ({ key: `sv${String(r.vehicle)}-${r.title}`, icon: BellRing, title: `${r.plate}: ${r.title}`, detail: r.due_date ? t(`${T}.dueDate`, { date: ruDate(r.due_date) }) : t(`${T}.dueKm`, { km: r.due_km ?? 0 }), tone: 'amber' as const, to: `/vehicles/${String(r.vehicle)}` })),
    ...drivers.filter((r) => r.state !== 'overdue').map((r) => ({ key: `sd${String(r.driver)}-${r.title}`, icon: BellRing, title: `${r.full_name}: ${r.title}`, detail: r.due_date ? t(`${T}.dueDate`, { date: ruDate(r.due_date) }) : '', tone: 'amber' as const, to: `/drivers/${String(r.driver)}` })),
  ]
  rows.push(...soon.slice(0, 3))
  if (chat > 0) rows.push({ key: 'chat', icon: MessageSquare, title: t(`${T}.chat`, { count: chat }), detail: '', tone: 'blue', to: '/messenger' })
  const total = rows.reduce((n, r) => n + (r.count ?? 1), 0)
  const shown = all ? rows : rows.slice(0, TODO_SHOWN)
  return (
    <section aria-labelledby="card-todo">
      <h2 id="card-todo" className="mb-2 flex items-center justify-between px-1 text-[15px] font-bold">
        {t(`${T}.title`)}
        {total > 0 ? <span aria-hidden="true" className="min-w-6 rounded-full bg-red-600 px-2 text-center text-xs font-semibold leading-5 text-white tabular-nums">{total}</span> : null}
      </h2>
      <div className="overflow-hidden rounded-card border border-line bg-surface shadow-card">
        {broken.length > 0 ? <div className="px-4 pt-3"><Waiting q={{ isError: true, refetch: () => Promise.all(broken.map((x) => x.refetch())) }} /></div> : null}
        {rows.length === 0 ? broken.length > 0 ? <div className="h-3" /> : <p className="p-4 text-sm text-muted">{t(`${T}.empty`)}</p> : (
          <ul>
            {shown.map((r, i) => {
              const Icon = r.icon
              return (
                <li key={r.key}>
                  <Link to={r.to} className="group flex items-center gap-3 pl-3 hover:bg-surface-2 active:bg-surface-2">
                    <span className={`flex size-9 shrink-0 items-center justify-center rounded-xl ${TODO_TONE[r.tone]}`}><Icon className="size-[18px]" aria-hidden="true" /></span>
                    <span className={`flex min-h-14 min-w-0 flex-1 items-center gap-2 py-2 pr-3 ${i > 0 ? 'border-t border-line' : ''}`}>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-ink">{r.title}</span>
                        {r.detail ? <span className="block truncate text-[13px] text-muted">{r.detail}</span> : null}
                      </span>
                      <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden="true" />
                    </span>
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
        {rows.length > TODO_SHOWN ? (
          <button type="button" aria-expanded={all} onClick={() => { setAll(!all) }} className="block w-full border-t border-line py-2.5 text-center text-sm font-medium text-brand-700 hover:bg-surface-2 dark:text-brand-200">
            {all ? t(`${T}.less`) : t(`${T}.more`, { count: rows.length - TODO_SHOWN })}
          </button>
        ) : null}
      </div>
    </section>
  )
}

interface PlanBar { id: number; route: string; start: string; end: string; moving?: boolean; number?: string; order?: number }
interface PlanData {
  days: string[]
  vehicles: { id: number; plate: string; sub: string; blocked: boolean; blocked_reason: string; trips: PlanBar[] }[]
  queue: PlanBar[]
  queue_total: number
}

/**
 * «План погрузок» (как в макете): восемь дней по столбцам, строки - своя техника с рейсами
 * полосами (синий - в пути, голубой - запланирован), «нельзя в рейс» - красной полосой на всю ширину,
 * последняя строка «Нужна машина» - грузы без рейса по дню погрузки.
 */
function PlanCard() {
  const { t, i18n } = useTranslation()
  const q = useQuery({
    queryKey: ['dashboard', 'loads-plan'],
    queryFn: ({ signal }) => api.get<PlanData>('/dashboard/loads-plan/', undefined, { signal }),
    staleTime: 60_000,
  })
  const plan = q.data
  const days = plan?.days ?? []
  const col = (d: string) => Math.max(0, days.indexOf(d))
  const place = (b: PlanBar) => {
    const from = b.start < (days[0] ?? '') ? 0 : col(b.start)
    const to = b.end > (days[days.length - 1] ?? '') ? days.length - 1 : col(b.end)
    return { gridColumn: `${String(from + 2)} / ${String(to + 3)}` }
  }
  const dayLabel = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(i18n.language === 'kk' ? 'kk-KZ' : 'ru-RU', { day: 'numeric', month: 'short' }).replace('.', '')
  const grid = { gridTemplateColumns: `minmax(7rem, 9rem) repeat(${String(days.length || 8)}, minmax(4.5rem, 1fr))` }
  const empty = plan && plan.vehicles.length === 0 && plan.queue.length === 0
  return (
    <CardFrame id="plan" title={t('dashboard.cards.plan.title')} to="/trips">
      {!plan ? <Waiting q={q} /> : empty ? <Empty>{t('dashboard.cards.plan.empty')}</Empty> : (
        <div className="overflow-x-auto">
          <div className="min-w-[44rem]">
            <div className="grid items-center gap-y-1 border-b border-line pb-1.5 text-xs text-muted" style={grid}>
              <span />
              {days.map((d, i) => <span key={d} className={`rounded-md px-1 py-0.5 text-center ${i === 0 ? 'bg-brand-100 font-semibold text-brand-800 dark:bg-brand-900 dark:text-brand-100' : ''}`}>{dayLabel(d)}</span>)}
            </div>
            {plan.vehicles.map((v) => (
              <div key={v.id} className="grid min-h-12 items-center gap-y-1 border-b border-line py-1.5" style={grid}>
                <Link to={`/vehicles/${String(v.id)}`} className="row-span-2 min-w-0 pr-2 hover:underline" style={{ gridColumn: '1 / 2', gridRow: '1 / 3' }}>
                  <span className="block truncate text-sm font-semibold text-ink">{v.plate}</span>
                  {v.sub ? <span className="block truncate text-xs text-muted">{v.sub}</span> : null}
                </Link>
                {v.blocked ? (
                  <span className="truncate rounded-md bg-red-100 px-2 py-1.5 text-xs font-semibold text-red-800 dark:bg-red-950 dark:text-red-200" style={{ gridColumn: `2 / ${String(days.length + 2)}`, gridRow: '1 / 3' }}>
                    {v.blocked_reason === 'repair' ? t('dashboard.cards.plan.repair') : t('dashboard.cards.plan.blocked', { what: v.blocked_reason })}
                  </span>
                ) : v.trips.map((b, i) => (
                  <Link key={b.id} to={`/trips/${String(b.id)}`} title={b.number}
                    className={`truncate rounded-md px-2 py-1.5 text-xs font-semibold ${b.moving ? 'bg-brand-600 text-brand-fg' : 'bg-brand-100 text-brand-800 dark:bg-brand-900 dark:text-brand-100'}`}
                    style={{ ...place(b), gridRow: String((i % 2) + 1) }}>
                    {b.route}
                  </Link>
                ))}
              </div>
            ))}
            {plan.queue.length > 0 ? (
              <div className="grid min-h-12 items-center gap-y-1 py-1.5" style={grid}>
                <Link to="/consignments?withoutTrip=1" className="min-w-0 pr-2 hover:underline" style={{ gridColumn: '1 / 2', gridRow: '1 / 3' }}>
                  <span className="block truncate text-sm font-semibold text-amber-700 dark:text-amber-300">{t('dashboard.cards.plan.needVehicle')}</span>
                  <span className="block truncate text-xs text-muted">{t('dashboard.cards.plan.cargo', { count: plan.queue_total })}</span>
                </Link>
                {plan.queue.map((b, i) => (
                  <Link key={b.id} to={b.order ? `/orders/${String(b.order)}` : '/consignments?withoutTrip=1'}
                    className="truncate rounded-md bg-amber-100 px-2 py-1.5 text-xs font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-200"
                    style={{ ...place(b), gridRow: String((i % 2) + 1) }}>
                    {b.route}
                  </Link>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      )}
    </CardFrame>
  )
}

/** «Сейчас»: белая полоса счётчиков - в пути, ждут, без машины, в ремонте. */
function PulseCard() {
  const { t } = useTranslation()
  const { hasPermission } = useSession()
  const access = useTermsAccess()
  const trips = useQuery({
    queryKey: ['trips', 'status-counts', 'pulse'],
    queryFn: ({ signal }) => api.get<{ by_status: { status_id: number; code: string; count: number }[] }>('/trips/status-counts/', undefined, { signal }),
    enabled: hasPermission('trips.view'),
  }).data
  const queue = useQueueCount()
  const repair = useQuery({
    queryKey: ['dashboard', 'pulse', 'repair'],
    queryFn: ({ signal }) => listVehicles({ q: '', kind: '', status: 'repair', ordering: 'plate', page: 1, pageSize: 1 }, signal),
    enabled: access.fleet,
  }).data
  const sum = (codes: string[]) => (trips?.by_status ?? []).filter((s) => codes.includes(s.code)).reduce((a, s) => a + s.count, 0)
  const items: { key: string; icon: LucideIcon; value: number; to: string; tone: string }[] = [
    ...(trips ? [
      { key: 'moving', icon: Route, value: sum(['IN_PROGRESS', 'UNLOADING']), to: '/trips?stage=moving', tone: 'text-brand-700 dark:text-brand-300' },
      { key: 'waiting', icon: Clock, value: sum(['PLANNED', 'ASSIGNED']), to: '/trips?stage=waiting', tone: 'text-slate-700 dark:text-slate-200' },
    ] : []),
    ...(queue !== undefined ? [{ key: 'queue', icon: Boxes, value: queue, to: '/consignments?withoutTrip=1', tone: queue > 0 ? 'text-amber-700 dark:text-amber-300' : 'text-slate-700 dark:text-slate-200' }] : []),
    ...(access.fleet && repair ? [{ key: 'repair', icon: Wrench, value: repair.count, to: '/vehicles?status=repair', tone: 'text-slate-700 dark:text-slate-200' }] : []),
  ]
  if (items.length === 0) return null
  return (
    <section aria-label={t('dashboard.cards.pulse.title')} className="flex items-stretch rounded-card border border-line bg-surface px-1 shadow-card">
      {items.map((i) => {
        const Icon = i.icon
        return (
          <Link key={i.key} to={i.to} className="flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-card py-2.5 hover:bg-surface-2 md:py-3">
            <span className={`flex items-center gap-1.5 ${i.tone}`}>
              <Icon className="size-4 shrink-0" aria-hidden="true" />
              <span className="text-xl font-bold leading-6 tabular-nums">{i.value}</span>
            </span>
            <span className="whitespace-nowrap text-xs text-muted">{t(`dashboard.cards.pulse.${i.key}`)}</span>
          </Link>
        )
      })}
    </section>
  )
}

interface LoadRow { id: number; consignment: number; name: string; order: string; city: string; window_from: string; window_to: string | null; arrived: boolean; late: boolean; url: string }
interface CargoData { counts: Record<'planned' | 'in_transit' | 'at_stop' | 'in_storage', number>; items: { id: number; name: string; order: string; status: string; city: string; url: string }[] }

function useLogistics() {
  const { hasModule, hasPermission } = useSession()
  return useQuery({
    queryKey: ['dashboard', 'logistics'],
    queryFn: ({ signal }) => api.get<{ loads: LoadRow[]; cargo: CargoData }>('/dashboard/logistics/', undefined, { signal }),
    enabled: hasModule('logistics') && hasPermission('orders.view'),
  })
}

const CARGO_KEYS = ['planned', 'in_transit', 'at_stop', 'in_storage'] as const

/** «Где грузы»: сколько грузов на каком этапе и последние движущиеся грузы. */
function CargoCard() {
  const { t } = useTranslation()
  const q = useLogistics()
  const cargo = q.data?.cargo
  return (
    <CardFrame id="cargo" title={t('dashboard.cards.cargo.title')} to="/consignments">
      {!cargo ? <Waiting q={q} /> : (
        <>
          <div className="mb-2 grid grid-cols-4 gap-2">
            {CARGO_KEYS.map((k) => (
              <Link key={k} to={`/consignments?location=${k}`} className="rounded-control bg-surface-2 px-2 py-1.5 text-center hover:bg-brand-50 dark:hover:bg-white/10">
                <span className="block text-lg font-semibold tabular-nums">{cargo.counts[k]}</span>
                <span className="block truncate text-[11px] text-muted">{t(`dashboard.cards.cargo.${k}`)}</span>
              </Link>
            ))}
          </div>
          {cargo.items.length === 0 ? <Empty>{t('dashboard.cards.cargo.empty')}</Empty> : (
            <ul className="space-y-1">
              {cargo.items.map((c) => (
                <li key={c.id}>
                  <Link to={c.url} className="flex items-center gap-2 text-sm hover:text-brand-700 dark:hover:text-brand-100">
                    <span className={`size-2 shrink-0 rounded-full ${c.status === 'at_stop' ? 'bg-amber-500' : 'bg-brand-500'}`} aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">{c.name} <span className="text-muted">· {c.order}</span></span>
                    <span className="shrink-0 text-xs text-muted">{c.city ? t(c.status === 'at_stop' ? 'dashboard.cards.cargo.atCity' : 'dashboard.cards.cargo.afterCity', { city: c.city }) : t(`dashboard.cards.cargo.${c.status === 'at_stop' ? 'at_stop' : 'in_transit'}`)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </CardFrame>
  )
}

interface DraftInvoice { id: number; number: string; client: { name: string } | null; order: { number: string } | null; totals: { gross: string }; currency: { code?: string } | null }

/** «Автоматика»: что система подготовила сама - черновики счетов после рейсов ждут проверки и отправки. */
function AutoCard() {
  const { t } = useTranslation()
  const { money } = useFormat()
  const q = useQuery({
    queryKey: ['dashboard', 'auto', 'drafts'],
    queryFn: ({ signal }) => api.get<{ count: number; results: DraftInvoice[] }>('/finance/invoices/', { direction: 'out', status: 'draft', page_size: 5 }, { signal }),
  })
  const drafts = q.data
  return (
    <CardFrame id="auto" title={t('dashboard.cards.auto.title')} to="/finance/ready">
      {!drafts ? <Waiting q={q} /> : drafts.results.length === 0 ? <Empty>{t('dashboard.cards.auto.empty')}</Empty> : (
        <>
          <p className="mb-1 text-xs text-muted">{t('dashboard.cards.auto.hint', { count: drafts.count })}</p>
          <ul className="divide-y divide-line">
            {drafts.results.map((d) => (
              <li key={d.id}>
                <Link to={`/finance/invoices/${String(d.id)}`} className="group flex items-center gap-2 py-1.5 text-sm">
                  <span className="min-w-0 flex-1 truncate group-hover:text-brand-700 dark:group-hover:text-brand-100"><span className="font-medium">{d.client?.name ?? d.number}</span> <span className="text-muted">· {d.order?.number ?? ''}</span></span>
                  <span className="shrink-0 text-xs tabular-nums text-muted">{Number(d.totals.gross) > 0 ? money(d.totals.gross, d.currency?.code) : t('dashboard.cards.auto.draft')}</span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </CardFrame>
  )
}

/** «Осмотры перед рейсом»: последние осмотры с неисправностями (из приложения водителя). */
function InspCard() {
  const { t } = useTranslation()
  const q = useQuery({ queryKey: ['inspections', 'defects'], queryFn: ({ signal }) => getInspections('defects', signal) })
  const rows = (q.data?.results ?? []).slice(0, 5)
  return (
    <CardFrame id="insp" title={t('dashboard.cards.insp.title')} to="/maintenance">
      {!q.data ? <Waiting q={q} /> : rows.length === 0 ? <Empty>{t('dashboard.cards.insp.empty')}</Empty> : (
        <ul className="divide-y divide-line">
          {rows.map((r) => (
            <li key={r.id}>
              <Link to={`/vehicles?q=${encodeURIComponent(r.plate)}`} className="flex items-center gap-2 py-1.5 text-sm hover:text-brand-700 dark:hover:text-brand-100">
                <span className={`size-2 shrink-0 rounded-full ${r.critical ? 'bg-red-500' : 'bg-amber-500'}`} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate"><span className="font-medium">{r.plate}</span> <span className="text-muted">· {r.driver_name || '—'}</span></span>
                <span className={`shrink-0 text-xs ${r.critical ? 'text-red-600 dark:text-red-400' : 'text-muted'}`}>{t('dashboard.cards.insp.defects', { count: r.defects })} · {ruDate(r.created_at)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </CardFrame>
  )
}

/** «Курсовые разницы»: только при учёте в базовой валюте. */
function FxCard() {
  const { t } = useTranslation()
  const { money } = useFormat()
  const { session } = useSession()
  const [period] = usePeriod()
  const q = useFinanceSummary(true, financePeriodQuery(period, session?.company.timezone ?? 'UTC') ?? undefined)
  const finance = q.data
  const base = finance?.base_currency
  return (
    <CardFrame id="fx" title={t('dashboard.cards.fx.title')} to="/finance?tab=payments">
      {!finance ? <Waiting q={q} /> : !base ? <Empty>{t('dashboard.cards.fx.noBase')}</Empty> : (
        <div className="divide-y divide-line text-sm">
          <Link to="/finance?tab=payments" className="flex justify-between gap-3 py-1.5 hover:text-brand-700"><span className="text-muted">{t('finance.fx.dashboardRealized')}</span><span className="font-semibold tabular-nums">{money(finance.fx_realized_base ?? '0', base)}</span></Link>
          <Link to="/finance?tab=debts" className="flex justify-between gap-3 py-1.5 hover:text-brand-700"><span className="text-muted">{t('finance.fx.dashboardUnrealized')}</span><span className="font-semibold tabular-nums">{money(finance.fx_unrealized_base ?? '0', base)}</span></Link>
        </div>
      )}
    </CardFrame>
  )
}

const GpsMap = lazy(() => import('../gps/GpsMap'))

/** Сколько прошло с отметки GPS: «5 минут назад», «2 часа назад», иначе дата. */
/** Позиция старше 30 минут - данные устарели (машина давно не выходила на связь или синхронизация не идёт). */
const isStale = (iso: string | null) => iso !== null && Date.now() - new Date(iso).getTime() > 30 * 60_000

function useAgo() {
  const { t } = useTranslation()
  const { dateTime } = useFormat()
  return (iso: string | null) => {
    if (!iso) return ''
    const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000))
    if (min < 1) return t('dashboard.cards.map.justNow')
    if (min < 60) return t('dashboard.cards.map.minAgo', { count: min })
    if (min < 24 * 60) return t('dashboard.cards.map.hAgo', { count: Math.round(min / 60) })
    return dateTime(iso)
  }
}

const TONE_ORDER: Record<UnitTone, number> = { moving: 0, blocked: 1, free: 2, none: 3 }

function MapCard() {
  const { t } = useTranslation()
  const ago = useAgo()
  useGpsAutoRefresh()
  const units = useGpsUnits({ page: 1 })
  const rows = units.data?.results
  const withPos = useMemo(() => (rows ?? []).filter((u) => u.lat && u.lon), [rows])
  const marks = useUnitMarks(withPos)
  const phone = useIsMobile()
  const [selected, setSelected] = useState<number | null>(null)
  const [open, setOpen] = useState<number | null>(null) // телефон: машина на карте во весь экран
  const list = [...withPos].sort((a, b) => TONE_ORDER[marks[a.id]?.tone ?? 'none'] - TONE_ORDER[marks[b.id]?.tone ?? 'none'])
  const current = withPos.find((u) => u.id === (phone ? open : selected)) ?? null
  const plateOf = (u: { vehicle_plate: string | null; name: string }) => u.vehicle_plate ?? u.name
  return (
    <CardFrame id="map" title={t('dashboard.cards.map.title')} to="/gps">
      {!units.data ? <Waiting q={units} /> : withPos.length === 0 ? <Empty>{t('dashboard.cards.map.empty')}</Empty> : (
        <div className={phone ? '' : 'grid gap-3 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]'}>
          {phone ? null : <div>
            <div className="h-72 overflow-hidden rounded-control border border-line md:h-80">
              <Suspense fallback={<Empty>{t('common.loading')}</Empty>}>
                <GpsMap className="h-full w-full" units={withPos} marks={marks} geofences={[]} track={[]} selectedUnit={selected} onSelectUnit={setSelected} />
              </Suspense>
            </div>
            <ul className="flex flex-wrap gap-x-4 gap-y-1 pt-1.5 text-xs text-muted" aria-label={t('dashboard.cards.map.legend')}>
              {(['moving', 'free', 'blocked'] as const).map((tone) => (
                <li key={tone} className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: TONE_COLOR[tone] }} aria-hidden="true" />{t(`dashboard.cards.map.tone.${tone}`)}</li>
              ))}
            </ul>
          </div>}
          <div className="space-y-2">
            <ul className="max-h-80 space-y-2 overflow-auto">
              {list.map((u) => {
                const m = marks[u.id]
                const tone = m?.tone ?? 'none'
                const active = !phone && u.id === selected
                return (
                  <li key={u.id}>
                    <button type="button" aria-pressed={phone ? undefined : active} onClick={() => { if (phone) setOpen(u.id); else setSelected(u.id) }}
                      className={`w-full rounded-control border px-3 py-2 text-left transition-colors ${active ? 'border-brand-500 bg-brand-50 dark:bg-white/10' : 'border-line hover:bg-surface-2'}`}>
                      <span className="flex items-start justify-between gap-2">
                        <span className="truncate font-semibold text-ink">{plateOf(u)}</span>
                        {tone !== 'none' ? <span className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-white" style={{ background: TONE_COLOR[tone] }}>{m?.trip && tone !== 'blocked' ? m.trip.status : t(`dashboard.cards.map.tone.${tone}`)}</span> : null}
                      </span>
                      {u.location_text ? <span className="block truncate text-sm text-ink">{u.location_text}</span> : null}
                      <span className="block text-xs text-muted">
                        {[m?.trip?.number, ago(u.position_at ?? u.seen_at), u.speed_kmh ? `${String(u.speed_kmh)} ${t('gps.kmh')}` : ''].filter(Boolean).join(' · ')}
                        {isStale(u.position_at ?? u.seen_at) ? <span className="ml-1 font-medium text-amber-600 dark:text-amber-400">· {t('dashboard.cards.map.stale')}</span> : null}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
            {!phone && current?.vehicle ? (
              <Link to={`/vehicles/${String(current.vehicle)}`} className="block text-sm font-medium text-brand-700 hover:underline dark:text-brand-300">
                {t('dashboard.cards.map.vehicleCard', { plate: plateOf(current) })}
              </Link>
            ) : null}
          </div>
        </div>
      )}
      {phone && current ? (
        <Dialog open title={plateOf(current)} onClose={() => { setOpen(null) }} fullOnMobile>
          <div className="space-y-2">
            {current.location_text ? <p className="text-sm text-ink">{current.location_text}</p> : null}
            <div className="h-[calc(100dvh-13rem)] overflow-hidden rounded-control border border-line">
              <Suspense fallback={<Empty>{t('common.loading')}</Empty>}>
                <GpsMap className="h-full w-full" units={[current]} marks={marks} geofences={[]} track={[]} selectedUnit={current.id} onSelectUnit={() => undefined} />
              </Suspense>
            </div>
            {current.vehicle ? <Link to={`/vehicles/${String(current.vehicle)}`} className="block text-sm font-medium text-brand-700 hover:underline dark:text-brand-300">{t('dashboard.cards.map.vehicleCard', { plate: plateOf(current) })}</Link> : null}
          </div>
        </Dialog>
      ) : null}
    </CardFrame>
  )
}

/** Число записей списка с фильтром по статусу (сервер отдаёт count; самих строк не нужно). */
function useStatusCounts<S extends string>(key: string, statuses: readonly S[], fetchCount: (status: S, signal: AbortSignal) => Promise<{ count: number }>) {
  return useQuery({
    queryKey: ['dashboard', key, 'counts'],
    queryFn: async ({ signal }) => {
      const counts = await Promise.all(statuses.map((s) => fetchCount(s, signal)))
      return statuses.map((s, i) => ({ status: s, count: counts[i]?.count ?? 0 }))
    },
  })
}

function StatusCounts({ id, title, to, q, label, link }: { id: string; title: string; to: string; q: Loadable & { data?: { status: string; count: number }[] }; label: (s: string) => string; link: (s: string) => string }) {
  const rows = q.data
  const tone: Record<string, string> = { active: 'text-emerald-600 dark:text-emerald-400', repair: 'text-red-600 dark:text-red-400', on_leave: 'text-amber-600 dark:text-amber-400' }
  return (
    <CardFrame id={id} title={title} to={to}>
      {!rows ? <Waiting q={q} /> : (
        <div className="grid grid-cols-3 gap-2">
          {rows.map((r) => (
            <Link key={r.status} to={link(r.status)} className="rounded-control bg-surface-2 px-2 py-2 text-center hover:bg-brand-50 dark:hover:bg-white/10">
              <span className={`block text-xl font-semibold tabular-nums ${r.count > 0 ? (tone[r.status] ?? '') : 'text-muted'}`}>{r.count}</span>
              <span className="block truncate text-xs text-muted">{label(r.status)}</span>
            </Link>
          ))}
        </div>
      )}
    </CardFrame>
  )
}

/** «Машины сейчас»: сколько техники в работе, в ремонте и выведено. */
function NowCard() {
  const { t } = useTranslation()
  const q = useStatusCounts('vehicles', VEHICLE_STATUSES, (status, signal) => listVehicles({ q: '', kind: '', status, ordering: 'plate', page: 1, pageSize: 1 }, signal))
  return <StatusCounts id="now" title={t('dashboard.cards.now.title')} to="/vehicles" q={q} label={(s) => t(`fleet.status.${s}`)} link={(s) => `/vehicles?status=${s}`} />
}

/** «Водители»: сколько работает, в отпуске и не работает. */
function DrvCard() {
  const { t } = useTranslation()
  const q = useStatusCounts('drivers', DRIVER_STATUSES, (status, signal) => listDrivers({ q: '', status, ordering: 'full_name', page: 1, pageSize: 1 }, signal))
  return <StatusCounts id="drv" title={t('dashboard.cards.drv.title')} to="/drivers" q={q} label={(s) => t(`drivers.status.${s}`)} link={(s) => `/drivers?status=${s}`} />
}

interface FleetMoney {
  currency: string; period_from: string; period_to: string; skipped: number
  vehicles: { vehicle: number; plate: string; trips: number; profit: string; parts?: { trips: string; other: { title: string; value: string }[] } | null }[]; vehicles_total: number
  own: { trips: number; profit: string }; hired: { trips: number; profit: string }
}

/** Прибыль по своим машинам и перевозчикам за выбранный на дашборде период (один запрос на обе карточки). */
function useFleetMoney() {
  const { session, hasModule, hasPermission } = useSession()
  const [period] = usePeriod()
  const query = periodQuery(period, session?.company.timezone ?? 'UTC') ?? undefined
  return useQuery({
    queryKey: ['dashboard', 'fleet-money', query ?? null],
    queryFn: ({ signal }) => api.get<FleetMoney>('/dashboard/fleet-money/', query, { signal }),
    enabled: hasModule('finance') && hasPermission('finance.view'),
  })
}

const periodLabel = (d: FleetMoney) => `${ruDate(d.period_from)} – ${ruDate(d.period_to)}`

/** «Доход по машинам»: прибыль рейсов каждой своей машины за период (доходы минус расходы заказов). */
function VehCard() {
  const { t } = useTranslation()
  const { money } = useFormat()
  const short = useShortMoney()
  // «рейсы 383 000 − ремонт 180 000»: только если части дают всю прибыль машины (период целиком по-новому)
  const formula = (v: FleetMoney['vehicles'][number]) => {
    if (!v.parts || v.parts.other.length === 0) return null
    const left = v.parts.other.reduce((a, o) => a - Number(o.value), Number(v.parts.trips))
    if (Math.abs(left - Number(v.profit)) >= 0.01) return null
    return [t('dashboard.cards.veh.trips', { value: short(v.parts.trips) }), ...v.parts.other.map((o) => `${o.title.toLowerCase()} ${short(o.value)}`)].join(' − ')
  }
  const q = useFleetMoney()
  const d = q.data
  const max = Math.max(0, ...(d?.vehicles ?? []).map((v) => Math.abs(Number(v.profit))))
  return (
    <CardFrame id="veh" title={t('dashboard.cards.veh.title')} to="/vehicles">
      {!d ? <Waiting q={q} /> : d.vehicles.length === 0 ? <Empty>{t('dashboard.cards.veh.empty')}</Empty> : (
        <>
          <p className="-mt-1 mb-2 text-xs text-muted">{periodLabel(d)}</p>
          <ul className="space-y-1.5">
            {d.vehicles.map((v) => {
              const value = Number(v.profit)
              return (
                <li key={v.vehicle}>
                  <Link to={`/vehicles?q=${encodeURIComponent(v.plate)}`} className="grid grid-cols-[6.5rem_1fr_7.5rem] items-center gap-2 text-sm name-link-host">
                    <span className="name-link truncate font-medium">{v.plate}</span>
                    <span className="h-2 rounded bg-slate-100 dark:bg-slate-800" aria-hidden="true">
                      <span className={`block h-2 rounded ${value < 0 ? 'bg-red-500' : 'bg-emerald-500'}`} style={{ width: max > 0 ? `${String((Math.abs(value) / max) * 100)}%` : '0%' }} />
                    </span>
                    <span className={`text-right tabular-nums ${value < 0 ? 'text-red-600 dark:text-red-400' : ''}`}>{money(v.profit, d.currency)}</span>
                    {formula(v) ? <span className="col-span-3 -mt-1.5 text-xs text-muted">{formula(v)}</span> : null}
                  </Link>
                </li>
              )
            })}
          </ul>
          {d.vehicles_total > d.vehicles.length ? <p className="pt-1 text-xs text-muted">{t('dashboard.cards.terms.more', { count: d.vehicles_total - d.vehicles.length })}</p> : null}
        </>
      )}
      {d && d.skipped > 0 ? <p className="pt-1 text-xs text-amber-700 dark:text-amber-300">{t('dashboard.cards.veh.skipped', { count: d.skipped })}</p> : null}
    </CardFrame>
  )
}

/** «Свой парк и перевозчики»: сколько рейсов и прибыли дал свой транспорт и привлечённые перевозчики. */
function OwnCard() {
  const { t } = useTranslation()
  const { money } = useFormat()
  const q = useFleetMoney()
  const d = q.data
  const own = d ? Number(d.own.profit) : 0
  const hired = d ? Number(d.hired.profit) : 0
  const total = Math.abs(own) + Math.abs(hired)
  return (
    <CardFrame id="own" title={t('dashboard.cards.own.title')} to="/trips">
      {!d ? <Waiting q={q} /> : d.own.trips + d.hired.trips === 0 ? <Empty>{t('dashboard.cards.own.empty')}</Empty> : (
        <>
          <p className="-mt-1 mb-2 text-xs text-muted">{periodLabel(d)}</p>
          <div className="mb-3 flex h-2.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800" aria-hidden="true">
            <span className="bg-brand-500" style={{ width: total > 0 ? `${String((Math.abs(own) / total) * 100)}%` : '50%' }} />
            <span className="bg-amber-400" style={{ width: total > 0 ? `${String((Math.abs(hired) / total) * 100)}%` : '50%' }} />
          </div>
          <div className="grid grid-cols-2 gap-3 text-sm">
            {([['own', d.own, 'bg-brand-500'], ['hired', d.hired, 'bg-amber-400']] as const).map(([key, part, dot]) => (
              <div key={key} className="rounded-control bg-surface-2 px-3 py-2">
                <span className="flex items-center gap-1.5 text-xs text-muted"><span className={`size-2 rounded-full ${dot}`} aria-hidden="true" />{t(`dashboard.cards.own.${key}`)}</span>
                <span className={`block text-base font-semibold tabular-nums ${Number(part.profit) < 0 ? 'text-red-600 dark:text-red-400' : ''}`}>{money(part.profit, d.currency)}</span>
                <span className="block text-xs text-muted">{t('dashboard.tripsCount', { count: part.trips })}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </CardFrame>
  )
}

interface FuelRow { vehicle: number; plate: string; liters: string; km: number; per100: string; usual: string | null; high: boolean }

/** «Топливо»: расход л/100 км за 30 дней по каждой машине; выше обычного (>15 %) - красным. */
function FuelCard() {
  const { t } = useTranslation()
  const q = useQuery({ queryKey: ['dashboard', 'fuel'], queryFn: ({ signal }) => api.get<{ days: number; results: FuelRow[] }>('/dashboard/fuel/', undefined, { signal }) })
  const rows = (q.data?.results ?? []).slice(0, 6)
  const high = (q.data?.results ?? []).filter((r) => r.high).length
  return (
    <CardFrame id="fuel" title={t('dashboard.cards.fuel.title')} to="/vehicles">
      {!q.data ? <Waiting q={q} /> : rows.length === 0 ? <Empty>{t('dashboard.cards.fuel.empty')}</Empty> : (
        <>
          <p className={`-mt-1 mb-2 text-xs ${high > 0 ? 'text-red-600 dark:text-red-400' : 'text-muted'}`}>{high > 0 ? t('dashboard.cards.fuel.high', { count: high }) : t('dashboard.cards.fuel.ok')}</p>
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <li key={r.vehicle}>
                <Link to={`/vehicles?q=${encodeURIComponent(r.plate)}`} className="flex items-center gap-2 py-1.5 text-sm hover:text-brand-700 dark:hover:text-brand-100">
                  <span className={`size-2 shrink-0 rounded-full ${r.high ? 'bg-red-500' : 'bg-emerald-500'}`} aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate font-medium">{r.plate}</span>
                  <span className={`shrink-0 tabular-nums ${r.high ? 'font-semibold text-red-600 dark:text-red-400' : ''}`}>{t('dashboard.cards.fuel.per100', { value: r.per100.replace('.', ',') })}</span>
                  {r.usual ? <span className="w-24 shrink-0 text-right text-xs text-muted">{t('dashboard.cards.fuel.usual', { value: r.usual.replace('.', ',') })}</span> : null}
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </CardFrame>
  )
}

interface DocsData { checks: string[]; count: number; results: { id: number; number: string; client: string; missing: string[]; url: string }[] }

/** «Не хватает документов»: завершённые за 60 дней заказы без CMR, счёта клиенту или акта. */
function DocsCard() {
  const { t } = useTranslation()
  const q = useQuery({ queryKey: ['dashboard', 'docs'], queryFn: ({ signal }) => api.get<DocsData>('/dashboard/docs/', undefined, { signal }) })
  const d = q.data
  return (
    <CardFrame id="docs" title={t('dashboard.cards.docs.title')} to="/orders">
      {!d ? <Waiting q={q} /> : d.checks.length === 0 ? <Empty>{t('dashboard.cards.docs.noModules')}</Empty> : d.count === 0 ? <Empty>{t('dashboard.cards.docs.empty')}</Empty> : (
        <>
          <p className="-mt-1 mb-2 text-xs text-amber-700 dark:text-amber-300">{t('dashboard.cards.docs.count', { count: d.count })}</p>
          <ul className="divide-y divide-line">
            {d.results.map((o) => (
              <li key={o.id}>
                <Link to={o.url} className="flex items-center gap-2 py-1.5 text-sm hover:text-brand-700 dark:hover:text-brand-100">
                  <span className="min-w-0 flex-1 truncate"><span className="font-medium">{o.number}</span> <span className="text-muted">· {o.client}</span></span>
                  <span className="flex shrink-0 gap-1">
                    {o.missing.map((m) => <span key={m} className="rounded bg-amber-500/10 px-1.5 text-[11px] font-medium leading-5 text-amber-700 dark:text-amber-300">{t(`dashboard.cards.docs.kinds.${m}`)}</span>)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </CardFrame>
  )
}

/** Содержимое карточки по id; null - данных для неё нет (например, сводка заказов недоступна). */
export function CardBody({ id, data, bleed = false }: { id: CardId; data: DashboardSummary | undefined; bleed?: boolean }) {
  switch (id) {
    case 'pulse': return <PulseCard />
    case 'plan': return <PlanCard />
    case 'todo': return <TodoCard />
    case 'money': return <MoneyHero bleed={bleed} />
    // без модуля экспедирования сервер не отдаёт top_carriers - карточки нет
    case 'top': return data?.top_carriers ? <TopCard data={data} /> : null
    case 'chat': return <ChatCard />
    case 'auto': return <AutoCard />
    case 'cargo': return <CargoCard />
    case 'insp': return <InspCard />
    case 'fx': return <FxCard />
    case 'map': return <MapCard />
    case 'now': return <NowCard />
    case 'drv': return <DrvCard />
    case 'veh': return <VehCard />
    case 'own': return <OwnCard />
    case 'fuel': return <FuelCard />
    case 'docs': return <DocsCard />
  }
}
