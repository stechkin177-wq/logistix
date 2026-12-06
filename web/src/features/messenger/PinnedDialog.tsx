import { useTranslation } from 'react-i18next'
import { Button } from '../../shared/ui/Button'
import { Dialog } from '../../shared/ui/Dialog'
import { Pin } from './icons'
import { useClock } from './format'
import type { ChatMessage } from './types'

/** Все закреплённые сообщения разговора; нажатие - переход к сообщению в чате. */
export function PinnedDialog({ messages, onPick, onClose }: { messages: ChatMessage[]; onPick: (message: ChatMessage) => void; onClose: () => void }) {
  const { t } = useTranslation()
  const { dayLabel, time } = useClock()
  return (
    <Dialog open title={t('messenger.pinnedTitle')} onClose={onClose} footer={<Button onClick={onClose}>{t('messenger.close')}</Button>}>
      <ul className="thin-scroll max-h-96 space-y-1 overflow-y-auto">
        {messages.map((m) => (
          <li key={m.id}>
            <button type="button" onClick={() => { onPick(m) }} className="block w-full rounded-lg px-3 py-2 text-left transition-colors hover:bg-surface-2">
              <span className="flex items-center gap-1.5 text-xs text-muted">
                <Pin className="size-3 text-brand-600 dark:text-brand-300" aria-hidden="true" />
                {m.author_name} · {dayLabel(m.created_at)}, {time(m.created_at)}
              </span>
              <span className="mt-0.5 line-clamp-3 block text-sm">{m.text}</span>
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  )
}
