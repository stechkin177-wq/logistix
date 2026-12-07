import { useTranslation } from 'react-i18next'
import { api } from '../../shared/api/client'
import { errorMessage } from '../../shared/api/errors'
import { saveBlob } from '../../shared/api/saveBlob'
import { Badge } from '../../shared/ui/Badge'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Dialog } from '../../shared/ui/Dialog'
import { pushToast } from '../../shared/ui/toast'
import { formatSize } from './mailText'
import type { MailMessage, MailState } from './types'

export const STATE_TONE: Record<MailState, 'neutral' | 'success' | 'warning'> = { draft: 'neutral', sent: 'success', failed: 'warning' }

/** Открытое письмо: адресаты, текст, причина ошибки, вложения (файлы с диска скачиваются). */
export function MailViewDialog({ message, onClose }: { message: MailMessage; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const fmt = (iso: string) => new Date(iso).toLocaleString(i18n.language === 'kk' ? 'kk-KZ' : 'ru-RU')
  const download = (id: number, name: string) => {
    api.download(`/mail/uploads/${String(id)}/file/`)
      .then(({ blob }) => { saveBlob(blob, name) })
      .catch((e: unknown) => { pushToast('error', errorMessage(e, t)) })
  }
  return (
    <Dialog open title={message.subject} onClose={onClose} footer={<Button onClick={onClose}>{t('common.close')}</Button>}>
      <div className="space-y-3 text-sm">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          {message.from_email ? <><dt className="text-muted">{t('mail.fromLine')}</dt><dd className="break-all">{message.from_email}</dd></> : null}
          <dt className="text-muted">{t('mail.to')}</dt><dd className="break-all">{message.to.join(', ')}</dd>
          {message.cc.length > 0 ? <><dt className="text-muted">{t('mail.cc')}</dt><dd className="break-all">{message.cc.join(', ')}</dd></> : null}
          {message.bcc.length > 0 ? <><dt className="text-muted">{t('mail.bcc')}</dt><dd className="break-all">{message.bcc.join(', ')}</dd></> : null}
          <dt className="text-muted">{t('mail.date')}</dt><dd>{fmt(message.sent_at ?? message.created_at)}</dd>
          <dt className="text-muted">{t('mail.author')}</dt><dd>{message.created_by_name}</dd>
          <dt className="text-muted">{t('mail.state')}</dt><dd><Badge tone={STATE_TONE[message.state]}>{t(`mail.states.${message.state}`)}</Badge></dd>
        </dl>
        {message.state === 'failed' && message.error ? <Banner kind="warning">{message.error}</Banner> : null}
        <div className="whitespace-pre-wrap rounded-control border border-line bg-surface-2 p-3">{message.body || '—'}</div>
        {message.attachments.length > 0 ? (
          <div>
            <p className="text-muted">{t('mail.attachments')}</p>
            <ul className="mt-1 space-y-1">
              {message.attachments.map((a) => (
                <li key={a.id}>
                  {a.kind === 'file' ? (
                    <button type="button" className="name-link" aria-label={t('mail.download', { name: a.filename })} onClick={() => { download(a.id, a.filename) }}>{a.filename}</button>
                  ) : a.filename}
                  {a.size > 0 ? <span className="text-muted"> ({formatSize(a.size)})</span> : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </Dialog>
  )
}
