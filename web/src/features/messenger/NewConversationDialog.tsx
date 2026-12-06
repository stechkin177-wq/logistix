import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Dialog } from '../../shared/ui/Dialog'
import { Users } from '../../shared/ui/icons'
import { Spinner } from '../../shared/ui/Spinner'
import { MAX_GROUP_TITLE } from './GroupDialog'
import { matchesPerson } from './format'
import { UserRound } from './icons'
import { PersonRow, SearchField } from './People'
import { useChatUsers, useCreateGroup, useOpenDirect } from './hooks'

/** «Новый разговор»: личный (выбор сотрудника) или группа (название и участники). */
export function NewConversationDialog({ onClose, onOpen }: { onClose: () => void; onOpen: (id: number) => void }) {
  const { t } = useTranslation()
  const users = useChatUsers()
  const direct = useOpenDirect()
  const group = useCreateGroup()
  const [mode, setMode] = useState<'direct' | 'group'>('direct')
  const [filter, setFilter] = useState('')
  const [title, setTitle] = useState('')
  const [picked, setPicked] = useState<number[]>([])
  const list = (users.data ?? []).filter((u) => matchesPerson(u, filter))
  const busy = direct.isPending || group.isPending
  const error = mode === 'direct' ? direct.error : group.error
  const toggle = (id: number) => { setPicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id])) }
  const submitGroup = () => {
    if (!title.trim() || picked.length === 0) return
    group.mutate({ title: title.trim(), users: picked }, { onSuccess: (c) => { onOpen(c.id) } })
  }
  return (
    <Dialog
      open
      title={t('messenger.newTitle')}
      onClose={onClose}
      busy={busy}
      width="max-w-lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>{t('messenger.cancel')}</Button>
          {mode === 'group' ? (
            <Button variant="primary" onClick={submitGroup} disabled={busy || !title.trim() || picked.length === 0}>{t('messenger.createGroup')} ({picked.length})</Button>
          ) : null}
        </>
      }
    >
      <div className="space-y-4">
        <div role="group" aria-label={t('messenger.newKind')} className="grid grid-cols-2 gap-1 rounded-control border border-line bg-surface-2 p-1">
          {([['direct', t('messenger.kindDirect'), UserRound], ['group', t('messenger.kindGroup'), Users]] as const).map(([value, label, Icon]) => (
            <button
              key={value}
              type="button"
              aria-pressed={mode === value}
              onClick={() => { setMode(value) }}
              className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-md text-sm font-medium transition-all ${mode === value ? 'bg-brand-600 text-brand-fg shadow-sm' : 'text-muted hover:text-ink'}`}
            >
              <Icon className="size-4" aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
        {error ? <Banner kind="error">{errorMessage(error, t)}</Banner> : null}
        {mode === 'group' ? (
          <div>
            <label htmlFor="new-group-title" className="mb-1 block text-sm font-medium">
              {t('messenger.groupTitle')}<span className="ml-0.5 text-red-500" aria-hidden="true">*</span>
            </label>
            <input
              id="new-group-title"
              required
              maxLength={MAX_GROUP_TITLE}
              placeholder={t('messenger.groupExample')}
              value={title}
              onChange={(e) => { setTitle(e.target.value) }}
              className="h-9 w-full rounded-control border border-line bg-surface px-3 text-sm text-ink outline-brand-500 transition-colors placeholder:text-muted hover:border-slate-300 focus:border-brand-500 dark:hover:border-slate-500"
            />
          </div>
        ) : null}
        <div className="flex"><SearchField value={filter} onChange={setFilter} placeholder={t('messenger.findPersonPlaceholder')} label={t('messenger.findPerson')} autoFocus clearLabel={t('messenger.clear')} /></div>
        {users.isPending ? <Spinner label={t('common.loading')} /> : null}
        {users.isError ? <Banner kind="error">{errorMessage(users.error, t)}</Banner> : null}
        {users.data && users.data.length === 0 ? <p className="py-3 text-center text-sm text-muted">{t('messenger.noPeople')}</p> : null}
        {users.data && users.data.length > 0 && list.length === 0 ? <p className="py-3 text-center text-sm text-muted">{t('messenger.nobodyFound')}</p> : null}
        <ul className="thin-scroll max-h-72 overflow-y-auto">
          {list.map((u) => (
            <li key={u.id}>
              {mode === 'direct' ? (
                <PersonRow name={u.name} phone={u.phone} disabled={busy} onClick={() => { direct.mutate(u.id, { onSuccess: (c) => { onOpen(c.id) } }) }} />
              ) : (
                <PersonRow name={u.name} phone={u.phone} selected={picked.includes(u.id)} onClick={() => { toggle(u.id) }} />
              )}
            </li>
          ))}
        </ul>
      </div>
    </Dialog>
  )
}
