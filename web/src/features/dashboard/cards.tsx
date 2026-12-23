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
import { ChevronRight } from '../../shared/ui/icons'
import { FinanceSummaryCards, ProfitHero } from '../finance/FinanceSummaryCards'
import { useFinanceSummary } from '../finance/hooks'
import { useShortMoney } from '../finance/profit'
import { useReminders } from '../fleet/hooks'
import { listDrivers } from '../drivers/api'
import { DRIVER_STATUSES } from '../drivers/types'
import { listVehicles } from '../fleet/api'
import { VEHICLE_STATUSES } from '../fleet/types'
import { useGpsAutoRefresh, useGpsUnits } from '../gps/hooks'
import { TONE_COLOR, useUnitMarks, type UnitTone } from '../gps/marks'
import { getInspections } from '../maintenance/api'
import { useConversations, useUnread } from '../messenger/hooks'
import type { CardId } from './board'
import { PeriodPicker } from './PeriodPicker'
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

/** «Требует решения»: всё, что ждёт человека, одним списком; строка целиком ведёт к самому документу. */
interface TodoRow { key: string; title: string; detail: string; tone: 'red' | 'amber' | 'blue'; to: string }
interface InvoiceRow { id: number; number: string; client: { name: string } | null; due_date: string | null; balance: string; currency: { code?: string } | null }

/**
 * «Требует решения»: конкретные дела - просроченное у машины или водителя, скоро истекающие сроки,
 * погрузки, что не состоялись, просроченный счёт клиента, непрочитанное. Без кнопок: вся строка -
 * ссылка на машину, водителя, рейс, заказ или счёт; остальное - строкой со ссылкой на список.
 */
function TodoCard() {
  const { t } = useTranslation()
  const { money } = useFormat()
  const { hasModule, hasPermission } = useSession()
  const canFinance = hasModule('finance') && hasPermission('finance.view')
  const access = useTermsAccess()
  const fleet = useReminders(access.fleet).data?.results ?? []
  const drivers = useDriverReminders(access.drivers).data?.results ?? []
  const chat = useUnread().data?.total ?? 0
  const loads = useLogistics().data?.loads ?? []
  const invoices = useQuery({
    queryKey: ['dashboard', 'todo', 'overdue-invoices'],
    queryFn: ({ signal }) => api.get<{ count: number; results: InvoiceRow[] }>('/finance/invoices/', { direction: 'out', status: 'overdue', page_size: 3 }, { signal }),
    enabled: canFinance,
  }).data
  const rows: TodoRow[] = []
  for (const l of loads.filter((r) => r.late).slice(0, 3)) rows.push({ key: `l${String(l.id)}`, title: `${l.order}: ${l.name}`, detail: t('dashboard.cards.todo.loadLate', { city: l.city || '—', when: ruDate(l.window_from) }), tone: 'red', to: l.url })
  const overdueVeh = fleet.filter((r) => r.state === 'overdue')
  for (const r of overdueVeh.slice(0, 3)) rows.push({ key: `v${String(r.vehicle)}-${r.title}`, title: `${r.plate}: ${r.title}`, detail: r.due_date ? t('dashboard.cards.todo.overdueSince', { date: ruDate(r.due_date) }) : t('dashboard.cards.todo.overdueKm'), tone: 'red', to: `/vehicles/${String(r.vehicle)}` })
  if (overdueVeh.length > 3) rows.push({ key: 'v-more', title: t('dashboard.cards.todo.fleet', { count: overdueVeh.length }), detail: '', tone: 'red', to: '/maintenance' })
  const overdueDrv = drivers.filter((r) => r.state === 'overdue')
  for (const r of overdueDrv.slice(0, 3)) rows.push({ key: `d${String(r.driver)}-${r.title}`, title: `${r.full_name}: ${r.title}`, detail: r.due_date ? t('dashboard.cards.todo.overdueSince', { date: ruDate(r.due_date) }) : '', tone: 'red', to: `/drivers/${String(r.driver)}` })
  if (overdueDrv.length > 3) rows.push({ key: 'd-more', title: t('dashboard.cards.todo.drivers', { count: overdueDrv.length }), detail: '', tone: 'red', to: '/drivers' })
  for (const inv of invoices?.results ?? []) rows.push({ key: `i${String(inv.id)}`, title: `${t('dashboard.cards.todo.invoice', { number: inv.number })}${inv.client ? ` · ${inv.client.name}` : ''}`, detail: t('dashboard.cards.todo.invoiceOverdue', { amount: money(inv.balance, inv.currency?.code), date: inv.due_date ? ruDate(inv.due_date) : '—' }), tone: 'red', to: `/finance/invoices/${String(inv.id)}` })
  if ((invoices?.count ?? 0) > (invoices?.results.length ?? 0)) rows.push({ key: 'i-more', title: t('dashboard.cards.todo.invoicesMore', { count: (invoices?.count ?? 0) - (invoices?.results.length ?? 0) }), detail: '', tone: 'red', to: '/finance?tab=invoices&status=overdue&direction=out' })
  const soon = [
    ...fleet.filter((r) => r.state !== 'overdue').map((r) => ({ key: `sv${String(r.vehicle)}-${r.title}`, title: `${r.plate}: ${r.title}`, detail: r.due_date ? t('dashboard.cards.todo.dueDate', { date: ruDate(r.due_date) }) : t('dashboard.cards.todo.dueKm', { km: r.due_km ?? 0 }), to: `/vehicles/${String(r.vehicle)}` })),
    ...drivers.filter((r) => r.state !== 'overdue').map((r) => ({ key: `sd${String(r.driver)}-${r.title}`, title: `${r.full_name}: ${r.title}`, detail: r.due_date ? t('dashboard.cards.todo.dueDate', { date: ruDate(r.due_date) }) : '', to: `/drivers/${String(r.driver)}` })),
  ]
  for (const r of soon.slice(0, 3)) rows.push({ ...r, tone: 'amber' })
  if (chat > 0) rows.push({ key: 'chat', title: t('dashboard.cards.todo.chat', { count: chat }), detail: '', tone: 'blue', to: '/messenger' })
  const detailTone = { red: 'text-red-600 dark:text-red-400', amber: 'text-amber-700 dark:text-amber-300', blue: 'text-muted' }
  const dot = { red: 'bg-red-500', amber: 'bg-amber-500', blue: 'bg-brand-500' }
  return (
    <CardFrame id="todo" title={t('dashboard.cards.todo.title')}>
      {rows.length === 0 ? <Empty>{t('dashboard.cards.todo.empty')}</Empty> : (
        <ul className="divide-y divide-line">
          {rows.map((r) => (
            <li key={r.key}>
              <Link to={r.to} className="group flex items-center gap-3 py-2">
                <span className={`size-2 shrink-0 rounded-full ${dot[r.tone]}`} aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-ink group-hover:text-brand-700 dark:group-hover:text-brand-100">{r.title}</span>
                  {r.detail ? <span className={`block text-sm ${detailTone[r.tone]}`}>{r.detail}</span> : null}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </CardFrame>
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
  const plan = useQuery({
    queryKey: ['dashboard', 'loads-plan'],
    queryFn: ({ signal }) => api.get<PlanData>('/dashboard/loads-plan/', undefined, { signal }),
    staleTime: 60_000,
  }).data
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
      {!plan ? <Empty>{t('common.loading')}</Empty> : empty ? <Empty>{t('dashboard.cards.plan.empty')}</Empty> : (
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

/** «Сейчас»: строка счётчиков вверху дашборда - в пути, ждут погрузки, нельзя в рейс, в ремонте, грузы без машины. */
function PulseCard() {
  const { t } = useTranslation()
  const { hasModule, hasPermission } = useSession()
  const access = useTermsAccess()
  const trips = useQuery({
    queryKey: ['trips', 'status-counts', 'pulse'],
    queryFn: ({ signal }) => api.get<{ by_status: { status_id: number; code: string; count: number }[] }>('/trips/status-counts/', undefined, { signal }),
    enabled: hasPermission('trips.view'),
  }).data
  const queue = useQuery({
    queryKey: ['consignments', 'queue-count'],
    queryFn: ({ signal }) => api.get<{ count: number }>('/consignments/', { without_trip: 1, page_size: 1 }, { signal }),
    enabled: hasPermission('orders.view'),
  }).data
  const repair = useQuery({
    queryKey: ['dashboard', 'pulse', 'repair'],
    queryFn: ({ signal }) => listVehicles({ q: '', kind: '', status: 'repair', ordering: 'plate', page: 1, pageSize: 1 }, signal),
    enabled: access.fleet,
  }).data
  const reminders = useReminders(access.fleet).data?.results
  const sum = (codes: string[]) => (trips?.by_status ?? []).filter((s) => codes.includes(s.code)).reduce((a, s) => a + s.count, 0)
  const blocked = new Set((reminders ?? []).filter((r) => r.state === 'overdue').map((r) => r.vehicle)).size
  const items = [
    trips ? { key: 'moving', value: sum(['IN_PROGRESS', 'UNLOADING']), to: '/trips?stage=moving', tone: 'text-ink' } : null,
    trips ? { key: 'waiting', value: sum(['PLANNED', 'ASSIGNED']), to: '/trips?stage=waiting', tone: 'text-ink' } : null,
    access.fleet && reminders ? { key: 'blocked', value: blocked, to: '/vehicles', tone: blocked > 0 ? 'text-red-600 dark:text-red-400' : 'text-ink' } : null,
    access.fleet && repair ? { key: 'repair', value: repair.count, to: '/vehicles?status=repair', tone: 'text-ink' } : null,
    queue && hasModule('logistics') ? { key: 'queue', value: queue.count, to: '/consignments?withoutTrip=1', tone: queue.count > 0 ? 'text-amber-700 dark:text-amber-300' : 'text-ink' } : null,
  ].filter((x): x is NonNullable<typeof x> => x !== null)
  if (items.length === 0) return null
  return (
    <section aria-label={t('dashboard.cards.pulse.title')} className="flex items-stretch divide-x divide-line overflow-hidden rounded-card border border-line bg-surface shadow-card">
      {items.map((i) => (
        <Link key={i.key} to={i.to} className="flex min-w-0 flex-1 flex-col items-center justify-center px-1 py-1.5 hover:bg-surface-2 md:flex-row md:gap-2 md:px-3">
          <span className={`text-lg font-bold leading-6 tabular-nums ${i.tone}`}>{i.value}</span>
          <span className="line-clamp-2 max-w-full break-words text-center text-[10px] leading-3 text-muted md:text-sm md:leading-4 md:text-ink">{t(`dashboard.cards.pulse.${i.key}`)}</span>
        </Link>
      ))}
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
      {!cargo ? <Empty>{t('common.loading')}</Empty> : (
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
  const drafts = useQuery({
    queryKey: ['dashboard', 'auto', 'drafts'],
    queryFn: ({ signal }) => api.get<{ count: number; results: DraftInvoice[] }>('/finance/invoices/', { direction: 'out', status: 'draft', page_size: 5 }, { signal }),
  }).data
  return (
    <CardFrame id="auto" title={t('dashboard.cards.auto.title')} to="/finance?tab=invoices&status=draft&direction=out">
      {!drafts ? <Empty>{t('common.loading')}</Empty> : drafts.results.length === 0 ? <Empty>{t('dashboard.cards.auto.empty')}</Empty> : (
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
      {q.isPending ? <Empty>{t('common.loading')}</Empty> : rows.length === 0 ? <Empty>{t('dashboard.cards.insp.empty')}</Empty> : (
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
  const finance = useFinanceSummary(true, financePeriodQuery(period, session?.company.timezone ?? 'UTC') ?? undefined).data
  const base = finance?.base_currency
  return (
    <CardFrame id="fx" title={t('dashboard.cards.fx.title')} to="/finance?tab=payments">
      {!finance ? <Empty>{t('common.loading')}</Empty> : !base ? <Empty>{t('dashboard.cards.fx.noBase')}</Empty> : (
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
      {units.isPending ? <Empty>{t('common.loading')}</Empty> : withPos.length === 0 ? <Empty>{t('dashboard.cards.map.empty')}</Empty> : (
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

function StatusCounts({ id, title, to, rows, label, link }: { id: string; title: string; to: string; rows: { status: string; count: number }[] | undefined; label: (s: string) => string; link: (s: string) => string }) {
  const { t } = useTranslation()
  const tone: Record<string, string> = { active: 'text-emerald-600 dark:text-emerald-400', repair: 'text-red-600 dark:text-red-400', on_leave: 'text-amber-600 dark:text-amber-400' }
  return (
    <CardFrame id={id} title={title} to={to}>
      {!rows ? <Empty>{t('common.loading')}</Empty> : (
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
  return <StatusCounts id="now" title={t('dashboard.cards.now.title')} to="/vehicles" rows={q.data} label={(s) => t(`fleet.status.${s}`)} link={(s) => `/vehicles?status=${s}`} />
}

/** «Водители»: сколько работает, в отпуске и не работает. */
function DrvCard() {
  const { t } = useTranslation()
  const q = useStatusCounts('drivers', DRIVER_STATUSES, (status, signal) => listDrivers({ q: '', status, ordering: 'full_name', page: 1, pageSize: 1 }, signal))
  return <StatusCounts id="drv" title={t('dashboard.cards.drv.title')} to="/drivers" rows={q.data} label={(s) => t(`drivers.status.${s}`)} link={(s) => `/drivers?status=${s}`} />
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
      {!d ? <Empty>{t('common.loading')}</Empty> : d.vehicles.length === 0 ? <Empty>{t('dashboard.cards.veh.empty')}</Empty> : (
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
  const d = useFleetMoney().data
  const own = d ? Number(d.own.profit) : 0
  const hired = d ? Number(d.hired.profit) : 0
  const total = Math.abs(own) + Math.abs(hired)
  return (
    <CardFrame id="own" title={t('dashboard.cards.own.title')} to="/trips">
      {!d ? <Empty>{t('common.loading')}</Empty> : d.own.trips + d.hired.trips === 0 ? <Empty>{t('dashboard.cards.own.empty')}</Empty> : (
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
      {q.isPending ? <Empty>{t('common.loading')}</Empty> : rows.length === 0 ? <Empty>{t('dashboard.cards.fuel.empty')}</Empty> : (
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
      {!d ? <Empty>{t('common.loading')}</Empty> : d.checks.length === 0 ? <Empty>{t('dashboard.cards.docs.noModules')}</Empty> : d.count === 0 ? <Empty>{t('dashboard.cards.docs.empty')}</Empty> : (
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
export function CardBody({ id, data }: { id: CardId; data: DashboardSummary | undefined }) {
  switch (id) {
    case 'pulse': return <PulseCard />
    case 'plan': return <PlanCard />
    case 'todo': return <TodoCard />
    case 'money': return <MoneyCard />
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
