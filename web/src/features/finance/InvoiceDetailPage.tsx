import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams } from 'react-router'
import { ApiError, errorMessage } from '../../shared/api/errors'
import { useSession } from '../../shared/auth/useSession'
import { NO_ERRORS, serverErrors, type FormErrors } from '../../shared/forms/serverErrors'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Card, CardBody, CardHeader } from '../../shared/ui/Card'
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog'
import { DataTable, type Column } from '../../shared/ui/DataTable'
import { DateInput } from '../../shared/ui/DateInput'
import { DateTime } from '../../shared/ui/DateTime'
import { Dialog } from '../../shared/ui/Dialog'
import { EmptyState } from '../../shared/ui/EmptyState'
import { FormBanner } from '../../shared/ui/FormBanner'
import { Money } from '../../shared/ui/Money'
import { PageHeader } from '../../shared/ui/PageHeader'
import { ReceiptText } from '../../shared/ui/icons'
import { Spinner } from '../../shared/ui/Spinner'
import { TextField } from '../../shared/ui/TextField'
import { IssueDocumentButton } from '../documents/IssueDocumentButton'
import { InvoiceActions } from './InvoiceActions'
import { InvoiceFormDialog } from './InvoiceFormDialog'
import { useInvoiceFormParam } from './invoiceFormParam'
import { useUsers, userLabel } from '../../shared/users/useUsers'
import { Checkbox } from '../../shared/ui/Checkbox'
import { Select } from '../../shared/ui/Select'
import { WriteButton } from '../../shared/ui/WriteButton'
import { useCancelInvoice, useDeleteInvoice, useDeletePayment, useInvoice, useInvoicePayments, useIssueInvoice, useSaveInvoice } from './hooks'
import { computeTotalsByRate, vatPercent } from './invoiceMath'
import { OverrideDialog } from './OverrideDialog'
import { PaymentDialog } from './PaymentDialog'
import { StatusBadge, invoiceLabel } from './StatusBadge'
import type { Invoice, InvoiceItem, InvoiceLanguage, Payment } from './types'
import { DeleteButton, EditButton } from '../../shared/ui/IconButton'

export function LightEditDrawer({ invoice, onClose }: { invoice: Invoice; onClose: () => void }) {
  const { t } = useTranslation()
  const { users } = useUsers()
  const [form, setForm] = useState({
    due_date: invoice.due_date ?? '', external_number: invoice.external_number, comment: invoice.comment,
    language: invoice.language, no_stamps: invoice.no_stamps, composed_by: invoice.composed_by ? String(invoice.composed_by.id) : '',
  })
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS)
  const save = useSaveInvoice()
  const isOut = invoice.direction === 'out'
  const submit = () => {
    save.mutate(
      {
        id: invoice.id,
        body: {
          due_date: form.due_date || null, external_number: form.external_number.trim(), comment: form.comment.trim(),
          ...(isOut ? { language: form.language, no_stamps: form.no_stamps } : {}),
          composed_by: form.composed_by ? Number(form.composed_by) : null,
        },
      },
      { onSuccess: onClose, onError: (error) => { setErrors(serverErrors(error, t, (p) => /^(due_date|external_number|comment|language|composed_by|no_stamps)$/.test(p))) } },
    )
  }
  return (
    <Dialog fullOnMobile width="max-w-xl"
      open
      title={t('finance.invoices.editIssuedTitle')}
      onClose={onClose}
      busy={save.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>{t('common.cancel')}</Button>
          <WriteButton variant="primary" permission="finance.update" disabled={save.isPending} onClick={submit}>
            {save.isPending ? t('common.saving') : t('common.save')}
          </WriteButton>
        </>
      }
    >
      <form noValidate onSubmit={(e) => { e.preventDefault(); submit() }} className="space-y-3">
        <FormBanner message={errors.banner} />
        <DateInput label={t('finance.invoices.dueDate')} value={form.due_date} error={errors.fields.due_date} onChange={(v) => { setForm((x) => ({ ...x, due_date: v })) }} />
        {invoice.direction === 'in' ? (
          <TextField label={t('finance.invoices.externalNumber')} value={form.external_number} error={errors.fields.external_number} onChange={(e) => { setForm((x) => ({ ...x, external_number: e.target.value })) }} />
        ) : null}
        {users.length > 0 ? (
          <Select
            label={t('finance.invoices.composedBy')}
            value={form.composed_by}
            placeholder="—"
            options={users.map((u) => ({ value: String(u.user_id), label: userLabel(u) }))}
            error={errors.fields.composed_by}
            onChange={(v) => { setForm((x) => ({ ...x, composed_by: v })) }}
          />
        ) : null}
        {isOut ? (
          <Select
            label={t('finance.invoices.language')}
            value={form.language}
            options={(['', 'ru', 'en', 'kk'] as const).map((l) => ({ value: l, label: l === '' ? t('finance.invoices.languageCompany') : t(`finance.invoices.languages.${l}`) }))}
            error={errors.fields.language}
            onChange={(v) => { setForm((x) => ({ ...x, language: v as InvoiceLanguage })) }}
          />
        ) : null}
        <TextField label={t('finance.invoices.note')} value={form.comment} error={errors.fields.comment} onChange={(e) => { setForm((x) => ({ ...x, comment: e.target.value })) }} />
        {isOut ? <Checkbox label={t('finance.invoices.noStamps')} checked={form.no_stamps} onChange={(e) => { setForm((x) => ({ ...x, no_stamps: e.target.checked })) }} /> : null}
      </form>
    </Dialog>
  )
}

function PaymentsBlock({ invoice }: { invoice: Invoice }) {
  const { t } = useTranslation()
  const { hasPermission } = useSession()
  const payments = useInvoicePayments(invoice.id)
  const remove = useDeletePayment()
  const [toDelete, setToDelete] = useState<Payment | null>(null)
  const code = invoice.currency.code
  const columns: Column<Payment>[] = [
    { key: 'date', header: t('finance.payments.date'), cell: (p) => <DateTime value={p.date} dateOnly /> },
    { key: 'amount', header: t('finance.payments.amount'), align: 'right', cell: (p) => <Money value={p.amount} currency={code} /> },
    { key: 'method', header: t('finance.payments.method'), cell: (p) => t(`finance.payments.methods.${p.method}`) },
    ...(code === 'KZT' ? [] : [{ key: 'rate', header: t('finance.payments.rate'), align: 'right' as const, cell: (p: Payment) => <span className="tabular-nums" title={p.rate_date ? t('finance.payments.rateOn', { date: p.rate_date }) : undefined}>{Number(p.rate_to_kzt).toLocaleString('ru-RU', { maximumFractionDigits: 6 })}</span> }]),
    { key: 'ref', header: t('finance.payments.ref'), cell: (p) => p.payment_ref || '—' },
    { key: 'fx', header: t('finance.payments.fx'), align: 'right', cell: (p) => <Money value={p.fx_difference_kzt} /> },
    {
      key: 'actions',
      header: <span className="sr-only">{t('common.actions')}</span>,
      align: 'right',
      cell: (p) =>
        hasPermission('finance.delete') ? (
          <DeleteButton permission="finance.delete" label={t('finance.payments.deleteNamed', { date: p.date })} onClick={() => { setToDelete(p) }} />
        ) : null,
    },
  ]
  return (
    <Card aria-label={t('finance.invoices.payments')}>
      <CardHeader title={t('finance.invoices.payments')} />
      <DataTable
        bare
        caption={t('finance.invoices.payments')}
        columns={columns}
        rows={payments.data?.results}
        rowKey={(p) => p.id}
        loading={payments.isPending}
        error={payments.isError ? errorMessage(payments.error, t) : undefined}
        onRetry={() => { void payments.refetch() }}
        empty={<EmptyState title={t('finance.invoices.noPayments')} />}
      />
      <ConfirmDialog
        open={toDelete !== null}
        danger
        title={t('finance.payments.deleteTitle')}
        message={toDelete ? t('finance.payments.deleteMessage', { amount: toDelete.amount, date: toDelete.date }) : ''}
        confirmLabel={t('common.delete')}
        busy={remove.isPending}
        error={remove.isError ? errorMessage(remove.error, t) : undefined}
        onCancel={() => { setToDelete(null); remove.reset() }}
        onConfirm={() => { if (toDelete) remove.mutate(toDelete.id, { onSuccess: () => { setToDelete(null) } }) }}
      />
    </Card>
  )
}

export function InvoiceDetailPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const invoiceForm = useInvoiceFormParam()
  const { hasPermission } = useSession()
  const params = useParams()
  const id = /^\d{1,12}$/.test(params.id ?? '') ? Number(params.id) : null
  const query = useInvoice(id)
  const issue = useIssueInvoice()
  const cancel = useCancelInvoice()
  const remove = useDeleteInvoice()
  const [dialog, setDialog] = useState<'payment' | 'cancel' | 'delete' | 'edit' | 'override' | null>(null)
  const [error, setError] = useState<string | undefined>()
  const [overrideError, setOverrideError] = useState<string | undefined>()

  if (id === null || query.isError) {
    return <Banner kind="error">{query.isError ? errorMessage(query.error, t) : t('errors.notFound')}</Banner>
  }
  const invoice = query.data
  if (!invoice) return <Spinner />
  const code = invoice.currency.code
  const isDraft = invoice.status === 'draft'
  const isIssued = invoice.status === 'issued'
  // у черновика итоги на сервере ещё не зафиксированы (пишутся при выставлении): считаем из позиций, как в форме
  const totals = isDraft ? computeTotalsByRate(invoice.items.map((i) => ({ net: i.amount_net, percent: (i.manual && i.vat_rate ? vatPercent(i.vat_rate.code) : null) ?? vatPercent(invoice.vat_rate.code) ?? 0 }))) : invoice.totals

  const runIssue = (reason?: string) => {
    setError(undefined)
    setOverrideError(undefined)
    issue.mutate(
      { id: invoice.id, overrideReason: reason },
      {
        onSuccess: () => { setDialog(null) },
        onError: (e) => {
          if (e instanceof ApiError && e.code === 'credit_limit_exceeded' && !reason) setDialog('override')
          else if (reason) setOverrideError(errorMessage(e, t))
          else setError(errorMessage(e, t))
        },
      },
    )
  }

  const itemColumns: Column<InvoiceItem>[] = [
    { key: 'title', header: t('finance.invoices.lineTitle'), cell: (i) => i.title },
    ...(invoice.items.some((i) => i.manual)
      ? [
          { key: 'qty', header: t('finance.invoices.manualQuantity'), align: 'right' as const, cell: (i: InvoiceItem) => (i.manual ? `${String(Number(i.quantity))} ${i.unit}`.trim() : '') },
          { key: 'vat', header: t('finance.invoices.vatRate'), cell: (i: InvoiceItem) => (i.manual && i.vat_rate ? i.vat_rate.name : '') },
        ]
      : []),
    { key: 'amount', header: t('finance.invoices.amountNet'), align: 'right', cell: (i) => <Money value={i.amount_net} currency={code} /> },
  ]

  return (
    <div className="space-y-4">
      <PageHeader
        icon={ReceiptText}
        back={{ to: '/finance?tab=invoices', label: t('finance.invoices.backToList') }}
        title={invoiceLabel(invoice, t)}
        meta={
          <>
            <StatusBadge status={invoice.display_status} />
            <span className="text-xs text-muted">{t(`finance.direction.${invoice.direction}`)}</span>
          </>
        }
        actions={
          <>
          {isDraft ? (
            <>
              <EditButton permission="finance.update" label={t('finance.invoices.edit')} onClick={() => { invoiceForm.open({ mode: 'edit', id: invoice.id }) }} />
              <WriteButton variant="primary" permission="finance.update" disabled={issue.isPending} onClick={() => { runIssue() }}>{t('finance.invoices.issue')}</WriteButton>
              <DeleteButton permission="finance.delete" label={t('finance.invoices.deleteDraft')} onClick={() => { setDialog('delete') }} />
            </>
          ) : null}
          {isIssued ? (
            <>
              <InvoiceActions invoice={invoice} onEdit={() => { invoiceForm.open({ mode: 'edit', id: invoice.id }) }} onPayment={() => { setDialog('payment') }} />
              {invoice.direction === 'out' ? <IssueDocumentButton kind="act" source={{ invoice: invoice.id }} label={t('documents.kind.act')} /> : null}
              {hasPermission('finance.cancel_invoice') ? (
                <WriteButton permission="finance.cancel_invoice" onClick={() => { setDialog('cancel') }}>{t('finance.invoices.cancelInvoice')}</WriteButton>
              ) : null}
            </>
          ) : null}
          </>
        }
      />
      {error ? <Banner kind="error">{error}</Banner> : null}

      <Card>
        <CardBody>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm md:grid-cols-4">
          <div><dt className="text-xs text-muted">{invoice.client ? t('finance.invoices.client') : t('finance.invoices.carrier')}</dt><dd>{invoice.client?.name ?? invoice.carrier?.name}</dd></div>
          <div><dt className="text-xs text-muted">{t('finance.invoices.order')}</dt><dd>{invoice.order ? <Link className="name-link" to={`/orders/${String(invoice.order.id)}`}>{invoice.order.number}</Link> : '—'}</dd></div>
          <div><dt className="text-xs text-muted">{t('finance.invoices.trip')}</dt><dd>{invoice.trip?.number ?? '—'}</dd></div>
          <div><dt className="text-xs text-muted">{t('finance.invoices.externalNumber')}</dt><dd>{invoice.external_number || '—'}</dd></div>
          <div><dt className="text-xs text-muted">{t('finance.invoices.issueDate')}</dt><dd>{invoice.issue_date ? <DateTime value={invoice.issue_date} dateOnly /> : '—'}</dd></div>
          <div><dt className="text-xs text-muted">{t('finance.invoices.dueDate')}</dt><dd>{invoice.due_date ? <DateTime value={invoice.due_date} dateOnly /> : '—'}</dd></div>
          <div><dt className="text-xs text-muted">{t('finance.invoices.vatRate')}</dt><dd>{invoice.vat_rate.name}</dd></div>
          {invoice.contract ? <div><dt className="text-xs text-muted">{t('finance.invoices.contract')}</dt><dd>{invoice.contract.number}</dd></div> : null}
          {invoice.composed_by ? <div><dt className="text-xs text-muted">{t('finance.invoices.composedBy')}</dt><dd>{invoice.composed_by.name}</dd></div> : null}
          {invoice.legal_entity ? <div><dt className="text-xs text-muted">{t('finance.invoices.executor')}</dt><dd>{invoice.legal_entity.name}</dd></div> : null}
          {invoice.direction === 'out' ? <div><dt className="text-xs text-muted">{t('finance.invoices.language')}</dt><dd>{invoice.language ? t(`finance.invoices.languages.${invoice.language}`) : t('finance.invoices.languageCompany')}</dd></div> : null}
          {invoice.split ? <div><dt className="text-xs text-muted">{t('finance.invoices.split')}</dt><dd>{invoice.split.part === 1 ? t('finance.invoices.splitBefore') : t('finance.invoices.splitAfter')}</dd></div> : null}
          <div><dt className="text-xs text-muted">{t('finance.invoices.rateToKzt')}</dt><dd>{invoice.rate_to_kzt ? Number(invoice.rate_to_kzt).toLocaleString('ru-RU', { maximumFractionDigits: 6 }) : '—'}</dd></div>
        </dl>
        </CardBody>
      </Card>


      <Card aria-label={t('finance.invoices.items')}>
        <CardHeader title={t('finance.invoices.items')} />
        <DataTable bare caption={t('finance.invoices.items')} columns={itemColumns} rows={invoice.items} rowKey={(i) => i.id} />
        <CardBody className="space-y-3 border-t border-line">
        <dl className="ml-auto grid max-w-xs grid-cols-2 gap-x-3 gap-y-1 text-sm">
          <dt>{t('finance.invoices.net')}</dt><dd className="text-right"><Money value={totals.net} currency={code} /></dd>
          <dt>{t('finance.invoices.vat')}</dt><dd className="text-right"><Money value={totals.vat} currency={code} /></dd>
          <dt className="font-semibold">{t('finance.invoices.gross')}</dt><dd className="text-right font-semibold"><Money value={totals.gross} currency={code} /></dd>
          {isDraft || invoice.status === 'cancelled' ? null : (
            <>
              <dt>{t('finance.invoices.paid')}</dt><dd className="text-right"><Money value={invoice.paid} currency={code} /></dd>
              <dt>{t('finance.invoices.balance')}</dt><dd className="text-right"><Money value={invoice.balance} currency={code} /></dd>
            </>
          )}
        </dl>
        {invoice.comment ? <p className="text-sm text-muted">{invoice.comment}</p> : null}
        </CardBody>
      </Card>

      {invoice.status !== 'draft' ? <PaymentsBlock invoice={invoice} /> : null}

      <InvoiceFormDialog target={invoiceForm.target} onClose={invoiceForm.close} onSaved={(saved, created) => { invoiceForm.close(); if (created) void navigate(`/finance/invoices/${String(saved.id)}`) }} />
      {dialog === 'payment' ? <PaymentDialog invoice={invoice} onClose={() => { setDialog(null) }} /> : null}
      {dialog === 'edit' ? <LightEditDrawer invoice={invoice} onClose={() => { setDialog(null) }} /> : null}
      {dialog === 'override' ? (
        <OverrideDialog
          canOverride={hasPermission('finance.override_limit')}
          busy={issue.isPending}
          error={overrideError}
          onConfirm={(reason) => { runIssue(reason) }}
          onCancel={() => { setDialog(null); setOverrideError(undefined) }}
        />
      ) : null}
      <ConfirmDialog
        open={dialog === 'cancel'}
        danger
        title={t('finance.invoices.cancelTitle')}
        message={t('finance.invoices.cancelMessage', { number: invoice.number })}
        confirmLabel={t('finance.invoices.cancelInvoice')}
        busy={cancel.isPending}
        error={cancel.isError ? errorMessage(cancel.error, t) : undefined}
        onCancel={() => { setDialog(null); cancel.reset() }}
        onConfirm={() => { cancel.mutate(invoice.id, { onSuccess: () => { setDialog(null) } }) }}
      />
      <ConfirmDialog
        open={dialog === 'delete'}
        danger
        title={t('finance.invoices.deleteTitle')}
        message={t('finance.invoices.deleteMessage')}
        confirmLabel={t('common.delete')}
        busy={remove.isPending}
        error={remove.isError ? errorMessage(remove.error, t) : undefined}
        onCancel={() => { setDialog(null); remove.reset() }}
        onConfirm={() => { remove.mutate(invoice.id, { onSuccess: () => { void navigate('/finance?tab=invoices') } }) }}
      />
    </div>
  )
}
