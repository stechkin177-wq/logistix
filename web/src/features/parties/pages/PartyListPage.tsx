import { NotSet } from '../../../shared/ui/NotSet'
import { useState } from 'react'
import { useNewFromUrl } from '../../../shared/hooks/useNewFromUrl'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import { useCanWrite } from '../../../shared/auth/useCanWrite'
import { errorMessage } from '../../../shared/api/errors'
import { useHandbookValues } from '../../../shared/handbooks/useHandbook'
import { usePageFallback } from '../../../shared/hooks/usePageFallback'
import { codecs, useUrlState } from '../../../shared/hooks/useUrlState'
import { Badge } from '../../../shared/ui/Badge'
import { Button } from '../../../shared/ui/Button'
import { ConfirmDialog } from '../../../shared/ui/ConfirmDialog'
import { DataTable, type Column } from '../../../shared/ui/DataTable'
import { EmptyState } from '../../../shared/ui/EmptyState'
import { FilterBar, FilterItem } from '../../../shared/ui/FilterBar'
import { DateInput } from '../../../shared/ui/DateInput'
import { DateTime } from '../../../shared/ui/DateTime'
import { Money } from '../../../shared/ui/Money'
import { PAGE_SIZES, Pagination } from '../../../shared/ui/Pagination'
import { Select } from '../../../shared/ui/Select'
import { TextField } from '../../../shared/ui/TextField'
import { WriteButton } from '../../../shared/ui/WriteButton'
import { PartyDrawer } from '../components/PartyDrawer'
import { useDeleteParty, usePartyList } from '../hooks'
import { partySummary } from '../api'
import { useSession } from '../../../shared/auth/useSession'
import { QuickTabs } from '../../../shared/ui/QuickTabs'
import { useQuery } from '@tanstack/react-query'
import type { Carrier, Client, Party, PartyKind } from '../types'
import { LabelChips } from '../../labels/LabelChip'
import { PageHeader } from '../../../shared/ui/PageHeader'
import { Building2, Truck, Plus } from '../../../shared/ui/icons'

const ORDERINGS = {
  clients: ['name', '-name', 'created_at', '-created_at'],
  carriers: ['name', '-name', 'created_at', '-created_at', 'rating', '-rating'],
} as const

function schemaFor(kind: PartyKind) {
  return {
    q: codecs.string(''),
    type: codecs.id(),
    status: codecs.oneOf(['', 'active', 'inactive'] as const, ''),
    created_from: codecs.date(),
    created_to: codecs.date(),
    hasDebt: codecs.flag(),
    ordering: codecs.oneOf(ORDERINGS[kind], 'name'),
    page: codecs.positiveInt(1),
    pageSize: codecs.choiceInt(PAGE_SIZES, 50),
  }
}
const SCHEMAS = { clients: schemaFor('clients'), carriers: schemaFor('carriers') }

/** Список клиентов или перевозчиков: поиск, фильтры, сортировка, страницы, правка в окне, мягкое удаление. */
export function PartyListPage({ kind }: { kind: PartyKind }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [state, setState] = useUrlState(SCHEMAS[kind], { pageKey: 'page' })
  const list = usePartyList(kind, state)
  // вкладки и колонка «Долг»: числа с теми же фильтрами, кроме статуса и «с долгом»
  const summaryParams = { q: state.q, type: state.type, created_from: state.created_from, created_to: state.created_to }
  const summary = useQuery({
    queryKey: [kind, 'summary', summaryParams],
    queryFn: ({ signal }) => partySummary(kind, summaryParams, signal),
  }).data
  const { hasModule, hasPermission } = useSession()
  const withFinance = hasModule('finance') && hasPermission('finance.view')
  usePageFallback(list.error, state.page, () => { setState({ page: 1 }) })
  const types = useHandbookValues(kind === 'clients' ? 'client_type' : 'carrier_type')
  const remove = useDeleteParty(kind)
  const canCreate = useCanWrite(`${kind}.create`)
  const openNew = useNewFromUrl()
  const [editor, setEditor] = useState<{ party: Party | null; nonce: number } | null>(() => (openNew && canCreate ? { party: null, nonce: 1 } : null))
  const [toDelete, setToDelete] = useState<Party | null>(null)
  const filtered = state.q !== '' || state.type !== null || state.status !== '' || state.created_from !== '' || state.created_to !== '' || state.hasDebt

  const columns: Column<Party>[] = [
    {
      key: 'name',
      header: t('parties.name'),
      sortKey: 'name',
      cell: (p) => (
        <span className="block">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Link to={`/${kind}/${String(p.id)}`} className="name-link">
              {p.name}
            </Link>
            {!p.work_allowed ? <Badge tone="warning">{t(kind === 'clients' ? 'parties.workStoppedClient' : 'parties.workStoppedCarrier')}</Badge> : null}
            <LabelChips labels={p.labels} />
          </span>
          <span className="block text-xs text-muted">
            {t('parties.listCounts', {
              contacts: p.contacts_count,
              what: kind === 'clients' ? t('parties.listAddresses', { count: p.addresses_count }) : t('parties.listVehicles', { count: (p as Carrier).vehicles_count }),
            })}
          </span>
        </span>
      ),
    },
    { key: 'bin', header: t('parties.binIin'), cell: (p) => p.bin_iin },
    { key: 'type', header: t('parties.type'), cell: (p) => p.type_name ?? <NotSet /> },
    {
      key: 'status',
      header: t('common.status'),
      cell: (p) => <Badge tone={p.status === 'active' ? 'success' : 'neutral'}>{t(p.status === 'active' ? 'common.active' : 'common.inactive')}</Badge>,
    },
    ...(kind === 'clients'
      ? ([
          { key: 'credit', header: t('parties.creditLimit'), align: 'right', cell: (p: Party) => <Money value={p.credit_limit} /> },
          {
            key: 'orders',
            header: t('parties.ordersCount'),
            align: 'right',
            cell: (p: Party) => (
              <Link className="name-link" to={`/orders?client=${p.id}`}>
                {(p as Client).orders_count}
              </Link>
            ),
          },
        ] satisfies Column<Party>[])
      : ([
          {
            key: 'trips', header: t('parties.tripsCount'), align: 'right',
            cell: (p: Party) => <Link className="name-link" to={`/trips?carrier=${p.id}`}>{(p as Carrier).trips_count ?? 0}</Link>,
          },
          { key: 'rating', header: t('parties.rating'), sortKey: 'rating', align: 'right', cell: (p: Party) => (p as Carrier).rating },
        ] satisfies Column<Party>[])),
    ...(summary?.totals_currency
      ? ([{
          key: 'sum',
          header: t(kind === 'clients' ? 'parties.ordersSum' : 'parties.tripsSum'),
          align: 'right',
          cell: (p: Party) => {
            const value = summary.totals?.[String(p.id)]
            const partial = summary.totals_partial?.includes(p.id)
            return (
              <span title={partial ? t('parties.sumPartial') : undefined}>
                {value ? <Money value={value} currency={summary.totals_currency} /> : <span className="text-muted">0</span>}
                {partial ? <span className="text-amber-700 dark:text-amber-300"> *</span> : null}
              </span>
            )
          },
        }] satisfies Column<Party>[])
      : []),
    ...(withFinance
      ? ([{
          key: 'debt',
          header: t(kind === 'clients' ? 'parties.debtClient' : 'parties.debtCarrier'),
          align: 'right',
          cell: (p: Party) => {
            const debt = summary?.debts[String(p.id)]
            return debt ? <Link className="name-link font-medium text-amber-700 dark:text-amber-300" to={kind === 'clients' ? '/finance?tab=debts' : '/finance?tab=debts&kind=carriers'}><Money value={debt} currency="KZT" /></Link> : <span className="text-muted">0</span>
          },
        }] satisfies Column<Party>[])
      : []),
    { key: 'created', header: t('parties.created'), sortKey: 'created_at', cell: (p) => <DateTime value={p.created_at} dateOnly /> },
  ]

  const confirmDelete = () => {
    if (!toDelete) return
    remove.mutate(toDelete.id, {
      onSuccess: () => { setToDelete(null) },
    })
  }

  return (
    <div className="space-y-3">
      <PageHeader icon={(kind === 'clients' ? Building2 : Truck)} title={t(`nav.${kind}`)} hint={kind} summary={summary ? t(`summary.${kind}`, { count: summary.total }) : undefined}
        actions={
          <>
            <WriteButton permission={`${kind}.create`} variant="primary" icon={Plus} onClick={() => { setEditor({ party: null, nonce: Date.now() }) }}>
              {t(`parties.${kind}.new`)}
            </WriteButton>
          </>
        }
      />
      {summary ? (
        <QuickTabs
          label={t('parties.listTabs')}
          tabs={[
            { key: 'all', label: t('orders.tabAll'), count: summary.total, active: state.status === '' && !state.hasDebt, onClick: () => { setState({ status: '', hasDebt: false }) } },
            { key: 'active', label: t('parties.tabActive'), count: summary.active, active: state.status === 'active' && !state.hasDebt, onClick: () => { setState({ status: 'active', hasDebt: false }) } },
            ...([{ key: 'inactive', label: t('parties.tabInactive'), count: summary.inactive, active: state.status === 'inactive' && !state.hasDebt, onClick: () => { setState({ status: 'inactive' as const, hasDebt: false }) } }]),
            ...(withFinance ? [{ key: 'debt', label: t(kind === 'clients' ? 'parties.tabDebtClient' : 'parties.tabDebtCarrier'), count: summary.with_debt, warn: summary.with_debt > 0, active: state.hasDebt, onClick: () => { setState({ status: '', hasDebt: true }) } }] : []),
          ]}
        />
      ) : null}
      <FilterBar search={<FilterItem className="w-auto"> <TextField label={t('common.search')} hideLabel type="search" placeholder={t('parties.searchPlaceholder')} value={state.q} onChange={(e) => { setState({ q: e.target.value }, { replace: true }) }} /> </FilterItem>}
        canReset={filtered}
        onReset={() => { setState({ q: '', type: null, status: '', created_from: '', created_to: '', hasDebt: false }) }}
      >
        <FilterItem>
          <Select
            label={t('parties.type')}
            hideLabel
            value={state.type === null ? '' : String(state.type)}
            placeholder={t('parties.allTypes')}
            options={types.values.map((v) => ({ value: String(v.id), label: v.name }))}
            onChange={(v) => { setState({ type: v ? Number(v) : null }) }}
          />
        </FilterItem>
        <FilterItem>
          <Select
            label={t('common.status')}
            hideLabel
            value={state.status}
            placeholder={t('parties.allStatuses')}
            options={[
              { value: 'active', label: t('common.active') },
              { value: 'inactive', label: t('common.inactive') },
            ]}
            onChange={(v) => { setState({ status: v === 'active' || v === 'inactive' ? v : '' }) }}
          />
        </FilterItem>
        <FilterItem className="w-36"><DateInput label={t('orders.createdFrom')} hideLabel placeholder={t('orders.createdFrom')} value={state.created_from} onChange={(v) => { setState({ created_from: v }) }} /></FilterItem>
        <FilterItem className="w-36"><DateInput label={t('orders.createdTo')} hideLabel placeholder={t('orders.createdTo')} value={state.created_to} onChange={(v) => { setState({ created_to: v }) }} /></FilterItem>
      </FilterBar>
      <DataTable tableId={kind}
        onRowClick={(p) => { void navigate(`/${kind}/${String(p.id)}`) }}
        caption={t(`nav.${kind}`)}
        columns={columns}
        rows={list.data?.results}
        rowKey={(p) => p.id}
        loading={list.isFetching}
        error={list.isError ? errorMessage(list.error, t) : undefined}
        onRetry={() => void list.refetch()}
        ordering={state.ordering}
        onOrderingChange={(ordering) => { setState({ ordering: ordering as typeof state.ordering }) }}
        empty={
          filtered ? (
            <EmptyState title={t('common.noResults')} hint={t('parties.tryOtherFilters')}>
              <Button onClick={() => { setState({ q: '', type: null, status: '', created_from: '', created_to: '', hasDebt: false }) }}>{t('common.reset')}</Button>
            </EmptyState>
          ) : (
            <EmptyState title={t(`parties.${kind}.empty`)} hint={t(`parties.${kind}.emptyHint`)}>
              {canCreate ? (
                <Button variant="primary" icon={Plus} onClick={() => { setEditor({ party: null, nonce: Date.now() }) }}>
                  {t(`parties.${kind}.new`)}
                </Button>
              ) : null}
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
      {editor ? (
        <PartyDrawer
          key={editor.nonce}
          kind={kind}
          party={editor.party}
          open
          onClose={() => { setEditor(null) }}
          onSaved={(saved) => { void navigate(`/${kind}/${String(saved.id)}`) }}
        />
      ) : null}
      <ConfirmDialog
        open={toDelete !== null}
        danger
        title={t(`parties.${kind}.deleteTitle`)}
        message={t(`parties.${kind}.deleteMessage`, { name: toDelete?.name ?? '' })}
        confirmLabel={t('common.delete')}
        busy={remove.isPending}
        error={remove.isError ? errorMessage(remove.error, t) : undefined}
        onConfirm={confirmDelete}
        onCancel={() => { setToDelete(null); remove.reset() }}
      />
    </div>
  )
}
