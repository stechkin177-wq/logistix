import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams, useSearchParams } from 'react-router'
import { errorMessage } from '../../shared/api/errors'
import { useFormat } from '../../shared/format/useFormat'
import { Badge } from '../../shared/ui/Badge'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Select } from '../../shared/ui/Select'
import { Spinner } from '../../shared/ui/Spinner'
import { TextField } from '../../shared/ui/TextField'
import { ArrowLeft } from '../../shared/ui/icons'
import { newId } from '../driver/offline/store'
import { DriverPhotoAdd } from './Photos'
import { useInspectionForm, useSendInspection } from './hooks'
import type { InspectionForm } from './types'

interface Answer { ok: boolean; comment: string }

function Form({ trip, form }: { trip: number; form: InspectionForm }) {
  const { t } = useTranslation()
  const { dateTime } = useFormat()
  const send = useSendInspection()
  const [, setParams] = useSearchParams()
  const [answers, setAnswers] = useState<Record<number, Answer>>({})
  const [kind, setKind] = useState<'pre' | 'post'>('pre')
  const [km, setKm] = useState('')
  const [note, setNote] = useState('')
  const [clientId] = useState(newId)
  const [done, setDone] = useState<{ id: number; defects: number } | null>(null)
  const set = (id: number, a: Answer) => { setAnswers({ ...answers, [id]: a }) }
  const complete = form.items.every((i) => { const a = answers[i.id]; return a !== undefined && (a.ok || a.comment.trim() !== '') })
  const defects = form.items.filter((i) => answers[i.id]?.ok === false).length
  const submit = () => {
    const finish = (lat: number | null, lon: number | null) => {
      send.mutate({ trip, vehicle: form.vehicle.id, kind, odometer_km: km === '' ? null : Number(km), lat, lon, note, client_id: clientId, results: form.items.map((i) => ({ item: i.id, ok: answers[i.id]?.ok ?? true, comment: answers[i.id]?.comment ?? '' })) }, { onSuccess: (r) => { setDone({ id: r.id, defects: r.defects }) } })
    }
    // место осмотра по GPS телефона; без разрешения осмотр всё равно отправляется
    if ('geolocation' in navigator) navigator.geolocation.getCurrentPosition((p) => { finish(p.coords.latitude, p.coords.longitude) }, () => { finish(null, null) }, { timeout: 4000 })
    else finish(null, null)
  }
  if (done !== null) {
    return (
      <div className="space-y-3">
        <Banner kind="info">{done.defects ? t('maintenance.inspection.sentDefects', { n: done.defects }) : t('maintenance.inspection.sentClean')}</Banner>
        <DriverPhotoAdd inspection={done.id} />
      </div>
    )
  }
  return (
    <div className="space-y-3">
      {form.vehicles.length > 1 ? <Select label={t('maintenance.vehicle')} value={String(form.vehicle.id)} options={form.vehicles.map((v) => ({ value: String(v.id), label: v.plate }))} onChange={(v) => { setParams({ vehicle: v }); setAnswers({}) }} /> : <p className="text-sm font-medium">{form.vehicle.plate}</p>}
      {form.last ? <p className="text-xs text-muted">{t('maintenance.inspection.last', { date: dateTime(form.last.created_at) })}</p> : null}
      {form.blocking.length ? <Banner kind={form.block_enabled ? 'error' : 'warning'}>{t(form.block_enabled ? 'maintenance.inspection.blocked' : 'maintenance.inspection.blockWarn', { items: form.blocking.join(', ') })}</Banner> : null}
      <Select label={t('maintenance.inspection.type')} value={kind} options={[{ value: 'pre', label: t('maintenance.inspection.kind.pre') }, { value: 'post', label: t('maintenance.inspection.kind.post') }]} onChange={(v) => { setKind(v as 'pre' | 'post') }} />
      <ul className="space-y-2">
        {form.items.map((i) => {
          const a = answers[i.id]
          return (
            <li key={i.id} className="space-y-2 rounded-card border border-line bg-surface p-3" data-testid="inspection-item">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium">{i.title}{i.is_critical ? <span className="ml-1"><Badge tone="danger">{t('maintenance.inspection.critical')}</Badge></span> : null}</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Button variant={a?.ok === true ? 'primary' : 'secondary'} aria-pressed={a?.ok === true} onClick={() => { set(i.id, { ok: true, comment: '' }) }}>{t('maintenance.inspection.ok')}</Button>
                <Button variant={a?.ok === false ? 'primary' : 'secondary'} aria-pressed={a?.ok === false} onClick={() => { set(i.id, { ok: false, comment: a?.comment ?? '' }) }}>{t('maintenance.inspection.defect')}</Button>
              </div>
              {a?.ok === false ? <TextField label={t('maintenance.inspection.describe')} required value={a.comment} onChange={(e) => { set(i.id, { ok: false, comment: e.target.value }) }} /> : null}
            </li>
          )
        })}
      </ul>
      <TextField label={t('maintenance.odometer')} inputMode="numeric" value={km} onChange={(e) => { setKm(e.target.value.replace(/\D/g, '')) }} />
      <TextField label={t('maintenance.note')} value={note} onChange={(e) => { setNote(e.target.value) }} />
      {send.isError ? <Banner kind="error">{errorMessage(send.error, t)}</Banner> : null}
      <Button variant="primary" className="w-full" disabled={!complete || send.isPending} onClick={submit}>
        {send.isPending ? t('common.saving') : defects ? t('maintenance.inspection.sendDefects', { n: defects }) : t('maintenance.inspection.send')}
      </Button>
    </div>
  )
}

/** Водитель: осмотр техники рейса перед выездом (или после рейса) по чек-листу компании. */
export function InspectionPage() {
  const { t } = useTranslation()
  const trip = Number(useParams().id)
  const [params] = useSearchParams()
  const vehicle = params.get('vehicle') ? Number(params.get('vehicle')) : null
  const q = useInspectionForm(trip, vehicle)
  return (
    <div className="space-y-4">
      <Link to={`/driver/trips/${String(trip)}`} className="inline-flex items-center gap-1 text-sm text-brand-700 dark:text-brand-300"><ArrowLeft className="size-4" aria-hidden="true" />{t('driver.tabs.trips')}</Link>
      <h1 className="text-lg font-semibold">{t('maintenance.inspection.title')}</h1>
      {q.isPending ? <Spinner /> : q.isError ? <Banner kind="error">{errorMessage(q.error, t)}</Banner> : <Form key={q.data.vehicle.id} trip={trip} form={q.data} />}
    </div>
  )
}
