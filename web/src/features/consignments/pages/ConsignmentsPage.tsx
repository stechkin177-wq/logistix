import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import { errorMessage } from '../../../shared/api/errors'
import { usePageFallback } from '../../../shared/hooks/usePageFallback'
import { codecs, useUrlState } from '../../../shared/hooks/useUrlState'
import { Badge } from '../../../shared/ui/Badge'
import { Button } from '../../../shared/ui/Button'
import { Checkbox } from '../../../shared/ui/Checkbox'
import { Combobox } from '../../../shared/ui/Combobox'
import { DataTable, type Column } from '../../../shared/ui/DataTable'
import { DateTime } from '../../../shared/ui/DateTime'
import { EmptyState } from '../../../shared/ui/EmptyState'
import { FilterBar, FilterItem } from '../../../shared/ui/FilterBar'
import { PAGE_SIZES, Pagination } from '../../../shared/ui/Pagination'
import { TextField } from '../../../shared/ui/TextField'
import { WriteButton } from '../../../shared/ui/WriteButton'
import { searchClients } from '../../clients/api'
import { usePartyOption } from '../../orders/hooks'
import { AddToConsolidationDrawer } from '../components/AddToConsolidationDrawer'
import { CreateTripDrawer } from '../components/CreateTripDrawer'
import { ExcelButton } from '../../../shared/ui/ExcelButton'
import { exportConsignments } from '../api'
import { useConsignmentList } from '../hooks'
import type { Consignment } from '../types'
import { PageHeader } from '../../../shared/ui/PageHeader'
import { Boxes, Plus, X } from '../../../shared/ui/icons'
import { Select } from '../../../shared/ui/Select'
import { QuickTabs } from '../../../shared/ui/QuickTabs'
import { useQuery } from '@tanstack/react-query'
import { listConsignments } from '../api'
import { SelectCheck } from '../../../shared/ui/SelectCheck'
import { LinkButton } from '../../../shared/ui/LinkButton'

const LOCATIONS = ['planned', 'in_transit', 'at_stop', 'in_storage', 'delivered'] as const

const SCHEMA = {
  q: codecs.string(''),
  client: codecs.id(),
  withoutTrip: codecs.flag(),
  consolidated: codecs.flag(),
  inTrip: codecs.flag(),
  location: codecs.oneOf(['', ...LOCATIONS] as const, ''),
  page: codecs.positiveInt(1),
  pageSize: codecs.choiceInt(PAGE_SIZES, 50),
}

const place = (c: Consignment, kind: 'load' | 'unload') => c.points.find((p) => p.kind === kind)

/** Число из «12000.00» в «12 000» (до двух знаков, без лишних нулей). */
const num = (value: string): string => {
  const n = Number(value)
  return Number.isFinite(n) ? n.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) : value
}

/** Грузы: очередь распределения по рейсам, выбор строк, «Объединить в консолидацию» (новый рейс, не меньше двух грузов) и «Добавить в консолидацию» (к существующему рейсу, достаточно одного груза). */
export function ConsignmentsPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [state, setState] = useUrlState(SCHEMA, { pageKey: 'page' })
  const list = useConsignmentList(state)
  // вкладки: «Все», «Ждут рейса», «В рейсах», «Консолидация» - числа с остальными фильтрами
  const tabBase = { q: state.q, client: state.client, location: state.location, withoutTrip: false, consolidated: false, inTrip: false, page: 1, pageSize: 1 }
  const tabCount = (key: string, extra: Partial<typeof tabBase>) => ({
    queryKey: ['consignments', 'tab-count', key, tabBase],
    queryFn: ({ signal }: { signal: AbortSignal }) => listConsignments({ ...tabBase, ...extra }, signal).then((r) => r.count),
  })
  const countAll = useQuery(tabCount('all', {})).data
  const countQueue = useQuery(tabCount('queue', { withoutTrip: true })).data
  const countInTrip = useQuery(tabCount('in', { inTrip: true })).data
  const countCons = useQuery(tabCount('cons', { consolidated: true })).data
  usePageFallback(list.error, state.page, () => { setState({ page: 1 }) })
  const client = usePartyOption('clients', state.client)
  // выбор переживает смену страницы и фильтров: храним сами грузы, а не только id
  const [selected, setSelected] = useState<Map<number, Consignment>>(new Map())
  const [creating, setCreating] = useState(false)
  const [adding, setAdding] = useState(false)
  const rows = list.data?.results
  const filtered = state.q !== '' || state.client !== null || state.withoutTrip || state.consolidated || state.inTrip || state.location !== ''
  const allOnPage = (rows ?? []).length > 0 && (rows ?? []).every((c) => selected.has(c.id))

  const lastPicked = useRef<number | null>(null)
  const someOnPage = (rows ?? []).some((c) => selected.has(c.id)) && !allOnPage
  /** Клик по флажку; с Shift выбирается весь промежуток от прошлого выбранного груза (как в почте). */
  const toggle = (c: Consignment, range = false) => {
    setSelected((prev) => {
      const next = new Map(prev)
      const list = rows ?? []
      const from = lastPicked.current === null ? -1 : list.findIndex((r) => r.id === lastPicked.current)
      const to = list.findIndex((r) => r.id === c.id)
      if (range && from >= 0 && to >= 0) {
        const on = !prev.has(c.id)
        for (const r of list.slice(Math.min(from, to), Math.max(from, to) + 1)) {
          if (on) next.set(r.id, r)
          else next.delete(r.id)
        }
      } else if (next.has(c.id)) next.delete(c.id)
      else next.set(c.id, c)
      return next
    })
    lastPicked.current = c.id
  }
  const togglePage = () => {
    setSelected((prev) => {
      const next = new Map(prev)
      for (const c of rows ?? []) {
        if (allOnPage) next.delete(c.id)
        else next.set(c.id, c)
      }
      return next
    })
  }
  const reset = () => { setState({ q: '', client: null, withoutTrip: false, consolidated: false, inTrip: false, location: '' }) }

  const columns: Column<Consignment>[] = [
    {
      key: 'select',
      header: <SelectCheck label={t('consignments.selectPage')} checked={allOnPage} indeterminate={someOnPage} disabled={(rows ?? []).length === 0} onChange={togglePage} />,
      className: 'w-12',
      headerLabel: t('consignments.selectPage'),
      mobileLabel: t('consignments.selectShort'),
      cell: (c) => <SelectCheck reveal active={selected.size > 0} label={t('consignments.selectNamed', { name: c.name })} checked={selected.has(c.id)} onChange={(e) => { toggle(c, (e.nativeEvent as MouseEvent).shiftKey) }} />,
    },
    {
      key: 'name',
      header: t('consignments.cargo'),
      // как в TransPRO: число рейсов - пометкой рядом с названием, а не отдельным столбцом
      cell: (c) => (
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Link to={`/consignments/${String(c.id)}`} className="name-link">{c.name}</Link>
          {c.trips_count === 0 ? <Badge tone="warning">{t('consignments.noTrip')}</Badge> : <Badge tone="info">{t('consignments.tripsCount', { count: c.trips_count })}</Badge>}
        </span>
      ),
    },
    {
      key: 'route',
      header: t('consignments.route'),
      cell: (c) => `${place(c, 'load')?.city ?? ''} → ${place(c, 'unload')?.city ?? ''}`,
    },
    {
      key: 'order',
      header: t('consignments.order'),
      cell: (c) => (
        <Link to={`/orders/${String(c.order)}`} className="name-link">
          {c.order_number}
        </Link>
      ),
    },
    { key: 'client', header: t('consignments.client'), cell: (c) => c.client_name },
    {
      key: 'size',
      header: t('consignments.weightVolume'),
      align: 'right',
      cell: (c) => <span className="whitespace-nowrap tabular-nums">{`${num(c.weight_kg)} ${t('consignments.kg')} · ${num(c.volume_m3)} ${t('consignments.m3')}`}</span>,
    },
    { key: 'loading', header: t('consignments.loading'), cell: (c) => <DateTime value={place(c, 'load')?.window_from} /> },
  ]

  return (
    <div className="space-y-3">
      <PageHeader icon={Boxes} title={t('nav.consignments')} hint="consignments"
        actions={
          <>
            <div className="flex items-center gap-2">
              <ExcelButton download={() => exportConsignments(state)} fallbackName="consignments.xlsx" />
            </div>
          </>
        }
      />
      {countAll !== undefined ? (
        <QuickTabs
          label={t('consignments.listTabs')}
          tabs={[
            { key: 'all', label: t('orders.tabAll'), count: countAll, active: !state.withoutTrip && !state.inTrip && !state.consolidated, onClick: () => { setState({ withoutTrip: false, inTrip: false, consolidated: false }) } },
            { key: 'queue', label: t('consignments.tabQueue'), count: countQueue, warn: (countQueue ?? 0) > 0, active: state.withoutTrip, onClick: () => { setState({ withoutTrip: true, inTrip: false, consolidated: false }) } },
            { key: 'in', label: t('consignments.tabInTrip'), count: countInTrip, active: state.inTrip, onClick: () => { setState({ withoutTrip: false, inTrip: true, consolidated: false }) } },
            { key: 'cons', label: t('consignments.tabConsolidated'), count: countCons, active: state.consolidated, onClick: () => { setState({ withoutTrip: false, inTrip: false, consolidated: true }) } },
          ]}
        />
      ) : null}
      <FilterBar search={<FilterItem className="w-auto"> <TextField label={t('common.search')} hideLabel type="search" placeholder={t('consignments.searchPlaceholder')} value={state.q} onChange={(e) => { setState({ q: e.target.value }, { replace: true }) }} /> </FilterItem>} canReset={filtered} onReset={reset}>
        <FilterItem className="w-56">
          <Combobox label={t('consignments.client')} placeholder={t('consignments.client')} hideLabel queryKey={['clients', 'search']} fetchOptions={searchClients} value={client} onChange={(o) => { setState({ client: o?.id ?? null }) }} />
        </FilterItem>
        <FilterItem className="w-44">
          <Select
            label={t('tracking.title')} hideLabel
            value={state.location}
            placeholder={t('consignments.anyLocation')}
            options={LOCATIONS.map((l) => ({ value: l, label: t(`tracking.location.${l}`) }))}
            onChange={(v) => { setState({ location: LOCATIONS.find((l) => l === v) ?? '' }) }}
          />
        </FilterItem>
        <FilterItem className="w-auto">
          <Checkbox label={t('consignments.queue')} checked={state.withoutTrip} onChange={(e) => { setState({ withoutTrip: e.target.checked }) }} />
        </FilterItem>
        <FilterItem className="w-auto">
          <Checkbox label={t('consignments.onlyConsolidated')} checked={state.consolidated} onChange={(e) => { setState({ consolidated: e.target.checked }) }} />
        </FilterItem>
      </FilterBar>
      <DataTable tableId="consignments"
        rowClassName={(c) => (selected.has(c.id) ? 'bg-brand-50/70 dark:bg-white/5' : '')}
        onRowClick={(c) => { void navigate(`/consignments/${String(c.id)}`) }}
        caption={t('nav.consignments')}
        columns={columns}
        rows={rows}
        rowKey={(c) => c.id}
        loading={list.isFetching}
        error={list.isError ? errorMessage(list.error, t) : undefined}
        onRetry={() => void list.refetch()}
        empty={
          filtered ? (
            <EmptyState title={t('common.noResults')} hint={t('parties.tryOtherFilters')}>
              <Button onClick={reset}>{t('common.reset')}</Button>
            </EmptyState>
          ) : (
            <EmptyState title={t('consignments.empty')} hint={t('consignments.emptyHint')}>
              <LinkButton to="/orders">{t('common.toOrders')}</LinkButton>
            </EmptyState>
          )
        }
      />
      {/* панель действий над выбранными грузами: появляется при выборе (как в Gmail и Linear), не занимая места в шапке */}
      {selected.size > 0 ? (
        <div role="region" aria-label={t('consignments.selectedCount', { count: selected.size })} className="fixed inset-x-3 bottom-20 z-30 mx-auto flex w-fit max-w-[calc(100vw-1.5rem)] flex-wrap items-center justify-center gap-2 rounded-card border border-line bg-surface px-3 py-2 shadow-pop md:bottom-6">
          <span className="inline-flex items-center gap-1.5 text-sm font-medium" aria-live="polite">
            <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-brand-600 px-1.5 text-xs font-semibold tabular-nums text-white">{selected.size}</span>
            {t('consignments.selectedShort')}
          </span>
          <WriteButton permission="trips.update" icon={Plus} onClick={() => { setAdding(true) }}>
            {t('consignments.addToConsolidation')}
          </WriteButton>
          <WriteButton permission="trips.create" variant="primary" icon={Plus} disabled={selected.size < 2} title={selected.size === 1 ? t('consignments.mergeNeedsTwo') : undefined} onClick={() => { setCreating(true) }}>
            {t('consignments.mergeToConsolidation')}
          </WriteButton>
          <button type="button" aria-label={t('consignments.clearSelection')} title={t('consignments.clearSelection')} onClick={() => { setSelected(new Map()) }} className="inline-flex size-8 items-center justify-center rounded-control text-muted hover:bg-surface-2 hover:text-ink">
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
      ) : null}
      <Pagination page={state.page} pageSize={state.pageSize} count={list.data?.count ?? 0} onPage={(page) => { setState({ page }) }} onPageSize={(pageSize) => { setState({ pageSize }) }} />
      {adding ? (
        <AddToConsolidationDrawer
          selected={[...selected.values()]}
          onClose={() => { setAdding(false) }}
          onAdded={() => { setAdding(false); setSelected(new Map()) }}
        />
      ) : null}
      {creating ? (
        <CreateTripDrawer
          selected={[...selected.values()]}
          onClose={() => { setCreating(false) }}
          onCreated={() => { setCreating(false); setSelected(new Map()) }}
        />
      ) : null}
    </div>
  )
}
