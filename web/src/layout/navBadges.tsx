import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useUnread } from '../features/messenger/hooks'
import { api } from '../shared/api/client'

/** Число непрочитанных сообщений рядом с пунктом «Мессенджер». */
export function MessengerBadge() {
  const { t } = useTranslation()
  const total = useUnread().data?.total ?? 0
  if (total === 0) return null
  return (
    <span className="ml-auto block min-w-5 shrink-0 rounded-full bg-brand-600 px-1.5 text-center text-[11px] font-semibold leading-5 text-brand-fg" aria-label={t('messenger.unreadCount', { count: total })}>
      {total > 99 ? '99+' : total}
    </span>
  )
}

/** Активные заказы или рейсы в работе: без завершённых и отменённых. */
export function useActiveCount(kind: 'orders' | 'trips', enabled = true): number | undefined {
  const data = useQuery({
    queryKey: [kind, 'status-counts', {}],
    queryFn: ({ signal }) => api.get<{ by_status?: { code: string; is_final?: boolean; count: number }[] }>(`/${kind}/status-counts/`, {}, { signal }),
    staleTime: 60_000,
    enabled,
  }).data
  if (!data) return undefined
  const closed = (s: { code: string; is_final?: boolean }) => s.is_final === true || ['COMPLETED', 'CANCELLED', 'completed', 'cancelled'].includes(s.code)
  return (data.by_status ?? []).filter((s) => !closed(s)).reduce((a, s) => a + s.count, 0)
}

/** То же число рядом с пунктом меню. */
export function CountBadge({ kind }: { kind: 'orders' | 'trips' }) {
  const { t } = useTranslation()
  const n = useActiveCount(kind)
  if (!n) return null
  return (
    <span className="ml-auto min-w-5 shrink-0 text-right text-xs tabular-nums text-muted" aria-label={t(`nav.activeCount.${kind}`, { count: n })}>
      {n > 999 ? '999+' : n}
    </span>
  )
}
