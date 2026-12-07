import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DateTime } from '../../shared/ui/DateTime'
import { Button } from '../../shared/ui/Button'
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

/** «Отправить письмом» в строке документа: документ уходит вложением, адреса контрагента подставляются сами. */
export function SendDocumentMail({ doc, sentAt }: { doc: MailableDocument; sentAt?: string | null }) {
  const { t } = useTranslation()
  const { allowed, configured } = useMailStatus()
  const [open, setOpen] = useState(false)
  if (!allowed) return null
  const label = doc.number || String(doc.id)
  return (
    <>
      {sentAt ? <span className="text-xs text-muted">{t('documents.issued.mailSent')} <DateTime value={sentAt} dateOnly /></span> : null}
      <Button icon={Mail} disabled={!configured} title={configured ? undefined : t('mail.notConfigured')} aria-label={t('mail.sendByMailNamed', { number: label })} onClick={() => { setOpen(true) }}>
        {t('mail.sendByMail')}
      </Button>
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
