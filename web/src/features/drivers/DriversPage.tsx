import { useState } from 'react'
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
import { DriverDrawer } from './DriverDrawer'
import { useDeleteDriver, useDriverList } from './hooks'
import { DRIVER_STATUSES, type Driver, type DriverStatus } from './types'
import { DateTime } from '../../shared/ui/DateTime'
import { NowCell } from '../../shared/ui/NowCell'
import { QuickTabs } from '../../shared/ui/QuickTabs'
import { useQuery } from '@tanstack/react-query'
import { getDriver, listDrivers } from './api'
import { api } from '../../shared/api/client'
import { useSession } from '../../shared/auth/useSession'
import { PageHeader } from '../../shared/ui/PageHeader'
import { ChevronDown, Plus, TriangleAlert, UserRound } from '../../shared/ui/icons'
import { useCanWrite } from '../../shared/auth/useCanWrite'

const SCHEMA = {
  q: codecs.string(''),
  status: codecs.oneOf(['', ...DRIVER_STATUSES] as const, ''),
  ordering: codecs.oneOf(['full_name', '-full_name', 'license_expires', '-license_expires'] as const, 'full_name'),
  page: codecs.positiveInt(1),
  pageSize: codecs.choiceInt(PAGE_SIZES, 50),
}

/** Водители: список с поиском и статусом, карточка в панели справа. */
// номер открытия окна водителя: окно пересоздаётся при каждом открытии
let openSeq = 0
const nextNonce = () => { openSeq += 1; return openSeq }

export function DriversPage() {
  const { t } = useTranslation()
  const [state, setState] = useUrlState(SCHEMA, { pageKey: 'page' })
  // вкладки по статусу водителя: числа с поиском
  const statusCount = (status: '' | DriverStatus) => ({
    queryKey: ['drivers', 'status-count', status, state.q],
    queryFn: ({ signal }: { signal: AbortSignal }) => listDrivers({ q: state.q, status, ordering: 'full_name', page: 1, pageSize: 1 }, signal).then((r) => r.count),
  })
  const statusCounts: Record<'' | DriverStatus, number | undefined> = {
    '': useQuery(statusCount('')).data,
    active: useQuery(statusCount('active')).data,
    on_leave: useQuery(statusCount('on_leave')).data,
    inactive: useQuery(statusCount('inactive')).data,
  }
  const list = useDriverList(state)
  usePageFallback(list.error, state.page, () => { setState({ page: 1 }) })
  const remove = useDeleteDriver()
  const canCreate = useCanWrite('drivers.create')
  const [editor, setEditor] = useState<{ driver: Driver | null; nonce: number } | null>(null)
  const [toDelete, setToDelete] = useState<Driver | null>(null)
  // «Требует внимания» (как у техники): просроченные и скоро истекающие документы водителей
  const { hasPermission } = useSession()
  const [warningsOpen, setWarningsOpen] = useState(true)
  const warnings = useQuery({
    queryKey: ['drivers', 'reminders'],
    queryFn: ({ signal }) => api.get<{ count: number; results: { state: 'overdue' | 'due_soon'; driver: number; full_name: string; title: string; due_date: string | null }[] }>('/drivers/reminders/', undefined, { signal }),
    enabled: hasPermission('drivers.view'),
  }).data?.results ?? []
  const openDriver = (id: number) => {
    const d = list.data?.results.find((x) => x.id === id)
    if (d) { setEditor({ driver: d, nonce: nextNonce() }); return }
    void getDriver(id).then((x) => { setEditor({ driver: x, nonce: nextNonce() }) })
  }
  const filtered = state.q !== '' || state.status !== ''

  const columns: Column<Driver>[] = [
    {
      key: 'name',
      header: t('drivers.fullName'),
      sortKey: 'full_name',
      cell: (d) => (
        <button type="button" className="text-left name-link" onClick={() => { setEditor({ driver: d, nonce: Date.now() }) }}>
          {d.full_name}
        </button>
      ),
    },
    { key: 'phone', header: t('drivers.phone'), cell: (d) => d.phone },
    { key: 'license', header: t('drivers.license'), cell: (d) => [d.license_number, d.license_categories].filter(Boolean).join(' · ') },
    {
      key: 'expires', header: t('drivers.licenseExpires'), sortKey: 'license_expires',
      // просроченные права - красным
      cell: (d) => (d.license_expires ? <span className={d.license_expires < new Date().toISOString().slice(0, 10) ? 'font-medium text-red-600 dark:text-red-400' : ''}><DateTime value={d.license_expires} dateOnly /></span> : null),
    },
    { key: 'now', header: t('common.now'), cell: (d) => <NowCell trip={d.current_trip} /> },
    {
      key: 'status',
      header: t('common.status'),
      cell: (d) => <Badge tone={d.status === 'active' ? 'success' : 'neutral'}>{t(`drivers.status.${d.status}`)}</Badge>,
    },
  ]

  return (
    <div className="space-y-3">
      <PageHeader icon={UserRound} title={t('nav.drivers')} hint="drivers" summary={list.data ? t('summary.drivers', { count: list.data.count }) : undefined}
        actions={
          <>
            <WriteButton permission="drivers.create" variant="primary" icon={Plus} onClick={() => { setEditor({ driver: null, nonce: Date.now() }) }}>
              {t('drivers.new')}
            </WriteButton>
          </>
        }
      />
      {warnings.length > 0 ? (
        <section aria-label={t('drivers.warnings')} className="overflow-hidden rounded-card border border-amber-300/70 bg-amber-50/70 shadow-card dark:border-amber-700/60 dark:bg-amber-950/40">
          <button type="button" aria-expanded={warningsOpen} onClick={() => { setWarningsOpen(!warningsOpen) }}
            className={`flex w-full items-center gap-2 px-3 py-2 text-left ${warningsOpen ? 'border-b border-amber-200/70 dark:border-amber-800/50' : ''}`}>
            <TriangleAlert className="size-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            <h2 className="text-sm font-semibold">{t('drivers.warnings')}</h2>
            <span className="rounded-full bg-amber-200/80 px-2 text-xs font-medium text-amber-900 dark:bg-amber-800/60 dark:text-amber-100">{warnings.length}</span>
            <ChevronDown className={`ml-auto size-4 text-muted transition-transform ${warningsOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
          {warningsOpen ? (
            <ul className="max-h-64 divide-y divide-amber-200/60 overflow-y-auto dark:divide-amber-800/40">
              {warnings.slice(0, 50).map((r, i) => (
                <li key={`${String(r.driver)}-${String(i)}`}>
                  <button type="button" className="flex w-full flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-1.5 text-left text-sm hover:bg-amber-100/70 dark:hover:bg-amber-900/30" onClick={() => { openDriver(r.driver) }}>
                    <b className="font-semibold">{r.full_name}: {r.title}</b>
                    {r.due_date ? <span className="text-muted">{t('fleet.until')} <DateTime value={r.due_date} dateOnly /></span> : null}
                    <Badge tone={r.state === 'overdue' ? 'danger' : 'warning'}>{r.state === 'overdue' ? t('fleet.overdue') : t('fleet.dueSoon')}</Badge>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
      {statusCounts[''] !== undefined ? (
        <QuickTabs
          label={t('drivers.statusTabs')}
          tabs={[
            { key: 'all', label: t('orders.tabAll'), count: statusCounts[''], active: state.status === '', onClick: () => { setState({ status: '' }) } },
            ...DRIVER_STATUSES.map((st) => ({ key: st, label: t(`drivers.statusPlural.${st}`), count: statusCounts[st], active: state.status === st, onClick: () => { setState({ status: st }) } })),
          ]}
        />
      ) : null}
      <FilterBar search={<FilterItem className="w-auto"> <TextField label={t('common.search')} hideLabel type="search" placeholder={t('drivers.searchPlaceholder')} value={state.q} onChange={(e) => { setState({ q: e.target.value }, { replace: true }) }} /> </FilterItem>} canReset={filtered} onReset={() => { setState({ q: '', status: '' }) }}>
        <FilterItem>
          <Select
            label={t('common.status')} hideLabel
            value={state.status}
            placeholder={t('common.status')}
            options={DRIVER_STATUSES.map((s) => ({ value: s, label: t(`drivers.status.${s}`) }))}
            onChange={(v) => { setState({ status: DRIVER_STATUSES.find((s) => s === v) ?? '' }) }}
          />
        </FilterItem>
      </FilterBar>
      <DataTable
        onRowClick={(d) => { setEditor({ driver: d, nonce: Date.now() }) }}
        caption={t('nav.drivers')}
        columns={columns}
        rows={list.data?.results}
        rowKey={(d) => d.id}
        loading={list.isFetching}
        error={list.isError ? errorMessage(list.error, t) : undefined}
        onRetry={() => void list.refetch()}
        ordering={state.ordering}
        onOrderingChange={(ordering) => { setState({ ordering: ordering as typeof state.ordering }) }}
        empty={
          filtered ? (
            <EmptyState title={t('common.noResults')} hint={t('parties.tryOtherFilters')}>
              <Button onClick={() => { setState({ q: '', status: '' }) }}>{t('common.reset')}</Button>
            </EmptyState>
          ) : (
            <EmptyState title={t('drivers.empty')} hint={t('drivers.emptyHint')}>
              {canCreate ? <Button variant="primary" icon={Plus} onClick={() => { setEditor({ driver: null, nonce: Date.now() }) }}>{t('drivers.new')}</Button> : null}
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
      {editor ? <DriverDrawer key={editor.nonce} driver={editor.driver} onClose={() => { setEditor(null) }} onDelete={() => { setToDelete(editor.driver); setEditor(null) }} /> : null}
      <ConfirmDialog
        open={toDelete !== null}
        danger
        title={t('drivers.deleteTitle')}
        message={t('drivers.deleteMessage', { name: toDelete?.full_name ?? '' })}
        confirmLabel={t('common.delete')}
        busy={remove.isPending}
        error={remove.isError ? errorMessage(remove.error, t) : undefined}
        onCancel={() => { setToDelete(null); remove.reset() }}
        onConfirm={() => { if (toDelete) remove.mutate(toDelete.id, { onSuccess: () => { setToDelete(null) } }) }}
      />
    </div>
  )
}
