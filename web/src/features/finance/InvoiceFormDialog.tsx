import { useQueries } from '@tanstack/react-query'
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../shared/api/client'
import { errorMessage } from '../../shared/api/errors'
import { useSession } from '../../shared/auth/useSession'
import { NO_ERRORS, serverErrors, type FormErrors } from '../../shared/forms/serverErrors'
import { useFocusInvalid } from '../../shared/forms/useFocusInvalid'
import { useFormat } from '../../shared/format/useFormat'
import { toInputDateTime } from '../../shared/format/datetime'
import { useHandbookValues } from '../../shared/handbooks/useHandbook'
import { useUsers, userLabel } from '../../shared/users/useUsers'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Checkbox } from '../../shared/ui/Checkbox'
import { Card, CardBody, CardHeader } from '../../shared/ui/Card'
import { Combobox, type ComboOption } from '../../shared/ui/Combobox'
import { DateInput } from '../../shared/ui/DateInput'
import { FormBanner } from '../../shared/ui/FormBanner'
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog'
import { Overlay } from '../../shared/ui/Overlay'
import { pushToast } from '../../shared/ui/toast'
import { Plus, Trash2 } from '../../shared/ui/icons'
import type { Paginated } from '../../shared/ui/Pagination'
import { Select } from '../../shared/ui/Select'
import { Spinner } from '../../shared/ui/Spinner'
import { TextArea, TextField } from '../../shared/ui/TextField'
import { WriteButton } from '../../shared/ui/WriteButton'
import { ContractSelect } from '../contracts/ContractSelect'
import { listOrderLines } from '../orders/api'
import { useCurrencies, useLegalEntities, useOrder } from '../orders/hooks'
import type { Order, OrderLine } from '../orders/types'
import { searchActiveCarriers } from '../trips/api'
import { listTrips } from '../trips/api'
import { useTrip } from '../trips/hooks'
import { useInvoice, useInvoiceOptions, useIssueInvoice, useSaveInvoice } from './hooks'
import { addDays, computeTotalsByRate, daysBetween, grossToNet, manualRowAmounts, netToGross, toCents, toMoneyText, vatPercent } from './invoiceMath'
import { TripExpenseDialog } from './TripExpenseDialog'
import type { Invoice, InvoiceDirection, InvoiceItemPayload, InvoiceLanguage, InvoicePayload, PriceMode } from './types'
import { IconButton } from '../../shared/ui/IconButton'

interface Pick {
  checked: boolean
  title: string
  /** Сумма в выбранном «типе расчёта цены»: без НДС или с НДС. */
  amount: string
  /** Сумма без НДС сохранённой позиции, у которой сумма «с НДС» не записана: пока не правили, остаётся как есть. */
  keptNet?: string
}

/** Ручная строка счёта без услуги заказа. price - в выбранном «типе расчёта цены»; vat - id ставки или '' (ставка счёта). */
interface ManualRow {
  key: string
  title: string
  quantity: string
  unit: string
  price: string
  vat: string
  /** Сумма без НДС сохранённой строки: пока строку не правили, остаётся как есть (без пересчёта из цены). */
  keptNet?: string
  keptGross?: string
  keptUnit?: string
}

let manualCounter = 0
const newManual = (over: Partial<ManualRow> = {}): ManualRow => ({ key: `m${String((manualCounter += 1))}`, title: '', quantity: '1', unit: '', price: '', vat: '', ...over })

function initialManual(invoice: Invoice | null): ManualRow[] {
  const percent = invoice ? (vatPercent(invoice.vat_rate.code) ?? 0) : 0
  return (invoice?.items ?? []).filter((i) => i.manual).map((i) => {
    const rowPercent = i.vat_rate ? (vatPercent(i.vat_rate.code) ?? percent) : percent
    const net = i.unit_price ?? (Number(i.quantity) === 1 ? i.amount_net : '')
    const shown = net === '' ? '' : invoice?.price_mode === 'gross' ? trimPrice(netToGross(net, rowPercent)) : trimPrice(toMoneyText(net))
    return newManual({ title: i.title, quantity: i.quantity, unit: i.unit, price: shown, vat: i.vat_rate ? String(i.vat_rate.id) : '', keptNet: i.amount_net, keptGross: i.amount_gross ?? undefined, keptUnit: i.unit_price ?? undefined })
  })
}

/** "100.00" -> "100", "892.80" -> "892.8" (в поле цены не показываем хвостовые нули). */
function trimPrice(value: string): string {
  return value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value
}

const LANGUAGES: InvoiceLanguage[] = ['', 'ru', 'kk']

const searchOrders = async (q: string, signal: AbortSignal): Promise<ComboOption[]> => {
  const page = await api.get<Paginated<Order>>('/orders/', { q, page_size: 20 }, { signal })
  return page.results.map((o) => ({ id: o.id, label: `${o.number} · ${o.client_name}` }))
}

function initialPicks(invoice: Invoice | null): Record<number, Pick> {
  const picks: Record<number, Pick> = {}
  const percent = invoice ? (vatPercent(invoice.vat_rate.code) ?? 0) : 0
  for (const item of invoice?.items ?? []) {
    if (item.line !== null) {
      const gross = invoice?.price_mode === 'gross'
      picks[item.line] = {
        checked: true, title: item.title,
        amount: gross ? (item.amount_gross ?? netToGross(item.amount_net, percent)) : item.amount_net,
        ...(gross && item.amount_gross == null ? { keptNet: item.amount_net } : {}),
      }
    }
  }
  return picks
}

/** Что открыть в окне: новый счёт (направление, заказ, рейс) или правка существующего. */
export type InvoiceFormTarget =
  | { mode: 'new'; direction: InvoiceDirection; orderId: number | null; tripId: number | null }
  | { mode: 'edit'; id: number }

interface FormProps {
  invoice: Invoice | null
  direction: InvoiceDirection
  orderId: number | null
  tripId: number | null
  onClose: () => void
  onSaved: (invoice: Invoice, created: boolean) => void
}

function InvoiceForm({ invoice, direction, orderId: initialOrder, tripId: initialTrip, onClose, onSaved }: FormProps) {
  const { t } = useTranslation()
  const { money } = useFormat()
  const { session } = useSession()
  const isOut = direction === 'out'
  const { codeOf } = useCurrencies()
  const vatValues = useHandbookValues('vat_rate', { activeOnly: true })
  const options = useInvoiceOptions()
  const legalEntities = useLegalEntities()
  const { users } = useUsers()
  const [orderId, setOrderId] = useState<number | null>(initialOrder)
  const [tripId, setTripId] = useState<number | null>(initialTrip)
  const [carrier, setCarrier] = useState<ComboOption | null>(null)
  const orderQuery = useOrder(isOut ? orderId : null)
  const tripQuery = useTrip(isOut ? null : tripId)
  const order = orderQuery.data
  const trip = tripQuery.data
  const today = toInputDateTime(new Date().toISOString(), session?.company.timezone).slice(0, 10)

  const [picks, setPicks] = useState<Record<number, Pick>>(() => initialPicks(invoice))
  const [manualRows, setManualRows] = useState<ManualRow[]>(() => initialManual(invoice))
  const [vatId, setVatId] = useState(invoice ? String(invoice.vat_rate.id) : '')
  const [external, setExternal] = useState(invoice?.external_number ?? '')
  const [comment, setComment] = useState(invoice?.comment ?? '')
  // null - значение по умолчанию из заказа (договор, исполнитель, отсрочка) или текущего пользователя
  const [contract, setContract] = useState<string | null>(invoice ? (invoice.contract ? String(invoice.contract.id) : '') : null)
  const [composedBy, setComposedBy] = useState<string | null>(invoice ? (invoice.composed_by ? String(invoice.composed_by.id) : '') : null)
  const [legalEntity, setLegalEntity] = useState<string | null>(invoice ? (invoice.legal_entity ? String(invoice.legal_entity.id) : '') : null)
  const [language, setLanguage] = useState<InvoiceLanguage>(invoice?.language ?? '')
  const [printTemplate, setPrintTemplate] = useState(invoice?.print_template ? String(invoice.print_template.id) : '')
  const [number, setNumber] = useState(invoice?.number ?? '')
  const [issueDate, setIssueDate] = useState(invoice?.issue_date ?? today)
  const [delay, setDelay] = useState<string | null>(invoice ? (invoice.delay_days === null ? '' : String(invoice.delay_days)) : null)
  const [due, setDue] = useState<string | null>(invoice ? (invoice.due_date ?? '') : null)
  const [priceMode, setPriceMode] = useState<PriceMode>(invoice?.price_mode ?? 'net')
  const [split, setSplit] = useState('')
  const [noStamps, setNoStamps] = useState(invoice?.no_stamps ?? false)
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS)
  const [expenseOpen, setExpenseOpen] = useState(false)
  const save = useSaveInvoice()
  const issueNow = useIssueInvoice()
  const ref = useRef<HTMLFormElement>(null)
  const formId = useId()
  const [confirmClose, setConfirmClose] = useState(false)
  useFocusInvalid(ref, errors)

  const sourceOrders: { id: number; number: string }[] = isOut ? (order ? [{ id: order.id, number: order.number }] : []) : (trip?.orders ?? [])
  const lineQueries = useQueries({
    queries: sourceOrders.map((o) => ({
      queryKey: ['finance', 'source-lines', o.id],
      queryFn: ({ signal }: { signal: AbortSignal }) => listOrderLines(o.id, signal),
    })),
  })
  const linesLoading = lineQueries.some((q) => q.isPending)
  const rows: { line: OrderLine; orderNumber: string }[] = lineQueries.flatMap((q, i) =>
    (q.data?.results ?? [])
      .filter((l) => Number(isOut ? l.income : l.expense) > 0)
      .map((line) => ({ line, orderNumber: sourceOrders[i]?.number ?? '' })),
  )

  const currencyId = isOut ? order?.currency : trip?.currency
  const currency = codeOf(currencyId)
  const vatValue = vatValues.values.find((v) => String(v.id) === vatId)
  const percent = vatValue ? vatPercent(vatValue.code) : null
  const picked = rows.filter((r) => picks[r.line.id]?.checked)
  // позиции на сервере всегда без НДС: цену «с НДС» переводим по выбранной ставке
  const netOf = (amount: string) => (priceMode === 'gross' ? grossToNet(amount, percent ?? 0) : amount)
  const amountOf = (line: OrderLine) => picks[line.id]?.amount ?? (isOut ? line.income : line.expense)
  /** Сумма и цена ручной строки без НДС; null - строка заполнена неверно. */
  const rowPercent = (row: ManualRow) => {
    const own = row.vat === '' ? undefined : vatValues.values.find((v) => String(v.id) === row.vat)
    return own ? (vatPercent(own.code) ?? percent ?? 0) : (percent ?? 0)
  }
  const rowAmounts = (row: ManualRow) => {
    const calc = manualRowAmounts(row.quantity, row.price, priceMode, rowPercent(row))
    // строку не правили: суммы остаются как сохранены (в том числе у счёта без записанной суммы «с НДС»)
    if (row.keptNet !== undefined && calc) return { amountNet: row.keptNet, amountGross: priceMode === 'gross' ? row.keptGross : undefined, unitPrice: row.keptUnit ?? calc.unitPrice }
    return calc
  }
  /** Суммы услуги заказа для сервера: при цене «с НДС» уходит и введённая сумма. */
  const pickAmounts = (id: number, amount: string) => {
    const kept = picks[id]?.keptNet
    if (kept !== undefined) return { amount_net: kept }
    return { amount_net: netOf(amount), ...(priceMode === 'gross' ? { amount_gross: amount } : {}) }
  }
  const totals = computeTotalsByRate([
    ...picked.map((r) => {
      const sums = pickAmounts(r.line.id, amountOf(r.line))
      return { net: sums.amount_net, gross: sums.amount_gross, percent: percent ?? 0 }
    }),
    ...manualRows.map((row) => {
      const sums = rowAmounts(row)
      return { net: sums?.amountNet ?? '0', gross: sums?.amountGross, percent: rowPercent(row) }
    }),
  ])
  const itemCount = picked.length + manualRows.length

  const contractValue = contract ?? (order?.contract ? String(order.contract) : '')
  const legalValue = legalEntity ?? (order ? String(order.legal_entity) : '')
  const composedValue = composedBy ?? (session ? String(session.user.id) : '')
  const delayValue = delay ?? (order?.payment_delay_days != null ? String(order.payment_delay_days) : '')
  const dueValue = due ?? (delayValue !== '' ? addDays(issueDate, Number(delayValue)) : '')

  const toggle = (line: OrderLine, checked: boolean) => {
    setPicks((p) => ({
      ...p,
      [line.id]: { checked, title: p[line.id]?.title ?? line.title, amount: p[line.id]?.amount ?? (priceMode === 'gross' ? netOf2(isOut ? line.income : line.expense) : isOut ? line.income : line.expense) },
    }))
  }
  // сумма строки по умолчанию - без НДС; при цене «с НДС» показываем её с НДС
  const netOf2 = (net: string) => netToGross(net, percent ?? 0)
  const patchPick = (id: number, patch: Partial<Pick>) => { setPicks((p) => ({ ...p, [id]: { ...(p[id] ?? { checked: true, title: '', amount: '' }), ...('amount' in patch ? { keptNet: undefined } : {}), ...patch } })) }
  /** «Подобрать»: включает все доступные для счёта услуги заказа с их названиями и суммами. */
  const pickAll = () => {
    const next: Record<number, Pick> = {}
    for (const { line } of rows) {
      const net = isOut ? line.income : line.expense
      next[line.id] = { checked: true, title: line.title, amount: priceMode === 'gross' ? netOf2(net) : net }
    }
    setPicks(next)
  }
  /** Ставка сменилась при ценах «с НДС»: суммы, которые никто не правил, считаются заново от цены заказа. */
  const changeVat = (id: string) => {
    const next = vatValues.values.find((v) => String(v.id) === id)
    const p = next ? (vatPercent(next.code) ?? 0) : 0
    if (priceMode === 'gross') {
      setPicks((prev) => Object.fromEntries(Object.entries(prev).map(([key, pick]) => {
        const line = rows.find((r) => String(r.line.id) === key)?.line
        const net = line && (isOut ? line.income : line.expense)
        return [key, net && pick.keptNet === undefined && pick.amount === netOf2(net) ? { ...pick, amount: netToGross(net, p) } : pick]
      })))
    }
    setVatId(id)
  }
  const changePriceMode = (mode: PriceMode) => {
    if (mode === priceMode) return
    const p = percent ?? 0
    setPicks((prev) => Object.fromEntries(Object.entries(prev).map(([id, pick]) => [id, { ...pick, keptNet: undefined, amount: mode === 'gross' ? netToGross(pick.amount, p) : grossToNet(pick.amount, p) }])))
    setManualRows((rows) => rows.map((row) => {
      const rp = rowPercent(row)
      return { ...row, keptNet: undefined, keptGross: undefined, keptUnit: undefined, price: mode === 'gross' ? netToGross(row.price, rp) : grossToNet(row.price, rp) }
    }))
    setPriceMode(mode)
  }
  const patchManual = (key: string, patch: Partial<ManualRow>) => {
    // правка количества, цены или ставки отменяет сохранённую сумму: дальше она считается заново
    const recalc = 'quantity' in patch || 'price' in patch || 'vat' in patch
    setManualRows((rows) => rows.map((row) => (row.key === key ? { ...row, ...patch, ...(recalc ? { keptNet: undefined, keptGross: undefined, keptUnit: undefined } : {}) } : row)))
  }
  const changeIssueDate = (value: string) => {
    setIssueDate(value)
    if (delay !== null || order?.payment_delay_days != null) setDue(null)
  }
  const changeDelay = (value: string) => {
    setDelay(value)
    setDue(null)
  }
  const changeDue = (value: string) => {
    setDue(value)
    const days = daysBetween(issueDate, value)
    setDelay(days !== null && days >= 0 ? String(days) : '')
  }

  const build = (): InvoicePayload | null => {
    const local: Record<string, string> = {}
    if (isOut ? !order : !trip) local.source = isOut ? t('finance.invoices.pickOrder') : t('finance.invoices.pickTrip')
    if (itemCount === 0) local.items = t('finance.invoices.pickLine')
    if (!vatValue || percent === null) local.vat_rate = t('finance.invoices.pickVat')
    if (!issueDate) local.issue_date = t('errors.invalidDate')
    if (delayValue !== '' && !/^\d{1,4}$/.test(delayValue)) local.delay_days = t('errors.invalidNumber')
    for (const r of picked) {
      const pick = picks[r.line.id]
      if (!pick || toCents(pick.amount) === null) local[`amount.${String(r.line.id)}`] = t('errors.invalidNumber')
      else if (!pick.title.trim()) local[`title.${String(r.line.id)}`] = t('errors.requiredField')
    }
    for (const row of manualRows) {
      if (!row.title.trim()) local[`manual.${row.key}.title`] = t('errors.requiredField')
      if (!rowAmounts(row)) local[`manual.${row.key}.price`] = t('errors.invalidNumber')
    }
    if (Object.keys(local).length > 0 || !vatValue || currencyId === undefined) {
      setErrors({ fields: local, banner: undefined })
      return null
    }
    setErrors(NO_ERRORS)
    const items: InvoiceItemPayload[] = [
      ...picked.map((r) => ({ title: (picks[r.line.id]?.title ?? '').trim(), ...pickAmounts(r.line.id, (picks[r.line.id]?.amount ?? '').trim()), line: r.line.id })),
      ...manualRows.map((row) => {
        const calc = rowAmounts(row)
        return {
          title: row.title.trim(), quantity: row.quantity.trim(), unit: row.unit.trim(), unit_price: calc?.unitPrice ?? '0',
          amount_net: calc?.amountNet ?? '0', ...(calc?.amountGross !== undefined ? { amount_gross: calc.amountGross } : {}), vat_rate: row.vat === '' ? null : Number(row.vat),
        }
      }),
    ]
    const body: InvoicePayload = isOut && order
      ? { direction: 'out', party: order.client, order: order.id, currency: currencyId, vat_rate: vatValue.id, items }
      : { direction: 'in', party: trip?.carrier ?? 0, trip: trip?.id, currency: currencyId, vat_rate: vatValue.id, items }
    // при правке черновика пустое значение отправляется явно: иначе очистка поля молча игнорируется
    const editing = invoice !== null
    if (editing) {
      // выставленный счёт: контрагент, заказ, рейс, валюта и номер остаются прежними
      if (invoice.status === 'issued') {
        Object.assign(body, { direction: undefined, party: undefined, order: undefined, trip: undefined, currency: undefined })
      }
      body.due_date = dueValue || null
      body.comment = comment.trim()
      if (!isOut) body.external_number = external.trim()
      body.contract = contractValue ? Number(contractValue) : null
      body.composed_by = composedValue ? Number(composedValue) : null
      body.legal_entity = legalValue ? Number(legalValue) : null
      body.language = language
      body.print_template = printTemplate ? Number(printTemplate) : null
      body.delay_days = delayValue === '' ? null : Number(delayValue)
      body.price_mode = priceMode
      body.no_stamps = noStamps
      body.issue_date = issueDate || null
      if (invoice.status !== 'issued') body.number = number.trim()
    } else {
      if (dueValue) body.due_date = dueValue
      if (comment.trim()) body.comment = comment.trim()
      if (!isOut && external.trim()) body.external_number = external.trim()
      if (contractValue) body.contract = Number(contractValue)
      if (composedValue) body.composed_by = Number(composedValue)
      if (legalValue && legalValue !== String(order?.legal_entity ?? '')) body.legal_entity = Number(legalValue)
      if (language) body.language = language
      if (printTemplate) body.print_template = Number(printTemplate)
      if (delayValue !== '') body.delay_days = Number(delayValue)
      if (priceMode !== 'net') body.price_mode = priceMode
      if (noStamps) body.no_stamps = true
      if (issueDate && issueDate !== today) body.issue_date = issueDate
      if (number.trim()) body.number = number.trim()
      if (split && isOut) {
        body.split = split
        body.split_suffixes = [t('finance.invoices.splitBefore'), t('finance.invoices.splitAfter')]
      }
    }
    return body
  }

  const submit = (thenIssue: boolean) => {
    const body = build()
    if (!body) return
    save.mutate(
      { id: invoice?.id ?? null, body },
      {
        onSuccess: (saved) => {
          const ids = (saved.siblings ?? [saved]).map((i) => i.id)
          const finish = () => { onSaved(saved, invoice === null) }
          if (!thenIssue) {
            finish()
            return
          }
          // дороже рейса: остаётся черновиком, предупреждение и «Выставить» - на странице счёта
          if (saved.over_trip) {
            pushToast('warning', t('finance.invoices.overTrip', { total: money(saved.over_trip.total, saved.currency.code), price: money(saved.over_trip.price, saved.currency.code) }), { label: t('finance.orderBlock.open'), to: `/finance/invoices/${String(saved.id)}` })
            finish()
            return
          }
          // «Выставить»: черновик сразу выставляется; если сервер откажет (лимит, период), остаётся черновик в карточке
          void (async () => {
            for (const id of ids) {
              try { await issueNow.mutateAsync({ id }) } catch { break }
            }
            finish()
          })()
        },
        onError: (error) => { setErrors(serverErrors(error, t, (p) => /^(due_date|external_number|comment|number|delay_days|issue_date|contract|composed_by|legal_entity|language|print_template|split)$/.test(p))) },
      },
    )
  }
  const f = errors.fields
  const noExpense = !isOut && trip !== undefined && !linesLoading && rows.length === 0
  const busy = save.isPending || issueNow.isPending

  const orderOption: ComboOption | null = order ? { id: order.id, label: `${order.number} · ${order.client_name}` } : orderId ? { id: orderId, label: `#${String(orderId)}` } : null
  const tripOption: ComboOption | null = trip ? { id: trip.id, label: trip.number } : tripId ? { id: tripId, label: `#${String(tripId)}` } : null
  const carrierOption: ComboOption | null = carrier ?? (trip?.carrier ? { id: trip.carrier, label: trip.carrier_name ?? `#${String(trip.carrier)}` } : null)
  const isIssued = invoice?.status === 'issued'
  const title = invoice ? (isIssued ? t('finance.invoices.editIssuedTitle', { number: invoice.number }) : t('finance.invoices.editTitle', { id: invoice.id })) : isOut ? t('finance.invoices.createTitle') : t('finance.invoices.createTitleIn')
  const partyOwner = isOut ? (order ? { kind: 'client' as const, id: order.client } : null) : trip?.carrier ? { kind: 'carrier' as const, id: trip.carrier } : null
  const splitOptions = (options.data?.splits ?? []).map((s) => ({ value: s.code, label: t('finance.invoices.splitOption', { a: s.parts[0], b: s.parts[1] }) }))
  const nothingToBill = sourceOrders.length > 0 && !linesLoading && rows.length === 0 && isOut

  // несохранённые данные: сравниваем снимок полей с исходным (ключи ручных строк не важны)
  const snapshot = JSON.stringify([
    orderId, tripId, carrier?.id ?? null, picks, manualRows.map((row) => [row.title, row.quantity, row.unit, row.price, row.vat]), vatId, external, comment, contract, composedBy,
    legalEntity, language, printTemplate, number, issueDate, delay, due, priceMode, split, noStamps,
  ])
  const [initialSnapshot] = useState(snapshot)
  const dirty = snapshot !== initialSnapshot
  const requestClose = () => { if (busy) return; if (dirty) setConfirmClose(true); else onClose() }

  const footer = (
    <>
      {itemCount === 0 ? <span className="mr-auto text-sm text-muted max-sm:w-full">{t('finance.invoices.nothingToIssue')}</span> : null}
      <Button onClick={requestClose} disabled={busy}>{t('common.cancel')}</Button>
      <WriteButton type="submit" form={formId} permission={invoice ? 'finance.update' : 'finance.create'} disabled={busy}>
        {save.isPending ? t('common.saving') : isIssued ? t('common.save') : t('finance.invoices.saveDraft')}
      </WriteButton>
      {isIssued ? null : (
        <WriteButton variant="primary" permission="finance.update" disabled={busy || itemCount === 0} onClick={() => { submit(true) }}>
          {t('finance.invoices.issue')}
        </WriteButton>
      )}
    </>
  )

  return (
    <Overlay open title={title} onClose={requestClose} busy={busy} width="max-w-5xl" fullOnMobile footer={footer}>
    <form id={formId} ref={ref} noValidate onSubmit={(e) => { e.preventDefault(); submit(false) }} className="space-y-4">
      <FormBanner message={errors.banner} />
      {isIssued ? <Banner kind="info">{t(Number(invoice.paid) > 0 ? 'finance.invoices.editIssuedPaidHint' : 'finance.invoices.editIssuedHint')}</Banner> : null}

      <Card>
        <CardBody>
          {isOut ? (
            <Combobox
              label={t('finance.invoices.selectOrder')}
              required
              queryKey={['finance', 'order-search']}
              fetchOptions={searchOrders}
              value={orderOption}
              error={f.source}
              disabled={invoice !== null}
              onChange={(o) => { setOrderId(o?.id ?? null); setPicks({}); setContract(null); setLegalEntity(null); setDelay(null); setDue(null) }}
            />
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              <Combobox
                label={t('finance.invoices.pickCarrier')}
                queryKey={['finance', 'carrier-search']}
                fetchOptions={searchActiveCarriers}
                value={carrierOption}
                disabled={invoice !== null}
                onChange={(o) => { setCarrier(o); setTripId(null); setPicks({}) }}
              />
              <Combobox
                label={t('finance.invoices.selectTrip')}
                required
                queryKey={['finance', 'trip-search', carrierOption?.id ?? 0]}
                fetchOptions={async (q, signal) => {
                  const page = await listTrips({ q, order: null, status: null, carrier: carrierOption?.id ?? null, consolidated: false, page: 1, pageSize: 20 }, signal)
                  return page.results.map((x) => ({ id: x.id, label: `${x.number}${x.carrier_name ? ` · ${x.carrier_name}` : ''}` }))
                }}
                value={tripOption}
                error={f.source}
                disabled={invoice !== null || carrierOption === null}
                onChange={(o) => { setTripId(o?.id ?? null); setPicks({}) }}
              />
            </div>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={t('finance.invoices.terms')} />
        <CardBody className="space-y-3">
          <div className="grid gap-3 md:grid-cols-4">
            <ContractSelect
              owner={partyOwner}
              value={contractValue}
              label={t('finance.invoices.contract')}
              error={f.contract}
              fieldClassName="md:col-span-2"
              onChange={(v) => { setContract(v) }}
            />
            {users.length > 0 ? (
              <Select
                label={t('finance.invoices.composedBy')}
                value={composedValue}
                placeholder="—"
                options={users.filter((u) => u.is_active || String(u.user_id) === composedValue).map((u) => ({ value: String(u.user_id), label: userLabel(u) }))}
                error={f.composed_by}
                onChange={setComposedBy}
              />
            ) : null}
            {isOut && (options.data?.templates.length ?? 0) > 0 ? (
              <Select
                label={t('documents.doc.printTemplate')}
                value={printTemplate}
                options={[{ value: '', label: t('documents.doc.printTemplateAuto') }, ...(options.data?.templates ?? []).map((x) => ({ value: String(x.id), label: `${x.name} · ${x.language}` }))]}
                error={f.print_template}
                onChange={setPrintTemplate}
              />
            ) : null}
            {isOut ? (
              <Select
                label={t('finance.invoices.language')}
                value={language}
                options={LANGUAGES.map((l) => ({ value: l, label: l === '' ? t('finance.invoices.languageCompany') : t(`finance.invoices.languages.${l}`) }))}
                error={f.language}
                onChange={(v) => { setLanguage(v as InvoiceLanguage) }}
              />
            ) : null}
          </div>
          <div className="grid gap-3 md:grid-cols-4">
            <TextField label={t('finance.invoices.number')} disabled={invoice?.status === 'issued'} value={number} placeholder={t('finance.invoices.numberAuto')} error={f.number} onChange={(e) => { setNumber(e.target.value) }} />
            <DateInput label={t('finance.invoices.issuedOn')} required value={issueDate} error={f.issue_date} onChange={changeIssueDate} />
            <TextField label={t('finance.invoices.delayDays')} inputMode="numeric" value={delayValue} error={f.delay_days} onChange={(e) => { changeDelay(e.target.value) }} />
            <DateInput label={t('finance.invoices.dueDate')} value={dueValue} error={f.due_date} onChange={changeDue} />
          </div>
          <div className="grid gap-3 md:grid-cols-4">
            {isOut && legalEntities.data && legalEntities.data.length > 0 ? (
              <Select
                label={t('finance.invoices.executor')}
                value={legalValue}
                options={legalEntities.data.map((e) => ({ value: String(e.id), label: e.name }))}
                error={f.legal_entity}
                onChange={setLegalEntity}
              />
            ) : null}
            <TextField label={isOut ? t('finance.invoices.payer') : t('finance.invoices.carrier')} value={isOut ? (order?.client_name ?? '') : (trip?.carrier_name ?? '')} disabled readOnly />
            <TextField label={t('finance.invoices.currency')} value={currency} disabled readOnly />
            <Select
              label={t('finance.invoices.priceMode')}
              value={priceMode}
              options={[{ value: 'net', label: t('finance.invoices.priceNet') }, { value: 'gross', label: t('finance.invoices.priceGross') }]}
              onChange={(v) => { changePriceMode(v as PriceMode) }}
            />
            <Select
              label={t('finance.invoices.vatRate')}
              required
              value={vatId}
              placeholder="—"
              options={vatValues.values.map((v) => ({ value: String(v.id), label: v.name }))}
              error={f.vat_rate}
              onChange={changeVat}
            />
            {isOut && invoice === null ? (
              <Select
                label={t('finance.invoices.split')}
                value={split}
                placeholder={t('finance.invoices.splitNone')}
                options={splitOptions}
                hint={t('finance.invoices.splitHint')}
                error={f.split}
                fieldClassName="md:col-span-2"
                onChange={setSplit}
              />
            ) : null}
            {!isOut ? <TextField label={t('finance.invoices.externalNumber')} value={external} error={f.external_number} onChange={(e) => { setExternal(e.target.value) }} /> : null}
          </div>
          <TextArea label={t('finance.invoices.note')} rows={2} value={comment} error={f.comment} onChange={(e) => { setComment(e.target.value) }} />
          {isOut ? <Checkbox label={t('finance.invoices.noStamps')} checked={noStamps} onChange={(e) => { setNoStamps(e.target.checked) }} /> : null}
        </CardBody>
      </Card>

      <Card>
        <fieldset>
          <legend className="sr-only">{t('finance.invoices.lines')}</legend>
          <CardHeader
            title={t('finance.invoices.linesOfInvoice')}
            actions={rows.length > 0 ? <Button icon={Plus} onClick={pickAll}>{t('finance.invoices.pickAll')}</Button> : null}
          />
          <CardBody className="space-y-2">
            {(isOut ? orderQuery.isError : tripQuery.isError) ? <Banner kind="error">{errorMessage(isOut ? orderQuery.error : tripQuery.error, t)}</Banner> : null}
            {sourceOrders.length === 0 ? <p className="text-sm text-muted">{isOut ? t('finance.invoices.pickOrderFirst') : t('finance.invoices.pickTripFirst')}</p> : null}
            {linesLoading && sourceOrders.length > 0 ? <Spinner /> : null}
            {nothingToBill ? (
              <Banner kind="warning">
                <b>{t('finance.invoices.emptyLinesTitle')}</b> {t('finance.invoices.noLines')}
              </Banner>
            ) : null}
            {noExpense ? (
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm text-muted">{t('finance.invoices.noTripLines')}</p>
                <WriteButton icon={Plus} permission="finance.create" onClick={() => { setExpenseOpen(true) }}>{t('finance.tripExpense.button')}</WriteButton>
              </div>
            ) : null}
            {f.items ? <p role="alert" className="text-xs text-red-600 dark:text-red-400">{f.items}</p> : null}
            {rows.map(({ line, orderNumber }) => {
              const pick = picks[line.id]
              return (
                <div key={line.id} className="grid items-start gap-3 rounded-control border border-line bg-surface-2 p-3 md:grid-cols-[auto_1fr_10rem]">
                  <Checkbox
                    label={t('finance.invoices.include', { name: line.title })}
                    hideLabel
                    checked={pick?.checked ?? false}
                    onChange={(e) => { toggle(line, e.target.checked) }}
                  />
                  <TextField
                    label={`${t('finance.invoices.lineTitle')}: ${line.title}`}
                    hideLabel
                    disabled={!pick?.checked}
                    value={pick?.title ?? line.title}
                    error={f[`title.${String(line.id)}`]}
                    hint={`${orderNumber}${line.category ? ` · ${line.category}` : ''}`}
                    onChange={(e) => { patchPick(line.id, { title: e.target.value }) }}
                  />
                  <TextField
                    label={`${priceMode === 'gross' ? t('finance.invoices.amountGross') : t('finance.invoices.amountNet')}: ${line.title}`}
                    hideLabel
                    inputMode="decimal"
                    disabled={!pick?.checked}
                    value={pick?.amount ?? (priceMode === 'gross' ? netOf2(isOut ? line.income : line.expense) : isOut ? line.income : line.expense)}
                    error={f[`amount.${String(line.id)}`]}
                    onChange={(e) => { patchPick(line.id, { amount: e.target.value }) }}
                  />
                </div>
              )
            })}
            {manualRows.map((row, idx) => {
              const n = String(idx + 1)
              const k = `manual.${row.key}`
              return (
                <div key={row.key} className="grid items-start gap-3 rounded-control border border-line bg-surface-2 p-3 md:grid-cols-[1fr_6rem_6rem_9rem_9rem_auto]">
                  <TextField label={`${t('finance.invoices.manualTitle')} ${n}`} value={row.title} error={f[`${k}.title`]} onChange={(e) => { patchManual(row.key, { title: e.target.value }) }} />
                  <TextField label={`${t('finance.invoices.manualQuantity')} ${n}`} inputMode="decimal" value={row.quantity} onChange={(e) => { patchManual(row.key, { quantity: e.target.value }) }} />
                  <TextField label={`${t('finance.invoices.manualUnit')} ${n}`} value={row.unit} onChange={(e) => { patchManual(row.key, { unit: e.target.value }) }} />
                  <TextField label={`${priceMode === 'gross' ? t('finance.invoices.manualPriceGross') : t('finance.invoices.manualPriceNet')} ${n}`} inputMode="decimal" value={row.price} error={f[`${k}.price`]} onChange={(e) => { patchManual(row.key, { price: e.target.value }) }} />
                  <Select
                    label={`${t('finance.invoices.vatRate')} ${n}`}
                    value={row.vat}
                    placeholder={t('finance.invoices.manualVatDefault')}
                    options={vatValues.values.map((v) => ({ value: String(v.id), label: v.name }))}
                    onChange={(v) => { patchManual(row.key, { vat: v }) }}
                  />
                  <IconButton icon={Trash2} tone="danger" label={`${t('finance.invoices.manualRemove')} ${n}`} onClick={() => { setManualRows((rows) => rows.filter((r) => r.key !== row.key)) }} />
                </div>
              )
            })}
            <div>
              <Button icon={Plus} onClick={() => { setManualRows((rows) => [...rows, newManual()]) }}>{t('finance.invoices.manualAdd')}</Button>
            </div>
            <div role="group" aria-label={t('finance.invoices.totals')} className="ml-auto grid max-w-xs grid-cols-2 gap-x-3 gap-y-1 rounded-control bg-surface-2 p-3 text-sm">
              <span className="text-muted">{t('finance.invoices.net')}</span><span className="text-right tabular-nums">{money(totals.net, currency)}</span>
              <span className="text-muted">{t('finance.invoices.vat')}</span><span className="text-right tabular-nums">{money(totals.vat, currency)}</span>
              <span className="border-t border-line pt-1 font-semibold">{t('finance.invoices.totalWithVat')}</span><span className="border-t border-line pt-1 text-right font-semibold tabular-nums">{money(totals.gross, currency)}</span>
            </div>
          </CardBody>
        </fieldset>
      </Card>

      {expenseOpen && trip ? <TripExpenseDialog tripId={trip.id} currency={currency} onClose={() => { setExpenseOpen(false) }} /> : null}
    </form>
    <ConfirmDialog
      open={confirmClose}
      danger
      title={t('finance.invoices.discardTitle')}
      message={t('finance.invoices.discardMessage')}
      confirmLabel={t('finance.invoices.discardConfirm')}
      onCancel={() => { setConfirmClose(false) }}
      onConfirm={() => { setConfirmClose(false); onClose() }}
    />
    </Overlay>
  )
}

/**
 * Окно «Новый счёт» / «Править счёт»: широкое, прокрутка внутри, шапка и кнопки закреплены.
 * Несохранённые данные при закрытии подтверждаются. После сохранения вызывается onSaved (закрыть окно, открыть карточку).
 */
export function InvoiceFormDialog({ target, onClose, onSaved }: { target: InvoiceFormTarget | null; onClose: () => void; onSaved: (invoice: Invoice, created: boolean) => void }) {
  const { t } = useTranslation()
  const { hasModule } = useSession()
  const editId = target?.mode === 'edit' ? target.id : null
  const loaded = useInvoice(editId)
  if (!target) return null
  if (target.mode === 'edit') {
    if (loaded.isError || loaded.data?.status === 'cancelled') {
      return (
        <Overlay open title={t('finance.invoices.edit')} onClose={onClose}>
          <Banner kind={loaded.isError ? 'error' : 'info'}>{loaded.isError ? errorMessage(loaded.error, t) : t('finance.invoices.onlyDraftEditable')}</Banner>
        </Overlay>
      )
    }
    if (!loaded.data) return null
    const inv = loaded.data
    return <InvoiceForm key={`edit-${String(inv.id)}`} invoice={inv} direction={inv.direction} orderId={inv.order?.id ?? null} tripId={inv.trip?.id ?? null} onClose={onClose} onSaved={onSaved} />
  }
  const direction: InvoiceDirection = target.direction === 'in' && hasModule('forwarding') ? 'in' : 'out'
  return <InvoiceForm key={`new-${direction}-${String(target.orderId)}-${String(target.tripId)}`} invoice={null} direction={direction} orderId={target.orderId} tripId={target.tripId} onClose={onClose} onSaved={onSaved} />
}
