import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Checkbox } from '../../shared/ui/Checkbox'
import { Dialog } from '../../shared/ui/Dialog'
import { SegmentedControl } from '../../shared/ui/SegmentedControl'
import { Spinner } from '../../shared/ui/Spinner'
import { TextField } from '../../shared/ui/TextField'
import { useChatUsers, useCreateGroup, useOpenDirect } from './hooks'
import type { ChatUser } from './types'

export const MAX_GROUP_TITLE = 120

function matches(user: ChatUser, filter: string) {
  return user.name.toLowerCase().includes(filter.trim().toLowerCase())
}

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
  const list = (users.data ?? []).filter((u) => matches(u, filter))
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
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>{t('messenger.close')}</Button>
          {mode === 'group' ? (
            <Button variant="primary" onClick={submitGroup} disabled={busy || !title.trim() || picked.length === 0}>{t('messenger.createGroup')}</Button>
          ) : null}
        </>
      }
    >
      <div className="space-y-3">
        <SegmentedControl
          label={t('messenger.newKind')}
          value={mode}
          options={[{ value: 'direct', label: t('messenger.kindDirect') }, { value: 'group', label: t('messenger.kindGroup') }]}
          onChange={(v) => { setMode(v === 'group' ? 'group' : 'direct') }}
        />
        {error ? <Banner kind="error">{errorMessage(error, t)}</Banner> : null}
        {mode === 'group' ? (
          <TextField label={t('messenger.groupTitle')} required maxLength={MAX_GROUP_TITLE} value={title} onChange={(e) => { setTitle(e.target.value) }} />
        ) : null}
        <TextField label={t('messenger.findPerson')} value={filter} onChange={(e) => { setFilter(e.target.value) }} />
        {users.isPending ? <Spinner label={t('common.loading')} /> : null}
        {users.isError ? <Banner kind="error">{errorMessage(users.error, t)}</Banner> : null}
        {users.data && users.data.length === 0 ? <p className="text-sm text-muted">{t('messenger.noPeople')}</p> : null}
        {users.data && users.data.length > 0 && list.length === 0 ? <p className="text-sm text-muted">{t('messenger.nobodyFound')}</p> : null}
        <ul className="thin-scroll max-h-72 divide-y divide-line overflow-y-auto rounded-control border border-line">
          {list.map((u) => (
            <li key={u.id}>
              {mode === 'direct' ? (
                <button
                  type="button"
                  disabled={busy}
                  className="flex w-full items-center px-3 py-2 text-left text-sm hover:bg-surface-2 disabled:opacity-60"
                  onClick={() => { direct.mutate(u.id, { onSuccess: (c) => { onOpen(c.id) } }) }}
                >
                  {u.name}
                </button>
              ) : (
                <Checkbox className="w-full px-3" label={u.name} checked={picked.includes(u.id)} onChange={() => { toggle(u.id) }} />
              )}
            </li>
          ))}
        </ul>
        {mode === 'group' ? <p className="text-xs text-muted">{t('messenger.groupPicked', { count: picked.length })}</p> : null}
      </div>
    </Dialog>
  )
}
