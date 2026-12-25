import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { ApiError, errorMessage } from '../../shared/api/errors'
import { safeFilename } from '../../shared/api/filename'
import { saveBlob } from '../../shared/api/saveBlob'
import { useSession } from '../../shared/auth/useSession'
import { useFormat } from '../../shared/format/useFormat'
import { codecs, useUrlState } from '../../shared/hooks/useUrlState'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { DataTable, type Column } from '../../shared/ui/DataTable'
import { EmptyState } from '../../shared/ui/EmptyState'
import { DateTime } from '../../shared/ui/DateTime'
import { Money } from '../../shared/ui/Money'
import { FilterBar, FilterItem } from '../../shared/ui/FilterBar'
import { Select } from '../../shared/ui/Select'
import { exportDebts } from './api'
import { DebtsExcludedHint } from './DebtsExcludedHint'
import { useDebts } from './hooks'
import type { AppliedRate, DebtRow } from './types'
import { LinkButton } from '../../shared/ui/LinkButton'

const SCHEMA = { kind: codecs.oneOf(['clients', 'carriers'] as const, 'clients') }

/** Остатки по валютам: «USD 100,00; KZT 50,00». */
function perCurrency(map: Record<string, string> | undefined, money: (v: string) => string) {
  const entries = Object.entries(map ?? {})
  return entries.length === 0 ? null : entries.map(([code, v]) => `${code} ${money(v)}`).join('; ')
}

export function DebtsTab() {
  const { t } = useTranslation()
  const { money } = useFormat()
  const { hasModule } = useSession()
  const forwarding = hasModule('forwarding') // долги перед перевозчиков - только у экспедитора
  const [urlState, setState] = useUrlState(SCHEMA)
  const state = forwarding ? urlState : { kind: 'clients' as const }
  const isClients = state.kind === 'clients'
  const debts = useDebts(state.kind)
  const base = debts.data?.base_currency // есть только в новой модели учёта
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)

  const download = async () => {
    setExporting(true)
    setExportError(null)
    try {
      const { blob, filename } = await exportDebts(state.kind)
      saveBlob(blob, safeFilename(filename, 'debts.xlsx'))
    } catch (error) {
      setExportError(error instanceof ApiError && error.detail ? error.detail : errorMessage(error, t))
    } finally {
      setExporting(false)
    }
  }
  /** Подсказка к эквиваленту: применённый курс, его дата и источник по каждой валюте. */
  const rateTip = (rates: Record<string, AppliedRate> | undefined) =>
    Object.entries(rates ?? {})
      .map(([code, r]) => t('finance.fx.rateTip', { code, base: base ?? '', rate: money(r.rate), date: r.rate_date, source: t(`finance.fx.source.${r.source}`) }))
      .join('\n')

  const nameColumn: Column<DebtRow> = {
      key: 'name',
      header: t('finance.debts.name'),
      cell: (d) => (
        <Link className="name-link" title={t('finance.debts.openInvoices', { name: d.name })} to={`/finance?tab=invoices&${isClients ? 'client' : 'carrier'}=${String(d.id)}`}>
          {d.name}
        </Link>
      ),
  }
  const countColumn: Column<DebtRow> = { key: 'count', header: t('finance.debts.invoicesCount'), align: 'right', cell: (d) => d.invoices_count }
  const dueColumn: Column<DebtRow> = { key: 'due', className: 'whitespace-nowrap', header: t('finance.invoices.dueDate'), cell: (d) => (d.next_due ? <DateTime value={d.next_due} dateOnly /> : null) }
  const limitColumns: Column<DebtRow>[] = isClients
    ? [
        { key: 'limit', header: t('finance.debts.limit'), align: 'right' as const, cell: (d: DebtRow) => (Number(d.credit_limit ?? 0) > 0 ? <Money value={d.credit_limit} /> : t('finance.debts.noLimit')) },
        { key: 'usage', header: t('finance.debts.usage'), align: 'right' as const, cell: (d: DebtRow) => (d.limit_usage_pct == null ? null : `${money(d.limit_usage_pct)} %`) },
      ]
    : []

  // новая модель: исходная сумма + эквивалент в базе (курс на дату отчёта - в подсказке);
  // курсовая разница нереализованная - отдельной колонкой, без сложения с реализованной
  const baseColumns: Column<DebtRow>[] = [
    nameColumn,
    countColumn,
    dueColumn,
    { key: 'balance', header: t('finance.fx.balanceOriginal'), cell: (d) => perCurrency(d.balance, money) },
    {
      key: 'balanceBase',
      header: t('finance.fx.balanceBase', { currency: base }),
      align: 'right',
      cell: (d) => <span title={rateTip(d.applied_rate)}><Money value={d.balance_base} currency={base} /></span>,
    },
    { key: 'overdueOriginal', header: t('finance.fx.overdueOriginal'), cell: (d) => perCurrency(d.overdue, money) },
    { key: 'overdueBase', header: t('finance.fx.overdueBase', { currency: base }), align: 'right', cell: (d) => <Money value={d.overdue_base} currency={base} /> },
    { key: 'carrying', header: t('finance.fx.carrying', { currency: base }), align: 'right', cell: (d) => <Money value={d.carrying_base} currency={base} /> },
    { key: 'unrealized', header: t('finance.fx.unrealized', { currency: base }), align: 'right', cell: (d) => <Money value={d.unrealized_diff} currency={base} /> },
    ...limitColumns,
  ]

  const legacyColumns: Column<DebtRow>[] = [
    nameColumn,
    countColumn,
    dueColumn,
    { key: 'issued', header: t('finance.debts.issued'), align: 'right', cell: (d) => <Money value={d.issued_kzt} /> },
    { key: 'paid', header: t('finance.debts.paid'), align: 'right', cell: (d) => <Money value={d.paid_kzt} /> },
    { key: 'balance', header: t('finance.debts.balance'), align: 'right', cell: (d) => <Money value={d.balance_kzt} /> },
    { key: 'overdue', header: t('finance.debts.overdue'), align: 'right', cell: (d) => <Money value={d.overdue_kzt} /> },
    {
      key: 'currency',
      header: t('finance.debts.byCurrency'),
      cell: (d) => Object.entries(d.by_currency).map(([code, v]) => `${code} ${money(v.balance)}`).join('; '),
    },
    ...limitColumns,
  ]
  const columns = base ? baseColumns : legacyColumns
  const rows = debts.data?.results
  // итоговые карточки: сумма по контрагентам в валюте отчёта (база новой модели либо тенге)
  const sum = (key: 'balance_base' | 'overdue_base' | 'balance_kzt' | 'overdue_kzt') =>
    String((rows ?? []).reduce((acc, r) => acc + Number(r[key] ?? 0), 0))
  const cards = rows
    ? base
      ? { balance: sum('balance_base'), overdue: sum('overdue_base'), currency: base }
      : { balance: sum('balance_kzt'), overdue: sum('overdue_kzt'), currency: undefined }
    : null

  return (
    <div className="space-y-3">
      {forwarding ? (
        <FilterBar>
          <FilterItem>
            <Select
              label={t('finance.debts.kind')} placeholder={t('finance.debts.kind')} hideLabel
              value={state.kind}
              options={[{ value: 'clients', label: t('finance.debts.clients') }, { value: 'carriers', label: t('finance.debts.carriers') }]}
              onChange={(value) => { setState({ kind: value as typeof state.kind }) }}
            />
          </FilterItem>
        </FilterBar>
      ) : null}
      {cards ? (
        <div role="group" aria-label={t('finance.debts.totals')} className="grid gap-2 sm:grid-cols-2">
          <div className="rounded-card border border-line bg-surface-2 p-3">
            <p className="text-xs text-muted">{t(isClients ? 'finance.debts.totalNotReceived' : 'finance.debts.totalNotPaid')}</p>
            <p className="text-lg font-semibold tabular-nums"><Money value={cards.balance} currency={cards.currency} /></p>
          </div>
          <div className="rounded-card border border-line bg-surface-2 p-3">
            <p className="text-xs text-muted">{t('finance.debts.totalOverdue')}</p>
            <p className="text-lg font-semibold tabular-nums text-red-600 dark:text-red-400"><Money value={cards.overdue} currency={cards.currency} /></p>
          </div>
        </div>
      ) : null}
      {base ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted">
            {t('finance.fx.asOf', { date: debts.data?.as_of ?? '', currency: base })}
          </p>
          <Button onClick={() => { void download() }} disabled={exporting}>
            {exporting ? t('finance.operations.exporting') : t('finance.operations.export')}
          </Button>
        </div>
      ) : null}
      {exportError ? <Banner kind="error">{exportError}</Banner> : null}
      {base ? <DebtsExcludedHint excluded={debts.data?.excluded} /> : null}
      <DataTable
        fit
        caption={t('finance.tabs.debts')}
        columns={columns}
        rows={debts.data?.results}
        rowKey={(d) => d.id}
        loading={debts.isPending}
        error={debts.isError ? errorMessage(debts.error, t) : undefined}
        onRetry={() => { void debts.refetch() }}
        empty={<EmptyState title={t('finance.debts.empty')} hint={t('finance.debts.emptyHint')}><LinkButton to="/finance?tab=invoices">{t('finance.toInvoices')}</LinkButton></EmptyState>}
      />
    </div>
  )
}
