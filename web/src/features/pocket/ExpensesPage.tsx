import { localDate } from '../../shared/format/today'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { useFormat } from '../../shared/format/useFormat'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Card } from '../../shared/ui/Card'
import { Dialog } from '../../shared/ui/Dialog'
import { EmptyState } from '../../shared/ui/EmptyState'
import { Select } from '../../shared/ui/Select'
import { Spinner } from '../../shared/ui/Spinner'
import { TextField } from '../../shared/ui/TextField'
import { Camera, Plus, Trash2, Wallet } from '../../shared/ui/icons'
import { DOCUMENT_ACCEPT, prepareErrorKey, prepareUpload } from '../ocr/image'
import { MonthSwitch } from './MonthSwitch'
import { OtherCurrencies } from './OtherCurrencies'
import { useCreateExpense, useDeleteExpense, useExpenses, usePocketMeta, useUploadReceipt } from './hooks'
import { currentMonth, usePocket } from './usePocket'
import type { ReceiptResult } from './types'
import { IconButton } from '../../shared/ui/IconButton'

const today = () => localDate()

/** Новый расход. receipt - прочитанный чек: человек сверяет сумму с бумагой, только потом расход создаётся. */
function ExpenseDialog({ onClose, receipt }: { onClose: () => void; receipt?: ReceiptResult }) {
  const { t } = useTranslation()
  const meta = usePocketMeta()
  const create = useCreateExpense()
  const [form, setForm] = useState({ category: 'FUEL', amount: receipt?.fields.amount ?? '', currency: receipt?.currency ?? '', liters: receipt?.fields.liters ?? '', title: '', date: receipt?.fields.date ?? today(), trip: '' })
  const currency = form.currency || (meta.data?.base_currency ?? '')
  const fuel = receipt !== undefined && form.category === 'FUEL'
  const ok = Number(form.amount.replace(',', '.').replace(/\s/g, '')) > 0
  const submit = () => {
    create.mutate({ category: form.category, amount: form.amount, currency: currency || undefined, receipt: receipt?.document, liters: fuel && form.liters.trim() ? form.liters : undefined, title: form.title.trim() || undefined, date: form.date, trip: form.trip ? Number(form.trip) : null }, { onSuccess: onClose })
  }
  return (
    <Dialog
      open
      title={t(receipt ? 'pocket.expenses.check' : 'pocket.expenses.add')}
      onClose={onClose}
      busy={create.isPending}
      footer={<><Button onClick={onClose} disabled={create.isPending}>{t('common.cancel')}</Button><Button variant="primary" disabled={!ok || create.isPending} onClick={submit}>{create.isPending ? t('common.saving') : t('common.save')}</Button></>}
    >
      <div className="space-y-2">
        {receipt ? <Banner kind={receipt.fields.amount ? 'info' : 'warning'}>{t(receipt.fields.amount ? 'pocket.expenses.checkHint' : 'pocket.expenses.notRead')}</Banner> : null}
        {receipt?.same_exists ? <Banner kind="warning">{t('pocket.expenses.same')}</Banner> : null}
        <Select label={t('pocket.expenses.category')} value={form.category} options={(meta.data?.categories ?? []).map((c) => ({ value: c.code, label: c.name }))} onChange={(v) => { setForm({ ...form, category: v }) }} />
        <div className="grid grid-cols-[1fr_6rem] gap-2">
          <TextField label={t('pocket.expenses.amount')} inputMode="decimal" required data-autofocus value={form.amount} onChange={(e) => { setForm({ ...form, amount: e.target.value }) }} />
          <Select label={t('reports.lines.currency')} value={currency} options={(meta.data?.currencies ?? []).map((c) => ({ value: c, label: c }))} onChange={(v) => { setForm({ ...form, currency: v }) }} />
        </div>
        {fuel ? <TextField label={t('pocket.expenses.liters')} inputMode="decimal" value={form.liters} onChange={(e) => { setForm({ ...form, liters: e.target.value }) }} /> : null}
        <TextField label={t('pocket.expenses.date')} type="date" value={form.date} onChange={(e) => { setForm({ ...form, date: e.target.value }) }} />
        <TextField label={t('pocket.expenses.titleField')} value={form.title} maxLength={200} onChange={(e) => { setForm({ ...form, title: e.target.value }) }} />
        {(meta.data?.trips.length ?? 0) > 0 ? <Select label={t('pocket.expenses.trip')} value={form.trip} placeholder={t('pocket.expenses.noTrip')} options={(meta.data?.trips ?? []).map((tr) => ({ value: String(tr.id), label: tr.number }))} onChange={(v) => { setForm({ ...form, trip: v }) }} /> : null}
        {create.isError ? <Banner kind="error">{errorMessage(create.error, t)}</Banner> : null}
      </div>
    </Dialog>
  )
}

/** «Расходы»: чек фотографией (сумма и литры находятся сами) или вручную; итог месяца и доли категорий. */
export function ExpensesPage() {
  const { t } = useTranslation()
  const { money, date } = useFormat()
  const pocket = usePocket()
  const [month, setMonth] = useState(currentMonth())
  const list = useExpenses(month)
  const remove = useDeleteExpense()
  const upload = useUploadReceipt()
  const input = useRef<HTMLInputElement>(null)
  const [adding, setAdding] = useState<{ receipt?: ReceiptResult } | null>(null)
  const [error, setError] = useState<string>()
  const onFile = async (file: File | undefined) => {
    if (!file) return
    setError(undefined)
    try {
      const { blob, name } = await prepareUpload(file)
      setAdding({ receipt: await upload.mutateAsync({ file: blob, name }) })
    } catch (e) {
      const key = prepareErrorKey(e)
      setError(key ? t(key) : errorMessage(e, t))
    } finally {
      if (input.current) input.current.value = ''
    }
  }
  const data = list.data
  return (
    <div className="space-y-3">
      <h1 className="text-lg font-semibold">{t('driver.tabs.expenses')}</h1>
      <div className="flex gap-2">
        {pocket.receipts ? (
          <>
            <input ref={input} type="file" accept={DOCUMENT_ACCEPT} className="sr-only" data-testid="receipt-file" aria-label={t('pocket.expenses.receipt')} onChange={(e) => { void onFile(e.target.files?.[0]) }} />
            <Button variant="primary" icon={Camera} className="h-12! flex-1" disabled={upload.isPending} onClick={() => { input.current?.click() }}>{upload.isPending ? t('driver.report.reading') : t('pocket.expenses.receipt')}</Button>
          </>
        ) : null}
        <Button icon={Plus} className="h-12! flex-1" onClick={() => { setAdding({}) }}>{t('pocket.expenses.manual')}</Button>
      </div>
      {error ? <Banner kind="error">{error}</Banner> : null}
      <MonthSwitch month={month} onChange={setMonth} />
      {list.isPending ? <Spinner /> : null}
      {list.isError ? <Banner kind="error">{errorMessage(list.error, t)}</Banner> : null}
      {data ? (
        <Card className="space-y-1 p-3">
          <p className="text-xs text-muted">{t('pocket.expenses.total')}</p>
          <p className="text-2xl font-extrabold" data-testid="expenses-total">{money(data.total, data.currency)}</p>
          <OtherCurrencies rows={data.other} />
          {data.shares.length > 0 ? <p className="text-xs text-muted">{data.shares.slice(0, 3).map((s) => `${s.category} ${String(s.percent)}%`).join(' · ')}</p> : null}
        </Card>
      ) : null}
      {data?.results.length === 0 ? <EmptyState icon={Wallet} title={t('pocket.expenses.empty')} hint={t('pocket.expenses.emptyHint')} /> : null}
      {data && data.results.length > 0 ? (
        <Card className="divide-y divide-line px-3">
          {data.results.map((e) => (
            <div key={e.id} className="flex items-center justify-between gap-2 py-2" data-testid="expense-row">
              <span className="min-w-0 text-sm"><span className="block truncate">{e.title}</span><span className="block truncate text-xs text-muted">{date(e.expense_date)} · {e.category}{e.trip_number ? ` · ${e.trip_number}` : ''}</span></span>
              <span className="flex shrink-0 items-center gap-1"><b className="text-sm">{money(e.amount, e.currency)}</b><IconButton icon={Trash2} tone="danger" label={t('common.delete')} onClick={() => { remove.mutate(e.id) }} disabled={remove.isPending} /></span>
            </div>
          ))}
        </Card>
      ) : null}
      {remove.isError ? <Banner kind="error">{errorMessage(remove.error, t)}</Banner> : null}
      {adding ? <ExpenseDialog receipt={adding.receipt} onClose={() => { setAdding(null) }} /> : null}
    </div>
  )
}
