import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { errorMessage } from '../../shared/api/errors'
import { useSession } from '../../shared/auth/useSession'
import { useFormat } from '../../shared/format/useFormat'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Dialog } from '../../shared/ui/Dialog'
import { Spinner } from '../../shared/ui/Spinner'
import { Bell } from '../../shared/ui/icons'
import { useMarkAllRead, useMarkRead, useNotifications, useUnreadCount } from './hooks'
import type { AppNotification } from './types'

/** Текст уведомления на языке интерфейса; для неизвестного события - готовый текст сервера. */
export function useRenderNotification() {
  const { t } = useTranslation()
  return (n: AppNotification) => {
    const title = t(`notifications.events.${n.event}.title`, { ...n.params, defaultValue: n.title })
    const hasTrip = n.event === 'report.uploaded' || n.event === 'report.reviewed' ? Boolean(n.params.number) : true
    const body = hasTrip ? t(`notifications.events.${n.event}.body`, { ...n.params, defaultValue: n.body }) : ''
    return { title, body }
  }
}

/** Колокольчик с числом непрочитанных; по нажатию - список последних уведомлений. */
export function NotificationBell({ className = '' }: { className?: string }) {
  const { t } = useTranslation()
  const { session } = useSession()
  const navigate = useNavigate()
  const { dateTime } = useFormat()
  const render = useRenderNotification()
  const enabled = Boolean(session?.modules.includes('notifications'))
  const [open, setOpen] = useState(false)
  const count = useUnreadCount(enabled)
  const list = useNotifications(enabled && open)
  const read = useMarkRead()
  const readAll = useMarkAllRead()
  if (!enabled) return null
  const unread = count.data?.count ?? 0
  const go = (n: AppNotification) => {
    if (n.read_at === null) read.mutate(n.id)
    setOpen(false)
    if (n.link) void navigate(n.link)
  }
  return (
    <>
      <button
        type="button"
        aria-label={unread > 0 ? t('notifications.bellUnread', { count: unread }) : t('notifications.bell')}
        className={`relative inline-flex size-9 items-center justify-center rounded-control text-muted transition-colors hover:bg-surface-2 hover:text-ink ${className}`}
        onClick={() => { setOpen(true) }}
      >
        <Bell className="size-4" aria-hidden="true" />
        {unread > 0 ? <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-red-600 px-1 text-center text-[10px] font-semibold leading-4 text-white" data-testid="bell-count">{unread > 99 ? '99+' : unread}</span> : null}
      </button>
      <Dialog
        open={open}
        title={t('notifications.title')}
        onClose={() => { setOpen(false) }}
        footer={<Button disabled={unread === 0 || readAll.isPending} onClick={() => { readAll.mutate() }}>{t('notifications.markAll')}</Button>}
      >
        {list.isPending ? <Spinner /> : null}
        {list.isError ? <Banner kind="error">{errorMessage(list.error, t)}</Banner> : null}
        {list.data?.results.length === 0 ? <p className="py-6 text-center text-sm text-muted">{t('notifications.empty')}</p> : null}
        <ul className="divide-y divide-line">
          {list.data?.results.map((n) => {
            const { title, body } = render(n)
            return (
              <li key={n.id}>
                <button type="button" className="flex w-full items-start gap-2 py-3 text-left" onClick={() => { go(n) }} data-unread={n.read_at === null ? 'true' : undefined}>
                  <span className={`mt-1.5 size-2 shrink-0 rounded-full ${n.read_at === null ? 'bg-brand-600' : 'bg-transparent'}`} aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className={`block text-sm ${n.read_at === null ? 'font-semibold' : ''}`}>{title}</span>
                    {body ? <span className="block text-xs text-muted">{body}</span> : null}
                    <span className="block text-xs text-muted">{dateTime(n.created_at)}</span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </Dialog>
    </>
  )
}
