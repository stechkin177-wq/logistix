import { NotSet } from '../../../shared/ui/NotSet'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../../shared/api/errors'
import { useSession } from '../../../shared/auth/useSession'
import { serverErrors, NO_ERRORS, type FormErrors } from '../../../shared/forms/serverErrors'
import { useFocusInvalid } from '../../../shared/forms/useFocusInvalid'
import { useFormat } from '../../../shared/format/useFormat'
import { toInputDateTime } from '../../../shared/format/datetime'
import { Badge } from '../../../shared/ui/Badge'
import { Banner } from '../../../shared/ui/Banner'
import { Button } from '../../../shared/ui/Button'
import { ConfirmDialog } from '../../../shared/ui/ConfirmDialog'
import { DataTable, type Column } from '../../../shared/ui/DataTable'
import { DateInput } from '../../../shared/ui/DateInput'
import { DateTime } from '../../../shared/ui/DateTime'
import { Dialog } from '../../../shared/ui/Dialog'
import { EmptyState } from '../../../shared/ui/EmptyState'
import { FormBanner } from '../../../shared/ui/FormBanner'
import { Money } from '../../../shared/ui/Money'
import { TextArea, TextField } from '../../../shared/ui/TextField'
import { selectableValues, useHandbookValues } from '../../../shared/handbooks/useHandbook'
import type { HandbookValue } from '../../../shared/api/types'
import { WriteButton } from '../../../shared/ui/WriteButton'
import { Select } from '../../../shared/ui/Select'
import { useCurrencies, useDeleteOrderLine, useOrderLines, useSaveOrderLine, useServiceTemplates, useTripsOfOrder } from '../hooks'
import { OrderFinanceBlock } from '../../finance/OrderFinanceBlock'
import { useFinanceEngine } from '../../finance/ledgerHooks'
import { OrderInvoicesBlock } from './OrderInvoicesBlock'
import type { Order, OrderLine } from '../types'
import { Plus } from '../../../shared/ui/icons'
import { DeleteButton, EditButton } from '../../../shared/ui/IconButton'

const MONEY_RE = /^\d{1,12}(\.\d{1,2})?$/
const QTY_RE = /^\d{1,9}(\.\d{1,3})?$/
const RATE_RE = /^\d{1,6}(\.\d{1,6})?$/
const KNOWN = /^(title|category|category_ref|subcategory|template|comment|income|income_qty|income_unit|income_price|income_vat|income_currency|income_rate|expense|expense_qty|expense_price|expense_vat|expense_currency|expense_rate|date|trip)$/

interface LineForm {
  title: string
  template: string
  category_ref: string
  subcategory: string
  comment: string
  income: string
  income_qty: string
  income_unit: string
  income_price: string
  income_vat: string
  income_currency: string
  income_rate: string
  expense: string
  expense_qty: string
  expense_price: string
  expense_vat: string
  expense_currency: string
  expense_rate: string
  date: string
  trip: string
}

const idText = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v))

/** Сумма стороны: количество x цена x курс (до копейки); null - цены нет, сумма вводится вручную. */
export function sideAmount(qty: string, price: string, rate: string): number | null {
  if (!price.trim()) return null
  const n = Number(qty.replace(',', '.') || '1') * Number(price.replace(',', '.')) * Number(rate.replace(',', '.') || '1')
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null
}

/** Подробная услуга заказа: шаблон, категория, доход и расход (количество, цена, НДС, валюта, курс) и итоги. */
function LineDrawer({ order, line, onClose }: { order: Order; line: OrderLine | null; onClose: () => void }) {
  const { t } = useTranslation()
  const { session, hasPermission } = useSession()
  // рейсы заказа: строку можно отметить как оплату перевозчику по рейсу (тогда её нельзя продублировать расходом рейса)
  const trips = useTripsOfOrder(order, hasPermission('trips.view'))
  const templates = useServiceTemplates(true)
  const categories = useHandbookValues('service_category')
  const subcategories = useHandbookValues('service_subcategory')
  const units = useHandbookValues('service_unit')
  const vat = useHandbookValues('vat_rate')
  const currencies = useHandbookValues('currency')
  const today = toInputDateTime(new Date().toISOString(), session?.company.timezone).slice(0, 10)
  const [form, setForm] = useState<LineForm>(() => ({
    title: line?.title ?? '', template: idText(line?.template), category_ref: idText(line?.category_ref), subcategory: idText(line?.subcategory),
    comment: line?.comment ?? '',
    income: line?.income ?? '0', income_qty: line?.income_qty ?? '1', income_unit: idText(line?.income_unit), income_price: line?.income_price ?? '',
    income_vat: idText(line?.income_vat), income_currency: idText(line?.income_currency), income_rate: line?.income_rate ?? '1',
    expense: line?.expense ?? '0', expense_qty: line?.expense_qty ?? '1', expense_price: line?.expense_price ?? '',
    expense_vat: idText(line?.expense_vat), expense_currency: idText(line?.expense_currency), expense_rate: line?.expense_rate ?? '1',
    date: line?.date ?? today, trip: line?.trip ? String(line.trip) : '',
  }))
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS)
  const save = useSaveOrderLine()
  const ref = useRef<HTMLFormElement>(null)
  useFocusInvalid(ref, errors)
  const permission = line ? 'finance.update' : 'finance.create'
  const set = <K extends keyof LineForm>(key: K, value: LineForm[K]) => { setForm((x) => ({ ...x, [key]: value })) }

  const incomeAuto = sideAmount(form.income_qty, form.income_price, form.income_rate)
  const expenseAuto = sideAmount(form.expense_qty, form.expense_price, form.expense_rate)
  const income = incomeAuto ?? Number(form.income || '0')
  const expense = expenseAuto ?? Number(form.expense || '0')

  const applyTemplate = (id: string) => {
    const tpl = (templates.data ?? []).find((x) => String(x.id) === id)
    setForm((x) => ({
      ...x,
      template: id,
      ...(tpl
        ? {
            title: x.title || tpl.name,
            category_ref: idText(tpl.category),
            subcategory: idText(tpl.subcategory),
            income_unit: idText(tpl.unit),
            income_vat: idText(tpl.vat_rate),
            expense_vat: idText(tpl.vat_rate),
            income_currency: idText(tpl.currency),
            expense_currency: idText(tpl.currency),
          }
        : {}),
    }))
  }

  const submit = () => {
    const local: Record<string, string> = {}
    if (!form.title.trim()) local.title = t('errors.requiredField')
    if (incomeAuto === null && !MONEY_RE.test(form.income.trim())) local.income = t('errors.invalidNumber')
    if (expenseAuto === null && !MONEY_RE.test(form.expense.trim())) local.expense = t('errors.invalidNumber')
    for (const side of ['income', 'expense'] as const) {
      if (!QTY_RE.test(form[`${side}_qty`].trim())) local[`${side}_qty`] = t('errors.invalidNumber')
      if (form[`${side}_price`].trim() && !MONEY_RE.test(form[`${side}_price`].trim())) local[`${side}_price`] = t('errors.invalidNumber')
      if (!RATE_RE.test(form[`${side}_rate`].trim())) local[`${side}_rate`] = t('errors.invalidNumber')
    }
    if (!form.date) local.date = t('errors.invalidDate')
    if (Object.keys(local).length > 0) {
      setErrors({ fields: local, banner: undefined })
      return
    }
    setErrors(NO_ERRORS)
    const id = (v: string) => (v ? Number(v) : null)
    const price = (v: string) => (v.trim() ? v.trim() : null)
    save.mutate(
      {
        id: line?.id ?? null,
        body: {
          order: order.id, title: form.title.trim(), category: '', template: id(form.template), category_ref: id(form.category_ref), subcategory: id(form.subcategory),
          comment: form.comment,
          income: incomeAuto === null ? form.income.trim() : String(incomeAuto), income_qty: form.income_qty.trim(), income_unit: id(form.income_unit),
          income_price: price(form.income_price), income_vat: id(form.income_vat), income_currency: id(form.income_currency), income_rate: form.income_rate.trim(),
          expense: expenseAuto === null ? form.expense.trim() : String(expenseAuto), expense_qty: form.expense_qty.trim(),
          expense_price: price(form.expense_price), expense_vat: id(form.expense_vat), expense_currency: id(form.expense_currency), expense_rate: form.expense_rate.trim(),
          date: form.date, trip: form.trip ? Number(form.trip) : null,
        },
      },
      { onSuccess: onClose, onError: (error) => { setErrors(serverErrors(error, t, (p) => KNOWN.test(p))) } },
    )
  }
  const f = errors.fields
  const opts = (all: HandbookValue[], current: string, label: (v: HandbookValue) => string = (v) => v.name) =>
    selectableValues(all, current ? Number(current) : null).map((v) => ({ value: String(v.id), label: label(v) }))
  const money = (v: HandbookValue) => v.code || v.name
  const side = (kind: 'income' | 'expense') => {
    const auto = kind === 'income' ? incomeAuto : expenseAuto
    return (
      <fieldset className="space-y-2 rounded-control border border-line p-2">
        <legend className="px-1 text-xs font-semibold uppercase text-muted">{t(kind === 'income' ? 'orders.income' : 'orders.expense')}</legend>
        <div className="grid grid-cols-2 gap-2">
          <TextField label={t('orders.lineQty')} inputMode="decimal" value={form[`${kind}_qty`]} error={f[`${kind}_qty`]} onChange={(e) => { set(`${kind}_qty`, e.target.value) }} />
          {kind === 'income' && units.allowed ? <Select label={t('orders.lineUnit')} value={form.income_unit} placeholder={t('common.none')} options={opts(units.all, form.income_unit)} error={f.income_unit} onChange={(v) => { set('income_unit', v) }} /> : <span />}
          <TextField label={t('orders.linePrice')} inputMode="decimal" value={form[`${kind}_price`]} error={f[`${kind}_price`]} onChange={(e) => { set(`${kind}_price`, e.target.value) }} />
          {vat.allowed ? <Select label={t('orders.lineVat')} value={form[`${kind}_vat`]} placeholder={t('common.none')} options={opts(vat.all, form[`${kind}_vat`])} error={f[`${kind}_vat`]} onChange={(v) => { set(`${kind}_vat`, v) }} /> : <span />}
          {currencies.allowed ? <Select label={t('orders.lineCurrency')} value={form[`${kind}_currency`]} placeholder={t('common.none')} options={opts(currencies.all, form[`${kind}_currency`], money)} error={f[`${kind}_currency`]} onChange={(v) => { set(`${kind}_currency`, v) }} /> : <span />}
          <TextField label={t('orders.lineRate')} inputMode="decimal" value={form[`${kind}_rate`]} error={f[`${kind}_rate`]} onChange={(e) => { set(`${kind}_rate`, e.target.value) }} />
          <TextField fieldClassName="col-span-2" label={t(kind === 'income' ? 'orders.income' : 'orders.expense')} inputMode="decimal" value={auto === null ? form[kind] : String(auto)} disabled={auto !== null} hint={auto !== null ? t('orders.lineAmountAuto') : undefined} error={f[kind]} onChange={(e) => { set(kind, e.target.value) }} />
        </div>
      </fieldset>
    )
  }
  return (
    <Dialog fullOnMobile
      open
      width="max-w-3xl"
      title={line ? t('orders.editLine') : t('orders.addLine')}
      onClose={onClose}
      busy={save.isPending}
      footer={
        <>
          <p className="mr-auto text-sm tabular-nums" aria-live="polite">
            {t('orders.lineTotals', { income: income.toFixed(2), expense: expense.toFixed(2), profit: (income - expense).toFixed(2) })}
          </p>
          <Button onClick={onClose} disabled={save.isPending}>{t('common.cancel')}</Button>
          <WriteButton variant="primary" permission={permission} disabled={save.isPending} onClick={submit}>
            {save.isPending ? t('common.saving') : t('common.save')}
          </WriteButton>
        </>
      }
    >
      <form ref={ref} noValidate onSubmit={(e) => { e.preventDefault(); submit() }} className="space-y-3">
        <FormBanner message={errors.banner} />
        {(templates.data?.length ?? 0) > 0 ? (
          <Select label={t('orders.lineTemplate')} value={form.template} placeholder={t('common.none')} options={(templates.data ?? []).map((x) => ({ value: String(x.id), label: x.name }))} error={f.template} onChange={applyTemplate} />
        ) : null}
        <TextField label={t('orders.lineTitle')} required value={form.title} error={f.title} onChange={(e) => { set('title', e.target.value) }} />
        <div className="grid grid-cols-2 gap-2">
          {categories.allowed ? <Select label={t('orders.lineCategory')} value={form.category_ref} placeholder={t('common.none')} options={opts(categories.all, form.category_ref)} error={f.category_ref} onChange={(v) => { set('category_ref', v) }} /> : <span />}
          {subcategories.allowed ? <Select label={t('orders.lineSubcategory')} value={form.subcategory} placeholder={t('common.none')} options={opts(subcategories.all, form.subcategory)} error={f.subcategory} onChange={(v) => { set('subcategory', v) }} /> : null}
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {side('income')}
          {side('expense')}
        </div>
        <TextArea label={t('common.comment')} value={form.comment} error={f.comment} onChange={(e) => { set('comment', e.target.value) }} />
        <DateInput label={t('orders.lineDate')} value={form.date} error={f.date} onChange={(v) => { set('date', v) }} />
        {(trips.data?.length ?? 0) > 0 ? (
          <Select
            label={t('orders.lineTrip')}
            hint={t('orders.lineTripHint')}
            value={form.trip}
            placeholder={t('common.none')}
            options={(trips.data ?? []).map((tr) => ({ value: String(tr.id), label: tr.number }))}
            error={f.trip}
            onChange={(v) => { set('trip', v) }}
          />
        ) : null}
      </form>
    </Dialog>
  )
}

export function FinanceTab({ order }: { order: Order }) {
  const { t } = useTranslation()
  const { hasPermission } = useSession()
  const lines = useOrderLines(order.id, true)
  const { codeOf } = useCurrencies()
  const remove = useDeleteOrderLine()
  const [editor, setEditor] = useState<{ line: OrderLine | null; nonce: number } | null>(null)
  const [toDelete, setToDelete] = useState<OrderLine | null>(null)
  const code = codeOf(order.currency)
  const { money } = useFormat()
  const { engine } = useFinanceEngine()
  const isNew = engine === 'new'

  const columns: Column<OrderLine>[] = [
    { key: 'date', header: t('orders.lineDate'), cell: (l) => <DateTime value={l.date} dateOnly /> },
    {
      key: 'title',
      header: t('orders.lineTitle'),
      cell: (l) => (
        <span className="flex items-center gap-1">
          {l.title}
          {l.trip_number ? <Badge tone="neutral" title={t('orders.lineTripHint')}>{t('orders.lineTripBadge', { number: l.trip_number })}</Badge> : null}
          {l.is_base ? <Badge tone="info" title={t('orders.baseLineHint')}>{t('orders.baseLineLocked')}</Badge> : null}
        </span>
      ),
    },
    { key: 'category', header: t('orders.lineCategory'), cell: (l) => l.category || <NotSet /> },
    { key: 'income', header: t('orders.income'), align: 'right', cell: (l) => <Money value={l.income} currency={code} /> },
    { key: 'incomeGross', header: t('orders.incomeGross'), align: 'right', cell: (l) => <Money value={l.income_gross} currency={code} /> },
    { key: 'expense', header: t('orders.expense'), align: 'right', cell: (l) => <Money value={l.expense} currency={code} /> },
    { key: 'expenseGross', header: t('orders.expenseGross'), align: 'right', cell: (l) => <Money value={l.expense_gross} currency={code} /> },
    { key: 'profit', header: t('orders.profit'), align: 'right', cell: (l) => <Money value={String(Number(l.income) - Number(l.expense))} currency={code} /> },
    {
      key: 'actions',
      header: <span className="sr-only">{t('common.actions')}</span>,
      align: 'right',
      cell: (l) =>
        l.is_base ? null : (
          <span className="flex justify-end gap-1">
            <EditButton size="sm" permission="finance.update" disabled={isNew} label={t('orders.editLineNamed', { name: l.title })} onClick={() => { setEditor({ line: l, nonce: Date.now() }) }} />
            {hasPermission('finance.delete') ? (
              <DeleteButton size="sm" permission="finance.delete" label={t('orders.deleteLineNamed', { name: l.title })} onClick={() => { setToDelete(l) }} />
            ) : null}
          </span>
        ),
    },
  ]

  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {([
          ['orders.revenue', <Money key="r" value={order.revenue} currency={code} />],
          ['orders.cost', <Money key="c" value={order.cost} currency={code} />],
          ['orders.profit', <Money key="p" value={order.profit} currency={code} />],
          ['orders.margin', order.margin_pct === null ? '—' : <span key="m" className="tabular-nums">{money(order.margin_pct)} %</span>],
        ] as const).map(([label, value]) => (
          <div key={label} className="rounded-card border border-line bg-surface p-3 shadow-card">
            <dt className="text-xs text-muted">{t(label)}</dt>
            <dd className="text-base font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
      {isNew ? <OrderFinanceBlock orderId={order.id} /> : null}
      <Banner kind="info">{isNew ? t('finance.ledger.legacyReadonly') : t('orders.baseLineHint')}</Banner>
      {hasPermission('finance.create') && !isNew ? (
        <WriteButton icon={Plus} permission="finance.create" onClick={() => { setEditor({ line: null, nonce: Date.now() }) }}>
          {t('orders.addLine')}
        </WriteButton>
      ) : null}
      <DataTable
        caption={t('orders.tabFinance')}
        columns={columns}
        rows={lines.data?.results}
        rowKey={(l) => l.id}
        loading={lines.isFetching}
        error={lines.isError ? errorMessage(lines.error, t) : undefined}
        onRetry={() => void lines.refetch()}
        empty={<EmptyState title={t('orders.noLines')} />}
      />
      <OrderInvoicesBlock order={order} currency={code} />
      {editor ? <LineDrawer key={editor.nonce} order={order} line={editor.line} onClose={() => { setEditor(null) }} /> : null}
      <ConfirmDialog
        open={toDelete !== null}
        danger
        title={t('orders.deleteLineTitle')}
        message={t('orders.deleteLineMessage', { name: toDelete?.title ?? '' })}
        confirmLabel={t('common.delete')}
        busy={remove.isPending}
        error={remove.isError ? errorMessage(remove.error, t) : undefined}
        onCancel={() => { setToDelete(null); remove.reset() }}
        onConfirm={() => {
          if (toDelete) remove.mutate(toDelete.id, { onSuccess: () => { setToDelete(null) } })
        }}
      />
    </div>
  )
}
