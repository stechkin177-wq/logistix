import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Checkbox } from '../../shared/ui/Checkbox'
import { Dialog } from '../../shared/ui/Dialog'
import { Spinner } from '../../shared/ui/Spinner'
import { pushToast } from '../../shared/ui/toast'
import { useExpenseLines, useTransferExpenses } from './hooks'
import type { ExpenseLine, OcrDocument } from './types'

/** Перенос проверенного листа в расходы рейса: офис видит строки, правит категорию и сумму и подтверждает. */
export function TransferDialog({ doc, onClose }: { doc: OcrDocument; onClose: () => void }) {
  const { t } = useTranslation()
  const lines = useExpenseLines(doc.id)
  const transfer = useTransferExpenses()
  const [off, setOff] = useState<Set<string>>(new Set())
  const [edits, setEdits] = useState<Record<string, Partial<ExpenseLine>>>({})
  const data = lines.data
  const merged = (data?.lines ?? []).map((l) => ({ ...l, ...edits[l.key] }))
  const picked = merged.filter((l) => !off.has(l.key))
  const patch = (key: string, p: Partial<ExpenseLine>) => { setEdits((e) => ({ ...e, [key]: { ...e[key], ...p } })) }
  const toggle = (key: string) => { setOff((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n }) }
  const submit = () => {
    transfer.mutate({ id: doc.id, lines: picked }, { onSuccess: (r) => { pushToast('success', t('ocr.transfer.done', { count: r.created.length })); onClose() } })
  }
  return (
    <Dialog
      open
      title={t('ocr.transfer.title')}
      onClose={onClose}
      busy={transfer.isPending}
      width="max-w-3xl"
      footer={<><Button onClick={onClose} disabled={transfer.isPending}>{t('common.cancel')}</Button><Button variant="primary" disabled={transfer.isPending || picked.length === 0} onClick={submit}>{t('ocr.transfer.confirm', { count: picked.length })}</Button></>}
    >
      <div className="space-y-2">
        <p className="text-sm text-muted">{data?.trip ? t('ocr.transfer.toTrip', { number: data.trip.number }) : t('ocr.transfer.noTrip')}</p>
        {lines.isPending ? <Spinner /> : null}
        {lines.isError ? <Banner kind="error">{errorMessage(lines.error, t)}</Banner> : null}
        {data && data.lines.length === 0 ? <p className="py-4 text-center text-sm text-muted">{t('ocr.transfer.empty')}</p> : null}
        <ul>
          {merged.map((l) => (
            <li key={l.key} className="grid gap-2 border-t border-line py-2 sm:grid-cols-[auto_minmax(0,1fr)_11rem_8rem_auto] sm:items-center" data-testid="transfer-line">
              <Checkbox label="" aria-label={l.title} checked={!off.has(l.key)} onChange={() => { toggle(l.key) }} />
              <input aria-label={t('ocr.transfer.titleField')} className="h-8 w-full rounded-control border border-line bg-surface px-2 text-sm" value={l.title} maxLength={200} onChange={(e) => { patch(l.key, { title: e.target.value }) }} />
              <select aria-label={t('ocr.transfer.category')} className="h-8 rounded-control border border-line bg-surface px-1 text-sm" value={l.category} onChange={(e) => { patch(l.key, { category: e.target.value }) }}>
                {data?.categories.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
              </select>
              <input aria-label={t('ocr.transfer.amount')} inputMode="decimal" className="h-8 w-full rounded-control border border-line bg-surface px-2 text-right text-sm" value={l.amount} onChange={(e) => { patch(l.key, { amount: e.target.value }) }} />
              <span className="flex items-center gap-1 text-xs text-muted">
                <select aria-label={t('ocr.transfer.currency')} className={`h-8 rounded-control border bg-surface px-1 text-sm text-ink ${l.currency_by === 'unknown' ? 'border-amber-400' : 'border-line'}`} title={l.currency_by === 'unknown' ? t('ocr.transfer.currencyUnknown') : undefined} value={l.currency} onChange={(e) => { patch(l.key, { currency: e.target.value }) }}>
                  {[...new Set([l.currency, ...(data?.currencies ?? [])])].map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                {l.date}
              </span>
            </li>
          ))}
        </ul>
        {transfer.isError ? <Banner kind="error">{errorMessage(transfer.error, t)}</Banner> : null}
      </div>
    </Dialog>
  )
}
