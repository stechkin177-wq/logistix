import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { errorMessage } from '../../shared/api/errors'
import { useFormat } from '../../shared/format/useFormat'
import { codecs, useUrlState } from '../../shared/hooks/useUrlState'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { EmptyState } from '../../shared/ui/EmptyState'
import { MessageSquare, Plus } from '../../shared/ui/icons'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Spinner } from '../../shared/ui/Spinner'
import { ChatPane } from './ChatPane'
import { useConversations } from './hooks'
import { NewConversationDialog } from './NewConversationDialog'
import type { Conversation } from './types'

const SCHEMA = { c: codecs.id() }

function ConversationRow({ conversation, active, onOpen }: { conversation: Conversation; active: boolean; onOpen: () => void }) {
  const { t } = useTranslation()
  const { date } = useFormat()
  const last = conversation.last_message
  const preview = last ? `${last.mine ? `${t('messenger.you')}: ` : conversation.kind === 'group' ? `${last.author_name}: ` : ''}${last.text}` : t('messenger.noMessages')
  return (
    <li>
      <button
        type="button"
        aria-current={active ? 'true' : undefined}
        onClick={onOpen}
        className={`flex w-full items-start gap-2 px-3 py-2.5 text-left hover:bg-surface-2 ${active ? 'bg-brand-50 dark:bg-white/10' : ''}`}
      >
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className={`truncate text-sm ${conversation.unread > 0 ? 'font-semibold' : 'font-medium'}`}>{conversation.title}</span>
            {last ? <span className="shrink-0 text-[11px] tabular-nums text-muted">{date(last.created_at)}</span> : null}
          </span>
          <span className="block truncate text-xs text-muted">{preview}</span>
        </span>
        {conversation.unread > 0 ? (
          <span
            className="mt-0.5 min-w-5 shrink-0 rounded-full bg-brand-600 px-1.5 text-center text-[11px] font-semibold leading-5 text-brand-fg"
            aria-label={t('messenger.unreadCount', { count: conversation.unread })}
          >
            {conversation.unread > 99 ? '99+' : conversation.unread}
          </span>
        ) : null}
      </button>
    </li>
  )
}

/** Внутренний мессенджер: личные и групповые разговоры сотрудников компании. */
export function MessengerPage() {
  const { t } = useTranslation()
  const [state, setState] = useUrlState(SCHEMA)
  const list = useConversations()
  const [creating, setCreating] = useState<number | null>(null)
  const rows = list.data ?? []
  const current = rows.find((c) => c.id === state.c) ?? null
  const open = (id: number | null) => { setState({ c: id }) }
  return (
    <div className="space-y-3">
      <PageHeader
        icon={MessageSquare}
        title={t('nav.messenger')}
        hint="messenger"
        actions={<Button variant="primary" icon={Plus} onClick={() => { setCreating(Date.now()) }}>{t('messenger.newConversation')}</Button>}
      />
      {list.isError ? <Banner kind="error">{errorMessage(list.error, t)}</Banner> : null}
      <div className="flex h-[calc(100dvh-17rem)] min-h-[26rem] gap-3">
        <aside aria-label={t('messenger.listLabel')} className={`${current ? 'hidden md:flex' : 'flex'} min-h-0 w-full shrink-0 flex-col rounded-card border border-line bg-surface shadow-card md:w-80`}>
          {list.isPending ? <div className="p-4"><Spinner label={t('common.loading')} /></div> : null}
          {list.data && rows.length === 0 ? (
            <EmptyState icon={MessageSquare} title={t('messenger.empty')} hint={t('messenger.emptyHint')}>
              <Button variant="primary" icon={Plus} onClick={() => { setCreating(Date.now()) }}>{t('messenger.newConversation')}</Button>
            </EmptyState>
          ) : null}
          <ul className="thin-scroll min-h-0 flex-1 divide-y divide-line overflow-y-auto">
            {rows.map((c) => <ConversationRow key={c.id} conversation={c} active={c.id === state.c} onOpen={() => { open(c.id) }} />)}
          </ul>
        </aside>
        {current ? (
          <ChatPane key={current.id} conversation={current} onBack={() => { open(null) }} />
        ) : (
          <div className="hidden min-w-0 flex-1 items-center justify-center rounded-card border border-line bg-surface shadow-card md:flex">
            <EmptyState icon={MessageSquare} title={t('messenger.pick')} hint={t('messenger.pickHint')} />
          </div>
        )}
      </div>
      {creating !== null ? (
        <NewConversationDialog key={creating} onClose={() => { setCreating(null) }} onOpen={(id) => { setCreating(null); open(id) }} />
      ) : null}
    </div>
  )
}
