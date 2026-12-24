import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { useSession } from '../../shared/auth/useSession'
import { useFormat } from '../../shared/format/useFormat'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Checkbox } from '../../shared/ui/Checkbox'
import { Dialog } from '../../shared/ui/Dialog'
import { ArrowRight } from '../../shared/ui/icons'
import { useCurrencyDoubts, useFixCurrency } from './hooks'
import type { CurrencyDoubt } from './types'

/** Принятые отчёты, где валюта строк под вопросом: полоса над списком и окно. Пока офис не решит, ничего не меняется. */
export function CurrencyFix({ onOpen }: { onOpen: (report: number) => void }) {
  const { t } = useTranslation()
  const { session } = useSession()
  const has = (p: string) => Boolean(session?.permissions.includes(p))
  const allowed = has('ocr.update') && (!session?.modules.includes('finance') || has('finance.create'))
  const query = useCurrencyDoubts(allowed)
  const [open, setOpen] = useState(false)
  const rows = query.data?.results ?? []
  if (!allowed || (rows.length === 0 && !open)) return null
  return (
    <>
      {rows.length > 0 ? (
        <Banner kind="warning">
          <span className="mr-2">{t('reports.currencyFix.banner', { count: rows.length })}</span>
          <button type="button" className="cursor-pointer font-semibold underline" onClick={() => { setOpen(true) }}>{t('reports.currencyFix.open')}</button>
        </Banner>
      ) : null}
      {open ? <CurrencyDialog rows={rows} onOpen={(id) => { setOpen(false); onOpen(id) }} onClose={() => { setOpen(false) }} /> : null}
    </>
  )
}

function CurrencyDialog({ rows, onOpen, onClose }: { rows: CurrencyDoubt[]; onOpen: (report: number) => void; onClose: () => void }) {
  const { t } = useTranslation()
  const { date, money } = useFormat()
  const fix = useFixCurrency()
  const [off, setOff] = useState<Set<number>>(new Set())
  const [chosen, setChosen] = useState<Record<number, string>>({})
  const picked = rows.filter((r) => !off.has(r.line))
  const target = (r: CurrencyDoubt) => chosen[r.line] ?? r.options[0] ?? r.currency
  const toggle = (line: number) => { setOff((s) => { const n = new Set(s); if (n.has(line)) n.delete(line); else n.add(line); return n }) }
  const send = (keep: boolean) => {
    fix.mutate(picked.map((r) => ({ line: r.line, currency: keep ? r.currency : target(r) })), {
      onSuccess: (res) => { if (picked.length === rows.length && res.errors.length === 0 && res.returned.length === 0) onClose() },
    })
  }
  const result = fix.data
  return (
    <Dialog open fullOnMobile width="max-w-3xl" title={t('reports.currencyFix.title')} onClose={onClose} busy={fix.isPending}
      footer={rows.length > 0 ? (
        <>
          <Button disabled={fix.isPending || picked.length === 0} onClick={() => { send(true) }}>{t('reports.fix.asIs')}</Button>
          <Button variant="primary" disabled={fix.isPending || picked.length === 0} onClick={() => { send(false) }}>{t('reports.currencyFix.apply', { count: picked.length })}</Button>
        </>
      ) : undefined}
    >
      <div className="space-y-3">
        {rows.length > 0 ? <p className="text-sm text-muted">{t('reports.currencyFix.hint')}</p> : null}
        {fix.isError ? <Banner kind="error">{errorMessage(fix.error, t)}</Banner> : null}
        {result?.errors.map((e) => <Banner key={e.trip_number} kind="error">{e.trip_number}: {e.detail}</Banner>)}
        {result && result.returned.length > 0 ? <Banner kind="info">{t('reports.currencyFix.returned', { numbers: result.returned.join(', ') })}</Banner> : null}
        <ul className="divide-y divide-line rounded-card border border-line">
          {rows.map((r) => (
            <li key={r.line} data-testid="currency-row" className="flex items-start gap-3 p-3">
              <Checkbox hideLabel label={`${r.trip_number} ${r.title}`} checked={!off.has(r.line)} onChange={() => { toggle(r.line) }} />
              <div className="flex min-w-0 flex-1 flex-wrap items-start justify-between gap-x-3 gap-y-1">
                <div className="min-w-0">
                  <p className="text-sm font-medium">{r.title}</p>
                  <p className="text-xs text-muted">
                    <button type="button" className="cursor-pointer text-brand-700 hover:underline dark:text-brand-300" onClick={() => { onOpen(r.report) }}>{r.trip_number}</button>
                    {[' ', r.driver_name, date(r.date)].filter(Boolean).join(' · ')}
                  </p>
                  <p className="text-xs text-muted">{r.reason}</p>
                </div>
                <div className="flex items-center gap-1.5 whitespace-nowrap text-sm tabular-nums">
                  <span className="text-muted">{money(r.amount)} {r.currency}</span>
                  <ArrowRight className="size-3.5 text-muted" aria-hidden="true" />
                  {r.options.length > 1 ? (
                    <select aria-label={t('reports.lines.currency')} className="h-8 rounded-control border border-line bg-surface px-1 font-semibold" value={target(r)} onChange={(e) => { setChosen({ ...chosen, [r.line]: e.target.value }) }}>
                      {r.options.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                  ) : <b className="font-semibold">{target(r)}</b>}
                </div>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </Dialog>
  )
}
