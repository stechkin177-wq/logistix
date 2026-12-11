import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { useSession } from '../../shared/auth/useSession'
import { Banner } from '../../shared/ui/Banner'
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog'
import { ArrowDown, List, Search } from '../../shared/ui/icons'
import { Spinner } from '../../shared/ui/Spinner'
import { pushToast } from '../../shared/ui/toast'
import { Composer, type ReplyTarget } from './Composer'
import { useClock } from './format'
import { ForwardDialog } from './ForwardDialog'
import { highlight } from './highlight'
import { MessagesSquare, Pin } from './icons'
import { MessageBubble } from './MessageBubble'
import type { MessageAction } from './MessageMenu'
import { PinnedDialog } from './PinnedDialog'
import { ThreadPane } from './ThreadPane'
import {
  useEditMessage, useLoadOlder, useMarkRead, useMessageSearch, useMessages, usePin, usePinned, useReact, useRemoveMessage, useSendMessage,
} from './hooks'
import type { ChatMessage, Conversation, SearchHit } from './types'

export { MAX_MESSAGE } from './Composer'

export interface JumpRequest { message: number; thread: number | null; nonce: number }

interface Props {
  conversation: Conversation
  /** Поиск по сообщениям этого разговора (строка из шапки); пусто - обычный чат. */
  query: string
  onCloseSearch: () => void
  /** Открыть сообщение из результатов общего поиска. */
  jump: JumpRequest | null
}

const NEAR_BOTTOM = 120

/** Разговор: закреплённое, сообщения с датами и прокруткой, ветка, поиск, ввод. */
export function ChatPane({ conversation, query, onCloseSearch, jump }: Props) {
  const { t } = useTranslation()
  const { session } = useSession()
  const me = session?.user.id
  const { dayKey, dayLabel } = useClock()
  const id = conversation.id
  const canWrite = !conversation.left
  const [anchor, setAnchor] = useState(0)
  const [reply, setReply] = useState<ReplyTarget | null>(null)
  const [editing, setEditing] = useState<ChatMessage | null>(null)
  const [removing, setRemoving] = useState<ChatMessage | null>(null)
  const [forwarding, setForwarding] = useState<ChatMessage | null>(null)
  const [thread, setThread] = useState<number | null>(null)
  const [pinnedList, setPinnedList] = useState(false)
  const [pinIndex, setPinIndex] = useState(0)
  const [focusSignal, setFocusSignal] = useState(0)
  const [flash, setFlash] = useState<number | null>(null)
  const [atBottom, setAtBottom] = useState(true)

  const messages = useMessages(id, '', anchor)
  const found = useMessageSearch(query, id)
  const older = useLoadOlder(id, '', anchor)
  const pinned = usePinned(id)
  const send = useSendMessage(id)
  const edit = useEditMessage(id)
  const remove = useRemoveMessage(id)
  const react = useReact(id)
  const pin = usePin(id)
  const { mutate: markReadNow } = useMarkRead()
  const items = messages.data?.results ?? []
  const last = items.at(-1)
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const loadedFor = useRef<number | null>(null)
  const known = useRef<Set<number>>(new Set())
  const firstUnread = useRef<number | null>(null)
  const people = useMemo(() => conversation.members.filter((m) => m.id !== me), [conversation.members, me])
  const searching = query.trim().length > 0

  const scrollToBottom = useCallback((smooth = false) => {
    const el = scroller.current
    if (el) { if (typeof el.scrollTo === 'function') el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' }); else el.scrollTop = el.scrollHeight }
  }, [])

  // первая загрузка разговора: запоминаем, что видно «с самого начала» (без анимации) и где кончается прочитанное
  useLayoutEffect(() => {
    const data = messages.data
    if (!data || loadedFor.current === id + anchor * 1e9) return
    loadedFor.current = id + anchor * 1e9
    known.current = new Set(data.results.map((m) => m.id))
    const fresh = anchor === 0 && conversation.unread > 0 ? data.results.find((m) => m.id > data.last_read_id && !m.mine) : undefined
    firstUnread.current = fresh?.id ?? null
    if (anchor === 0) {
      const el = fresh ? document.getElementById('messenger-unread') : null
      if (el) el.scrollIntoView({ block: 'start' })
      else scrollToBottom()
    }
  }, [messages.data, id, anchor, conversation.unread, scrollToBottom])

  // новые сообщения: прокрутка вниз, если читатель и так внизу
  useLayoutEffect(() => {
    if (stick.current && !searching && !anchor && loadedFor.current === id) scrollToBottom(true)
  }, [last?.id, searching, anchor, id, scrollToBottom])

  // подгрузка старых сообщений при прокрутке вверх без прыжка
  const restore = useRef<{ height: number; top: number } | null>(null)
  useLayoutEffect(() => {
    const el = scroller.current
    const saved = restore.current
    if (el && saved) { el.scrollTop = el.scrollHeight - saved.height + saved.top; restore.current = null }
  }, [items.length])
  const onScroll = () => {
    const el = scroller.current
    if (!el) return
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight
    stick.current = bottom < NEAR_BOTTOM && !messages.data?.has_newer
    setAtBottom(bottom < NEAR_BOTTOM)
    if (el.scrollTop < 120 && messages.data?.has_more && !older.isPending && !restore.current) {
      restore.current = { height: el.scrollHeight, top: el.scrollTop }
      older.mutate()
    }
  }

  // разговор открыт и вкладка на виду: всё прочитано; делаем это при открытии и когда приходит чужое
  const marked = useRef(0)
  const mark = useCallback(() => {
    if (!last || !canWrite || document.visibilityState !== 'visible' || anchor) return
    if (last.id === marked.current || (last.mine && conversation.unread === 0)) return
    marked.current = last.id
    markReadNow(id)
  }, [last, canWrite, anchor, conversation.unread, id, markReadNow])
  useEffect(() => {
    mark()
    document.addEventListener('visibilitychange', mark)
    return () => { document.removeEventListener('visibilitychange', mark) }
  }, [mark])

  // прыжок к сообщению: уже на экране - плавно; нет - грузим окно вокруг него
  const pendingJump = useRef<number | null>(null)
  const goto = useCallback((messageId: number) => {
    const el = document.getElementById(`message-${String(messageId)}`)
    setFlash(messageId)
    if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); stick.current = false; return }
    pendingJump.current = messageId
    stick.current = false
    setAnchor(messageId)
  }, [])
  useLayoutEffect(() => {
    const target = pendingJump.current
    if (target === null) return
    const el = document.getElementById(`message-${String(target)}`)
    if (el) { el.scrollIntoView({ block: 'center' }); pendingJump.current = null }
  }, [messages.data])
  useEffect(() => {
    if (flash === null) return
    const timer = window.setTimeout(() => { setFlash(null) }, 2600)
    return () => { window.clearTimeout(timer) }
  }, [flash])
  const lastJump = useRef(0)
  useEffect(() => {
    if (!jump || jump.nonce === lastJump.current) return
    lastJump.current = jump.nonce
    // eslint-disable-next-line react-hooks/set-state-in-effect -- переход по результату поиска: единичная синхронизация
    if (jump.thread !== null) setThread(jump.thread)
    else goto(jump.message)
  }, [jump, goto])

  const toLatest = () => { setAnchor(0); stick.current = true; setAtBottom(true); requestAnimationFrame(() => { scrollToBottom(true) }) }

  const onAction = (message: ChatMessage, action: MessageAction) => {
    switch (action.type) {
      case 'reply': setReply({ message, quote: action.quote }); setEditing(null); setFocusSignal((n) => n + 1); break
      case 'react': react.mutate({ messageId: message.id, emoji: action.emoji }); break
      case 'thread': setThread(message.id); break
      case 'forward': setForwarding(message); break
      case 'pin':
        pin.mutate(message.id, { onSuccess: (m) => { pushToast('success', m.pinned_at ? t('messenger.pinnedToast') : t('messenger.unpinnedToast')) } })
        break
      case 'edit': setEditing(message); setReply(null); setFocusSignal((n) => n + 1); break
      case 'remove': setRemoving(message); break
      case 'goto': goto(action.id); break
      case 'copy': break
    }
  }

  const submit = async (text: string, mentionIds: number[]) => {
    try {
      if (editing) {
        await edit.mutateAsync({ messageId: editing.id, text, mentionIds })
        setEditing(null)
        return
      }
      stick.current = true
      const target = reply
      setReply(null)
      if (anchor) setAnchor(0)
      await send.mutateAsync({ text, reply_to: target?.message.id ?? null, quote: target?.quote ?? null, mention_ids: mentionIds })
      scrollToBottom(true)
    } catch (error) {
      pushToast('error', errorMessage(error, t))
      throw error
    }
  }

  const hits: SearchHit[] = found.data ?? []
  const openHit = (hit: SearchHit) => {
    onCloseSearch()
    if (hit.thread_root !== null) setThread(hit.thread_root)
    else goto(hit.id)
  }

  const pinnedRows = pinned.data?.results ?? []
  const pinnedNow = pinnedRows[pinIndex % Math.max(1, pinnedRows.length)]
  const cyclePinned = () => {
    if (!pinnedNow) return
    goto(pinnedNow.id)
    setPinIndex((i) => (i + 1) % pinnedRows.length)
  }

  if (thread !== null) {
    return (
      <ThreadPane
        conversation={conversation}
        rootId={thread}
        canWrite={canWrite}
        onBack={() => { setThread(null) }}
        onForward={setForwarding}
      />
    )
  }

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      {pinnedNow ? (
        <div className="flex items-center gap-1 border-b border-line bg-surface px-3 py-1.5">
          <button type="button" onClick={cyclePinned} className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-surface-2">
            <Pin className="size-3.5 shrink-0 text-brand-600 dark:text-brand-300" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate text-sm text-muted">{pinnedNow.text}</span>
            {pinnedRows.length > 1 ? <span className="shrink-0 text-xs text-muted">{t('messenger.pinOf', { n: (pinIndex % pinnedRows.length) + 1, total: pinnedRows.length })}</span> : null}
          </button>
          {pinnedRows.length > 1 ? (
            <button type="button" aria-label={t('messenger.allPinned')} title={t('messenger.allPinned')} onClick={() => { setPinnedList(true) }} className="inline-flex size-7 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-ink">
              <List className="size-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      ) : null}

      {searching ? (
        <div className="thin-scroll min-h-0 flex-1 overflow-y-auto px-4 py-3" role="region" aria-label={t('messenger.searchResults')}>
          {found.isFetching && !found.data ? <Spinner label={t('common.loading')} /> : null}
          {query.trim().length < 2 ? <p className="py-8 text-center text-sm text-muted">{t('messenger.tooShort')}</p> : null}
          {found.isError ? <Banner kind="error">{errorMessage(found.error, t)}</Banner> : null}
          {found.data && hits.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-16 text-center text-muted">
              <Search className="size-8" aria-hidden="true" />
              <p className="text-sm">{t('messenger.nothingFound')}</p>
            </div>
          ) : null}
          {hits.length > 0 ? <p className="mb-2 text-xs text-muted">{t('messenger.foundCount', { count: hits.length, query: query.trim() })}</p> : null}
          <ul className="space-y-1">
            {hits.map((hit) => (
              <li key={hit.id}>
                <button type="button" onClick={() => { openHit(hit) }} className="block w-full rounded-lg px-3 py-2 text-left transition-colors hover:bg-surface-2">
                  <span className="block text-xs text-muted">{hit.mine ? t('messenger.you') : hit.author_name} · {dayLabel(hit.created_at)}{hit.thread_root !== null ? ` · ${t('messenger.inThread')}` : ''}</span>
                  <span className="mt-0.5 block text-sm">{highlight(hit.text, query.trim())}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div ref={scroller} onScroll={onScroll} className="thin-scroll min-h-0 flex-1 overflow-y-auto px-3 py-3" data-testid="messages">
          {messages.isPending ? <div className="flex justify-center py-6"><Spinner label={t('common.loading')} /></div> : null}
          {messages.isError ? <Banner kind="error">{errorMessage(messages.error, t)}</Banner> : null}
          {older.isPending ? <div className="flex justify-center py-2"><Spinner /></div> : null}
          {messages.data && items.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-1.5 px-4 text-center">
              <span className="mb-1 inline-flex size-12 items-center justify-center rounded-full bg-surface-2 text-muted"><MessagesSquare className="size-6" aria-hidden="true" /></span>
              <p className="text-sm font-medium">{t('messenger.noMessages')}</p>
              <p className="text-xs text-muted">{t('messenger.noMessagesHint')}</p>
            </div>
          ) : null}
          <ul>
            {/* eslint-disable-next-line react-hooks/refs -- метки «новое»/«известно» живут в ref намеренно */}
            {items.map((m, i) => {
              const previous = items[i - 1]
              const newDay = !previous || dayKey(previous.created_at) !== dayKey(m.created_at)
              const author = conversation.kind === 'group' && (newDay || previous.author !== m.author)
              return (
                <Fragment key={m.id}>
                  {newDay ? (
                    <li role="separator" className="flex justify-center py-2">
                      <span className="rounded-full bg-surface-2 px-3 py-0.5 text-xs text-muted">{dayLabel(m.created_at)}</span>
                    </li>
                  ) : null}
                  {m.id === firstUnread.current ? (
                    <li id="messenger-unread" role="separator" className="my-2 flex items-center gap-3 px-1 text-xs font-medium text-brand-700 dark:text-brand-300">
                      <span className="h-px flex-1 bg-brand-200 dark:bg-brand-800" />
                      {t('messenger.newMessages')}
                      <span className="h-px flex-1 bg-brand-200 dark:bg-brand-800" />
                    </li>
                  ) : null}
                  <li>
                    <MessageBubble
                      message={m}
                      conversation={conversation}
                      showAuthor={author}
                      canWrite={canWrite}
                      spotlight={flash === m.id}
                      animate={!known.current.has(m.id)}
                      onAction={onAction}
                    />
                  </li>
                </Fragment>
              )
            })}
          </ul>
        </div>
      )}

      {!searching && (!atBottom || messages.data?.has_newer) ? (
        <button
          type="button"
          onClick={() => { if (messages.data?.has_newer) toLatest(); else { stick.current = true; scrollToBottom(true) } }}
          aria-label={t('messenger.toLatest')}
          title={t('messenger.toLatest')}
          className="absolute bottom-24 right-5 z-10 inline-flex size-10 items-center justify-center rounded-full border border-line bg-surface text-ink shadow-pop transition-transform hover:scale-105"
        >
          <ArrowDown className="size-5" aria-hidden="true" />
          {conversation.unread > 0 && !messages.data?.has_newer ? (
            <span className="absolute -right-1 -top-1 min-w-5 rounded-full bg-brand-600 px-1.5 text-center text-[11px] font-semibold leading-5 text-brand-fg">{conversation.unread > 99 ? '99+' : conversation.unread}</span>
          ) : null}
        </button>
      ) : null}

      {canWrite ? (
        <Composer
          key={id}
          draftKey={id}
          people={people}
          placeholder={t('messenger.messagePlaceholder')}
          reply={reply}
          editing={editing}
          focusSignal={focusSignal}
          onCancel={() => { setReply(null); setEditing(null) }}
          onSubmit={submit}
        />
      ) : (
        <div className="border-t border-line bg-surface-2 px-4 py-3 text-center text-sm text-muted">
          {t('messenger.leftReadOnly')}
          <span className="block text-xs">{t('messenger.leftReadOnlyHint')}</span>
        </div>
      )}

      <ConfirmDialog
        open={removing !== null}
        danger
        title={t('messenger.removeTitle')}
        message={t('messenger.removeMessage')}
        confirmLabel={t('messenger.menu.remove')}
        busy={remove.isPending}
        onConfirm={() => { if (removing) remove.mutate(removing.id, { onSuccess: () => { setRemoving(null) } }) }}
        onCancel={() => { setRemoving(null) }}
      />
      {forwarding ? <ForwardDialog conversationId={id} message={forwarding} onClose={() => { setForwarding(null) }} /> : null}
      {pinnedList ? <PinnedDialog messages={pinnedRows} onPick={(m) => { setPinnedList(false); goto(m.id) }} onClose={() => { setPinnedList(false) }} /> : null}
    </div>
  )
}
