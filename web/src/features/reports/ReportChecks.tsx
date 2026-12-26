import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { TextField } from '../../shared/ui/TextField'
import { Check, ChevronRight } from '../../shared/ui/icons'
import { CashRemark } from './CashRemark'
import { useFixReport } from './hooks'
import type { CheckOption, Report, ReportCheck } from './types'

/** Замечания, которые офис должен разобрать: сверка с предупреждением и сомнительно прочитанные строки. */
export const remarks = (report: Report): ReportCheck[] => (report.checks ?? []).filter((c) => c.level === 'warning' || c.actionable === true)
const keyOf = (c: ReportCheck, i: number) => c.key ?? `${c.code}:${String(i)}`

/** Замечания по одному экрану: полоса прогресса, список строк, открыта одна - с готовыми ответами и вводом своего значения. */
export function ReportChecks({ report }: { report: Report }) {
  const { t } = useTranslation()
  const fix = useFixReport()
  const [open, setOpen] = useState<string | null>(null)
  const [own, setOwn] = useState('')
  // разницы денег разбираются в таблице «Деньги рейса»
  const inTable = (report.money ?? []).length > 0
  const checks = (report.checks ?? []).filter((c) => !(inTable && c.cash))
  const items = checks.map((c, i) => ({ c, key: keyOf(c, i) })).filter(({ c }) => c.level === 'warning' || c.actionable === true)
  const info = checks.filter((c) => !(c.level === 'warning' || c.actionable === true))
  const editable = report.status === 'submitted'
  if (report.status === 'draft') return null
  if (checks.length === 0 && (report.checks ?? []).length > 0) return null
  if (checks.length === 0) return <Banner kind="info">{t('reports.office.noChecks')}</Banner>
  const firstOpen = items.find(({ c }) => !c.resolved)?.key ?? null
  const active = open ?? firstOpen
  const run = (c: ReportCheck, key: string, body: { set?: CheckOption['set']; delete_line?: number; delete_move?: number }) => {
    fix.mutate({ id: report.id, ...body, resolve: c.key ?? key }, { onSuccess: () => { setOpen(null); setOwn('') } })
  }
  const ownFix = (c: ReportCheck, key: string) => {
    if (!c.edit || own.trim() === '') return
    run(c, key, { set: { ...c.edit, value: own.trim() } })
  }
  const done = items.filter(({ c }) => c.resolved).length
  return (
    <div className="space-y-2" data-testid="report-checks">
      {items.length > 0 ? (
        <>
          <div className="flex gap-1" role="progressbar" aria-valuemin={0} aria-valuemax={items.length} aria-valuenow={done} aria-label={t('reports.fix.progress', { done, total: items.length })}>
            {items.map(({ c, key }) => <span key={key} className={`h-1.5 flex-1 rounded-full ${c.resolved ? 'bg-emerald-500' : key === active ? 'bg-brand-600' : 'bg-line'}`} />)}
          </div>
          <p className="text-xs text-muted">{t('reports.fix.progress', { done, total: items.length })}</p>
          {fix.isError ? <Banner kind="error">{errorMessage(fix.error, t)}</Banner> : null}
          <ul className="space-y-1.5">
            {items.map(({ c, key }, n) => {
              const isOpen = key === active && editable
              const title = c.title ?? c.message
              if (!isOpen) {
                return (
                  <li key={key}>
                    <button type="button" disabled={!editable} onClick={() => { setOpen(key); setOwn('') }} data-testid="report-remark"
                      className={`flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-card border px-3 py-1.5 text-left text-sm ${c.resolved ? 'border-line bg-surface-2 text-muted' : 'border-line bg-surface'}`}>
                      <span className={`flex size-5 shrink-0 items-center justify-center rounded-full text-xs ${c.resolved ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900'}`}>{c.resolved ? <Check size={12} aria-hidden /> : n + 1}</span>
                      <span className="min-w-0 flex-1 truncate"><b className="font-semibold">{title}</b>{c.title ? <span className="text-muted"> · {c.message}</span> : null}</span>
                      {c.resolved ? null : <ChevronRight size={14} aria-hidden className="shrink-0 text-muted" />}
                    </button>
                  </li>
                )
              }
              const options = c.options ?? []
              // у валюты среди вариантов уже есть нынешняя
              const hasAsIs = c.code === 'currency' || options.some((o) => o.set === undefined && o.delete_line === undefined && o.delete_move === undefined)
              return (
                <li key={key} className="space-y-2 rounded-card border-2 border-brand-600 bg-brand-50/40 p-3 dark:bg-brand-950/30" data-testid="report-remark-open">
                  <p className="text-base font-semibold">{n + 1}. {title}</p>
                  {c.cash && c.resolved ? null : <p className="text-sm">{c.message}</p>}
                  {c.cash ? <CashRemark key={`${c.cash.diff}:${String(c.cash.received)}:${String(c.cash.remaining)}:${String(c.cash.entries.length)}`} gap={c.cash} checkKey={c.key} busy={fix.isPending} onFix={(body) => { fix.mutate({ id: report.id, ...body }, { onSuccess: () => { setOpen(null) } }) }} /> : <div className="grid gap-2 sm:grid-cols-2">
                    {options.map((o) => (
                      <Button key={o.label} disabled={fix.isPending} onClick={() => { run(c, key, { set: o.set, delete_line: o.delete_line, delete_move: o.delete_move }) }}>{o.label}</Button>
                    ))}
                    {hasAsIs ? null : <Button disabled={fix.isPending} onClick={() => { run(c, key, {}) }}>{t('reports.fix.asIs')}</Button>}
                  </div>}
                  {c.edit ? (
                    <div className="flex items-end gap-2">
                      <div className="flex-1"><TextField label={t('reports.fix.own')} inputMode="decimal" value={own} onChange={(e) => { setOwn(e.target.value) }} /></div>
                      <Button variant="primary" icon={Check} aria-label={t('reports.fix.save')} title={t('reports.fix.save')} disabled={fix.isPending || own.trim() === ''} onClick={() => { ownFix(c, key) }} />
                    </div>
                  ) : null}
                </li>
              )
            })}
          </ul>
        </>
      ) : null}
      {info.length > 0 ? (
        <details className="rounded-card border border-line p-2 text-sm">
          <summary className="cursor-pointer font-medium">{t('reports.office.notes', { count: info.length })}</summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted">{info.map((c, i) => <li key={`${c.code}-${String(i)}`}>{c.message}</li>)}</ul>
        </details>
      ) : null}
    </div>
  )
}
