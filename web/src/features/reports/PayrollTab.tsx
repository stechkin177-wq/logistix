import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { useFormat } from '../../shared/format/useFormat'
import { Badge } from '../../shared/ui/Badge'
import { DataTable, type Column } from '../../shared/ui/DataTable'
import { EmptyState } from '../../shared/ui/EmptyState'
import { IconButton } from '../../shared/ui/IconButton'
import { ChevronLeft, ChevronRight } from '../../shared/ui/icons'
import { PayrollDialog } from './PayrollDialog'
import { usePayroll } from './hooks'
import type { Money, PayrollRow } from './types'

const pad = (n: number) => String(n).padStart(2, '0')
/** Месяц со сдвигом от текущего. */
function monthOf(shift: number): { month: string; first: Date } {
  const now = new Date()
  const first = new Date(now.getFullYear(), now.getMonth() + shift, 1)
  return { month: `${String(first.getFullYear())}-${pad(first.getMonth() + 1)}`, first }
}

/** Зарплата водителей за месяц: начислено - авансы - недостачи; расчёт по рейсам открывается по строке. */
export function PayrollTab() {
  const { t, i18n } = useTranslation()
  const format = useFormat()
  // копейки показываем, только когда они есть: столбцы не расползаются
  const money = (v: string, c?: string) => format.money(v, c).replace(/,00(?=\D|$)/, '')
  const [shift, setShift] = useState(0)
  const [open, setOpen] = useState<number | null>(null)
  const { month, first } = monthOf(shift)
  const query = usePayroll(month)
  const rows = query.data?.results
  const current = rows?.find((r) => r.driver_id === open)
  const name = first.toLocaleDateString(i18n.language === 'kk' ? 'kk-KZ' : 'ru-RU', { month: 'long', year: 'numeric' }).replace(/\s?г\.$/, '')
  // сумма в валюте ставки; ставки нет - суммы как выданы
  const held = (r: PayrollRow, total: number | null, raw: Money) => {
    const parts = Object.entries(raw)
    if (parts.length === 0) return ''
    if (total !== null && r.currency) return `− ${money(String(total), r.currency)}`
    return parts.map(([c, v]) => `− ${money(String(v), c)}`).join(', ')
  }
  const carry = (r: PayrollRow) => (r.carry_total && r.currency ? { label: t(r.carry_total < 0 ? 'reports.pay.debt' : 'reports.pay.underpaid'), sum: `${r.carry_total < 0 ? '−' : '+'} ${money(String(Math.abs(r.carry_total)), r.currency)}` } : null)
  const toPay = (r: PayrollRow) => (r.to_pay === null || !r.currency
    ? <Badge tone="warning">{t('reports.money.noRate')}</Badge>
    : r.payout ? <span className="inline-flex flex-col items-end gap-1"><b className="whitespace-nowrap font-semibold tabular-nums">{money(String(r.payout.amount), r.currency)}</b><Badge tone="success">{t('reports.pay.paid')}</Badge></span>
    : <b className={`whitespace-nowrap font-semibold tabular-nums ${r.to_pay < 0 ? 'text-red-700 dark:text-red-300' : ''}`}>{money(String(r.to_pay), r.currency)}</b>)
  const issues = (r: PayrollRow) => (r.issues > 0 ? <Badge tone="warning">{t('reports.pay.check', { count: r.issues })}</Badge> : null)
  const work = (r: PayrollRow) => t('reports.pay.work', { trips: r.trips, km: r.km.toLocaleString('ru-RU'), days: r.days })
  const columns: Column<PayrollRow>[] = [
    { key: 'driver', header: t('reports.money.driver'), cell: (r) => <button type="button" className="cursor-pointer text-left font-semibold" onClick={() => { setOpen(r.driver_id) }}>{r.driver_name}</button> },
    { key: 'work', header: t('reports.pay.done'), cell: (r) => <span className="flex flex-col items-start gap-1"><span className="whitespace-nowrap">{work(r)}</span>{issues(r)}</span> },
    { key: 'accrued', header: t('reports.money.accrued'), align: 'right', cell: (r) => <>{r.accrued !== null && r.currency ? money(String(r.accrued), r.currency) : ''}{carry(r) ? <span className="block whitespace-nowrap text-xs text-muted" title={carry(r)?.label}>{t('reports.pay.kind.carry')} {carry(r)?.sum}</span> : null}</> },
    { key: 'advances', header: t('reports.money.advances'), align: 'right', cell: (r) => held(r, r.advances_total, r.advances) },
    { key: 'shortages', header: t('reports.pay.shortages'), align: 'right', cell: (r) => <span className="text-red-700 dark:text-red-300">{held(r, r.shortages_total, r.shortages)}{r.own_total && r.currency ? <span className="block text-ink" title={t('reports.pay.kind.own')}>+ {money(String(r.own_total), r.currency)}</span> : null}</span> },
    { key: 'to_pay', header: t('reports.money.toPay'), align: 'right', cell: toPay },
  ]
  const totals = new Map<string, number>()
  for (const r of rows ?? []) if (!r.payout && r.to_pay !== null && r.currency && r.to_pay > 0) totals.set(r.currency, (totals.get(r.currency) ?? 0) + r.to_pay)
  return (
    <div className="space-y-3" data-testid="payroll">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <IconButton icon={ChevronLeft} label={t('reports.pay.prev')} onClick={() => { setShift(shift - 1) }} />
          <span className="min-w-32 text-center text-sm font-semibold first-letter:uppercase">{name}</span>
          <IconButton icon={ChevronRight} label={t('reports.pay.next')} disabled={shift >= 0} onClick={() => { setShift(shift + 1) }} />
        </div>
        {totals.size > 0 ? <p className="text-sm text-muted">{t('reports.money.toPay')}: <b className="text-ink">{[...totals].map(([c, v]) => money(String(Math.round(v * 100) / 100), c)).join(' · ')}</b></p> : null}
      </div>
      <DataTable
        caption={t('reports.money.payrollTitle')} columns={columns} rows={rows} rowKey={(r) => r.driver_id}
        loading={query.isPending} error={query.isError ? errorMessage(query.error, t) : undefined} onRetry={() => { void query.refetch() }}
        empty={<EmptyState title={t('reports.money.empty')} />} onRowClick={(r) => { setOpen(r.driver_id) }}
        mobileRow={(r) => (
          <button type="button" className="w-full cursor-pointer space-y-1 text-left" onClick={() => { setOpen(r.driver_id) }}>
            <span className="flex items-start justify-between gap-2"><span className="min-w-0 font-semibold">{r.driver_name}</span>{toPay(r)}</span>
            <span className="block text-sm text-muted">{work(r)}</span>
            {carry(r) ? <span className="flex justify-between text-sm"><span className="text-muted">{carry(r)?.label}</span>{carry(r)?.sum}</span> : null}
            {held(r, r.advances_total, r.advances) ? <span className="flex justify-between text-sm"><span className="text-muted">{t('reports.money.advances')}</span>{held(r, r.advances_total, r.advances)}</span> : null}
            {held(r, r.shortages_total, r.shortages) ? <span className="flex justify-between text-sm text-red-700 dark:text-red-300"><span>{t('reports.pay.shortages')}</span>{held(r, r.shortages_total, r.shortages)}</span> : null}
            {issues(r)}
          </button>
        )}
      />
      {current ? <PayrollDialog key={current.driver_id} row={current} month={month} title={name} onClose={() => { setOpen(null) }} /> : null}
    </div>
  )
}
