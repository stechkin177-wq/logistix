import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { errorMessage } from '../../shared/api/errors'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Card } from '../../shared/ui/Card'
import { Select } from '../../shared/ui/Select'
import { Spinner } from '../../shared/ui/Spinner'
import { TextField } from '../../shared/ui/TextField'
import { ArrowLeft } from '../../shared/ui/icons'
import { useCreateQuickTrip, usePocketMeta, useRecentTrips } from './hooks'
import type { RecentTrip } from './types'

/** Завтра 08:00 по местному времени устройства - значение по умолчанию для выезда (datetime-local). */
function defaultStart(): string {
  const d = new Date(Date.now() + 24 * 3600 * 1000)
  d.setHours(8, 0, 0, 0)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${String(d.getFullYear())}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** «Новый рейс» за 20 секунд: одна форма и недавние маршруты в один клик. Заказ и груз создаются сами. */
export function NewTripPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const meta = usePocketMeta()
  const recent = useRecentTrips()
  const create = useCreateQuickTrip()
  const [form, setForm] = useState({ from_city: '', to_city: '', client_name: '', rate: '', currency: '', starts: defaultStart(), vehicle: '', trailer: '' })
  const currency = form.currency || meta.data?.base_currency || 'KZT'
  const fill = (r: RecentTrip) => { setForm((f) => ({ ...f, from_city: r.from_city, to_city: r.to_city, client_name: r.client_name, rate: r.rate.replace(/\.00$/, ''), currency: r.currency })) }
  const clients = [...new Set((recent.data?.results ?? []).map((r) => r.client_name))].slice(0, 5)
  const ready = form.from_city.trim() !== '' && form.to_city.trim() !== '' && form.client_name.trim() !== ''
  const submit = () => {
    create.mutate(
      { from_city: form.from_city.trim(), to_city: form.to_city.trim(), client_name: form.client_name.trim(), rate: form.rate.trim() || '0', currency, starts_at: form.starts ? new Date(form.starts).toISOString() : undefined, ...(form.vehicle ? { vehicle: Number(form.vehicle) } : {}), ...(form.trailer ? { trailer: Number(form.trailer) } : {}) },
      { onSuccess: (trip) => { void navigate(`/driver/trips/${String(trip.id)}`) } },
    )
  }
  const pickVehicle = !meta.data?.vehicle && (meta.data?.vehicles.length ?? 0) > 0
  const pickTrailer = !meta.data?.trailer && (meta.data?.trailers.length ?? 0) > 0
  const units = [meta.data?.vehicle?.plate, meta.data?.trailer?.plate].filter(Boolean).join(' + ')
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Button aria-label={t('common.back')} icon={ArrowLeft} onClick={() => { void navigate('/driver') }} />
        <h1 className="text-lg font-semibold">{t('pocket.newTrip.title')}</h1>
      </div>
      {recent.isPending || meta.isPending ? <Spinner /> : null}
      {recent.data && recent.data.results.length > 0 ? (
        <Card className="space-y-1 p-3">
          <p className="text-sm font-semibold">{t('pocket.newTrip.repeat')}</p>
          {recent.data.results.slice(0, 4).map((r) => (
            <div key={`${r.from_city}-${r.to_city}-${r.client_name}`} className="flex items-center justify-between gap-2 border-t border-line py-2 first:border-t-0">
              <span className="min-w-0 text-sm"><span className="block truncate">{r.from_city} → {r.to_city}</span><span className="block truncate text-xs text-muted">{r.client_name} · {r.rate} {r.currency}</span></span>
              <Button className="shrink-0" onClick={() => { fill(r) }}>{t('pocket.newTrip.repeatButton')}</Button>
            </div>
          ))}
        </Card>
      ) : null}
      <Card className="p-3">
        <form className="space-y-2" noValidate onSubmit={(e) => { e.preventDefault(); if (ready) submit() }}>
          <TextField label={t('pocket.newTrip.from')} required value={form.from_city} onChange={(e) => { setForm({ ...form, from_city: e.target.value }) }} />
          <TextField label={t('pocket.newTrip.to')} required value={form.to_city} onChange={(e) => { setForm({ ...form, to_city: e.target.value }) }} />
          <TextField label={t('pocket.newTrip.start')} type="datetime-local" value={form.starts} onChange={(e) => { setForm({ ...form, starts: e.target.value }) }} />
          <TextField label={t('pocket.newTrip.client')} required value={form.client_name} onChange={(e) => { setForm({ ...form, client_name: e.target.value }) }} />
          {clients.length > 0 ? <div className="flex flex-wrap gap-1">{clients.map((c) => <button key={c} type="button" className="rounded-full bg-brand-50 px-3 py-1 text-xs text-brand-700 dark:bg-white/10 dark:text-brand-100" onClick={() => { setForm({ ...form, client_name: c }) }}>{c}</button>)}</div> : null}
          <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-2">
            <TextField label={t('pocket.newTrip.rate')} inputMode="decimal" value={form.rate} onChange={(e) => { setForm({ ...form, rate: e.target.value }) }} />
            <Select label={t('pocket.newTrip.currency')} value={currency} options={(meta.data?.currencies ?? [currency]).map((c) => ({ value: c, label: c }))} onChange={(v) => { setForm({ ...form, currency: v }) }} />
          </div>
          {pickVehicle ? <Select label={t('pocket.newTrip.vehicle')} value={form.vehicle} options={[{ value: '', label: '-' }, ...(meta.data?.vehicles ?? []).map((v) => ({ value: String(v.id), label: v.plate }))]} onChange={(v) => { setForm({ ...form, vehicle: v }) }} /> : null}
          {pickTrailer ? <Select label={t('pocket.newTrip.trailer')} value={form.trailer} options={[{ value: '', label: '-' }, ...(meta.data?.trailers ?? []).map((v) => ({ value: String(v.id), label: v.plate }))]} onChange={(v) => { setForm({ ...form, trailer: v }) }} /> : null}
          {units ? <p className="text-xs text-muted">{t('pocket.newTrip.units', { units })}</p> : null}
          {create.isError ? <Banner kind="error">{errorMessage(create.error, t)}</Banner> : null}
          <Button type="submit" variant="primary" className="h-12! w-full" disabled={!ready || create.isPending}>{create.isPending ? t('common.saving') : t('pocket.newTrip.create')}</Button>
        </form>
      </Card>
    </div>
  )
}
