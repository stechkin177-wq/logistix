import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { Copy, Pencil, Trash2 } from '../../shared/ui/icons'
import { useEntered } from './Avatar'
import { CornerUpRight, GitBranch, Pin, PinOff, Quote, Reply } from './icons'
import type { ChatMessage } from './types'

export const EMOJIS = ['👍', '❤️', '🔥', '😀', '🙏', '👌']

export type MessageAction =
  | { type: 'reply'; quote: string | null }
  | { type: 'react'; emoji: string }
  | { type: 'thread' }
  | { type: 'forward' }
  | { type: 'copy' }
  | { type: 'pin' }
  | { type: 'edit' }
  | { type: 'remove' }
  | { type: 'goto'; id: number }

interface Props {
  message: ChatMessage
  x: number
  y: number
  /** Можно писать (не вышел из группы). */
  canWrite: boolean
  /** Меню открыто внутри ветки: ветку из ветки и закрепление там не делают. */
  inThread: boolean
  /** Выделенный в сообщении фрагмент - его можно процитировать в ответе. */
  selection: string | null
  /** Правка и удаление своих сообщений действуют две недели. */
  editable: boolean
  onAction: (action: MessageAction) => void
  onClose: () => void
}

function Item({ icon, children, danger, onClick }: { icon: ReactNode; children: ReactNode; danger?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm transition-colors ${danger ? 'text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950' : 'text-ink hover:bg-surface-2'}`}
    >
      <span className="text-muted [&>svg]:size-4" aria-hidden="true">{icon}</span>
      {children}
    </button>
  )
}

/** Контекстное меню сообщения (правая кнопка или долгое нажатие): реакции и действия. */
export function MessageMenu({ message, x, y, canWrite, inThread, selection, editable, onAction, onClose }: Props) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDivElement>(null)
  const entered = useEntered()
  const [pos, setPos] = useState({ left: x, top: y })

  // меню не выходит за края экрана
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const pad = 8
    const left = Math.max(pad, Math.min(x, window.innerWidth - el.offsetWidth - pad))
    const top = Math.max(pad, Math.min(y, window.innerHeight - el.offsetHeight - pad))
    setPos({ left, top })
  }, [x, y])

  useEffect(() => {
    const close = (event: Event) => { if (!ref.current?.contains(event.target as Node)) onClose() }
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    document.addEventListener('mousedown', close)
    document.addEventListener('touchstart', close)
    document.addEventListener('keydown', key)
    window.addEventListener('resize', onClose)
    document.addEventListener('scroll', onClose, true)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('touchstart', close)
      document.removeEventListener('keydown', key)
      window.removeEventListener('resize', onClose)
      document.removeEventListener('scroll', onClose, true)
    }
  }, [onClose])

  const run = (action: MessageAction) => { onAction(action); onClose() }
  const removed = message.removed
  const mine = message.mine && canWrite && editable && !removed
  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label={t('messenger.menu.title')}
      style={{ left: pos.left, top: pos.top }}
      onContextMenu={(e) => { e.preventDefault() }}
      className={`fixed z-50 w-60 origin-top-left rounded-card border border-line bg-surface p-1.5 shadow-pop transition duration-150 ease-out ${entered ? 'scale-100 opacity-100' : 'scale-95 opacity-0'}`}
    >
      {canWrite && !removed ? (
        <div className="mb-1 flex items-center justify-between gap-0.5 border-b border-line px-1 pb-1.5">
          {EMOJIS.map((emoji) => {
            const mineReaction = message.reactions.some((r) => r.emoji === emoji && r.mine)
            return (
              <button
                key={emoji}
                type="button"
                aria-label={emoji}
                aria-pressed={mineReaction}
                onClick={() => { run({ type: 'react', emoji }) }}
                className={`inline-flex size-8 items-center justify-center rounded-full text-lg transition-transform hover:scale-125 ${mineReaction ? 'bg-brand-100 dark:bg-brand-900' : 'hover:bg-surface-2'}`}
              >
                {emoji}
              </button>
            )
          })}
        </div>
      ) : null}
      {canWrite && !removed ? <Item icon={<Reply />} onClick={() => { run({ type: 'reply', quote: null }) }}>{t('messenger.menu.reply')}</Item> : null}
      {canWrite && !removed && selection ? <Item icon={<Quote />} onClick={() => { run({ type: 'reply', quote: selection }) }}>{t('messenger.menu.quote')}</Item> : null}
      {!inThread && !removed ? (
        <Item icon={<GitBranch />} onClick={() => { run({ type: 'thread' }) }}>{message.thread_count > 0 ? t('messenger.menu.openThread') : t('messenger.menu.thread')}</Item>
      ) : null}
      {!removed ? <Item icon={<CornerUpRight />} onClick={() => { run({ type: 'forward' }) }}>{t('messenger.menu.forward')}</Item> : null}
      {!removed ? <Item icon={<Copy />} onClick={() => { run({ type: 'copy' }) }}>{t('messenger.menu.copy')}</Item> : null}
      {canWrite && !removed && !inThread ? (
        <Item icon={message.pinned_at ? <PinOff /> : <Pin />} onClick={() => { run({ type: 'pin' }) }}>{message.pinned_at ? t('messenger.menu.unpin') : t('messenger.menu.pin')}</Item>
      ) : null}
      {mine ? (
        <div className="mt-1 border-t border-line pt-1">
          <Item icon={<Pencil />} onClick={() => { run({ type: 'edit' }) }}>{t('messenger.menu.edit')}</Item>
          <Item icon={<Trash2 />} danger onClick={() => { run({ type: 'remove' }) }}>{t('messenger.menu.remove')}</Item>
        </div>
      ) : null}
    </div>,
    document.body,
  )
}
