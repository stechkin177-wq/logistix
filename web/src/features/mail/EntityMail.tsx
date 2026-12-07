import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { Badge } from '../../shared/ui/Badge'
import { Banner } from '../../shared/ui/Banner'
import { Card, CardHeader } from '../../shared/ui/Card'
import { DateTime } from '../../shared/ui/DateTime'
import { EmptyState } from '../../shared/ui/EmptyState'
import { Mail } from '../../shared/ui/icons'
import { Spinner } from '../../shared/ui/Spinner'
import { useMailMessages } from './hooks'
import { MailViewDialog, STATE_TONE } from './MailViewDialog'
import type { MailMessage } from './types'

/** Вкладка «Письма» в карточке заказа, клиента или перевозчика: переписка по записи (писать - кнопкой в шапке карточки). */
export function EntityMail({ source, hint }: { source: { order?: number; client?: number; carrier?: number; trip?: number }; hint?: string }) {
  const { t } = useTranslation()
  const list = useMailMessages({ page: 1, ...source })
  const [opened, setOpened] = useState<MailMessage | null>(null)
  const rows = list.data?.results ?? []
  return (
    <Card>
      <CardHeader title={t('mail.tabTitle')} hint={hint} />
      {list.isPending ? <div className="p-4"><Spinner label={t('common.loading')} /></div> : null}
      {list.isError ? <div className="p-4"><Banner kind="error">{errorMessage(list.error, t)}</Banner></div> : null}
      {list.data && rows.length === 0 ? <EmptyState icon={Mail} title={t('mail.tabEmpty')} hint={t('mail.tabEmptyHint')} /> : null}
      {rows.length > 0 ? (
        <ul className="divide-y divide-line text-sm">
          {rows.map((m) => (
            <li key={m.id}>
              <button type="button" className="flex w-full flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 text-left hover:bg-surface-2" onClick={() => { setOpened(m) }}>
                <span className="min-w-0">
                  <span className="font-medium">{m.subject}</span>
                  <span className="block truncate text-xs text-muted">{m.to.join(', ')} · <DateTime value={m.sent_at ?? m.created_at} /></span>
                </span>
                <Badge tone={STATE_TONE[m.state]}>{t(`mail.states.${m.state}`)}</Badge>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {opened ? <MailViewDialog message={opened} onClose={() => { setOpened(null) }} /> : null}
    </Card>
  )
}
