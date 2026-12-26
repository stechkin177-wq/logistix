import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../shared/ui/Button'
import { ConfirmDialog } from '../../../shared/ui/ConfirmDialog'
import { IconButton } from '../../../shared/ui/IconButton'
import { CloudOff, Trash2 } from '../../../shared/ui/icons'
import { useOffline } from './context'
import type { QueueItem } from './store'

function label(item: QueueItem, t: (k: string, o?: Record<string, string>) => string): string {
  return item.kind === 'report' ? t('driver.offline.report', { number: item.tripNumber }) : t(item.kind === 'reportPhoto' ? 'driver.offline.reportPhoto' : 'driver.offline.photo')
}

/** Полоса над содержимым: что ещё не ушло на сервер, кнопка «Отправить сейчас», у отказанных - значок корзины с вопросом. */
export function OfflineBanner() {
  const { t } = useTranslation()
  const { items, syncing, online, sync, discard, retry } = useOffline()
  const [ask, setAsk] = useState<QueueItem | null>(null)
  if (items.length === 0 && online) return null
  const waiting = items.filter((i) => !i.error)
  const failed = items.filter((i) => i.error)
  return (
    <div className="shrink-0 space-y-1 border-b border-line bg-amber-50 px-4 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100" role="status" data-testid="offline-banner">
      {!online ? <p className="flex items-center gap-2 font-medium"><CloudOff className="size-4" aria-hidden="true" />{t('driver.offline.noConnection')}</p> : null}
      {waiting.length > 0 ? (
        <div className="flex items-center justify-between gap-2">
          <span>{t('driver.offline.waiting', { count: waiting.length })}</span>
          <Button disabled={syncing} onClick={() => { void sync() }}>{syncing ? t('driver.offline.sending') : t('driver.offline.sendNow')}</Button>
        </div>
      ) : null}
      {failed.map((item) => (
        <div key={item.id} className="flex items-center justify-between gap-2">
          <span className="min-w-0">{label(item, t)}: {item.error}</span>
          <span className="flex shrink-0 gap-1">
            <Button onClick={() => { void retry(item.id) }}>{t('driver.offline.retry')}</Button>
            <IconButton icon={Trash2} tone="danger" label={t('driver.offline.discard')} onClick={() => { setAsk(item) }} />
          </span>
        </div>
      ))}
      <ConfirmDialog open={ask !== null} danger title={t('driver.offline.discardTitle')} message={ask ? t('driver.offline.discardText', { name: label(ask, t) }) : ''} confirmLabel={t('driver.offline.discard')}
        onConfirm={() => { if (ask) void discard(ask.id); setAsk(null) }} onCancel={() => { setAsk(null) }} />
    </div>
  )
}
