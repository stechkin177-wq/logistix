import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { errorMessage } from '../../shared/api/errors'
import { useSession } from '../../shared/auth/useSession'
import { useFormat } from '../../shared/format/useFormat'
import { Banner } from '../../shared/ui/Banner'
import { Spinner } from '../../shared/ui/Spinner'
import { Bell, X } from '../../shared/ui/icons'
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
      {open ? (
        <>
          <button type="button" tabIndex={-1} aria-hidden="true" className="fixed inset-0 z-40 bg-slate-900/20" onClick={() => { setOpen(false) }} />
          <div role="dialog" aria-label={t('notifications.title')} className="ui-top-panel thin-scroll fixed inset-x-2 top-2 z-50 flex max-h-[45vh] flex-col overflow-hidden rounded-card border border-line bg-surface shadow-pop md:inset-x-auto md:right-5 md:top-14 md:w-96">
            <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2">
              <h2 className="min-w-0 truncate text-sm font-semibold">{t('notifications.title')}</h2>
              <div className="flex shrink-0 items-center gap-1">
                <button type="button" disabled={unread === 0 || readAll.isPending} onClick={() => { readAll.mutate() }} className="h-8 rounded-control px-2 text-xs font-medium text-brand-700 hover:bg-surface-2 disabled:opacity-40 dark:text-brand-300">{t('notifications.markAll')}</button>
                <button type="button" aria-label={t('common.close')} onClick={() => { setOpen(false) }} className="inline-flex size-8 items-center justify-center rounded-control text-muted hover:bg-surface-2"><X className="size-4" aria-hidden="true" /></button>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-3">
              {list.isPending ? <Spinner /> : null}
              {list.isError ? <Banner kind="error">{errorMessage(list.error, t)}</Banner> : null}
              {list.data?.results.length === 0 ? <p className="py-6 text-center text-sm text-muted">{t('notifications.empty')}</p> : null}
              <ul className="divide-y divide-line">
                {list.data?.results.map((n) => {
                  const { title, body } = render(n)
                  return (
                    <li key={n.id}>
                      <button type="button" className="flex w-full items-start gap-2 py-2.5 text-left" onClick={() => { go(n) }} data-unread={n.read_at === null ? 'true' : undefined}>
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
            </div>
          </div>
        </>
      ) : null}
    </>
  )
}
