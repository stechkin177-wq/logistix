import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import { errorMessage } from '../../shared/api/errors'
import { useSession } from '../../shared/auth/useSession'
import { toInputDateTime } from '../../shared/format/datetime'
import { useFormat } from '../../shared/format/useFormat'
import { Banner } from '../../shared/ui/Banner'
import { Card, CardBody } from '../../shared/ui/Card'
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog'
import { EmptyState } from '../../shared/ui/EmptyState'
import { Money } from '../../shared/ui/Money'
import { Plus, ReceiptText } from '../../shared/ui/icons'
import { Spinner } from '../../shared/ui/Spinner'
import { WriteButton } from '../../shared/ui/WriteButton'
import { useDeleteInvoice, useInvoices } from './hooks'
import { InvoiceActions } from './InvoiceActions'
import { daysBetween } from './invoiceMath'
import { LightEditDrawer } from './InvoiceDetailPage'
import { InvoiceFormDialog, type InvoiceFormTarget } from './InvoiceFormDialog'
import { PaymentDialog } from './PaymentDialog'
import { StatusBadge, invoiceLabel } from './StatusBadge'
import type { Invoice, InvoiceDirection, InvoiceListFilters } from './types'
import { DeleteButton, EditButton } from '../../shared/ui/IconButton'

type Kind = InvoiceDirection

export const orderInvoiceFilters = (orderId: number): InvoiceListFilters => ({
  direction: '', status: '', client: null, carrier: null, order: orderId, date_from: '', date_to: '', search: '', page: 1, pageSize: 100,
})

function InvoiceCard({ invoice, today, onEdit, onPayment, onDelete }: { invoice: Invoice; today: string; onEdit: () => void; onPayment: () => void; onDelete: () => void }) {
  const { t } = useTranslation()
  const { date } = useFormat()
  const code = invoice.currency.code
  const draft = invoice.status === 'draft'
  const overdueDays = invoice.display_status === 'overdue' && invoice.due_date ? Math.max(0, daysBetween(invoice.due_date, today) ?? 0) : 0
  const party = invoice.client?.name ?? invoice.carrier?.name ?? ''
  return (
    <Card aria-label={invoiceLabel(invoice, t)}>
      <CardBody className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Link className="text-sm name-link" to={`/finance/invoices/${String(invoice.id)}`}>
                {t('finance.orderInvoices.numberLabel', { number: invoiceLabel(invoice, t) })}
              </Link>
              <StatusBadge status={invoice.display_status} />
              {overdueDays > 0 ? <span className="text-xs text-red-600 dark:text-red-400">{t('finance.orderInvoices.overdueDays', { count: overdueDays })}</span> : null}
              {invoice.split ? <span className="text-xs text-muted">{invoice.split.part === 1 ? t('finance.invoices.splitBefore') : t('finance.invoices.splitAfter')}</span> : null}
            </div>
            <p className="text-xs text-muted">
              {invoice.issue_date ? t('finance.orderInvoices.issuedOn', { date: date(invoice.issue_date) }) : t('finance.orderInvoices.draft')}
              {invoice.due_date ? ` · ${t('finance.orderInvoices.payBy', { date: date(invoice.due_date) })}` : ''}
              {party ? ` · ${party}` : ''}
            </p>
          </div>
          <div className="text-right">
            <p className="text-lg font-semibold tabular-nums"><Money value={invoice.totals.gross} currency={code} /></p>
            {draft ? null : (
              <p className="text-xs text-muted">
                {t('finance.orderInvoices.paidLine')} <Money value={invoice.paid} currency={code} /> · {t('finance.invoices.balance').toLowerCase()} <Money value={invoice.balance} currency={code} />
              </p>
            )}
          </div>
        </div>
        <ul className="divide-y divide-line text-sm">
          {invoice.items.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-1">
              <span>{i.title}</span>
              <span className="text-muted tabular-nums"><Money value={i.amount_net} currency={code} /></span>
            </li>
          ))}
        </ul>
        <p className="flex justify-end gap-2 text-xs text-muted">
          <span>{t('finance.orderInvoices.includingVat')}</span><Money value={invoice.totals.vat} currency={code} />
        </p>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {draft ? (
            <EditButton permission="finance.update" label={t('finance.invoices.edit')} onClick={onEdit} />
          ) : (
            <InvoiceActions invoice={invoice} onEdit={onEdit} onPayment={onPayment} />
          )}
          {draft ? <DeleteButton permission="finance.delete" label={t('finance.orderInvoices.deleteInvoice')} onClick={onDelete} /> : null}
        </div>
      </CardBody>
    </Card>
  )
}

/**
 * Вкладка «Счета» заказа: «Выписанные клиенту» и «Полученные от перевозчика». Строки берутся из услуг заказа и дальше
 * правятся: в счёт клиенту идёт своё название. Выставленная услуга второй раз не предложится.
 */
export function OrderInvoicesPanel({ orderId }: { orderId: number }) {
  const { t } = useTranslation()
  const { hasPermission, session } = useSession()
  const today = toInputDateTime(new Date().toISOString(), session?.company.timezone).slice(0, 10)
  const navigate = useNavigate()
  const [kind, setKind] = useState<Kind>('out')
  const list = useInvoices(orderInvoiceFilters(orderId))
  const remove = useDeleteInvoice()
  const [payFor, setPayFor] = useState<Invoice | null>(null)
  const [formTarget, setFormTarget] = useState<InvoiceFormTarget | null>(null)
  const [editFor, setEditFor] = useState<Invoice | null>(null)
  const [toDelete, setToDelete] = useState<Invoice | null>(null)
  const all = list.data?.results ?? []
  const rows = all.filter((i) => i.direction === kind)
  const count = (k: Kind) => all.filter((i) => i.direction === k).length
  const newTarget: InvoiceFormTarget = { mode: 'new', direction: kind, orderId: kind === 'out' ? orderId : null, tripId: null }

  return (
    <section className="space-y-3" aria-label={t('finance.orderInvoices.title')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="tablist" aria-label={t('finance.orderInvoices.title')} className="inline-flex rounded-control border border-line bg-surface-2 p-0.5 text-sm">
          {(['out', 'in'] as const).map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={kind === k}
              onClick={() => { setKind(k) }}
              className={`rounded-control px-3 py-1 ${kind === k ? 'bg-surface font-medium shadow-sm' : 'text-muted hover:text-ink'}`}
            >
              {t(`finance.orderInvoices.kind.${k}`)} <span className="text-xs text-muted">{count(k)}</span>
            </button>
          ))}
        </div>
        {hasPermission('finance.create') ? (
          <WriteButton variant="primary" icon={Plus} permission="finance.create" onClick={() => { setFormTarget(newTarget) }}>
            {kind === 'out' ? t('finance.orderInvoices.new') : t('finance.invoices.newIn')}
          </WriteButton>
        ) : null}
      </div>
      <p className="text-xs text-muted">{kind === 'out' ? t('finance.orderInvoices.hintOut') : t('finance.orderInvoices.hintIn')}</p>
      {list.isPending ? <Spinner /> : null}
      {list.isError ? <Banner kind="error">{errorMessage(list.error, t)}</Banner> : null}
      {list.data && rows.length === 0 ? (
        <Card><EmptyState icon={ReceiptText} title={kind === 'out' ? t('finance.orderInvoices.emptyOut') : t('finance.orderInvoices.emptyIn')} hint={kind === 'out' ? t('finance.orderInvoices.emptyOutHint') : t('finance.orderInvoices.emptyInHint')} /></Card>
      ) : null}
      <div className="space-y-3">
        {rows.map((i) => (
          <InvoiceCard
            key={i.id}
            invoice={i}
            today={today}
            onEdit={() => { if (i.status === 'draft') setFormTarget({ mode: 'edit', id: i.id }); else setEditFor(i) }}
            onPayment={() => { setPayFor(i) }}
            onDelete={() => { setToDelete(i) }}
          />
        ))}
      </div>
      <InvoiceFormDialog target={formTarget} onClose={() => { setFormTarget(null) }} onSaved={(saved, created) => { setFormTarget(null); if (created) void navigate(`/finance/invoices/${String(saved.id)}`) }} />
      {payFor ? <PaymentDialog invoice={payFor} onClose={() => { setPayFor(null) }} /> : null}
      {editFor ? <LightEditDrawer invoice={editFor} onClose={() => { setEditFor(null) }} /> : null}
      <ConfirmDialog
        open={toDelete !== null}
        danger
        title={t('finance.invoices.deleteTitle')}
        message={t('finance.invoices.deleteMessage')}
        confirmLabel={t('common.delete')}
        busy={remove.isPending}
        error={remove.isError ? errorMessage(remove.error, t) : undefined}
        onCancel={() => { setToDelete(null); remove.reset() }}
        onConfirm={() => { if (toDelete) remove.mutate(toDelete.id, { onSuccess: () => { setToDelete(null) } }) }}
      />
    </section>
  )
}
