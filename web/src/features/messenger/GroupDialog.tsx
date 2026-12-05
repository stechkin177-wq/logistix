import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Checkbox } from '../../shared/ui/Checkbox'
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog'
import { Dialog } from '../../shared/ui/Dialog'
import { TextField } from '../../shared/ui/TextField'
import { MAX_GROUP_TITLE } from './NewConversationDialog'
import { useAddMembers, useChatUsers, useLeaveGroup, useRenameGroup } from './hooks'
import type { Conversation } from './types'

/** Состав группы: название, участники, добавить сотрудников, выйти из группы. */
export function GroupDialog({ conversation, onClose, onLeft }: { conversation: Conversation; onClose: () => void; onLeft: () => void }) {
  const { t } = useTranslation()
  const users = useChatUsers()
  const rename = useRenameGroup(conversation.id)
  const add = useAddMembers(conversation.id)
  const leave = useLeaveGroup(conversation.id)
  const [title, setTitle] = useState(conversation.title)
  const [picked, setPicked] = useState<number[]>([])
  const [confirm, setConfirm] = useState(false)
  const inGroup = new Set(conversation.members.map((m) => m.id))
  const candidates = (users.data ?? []).filter((u) => !inGroup.has(u.id))
  const error = rename.error ?? add.error
  const busy = rename.isPending || add.isPending
  const changed = title.trim() !== conversation.title && title.trim() !== ''
  const save = () => {
    if (changed) rename.mutate(title.trim())
    if (picked.length > 0) add.mutate(picked, { onSuccess: () => { setPicked([]) } })
  }
  return (
    <Dialog
      open
      title={t('messenger.groupTitleDialog')}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button variant="dangerGhost" onClick={() => { setConfirm(true) }} disabled={busy}>{t('messenger.leave')}</Button>
          <Button onClick={onClose} disabled={busy}>{t('messenger.close')}</Button>
          <Button variant="primary" onClick={save} disabled={busy || (!changed && picked.length === 0)}>{t('common.save')}</Button>
        </>
      }
    >
      <div className="space-y-3">
        {error ? <Banner kind="error">{errorMessage(error, t)}</Banner> : null}
        <TextField label={t('messenger.groupTitle')} maxLength={MAX_GROUP_TITLE} value={title} onChange={(e) => { setTitle(e.target.value) }} />
        <section aria-label={t('messenger.members')}>
          <h3 className="mb-1 text-sm font-semibold">{t('messenger.members')} ({conversation.members.length})</h3>
          <ul className="flex flex-wrap gap-1.5 text-sm">
            {conversation.members.map((m) => <li key={m.id} className="rounded-full bg-surface-2 px-2.5 py-0.5">{m.name}</li>)}
          </ul>
        </section>
        {candidates.length > 0 ? (
          <section aria-label={t('messenger.addMembers')}>
            <h3 className="mb-1 text-sm font-semibold">{t('messenger.addMembers')}</h3>
            <ul className="thin-scroll max-h-52 divide-y divide-line overflow-y-auto rounded-control border border-line">
              {candidates.map((u) => (
                <li key={u.id}>
                  <Checkbox
                    className="w-full px-3"
                    label={u.name}
                    checked={picked.includes(u.id)}
                    onChange={() => { setPicked((cur) => (cur.includes(u.id) ? cur.filter((x) => x !== u.id) : [...cur, u.id])) }}
                  />
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
      <ConfirmDialog
        open={confirm}
        danger
        title={t('messenger.leaveTitle')}
        message={t('messenger.leaveMessage', { name: conversation.title })}
        confirmLabel={t('messenger.leave')}
        busy={leave.isPending}
        error={leave.isError ? errorMessage(leave.error, t) : undefined}
        onConfirm={() => { leave.mutate(undefined, { onSuccess: onLeft }) }}
        onCancel={() => { setConfirm(false); leave.reset() }}
      />
    </Dialog>
  )
}
