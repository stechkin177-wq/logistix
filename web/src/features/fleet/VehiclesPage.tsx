import { useNavigate } from 'react-router'
import { useMemo, useState } from 'react'
import { useNewFromUrl } from '../../shared/hooks/useNewFromUrl'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { usePageFallback } from '../../shared/hooks/usePageFallback'
import { codecs, useUrlState } from '../../shared/hooks/useUrlState'
import { Badge } from '../../shared/ui/Badge'
import { Button } from '../../shared/ui/Button'
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog'
import { DataTable, type Column } from '../../shared/ui/DataTable'
import { EmptyState } from '../../shared/ui/EmptyState'
import { FilterBar, FilterItem } from '../../shared/ui/FilterBar'
import { PAGE_SIZES, Pagination } from '../../shared/ui/Pagination'
import { Select } from '../../shared/ui/Select'
import { TextField } from '../../shared/ui/TextField'
import { WriteButton } from '../../shared/ui/WriteButton'
import { useDeleteVehicle, useReminders, useVehicleList } from './hooks'
import { SELECTABLE_KINDS, VEHICLE_KINDS, VEHICLE_STATUSES, type Reminder, type Vehicle, type VehicleKind } from './types'
import { VehicleDrawer } from './VehicleDrawer'
import { PageHeader } from '../../shared/ui/PageHeader'
import { CarFront, ChevronDown, TriangleAlert, Plus } from '../../shared/ui/icons'
import { useCanWrite } from '../../shared/auth/useCanWrite'
import { NowCell } from '../../shared/ui/NowCell'
import { QuickTabs } from '../../shared/ui/QuickTabs'
import { useQuery } from '@tanstack/react-query'
import { listVehicles } from './api'

const SCHEMA = {
  q: codecs.string(''),
  kind: codecs.oneOf(['', ...VEHICLE_KINDS] as const, ''),
  status: codecs.oneOf(['', ...VEHICLE_STATUSES] as const, ''),
  ordering: codecs.oneOf(['plate', '-plate', 'year', '-year'] as const, 'plate'),
  page: codecs.positiveInt(1),
  pageSize: codecs.choiceInt(PAGE_SIZES, 50),
}

/** Автопарк: список техники, предупреждения (ТО, документы, страховки) и единая карточка в панели. */
export function VehiclesPage() {
  const { t } = useTranslation()
  const [state, setState] = useUrlState(SCHEMA, { pageKey: 'page' })
  // вкладки по типу техники: числа с поиском и статусом
  const kindCount = (kind: '' | VehicleKind) => ({
    queryKey: ['vehicles', 'kind-count', kind, state.q, state.status],
    queryFn: ({ signal }: { signal: AbortSignal }) => listVehicles({ q: state.q, kind, status: state.status, ordering: 'plate', page: 1, pageSize: 1 }, signal).then((r) => r.count),
  })
  const kindCounts: Record<'' | VehicleKind, number | undefined> = {
    '': useQuery(kindCount('')).data,
    tractor: useQuery(kindCount('tractor')).data,
    trailer: useQuery(kindCount('trailer')).data,
    truck: useQuery(kindCount('truck')).data,
    other: useQuery(kindCount('other')).data,
  }
  const list = useVehicleList(state)
  const navigate = useNavigate()
  usePageFallback(list.error, state.page, () => { setState({ page: 1 }) })
  const reminders = useReminders()
  const remove = useDeleteVehicle()
  const canCreate = useCanWrite('fleet.create')
  const [warningsOpen, setWarningsOpen] = useState(false)
  const openNew = useNewFromUrl()
  const [editor, setEditor] = useState<{ vehicle: Vehicle | null; nonce: number } | null>(() => (openNew && canCreate ? { vehicle: null, nonce: 1 } : null))
  const [toDelete, setToDelete] = useState<Vehicle | null>(null)
  const filtered = state.q !== '' || state.kind !== '' || state.status !== ''

  const byVehicle = useMemo(() => {
    const map = new Map<number, Reminder[]>()
    for (const r of reminders.data?.results ?? []) map.set(r.vehicle, [...(map.get(r.vehicle) ?? []), r])
    return map
  }, [reminders.data])

  const columns: Column<Vehicle>[] = [
    {
      key: 'plate',
      header: t('fleet.plate'),
      sortKey: 'plate',
      cell: (v) => (
        <button type="button" className="text-left name-link" onClick={() => { void navigate(`/vehicles/${String(v.id)}`) }}>
          {v.plate}
        </button>
      ),
    },
    { key: 'kind', header: t('fleet.kind'), cell: (v) => t(`fleet.kinds.${v.kind}`) },
    { key: 'model', header: t('fleet.model'), cell: (v) => [v.make, v.model].filter(Boolean).join(' ') },
    { key: 'year', header: t('fleet.year'), sortKey: 'year', align: 'right', cell: (v) => v.year },
    { key: 'now', header: t('common.now'), cell: (v) => <NowCell trip={v.current_trip} /> },
    {
      key: 'status',
      header: t('common.status'),
      cell: (v) => {
        const items = byVehicle.get(v.id) ?? []
        const overdue = items.some((r) => r.state === 'overdue')
        return (
          <span className="flex flex-wrap gap-1">
            <Badge tone={v.status === 'active' ? 'success' : 'neutral'}>{t(`fleet.status.${v.status}`)}</Badge>
            {items.length > 0 ? <Badge tone={overdue ? 'danger' : 'warning'}>{overdue ? t('fleet.overdue') : t('fleet.dueSoon')}: {items.length}</Badge> : null}
          </span>
        )
      },
    },
  ]

  const warnings = reminders.data?.results ?? []
  return (
    <div className="space-y-3">
      <PageHeader icon={CarFront} title={t('nav.vehicles')} hint="vehicles" summary={list.data ? t('summary.vehicles', { count: list.data.count }) : undefined}
        actions={
          <>
            <WriteButton permission="fleet.create" variant="primary" icon={Plus} onClick={() => { setEditor({ vehicle: null, nonce: Date.now() }) }}>
              {t('fleet.new')}
            </WriteButton>
          </>
        }
      />
      {warnings.length > 0 ? (
        <section aria-label={t('fleet.warnings')} className="overflow-hidden rounded-card border border-amber-300/70 bg-amber-50/70 shadow-card dark:border-amber-700/60 dark:bg-amber-950/40">
          <button
            type="button"
            aria-expanded={warningsOpen}
            onClick={() => { setWarningsOpen(!warningsOpen) }}
            className={`flex w-full items-center gap-2 px-3 py-2 text-left ${warningsOpen ? 'border-b border-amber-200/70 dark:border-amber-800/50' : ''}`}
          >
            <TriangleAlert className="size-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            <h2 className="text-sm font-semibold">{t('fleet.warnings')}</h2>
            <span className="rounded-full bg-amber-200/80 px-2 text-xs font-medium text-amber-900 dark:bg-amber-800/60 dark:text-amber-100">{warnings.length}</span>
            <ChevronDown className={`ml-auto size-4 text-muted transition-transform ${warningsOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
          {warningsOpen ? <ul className="max-h-64 divide-y divide-amber-200/60 overflow-y-auto dark:divide-amber-800/40">
            {warnings.slice(0, 50).map((r, i) => (
              <li key={`${String(r.vehicle)}-${String(i)}`}>
                <button type="button" className="flex w-full flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-1.5 text-left text-sm hover:bg-amber-100/70 dark:hover:bg-amber-900/30" onClick={() => {
                  void navigate(`/vehicles/${String(r.vehicle)}`)
                }}>
                  <b className="font-semibold">{r.plate}</b>
                  <span className="text-muted">{r.title}
                    {r.due_date ? ` · ${t('fleet.until')} ${r.due_date}` : ''}
                    {r.due_km != null ? ` · ${String(r.due_km)} ${t('fleet.km')}` : ''}
                  </span>
                  <Badge tone={r.state === 'overdue' ? 'danger' : 'warning'}>{r.state === 'overdue' ? t('fleet.overdue') : t('fleet.dueSoon')}</Badge>
                </button>
              </li>
            ))}
          </ul> : null}
        </section>
      ) : null}
      {kindCounts[''] !== undefined ? (
        <QuickTabs
          label={t('fleet.kindTabs')}
          tabs={[
            { key: 'all', label: t('orders.tabAll'), count: kindCounts[''], active: state.kind === '', onClick: () => { setState({ kind: '' }) } },
            ...VEHICLE_KINDS.filter((k) => (kindCounts[k] ?? 0) > 0 || state.kind === k).map((k) => ({
              key: k, label: t(`fleet.kindsPlural.${k}`), count: kindCounts[k], active: state.kind === k, onClick: () => { setState({ kind: k }) },
            })),
          ]}
        />
      ) : null}
      <FilterBar search={<FilterItem className="w-auto"> <TextField label={t('common.search')} hideLabel type="search" placeholder={t('fleet.searchPlaceholder')} value={state.q} onChange={(e) => { setState({ q: e.target.value }, { replace: true }) }} /> </FilterItem>} canReset={filtered} onReset={() => { setState({ q: '', kind: '', status: '' }) }}>
        <FilterItem>
          <Select
            label={t('common.status')} hideLabel
            value={state.status}
            placeholder={t('common.status')}
            options={VEHICLE_STATUSES.map((s) => ({ value: s, label: t(`fleet.status.${s}`) }))}
            onChange={(v) => { setState({ status: VEHICLE_STATUSES.find((s) => s === v) ?? '' }) }}
          />
        </FilterItem>
        <FilterItem>
          <Select
            label={t('fleet.kind')} hideLabel
            value={state.kind}
            placeholder={t('fleet.kind')}
            options={SELECTABLE_KINDS.map((k) => ({ value: k, label: t(`fleet.kinds.${k}`) }))}
            onChange={(v) => { setState({ kind: VEHICLE_KINDS.find((k) => k === v) ?? '' }) }}
          />
        </FilterItem>
      </FilterBar>
      <DataTable
        onRowClick={(v) => { void navigate(`/vehicles/${String(v.id)}`) }}
        caption={t('nav.vehicles')}
        columns={columns}
        rows={list.data?.results}
        rowKey={(v) => v.id}
        loading={list.isFetching}
        error={list.isError ? errorMessage(list.error, t) : undefined}
        onRetry={() => void list.refetch()}
        ordering={state.ordering}
        onOrderingChange={(ordering) => { setState({ ordering: ordering as typeof state.ordering }) }}
        empty={
          filtered ? (
            <EmptyState title={t('common.noResults')} hint={t('parties.tryOtherFilters')}>
              <Button onClick={() => { setState({ q: '', kind: '', status: '' }) }}>{t('common.reset')}</Button>
            </EmptyState>
          ) : (
            <EmptyState title={t('fleet.empty')} hint={t('fleet.emptyHint')}>
              {canCreate ? <Button variant="primary" icon={Plus} onClick={() => { setEditor({ vehicle: null, nonce: Date.now() }) }}>{t('fleet.new')}</Button> : null}
            </EmptyState>
          )
        }
      />
      <Pagination
        page={state.page}
        pageSize={state.pageSize}
        count={list.data?.count ?? 0}
        onPage={(page) => { setState({ page }) }}
        onPageSize={(pageSize) => { setState({ pageSize }) }}
      />
      {editor ? <VehicleDrawer key={editor.nonce} vehicle={editor.vehicle} onClose={() => { setEditor(null) }} onDelete={() => { setToDelete(editor.vehicle); setEditor(null) }} /> : null}
      <ConfirmDialog
        open={toDelete !== null}
        danger
        title={t('fleet.deleteTitle')}
        message={t('fleet.deleteMessage', { name: toDelete?.plate ?? '' })}
        confirmLabel={t('common.delete')}
        busy={remove.isPending}
        error={remove.isError ? errorMessage(remove.error, t) : undefined}
        onCancel={() => { setToDelete(null); remove.reset() }}
        onConfirm={() => { if (toDelete) remove.mutate(toDelete.id, { onSuccess: () => { setToDelete(null) } }) }}
      />
    </div>
  )
}
