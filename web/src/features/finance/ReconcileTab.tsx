import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { errorMessage } from '../../shared/api/errors'
import { codecs, useUrlState } from '../../shared/hooks/useUrlState'
import { Checkbox } from '../../shared/ui/Checkbox'
import { DataTable, type Column } from '../../shared/ui/DataTable'
import { DateInput } from '../../shared/ui/DateInput'
import { DateTime } from '../../shared/ui/DateTime'
import { EmptyState } from '../../shared/ui/EmptyState'
import { FilterBar, FilterItem } from '../../shared/ui/FilterBar'
import { Money } from '../../shared/ui/Money'
import { PAGE_SIZES, Pagination } from '../../shared/ui/Pagination'
import { TextField } from '../../shared/ui/TextField'
import { Scale } from '../../shared/ui/icons'
import { useReconcile } from './hooks'
import { ReconcileActPanel } from './ReconcileActPanel'
import type { ReconcileRow } from './types'

const SCHEMA = {
  date_from: codecs.date(),
  date_to: codecs.date(),
  tolerance: codecs.string(''),
  only_diff: codecs.oneOf(['1', '0'] as const, '1'),
  page: codecs.positiveInt(1),
  pageSize: codecs.choiceInt(PAGE_SIZES, 50),
}

const TOLERANCE_RE = /^\d{1,12}(\.\d{1,2})?$/

/**
 * «Сверка»: заказы, где доход не сошёлся с выставленными клиентам счетами, а расход - с полученными от перевозчиков.
 * Расхождение почти всегда значит, что услугу забыли выставить или счёт провели мимо заказа.
 */
export function ReconcileTab() {
  const { t } = useTranslation()
  const [state, setState] = useUrlState(SCHEMA, { pageKey: 'page' })
  // неверная «допустимая разница» не уходит на сервер (он вернёт 400): пока значение не число, берётся 0
  const toleranceValid = state.tolerance === '' || TOLERANCE_RE.test(state.tolerance)
  const list = useReconcile({
    date_from: state.date_from,
    date_to: state.date_to,
    tolerance: toleranceValid ? state.tolerance : '',
    only_diff: state.only_diff === '1',
    page: state.page,
    pageSize: state.pageSize,
  })

  const diffCell = (value: string, ok: boolean, currency: string) => (
    <span className={ok ? 'text-muted' : 'font-semibold text-red-600 dark:text-red-400'}><Money value={value} currency={currency} /></span>
  )
  const columns: Column<ReconcileRow>[] = [
    { key: 'order', className: 'whitespace-nowrap', header: t('finance.reconcile.order'), cell: (r) => <Link className="name-link" to={`/orders/${String(r.order.id)}?tab=invoices`}>{r.order.number}</Link> },
    { key: 'client', header: t('finance.reconcile.client'), cell: (r) => r.client.name },
    { key: 'date', className: 'whitespace-nowrap', header: t('finance.reconcile.date'), cell: (r) => (r.date ? <DateTime value={r.date} dateOnly /> : '—') },
    { key: 'income', header: t('finance.reconcile.income'), align: 'right', cell: (r) => <Money value={r.income} currency={r.currency} /> },
    { key: 'invoiced', header: t('finance.reconcile.invoiced'), align: 'right', cell: (r) => <Money value={r.invoiced} currency={r.currency} /> },
    { key: 'incomeDiff', header: t('finance.reconcile.diff'), align: 'right', cell: (r) => diffCell(r.income_diff, r.income_ok, r.currency) },
    { key: 'expense', header: t('finance.reconcile.expense'), align: 'right', cell: (r) => <Money value={r.expense} currency={r.currency} /> },
    { key: 'received', header: t('finance.reconcile.received'), align: 'right', cell: (r) => <Money value={r.received} currency={r.currency} /> },
    { key: 'expenseDiff', header: t('finance.reconcile.diff'), align: 'right', cell: (r) => diffCell(r.expense_diff, r.expense_ok, r.currency) },
  ]
  const summary = list.data?.summary

  return (
    <div className="space-y-3">
      <ReconcileActPanel />
      <p className="text-sm text-muted">{t('finance.reconcile.intro')}</p>
      <FilterBar
        canReset={Boolean(state.date_from || state.date_to || state.tolerance || state.only_diff === '0')}
        onReset={() => { setState({ date_from: '', date_to: '', tolerance: '', only_diff: '1' }) }}
      >
        <FilterItem><DateInput label={t('finance.reconcile.from')} placeholder={t('finance.reconcile.from')} hideLabel value={state.date_from} onChange={(v) => { setState({ date_from: v }) }} /></FilterItem>
        <FilterItem><DateInput label={t('finance.reconcile.to')} placeholder={t('finance.reconcile.to')} hideLabel value={state.date_to} onChange={(v) => { setState({ date_to: v }) }} /></FilterItem>
        <FilterItem>
          <TextField
            label={t('finance.reconcile.tolerance')} placeholder={t('finance.reconcile.tolerance')} hideLabel
            inputMode="decimal"
            value={state.tolerance}
            error={toleranceValid ? undefined : t('errors.invalidNumber')}
            onChange={(e) => { setState({ tolerance: e.target.value }) }}
          />
        </FilterItem>
        <FilterItem>
          <Checkbox label={t('finance.reconcile.onlyDiff')} checked={state.only_diff === '1'} onChange={(e) => { setState({ only_diff: e.target.checked ? '1' : '0' }) }} />
        </FilterItem>
      </FilterBar>
      {summary ? (
        <p className="text-sm text-muted">{t('finance.reconcile.summary', { checked: summary.checked, diff: summary.with_diff })}</p>
      ) : null}
      <DataTable
        fit
        caption={t('finance.tabs.reconcile')}
        columns={columns}
        rows={list.data?.results}
        rowKey={(r) => r.order.id}
        loading={list.isPending}
        error={list.isError ? errorMessage(list.error, t) : undefined}
        onRetry={() => { void list.refetch() }}
        empty={<EmptyState icon={Scale} title={state.only_diff === '1' ? t('finance.reconcile.none') : t('finance.reconcile.noOrders')} hint={state.only_diff === '1' ? t('finance.reconcile.noneHint') : undefined} />}
      />
      <Pagination page={state.page} pageSize={state.pageSize} count={list.data?.count ?? 0} onPage={(page) => { setState({ page }) }} onPageSize={(pageSize) => { setState({ pageSize }) }} />
    </div>
  )
}
