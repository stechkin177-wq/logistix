import { useState } from 'react'
import { useNewFromUrl } from '../../../shared/hooks/useNewFromUrl'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useNavigate } from 'react-router'
import { errorMessage } from '../../../shared/api/errors'
import { useHandbookValues } from '../../../shared/handbooks/useHandbook'
import { usePageFallback } from '../../../shared/hooks/usePageFallback'
import { codecs, useUrlState } from '../../../shared/hooks/useUrlState'
import { Badge } from '../../../shared/ui/Badge'
import { Button } from '../../../shared/ui/Button'
import { Checkbox } from '../../../shared/ui/Checkbox'
import { Combobox } from '../../../shared/ui/Combobox'
import { DataTable, type Column } from '../../../shared/ui/DataTable'
import { EmptyState } from '../../../shared/ui/EmptyState'
import { FilterBar, FilterItem } from '../../../shared/ui/FilterBar'
import { Money } from '../../../shared/ui/Money'
import { PAGE_SIZES, Pagination } from '../../../shared/ui/Pagination'
import { SegmentedControl } from '../../../shared/ui/SegmentedControl'
import { Select } from '../../../shared/ui/Select'
import { TransfersPage } from '../../tracking/pages/TransfersPage'
import { TextField } from '../../../shared/ui/TextField'
import { HaulBadge, TripExecutor } from '../../company/HaulBadge'
import { useHaul } from '../../company/haul'
import { searchCarriers } from '../../carriers/api'
import { useCurrencies, usePartyOption } from '../../orders/hooks'
import { TripStatusControl } from '../components/TripStatusControl'
import { TripTrack } from '../components/TripTrack'
import { QuickTabs } from '../../../shared/ui/QuickTabs'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../../shared/api/client'
import { ExcelButton } from '../../../shared/ui/ExcelButton'
import { exportTrips } from '../api'
import { useTripList } from '../hooks'
import type { Trip } from '../types'
import { useLabels } from '../../labels/hooks'
import { LabelChips } from '../../labels/LabelChip'
import { PageHeader } from '../../../shared/ui/PageHeader'
import { Plus, Route } from '../../../shared/ui/icons'
import { WriteButton } from '../../../shared/ui/WriteButton'
import { CreateTripDrawer } from '../../consignments/components/CreateTripDrawer'

const SCHEMA = {
  view: codecs.oneOf(['trips', 'transfers'] as const, 'trips'),
  q: codecs.string(''),
  order: codecs.id(),
  status: codecs.id(),
  stage: codecs.oneOf(['', 'moving', 'waiting'] as const, ''),
  carrier: codecs.id(),
  label: codecs.id(),
  consolidated: codecs.flag(),
  open: codecs.id(), // карточка рейса открывается сразу (переход после «Создать рейс»)
  page: codecs.positiveInt(1),
  pageSize: codecs.choiceInt(PAGE_SIZES, 50),
}

/** Рейсы: фильтры в адресе (q и order приходят по ссылкам со страницы заказа), статус на месте, карточка - отдельная страница. */
export function TripsPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [state, setState] = useUrlState(SCHEMA, { pageKey: 'page' })
  const list = useTripList(state)
  const openNew = useNewFromUrl()
  const [creating, setCreating] = useState(openNew)
  usePageFallback(list.error, state.page, () => { setState({ page: 1 }) })
  const statuses = useHandbookValues('trip_status')
  const labels = useLabels()
  const { codeOf } = useCurrencies()
  const carrier = usePartyOption('carriers', state.carrier)
  const filtered = state.q !== '' || state.order !== null || state.status !== null || state.stage !== '' || state.carrier !== null || state.label !== null || state.consolidated
  const reset = () => { setState({ q: '', order: null, status: null, stage: '', carrier: null, label: null, consolidated: false }) }
  // вкладки: числа по статусам с теми же фильтрами, кроме статуса и «только сборные»
  const countsQuery = { q: state.q || undefined, order: state.order ?? undefined, carrier: state.carrier ?? undefined, label: state.label ?? undefined }
  const counts = useQuery({
    queryKey: ['trips', 'status-counts', countsQuery],
    queryFn: ({ signal }) => api.get<{ total: number; consolidated: number; by_status: { status_id: number; name: string; code: string; count: number }[] }>('/trips/status-counts/', countsQuery, { signal }),
  }).data
  const STAGE_CODES = { moving: ['IN_PROGRESS', 'UNLOADING'], waiting: ['PLANNED', 'ASSIGNED'] }
  const stageCount = (stage: 'moving' | 'waiting') => (counts?.by_status ?? []).filter((s) => STAGE_CODES[stage].includes(s.code)).reduce((a, s) => a + s.count, 0)
  // «Грузы без рейса N» - очередь распределения
  const queue = useQuery({
    queryKey: ['consignments', 'queue-count'],
    queryFn: ({ signal }) => api.get<{ count: number }>('/consignments/', { without_trip: 1, page_size: 1 }, { signal }),
  }).data?.count ?? 0

  const { onlyOwn, mixed, haulOf } = useHaul()
  // у компании только со своими машинами перевозчиков нет; колонки остаются, если в списке есть прежние наёмные рейсы
  const withCarriers = !onlyOwn || (list.data?.results ?? []).some((x) => x.carrier !== null)
  const columns: Column<Trip>[] = [
    {
      key: 'number',
      header: t('trips.number'),
      cell: (trip) => (
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Link to={`/trips/${String(trip.id)}`} className="name-link">
            {trip.number}
          </Link>
          <LabelChips labels={trip.labels} />
        </span>
      ),
    },
    { key: 'status', header: t('common.status'), cell: (trip) => <TripStatusControl trip={trip} layout={({ select }) => select} /> },
    {
      key: 'track',
      hideOnMobile: true,
      header: t('trips.track.title'),
      // ход рейса; кнопка следующего шага - только в карточке рейса (решение владельца)
      cell: (trip) => <TripTrack code={trip.status_code} />,
    },
    ...(withCarriers ? [{ key: 'carrier', hideOnMobile: true, header: mixed || onlyOwn ? t('trips.haul.label') : t('trips.carrier'), cell: (trip: Trip) => <TripExecutor trip={trip} /> }] : []),
    { key: 'vehicle', header: t('trips.vehicleDriver'), cell: (trip) => [trip.vehicle_plate, trip.driver_name].filter(Boolean).join(' / ') },
    {
      key: 'orders',
      hideOnMobile: true,
      header: t('trips.orders'),
      cell: (trip) => (
        <span className="flex flex-wrap items-center gap-x-2">
          {trip.orders.map((o) => (
            <Link key={o.id} to={`/orders/${String(o.id)}`} className="name-link">{o.number}</Link>
          ))}
          {trip.is_consolidated ? <Badge tone="info">{t('trips.consolidatedShort')}</Badge> : null}
        </span>
      ),
    },
    { key: 'cargo', hideOnMobile: true, header: t('trips.cargo'), cell: (trip) => (trip.consignments.length === 0 ? <Badge tone="warning">{t('trips.noCargoBadge')}</Badge> : trip.consignments.map((c) => c.name).join(', ')) },
    ...(withCarriers ? [{ key: 'carrier_price', hideOnMobile: true, header: t('trips.carrierPrice'), align: 'right' as const, cell: (trip: Trip) => haulOf(trip) === 'own' && Number(trip.carrier_price) === 0 ? <span className="text-muted">—</span> : <Money value={trip.carrier_price} currency={codeOf(trip.currency) || undefined} /> }] : []),
  ]

  // прежние ссылки /trips?open=ID ведут на страницу рейса
  if (state.open !== null) return <Navigate to={`/trips/${String(state.open)}`} replace />

  const switcher = (
    <SegmentedControl
      label={t('trips.viewLabel')}
      value={state.view}
      options={[{ value: 'trips', label: t('nav.trips') }, { value: 'transfers', label: t('nav.transfers') }]}
      onChange={(view) => { setState({ view: view === 'transfers' ? 'transfers' : 'trips', page: 1 }) }}
    />
  )
  if (state.view === 'transfers') {
    return (
      <div className="space-y-3">
        <PageHeader icon={Route} title={t('nav.transfers')} actions={switcher} />
        <TransfersPage embedded />
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <PageHeader icon={Route} title={t('nav.trips')} hint="trips" summary={list.data ? [t('summary.trips', { count: list.data.count }), queue > 0 ? t('summary.queue', { count: queue }) : null].filter(Boolean).join(', ') : undefined} actions={<div className="flex flex-wrap items-center gap-2">{queue > 0 ? <Link to="/consignments?withoutTrip=1" className="inline-flex h-9 items-center gap-1.5 rounded-control border border-amber-500/40 bg-amber-500/10 px-3 text-sm font-medium text-amber-800 hover:bg-amber-500/20 dark:text-amber-200">{t('trips.queueButton', { count: queue })}</Link> : null}<ExcelButton download={() => exportTrips(state)} fallbackName="trips.xlsx" /><WriteButton permission="trips.create" variant="primary" icon={Plus} onClick={() => { setCreating(true) }}>{t('trips.new')}</WriteButton>{switcher}</div>} />
      {counts ? (
        <QuickTabs
          label={t('trips.statusTabs')}
          tabs={[
            { key: 'all', label: t('orders.tabAll'), count: counts.total, active: state.status === null && state.stage === '' && !state.consolidated, onClick: () => { setState({ status: null, stage: '', consolidated: false }) } },
            // этапы - так же, как «Сейчас» на дашборде: «В пути» = в пути + выгрузка, «Ждут погрузки» = планируется + ожидает выезда
            ...(['moving', 'waiting'] as const).map((stage) => ({
              key: stage, label: t(`trips.stage.${stage}`), count: stageCount(stage), active: state.stage === stage,
              onClick: () => { setState({ stage, status: null, consolidated: false }) },
            })),
            ...counts.by_status.filter((s) => s.count > 0 || s.status_id === state.status).map((s) => ({
              key: String(s.status_id), label: s.name, count: s.count, active: state.status === s.status_id && state.stage === '' && !state.consolidated,
              onClick: () => { setState({ status: s.status_id, stage: '', consolidated: false }) },
            })),
            ...(counts.consolidated > 0 || state.consolidated ? [{ key: 'cons', label: t('trips.consolidatedTab'), count: counts.consolidated, active: state.consolidated, onClick: () => { setState({ status: null, stage: '', consolidated: true }) } }] : []),
          ]}
        />
      ) : null}
      <FilterBar search={<FilterItem className="w-auto"> <TextField label={t('common.search')} hideLabel type="search" placeholder={t('trips.searchPlaceholder')} value={state.q} onChange={(e) => { setState({ q: e.target.value }, { replace: true }) }} /> </FilterItem>} canReset={filtered} onReset={reset}>
        <FilterItem>
          <Select label={t('common.status')} hideLabel value={state.status === null ? '' : String(state.status)} placeholder={t('common.status')} options={statuses.values.map((s) => ({ value: String(s.id), label: s.name }))} onChange={(v) => { setState({ status: v ? Number(v) : null, stage: '' }) }} />
        </FilterItem>
        {onlyOwn && state.carrier === null ? null : <FilterItem className="w-56">
          <Combobox label={t('trips.carrier')} placeholder={t('trips.carrier')} hideLabel queryKey={['carriers', 'search']} fetchOptions={searchCarriers} value={carrier} onChange={(o) => { setState({ carrier: o?.id ?? null }) }} />
        </FilterItem>}
        <FilterItem>
          <Select label={t('labels.filter')} hideLabel value={state.label === null ? '' : String(state.label)} placeholder={t('labels.filter')} options={(labels.data ?? []).map((l) => ({ value: String(l.id), label: l.name }))} onChange={(v) => { setState({ label: v ? Number(v) : null }) }} />
        </FilterItem>
        <FilterItem className="w-auto">
          <Checkbox label={t('trips.onlyConsolidated')} checked={state.consolidated} onChange={(e) => { setState({ consolidated: e.target.checked }) }} />
        </FilterItem>
        {state.order !== null ? (
          <FilterItem className="w-auto">
            <Badge tone="info">{t('trips.orderFilter', { id: state.order })}</Badge>
          </FilterItem>
        ) : null}
      </FilterBar>
      <DataTable tableId="trips"
        onRowClick={(trip) => { void navigate(`/trips/${String(trip.id)}`) }}
        mobileRow={(trip) => {
          // карточка рейса на телефоне (как в макете): маршрут крупно, груз, машина/водитель или перевозчик,
          // полоса хода; статус - выбором (решение владельца), «Позвонить водителю» - пока рейс в пути
          const route = tripRoute(trip)
          const moving = trip.status_code === 'IN_PROGRESS' || trip.status_code === 'UNLOADING'
          return (
            <TripStatusControl
              trip={trip}
              layout={({ select }) => (
                <div className="space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <Link to={`/trips/${String(trip.id)}`} className="min-w-0 text-base font-semibold leading-snug text-ink">{route || trip.number}</Link>
                    {select}
                  </div>
                  {trip.consignments.length > 0 ? <p className="truncate text-sm text-muted">{trip.consignments.map((c) => c.name).join(', ')}</p> : null}
                  <p className="min-w-0 truncate text-sm text-muted">{[trip.vehicle_plate, trip.driver_name || trip.carrier_name, route ? trip.number : null].filter(Boolean).join(', ')}</p>
                  <HaulBadge haul={haulOf(trip)} />
                  <TripTrack code={trip.status_code} />
                  {moving && trip.driver_phone ? (
                    <a href={`tel:${trip.driver_phone}`} className="mt-1 flex h-11 items-center justify-center rounded-control border border-line bg-surface text-sm font-semibold text-ink shadow-sm">{t('trips.callDriver')}</a>
                  ) : null}
                </div>
              )}
            />
          )
        }}
        caption={t('nav.trips')}
        columns={columns}
        rows={list.data?.results}
        rowKey={(trip) => trip.id}
        loading={list.isFetching}
        error={list.isError ? errorMessage(list.error, t) : undefined}
        onRetry={() => void list.refetch()}
        empty={
          filtered ? (
            <EmptyState title={t('common.noResults')} hint={t('parties.tryOtherFilters')}>
              <Button onClick={reset}>{t('common.reset')}</Button>
            </EmptyState>
          ) : (
            <EmptyState title={t('trips.empty')} hint={t('trips.emptyHint')}>
              <Link to="/consignments?withoutTrip=1" className="text-brand-700 hover:underline dark:text-brand-300">{t('trips.toQueue')}</Link>
            </EmptyState>
          )
        }
      />
      <Pagination page={state.page} pageSize={state.pageSize} count={list.data?.count ?? 0} onPage={(page) => { setState({ page }) }} onPageSize={(pageSize) => { setState({ pageSize }) }} />
      {creating ? <CreateTripDrawer selected={[]} onClose={() => { setCreating(false) }} onCreated={() => { setCreating(false) }} /> : null}
    </div>
  )
}

/** Маршрут рейса по участкам: первый город погрузки → последний город выгрузки. */
function tripRoute(trip: Trip): string {
  const legs = [...(trip.legs ?? [])].sort((a, b) => a.leg_seq - b.leg_seq)
  const from = legs.find((l) => l.from_stop?.city)?.from_stop?.city
  const to = [...legs].reverse().find((l) => l.to_stop?.city)?.to_stop?.city
  return from && to && from !== to ? `${from} → ${to}` : ''
}
