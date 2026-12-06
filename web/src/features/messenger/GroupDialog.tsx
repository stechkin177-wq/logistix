import { useRef, useState, type ChangeEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog'
import { Dialog } from '../../shared/ui/Dialog'
import { X } from '../../shared/ui/icons'
import { pushToast } from '../../shared/ui/toast'
import { Avatar } from './Avatar'
import { matchesPerson } from './format'
import { UserMinus, UserPlus } from './icons'
import { PersonRow, SearchField } from './People'
import { useAddMembers, useChatUsers, useLeaveGroup, useRemoveMember, useUpdateGroup } from './hooks'
import type { Conversation } from './types'

export const MAX_GROUP_TITLE = 120
const ICON_SIZE = 128
const ICON_MAX_CHARS = 100_000

/** Картинку из файла - в квадрат 128x128 (webp): значок хранится прямо в разговоре, без файлов. */
async function compressIcon(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  canvas.width = ICON_SIZE
  canvas.height = ICON_SIZE
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas')
  const side = Math.min(bitmap.width, bitmap.height)
  ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, ICON_SIZE, ICON_SIZE)
  const url = canvas.toDataURL('image/webp', 0.8)
  if (url.length > ICON_MAX_CHARS) throw new Error('big')
  return url
}

/** Настройки группы (как у TransPRO): значок, название, участники с «Добавить», выйти из группы. Меняет админ. */
export function GroupDialog({ conversation, onClose }: { conversation: Conversation; onClose: () => void }) {
  const { t } = useTranslation()
  const users = useChatUsers()
  const update = useUpdateGroup(conversation.id)
  const add = useAddMembers(conversation.id)
  const remove = useRemoveMember(conversation.id)
  const leave = useLeaveGroup(conversation.id)
  const [title, setTitle] = useState(conversation.title)
  const [icon, setIcon] = useState(conversation.icon)
  const [adding, setAdding] = useState(false)
  const [filter, setFilter] = useState('')
  const [confirm, setConfirm] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const admin = conversation.is_admin && !conversation.left
  const inGroup = new Set(conversation.members.map((m) => m.id))
  const candidates = (users.data ?? []).filter((u) => !inGroup.has(u.id)).filter((u) => matchesPerson(u, filter))
  const busy = update.isPending || add.isPending || remove.isPending
  const error = update.error ?? add.error ?? remove.error
  const valid = title.trim() !== ''

  const pick = async (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = event.target.files?.[0]
    event.target.value = ''
    if (!chosen) return
    if (!chosen.type.startsWith('image/')) { pushToast('error', t('messenger.notImage')); return }
    try { setIcon(await compressIcon(chosen)) } catch { pushToast('error', t('messenger.imageFailed')) }
  }
  const save = () => {
    update.mutate({ title: title.trim(), icon }, { onSuccess: () => { pushToast('info', t('messenger.groupSaved')); onClose() } })
  }

  return (
    <Dialog
      open
      title={t('messenger.groupTitleDialog')}
      onClose={onClose}
      busy={busy}
      width="max-w-lg"
      footer={
        <>
          {!conversation.left ? (
            <Button variant="dangerGhost" className="mr-auto" onClick={() => { setConfirm(true) }} disabled={busy}>{t('messenger.leave')}</Button>
          ) : null}
          <Button variant="ghost" onClick={onClose} disabled={busy}>{admin ? t('messenger.cancel') : t('messenger.close')}</Button>
          {admin ? <Button variant="primary" onClick={save} disabled={busy || !valid}>{t('common.save')}</Button> : null}
        </>
      }
    >
      <div className="space-y-5">
        {error ? <Banner kind="error">{errorMessage(error, t)}</Banner> : null}
        <div className="flex items-center gap-3">
          <Avatar kind="group" src={icon} size="lg" />
          {admin ? (
            <div className="flex flex-col items-start gap-0.5">
              <input ref={file} type="file" accept="image/*" className="hidden" aria-label={t('messenger.setIcon')} onChange={(e) => { void pick(e) }} />
              <button type="button" onClick={() => { file.current?.click() }} className="text-sm text-brand-600 hover:underline dark:text-brand-300">
                {icon ? t('messenger.replaceIcon') : t('messenger.setIcon')}
              </button>
              {icon ? <button type="button" onClick={() => { setIcon('') }} className="text-xs text-muted hover:text-red-600">{t('messenger.removeIcon')}</button> : null}
            </div>
          ) : null}
        </div>
        <div>
          <label htmlFor="group-title" className="mb-1 block text-sm font-medium">
            {t('messenger.groupName')}<span className="ml-0.5 text-red-500" aria-hidden="true">*</span>
          </label>
          <input
            id="group-title"
            required
            maxLength={MAX_GROUP_TITLE}
            value={title}
            disabled={!admin}
            onChange={(e) => { setTitle(e.target.value) }}
            className="h-9 w-full rounded-control border border-line bg-surface px-3 text-sm text-ink outline-brand-500 transition-colors hover:border-slate-300 focus:border-brand-500 disabled:opacity-70 dark:hover:border-slate-500"
          />
        </div>
        <section aria-label={t('messenger.members')}>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-medium">{t('messenger.members')}</h3>
            {admin ? (
              <button type="button" onClick={() => { setAdding((v) => !v); setFilter('') }} className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-sm text-ink transition-colors hover:bg-surface-2">
                {adding ? <X className="size-4" aria-hidden="true" /> : <UserPlus className="size-4" aria-hidden="true" />}
                {adding ? t('messenger.done') : t('messenger.add')}
              </button>
            ) : null}
          </div>
          <ul className="thin-scroll max-h-56 overflow-y-auto">
            {conversation.members.map((m) => (
              <li key={m.id}>
                <PersonRow
                  as="div"
                  name={m.name}
                  phone={m.phone}
                  right={
                    m.is_admin ? (
                      <span className="shrink-0 rounded-md border border-line bg-surface-2 px-1.5 py-0.5 text-[11px] text-ink">{t('messenger.adminBadge')}</span>
                    ) : admin ? (
                      <button
                        type="button"
                        aria-label={t('messenger.removeMember', { name: m.name })}
                        title={t('messenger.removeMember', { name: m.name })}
                        disabled={busy}
                        onClick={() => { remove.mutate(m.id) }}
                        className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-red-500 transition-colors hover:bg-red-50 disabled:opacity-50 dark:hover:bg-red-950"
                      >
                        <UserMinus className="size-[18px]" aria-hidden="true" />
                      </button>
                    ) : null
                  }
                />
              </li>
            ))}
          </ul>
          {adding ? (
            <div className="mt-2 space-y-2">
              <div className="flex"><SearchField value={filter} onChange={setFilter} placeholder={t('messenger.whoToCall')} label={t('messenger.whoToCall')} autoFocus /></div>
              <ul className="thin-scroll max-h-44 overflow-y-auto">
                {candidates.length === 0 ? <li className="py-3 text-center text-sm text-muted">{t('messenger.nobodyToAdd')}</li> : null}
                {candidates.map((u) => (
                  <li key={u.id}><PersonRow name={u.name} phone={u.phone} disabled={busy} onClick={() => { add.mutate([u.id]) }} /></li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      </div>
      <ConfirmDialog
        open={confirm}
        danger
        title={t('messenger.leaveTitle')}
        message={t('messenger.leaveMessage', { name: conversation.title })}
        confirmLabel={t('messenger.leave')}
        busy={leave.isPending}
        error={leave.isError ? errorMessage(leave.error, t) : undefined}
        onConfirm={() => { leave.mutate(undefined, { onSuccess: () => { pushToast('info', t('messenger.leftToast')); setConfirm(false); onClose() } }) }}
        onCancel={() => { setConfirm(false); leave.reset() }}
      />
    </Dialog>
  )
}
