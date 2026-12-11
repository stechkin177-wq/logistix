import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../shared/ui/Button'
import { Dialog } from '../../shared/ui/Dialog'
import { pushToast } from '../../shared/ui/toast'
import { Avatar } from './Avatar'
import { matchesPerson } from './format'
import { Check } from './icons'
import { SearchField } from './People'
import { useConversations, useForward } from './hooks'
import type { ChatMessage } from './types'

/** «Переслать»: выбрать, в какие разговоры отправить копию сообщения. */
export function ForwardDialog({ conversationId, message, onClose }: { conversationId: number; message: ChatMessage; onClose: () => void }) {
  const { t } = useTranslation()
  const list = useConversations()
  const forward = useForward(conversationId)
  const [filter, setFilter] = useState('')
  const [picked, setPicked] = useState<number[]>([])
  const rows = (list.data ?? [])
    .filter((c) => !c.left && c.id !== conversationId)
    .filter((c) => matchesPerson({ name: c.title, phone: c.kind === 'direct' ? (c.members.find((m) => m.name === c.title)?.phone ?? '') : '' }, filter))
  const toggle = (id: number) => { setPicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id])) }
  const submit = () => {
    forward.mutate({ messageId: message.id, targets: picked }, {
      onSuccess: ({ count }) => { pushToast('success', t('messenger.forwardedTo', { count })); onClose() },
    })
  }
  return (
    <Dialog
      open
      title={t('messenger.forwardTitle')}
      onClose={onClose}
      busy={forward.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={forward.isPending}>{t('messenger.cancel')}</Button>
          <Button variant="primary" onClick={submit} disabled={forward.isPending || picked.length === 0}>{t('messenger.forwardAction', { count: picked.length })}</Button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="line-clamp-3 rounded-lg border-l-2 border-brand-500 bg-surface-2 p-3 text-sm text-muted">{message.text}</p>
        <div className="flex"><SearchField value={filter} onChange={setFilter} placeholder={t('messenger.forwardSearch')} label={t('messenger.forwardSearch')} autoFocus /></div>
        <ul className="thin-scroll max-h-72 space-y-0.5 overflow-y-auto">
          {rows.length === 0 ? <li className="py-6 text-center text-sm text-muted">{t('messenger.forwardNowhere')}</li> : null}
          {rows.map((c) => {
            const on = picked.includes(c.id)
            return (
              <li key={c.id}>
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => { toggle(c.id) }}
                  className={`flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-surface-2 ${on ? 'bg-brand-50/70 dark:bg-brand-900/30' : ''}`}
                >
                  <Avatar kind={c.kind} src={c.icon} size="sm" />
                  <span className="min-w-0 flex-1 truncate text-sm">{c.title}</span>
                  <span aria-hidden="true" className={`inline-flex size-5 shrink-0 items-center justify-center rounded-md border transition-colors ${on ? 'border-brand-600 bg-brand-600 text-brand-fg' : 'border-line bg-surface'}`}>
                    {on ? <Check className="size-3.5" /> : null}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </div>
    </Dialog>
  )
}
