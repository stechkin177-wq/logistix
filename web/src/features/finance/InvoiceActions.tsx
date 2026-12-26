import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { useSession } from '../../shared/auth/useSession'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Dialog } from '../../shared/ui/Dialog'
import { EmptyState } from '../../shared/ui/EmptyState'
import { Spinner } from '../../shared/ui/Spinner'
import { WriteButton } from '../../shared/ui/WriteButton'
import { DocumentEditorDialog } from '../documents/DocumentPage'
import { useCapabilities } from '../documents/hooks'
import { downloadIssuedPdf } from '../documents/download'
import { ComposeMailDialog } from '../mail/ComposeMailDialog'
import { useMailStatus } from '../mail/hooks'
import { IconButton } from '../../shared/ui/IconButton'
import { Download, Mail, Plus, Printer } from '../../shared/ui/icons'
import { ensureInvoiceDocument } from './invoiceFiles'
import { invoiceLabel } from './StatusBadge'
import type { Invoice } from './types'
import { EditButton } from '../../shared/ui/IconButton'

/** Отправка счёта письмом: печатная форма уходит вложением; без ящика - понятное пустое состояние. */
export function SendInvoiceDialog({ invoice, onClose }: { invoice: Invoice; onClose: () => void }) {
  const { t } = useTranslation()
  const { configured, loading } = useMailStatus()
  const doc = useQuery({
    queryKey: ['finance', 'invoice-document', invoice.id, invoice.updated_at ?? ''],
    queryFn: async () => (await ensureInvoiceDocument(invoice)).doc,
    enabled: configured,
    retry: false,
    gcTime: 0,
  })
  if (loading || (configured && doc.isPending)) {
    return (
      <Dialog open title={t('finance.invoices.send.title')} onClose={onClose}>
        <Spinner label={t('common.loading')} />
      </Dialog>
    )
  }
  if (!configured) {
    return (
      <Dialog open title={t('mail.composeTitle')} onClose={onClose} footer={<Button onClick={onClose}>{t('common.close')}</Button>}>
        <EmptyState title={t('finance.invoices.send.noMailboxes')} hint={t('finance.invoices.send.noMailboxesHint')} />
      </Dialog>
    )
  }
  if (doc.isError || !doc.data) {
    return (
      <Dialog open title={t('finance.invoices.send.title')} onClose={onClose} footer={<Button onClick={onClose}>{t('common.close')}</Button>}>
        <Banner kind="error">{errorMessage(doc.error, t)}</Banner>
      </Dialog>
    )
  }
  const label = invoiceLabel(invoice, t)
  return (
    <ComposeMailDialog
      context={{ order: invoice.order?.id, client: invoice.client?.id, invoice: invoice.id }}
      defaults={{ subject: t('finance.invoices.send.subject', { number: label }), body: t('finance.invoices.send.body', { number: label }) }}
      attachments={[{ id: doc.data.id, name: doc.data.number || label }]}
      onClose={onClose}
    />
  )
}

/**
 * Кнопки счёта: Отправить, Печать, Скачать, Платёж, Изменить. «Отправить», «Печать» и «Скачать» - для счетов клиенту
 * (печатная форма), доступны при включённом модуле документов; платёж - у выставленного счёта с остатком.
 */
export function InvoiceActions({ invoice, onEdit, onPayment }: { invoice: Invoice; onEdit: () => void; onPayment: () => void }) {
  const { t } = useTranslation()
  const { hasPermission, hasModule } = useSession()
  const caps = useCapabilities()
  const mail = useMailStatus()
  const [busy, setBusy] = useState<'print' | 'download' | null>(null)
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const [editing, setEditing] = useState<number | null>(null)
  const issued = invoice.status === 'issued'
  const printable = invoice.direction === 'out' && issued && hasModule('documents') && hasPermission('documents.create')

  const run = async (kind: 'print' | 'download') => {
    setError('')
    setBusy(kind)
    try {
      const { doc, manualEdited, stale } = await ensureInvoiceDocument(invoice)
      // «Печать» открывает окно-редактор документа поверх страницы; «Скачать» - файл, но текст, правленый руками
      // и разошедшийся со счётом, сначала показывается в окне-редакторе с предупреждением
      if (kind === 'print' || (manualEdited && stale)) setEditing(doc.id)
      else await downloadIssuedPdf(doc, caps.data?.pdf_available === true)
    } catch (e) {
      setError(errorMessage(e, t))
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      {printable && mail.allowed ? <IconButton icon={Mail} label={t('finance.invoices.send.button')} onClick={() => { setSending(true) }} /> : null}
      {printable ? <IconButton icon={Printer} label={t('finance.invoices.print')} disabled={busy !== null} onClick={() => { void run('print') }} /> : null}
      {printable ? <IconButton icon={Download} label={t('finance.invoices.download')} disabled={busy !== null} onClick={() => { void run('download') }} /> : null}
      {issued && Number(invoice.balance) > 0 && hasPermission('finance.create') ? (
        <WriteButton variant="primary" icon={Plus} permission="finance.create" onClick={onPayment}>{t('finance.invoices.payment')}</WriteButton>
      ) : null}
      {invoice.status !== 'cancelled' ? <EditButton permission="finance.update" label={t('finance.invoices.edit')} onClick={onEdit} /> : null}
      {error ? <span role="alert" className="basis-full text-xs text-red-600 dark:text-red-400">{error}</span> : null}
      {editing !== null ? <DocumentEditorDialog id={editing} onClose={() => { setEditing(null) }} /> : null}
      {sending ? <SendInvoiceDialog invoice={invoice} onClose={() => { setSending(false) }} /> : null}
    </>
  )
}
