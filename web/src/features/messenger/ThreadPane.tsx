import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { useSession } from '../../shared/auth/useSession'
import { Banner } from '../../shared/ui/Banner'
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog'
import { ArrowLeft } from '../../shared/ui/icons'
import { Spinner } from '../../shared/ui/Spinner'
import { pushToast } from '../../shared/ui/toast'
import { Composer, type ReplyTarget } from './Composer'
import { GitBranch } from './icons'
import { MessageBubble } from './MessageBubble'
import type { MessageAction } from './MessageMenu'
import { useEditMessage, useReact, useRemoveMessage, useSendMessage, useThread } from './hooks'
import type { ChatMessage, Conversation } from './types'

interface Props {
  conversation: Conversation
  rootId: number
  canWrite: boolean
  onBack: () => void
  onForward: (message: ChatMessage) => void
}

/** Ветка под сообщением: обсуждение, которое не попадает в общий чат (там остаётся только счётчик). */
export function ThreadPane({ conversation, rootId, canWrite, onBack, onForward }: Props) {
  const { t } = useTranslation()
  const { session } = useSession()
  const me = session?.user.id
  const id = conversation.id
  const thread = useThread(id, rootId)
  const send = useSendMessage(id)
  const edit = useEditMessage(id)
  const remove = useRemoveMessage(id)
  const react = useReact(id)
  const [reply, setReply] = useState<ReplyTarget | null>(null)
  const [editing, setEditing] = useState<ChatMessage | null>(null)
  const [removing, setRemoving] = useState<ChatMessage | null>(null)
  const [focusSignal, setFocusSignal] = useState(0)
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const people = useMemo(() => conversation.members.filter((m) => m.id !== me), [conversation.members, me])
  const root = thread.data?.root
  const replies = thread.data?.results ?? []
  const last = replies.at(-1)?.id

  useLayoutEffect(() => {
    const el = scroller.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [last, root?.id])

  const onAction = (message: ChatMessage, action: MessageAction) => {
    if (action.type === 'reply') { setReply({ message, quote: action.quote }); setEditing(null); setFocusSignal((n) => n + 1) }
    else if (action.type === 'react') react.mutate({ messageId: message.id, emoji: action.emoji })
    else if (action.type === 'forward') onForward(message)
    else if (action.type === 'edit') { setEditing(message); setReply(null); setFocusSignal((n) => n + 1) }
    else if (action.type === 'remove') setRemoving(message)
  }
  const submit = async (text: string, mentionIds: number[]) => {
    try {
      if (editing) { await edit.mutateAsync({ messageId: editing.id, text, mentionIds }); setEditing(null); return }
      const target = reply
      setReply(null)
      stick.current = true
      await send.mutateAsync({ text, thread_root: rootId, reply_to: target?.message.id ?? null, quote: target?.quote ?? null, mention_ids: mentionIds })
    } catch (error) {
      pushToast('error', errorMessage(error, t))
      throw error
    }
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <button type="button" onClick={onBack} className="inline-flex h-8 items-center gap-1.5 rounded-control px-2 text-sm text-muted transition-colors hover:bg-surface-2 hover:text-ink">
          <ArrowLeft className="size-4" aria-hidden="true" />
          {t('messenger.backToChat')}
        </button>
        <span className="ml-auto inline-flex items-center gap-1.5 text-sm font-medium"><GitBranch className="size-4 text-brand-600 dark:text-brand-300" aria-hidden="true" />{t('messenger.thread')}</span>
      </div>
      <div
        ref={scroller}
        onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 100 }}
        className="thin-scroll min-h-0 flex-1 overflow-y-auto px-3 py-3"
      >
        {thread.isPending ? <div className="flex justify-center py-6"><Spinner label={t('common.loading')} /></div> : null}
        {thread.isError ? <Banner kind="error">{errorMessage(thread.error, t)}</Banner> : null}
        {root ? (
          <>
            <div className="mb-2 rounded-card border border-line bg-surface-2/60 p-1">
              <MessageBubble message={root} conversation={conversation} showAuthor={conversation.kind === 'group'} canWrite={canWrite} inThread onAction={onAction} />
            </div>
            {replies.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-muted">{t('messenger.threadEmpty')}</p>
            ) : (
              <ul>
                {replies.map((m, i) => (
                  <li key={m.id}>
                    <MessageBubble message={m} conversation={conversation} showAuthor={conversation.kind === 'group' && replies[i - 1]?.author !== m.author} canWrite={canWrite} inThread animate onAction={onAction} />
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : null}
      </div>
      {canWrite && root ? (
        <Composer
          people={people}
          placeholder={t('messenger.threadPlaceholder')}
          reply={reply}
          editing={editing}
          focusSignal={focusSignal}
          onCancel={() => { setReply(null); setEditing(null) }}
          onSubmit={submit}
        />
      ) : null}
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
    </div>
  )
}
