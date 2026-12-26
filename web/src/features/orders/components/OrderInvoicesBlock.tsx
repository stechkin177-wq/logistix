import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import { errorMessage } from '../../../shared/api/errors'
import { useSession } from '../../../shared/auth/useSession'
import { useFormat } from '../../../shared/format/useFormat'
import { Card, CardBody, CardHeader } from '../../../shared/ui/Card'
import { Banner } from '../../../shared/ui/Banner'
import { Money } from '../../../shared/ui/Money'
import { Spinner } from '../../../shared/ui/Spinner'
import { useInvoices } from '../../finance/hooks'
import { InvoiceFormDialog } from '../../finance/InvoiceFormDialog'
import { fromCents, toCents } from '../../finance/invoiceMath'
import { StatusBadge, invoiceLabel } from '../../finance/StatusBadge'
import type { InvoiceListFilters } from '../../finance/types'
import type { Order } from '../types'

const sum = (values: string[]) => fromCents(values.reduce((acc, v) => acc + (toCents(v) ?? 0n), 0n))

/** На телефоне подпись и сумма в строку, на компьютере - колонкой. */
const ROW = 'max-sm:flex max-sm:justify-between max-sm:gap-4'

/** Счета заказа: выставлено / доход / оплачено, список со ссылками и кнопка «Выставить счёт». Только для finance.view. */
export function OrderInvoicesBlock({ order, currency }: { order: Order; currency: string }) {
  const { t } = useTranslation()
  const { hasPermission } = useSession()
  const navigate = useNavigate()
  const { money } = useFormat()
  const [formOpen, setFormOpen] = useState(false)
  const filters: InvoiceListFilters = {
    direction: 'out', status: '', client: null, carrier: null, order: order.id, date_from: '', date_to: '', search: '', page: 1, pageSize: 100,
  }
  const list = useInvoices(filters, hasPermission('finance.view'))
  if (!hasPermission('finance.view')) return null
  const invoices = list.data?.results ?? []
  const active = invoices.filter((i) => i.status === 'issued')
  const net = sum(active.map((i) => i.totals.net))
  const withVat = active.some((i) => Number(i.totals.vat) > 0)

  return (
    <Card aria-label={t('finance.orderBlock.title')}>
      <CardHeader
        title={t('finance.orderBlock.title')}
        actions={
          hasPermission('finance.create') ? (
            <button type="button" className="text-sm font-medium text-brand-700 hover:underline dark:text-brand-300" onClick={() => { setFormOpen(true) }}>
              {t('finance.orderBlock.new')}
            </button>
          ) : null
        }
      />
      <CardBody className="space-y-3">
        {list.isPending ? <Spinner /> : null}
        {list.isError ? <Banner kind="error">{errorMessage(list.error, t)}</Banner> : null}
        {list.data ? (
          <>
            <dl className="grid gap-3 text-sm max-sm:gap-2 sm:grid-cols-3">
              <div className={ROW}><dt className="text-xs text-muted max-sm:text-sm">{t('finance.orderBlock.invoiced')}</dt><dd className="font-medium max-sm:text-right"><Money value={sum(active.map((i) => i.totals.gross))} currency={currency} />{withVat ? <span className="block text-xs font-normal text-muted">{t('finance.orderBlock.netOf', { value: money(net, currency) })}</span> : null}</dd></div>
              <div className={ROW}><dt className="text-xs text-muted max-sm:text-sm">{t('finance.orderBlock.income')}</dt><dd className="font-medium"><Money value={order.revenue} currency={currency} /></dd></div>
              <div className={ROW}><dt className="text-xs text-muted max-sm:text-sm">{t('finance.orderBlock.paid')}</dt><dd className="font-medium"><Money value={sum(active.map((i) => i.paid))} currency={currency} /></dd></div>
            </dl>
            {invoices.length === 0 ? (
              <p className="text-sm text-muted">{t('finance.orderBlock.empty')}</p>
            ) : (
              <ul className="divide-y divide-line text-sm">
                {invoices.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center gap-2 py-2">
                    <Link className="name-link" to={`/finance/invoices/${String(i.id)}`}>{invoiceLabel(i, t)}</Link>
                    <StatusBadge status={i.display_status} />
                    <Money value={i.totals.gross} currency={currency} />
                    <span className="text-xs text-muted">{t('finance.invoices.balance')}: <Money value={i.balance} currency={currency} /></span>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : null}
      </CardBody>
      <InvoiceFormDialog
        target={formOpen ? { mode: 'new', direction: 'out', orderId: order.id, tripId: null } : null}
        onClose={() => { setFormOpen(false) }}
        onSaved={(saved) => { setFormOpen(false); void navigate(`/finance/invoices/${String(saved.id)}`) }}
      />
    </Card>
  )
}
