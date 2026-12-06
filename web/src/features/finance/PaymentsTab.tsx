import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import { errorMessage } from '../../shared/api/errors'
import { useSession } from '../../shared/auth/useSession'
import { codecs, useUrlState } from '../../shared/hooks/useUrlState'
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog'
import { DataTable, type Column } from '../../shared/ui/DataTable'
import { DateTime } from '../../shared/ui/DateTime'
import { EmptyState } from '../../shared/ui/EmptyState'
import { Money } from '../../shared/ui/Money'
import { PAGE_SIZES, Pagination } from '../../shared/ui/Pagination'
import { FilterBar, FilterItem } from '../../shared/ui/FilterBar'
import { Select } from '../../shared/ui/Select'
import { DateInput } from '../../shared/ui/DateInput'
import { TextField } from '../../shared/ui/TextField'
import { useFormat } from '../../shared/format/useFormat'
import { RealizedExcludedHint } from './DebtsExcludedHint'
import { useDeletePayment, usePayments } from './hooks'
import type { Payment } from './types'
import { LinkButton } from '../../shared/ui/LinkButton'
import { DeleteButton } from '../../shared/ui/IconButton'

const METHODS = ['bank', 'cash', 'offset', 'other'] as const

const SCHEMA = {
  direction: codecs.oneOf(['', 'out', 'in'] as const, ''),
  method: codecs.oneOf(['', ...METHODS] as const, ''),
  date_from: codecs.date(),
  date_to: codecs.date(),
  search: codecs.string(''),
  page: codecs.positiveInt(1),
  pageSize: codecs.choiceInt(PAGE_SIZES, 50),
}

export function PaymentsTab() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { hasPermission, hasModule } = useSession()
  const { money } = useFormat()
  const forwarding = hasModule('forwarding') // «Исходящие» (оплаты перевозчикам) нужны только экспедитору
  const [state, setState] = useUrlState(SCHEMA, { pageKey: 'page' })
  const list = usePayments({ ...state, direction: forwarding ? state.direction : 'out' })
  const remove = useDeletePayment()
  const [toDelete, setToDelete] = useState<Payment | null>(null)
  const summary = list.data?.summary // только в новой модели учёта
  const base = summary?.base_currency
  const totals = list.data?.totals
  const hasFilters = state.direction !== '' || state.method !== '' || state.date_from !== '' || state.date_to !== '' || state.search !== ''

  const columns: Column<Payment>[] = [
    { key: 'date', header: t('finance.payments.date'), cell: (p) => <DateTime value={p.date} dateOnly /> },
    {
      key: 'invoice',
      header: t('finance.payments.invoice'),
      cell: (p) => (
        <Link className="name-link" to={`/finance/invoices/${String(p.invoice.id)}`}>
          {p.invoice.number || t('finance.invoices.draftNo', { id: p.invoice.id })}
        </Link>
      ),
    },
    ...(forwarding ? [{ key: 'direction', header: t('finance.invoices.direction'), cell: (p: Payment) => t(`finance.direction.${p.invoice.direction}`) }] : []),
    {
      key: 'order',
      header: t('finance.payments.order'),
      cell: (p) => (p.invoice.order ? <Link className="name-link" to={`/orders/${String(p.invoice.order.id)}`} onClick={(e) => { e.stopPropagation() }}>{p.invoice.order.number}</Link> : '—'),
    },
    { key: 'party', header: t('finance.payments.party'), cell: (p) => p.invoice.party?.name ?? '—' },
    { key: 'amount', header: t('finance.payments.amount'), align: 'right', cell: (p) => <Money value={p.amount} currency={p.invoice.currency} /> },
    { key: 'method', header: t('finance.payments.method'), cell: (p) => t(`finance.payments.methods.${p.method}`) },
    { key: 'balance', header: t('finance.payments.balance'), align: 'right', cell: (p) => <Money value={p.invoice.balance} currency={p.invoice.currency} /> },
    { key: 'ref', header: t('finance.payments.ref'), cell: (p) => p.payment_ref || '—' },
    base
      ? {
          key: 'fx',
          header: t('finance.fx.realized', { currency: base }),
          align: 'right',
          cell: (p) =>
            p.fx_realized_base == null ? (
              <span title={t(`finance.fx.status.${p.fx_status ?? 'no_base_rate'}`)}>—</span>
            ) : (
              <span title={t('finance.fx.paymentRateTip', { invoice: p.invoice_rate_to_base ?? '', payment: p.rate_to_base ?? '' })}>
                <Money value={p.fx_realized_base} currency={base} />
              </span>
            ),
        }
      : { key: 'fx', header: t('finance.payments.fx'), align: 'right', cell: (p) => <Money value={p.fx_difference_kzt} /> },
    {
      key: 'actions',
      header: <span className="sr-only">{t('common.actions')}</span>,
      align: 'right',
      cell: (p) =>
        hasPermission('finance.delete') ? (
          <DeleteButton permission="finance.delete" label={t('finance.payments.deleteNamed', { date: p.date })} onClick={() => { setToDelete(p) }} />
        ) : null,
    },
  ]

  return (
    <div className="space-y-3">
      <FilterBar
        search={<FilterItem className="w-auto"><TextField label={t('common.search')} hideLabel type="search" placeholder={t('finance.payments.search')} value={state.search} onChange={(e) => { setState({ search: e.target.value }) }} /></FilterItem>}
        canReset={hasFilters}
        onReset={() => { setState({ direction: '', method: '', date_from: '', date_to: '', search: '' }) }}
      >
        {forwarding ? (
          <FilterItem>
            <Select
              label={t('finance.invoices.direction')} hideLabel
              value={state.direction}
              placeholder={t('finance.invoices.allDirections')}
              options={[{ value: 'out', label: t('finance.direction.out') }, { value: 'in', label: t('finance.direction.in') }]}
              onChange={(value) => { setState({ direction: value as typeof state.direction }) }}
            />
          </FilterItem>
        ) : null}
        <FilterItem>
          <Select
            label={t('finance.payments.method')} hideLabel
            value={state.method}
            placeholder={t('finance.payments.allMethods')}
            options={METHODS.map((m) => ({ value: m, label: t(`finance.payments.methods.${m}`) }))}
            onChange={(value) => { setState({ method: value as typeof state.method }) }}
          />
        </FilterItem>
        <FilterItem>
          <DateInput label={t('finance.operations.from')} placeholder={t('finance.operations.from')} hideLabel value={state.date_from} onChange={(value) => { setState({ date_from: value }) }} />
        </FilterItem>
        <FilterItem>
          <DateInput label={t('finance.operations.to')} placeholder={t('finance.operations.to')} hideLabel value={state.date_to} onChange={(value) => { setState({ date_to: value }) }} />
        </FilterItem>
      </FilterBar>
      {totals && totals.count > 0 ? (
        <div role="group" aria-label={t('finance.payments.totalTitle')} className="rounded-card border border-line bg-surface-2 p-3 text-sm">
          <p className="text-xs text-muted">{state.date_from || state.date_to ? t('finance.payments.totalPeriod') : t('finance.payments.totalAll')}</p>
          <ul className="space-y-0.5">
            {totals.by_currency.map((row) => (
              <li key={row.currency} className="tabular-nums">
                <span className="font-semibold">{t('finance.payments.received')}: {money(row.out, row.currency)}</span>
                {forwarding && Number(row.in) > 0 ? <span className="ml-3">{t('finance.payments.paidOut')}: {money(row.in, row.currency)}</span> : null}
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted">{t('finance.payments.count', { count: totals.count })}</p>
        </div>
      ) : null}
      {summary ? (
        <div role="group" aria-label={t('finance.fx.realizedTitle')} className="rounded-card border border-line bg-surface-2 p-3">
          <p className="text-xs text-muted">{t('finance.fx.realizedTotal', { currency: summary.base_currency })}</p>
          <p className="text-lg font-semibold tabular-nums"><Money value={summary.fx_realized_base} currency={summary.base_currency} /></p>
          <RealizedExcludedHint summary={summary} />
        </div>
      ) : null}
      <DataTable
        onRowClick={(p) => { void navigate(`/finance/invoices/${String(p.invoice.id)}`) }}
        caption={t('finance.tabs.payments')}
        columns={columns}
        rows={list.data?.results}
        rowKey={(p) => p.id}
        loading={list.isPending}
        error={list.isError ? errorMessage(list.error, t) : undefined}
        onRetry={() => { void list.refetch() }}
        empty={<EmptyState title={t('finance.payments.empty')} hint={t('finance.payments.emptyHint')}><LinkButton to="/finance?tab=invoices">{t('finance.toInvoices')}</LinkButton></EmptyState>}
      />
      <Pagination page={state.page} pageSize={state.pageSize} count={list.data?.count ?? 0} onPage={(page) => { setState({ page }) }} onPageSize={(pageSize) => { setState({ pageSize }) }} />
      <ConfirmDialog
        open={toDelete !== null}
        danger
        title={t('finance.payments.deleteTitle')}
        message={toDelete ? t('finance.payments.deleteMessage', { amount: toDelete.amount, date: toDelete.date }) : ''}
        confirmLabel={t('common.delete')}
        busy={remove.isPending}
        error={remove.isError ? errorMessage(remove.error, t) : undefined}
        onCancel={() => { setToDelete(null); remove.reset() }}
        onConfirm={() => { if (toDelete) remove.mutate(toDelete.id, { onSuccess: () => { setToDelete(null) } }) }}
      />
    </div>
  )
}
