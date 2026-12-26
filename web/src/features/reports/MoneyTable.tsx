import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { digits, sum, toNumber } from '../../shared/format/sum'
import { useFormat } from '../../shared/format/useFormat'
import type { Leave } from './api'
import { CashRemark } from './CashRemark'
import { useReportSettings } from './hooks'
import type { FixBody, MoneyRow, Report } from './types'

const TONE: Record<MoneyRow['state'], string> = {
  ok: 'text-emerald-700 dark:text-emerald-300', debt: 'text-brand-700 dark:text-brand-300', lack: 'text-red-700 dark:text-red-300',
  excess: 'text-red-700 dark:text-red-300', ask_received: 'text-amber-800 dark:text-amber-300', ask_remaining: 'text-amber-800 dark:text-amber-300',
}
const COLUMNS = ['carry', 'cash', 'transfer', 'exchange', 'spent', 'expected', 'remaining'] as const
const zero = (v: string | null) => v === null || Math.abs(Number(v)) < 0.005
/** По записям отчёта, без решений офиса: они показаны отдельной строкой. */
const due = (r: MoneyRow) => Number(r.expected) - Number(r.adjust)
const canon = (v: number) => String(Math.round(v * 100) / 100)

/** Сколько остатка уходит в следующий рейс, остальное - в кассу. По умолчанию всё едет дальше. */
export type CarryDraft = Record<string, string>
export function leaveOf(rows: MoneyRow[], carry: CarryDraft): Leave | null {
  const out: Leave = {}
  for (const r of rows) {
    const total = Number(r.remaining ?? 0)
    const typed = carry[r.currency]
    if (typed === undefined || total <= 0) continue
    const next = toNumber(typed)
    if (next === null || next < 0 || next > total) return null
    out[r.currency] = { carry: canon(next), desk: canon(total - next) }
  }
  return out
}

function LeaveInputs({ row, carry, onCarry }: { row: MoneyRow; carry?: string; onCarry: (v: string) => void }) {
  const { t } = useTranslation()
  const total = Number(row.remaining ?? 0)
  const next = carry ?? canon(total)
  // своё поле у «кассы»: пока печатают, другое поле не переписывает набранное
  const [desk, setDesk] = useState<string | null>(null)
  const rest = toNumber(next)
  const bad = rest === null || rest < 0 || rest > total
  const field = (label: string, value: string, onChange: (v: string) => void, onBlur?: () => void) => (
    <label className="flex items-center justify-between gap-2 text-sm text-muted">
      {label}
      <input inputMode="decimal" aria-label={`${label}, ${row.currency}`} aria-invalid={bad} value={value} onBlur={onBlur} onChange={(e) => { onChange(e.target.value.replace(/[^\d.,\s]/g, '')) }}
        className="h-9 w-28 rounded-control border border-line bg-surface px-2.5 text-right text-sm text-ink outline-brand-500 aria-[invalid=true]:border-red-500" />
    </label>
  )
  return (
    <div className="flex flex-col gap-1.5 @2xl:flex-row @2xl:gap-4">
      {field(t('reports.trip.nextTrip'), next.replace('.', ','), (v) => { setDesk(null); onCarry(v) })}
      {field(t('reports.trip.desk'), desk ?? (rest === null ? '' : canon(total - rest).replace('.', ',')), (v) => { setDesk(v); onCarry(canon(total - (toNumber(v) ?? 0))) }, () => { setDesk(null) })}
    </div>
  )
}

/** «Деньги рейса»: по строке на валюту. Широко - таблица, узко (телефон, окно рядом с фото) - карточки. */
export function MoneyTable({ report, carry, onCarry, busy, onFix }: { report: Report; carry: CarryDraft; onCarry: (c: CarryDraft) => void; busy: boolean; onFix: (body: FixBody) => void }) {
  const { t } = useTranslation()
  // принятый долг закрыл разницу, но офис должен видеть именно его, а не «Сошлось»
  const rows = (report.money ?? []).map((r) => (r.state === 'ok' && !zero(r.own ?? null) ? { ...r, state: 'debt' as const, diff: r.own ?? '0' } : r))
  if (rows.length === 0) return null
  const editable = report.status === 'submitted'
  const state = (r: MoneyRow) => (r.state === 'lack' || r.state === 'excess' || r.state === 'debt' ? t(`reports.trip.state.${r.state}`, { sum: sum(Math.abs(Number(r.diff)), r.currency) }) : t(`reports.trip.state.${r.state}`))
  const gapOf = (r: MoneyRow) => (report.checks ?? []).find((c) => c.cash?.currency === r.currency)
  const cell = (r: MoneyRow, key: (typeof COLUMNS)[number]) => {
    const value = r[key]
    if (key === 'remaining') return value === null ? '?' : sum(value, r.currency)
    if (key === 'expected') return sum(due(r), r.currency)
    return key === 'spent' || !zero(value) ? sum(value, r.currency) : '–'
  }
  const decided = (r: MoneyRow) => (report.cash_entries ?? []).filter((e) => e.currency === r.currency && !['carry', 'desk', 'own'].includes(e.kind))
  const received = (r: MoneyRow) => Number(r.carry) + Number(r.cash ?? 0) + Number(r.transfer) + Number(r.exchange)
  const footer = (r: MoneyRow) => {
    const check = gapOf(r)
    const open = r.state !== 'ok' && r.state !== 'debt'
    return (
      <div className="space-y-2">
        <div className="flex flex-col gap-2 @2xl:min-h-9 @2xl:flex-row @2xl:items-center @2xl:justify-between">
          <span className={`hidden text-sm font-semibold @2xl:block ${TONE[r.state]}`}>{state(r)}</span>
          {r.state === 'debt' ? <span className="text-sm text-muted">{t('reports.trip.debtHint')}</span> : null}
          {zero(r.issued ?? null) ? null : <span className="hidden text-sm text-muted @2xl:block">{t('reports.trip.cashIssued', { sum: sum(r.issued, r.currency) })}</span>}
          {editable && !zero(r.remaining) ? <LeaveInputs key={r.remaining} row={r} carry={carry[r.currency]} onCarry={(v) => { onCarry({ ...carry, [r.currency]: v }) }} /> : null}
          {!editable ? decided(r).map((e) => <span key={e.id} className="text-sm text-muted">{e.text}</span>) : null}
          {!editable && (r.next_trip !== null || r.desk !== null) ? (
            <span className="text-sm text-muted">{[r.next_trip === null ? '' : `${t('reports.trip.nextTrip')} ${sum(r.next_trip, r.currency)}`, r.desk === null ? '' : `${t('reports.trip.desk')} ${sum(r.desk, r.currency)}`].filter(Boolean).join(' · ')}</span>
          ) : null}
        </div>
        {editable && check?.cash && (open || check.cash.entries.length > 0) ? (
          <div className={open ? 'space-y-2 rounded-card border border-brand-600 bg-brand-50/40 p-3 text-left dark:bg-brand-950/30' : 'text-left'}>
            {open ? <p className="text-sm">{check.message}</p> : null}
            <CashRemark key={`${check.cash.diff}:${String(check.cash.received)}:${String(check.cash.remaining)}:${String(check.cash.entries.length)}`} gap={check.cash} checkKey={check.key} settled={!open} busy={busy} onFix={onFix} />
          </div>
        ) : null}
      </div>
    )
  }
  return (
    <section className="@container" data-testid="money-table" aria-label={t('reports.trip.title')}>
      <h3 className="text-sm font-semibold">{t('reports.trip.title')}</h3>
      {(report.lines ?? []).some((l) => l.source === 'perdiem') ? <p className="text-xs text-muted">{t('reports.trip.perDiemIn')}</p> : null}
      <table className="mt-2 hidden w-full text-right text-sm tabular-nums @2xl:table">
        <thead><tr className="border-b border-line text-xs text-muted">{COLUMNS.map((c) => <th key={c} className="px-1.5 py-2 text-right font-medium">{t(`reports.trip.${c}`)}</th>)}</tr></thead>
        {rows.map((r) => (
          <tbody key={r.currency} data-testid={`money-${r.currency}`} className="border-b border-line">
            <tr>{COLUMNS.map((c) => <td key={c} className={`whitespace-nowrap px-1.5 pt-3 ${c === 'expected' || c === 'remaining' ? 'font-semibold' : ''}`}>{cell(r, c)}</td>)}</tr>
            <tr><td colSpan={COLUMNS.length} className="px-1.5 pb-3 pt-1.5">{footer(r)}</td></tr>
          </tbody>
        ))}
      </table>
      <div className="mt-2 space-y-2 @2xl:hidden">
        {rows.map((r) => (
          <div key={r.currency} data-testid={`money-card-${r.currency}`} className="space-y-2 rounded-card border border-line p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-2">
              <b className="font-semibold">{t('reports.trip.leftNow', { sum: r.remaining === null ? '?' : sum(r.remaining, r.currency) })}</b>
              <span className={`text-sm font-semibold ${TONE[r.state]}`}>{state(r)}</span>
            </div>
            <p className="text-sm text-muted">
              {t('reports.trip.formula', { got: sum(received(r), r.currency), spent: sum(r.spent, r.currency), due: sum(due(r), r.currency) })}
              {zero(r.carry) ? '' : ` ${t('reports.trip.withCarry', { sum: digits(r.carry) })}`}
              {zero(r.issued ?? null) ? '' : ` ${t('reports.trip.withIssued', { sum: digits(r.issued) })}`}
            </p>
            {footer(r)}
          </div>
        ))}
      </div>
    </section>
  )
}

/** Зарплата за рейс строками, как в расчётном листе: начислено, долг водителю, недостача, авансы, к выдаче. */
export function PayBlock({ report }: { report: Report }) {
  const { t } = useTranslation()
  const { date } = useFormat()
  const pay = report.salary
  const advances = report.advances ?? []
  if (!pay || (pay.amount === null && pay.debts.length === 0 && pay.shortages.length === 0 && advances.length === 0)) return null
  const row = (key: string, label: string, value: string, hint = '') => (
    <div key={key} className="flex justify-between gap-3"><dt className="min-w-0">{label}{hint ? <span className="text-muted"> · {hint}</span> : null}</dt><dd className="shrink-0 whitespace-nowrap tabular-nums">{value}</dd></div>
  )
  return (
    <section className="rounded-card bg-surface-2 px-4 py-3 text-sm" data-testid="report-pay" aria-label={t('reports.trip.salary')}>
      <dl className="space-y-1.5">
        {row('salary', t('reports.trip.salary'), pay.amount !== null && pay.currency ? sum(pay.amount, pay.currency) : t('reports.trip.noRate'), pay.amount !== null ? t('reports.pay.tripWork', { km: digits(pay.km ?? 0), days: pay.days ?? 0 }) : '')}
        {pay.debts.map((x) => row(`debt-${x.currency}`, t('reports.trip.debt'), `+ ${sum(x.amount, x.currency)}`))}
        {pay.shortages.map((x) => row(`lack-${x.currency}`, t('reports.trip.shortage'), `− ${sum(x.amount, x.currency)}`))}
        {advances.map((a) => row(`advance-${String(a.id)}`, t('reports.pay.kind.advance'), `− ${sum(a.amount, a.currency)}`, [date(a.given_on), a.note].filter(Boolean).join(', ')))}
        {pay.to_pay !== null && pay.currency ? (
          <div className="flex justify-between gap-3 border-t border-line pt-1.5 text-base font-semibold"><dt>{t('reports.trip.toPay')}</dt><dd className={`whitespace-nowrap tabular-nums ${pay.to_pay < 0 ? 'text-red-700 dark:text-red-300' : ''}`}>{sum(pay.to_pay, pay.currency)}</dd></div>
        ) : null}
      </dl>
      {(pay.issues ?? []).map((x) => <p key={x} className="mt-1.5 text-xs text-amber-800 dark:text-amber-300">{t(`reports.pay.issue.${x}`)}</p>)}
      <p className="mt-1.5 text-xs text-muted">{t('reports.trip.hidden')}</p>
    </section>
  )
}

/** Дни в странах: по ним считаются командировочные. Правка сразу пересчитывает деньги рейса. */
export function DaysBlock({ report, busy, onFix }: { report: Report; busy: boolean; onFix: (body: FixBody) => void }) {
  const { t, i18n } = useTranslation()
  const [draft, setDraft] = useState<Record<string, string>>({})
  const settings = useReportSettings()
  const days = report.days ?? {}
  if (report.status !== 'submitted' && Object.keys(days).length === 0) return null
  const known = settings.data?.countries ?? []
  const names = new Intl.DisplayNames([i18n.language, 'ru'], { type: 'region' })
  const name = (code: string) => known.find((c) => c.code === code)?.name ?? names.of(code) ?? code
  const codes = [...new Set([...known.map((c) => c.code), ...Object.keys(days)])]
  const text = codes.filter((c) => days[c]).map((c) => `${name(c)} ${String(days[c])}`).join(', ')
  const asked = (report.checks ?? []).some((c) => c.key === 'days' && !c.resolved)
  return (
    <details key={String(asked)} open={asked} className="rounded-card border border-line p-2" data-testid="report-days">
      <summary className="cursor-pointer text-sm"><b className="font-semibold">{t('driver.money.days')}</b>{text ? <span className="text-muted"> · {text}</span> : null}</summary>
      <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-5">
        {codes.map((c) => (
          <label key={c} className="block text-xs text-muted">{name(c)}
            <input inputMode="numeric" aria-label={name(c)} disabled={busy || report.status !== 'submitted'} value={draft[c] ?? String(days[c] ?? '')} placeholder="0" onChange={(e) => { setDraft({ ...draft, [c]: e.target.value.replace(/\D/g, '').slice(0, 3) }) }}
              onBlur={() => { if (draft[c] !== undefined && Number(draft[c] || 0) !== (days[c] ?? 0)) onFix({ set: { target: 'days', key: c, value: draft[c] || '0' } }); setDraft({}) }}
              className="mt-0.5 h-9 w-full rounded-control border border-line bg-surface px-2.5 text-sm text-ink outline-brand-500" />
          </label>
        ))}
      </div>
    </details>
  )
}
