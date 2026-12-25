import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { Banner } from '../../shared/ui/Banner'
import { Spinner } from '../../shared/ui/Spinner'
import { Avatar } from './Avatar'
import { highlight } from './highlight'
import { useDraftsVersion, getDraft } from './drafts'
import { formatPhone, matchesPerson, useClock } from './format'
import { Archive, ArchiveRestore, MessagesSquare, SquarePen, Star } from './icons'
import { ArrowLeft } from '../../shared/ui/icons'
import { SwipeRow } from './SwipeRow'
import { pushToast } from '../../shared/ui/toast'
import { SearchField } from './People'
import { useChatUsers, useConversations, useMessageSearch, useSetFlags } from './hooks'
import type { ChatUser, Conversation, SearchHit } from './types'
import { LABEL_CLASS } from '../../shared/ui/fieldStyles'

interface Props {
  activeId: number | null
  filter: string
  onFilter: (value: string) => void
  onOpen: (id: number) => void
  onNew: () => void
  onPerson: (user: ChatUser) => void
  onHit: (hit: SearchHit) => void
}

function peerOf(c: Conversation) {
  return c.kind === 'direct' ? c.members.find((m) => m.name === c.title) : undefined
}

interface RowProps {
  c: Conversation
  active: boolean
  filter: string
  onOpen: () => void
  onStar: () => void
  onArchive: () => void
  /** Сдвинутая влево строка в списке одна. */
  swiped: boolean
  onSwiped: (open: boolean) => void
}

const HOVER_ICON = 'inline-flex size-8 items-center justify-center rounded-control text-muted hover:bg-line/70 hover:text-ink'

function Row({ c, active, filter, onOpen, onStar, onArchive, swiped, onSwiped }: RowProps) {
  const { t } = useTranslation()
  const { listStamp } = useClock()
  useDraftsVersion()
  const last = c.last_message
  const draft = active ? '' : getDraft(c.id)
  const phone = peerOf(c)?.phone
  const preview = last
    ? last.removed
      ? t('messenger.removed')
      : last.text
    : t('messenger.noMessages')
  const prefix = draft ? '' : last && !last.removed ? (last.mine ? `${t('messenger.you')}: ` : c.kind === 'group' ? `${last.author_name}: ` : '') : ''
  const ArchiveIcon = c.archived ? ArchiveRestore : Archive
  const starLabel = t(c.starred ? 'messenger.unstar' : 'messenger.star')
  const archiveLabel = t(c.archived ? 'messenger.unarchive' : 'messenger.archive')
  return (
    <li className="group relative">
      <SwipeRow
        open={swiped}
        onOpenChange={onSwiped}
        onFull={onArchive}
        actions={
          <>
            <button type="button" aria-label={starLabel} title={starLabel} onClick={onStar} className="flex w-[72px] items-center justify-center bg-amber-500 text-white">
              <Star className={`size-5 ${c.starred ? 'fill-current' : ''}`} aria-hidden="true" />
            </button>
            <button type="button" aria-label={archiveLabel} title={archiveLabel} onClick={onArchive} className="flex flex-1 items-center justify-center bg-brand-600 text-brand-fg">
              <ArchiveIcon className="size-5" aria-hidden="true" />
            </button>
          </>
        }
      >
      <button
        type="button"
        aria-current={active ? 'true' : undefined}
        onClick={onOpen}
        className={`flex w-full items-center gap-3 rounded-lg p-2.5 text-left transition-colors hover:bg-surface-2 active:bg-surface-2/70 ${active ? 'bg-surface-2 ring-1 ring-line' : ''}`}
      >
        <Avatar kind={c.kind} src={c.icon} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className={`min-w-0 flex-1 truncate ${c.unread > 0 ? 'font-semibold' : 'font-medium'}`}>{highlight(c.title, filter)}</span>
            {c.starred ? <Star className="size-3.5 shrink-0 fill-amber-500 text-amber-500" role="img" aria-label={t('messenger.starred')} /> : null}
            {last ? <span className={`shrink-0 text-xs tabular-nums ${c.unread > 0 ? 'font-medium text-brand-600 dark:text-brand-300' : 'text-muted'}`}>{listStamp(last.created_at)}</span> : null}
          </span>
          {phone ? <span className="block truncate text-xs text-muted">{highlight(formatPhone(phone), filter)}</span> : null}
          <span className="mt-0.5 flex items-center gap-2">
            <span className={`min-w-0 flex-1 truncate text-sm ${c.unread > 0 ? 'text-ink' : 'text-muted'} ${last?.removed ? 'italic' : ''}`}>
              {draft ? (
                <>
                  <span className="text-red-600 dark:text-red-400">{t('messenger.draft')}</span>
                  {draft}
                </>
              ) : (
                <>
                  {prefix ? <span className="text-muted">{prefix}</span> : null}
                  {preview}
                </>
              )}
            </span>
            <span className="flex shrink-0 items-center gap-1">
              {c.mentions > 0 ? (
                <span title={t('messenger.mentionsCount', { count: c.mentions })} aria-label={t('messenger.mentionsCount', { count: c.mentions })} className="inline-flex size-5 items-center justify-center rounded-full bg-amber-500 text-[11px] font-bold leading-none text-white">@</span>
              ) : null}
              {c.unread > 0 ? (
                <span className="min-w-5 rounded-full bg-brand-600 px-1.5 text-center text-[11px] font-semibold leading-5 text-brand-fg" aria-label={t('messenger.unreadCount', { count: c.unread })}>
                  {c.unread > 99 ? '99+' : c.unread}
                </span>
              ) : null}
            </span>
          </span>
        </span>
      </button>
      </SwipeRow>
      {/* мышь и клавиатура: те же действия значками поверх строки */}
      <span className="absolute inset-y-1 right-1.5 hidden items-center gap-0.5 rounded-lg bg-surface-2 pl-1 pointer-fine:group-focus-within:flex pointer-fine:group-hover:flex">
        <button type="button" aria-label={starLabel} title={starLabel} aria-pressed={c.starred} onClick={onStar} className={HOVER_ICON}>
          <Star className={`size-[18px] ${c.starred ? 'fill-amber-500 text-amber-500' : ''}`} aria-hidden="true" />
        </button>
        <button type="button" aria-label={archiveLabel} title={archiveLabel} onClick={onArchive} className={HOVER_ICON}>
          <ArchiveIcon className="size-[18px]" aria-hidden="true" />
        </button>
      </span>
    </li>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-2">
      <h3 className={`px-2 pb-1 pt-2 ${LABEL_CLASS}`}>{title}</h3>
      {children}
    </section>
  )
}

/** Левая колонка: поиск по имени или номеру, значок «Новый разговор», список разговоров (и сотрудники, и сообщения при поиске). */
export function ConversationList({ activeId, filter, onFilter, onOpen, onNew, onPerson, onHit }: Props) {
  const { t } = useTranslation()
  const list = useConversations()
  const users = useChatUsers(filter.trim().length > 0)
  const hits = useMessageSearch(filter)
  const { dayLabel } = useClock()
  // избранные наверху, внутри - порядок сервера (свежие выше)
  const rows = useMemo(() => [...(list.data ?? [])].sort((a, b) => Number(b.starred) - Number(a.starred)), [list.data])
  const flags = useSetFlags()
  const [archive, setArchive] = useState(false)
  const [swiped, setSwiped] = useState<number | null>(null)
  const archived = rows.filter((c) => c.archived)
  const archivedUnread = archived.reduce((sum, c) => sum + c.unread, 0)
  const inArchive = archive && archived.length > 0
  const star = (c: Conversation) => { setSwiped(null); flags.mutate({ id: c.id, starred: !c.starred }) }
  const toArchive = (c: Conversation) => {
    setSwiped(null)
    const next = !c.archived
    flags.mutate({ id: c.id, archived: next }, {
      onSuccess: () => {
        pushToast('success', t(next ? 'messenger.archivedToast' : 'messenger.unarchivedToast', { title: c.title }))
      },
    })
  }
  const q = filter.trim()
  const shown = useMemo(
    () => (q ? rows.filter((c) => c.title.toLowerCase().includes(q.toLowerCase()) || (peerOf(c) ? matchesPerson(peerOf(c) ?? { name: '', phone: '' }, q) : false)) : rows.filter((c) => c.archived === inArchive)),
    [rows, q, inArchive],
  )
  // сотрудники, с которыми личного разговора ещё нет: найти человека и сразу написать
  const people = useMemo(() => {
    if (!q) return []
    const have = new Set(rows.filter((c) => c.kind === 'direct').flatMap((c) => c.members.map((m) => m.id)))
    return (users.data ?? []).filter((u) => matchesPerson(u, q) && !have.has(u.id))
  }, [rows, users.data, q])
  const found = hits.data ?? []
  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="flex gap-2">
        <SearchField value={filter} onChange={onFilter} placeholder={t('messenger.listSearch')} label={t('messenger.listSearchLabel')} clearLabel={t('messenger.clear')} />
        <button
          type="button"
          title={t('messenger.newConversation')}
          aria-label={t('messenger.newConversation')}
          onClick={onNew}
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-control border border-line bg-surface-2 text-ink shadow-sm transition-all hover:bg-line/60 active:scale-95"
        >
          <SquarePen className="size-5" aria-hidden="true" />
        </button>
      </div>
      {list.isError ? <Banner kind="error">{errorMessage(list.error, t)}</Banner> : null}
      <div className="thin-scroll min-h-0 flex-1 overflow-y-auto" aria-label={t('messenger.listLabel')} role="complementary">
        {list.isPending ? <div className="p-3"><Spinner label={t('common.loading')} /></div> : null}
        {list.data && shown.length === 0 && people.length === 0 && (q === '' || found.length === 0) ? (
          <div className="flex flex-col items-center gap-1.5 px-4 py-12 text-center">
            <span className="mb-1 inline-flex size-11 items-center justify-center rounded-full bg-surface-2 text-muted"><MessagesSquare className="size-5" aria-hidden="true" /></span>
            <p className="text-sm font-medium">{q ? t('messenger.nothingFoundList') : t('messenger.empty')}</p>
            <p className="max-w-56 text-xs text-muted">{q ? t('messenger.nothingFoundListHint') : t('messenger.emptyHint')}</p>
          </div>
        ) : null}
        {q === '' && archived.length > 0 ? (
          <button type="button" aria-expanded={inArchive} onClick={() => { setArchive(!inArchive); setSwiped(null) }} aria-label={t(inArchive ? 'messenger.archiveBack' : 'messenger.archiveOpen')} className="mb-0.5 flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-sm font-medium hover:bg-surface-2">
            <span className="inline-flex size-10 shrink-0 items-center justify-center text-muted">{inArchive ? <ArrowLeft className="size-5" aria-hidden="true" /> : <Archive className="size-5" aria-hidden="true" />}</span>
            <span className="min-w-0 flex-1">{t('messenger.archiveTitle')}</span>
            {inArchive ? null : archivedUnread > 0
              ? <span aria-label={t('messenger.unreadCount', { count: archivedUnread })} className="min-w-5 rounded-full bg-brand-600 px-1.5 text-center text-[11px] font-semibold leading-5 text-brand-fg">{archivedUnread}</span>
              : <span className="text-xs tabular-nums text-muted">{archived.length}</span>}
          </button>
        ) : null}
        {shown.length > 0 ? (
          <ul className="space-y-0.5">
            {shown.map((c) => <Row key={c.id} c={c} active={c.id === activeId} filter={q} onOpen={() => { onOpen(c.id) }} onStar={() => { star(c) }} onArchive={() => { toArchive(c) }}
              swiped={swiped === c.id} onSwiped={(on) => { setSwiped(on ? c.id : null) }} />)}
          </ul>
        ) : null}
        {people.length > 0 ? (
          <Section title={t('messenger.colleagues')}>
            <ul className="space-y-0.5">
              {people.map((u) => (
                <li key={u.id}>
                  <button type="button" onClick={() => { onPerson(u) }} className="flex w-full items-center gap-3 rounded-lg p-2.5 text-left transition-colors hover:bg-surface-2">
                    <Avatar kind="direct" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{highlight(u.name, q)}</span>
                      {u.phone ? <span className="block truncate text-xs text-muted">{highlight(formatPhone(u.phone), q)}</span> : null}
                    </span>
                    <SquarePen className="size-4 shrink-0 text-muted" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </Section>
        ) : null}
        {q.length >= 2 && found.length > 0 ? (
          <Section title={t('messenger.inMessages')}>
            <ul className="space-y-0.5">
              {found.map((h) => (
                <li key={h.id}>
                  <button type="button" onClick={() => { onHit(h) }} className="block w-full rounded-lg p-2.5 text-left transition-colors hover:bg-surface-2">
                    <span className="flex items-baseline gap-2">
                      <span className="min-w-0 flex-1 truncate text-sm font-medium">{h.conversation_title}</span>
                      <span className="shrink-0 text-xs tabular-nums text-muted">{dayLabel(h.created_at)}</span>
                    </span>
                    <span className="mt-0.5 line-clamp-2 block text-sm text-muted">{h.mine ? `${t('messenger.you')}: ` : `${h.author_name}: `}{highlight(h.text, q)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </Section>
        ) : null}
      </div>
    </div>
  )
}
