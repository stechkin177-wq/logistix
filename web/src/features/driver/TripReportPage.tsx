import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router'
import { errorMessage } from '../../shared/api/errors'
import { useSession } from '../../shared/auth/useSession'
import { Banner } from '../../shared/ui/Banner'
import { Spinner } from '../../shared/ui/Spinner'
import type { ReportDraft } from '../reports/api'
import { useDriverReportForm } from '../reports/hooks'
import { StatusBadge } from '../reports/ReportView'
import type { DriverReportData } from '../reports/types'
import { useDriverReportTypes, useDriverTrip } from './hooks'
import { queuedReport } from './offline/queue'
import { ChatView } from './money/ChatView'
import { daysBetween, fromReport, lastUsed, today, withoutStop, withStop, type DraftLine, type DraftMove, type Group, type TripDraft } from './money/draft'
import { ExchangeForm, ExpenseForm, FuelForm, IncomeForm, type FormProps } from './money/EntryForms'
import { FinishView, LeftView } from './money/FinishViews'
import { Entries, HomeView } from './money/HomeView'
import { GroupRows, SummaryView } from './money/SummaryView'
import { Head, Rows, useDayText } from './money/ui'
import { useTripDraft } from './money/useTripDraft'

const put = <T extends { key: string }>(items: T[], item: T): T[] => (items.some((x) => x.key === item.key) ? items.map((x) => (x.key === item.key ? item : x)) : [...items, item])
const GROUP_TITLE: Record<Group, string> = { expense: 'driver.money.expenses', fuel: 'driver.money.fuelMoney', card: 'driver.money.fuelCard', money: 'driver.money.income', exchange: 'driver.money.exchange' }

/** Экраны рейса и отчёта. Экран задан в адресе (?view=), поэтому кнопка «назад» телефона работает. */
function Screens({ tripId, data, queued }: { tripId: number; data: DriverReportData; queued?: ReportDraft }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const location = useLocation()
  const [params, setParams] = useSearchParams()
  const trip = useDriverTrip(tripId).data
  const types = useDriverReportTypes().data?.results ?? []
  const state = useTripDraft(tripId, data, queued)
  const dayText = useDayText()
  const { draft, update } = state
  const { form, report } = data
  const codes = data.currencies.map((c) => c.code)
  const [country, setCountry] = useState(() => lastUsed(draft, form, codes).country)
  const [day, setDay] = useState(today)
  const view = params.get('view') ?? (form.completed || report.status === 'rejected' ? 'report' : 'entry')
  const canFinish = trip?.actions.includes('complete') ?? false
  const go = (next: string, extra: Record<string, string> = {}, replace = false) => { setParams({ view: next, ...extra }, { replace }) }
  const back = () => { if (location.key === 'default') setParams({}, { replace: true }); else void navigate(-1) }
  const add = (lines: DraftLine[], moves: DraftMove[]) => {
    update((d) => ({
      ...d, lines: lines.reduce(put, d.lines), moves: moves.reduce(put, d.moves),
      trip_data: lines.filter((l) => l.source !== 'sheet').reduce((x, l) => withStop(x, l.country ?? '', l.spent_on), d.trip_data),
    }))
    const last = lines[lines.length - 1]
    if (last?.country) setCountry(last.country)
  }
  const saveData = (trip_data: TripDraft['trip_data']) => { update((d) => ({ ...d, trip_data })) }
  const props: FormProps & { day: string } = {
    data, draft, day, onBack: back,
    onSaveLine: (l) => { add([l], []); back() },
    onSaveMove: (m) => { add([], [m]); back() },
    onRemove: (key) => {
      update((d) => {
        const lines = d.lines.filter((x) => x.key !== key)
        return { ...d, lines, moves: d.moves.filter((x) => x.key !== key), trip_data: withoutStop(d.trip_data, d.lines.find((x) => x.key === key), lines) }
      })
      back()
    },
  }
  if (view === 'fuel') return <FuelForm {...props} country={country} />
  if (view === 'income') return <IncomeForm {...props} />
  if (view === 'exchange') return <ExchangeForm {...props} />
  if (view === 'edit') {
    const line = draft.lines.find((x) => x.key === params.get('key'))
    const move = draft.moves.find((x) => x.key === params.get('key'))
    if (line?.kind === 'expense') return <ExpenseForm {...props} line={line} />
    if (line) return <FuelForm {...props} line={line} country={country} />
    if (move?.kind === 'exchange') return <ExchangeForm {...props} move={move} />
    if (move) return <IncomeForm {...props} move={move} />
  }
  if (view === 'chat') return <ChatView tripId={tripId} data={data} draft={draft} country={country} onAdd={add} onEdit={(key) => { go('edit', { key }) }} onBack={back} />
  if (view === 'finish') return <FinishView data={data} draft={draft} trip={trip} onSave={saveData} onNext={() => { go('left', {}, true) }} onBack={back} />
  if (view === 'left') return <LeftView data={data} draft={draft} onSave={saveData} onNext={() => { go('report', {}, true) }} onBack={back} />
  if (view === 'list') {
    const kind = params.get('kind') as Group | null
    return (
      <div className="space-y-3">
        <Head title={t(kind ? GROUP_TITLE[kind] : 'driver.money.entries')} onBack={back} />
        <Entries data={data} draft={draft} group={kind ?? undefined} onOpen={(key) => { go('edit', { key }) }} />
      </div>
    )
  }
  const started = draft.trip_data.departed_on ?? form.departed_on
  const home = view !== 'report'
  const home1 = home && !form.completed
  const n = started ? daysBetween(started, today()) : 0
  const until = draft.trip_data.arrived_on ?? form.arrived_on
  return (
    <div className="flex min-h-full flex-col gap-3">
      <Head title={t(home ? 'driver.money.myTrip' : 'driver.money.report')} note={home1 ? (n > 0 ? t('driver.money.dayN', { n }) : report.trip_number) : started && until ? `${dayText(started)} – ${dayText(until)}` : report.trip_number}
        onBack={() => { if (home && form.completed) back(); else void navigate(`/driver/trips/${String(tripId)}`) }} />
      {report.status === 'rejected' && report.review_note ? <Banner kind="error">{t('reports.driver.returned', { note: report.review_note })}</Banner> : null}
      {home
        ? <HomeView tripId={tripId} data={data} draft={draft} trip={trip} types={types} country={country} onCountry={setCountry} day={day} onDay={setDay} onAdd={add} go={go} flush={state.flush} />
        : <SummaryView tripId={tripId} data={data} state={state} types={types} canFinish={canFinish} over={data.form.completed || trip?.status.code === 'COMPLETED' || trip?.status.code === 'CANCELLED'} go={go} />}
    </div>
  )
}

/** Отчёт сдан: водитель видит только статус и то, что записал сам. */
function Sent({ data }: { data: DriverReportData }) {
  const { t } = useTranslation()
  const { report } = data
  const draft = fromReport(report)
  const docs = (report.documents ?? []).length
  return (
    <div className="space-y-3">
      <div className="rounded-card bg-brand-50 p-4 dark:bg-brand-950/40"><p className="mb-1 text-sm text-muted">{t('driver.money.status')}</p><StatusBadge status={report.status} /></div>
      <p className="text-sm leading-relaxed text-muted">{t(report.status === 'accepted' ? 'reports.driver.accepted' : 'driver.money.sentHint')}</p>
      <Rows><GroupRows draft={draft} />{docs > 0 ? <div className="flex min-h-13 items-center justify-between border-t border-line py-2 text-[15px] font-medium"><span>{t('reports.driver.docsStep')}</span><span className="font-semibold">{docs}</span></div> : null}</Rows>
    </div>
  )
}

/** Рейс водителя: расходы по ходу, завершение, сдача отчёта. Пока не сдан - можно править. */
export function TripReportPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const tripId = Number(useParams().id)
  const query = useDriverReportForm(tripId)
  const { session } = useSession()
  const userId = session?.user.id ?? 0
  const local = useQuery({ queryKey: ['driver-queue', userId, tripId], queryFn: async () => (await queuedReport(userId, tripId)) ?? null, gcTime: 0, staleTime: Infinity })
  if (query.isPending || local.isPending) return <Spinner />
  if (query.isError) return <Banner kind="error">{errorMessage(query.error, t)}</Banner>
  const { report } = query.data
  if (report.status === 'submitted' || report.status === 'accepted') {
    return (
      <div className="space-y-3">
        <Head title={t('driver.money.report')} note={report.trip_number} onBack={() => { void navigate(`/driver/trips/${String(tripId)}`) }} />
        <Sent data={query.data} />
      </div>
    )
  }
  return <Screens key={tripId} tripId={tripId} data={query.data} queued={local.data?.draft} />
}
