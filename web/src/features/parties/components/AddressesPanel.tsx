import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../../shared/api/client'
import { errorMessage } from '../../../shared/api/errors'
import { selectableValues, useHandbookValues } from '../../../shared/handbooks/useHandbook'
import { Badge } from '../../../shared/ui/Badge'
import { Banner } from '../../../shared/ui/Banner'
import { Button } from '../../../shared/ui/Button'
import { Card, CardBody, CardHeader } from '../../../shared/ui/Card'
import { Dialog } from '../../../shared/ui/Dialog'
import { EmptyState } from '../../../shared/ui/EmptyState'
import { Select } from '../../../shared/ui/Select'
import { TextField } from '../../../shared/ui/TextField'
import { WriteButton } from '../../../shared/ui/WriteButton'
import { MapPin, Plus } from '../../../shared/ui/icons'

type Owner = { kind: 'client' | 'carrier'; id: number }

interface PartyAddress {
  id: number
  kind: 'load' | 'unload' | 'legal' | 'postal'
  place: string
  country: number | null
  country_name: string | null
  city: string
  street: string
  postal_code: string
  lat: string | null
  lng: string | null
  contact: string
  note: string
}

const KINDS = ['load', 'unload', 'legal', 'postal'] as const
const key = (owner: Owner) => ['addresses', owner.kind, owner.id]

function AddressDialog({ owner, address, onClose }: { owner: Owner; address: PartyAddress | null; onClose: () => void }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const countries = useHandbookValues('country')
  const [form, setForm] = useState({
    kind: address?.kind ?? 'load', place: address?.place ?? '', country: address?.country ? String(address.country) : '', city: address?.city ?? '',
    street: address?.street ?? '', postal_code: address?.postal_code ?? '', contact: address?.contact ?? '', note: address?.note ?? '',
  })
  const save = useMutation({
    mutationFn: () => {
      const body = { ...form, country: form.country ? Number(form.country) : null, [owner.kind]: owner.id }
      return address ? api.patch(`/addresses/${String(address.id)}/`, body) : api.post('/addresses/', body)
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['addresses'] }).then(onClose),
  })
  const set = (k: keyof typeof form, v: string) => { setForm((f) => ({ ...f, [k]: v })) }
  return (
    <Dialog
      open
      title={address ? t('parties.addresses.edit') : t('parties.addresses.add')}
      onClose={onClose}
      busy={save.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>{t('common.cancel')}</Button>
          <WriteButton variant="primary" permission={`${owner.kind}s.update`} disabled={save.isPending || !form.city.trim()} onClick={() => { save.mutate() }}>
            {save.isPending ? t('common.saving') : t('common.save')}
          </WriteButton>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-2">
        {save.isError ? <div className="col-span-2"><Banner kind="error">{errorMessage(save.error, t)}</Banner></div> : null}
        <Select label={t('parties.addresses.kind')} value={form.kind} options={KINDS.map((k) => ({ value: k, label: t(`parties.addresses.kinds.${k}`) }))} onChange={(v) => { set('kind', v) }} />
        <TextField label={t('orders.place')} value={form.place} onChange={(e) => { set('place', e.target.value) }} />
        <Select label={t('orders.country')} value={form.country} placeholder={t('common.none')} options={selectableValues(countries.all, form.country ? Number(form.country) : null).map((v) => ({ value: String(v.id), label: v.name }))} onChange={(v) => { set('country', v) }} />
        <TextField label={t('orders.city')} required value={form.city} onChange={(e) => { set('city', e.target.value) }} />
        <TextField fieldClassName="col-span-2" label={t('orders.street')} value={form.street} onChange={(e) => { set('street', e.target.value) }} />
        <TextField label={t('orders.postalCode')} value={form.postal_code} onChange={(e) => { set('postal_code', e.target.value) }} />
        <TextField label={t('orders.pointContact')} value={form.contact} onChange={(e) => { set('contact', e.target.value) }} />
        <TextField fieldClassName="col-span-2" label={t('orders.pointNote')} value={form.note} onChange={(e) => { set('note', e.target.value) }} />
      </div>
    </Dialog>
  )
}

/** Вкладка «Адреса» клиента или перевозчика: точки погрузки/выгрузки, юридический и почтовый адрес. */
export function AddressesPanel({ owner }: { owner: Owner }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const list = useQuery({ queryKey: key(owner), queryFn: ({ signal }) => api.get<PartyAddress[]>('/addresses/', { [owner.kind]: owner.id }, { signal }) })
  const remove = useMutation({
    mutationFn: (id: number) => api.delete(`/addresses/${String(id)}/`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['addresses'] }),
  })
  const [editing, setEditing] = useState<PartyAddress | 'new' | null>(null)
  const permission = `${owner.kind}s.update`
  return (
    <Card>
      <CardHeader
        title={t('parties.addresses.title')}
        actions={<WriteButton permission={permission} icon={Plus} onClick={() => { setEditing('new') }}>{t('parties.addresses.add')}</WriteButton>}
      />
      <CardBody className="space-y-2">
        {list.isError ? <Banner kind="error">{errorMessage(list.error, t)}</Banner> : null}
        {list.data && list.data.length === 0 ? <EmptyState icon={MapPin} title={t('parties.addresses.empty')} hint={t('parties.addresses.emptyHint')} /> : null}
        <ul className="divide-y divide-line text-sm">
          {(list.data ?? []).map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>
                <Badge>{t(`parties.addresses.kinds.${a.kind}`)}</Badge>{' '}
                {[a.place, a.country_name, a.city, a.street].filter(Boolean).join(', ')}
              </span>
              <span className="flex gap-1">
                <WriteButton variant="ghost" permission={permission} onClick={() => { setEditing(a) }}>{t('common.edit')}</WriteButton>
                <WriteButton variant="dangerGhost" permission={permission} disabled={remove.isPending} onClick={() => { remove.mutate(a.id) }}>{t('common.delete')}</WriteButton>
              </span>
            </li>
          ))}
        </ul>
      </CardBody>
      {editing ? <AddressDialog owner={owner} address={editing === 'new' ? null : editing} onClose={() => { setEditing(null) }} /> : null}
    </Card>
  )
}
