import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../../shared/api/client'
import { errorMessage } from '../../../shared/api/errors'
import { Badge } from '../../../shared/ui/Badge'
import { Banner } from '../../../shared/ui/Banner'
import { Button } from '../../../shared/ui/Button'
import { Card, CardHeader } from '../../../shared/ui/Card'
import { Checkbox } from '../../../shared/ui/Checkbox'
import { ConfirmDialog } from '../../../shared/ui/ConfirmDialog'
import { Dialog } from '../../../shared/ui/Dialog'
import { EmptyState } from '../../../shared/ui/EmptyState'
import { Pencil, Phone, Plus, Trash2 } from '../../../shared/ui/icons'
import { Select } from '../../../shared/ui/Select'
import { Spinner } from '../../../shared/ui/Spinner'
import { TextArea, TextField } from '../../../shared/ui/TextField'
import { WriteButton } from '../../../shared/ui/WriteButton'
import type { ChannelKind, ContactChannel, PartyContact } from '../types'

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
  const [form, setForm] = useState<FormState>({
    name: contact?.name ?? '', position: contact?.position ?? '', document_name: contact?.document_name ?? '', comment: contact?.comment ?? '',
    is_primary: contact?.is_primary ?? false, is_signer: contact?.is_signer ?? false, phone: contact?.phone ?? '', email: contact?.email ?? '',
    channels: (contact?.channels ?? []).map(row),
  })
  const [local, setLocal] = useState<Record<string, string>>({})
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => { setForm((f) => ({ ...f, [k]: v })) }
  const save = useMutation({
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
    if (!form.name.trim()) {
      setLocal({ name: t('errors.requiredField') })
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
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">{t('parties.contactsPanel.main')}</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <TextField label={t('parties.contactsPanel.fullName')} required value={form.name} error={local.name ?? fieldError(save.error, 'name')} onChange={(e) => { set('name', e.target.value) }} />
          <TextField label={t('parties.contactPosition')} value={form.position} onChange={(e) => { set('position', e.target.value) }} />
          <TextField label={t('parties.contactsPanel.documentName')} value={form.document_name} hint={t('parties.contactsPanel.documentNameHint')} fieldClassName="sm:col-span-2" onChange={(e) => { set('document_name', e.target.value) }} />
          <TextArea label={t('common.comment')} value={form.comment} onChange={(e) => { set('comment', e.target.value) }} />
          <div className="space-y-1">
            <Checkbox label={t('parties.contactsPanel.primary')} checked={form.is_primary} onChange={(e) => { set('is_primary', e.target.checked) }} />
            <Checkbox label={t('parties.contactsPanel.signer')} checked={form.is_signer} onChange={(e) => { set('is_signer', e.target.checked) }} />
            <p className="ml-6 text-xs text-muted">{t('parties.contactsPanel.signerHint')}</p>
          </div>
        </div>
        <h3 className="pt-1 text-xs font-semibold uppercase tracking-wide text-muted">{t('parties.contactsPanel.info')}</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <TextField label={t('parties.contactPhone')} type="tel" value={form.phone} error={fieldError(save.error, 'phone')} onChange={(e) => { set('phone', e.target.value) }} />
          <TextField label={t('parties.contactEmail')} type="email" value={form.email} error={fieldError(save.error, 'email')} onChange={(e) => { set('email', e.target.value) }} />
        </div>
        {form.channels.map((c, i) => (
          <div key={c.key} className="grid grid-cols-[9rem_1fr_auto] items-end gap-2">
            <Select label={t('parties.contactsPanel.channelKind')} value={c.kind} options={CHANNEL_KINDS.map((k) => ({ value: k, label: t(`parties.contactsPanel.channels.${k}`) }))} onChange={(v) => { patchChannel(c.key, { kind: CHANNEL_KINDS.find((k) => k === v) ?? 'phone' }) }} />
            <TextField label={t('parties.contactsPanel.channelValue')} value={c.value} error={fieldError(save.error, `channels.${String(i)}.value`)} onChange={(e) => { patchChannel(c.key, { value: e.target.value }) }} />
            <Button variant="dangerGhost" icon={Trash2} aria-label={t('common.remove')} onClick={() => { set('channels', form.channels.filter((x) => x.key !== c.key)) }} />
          </div>
        ))}
        <Button icon={Plus} onClick={() => { set('channels', [...form.channels, row({ kind: 'phone', value: '' })]) }}>{t('parties.contactsPanel.addChannel')}</Button>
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
    mutationFn: (id: number) => api.delete(`/contacts/${String(id)}/`),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: ['contacts'] }), qc.invalidateQueries({ queryKey: [`${owner.kind}s`] })]),
  })
  const [editing, setEditing] = useState<PartyContact | 'new' | null>(null)
  const [toDelete, setToDelete] = useState<PartyContact | null>(null)
  const rows = list.data ?? []
  return (
    <Card>
      <CardHeader
        title={t('parties.contactsPanel.count', { count: rows.length })}
        actions={<WriteButton permission={permission} variant="primary" icon={Plus} onClick={() => { setEditing('new') }}>{t('parties.addContact')}</WriteButton>}
      />
      {list.isPending ? <div className="p-4"><Spinner label={t('common.loading')} /></div> : null}
      {list.isError ? <div className="p-4"><Banner kind="error">{errorMessage(list.error, t)}</Banner></div> : null}
      {list.data && rows.length === 0 ? <EmptyState icon={Phone} title={t('parties.noContacts')} hint={t('parties.contactsPanel.emptyHint')} /> : null}
      {rows.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line text-xs uppercase text-muted">
              <tr>
                <th className="px-4 py-2 font-medium">{t('parties.contactsPanel.contact')}</th>
                <th className="px-4 py-2 font-medium">{t('parties.contactPosition')}</th>
                <th className="px-4 py-2 font-medium">{t('parties.contactPhone')}</th>
                <th className="px-4 py-2 font-medium">{t('parties.contactEmail')}</th>
                <th className="px-4 py-2 font-medium">{t('parties.contactsPanel.other')}</th>
                <th className="w-24 px-4 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((c) => (
                <tr key={c.id}>
                  <td className="px-4 py-2">
                    <span className="font-medium">{c.name}</span>
                    <span className="ml-2 inline-flex gap-1 align-middle">
                      {c.is_primary ? <Badge tone="success">{t('parties.contactsPanel.primaryBadge')}</Badge> : null}
                      {c.is_signer ? <Badge tone="info">{t('parties.contactsPanel.signerBadge')}</Badge> : null}
                    </span>
                    {c.document_name ? <span className="block text-xs text-muted">{t('parties.contactsPanel.forDocs')}: {c.document_name}</span> : null}
                  </td>
                  <td className="px-4 py-2">{c.position || '—'}</td>
                  <td className="px-4 py-2 tabular-nums">{c.phone || '—'}</td>
                  <td className="px-4 py-2">{c.email || '—'}</td>
                  <td className="px-4 py-2 text-xs">
                    {c.channels.length === 0 ? '—' : c.channels.map((ch) => <span key={ch.id} className="block"><span className="text-muted">{t(`parties.contactsPanel.channels.${ch.kind}`)}:</span> {ch.value}</span>)}
                  </td>
                  <td className="px-4 py-2">
                    <span className="flex justify-end gap-1">
                      <WriteButton permission={permission} variant="ghost" icon={Pencil} aria-label={t('parties.contactsPanel.editNamed', { name: c.name })} onClick={() => { setEditing(c) }} />
                      <WriteButton permission={permission} variant="dangerGhost" icon={Trash2} aria-label={t('parties.deleteNamed', { name: c.name })} onClick={() => { setToDelete(c) }} />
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
    </Card>
  )
}
