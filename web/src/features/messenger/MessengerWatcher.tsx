import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router'
import { pushToast } from '../../shared/ui/toast'
import { notificationsOn } from './notify'
import { useUnread } from './hooks'

/**
 * Следит за непрочитанным (опрос в фоне) и показывает о новых сообщениях общее всплывающее окошко (вкладка на виду)
 * или уведомление браузера (вкладка в фоне). Первый ответ сервера - только отправная точка: о том, что
 * накопилось до входа, не уведомляем. Разговор, который сейчас открыт на экране, не дублируем.
 */
export function MessengerWatcher() {
  const { t } = useTranslation()
  const { data } = useUnread()
  const navigate = useNavigate()
  const location = useLocation()
  const seen = useRef<Map<number, number> | null>(null)
  const where = useRef({ path: location.pathname, search: location.search })
  useEffect(() => { where.current = { path: location.pathname, search: location.search } })
  useEffect(() => {
    if (!data) return
    const next = new Map(data.conversations.map((c) => [c.id, c.unread]))
    const prev = seen.current
    seen.current = next
    if (prev === null || !notificationsOn()) return
    for (const conv of data.conversations) {
      if (conv.unread <= (prev.get(conv.id) ?? 0)) continue
      const open = where.current.path === '/messenger' && new URLSearchParams(where.current.search).get('c') === String(conv.id)
      if (open && document.visibilityState === 'visible') continue
      const last = conv.last_message
      const title = conv.kind === 'group' ? conv.title : (last?.author_name ?? conv.title)
      const text = last && !last.removed ? last.text : t('messenger.newMessage')
      const body = last && conv.kind === 'group' ? `${last.author_name}: ${text}` : text
      if (document.visibilityState === 'visible') {
        // вкладка на виду: показываем общее окошко приложения (с полосой времени), клик по ссылке открывает разговор
        pushToast('info', title, { label: t('messenger.toastOpen'), to: `/messenger?c=${String(conv.id)}` }, body)
        continue
      }
      try {
        const note = new Notification(title, { body, tag: `messenger-${String(conv.id)}` })
        note.onclick = () => { window.focus(); void navigate(`/messenger?c=${String(conv.id)}`); note.close() }
      } catch { /* браузер не даёт показать уведомление - не страшно */ }
    }
  }, [data, navigate, t])
  return null
}
