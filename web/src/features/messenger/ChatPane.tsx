import { Fragment, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type SyntheticEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { useFormat } from '../../shared/format/useFormat'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { EmptyState } from '../../shared/ui/EmptyState'
import { ArrowLeft, Bell, BellRing, MessageSquare, Search, Send, Users, X } from '../../shared/ui/icons'
import { Spinner } from '../../shared/ui/Spinner'
import { pushToast } from '../../shared/ui/toast'
import { GroupDialog } from './GroupDialog'
import { disableNotifications, enableNotifications, useNotifyState } from './notify'
import { useLoadOlder, useMarkRead, useMessages, useSendMessage } from './hooks'
import type { ChatMessage, Conversation } from './types'

export const MAX_MESSAGE = 4000

function NotifyButton() {
  const { t } = useTranslation()
  const state = useNotifyState()
  if (state === 'unsupported') return null
  const on = state === 'on'
  const click = () => {
    if (state === 'denied') { pushToast('info', t('messenger.notifyDenied')); return }
    if (on) { disableNotifications(); return }
    void enableNotifications().then((next) => { if (next === 'denied') pushToast('info', t('messenger.notifyDenied')) })
  }
  return (
    <Button variant="ghost" icon={on ? BellRing : Bell} aria-pressed={on} title={t(on ? 'messenger.notifyOnHint' : 'messenger.notifyHint')} onClick={click}>
      <span className="hidden sm:inline">{t('messenger.notify')}{on ? `: ${t('messenger.on')}` : ''}</span>
    </Button>
  )
}

function Bubble({ message, showAuthor }: { message: ChatMessage; showAuthor: boolean }) {
  const { tz } = useFormat()
  const { i18n } = useTranslation()
  const time = new Intl.DateTimeFormat(i18n.language === 'kk' ? 'kk-KZ' : 'ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: tz }).format(new Date(message.created_at))
  return (
    <li className={`flex ${message.mine ? 'justify-end' : 'justify-start'}`}>
      <div className={`max-w-[85%] rounded-card px-3 py-1.5 text-sm shadow-sm sm:max-w-[70%] ${message.mine ? 'bg-brand-600 text-brand-fg' : 'bg-surface-2 text-ink'}`}>
        {showAuthor && !message.mine ? <p className="text-xs font-semibold text-brand-700 dark:text-brand-200">{message.author_name}</p> : null}
        <p className="whitespace-pre-wrap break-words">{message.text}</p>
        <p className={`mt-0.5 text-right text-[11px] tabular-nums ${message.mine ? 'text-brand-fg/80' : 'text-muted'}`}>{time}</p>
      </div>
    </li>
  )
}

function dayKey(iso: string, tz: string | undefined) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(iso))
}

/** Разговор: сообщения, поиск по разговору, уведомления браузера, отправка. */
export function ChatPane({ conversation, onBack }: { conversation: Conversation; onBack: () => void }) {
  const { t } = useTranslation()
  const { date, tz } = useFormat()
  const id = conversation.id
  const [searchOpen, setSearchOpen] = useState(false)
  const [draftQuery, setDraftQuery] = useState('')
  const [query, setQuery] = useState('')
  const [text, setText] = useState('')
  const [group, setGroup] = useState(false)
  const messages = useMessages(id, query)
  const older = useLoadOlder(id, query)
  const send = useSendMessage(id)
  const markRead = useMarkRead()
  const items = messages.data?.results ?? []
  const last = items.at(-1)
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true)

  // новые сообщения: прокрутка вниз, если читатель и так внизу (или только что открыл разговор)
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && stick.current && !query) el.scrollTop = el.scrollHeight
  }, [last?.id, query])

  // открытый разговор прочитан: при открытии и когда приходит чужое сообщение
  const marked = useRef(0)
  useEffect(() => {
    if (query || !last || last.id === marked.current) return
    if (!last.mine || conversation.unread > 0) {
      marked.current = last.id
      markRead.mutate(id)
    }
  }, [id, last, query, conversation.unread, markRead])

  const submit = (event?: SyntheticEvent) => {
    event?.preventDefault()
    const body = text.trim()
    if (!body || send.isPending) return
    stick.current = true
    send.mutate(body, { onSuccess: () => { setText('') } })
  }
  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); submit() }
  }
  const applySearch = (event: SyntheticEvent) => { event.preventDefault(); stick.current = false; setQuery(draftQuery.trim()) }
  const closeSearch = () => { setSearchOpen(false); setDraftQuery(''); setQuery(''); stick.current = true }

  const people = conversation.members.length
  return (
    <section aria-label={conversation.title} className="flex min-h-0 min-w-0 flex-1 flex-col rounded-card border border-line bg-surface shadow-card">
      <header className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
        <Button variant="ghost" icon={ArrowLeft} className="md:hidden" onClick={onBack}>{t('messenger.toList')}</Button>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-semibold">{conversation.title}</h2>
          {conversation.kind === 'group' ? <p className="text-xs text-muted">{t('messenger.membersCount', { count: people })}</p> : null}
        </div>
        {conversation.kind === 'group' ? <Button variant="ghost" icon={Users} onClick={() => { setGroup(true) }}><span className="hidden sm:inline">{t('messenger.members')}</span></Button> : null}
        <Button variant="ghost" icon={Search} aria-pressed={searchOpen} onClick={() => { if (searchOpen) closeSearch(); else setSearchOpen(true) }}>
          <span className="hidden sm:inline">{t('messenger.searchIn')}</span>
        </Button>
        <NotifyButton />
      </header>
      {searchOpen ? (
        <form onSubmit={applySearch} role="search" className="flex items-center gap-2 border-b border-line px-3 py-2">
          <input
            autoFocus
            type="search"
            aria-label={t('messenger.searchIn')}
            placeholder={t('messenger.searchPlaceholder')}
            value={draftQuery}
            onChange={(e) => { setDraftQuery(e.target.value) }}
            className="h-9 min-w-0 flex-1 rounded-control border border-line bg-surface px-3 text-sm"
          />
          <Button type="submit" icon={Search}>{t('messenger.find')}</Button>
          <Button variant="ghost" icon={X} aria-label={t('messenger.closeSearch')} onClick={closeSearch} />
        </form>
      ) : null}
      <div
        ref={scroller}
        className="thin-scroll min-h-0 flex-1 overflow-y-auto px-3 py-3"
        onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80 }}
      >
        {messages.isPending ? <Spinner label={t('common.loading')} /> : null}
        {messages.isError ? <Banner kind="error">{errorMessage(messages.error, t)}</Banner> : null}
        {messages.data?.has_more ? (
          <div className="mb-3 text-center">
            <Button variant="ghost" onClick={() => { stick.current = false; older.mutate() }} disabled={older.isPending}>{t('messenger.older')}</Button>
          </div>
        ) : null}
        {messages.data && items.length === 0 ? (
          <EmptyState icon={MessageSquare} title={query ? t('messenger.nothingFound') : t('messenger.noMessages')} hint={query ? undefined : t('messenger.noMessagesHint')} />
        ) : null}
        {query && items.length > 0 ? <p className="mb-2 text-center text-xs text-muted">{t('messenger.foundCount', { count: items.length, query })}</p> : null}
        <ul className="space-y-1.5">
          {items.map((m, i) => {
            const previous = items[i - 1]
            const divider = !previous || dayKey(previous.created_at, tz) !== dayKey(m.created_at, tz)
            return (
              <Fragment key={m.id}>
                {divider ? <li role="separator" className="py-1.5 text-center text-xs text-muted">{date(m.created_at)}</li> : null}
                <Bubble message={m} showAuthor={conversation.kind === 'group'} />
              </Fragment>
            )
          })}
        </ul>
      </div>
      <form onSubmit={submit} className="space-y-1 border-t border-line p-2">
        {send.isError ? <Banner kind="error">{errorMessage(send.error, t)}</Banner> : null}
        <div className="flex items-end gap-2">
          <textarea
            aria-label={t('messenger.messageLabel')}
            placeholder={t('messenger.messagePlaceholder')}
            rows={2}
            maxLength={MAX_MESSAGE}
            value={text}
            onChange={(e) => { setText(e.target.value) }}
            onKeyDown={onKey}
            className="min-h-[2.75rem] flex-1 resize-none rounded-control border border-line bg-surface px-3 py-2 text-sm"
          />
          <Button type="submit" variant="primary" icon={Send} disabled={send.isPending || !text.trim()}>{t('messenger.send')}</Button>
        </div>
      </form>
      {group ? <GroupDialog conversation={conversation} onClose={() => { setGroup(false) }} onLeft={() => { setGroup(false); onBack() }} /> : null}
    </section>
  )
}
