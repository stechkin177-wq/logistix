import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../../shared/api/client'
import { errorMessage } from '../../../shared/api/errors'
import { selectableValues, useHandbookValues } from '../../../shared/handbooks/useHandbook'
import { Badge } from '../../../shared/ui/Badge'
import { Banner } from '../../../shared/ui/Banner'
import { Button } from '../../../shared/ui/Button'
import { Dialog } from '../../../shared/ui/Dialog'
import { EmptyState } from '../../../shared/ui/EmptyState'
import { Select } from '../../../shared/ui/Select'
import { DeleteButton, EditButton } from '../../../shared/ui/IconButton'
import { AddChips, useOptionalFields } from './AddChips'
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
  phone: string
  fax: string
  email: string
  website: string
}

const KINDS = ['load', 'unload', 'legal', 'postal'] as const

function serverError(error: unknown, name: string): string | undefined {
  const fields = (error as { fields?: Record<string, string[] | string> } | null)?.fields
  const value = fields?.[name]
  return Array.isArray(value) ? value[0] : value
}
const key = (owner: Owner) => ['addresses', owner.kind, owner.id]

function AddressDialog({ owner, address, onClose }: { owner: Owner; address: PartyAddress | null; onClose: () => void }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const countries = useHandbookValues('country')
  const [form, setForm] = useState({
    kind: address?.kind ?? 'load', place: address?.place ?? '', country: address?.country ? String(address.country) : '', city: address?.city ?? '',
    street: address?.street ?? '', postal_code: address?.postal_code ?? '', contact: address?.contact ?? '', note: address?.note ?? '',
    phone: address?.phone ?? '', fax: address?.fax ?? '', email: address?.email ?? '', website: address?.website ?? '',
    lat: address?.lat ?? '', lng: address?.lng ?? '',
  })
  // новая запись: страна по умолчанию - Казахстан, пока пользователь сам не выбрал (или не очистил) страну
  const [countryPicked, setCountryPicked] = useState(address !== null)
  const kzId = countries.all.find((v) => v.is_active && /^(казахстан|kazakhstan|қазақстан)$/i.test(v.name.trim()))?.id
  const country = countryPicked || kzId === undefined ? form.country : String(kzId)
  const save = useMutation({
    meta: { toast: () => (address ? 'toasts.parties.addressSaved' : 'toasts.parties.addressAdded') },
    mutationFn: () => {
      const body = { ...form, lat: form.lat.trim() || null, lng: form.lng.trim() || null, country: country ? Number(country) : null, ...(address ? {} : { [owner.kind]: owner.id }) }
      return address ? api.patch(`/addresses/${String(address.id)}/`, body) : api.post('/addresses/', body)
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['addresses'] }).then(onClose),
  })
  const optional = useOptionalFields([
    ...(['phone', 'fax', 'email', 'website', 'postal_code', 'place', 'contact', 'note'] as const).filter((k) => (address?.[k] ?? '') !== ''),
    ...(address?.lat || address?.lng ? ['coords'] : []),
  ])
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
      <div className="grid grid-cols-2 gap-3">
        {save.isError ? <div className="col-span-2"><Banner kind="error">{errorMessage(save.error, t)}</Banner></div> : null}
        <Select fieldClassName="col-span-2" label={t('parties.addresses.kind')} required value={form.kind} options={KINDS.map((k) => ({ value: k, label: t(`parties.addresses.kinds.${k}`) }))} onChange={(v) => { set('kind', v) }} />
        <Select label={t('orders.country')} value={country} placeholder={t('common.none')} options={selectableValues(countries.all, country ? Number(country) : null).map((v) => ({ value: String(v.id), label: v.name }))} onChange={(v) => { setCountryPicked(true); set('country', v) }} />
        <TextField label={t('orders.city')} required value={form.city} onChange={(e) => { set('city', e.target.value) }} />
        <TextField fieldClassName="col-span-2" label={t('orders.street')} value={form.street} onChange={(e) => { set('street', e.target.value) }} />
        {optional.isShown('phone') ? <TextField label={t('parties.addresses.phone')} type="tel" value={form.phone} onChange={(e) => { set('phone', e.target.value) }} /> : null}
        {optional.isShown('fax') ? <TextField label={t('parties.addresses.fax')} value={form.fax} onChange={(e) => { set('fax', e.target.value) }} /> : null}
        {optional.isShown('email') ? <TextField label={t('parties.contactEmail')} type="email" value={form.email} error={serverError(save.error, 'email')} onChange={(e) => { set('email', e.target.value) }} /> : null}
        {optional.isShown('website') ? <TextField label={t('parties.addresses.website')} value={form.website} onChange={(e) => { set('website', e.target.value) }} /> : null}
        {optional.isShown('postal_code') ? <TextField label={t('orders.postalCode')} value={form.postal_code} onChange={(e) => { set('postal_code', e.target.value) }} /> : null}
        {optional.isShown('place') ? <TextField label={t('orders.place')} value={form.place} onChange={(e) => { set('place', e.target.value) }} /> : null}
        {optional.isShown('contact') ? <TextField label={t('orders.pointContact')} value={form.contact} onChange={(e) => { set('contact', e.target.value) }} /> : null}
        {optional.isShown('coords') ? (
          <>
            <TextField label={t('parties.addresses.lat')} inputMode="decimal" value={form.lat} error={serverError(save.error, 'lat')} onChange={(e) => { set('lat', e.target.value) }} />
            <TextField label={t('parties.addresses.lng')} inputMode="decimal" value={form.lng} error={serverError(save.error, 'lng')} onChange={(e) => { set('lng', e.target.value) }} />
          </>
        ) : null}
        {optional.isShown('note') ? <TextField fieldClassName="col-span-2" label={t('orders.pointNote')} value={form.note} onChange={(e) => { set('note', e.target.value) }} /> : null}
        <AddChips
          className="col-span-2"
          items={[
            { key: 'phone', label: t('parties.addresses.phone') },
            { key: 'fax', label: t('parties.addresses.fax') },
            { key: 'email', label: t('parties.contactEmail') },
            { key: 'website', label: t('parties.addresses.website') },
            { key: 'postal_code', label: t('orders.postalCode') },
            { key: 'coords', label: t('parties.addresses.coords') },
            { key: 'place', label: t('orders.place') },
            { key: 'contact', label: t('orders.pointContact') },
            { key: 'note', label: t('orders.pointNote') },
          ].filter((c) => !optional.isShown(c.key))}
          onAdd={optional.open}
        />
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
    meta: { toast: 'toasts.parties.addressDeleted' },
    mutationFn: (id: number) => api.delete(`/addresses/${String(id)}/`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['addresses'] }),
  })
  const [editing, setEditing] = useState<PartyAddress | 'new' | null>(null)
  const permission = `${owner.kind}s.update`
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted">{list.data ? t('parties.addresses.count', { count: list.data.length }) : t('parties.addresses.title')}</p>
        <WriteButton permission={permission} variant="primary" icon={Plus} onClick={() => { setEditing('new') }}>{t('parties.addresses.add')}</WriteButton>
      </div>
      {list.isError ? <Banner kind="error">{errorMessage(list.error, t)}</Banner> : null}
      {list.data && list.data.length === 0 ? <div className="rounded-card border border-line bg-surface"><EmptyState icon={MapPin} title={t('parties.addresses.empty')} hint={t('parties.addresses.emptyHint')} /></div> : null}
      {list.data && list.data.length > 0 ? (
        <div className="overflow-x-auto rounded-card border border-line bg-surface">
          <table className="stack-table w-full text-left text-sm">
            <thead className="border-b border-line text-sm text-ink">
              <tr>
                <th className="px-4 py-3 font-medium">{t('parties.addresses.type')}</th>
                <th className="px-4 py-3 font-medium">{t('parties.address')}</th>
                <th className="px-4 py-3 font-medium">{t('parties.addresses.coords')}</th>
                <th className="w-24 px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {list.data.map((a) => (
                <tr key={a.id}>
                  <td data-label={t('parties.addresses.type')} className="px-4 py-3 align-top"><Badge tone="info">{t(`parties.addresses.kinds.${a.kind}`)}</Badge></td>
                  <td data-label={t('parties.address')} className="px-4 py-3">
                    {[a.postal_code, a.country_name, a.city, a.street].filter(Boolean).join(', ')}
                    {a.place ? <span className="block text-xs text-muted">{a.place}</span> : null}
                    {[a.phone, a.fax && `${t('parties.addresses.fax')} ${a.fax}`, a.email, a.website].some(Boolean) ? (
                      <span className="block text-xs text-muted">{[a.phone, a.fax && `${t('parties.addresses.fax')} ${a.fax}`, a.email, a.website].filter(Boolean).join(' · ')}</span>
                    ) : null}
                  </td>
                  <td data-label={t('parties.addresses.coords')} className="px-4 py-3 tabular-nums text-muted">{a.lat && a.lng ? `${a.lat}, ${a.lng}` : '—'}</td>
                  <td data-actions className="px-4 py-3">
                    <span className="flex justify-end gap-1">
                      <EditButton size="sm" permission={permission} onClick={() => { setEditing(a) }} />
                      <DeleteButton size="sm" permission={permission} disabled={remove.isPending} onClick={() => { remove.mutate(a.id) }} />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {editing ? <AddressDialog owner={owner} address={editing === 'new' ? null : editing} onClose={() => { setEditing(null) }} /> : null}
    </section>
  )
}
