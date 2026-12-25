import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useFormat } from '../../shared/format/useFormat'
import { IconButton } from '../../shared/ui/IconButton'
import { Mail } from '../../shared/ui/icons'
import { ComposeMailDialog } from './ComposeMailDialog'
import { useMailStatus } from './hooks'

export interface MailableDocument {
  id: number
  number: string
  client: { id: number } | null
  order: { id: number } | null
  trip: { id: number } | null
  invoice: { id: number } | null
}

/** Конверт «Отправить письмом» у документа (зелёный, если уже отправляли): документ уходит вложением, адреса контрагента подставляются сами. */
export function SendDocumentMail({ doc, sentAt, size = 'sm' }: { doc: MailableDocument; sentAt?: string | null; size?: 'sm' | 'md' }) {
  const { t } = useTranslation()
  const { date } = useFormat()
  const { allowed, configured } = useMailStatus()
  const [open, setOpen] = useState(false)
  if (!allowed) return null
  const label = doc.number || String(doc.id)
  return (
    <>
      <IconButton
        icon={Mail}
        size={size}
        disabled={!configured}
        className={sentAt ? 'text-emerald-600 dark:text-emerald-400' : ''}
        title={!configured ? t('mail.notConfigured') : sentAt ? `${t('documents.issued.mailSent')} ${date(sentAt)}` : t('mail.sendByMail')}
        label={t('mail.sendByMailNamed', { number: label })}
        onClick={() => { setOpen(true) }}
      />
      {open ? (
        <ComposeMailDialog
          context={{ document: doc.id, order: doc.order?.id, client: doc.client?.id, trip: doc.trip?.id, invoice: doc.invoice?.id }}
          defaults={{ subject: t('mail.documentSubject', { number: label }), body: t('mail.documentBody', { number: label }) }}
          attachments={[{ id: doc.id, name: label }]}
          onClose={() => { setOpen(false) }}
        />
      ) : null}
    </>
  )
}
