import { useState } from 'react'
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
import { Boxes, Plus } from '../../../shared/ui/icons'
import { LinkButton } from '../../../shared/ui/LinkButton'

const SCHEMA = {
  q: codecs.string(''),
  client: codecs.id(),
  withoutTrip: codecs.flag(),
  consolidated: codecs.flag(),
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
  usePageFallback(list.error, state.page, () => { setState({ page: 1 }) })
  const client = usePartyOption('clients', state.client)
  // выбор переживает смену страницы и фильтров: храним сами грузы, а не только id
  const [selected, setSelected] = useState<Map<number, Consignment>>(new Map())
  const [creating, setCreating] = useState(false)
  const [adding, setAdding] = useState(false)
  const rows = list.data?.results
  const filtered = state.q !== '' || state.client !== null || state.withoutTrip || state.consolidated
  const allOnPage = (rows ?? []).length > 0 && (rows ?? []).every((c) => selected.has(c.id))

  const toggle = (c: Consignment) => {
    setSelected((prev) => {
      const next = new Map(prev)
      if (next.has(c.id)) next.delete(c.id)
      else next.set(c.id, c)
      return next
    })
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
  const reset = () => { setState({ q: '', client: null, withoutTrip: false, consolidated: false }) }

  const columns: Column<Consignment>[] = [
    {
      key: 'select',
      header: <Checkbox className="min-h-0!" label={t('consignments.selectPage')} hideLabel checked={allOnPage} disabled={(rows ?? []).length === 0} onChange={togglePage} />,
      headerLabel: t('consignments.selectPage'),
      mobileLabel: t('consignments.selectShort'),
      cell: (c) => <Checkbox label={t('consignments.selectNamed', { name: c.name })} hideLabel checked={selected.has(c.id)} onChange={() => { toggle(c) }} />,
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
      cell: (c) => `${place(c, 'load')?.city ?? '—'} → ${place(c, 'unload')?.city ?? '—'}`,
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
              {selected.size > 0 ? (
                <>
                  <span className="text-xs" aria-live="polite">{t('consignments.selectedCount', { count: selected.size })}</span>
                  <Button variant="ghost" onClick={() => { setSelected(new Map()) }}>{t('consignments.clearSelection')}</Button>
                </>
              ) : null}
              <ExcelButton download={() => exportConsignments(state)} fallbackName="consignments.xlsx" />
              <WriteButton permission="trips.update" icon={Plus} disabled={selected.size === 0} onClick={() => { setAdding(true) }}>
                {t('consignments.addToConsolidation')}
              </WriteButton>
              <WriteButton permission="trips.create" variant="primary" icon={Plus} disabled={selected.size < 2} title={selected.size === 1 ? t('consignments.mergeNeedsTwo') : undefined} onClick={() => { setCreating(true) }}>
                {t('consignments.mergeToConsolidation')}
              </WriteButton>
            </div>
          </>
        }
      />
      <FilterBar search={<FilterItem className="w-auto"> <TextField label={t('common.search')} hideLabel type="search" placeholder={t('consignments.searchPlaceholder')} value={state.q} onChange={(e) => { setState({ q: e.target.value }, { replace: true }) }} /> </FilterItem>} canReset={filtered} onReset={reset}>
        <FilterItem className="w-56">
          <Combobox label={t('consignments.client')} placeholder={t('consignments.client')} hideLabel queryKey={['clients', 'search']} fetchOptions={searchClients} value={client} onChange={(o) => { setState({ client: o?.id ?? null }) }} />
        </FilterItem>
        <FilterItem className="w-auto">
          <Checkbox label={t('consignments.queue')} checked={state.withoutTrip} onChange={(e) => { setState({ withoutTrip: e.target.checked }) }} />
        </FilterItem>
        <FilterItem className="w-auto">
          <Checkbox label={t('consignments.onlyConsolidated')} checked={state.consolidated} onChange={(e) => { setState({ consolidated: e.target.checked }) }} />
        </FilterItem>
      </FilterBar>
      <DataTable tableId="consignments"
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
