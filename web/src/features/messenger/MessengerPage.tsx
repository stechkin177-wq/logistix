import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useBranding } from '../../shared/branding/useBranding'
import { codecs, useUrlState } from '../../shared/hooks/useUrlState'
import { ArrowLeft, Bell, Search, X } from '../../shared/ui/icons'
import { pushToast } from '../../shared/ui/toast'
import { Avatar } from './Avatar'
import { ChatPane, type JumpRequest } from './ChatPane'
import { ConversationList } from './ConversationList'
import { formatPhone } from './format'
import { GroupDialog } from './GroupDialog'
import { BellOff, MessagesSquare } from './icons'
import { NewConversationDialog } from './NewConversationDialog'
import { disableNotifications, enableNotifications, useNotifyState } from './notify'
import { useConversations, useOpenDirect } from './hooks'
import type { Conversation, SearchHit } from './types'

const SCHEMA = { c: codecs.id() }

function useDebounced<T>(value: T, ms: number): T {
  const [out, setOut] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => { setOut(value) }, ms)
    return () => { window.clearTimeout(timer) }
  }, [value, ms])
  return out
}

/** Колокольчик: уведомления браузера о новых сообщениях. Перечёркнутый - выключены; подписи нет, есть подсказка и тост. */
function NotifyButton() {
  const { t } = useTranslation()
  const state = useNotifyState()
  if (state === 'unsupported') return null
  const on = state === 'on'
  const click = () => {
    if (state === 'denied') { pushToast('warning', t('messenger.notifyDenied')); return }
    if (on) { disableNotifications(); pushToast('info', t('messenger.notifyOffToast')); return }
    void enableNotifications().then((next) => {
      if (next === 'denied') pushToast('warning', t('messenger.notifyDenied'))
      else if (next === 'on') pushToast('info', `${t('messenger.notifyOnToast')}. ${t('messenger.notifyOnToastHint')}`)
    })
  }
  const Icon = on ? Bell : BellOff
  return (
    <button
      type="button"
      aria-label={t('messenger.notify')}
      aria-pressed={on}
      title={t(on ? 'messenger.notifyOnHint' : 'messenger.notifyHint')}
      onClick={click}
      className={`inline-flex size-9 shrink-0 items-center justify-center rounded-control transition-colors hover:bg-surface-2 ${on ? 'text-brand-600 dark:text-brand-300' : 'text-ink'}`}
    >
      <Icon className="size-[18px]" aria-hidden="true" />
    </button>
  )
}

/**
 * Поиск по сообщениям разговора: только значок лупы; при наведении или нажатии из-под него плавно
 * выезжает влево поле ввода (без отдельного окна). Пока в поле есть текст или оно в фокусе, оно не прячется.
 */
function HeaderSearch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation()
  const [hover, setHover] = useState(false)
  const [focus, setFocus] = useState(false)
  const [pinned, setPinned] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const open = hover || focus || pinned || value !== ''
  const close = () => { onChange(''); setPinned(false); input.current?.blur() }
  return (
    <div
      className="flex items-center"
      onMouseEnter={() => { setHover(true) }}
      onMouseLeave={() => { setHover(false) }}
    >
      <div className={`overflow-hidden transition-[width,opacity] duration-300 ease-out ${open ? 'w-44 opacity-100 sm:w-64' : 'w-0 opacity-0'}`}>
        <div className="relative">
          <input
            ref={input}
            type="text"
            role="searchbox"
            autoComplete="off"
            tabIndex={open ? 0 : -1}
            aria-label={t('messenger.searchIn')}
            placeholder={t('messenger.searchPlaceholder')}
            value={value}
            onChange={(e) => { onChange(e.target.value) }}
            onFocus={() => { setFocus(true) }}
            onBlur={() => { setFocus(false); setPinned(false) }}
            onKeyDown={(e) => { if (e.key === 'Escape') close() }}
            className="h-9 w-full rounded-control border border-line bg-surface pl-3 pr-8 text-sm text-ink outline-brand-500 placeholder:text-muted focus:border-brand-500"
          />
          {value ? (
            <button type="button" aria-label={t('messenger.closeSearch')} onMouseDown={(e) => { e.preventDefault() }} onClick={close} className="absolute right-1.5 top-1/2 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-ink">
              <X className="size-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>
      <button
        type="button"
        aria-label={t('messenger.searchIn')}
        title={t('messenger.searchIn')}
        aria-expanded={open}
        onClick={() => { setPinned(true); input.current?.focus() }}
        className="inline-flex size-9 shrink-0 items-center justify-center rounded-control text-ink transition-colors hover:bg-surface-2"
      >
        <Search className="size-[18px]" aria-hidden="true" />
      </button>
    </div>
  )
}

function plural(count: number, lang: string): 'one' | 'few' | 'many' | 'other' {
  return new Intl.PluralRules(lang === 'kk' ? 'kk' : 'ru').select(count) as 'one' | 'few' | 'many' | 'other'
}

/** Внутренний мессенджер: личные и групповые разговоры сотрудников компании. */
export function MessengerPage() {
  const { t, i18n } = useTranslation()
  const { app_name: appName } = useBranding()
  const [state, setState] = useUrlState(SCHEMA)
  const list = useConversations()
  const openDirect = useOpenDirect()
  const [creating, setCreating] = useState<number | null>(null)
  const [group, setGroup] = useState(false)
  const [filter, setFilter] = useState('')
  const [draftQuery, setDraftQuery] = useState('')
  const query = useDebounced(draftQuery, 300)
  const [jump, setJump] = useState<JumpRequest | null>(null)
  const rows = list.data ?? []
  const current = rows.find((c) => c.id === state.c) ?? null
  const title = current ? current.title : t('nav.messenger')

  useEffect(() => {
    document.title = `${t('nav.messenger')} · ${appName}`
    return () => { document.title = appName }
  }, [t, appName])

  const open = (id: number | null) => { setDraftQuery(''); setState({ c: id }) }
  const openHit = (hit: SearchHit) => {
    setJump({ message: hit.id, thread: hit.thread_root, nonce: Date.now() })
    setFilter('')
    setState({ c: hit.conversation_id })
  }
  const startWith = (user: { id: number }) => {
    openDirect.mutate(user.id, { onSuccess: (c: Conversation) => { setFilter(''); open(c.id) } })
  }
  const members = current ? current.members.length : 0
  const membersText = current?.kind === 'group' ? t(`messenger.membersCount_${plural(members, i18n.language)}`, { count: members }) : ''
  const phone = current?.kind === 'direct' ? current.members.find((m) => m.name === current.title)?.phone : ''

  return (
    <div className="flex h-[calc(100dvh-9.5rem)] min-h-[28rem] flex-col overflow-hidden rounded-card border border-line bg-surface shadow-card md:h-[calc(100dvh-5.25rem)]">
      <header className="flex min-h-16 shrink-0 items-center gap-3 border-b border-line px-3 sm:px-5">
        {current ? (
          <button type="button" onClick={() => { open(null) }} aria-label={t('messenger.toList')} title={t('messenger.toList')} className="-ml-1 inline-flex size-9 shrink-0 items-center justify-center rounded-control text-ink hover:bg-surface-2 md:hidden">
            <ArrowLeft className="size-5" aria-hidden="true" />
          </button>
        ) : null}
        {current ? <Avatar kind={current.kind} src={current.icon} /> : null}
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-base font-medium leading-tight text-ink">{title}</h1>
          {current?.kind === 'group' ? (
            <button type="button" onClick={() => { setGroup(true) }} className="block max-w-full truncate text-left text-xs text-muted transition-colors hover:text-brand-600 dark:hover:text-brand-300">
              {current.left ? t('messenger.leftShort') : `${membersText} · ${t('messenger.settings')}`}
            </button>
          ) : current ? (
            <p className="truncate text-xs text-muted">{phone ? formatPhone(phone) : t('messenger.directLabel')}</p>
          ) : null}
        </div>
        {current ? <HeaderSearch key={current.id} value={draftQuery} onChange={setDraftQuery} /> : null}
        <NotifyButton />
      </header>
      <div className="flex min-h-0 flex-1">
        <aside className={`${current ? 'hidden md:block' : 'block'} min-h-0 w-full shrink-0 border-line p-2 md:w-80 md:border-r`}>
          <ConversationList
            activeId={current?.id ?? null}
            filter={filter}
            onFilter={setFilter}
            onOpen={(id) => { open(id) }}
            onNew={() => { setCreating(Date.now()) }}
            onPerson={startWith}
            onHit={openHit}
          />
        </aside>
        <section aria-label={current?.title ?? t('messenger.pick')} className={`${current ? 'flex' : 'hidden md:flex'} min-h-0 min-w-0 flex-1 flex-col`}>
          {current ? (
            <ChatPane key={current.id} conversation={current} query={query} onCloseSearch={() => { setDraftQuery('') }} jump={jump} />
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-1.5 px-4 text-center">
              <MessagesSquare className="size-12 text-muted/70" strokeWidth={1.5} aria-hidden="true" />
              <p className="mt-1 text-sm font-medium">{t('messenger.pick')}</p>
              <p className="text-xs text-muted">{t('messenger.pickHint')}</p>
            </div>
          )}
        </section>
      </div>
      {creating !== null ? (
        <NewConversationDialog key={creating} onClose={() => { setCreating(null) }} onOpen={(id) => { setCreating(null); open(id) }} />
      ) : null}
      {group && current ? <GroupDialog key={current.id} conversation={current} onClose={() => { setGroup(false) }} /> : null}
    </div>
  )
}
