import { useTranslation } from 'react-i18next'
import { useSession } from '../../shared/auth/useSession'
import { Link, useNavigate } from 'react-router'
import { errorMessage } from '../../shared/api/errors'
import { codecs, useUrlState } from '../../shared/hooks/useUrlState'
import { Badge } from '../../shared/ui/Badge'
import { FilterBar, FilterItem } from '../../shared/ui/FilterBar'
import { DataTable, type Column } from '../../shared/ui/DataTable'
import { DateInput } from '../../shared/ui/DateInput'
import { DateTime } from '../../shared/ui/DateTime'
import { EmptyState } from '../../shared/ui/EmptyState'
import { Money } from '../../shared/ui/Money'
import { PAGE_SIZES, Pagination } from '../../shared/ui/Pagination'
import { Select } from '../../shared/ui/Select'
import { TextField } from '../../shared/ui/TextField'
import { WriteButton } from '../../shared/ui/WriteButton'
import { useInvoices } from './hooks'
import { InvoiceFormDialog } from './InvoiceFormDialog'
import { useInvoiceFormParam } from './invoiceFormParam'
import { StatusBadge, invoiceLabel } from './StatusBadge'
import type { Invoice, InvoiceListFilters } from './types'
import { Plus } from '../../shared/ui/icons'
import { useShortMoney } from './profit'
import { fromCents, invoiceTotals, toCents } from './invoiceMath'
import { LinkButton } from '../../shared/ui/LinkButton'

import { QuickTabs } from '../../shared/ui/QuickTabs'
import { useQuery } from '@tanstack/react-query'
import { listInvoices } from './api'

const STATUSES = ['', 'draft', 'issued', 'partial', 'paid', 'overdue', 'cancelled'] as const
const DIRECTIONS = ['', 'out', 'in'] as const

export const INVOICES_SCHEMA = {
  direction: codecs.oneOf(DIRECTIONS, ''),
  status: codecs.oneOf(STATUSES, ''),
  withBalance: codecs.flag(),
  client: codecs.id(),
  carrier: codecs.id(),
  order: codecs.id(),
  date_from: codecs.date(),
  date_to: codecs.date(),
  search: codecs.string(''),
  page: codecs.positiveInt(1),
  pageSize: codecs.choiceInt(PAGE_SIZES, 50),
}

export function InvoicesTab() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const short = useShortMoney()
  const invoiceForm = useInvoiceFormParam()
  const { hasModule } = useSession()
  const forwarding = hasModule('forwarding') // «Полученные» и «Счёт перевозчика» - только у экспедитора
  const [urlState, setState] = useUrlState(INVOICES_SCHEMA, { pageKey: 'page' })
  const state = forwarding ? urlState : { ...urlState, direction: 'out' as const }
  const filters: InvoiceListFilters = state
  const list = useInvoices(filters)
  // числа вкладок: те же поиск, период и стороны, без направления, остатка и статуса
  const tabBase: InvoiceListFilters = { ...filters, direction: forwarding ? '' : 'out', status: '', withBalance: false, page: 1, pageSize: 1 }
  const tabCount = (key: string, extra: Partial<InvoiceListFilters>) => ({
    queryKey: ['finance', 'invoices', 'tab-count', key, tabBase],
    queryFn: ({ signal }: { signal: AbortSignal }) => listInvoices({ ...tabBase, ...extra }, signal).then((r) => r.count),
  })
  const counts = {
    all: useQuery(tabCount('all', {})).data,
    out: useQuery({ ...tabCount('out', { direction: 'out' }), enabled: forwarding }).data,
    in: useQuery({ ...tabCount('in', { direction: 'in' }), enabled: forwarding }).data,
    balance: useQuery(tabCount('balance', { withBalance: true })).data,
    overdue: useQuery(tabCount('overdue', { status: 'overdue' })).data,
  }
  const hasFilters = Boolean(state.direction || state.status || state.withBalance || state.search || state.date_from || state.date_to || state.client || state.carrier || state.order)

  const columns: Column<Invoice>[] = [
    {
      key: 'number',
      className: 'whitespace-nowrap',
      header: t('finance.invoices.number'),
      cell: (i) => <Link className="name-link" to={`/finance/invoices/${String(i.id)}`}>{invoiceLabel(i, t)}</Link>,
    },
    { key: 'direction', className: 'whitespace-nowrap', header: t('finance.invoices.typeShort'), cell: (i) => <Badge tone={i.direction === 'out' ? 'info' : 'neutral'}>{t(`finance.direction.${i.direction}`)}</Badge> },
    { key: 'party', header: t('finance.invoices.party'), cell: (i) => i.client?.name ?? i.carrier?.name },
    { key: 'order', className: 'whitespace-nowrap', header: t('finance.invoices.order'), cell: (i) => i.order?.number ?? i.trip?.number },
    { key: 'issue', className: 'whitespace-nowrap', header: t('finance.invoices.issuedShort'), cell: (i) => (i.issue_date ? <DateTime value={i.issue_date} dateOnly /> : null) },
    { key: 'due', className: 'whitespace-nowrap', header: t('finance.invoices.dueDate'), cell: (i) => (i.due_date ? <DateTime value={i.due_date} dateOnly /> : null) },
    { key: 'gross', header: t('finance.invoices.gross'), align: 'right', cell: (i) => (i.status === 'draft' ? null : <Money value={i.totals.gross} currency={i.currency.code} />) },
    { key: 'balance', header: t('finance.invoices.balance'), align: 'right', cell: (i) => (i.status === 'draft' ? null : <Money value={i.balance} currency={i.currency.code} />) },
    { key: 'status', className: 'whitespace-nowrap', header: t('finance.invoices.status'), cell: (i) => <StatusBadge status={i.display_status} /> },
  ]

  // итоги страницы: выставлено и не получено (черновики и отменённые не считаются); суммы - в валюте счёта
  const issued = (list.data?.results ?? []).filter((i) => i.status === 'issued')
  const currencies = new Set(issued.map((i) => i.currency.code))
  const sum = (pick: (i: Invoice) => string) => fromCents(issued.reduce((acc, i) => acc + (toCents(pick(i)) ?? 0n), 0n))
  const totalCode = currencies.size === 1 ? [...currencies][0] : undefined

  return (
    <div className="space-y-3">
      <QuickTabs
        label={t('finance.invoices.directionTabs')}
        tabs={[
          { key: 'all', label: t('orders.tabAll'), count: counts.all, active: !state.direction && !state.withBalance && state.status !== 'overdue', onClick: () => { setState({ direction: '', withBalance: false, status: '' }) } },
          ...(forwarding ? [
            { key: 'out', label: t('finance.invoices.tabOut'), count: counts.out, active: state.direction === 'out' && !state.withBalance && state.status !== 'overdue', onClick: () => { setState({ direction: 'out' as const, withBalance: false, status: '' as const }) } },
            { key: 'in', label: t('finance.invoices.tabIn'), count: counts.in, active: state.direction === 'in' && !state.withBalance && state.status !== 'overdue', onClick: () => { setState({ direction: 'in' as const, withBalance: false, status: '' as const }) } },
          ] : []),
          { key: 'balance', label: t('finance.invoices.withBalance'), count: counts.balance, active: state.withBalance, onClick: () => { setState({ direction: '', withBalance: true, status: '' }) } },
          { key: 'overdue', label: t('finance.invoices.tabOverdue'), count: counts.overdue, warn: (counts.overdue ?? 0) > 0, active: state.status === 'overdue', onClick: () => { setState({ direction: '', withBalance: false, status: 'overdue' }) } },
        ]}
      />
      <FilterBar search={<FilterItem className="w-auto"> <TextField label={t('common.search')} hideLabel type="search" placeholder={t('finance.invoices.search')} value={state.search} onChange={(e) => { setState({ search: e.target.value }) }} /> </FilterItem>}
        canReset={hasFilters}
        onReset={() => { setState({ direction: '', status: '', withBalance: false, search: '', date_from: '', date_to: '', client: null, carrier: null, order: null }) }}
        actions={
          <>
            {forwarding ? (
              <WriteButton icon={Plus} permission="finance.create" onClick={() => { invoiceForm.open({ mode: 'new', direction: 'in', orderId: null, tripId: null }) }}>
                {t('finance.invoices.newIn')}
              </WriteButton>
            ) : null}
            <WriteButton variant="primary" icon={Plus} permission="finance.create" onClick={() => { invoiceForm.open({ mode: 'new', direction: 'out', orderId: null, tripId: null }) }}>
              {t('finance.invoices.new')}
            </WriteButton>
          </>
        }
      >
        {forwarding ? (
          <FilterItem>
            <Select
              label={t('finance.invoices.direction')} hideLabel
              value={state.direction}
              placeholder={t('finance.invoices.allDirections')}
              options={DIRECTIONS.filter(Boolean).map((d) => ({ value: d, label: t(`finance.direction.${d}`) }))}
              onChange={(value) => { setState({ direction: value as typeof state.direction }) }}
            />
          </FilterItem>
        ) : null}
        <FilterItem>
          <Select
            label={t('finance.invoices.status')} hideLabel
            value={state.status}
            placeholder={t('finance.invoices.allStatuses')}
            options={STATUSES.filter(Boolean).map((s) => ({ value: s, label: t(`finance.status.${s}`) }))}
            onChange={(value) => { setState({ status: value as typeof state.status }) }}
          />
        </FilterItem>
        <FilterItem>
          <DateInput label={t('finance.invoices.dateFrom')} placeholder={t('finance.invoices.dateFrom')} hideLabel value={state.date_from} onChange={(value) => { setState({ date_from: value }) }} />
        </FilterItem>
        <FilterItem>
          <DateInput label={t('finance.invoices.dateTo')} placeholder={t('finance.invoices.dateTo')} hideLabel value={state.date_to} onChange={(value) => { setState({ date_to: value }) }} />
        </FilterItem>
      </FilterBar>
      <DataTable
        fit
        mobileRow={(i) => (
          <div className="flex items-start justify-between gap-3">
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold">{i.client?.name ?? i.carrier?.name}</span>
              <span className="block truncate text-[13px] text-muted">{[invoiceLabel(i, t), forwarding ? t(`finance.direction.${i.direction}`) : '', i.due_date && i.status === 'issued' ? t('finance.phone.until', { date: i.due_date.split('-').reverse().slice(0, 2).join('.') }) : ''].filter(Boolean).join(', ')}</span>
              <span className="mt-0.5 block text-[15px] font-bold tabular-nums">{short(invoiceTotals(i).gross, i.currency.code)}</span>
            </span>
            <StatusBadge status={i.display_status} />
          </div>
        )}
        onRowClick={(i) => { void navigate(`/finance/invoices/${String(i.id)}`) }}
        caption={t('finance.tabs.invoices')}
        columns={columns}
        rows={list.data?.results}
        rowKey={(i) => i.id}
        loading={list.isPending}
        error={list.isError ? errorMessage(list.error, t) : undefined}
        onRetry={() => { void list.refetch() }}
        empty={<EmptyState title={t('finance.invoices.empty')} hint={t('finance.invoices.emptyHint')}><LinkButton to="/orders">{t('common.toOrders')}</LinkButton></EmptyState>}
      />
      {issued.length > 0 && totalCode ? (
        <p className="text-sm text-muted tabular-nums">
          {t('finance.invoices.pageTotal')}: <Money value={sum((i) => i.totals.gross)} currency={totalCode} /> · {t('finance.invoices.notReceived')}: <Money value={sum((i) => i.balance)} currency={totalCode} />
        </p>
      ) : null}
      <InvoiceFormDialog
        target={invoiceForm.target}
        onClose={invoiceForm.close}
        onSaved={(saved, created) => { invoiceForm.close(); if (created) void navigate(`/finance/invoices/${String(saved.id)}`) }}
      />
      <Pagination page={state.page} pageSize={state.pageSize} count={list.data?.count ?? 0} onPage={(page) => { setState({ page }) }} onPageSize={(pageSize) => { setState({ pageSize }) }} />
    </div>
  )
}
