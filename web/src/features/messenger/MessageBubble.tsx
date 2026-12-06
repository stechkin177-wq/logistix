import { useRef, useState, type MouseEvent, type TouchEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Ellipsis } from '../../shared/ui/icons'
import { useEntered } from './Avatar'
import { useClock, splitMessage } from './format'
import { Check, CheckCheck, CornerUpRight, GitBranch, Pin, Reply } from './icons'
import { MessageMenu, type MessageAction } from './MessageMenu'
import type { ChatMessage, Conversation } from './types'

const LONG_PRESS_MS = 450
const SWIPE_REPLY_PX = 60
const EDIT_WINDOW_MS = 14 * 24 * 3600 * 1000

interface Props {
  message: ChatMessage
  conversation: Conversation
  /** Подпись автора над текстом: в группе, когда автор сменился. */
  showAuthor: boolean
  canWrite: boolean
  inThread?: boolean
  /** Подсветка найденного или выбранного сообщения. */
  spotlight?: boolean
  /** Плавное появление нового сообщения. */
  animate?: boolean
  onAction: (message: ChatMessage, action: MessageAction) => void
}

function Ticks({ message, conversation }: { message: ChatMessage; conversation: Conversation }) {
  const { t } = useTranslation()
  const readers = conversation.readers.filter((r) => r.last_read_id >= message.id)
  const Icon = readers.length > 0 ? CheckCheck : Check
  const title = readers.length > 0 ? t('messenger.readBy', { names: readers.map((r) => r.name).join(', ') }) : t('messenger.delivered')
  return (
    <span title={title} aria-label={readers.length > 0 ? t('messenger.read') : t('messenger.delivered')} className={`inline-flex ${readers.length > 0 ? 'text-brand-600 dark:text-brand-300' : 'text-muted/80'}`}>
      <Icon className="size-3.5" aria-hidden="true" />
    </span>
  )
}

/** Сообщение: пузырь с автором, ответом, текстом, реакциями, веткой; меню - правая кнопка или долгое нажатие. */
export function MessageBubble({ message, conversation, showAuthor, canWrite, inThread = false, spotlight = false, animate = false, onAction }: Props) {
  const { t } = useTranslation()
  const { time } = useClock()
  const entered = useEntered()
  const [menu, setMenu] = useState<{ x: number; y: number; selection: string | null } | null>(null)
  const [swipe, setSwipe] = useState(0)
  const press = useRef<{ timer: number; x: number; y: number; swiping: boolean } | null>(null)
  const mentioned = conversation.members.filter((m) => message.mentions.includes(m.id)).map((m) => m.name)
  const editable = new Date().getTime() - new Date(message.created_at).getTime() < EDIT_WINDOW_MS

  const selectionText = () => {
    const text = window.getSelection()?.toString().trim() ?? ''
    return text && text.length <= 500 && message.text.includes(text) ? text : null
  }
  const openMenu = (x: number, y: number) => { setMenu({ x, y, selection: selectionText() }) }
  const onContext = (event: MouseEvent) => {
    if (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) { event.preventDefault(); return }
    event.preventDefault()
    openMenu(event.clientX, event.clientY)
  }
  const run = (action: MessageAction) => {
    if (action.type === 'copy') { void navigator.clipboard.writeText(message.text).catch(() => undefined); return }
    onAction(message, action)
  }

  // телефон: долгое нажатие открывает меню, сдвиг влево - ответить
  const clear = () => { if (press.current) window.clearTimeout(press.current.timer); press.current = null; setSwipe(0) }
  const onTouchStart = (event: TouchEvent) => {
    const touch = event.touches[0]
    if (!touch) return
    const { clientX: x, clientY: y } = touch
    press.current = { x, y, swiping: false, timer: window.setTimeout(() => { openMenu(x, y); press.current = null }, LONG_PRESS_MS) }
  }
  const onTouchMove = (event: TouchEvent) => {
    const touch = event.touches[0]
    const p = press.current
    if (!touch || !p) return
    const dx = touch.clientX - p.x
    const dy = Math.abs(touch.clientY - p.y)
    if (!p.swiping && (dy > 12 || Math.abs(dx) < 8)) { if (dy > 12) clear(); return }
    if (dx > 0) return
    window.clearTimeout(p.timer)
    p.swiping = true
    setSwipe(Math.max(dx, -90))
  }
  const onTouchEnd = () => {
    const p = press.current
    if (p?.swiping && swipe <= -SWIPE_REPLY_PX && canWrite && !message.removed) onAction(message, { type: 'reply', quote: null })
    clear()
  }

  const mine = message.mine
  const author = message.author_name
  const reply = message.reply_to
  const visible = animate ? entered : true
  return (
    <div
      id={`message-${String(message.id)}`}
      className={`flex px-1 py-0.5 transition duration-300 ease-out ${mine ? 'justify-end' : 'justify-start'} ${visible ? 'translate-y-0 opacity-100' : 'translate-y-2 opacity-0'}`}
      style={swipe ? { transform: `translateX(${String(swipe)}px)` } : undefined}
      onContextMenu={onContext}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onTouchCancel={clear}
    >
      <div
        className={`group/bubble relative max-w-[min(36rem,88%)] rounded-2xl border px-3 py-1.5 text-sm transition-shadow duration-500 ${
          mine ? 'border-brand-200/80 bg-brand-50 dark:border-brand-800 dark:bg-brand-900/30' : 'border-line bg-zinc-100 dark:bg-surface-2'
        } ${spotlight ? 'ring-2 ring-amber-400 ring-offset-1 ring-offset-surface' : ''}`}
      >
        {canWrite && !message.removed ? (
          <button
            type="button"
            aria-label={t('messenger.menu.title')}
            onClick={(event) => { const r = event.currentTarget.getBoundingClientRect(); openMenu(r.left, r.bottom + 4) }}
            className="absolute -top-2 right-1 hidden size-6 items-center justify-center rounded-full border border-line bg-surface text-muted opacity-0 shadow-sm transition-opacity hover:text-ink focus-visible:opacity-100 group-hover/bubble:opacity-100 [@media(hover:hover)]:inline-flex"
          >
            <Ellipsis className="size-3.5" aria-hidden="true" />
          </button>
        ) : null}
        {showAuthor && !mine ? <p className="mb-0.5 text-xs font-medium text-brand-600 dark:text-brand-300">{author}</p> : null}
        {reply ? (
          <button
            type="button"
            onClick={() => { onAction(message, { type: 'goto', id: reply.id }) }}
            className="mb-1 block w-full border-l-2 border-brand-400/60 pl-2 text-left text-xs text-muted transition-colors hover:border-brand-500"
          >
            <span className="font-medium">{reply.author_name}: </span>
            <span className={`line-clamp-2 ${reply.removed ? 'italic' : ''}`}>{reply.removed ? t('messenger.removed') : reply.text}</span>
          </button>
        ) : null}
        {message.forwarded_from_name && !message.removed ? (
          <p className="mb-1 flex items-center gap-1 text-xs text-muted">
            <CornerUpRight className="size-3" aria-hidden="true" />
            {t('messenger.forwardedFrom', { name: message.forwarded_from_name })}
          </p>
        ) : null}
        {message.removed ? (
          <p className="text-sm italic text-muted">{t('messenger.removed')}</p>
        ) : (
          <p className="whitespace-pre-wrap break-words">
            {splitMessage(message.text, mentioned).map((part, i) =>
              part.kind === 'link' ? (
                <a key={i} href={part.text} target="_blank" rel="noopener noreferrer" className="text-brand-700 underline underline-offset-2 hover:text-brand-800 dark:text-brand-300">{part.text}</a>
              ) : part.kind === 'mention' ? (
                <span key={i} className="rounded bg-brand-100 px-0.5 font-medium text-brand-800 dark:bg-brand-900 dark:text-brand-100">{part.text}</span>
              ) : (
                <span key={i}>{part.text}</span>
              ),
            )}
          </p>
        )}
        {message.reactions.length > 0 ? (
          <div className="mt-1 flex flex-wrap gap-1">
            {message.reactions.map((r) => (
              <button
                key={r.emoji}
                type="button"
                disabled={!canWrite}
                aria-pressed={r.mine}
                title={r.names.join(', ')}
                onClick={() => { onAction(message, { type: 'react', emoji: r.emoji }) }}
                className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-xs transition-colors ${r.mine ? 'border-brand-300 bg-brand-100 text-brand-800 dark:border-brand-700 dark:bg-brand-900 dark:text-brand-100' : 'border-line bg-surface text-ink hover:bg-surface-2'}`}
              >
                <span>{r.emoji}</span>
                <span className="tabular-nums">{r.count}</span>
              </button>
            ))}
          </div>
        ) : null}
        {!inThread && message.thread_count > 0 ? (
          <button
            type="button"
            onClick={() => { onAction(message, { type: 'thread' }) }}
            className="mt-1 inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-xs font-medium text-brand-700 transition-colors hover:bg-brand-100/70 dark:text-brand-300 dark:hover:bg-brand-900"
          >
            <GitBranch className="size-3.5" aria-hidden="true" />
            {t('messenger.threadCount', { count: message.thread_count })}
            {message.thread_has_new ? <span className="size-1.5 rounded-full bg-brand-600" title={t('messenger.threadNew')} /> : null}
          </button>
        ) : null}
        <div className="mt-0.5 flex items-center justify-end gap-1.5 text-[11px] leading-4 text-muted">
          {message.pinned_at ? <Pin className="size-3 text-brand-600 dark:text-brand-300" aria-label={t('messenger.pinned')} /> : null}
          {message.edited_at && !message.removed ? <span>{t('messenger.edited')}</span> : null}
          <span className="tabular-nums">{time(message.created_at)}</span>
          {mine && !message.removed ? <Ticks message={message} conversation={conversation} /> : null}
        </div>
        {swipe <= -SWIPE_REPLY_PX / 2 ? <Reply className="absolute -right-8 top-1/2 size-5 -translate-y-1/2 text-brand-600" aria-hidden="true" /> : null}
      </div>
      {menu ? (
        <MessageMenu
          message={message}
          x={menu.x}
          y={menu.y}
          canWrite={canWrite}
          inThread={inThread}
          selection={menu.selection}
          editable={editable}
          onAction={run}
          onClose={() => { setMenu(null) }}
        />
      ) : null}
    </div>
  )
}
