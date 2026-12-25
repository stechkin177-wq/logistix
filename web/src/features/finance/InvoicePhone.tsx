import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { DateTime } from '../../shared/ui/DateTime'
import { useMailRecipients, useMailStatus } from '../mail/hooks'
import { invoiceTotals } from './invoiceMath'
import { useShortMoney } from './profit'
import type { Invoice } from './types'

function Line({ label, children, strong = false }: { label: ReactNode; children: ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5 text-sm">
      <dt className="min-w-0 text-muted [overflow-wrap:anywhere]">{label}</dt>
      <dd className={`max-w-[65%] shrink-0 text-right tabular-nums [overflow-wrap:anywhere] ${strong ? 'font-bold' : 'font-medium'}`}>{children}</dd>
    </div>
  )
}

/** Счёт на телефоне: кому и сколько - крупно, ниже позиции, НДС, срок и адрес письма. Пустые поля не показываем. */
export function InvoicePhone({ invoice }: { invoice: Invoice }) {
  const { t } = useTranslation()
  const short = useShortMoney()
  const mail = useMailStatus()
  const isOut = invoice.direction === 'out'
  const to = useMailRecipients({ client: invoice.client?.id }, isOut && mail.allowed && invoice.client !== null).data?.to ?? []
  const totals = invoiceTotals(invoice)
  const code = invoice.currency.code
  return (
    <section className="rounded-card border border-line bg-surface px-4 pb-2 pt-4 shadow-card">
      <p className="text-sm font-semibold">{invoice.client?.name ?? invoice.carrier?.name}</p>
      <p className="mt-1 whitespace-nowrap text-3xl font-bold tracking-tight tabular-nums">{short(totals.gross, code)}</p>
      <p className="text-[13px] text-muted">{Number(totals.vat) > 0 ? t('finance.ready.withVat', { value: short(totals.vat, code) }) : invoice.vat_rate.name}</p>
      <dl className="mt-3 divide-y divide-line border-t border-line">
        {invoice.items.map((i) => <Line key={i.id} label={i.title}>{short(i.amount_net, code)}</Line>)}
        {Number(totals.vat) > 0 ? <Line label={invoice.vat_rate.name}>{short(totals.vat, code)}</Line> : null}
        {invoice.status === 'issued' ? <Line label={t('finance.invoices.paid')}>{short(invoice.paid, code)}</Line> : null}
        {invoice.status === 'issued' ? <Line label={t('finance.invoices.balance')} strong>{short(invoice.balance, code)}</Line> : null}
        {invoice.order ? <Line label={t('finance.invoices.order')}><Link className="name-link" to={`/orders/${String(invoice.order.id)}`}>{invoice.order.number}</Link></Line> : null}
        {invoice.trip ? <Line label={t('finance.invoices.trip')}><Link className="name-link" to={`/trips/${String(invoice.trip.id)}`}>{invoice.trip.number}</Link></Line> : null}
        {invoice.external_number ? <Line label={t('finance.invoices.externalNumber')}>{invoice.external_number}</Line> : null}
        {invoice.contract ? <Line label={t('finance.invoices.contract')}>{invoice.contract.number}</Line> : null}
        {invoice.issue_date ? <Line label={t('finance.invoices.issueDate')}><DateTime value={invoice.issue_date} dateOnly /></Line> : null}
        {invoice.due_date ? <Line label={t('finance.ready.payUntil')}><DateTime value={invoice.due_date} dateOnly /></Line> : null}
        {code !== 'KZT' && invoice.rate_to_kzt ? <Line label={t('finance.invoices.rateToKzt')}>{Number(invoice.rate_to_kzt).toLocaleString('ru-RU', { maximumFractionDigits: 6 })}</Line> : null}
        {invoice.legal_entity ? <Line label={t('finance.invoices.executor')}>{invoice.legal_entity.name}</Line> : null}
        {invoice.composed_by ? <Line label={t('finance.invoices.composedBy')}>{invoice.composed_by.name}</Line> : null}
        {invoice.split ? <Line label={t('finance.invoices.split')}>{invoice.split.part === 1 ? t('finance.invoices.splitBefore') : t('finance.invoices.splitAfter')}</Line> : null}
        {to[0] ? <Line label={t('finance.ready.to')}>{to[0]}</Line> : null}
      </dl>
      {invoice.comment ? <p className="border-t border-line py-2.5 text-sm text-muted">{invoice.comment}</p> : null}
    </section>
  )
}
