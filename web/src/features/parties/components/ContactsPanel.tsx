import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../../shared/api/client'
import { errorMessage } from '../../../shared/api/errors'
import { Badge } from '../../../shared/ui/Badge'
import { Banner } from '../../../shared/ui/Banner'
import { Button } from '../../../shared/ui/Button'
import { Checkbox } from '../../../shared/ui/Checkbox'
import { ConfirmDialog } from '../../../shared/ui/ConfirmDialog'
import { Dialog } from '../../../shared/ui/Dialog'
import { EmptyState } from '../../../shared/ui/EmptyState'
import { Phone, Plus, X } from '../../../shared/ui/icons'
import { DeleteButton, EditButton, IconButton } from '../../../shared/ui/IconButton'
import { Spinner } from '../../../shared/ui/Spinner'
import { TextArea, TextField } from '../../../shared/ui/TextField'
import { WriteButton } from '../../../shared/ui/WriteButton'
import type { ChannelKind, ContactChannel, PartyContact } from '../types'
import { AddChips, useOptionalFields } from './AddChips'

type Owner = { kind: 'client' | 'carrier'; id: number }

const CHANNEL_KINDS: ChannelKind[] = ['phone', 'email', 'address', 'link']
const listKey = (owner: Owner) => ['contacts', owner.kind, owner.id]

interface FormState {
  name: string
  position: string
  document_name: string
  comment: string
  is_primary: boolean
  is_signer: boolean
  phone: string
  email: string
  channels: (ContactChannel & { key: string })[]
}

let counter = 0
const row = (c: ContactChannel) => ({ ...c, key: `ch${String((counter += 1))}` })

function fieldError(error: unknown, name: string): string | undefined {
  const fields = (error as { fields?: Record<string, string[] | string> } | null)?.fields
  const value = fields?.[name]
  return Array.isArray(value) ? value[0] : value
}

function ContactDialog({ owner, contact, onClose }: { owner: Owner; contact: PartyContact | null; onClose: () => void }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const permission = `${owner.kind}s.update`
  const optional = useOptionalFields([...(contact?.document_name ? ['document_name'] : []), ...(contact?.comment ? ['comment'] : [])])
  const [form, setForm] = useState<FormState>({
    name: contact?.name ?? '', position: contact?.position ?? '', document_name: contact?.document_name ?? '', comment: contact?.comment ?? '',
    is_primary: contact?.is_primary ?? false, is_signer: contact?.is_signer ?? false, phone: contact?.phone ?? '', email: contact?.email ?? '',
    channels: (contact?.channels ?? []).map(row),
  })
  const [local, setLocal] = useState<Record<string, string>>({})
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => { setForm((f) => ({ ...f, [k]: v })) }
  const save = useMutation({
    meta: { toast: () => (contact ? 'toasts.parties.contactSaved' : 'toasts.parties.contactAdded') },
    mutationFn: () => {
      const body = {
        ...(contact ? {} : { [owner.kind]: owner.id }),
        name: form.name.trim(), position: form.position, document_name: form.document_name.trim(), comment: form.comment,
        is_primary: form.is_primary, is_signer: form.is_signer, phone: form.phone, email: form.email,
        channels: form.channels.filter((c) => c.value.trim()).map((c) => ({ kind: c.kind, value: c.value.trim() })),
      }
      return contact ? api.patch(`/contacts/${String(contact.id)}/`, body) : api.post('/contacts/', body)
    },
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: ['contacts'] }), qc.invalidateQueries({ queryKey: [`${owner.kind}s`] })]).then(onClose),
  })
  const submit = () => {
    if (!form.name.trim() || !form.phone.trim()) {
      setLocal({ ...(form.name.trim() ? {} : { name: t('errors.requiredField') }), ...(form.phone.trim() ? {} : { phone: t('errors.requiredField') }) })
      return
    }
    setLocal({})
    save.mutate()
  }
  const patchChannel = (key: string, change: Partial<ContactChannel>) => { set('channels', form.channels.map((c) => (c.key === key ? { ...c, ...change } : c))) }
  return (
    <Dialog
      open
      title={contact ? t('parties.contactsPanel.edit') : t('parties.contactsPanel.new')}
      width="max-w-3xl"
      onClose={onClose}
      busy={save.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>{t('common.cancel')}</Button>
          <WriteButton permission={permission} variant="primary" disabled={save.isPending} onClick={submit}>
            {save.isPending ? t('common.saving') : contact ? t('common.save') : t('common.add')}
          </WriteButton>
        </>
      }
    >
      <form noValidate className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit() }}>
        {save.isError && !fieldError(save.error, 'name') ? <Banner kind="error">{errorMessage(save.error, t)}</Banner> : null}
        <div className="grid grid-cols-1 gap-x-6 gap-y-4 md:grid-cols-2">
          <div className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">{t('parties.contactsPanel.main')}</h3>
            <TextField label={t('parties.contactsPanel.fullName')} required value={form.name} error={local.name ?? fieldError(save.error, 'name')} onChange={(e) => { set('name', e.target.value) }} />
            <TextField label={t('parties.contactPosition')} value={form.position} onChange={(e) => { set('position', e.target.value) }} />
            {optional.isShown('document_name') ? (
              <TextField label={t('parties.contactsPanel.documentName')} value={form.document_name} hint={t('parties.contactsPanel.documentNameHint')} onChange={(e) => { set('document_name', e.target.value) }} />
            ) : null}
            {optional.isShown('comment') ? <TextArea label={t('common.comment')} value={form.comment} onChange={(e) => { set('comment', e.target.value) }} /> : null}
            <AddChips
              items={[
                { key: 'document_name', label: t('parties.contactsPanel.documentName') },
                { key: 'comment', label: t('common.comment') },
              ].filter((c) => !optional.isShown(c.key))}
              onAdd={optional.open}
            />
            <div className="flex flex-col items-start gap-1 border-t border-line pt-3">
              <Checkbox label={t('parties.contactsPanel.primary')} checked={form.is_primary} onChange={(e) => { set('is_primary', e.target.checked) }} />
              <Checkbox label={t('parties.contactsPanel.signer')} checked={form.is_signer} onChange={(e) => { set('is_signer', e.target.checked) }} />
              <p className="ml-11 text-xs text-muted">{t('parties.contactsPanel.signerHint')}</p>
            </div>
          </div>
          <div className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">{t('parties.contactsPanel.info')}</h3>
            <TextField label={t('parties.contactPhone')} required type="tel" placeholder="+7 700 000 00 00" value={form.phone} error={local.phone ?? fieldError(save.error, 'phone')} onChange={(e) => { set('phone', e.target.value) }} />
            <TextField label={t('parties.contactEmail')} type="email" value={form.email} error={fieldError(save.error, 'email')} onChange={(e) => { set('email', e.target.value) }} />
            {form.channels.map((c, i) => (
              <div key={c.key} className="flex items-end gap-1">
                <TextField fieldClassName="min-w-0 flex-1" label={t(`parties.contactsPanel.channels.${c.kind}`)} value={c.value} error={fieldError(save.error, `channels.${String(i)}.value`)} onChange={(e) => { patchChannel(c.key, { value: e.target.value }) }} />
                <IconButton icon={X} label={t('common.remove')} onClick={() => { set('channels', form.channels.filter((x) => x.key !== c.key)) }} />
              </div>
            ))}
            <AddChips items={CHANNEL_KINDS.map((k) => ({ key: k, label: t(`parties.contactsPanel.channels.${k}`) }))} onAdd={(k) => { set('channels', [...form.channels, row({ kind: CHANNEL_KINDS.find((x) => x === k) ?? 'phone', value: '' })]) }} />
          </div>
        </div>
      </form>
    </Dialog>
  )
}

/** Вкладка «Контакты»: таблица контактов, окно добавления и правки (основной, подписант, способы связи). */
export function ContactsPanel({ owner }: { owner: Owner }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const permission = `${owner.kind}s.update`
  const list = useQuery({ queryKey: listKey(owner), queryFn: ({ signal }) => api.get<PartyContact[]>('/contacts/', { [owner.kind]: owner.id }, { signal }) })
  const remove = useMutation({
    meta: { toast: 'toasts.parties.contactDeleted' },
    mutationFn: (id: number) => api.delete(`/contacts/${String(id)}/`),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: ['contacts'] }), qc.invalidateQueries({ queryKey: [`${owner.kind}s`] })]),
  })
  const [editing, setEditing] = useState<PartyContact | 'new' | null>(null)
  const [toDelete, setToDelete] = useState<PartyContact | null>(null)
  const rows = list.data ?? []
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted">{t('parties.contactsPanel.count', { count: rows.length })}</p>
        <WriteButton permission={permission} variant="primary" icon={Plus} onClick={() => { setEditing('new') }}>{t('parties.addContact')}</WriteButton>
      </div>
      {list.isPending ? <Spinner label={t('common.loading')} /> : null}
      {list.isError ? <Banner kind="error">{errorMessage(list.error, t)}</Banner> : null}
      {list.data && rows.length === 0 ? <div className="rounded-card border border-line bg-surface"><EmptyState icon={Phone} title={t('parties.noContacts')} hint={t('parties.contactsPanel.emptyHint')} /></div> : null}
      {rows.length > 0 ? (
        <div className="overflow-x-auto rounded-card border border-line bg-surface">
          <table className="stack-table w-full text-left text-sm">
            <thead className="border-b border-line text-sm text-ink">
              <tr>
                <th className="px-4 py-3 font-medium">{t('parties.contactsPanel.contact')}</th>
                <th className="px-4 py-3 font-medium">{t('parties.contactPosition')}</th>
                <th className="px-4 py-3 font-medium">{t('parties.contactPhone')}</th>
                <th className="px-4 py-3 font-medium">{t('parties.contactEmail')}</th>
                <th className="px-4 py-3 font-medium">{t('parties.contactsPanel.other')}</th>
                <th className="w-24 px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((c) => (
                <tr key={c.id}>
                  <td data-label={t('parties.contactsPanel.contact')} className="px-4 py-3">
                    <span className="font-medium">{c.name}</span>
                    <span className="ml-2 inline-flex gap-1 align-middle">
                      {c.is_primary ? <Badge tone="info">{t('parties.contactsPanel.primaryBadge')}</Badge> : null}
                      {c.is_signer ? <Badge tone="info">{t('parties.contactsPanel.signerBadge')}</Badge> : null}
                    </span>
                    {c.document_name ? <span className="block text-xs text-muted">{t('parties.contactsPanel.forDocs')}: {c.document_name}</span> : null}
                  </td>
                  <td data-label={t('parties.contactPosition')} className="px-4 py-3 text-muted">{c.position}</td>
                  <td data-label={t('parties.contactPhone')} className="px-4 py-3 tabular-nums text-muted">{c.phone}</td>
                  <td data-label={t('parties.contactEmail')} className="px-4 py-3 text-muted">{c.email}</td>
                  <td data-label={t('parties.contactsPanel.other')} className="px-4 py-3 text-xs">
                    {c.channels.length === 0 ? null : c.channels.map((ch) => <span key={ch.id} className="block"><span className="text-muted">{t(`parties.contactsPanel.channels.${ch.kind}`)}:</span> {ch.value}</span>)}
                  </td>
                  <td data-actions className="px-4 py-3">
                    <span className="flex justify-end gap-1">
                      <EditButton size="sm" permission={permission} label={t('parties.contactsPanel.editNamed', { name: c.name })} onClick={() => { setEditing(c) }} />
                      <DeleteButton size="sm" permission={permission} label={t('parties.deleteNamed', { name: c.name })} onClick={() => { setToDelete(c) }} />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {editing ? <ContactDialog key={editing === 'new' ? 'new' : editing.id} owner={owner} contact={editing === 'new' ? null : editing} onClose={() => { setEditing(null) }} /> : null}
      <ConfirmDialog
        open={toDelete !== null}
        danger
        title={t('parties.contactsPanel.deleteTitle')}
        message={t('parties.contactsPanel.deleteMessage', { name: toDelete?.name ?? '' })}
        confirmLabel={t('common.delete')}
        busy={remove.isPending}
        error={remove.isError ? errorMessage(remove.error, t) : undefined}
        onConfirm={() => { if (toDelete) remove.mutate(toDelete.id, { onSuccess: () => { setToDelete(null) } }) }}
        onCancel={() => { setToDelete(null); remove.reset() }}
      />
    </section>
  )
}
