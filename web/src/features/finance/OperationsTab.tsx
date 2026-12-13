import { NotSet } from '../../shared/ui/NotSet'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { ApiError, errorMessage } from '../../shared/api/errors'
import { safeFilename } from '../../shared/api/filename'
import { saveBlob } from '../../shared/api/saveBlob'
import { useFormat } from '../../shared/format/useFormat'
import { useHandbookValues } from '../../shared/handbooks/useHandbook'
import { useSession } from '../../shared/auth/useSession'
import { Select } from '../../shared/ui/Select'
import { codecs, useUrlState } from '../../shared/hooks/useUrlState'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { DataTable, type Column } from '../../shared/ui/DataTable'
import { DateInput } from '../../shared/ui/DateInput'
import { FilterBar, FilterItem } from '../../shared/ui/FilterBar'
import { DateTime } from '../../shared/ui/DateTime'
import { EmptyState } from '../../shared/ui/EmptyState'
import { ExcludedHint } from '../../shared/ui/ExcludedHint'
import { Money } from '../../shared/ui/Money'
import { PAGE_SIZES, Pagination } from '../../shared/ui/Pagination'
import { TextField } from '../../shared/ui/TextField'
import { exportOperations } from './api'
import { useOperations } from './hooks'
import type { OperationRow, OperationsFilters } from './types'
import { LinkButton } from '../../shared/ui/LinkButton'
import { currentMonthStart, defaultedDate } from './periodDefault'

const KINDS = ['income', 'expense'] as const

const makeSchema = (monthStart: string) => ({
  date_from: defaultedDate(monthStart), // по умолчанию - с 1-го числа текущего месяца
  date_to: codecs.date(),
  category: codecs.string(''),
  client: codecs.id(),
  order: codecs.id(),
  search: codecs.string(''),
  kind: codecs.oneOf(['', ...KINDS] as const, ''),
  page: codecs.positiveInt(1),
  pageSize: codecs.choiceInt(PAGE_SIZES, 50),
})

export function OperationsTab() {
  const { t } = useTranslation()
  const { money } = useFormat()
  const { session } = useSession()
  const monthStart = currentMonthStart(session?.company.timezone)
  const schema = useMemo(() => makeSchema(monthStart), [monthStart])
  const [state, setState] = useUrlState(schema, { pageKey: 'page' })
  const serviceCategories = useHandbookValues('service_category', { activeOnly: true })
  const expenseCategories = useHandbookValues('expense_category', { activeOnly: true })
  const categoryNames = [...new Set([...serviceCategories.values, ...expenseCategories.values].map((v) => v.name))]
  const hasFilters = state.date_from !== monthStart || state.date_to !== '' || state.category !== '' || state.search !== '' || state.kind !== ''
  const filters: OperationsFilters = state
  const list = useOperations(filters)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)

  const download = async () => {
    setExporting(true)
    setExportError(null)
    try {
      const { blob, filename } = await exportOperations(filters)
      saveBlob(blob, safeFilename(filename, 'operations.xlsx'))
    } catch (error) {
      setExportError(error instanceof ApiError && error.status === 400 && error.detail ? error.detail : errorMessage(error, t))
    } finally {
      setExporting(false)
    }
  }

  const columns: Column<OperationRow>[] = [
    { key: 'date', header: t('finance.operations.date'), cell: (o) => <DateTime value={o.date} dateOnly /> },
    { key: 'order', header: t('finance.operations.order'), cell: (o) => <Link className="name-link" to={`/orders/${String(o.order.id)}`}>{o.order.number}</Link> },
    { key: 'client', header: t('finance.operations.client'), cell: (o) => o.client.name },
    { key: 'title', header: t('finance.operations.name'), cell: (o) => (
      <>
        {o.title}
        {o.base_status === 'prior_base' || o.base_status === 'no_rate' ? (
          <span className="ml-1 text-xs text-amber-700 dark:text-amber-300">({t(o.base_status === 'prior_base' ? 'finance.excluded.rowPriorBase' : 'finance.excluded.rowNoRate')})</span>
        ) : null}
      </>
    ) },
    { key: 'category', header: t('finance.operations.category'), cell: (o) => o.category || <NotSet /> },
    { key: 'income', header: t('finance.operations.income'), align: 'right', cell: (o) => <Money value={o.income} currency={o.currency} /> },
    { key: 'expense', header: t('finance.operations.expense'), align: 'right', cell: (o) => <Money value={o.expense} currency={o.currency} /> },
  ]
  const summary = list.data?.summary

  return (
    <div className="space-y-3">
      <FilterBar
        search={<FilterItem className="w-auto"><TextField label={t('common.search')} hideLabel type="search" placeholder={t('finance.operations.search')} value={state.search} onChange={(e) => { setState({ search: e.target.value }) }} /></FilterItem>}
        canReset={hasFilters}
        onReset={() => { setState({ date_from: monthStart, date_to: '', category: '', search: '', kind: '' }) }}
        actions={
          <Button onClick={() => { void download() }} disabled={exporting}>
            {exporting ? t('finance.operations.exporting') : t('finance.operations.export')}
          </Button>
        }
      >
        <FilterItem>
          <DateInput label={t('finance.operations.from')} placeholder={t('finance.operations.from')} hideLabel value={state.date_from} onChange={(value) => { setState({ date_from: value }) }} />
        </FilterItem>
        <FilterItem>
          <DateInput label={t('finance.operations.to')} placeholder={t('finance.operations.to')} hideLabel value={state.date_to} onChange={(value) => { setState({ date_to: value }) }} />
        </FilterItem>
        <FilterItem>
          <Select
            label={t('finance.operations.kind')} hideLabel
            value={state.kind}
            placeholder={t('finance.operations.kindAll')}
            options={KINDS.map((k) => ({ value: k, label: t(`finance.operations.kinds.${k}`) }))}
            onChange={(value) => { setState({ kind: value as typeof state.kind }) }}
          />
        </FilterItem>
        <FilterItem>
          {categoryNames.length > 0 ? (
            <Select
              label={t('finance.operations.categoryFilter')} hideLabel
              value={state.category}
              placeholder={t('finance.operations.categoryAll')}
              options={categoryNames.map((n) => ({ value: n, label: n }))}
              onChange={(value) => { setState({ category: value }) }}
            />
          ) : (
            <TextField label={t('finance.operations.categoryFilter')} placeholder={t('finance.operations.categoryFilter')} hideLabel value={state.category} onChange={(e) => { setState({ category: e.target.value }) }} />
          )}
        </FilterItem>
      </FilterBar>
      {exportError ? <Banner kind="error">{exportError}</Banner> : null}
      {summary ? (
        <div role="group" aria-label={t('finance.operations.summary')} className="grid gap-2 sm:grid-cols-3">
          {([
            ['incomeKzt', summary.income_kzt],
            ['expenseKzt', summary.expense_kzt],
            ['diffKzt', summary.diff_kzt],
          ] as const).map(([key, value]) => (
            <div key={key} className="rounded-card border border-line bg-surface-2 p-3">
              <p className="text-xs text-muted">{t(`finance.operations.${key}`, { currency: summary.currency ?? 'KZT' })}</p>
              <p className="text-lg font-semibold tabular-nums">{money(value)}</p>
            </div>
          ))}
          <ul className="text-xs text-muted sm:col-span-3" aria-label={t('finance.operations.byCurrency')}>
            {Object.entries(summary.by_currency).map(([code, v]) => (
              <li key={code}>{code}: {money(v.income)} / {money(v.expense)} → {money(v.diff)}</li>
            ))}
          </ul>
          <ExcludedHint excluded={summary.excluded} className="text-xs text-amber-700 sm:col-span-3 dark:text-amber-300" />
          {summary.unconverted > 0 ? <p className="text-xs text-amber-700 sm:col-span-3 dark:text-amber-300">{t('finance.operations.unconverted', { count: summary.unconverted })}</p> : null}
        </div>
      ) : null}
      <DataTable
        caption={t('finance.operations.title')}
        columns={columns}
        rows={list.data?.results}
        rowKey={(o) => o.id}
        loading={list.isPending}
        error={list.isError ? errorMessage(list.error, t) : undefined}
        onRetry={() => { void list.refetch() }}
        empty={<EmptyState title={t('finance.operations.empty')} hint={t('finance.operations.emptyHint')}><LinkButton to="/orders">{t('common.toOrders')}</LinkButton></EmptyState>}
      />
      <Pagination page={state.page} pageSize={state.pageSize} count={list.data?.count ?? 0} onPage={(page) => { setState({ page }) }} onPageSize={(pageSize) => { setState({ pageSize }) }} />
    </div>
  )
}
