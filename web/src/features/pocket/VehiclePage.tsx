import { localDate } from '../../shared/format/today'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useSession } from '../../shared/auth/useSession'
import { errorMessage } from '../../shared/api/errors'
import { useFormat } from '../../shared/format/useFormat'
import { Badge } from '../../shared/ui/Badge'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Card } from '../../shared/ui/Card'
import { Dialog } from '../../shared/ui/Dialog'
import { EmptyState } from '../../shared/ui/EmptyState'
import { Select } from '../../shared/ui/Select'
import { Spinner } from '../../shared/ui/Spinner'
import { TextField } from '../../shared/ui/TextField'
import { Plus, Radar, Truck } from '../../shared/ui/icons'
import { useAddService, useVehicle } from './hooks'
import type { VehicleState } from './types'

const KINDS = ['maintenance', 'oil', 'filters', 'tires', 'repair', 'inspection', 'other'] as const

function ServiceDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  const add = useAddService()
  const [form, setForm] = useState({ kind: 'maintenance', title: '', done_date: localDate(), odometer_km: '', amount: '', next_due_km: '' })
  const submit = () => {
    add.mutate({ kind: form.kind, title: form.title.trim() || t(`pocket.vehicle.kinds.${form.kind}`), done_date: form.done_date, odometer_km: form.odometer_km, amount: form.amount, next_due_km: form.next_due_km }, { onSuccess: onClose })
  }
  return (
    <Dialog open title={t('pocket.vehicle.addService')} onClose={onClose} busy={add.isPending} footer={<><Button onClick={onClose} disabled={add.isPending}>{t('common.cancel')}</Button><Button variant="primary" disabled={add.isPending} onClick={submit}>{add.isPending ? t('common.saving') : t('common.save')}</Button></>}>
      <div className="space-y-2">
        <Select label={t('pocket.vehicle.kind')} value={form.kind} options={KINDS.map((k) => ({ value: k, label: t(`pocket.vehicle.kinds.${k}`) }))} onChange={(v) => { setForm({ ...form, kind: v }) }} />
        <TextField label={t('pocket.vehicle.titleField')} value={form.title} maxLength={200} onChange={(e) => { setForm({ ...form, title: e.target.value }) }} />
        <TextField label={t('pocket.expenses.date')} type="date" value={form.done_date} onChange={(e) => { setForm({ ...form, done_date: e.target.value }) }} />
        <TextField label={t('pocket.vehicle.odometer')} inputMode="numeric" value={form.odometer_km} onChange={(e) => { setForm({ ...form, odometer_km: e.target.value }) }} />
        <TextField label={t('pocket.vehicle.cost')} inputMode="decimal" hint={t('pocket.vehicle.costHint')} value={form.amount} onChange={(e) => { setForm({ ...form, amount: e.target.value }) }} />
        <TextField label={t('pocket.vehicle.nextKm')} inputMode="numeric" value={form.next_due_km} onChange={(e) => { setForm({ ...form, next_due_km: e.target.value }) }} />
        {add.isError ? <Banner kind="error">{errorMessage(add.error, t)}</Banner> : null}
      </div>
    </Dialog>
  )
}

/** «Машина»: пробег, сроки документов и страховок, плановое ТО и последние работы. */
export function VehiclePage() {
  const { t } = useTranslation()
  const { date, money } = useFormat()
  const { hasPermission } = useSession()
  const state = useVehicle()
  const [adding, setAdding] = useState(false)
  const data = state.data
  /** Срок ближайшего обслуживания: километры и (или) дни; просроченное - словами. */
  const nextLeft = (n: NonNullable<VehicleState['next_service']>) => {
    if ((n.km_left !== null && n.km_left <= 0) || (n.days_left !== null && n.days_left < 0)) return t('pocket.vehicle.expired')
    const parts = [
      n.km_left !== null ? t('pocket.vehicle.inKm', { km: n.km_left.toLocaleString('ru-RU') }) : null,
      n.days_left !== null ? t('pocket.vehicle.daysLeft', { days: n.days_left }) : null,
    ].filter(Boolean)
    return parts.length > 0 ? parts.join(' / ') : n.due_km !== null ? t('pocket.vehicle.atKm', { km: n.due_km.toLocaleString('ru-RU') }) : ''
  }
  return (
    <div className="space-y-3">
      {hasPermission('board.publish') ? (
        <Link to="/driver/board" className="flex items-center gap-2 rounded-lg border border-line bg-surface p-3 text-sm font-medium"><Radar className="size-4 text-brand-600" aria-hidden="true" />{t('board.pocketLink')}</Link>
      ) : null}
      <h1 className="text-lg font-semibold">{data?.vehicle ? `${t('driver.tabs.vehicle')} · ${data.vehicle.plate}` : t('driver.tabs.vehicle')}</h1>
      {state.isPending ? <Spinner /> : null}
      {state.isError ? <Banner kind="error">{errorMessage(state.error, t)}</Banner> : null}
      {data && !data.vehicle ? <EmptyState icon={Truck} title={t('pocket.vehicle.none')} hint={t('pocket.vehicle.noneHint')} /> : null}
      {data?.vehicle ? (
        <>
          <Card className="p-3">
            <p className="text-xs text-muted">{t('pocket.vehicle.mileage')}</p>
            <p className="text-2xl font-extrabold" data-testid="odometer">{data.odometer_km !== null && data.odometer_km !== undefined ? `${data.odometer_km.toLocaleString('ru-RU')} ${t('pocket.vehicle.km')}` : '-'}</p>
            {data.next_service ? <p className="text-xs text-muted">{data.next_service.title}: {nextLeft(data.next_service)}</p> : null}
          </Card>
          {data.documents && data.documents.length > 0 ? (
            <Card className="divide-y divide-line px-3">
              <p className="py-2 text-xs text-muted">{t('pocket.vehicle.documents')}</p>
              {data.documents.map((d) => (
                <div key={`${d.title}-${d.expires_at}`} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <span>{d.title}</span>
                  <Badge tone={d.days_left !== null && d.days_left < 0 ? 'danger' : d.days_left !== null && d.days_left <= 30 ? 'warning' : 'success'}>{d.days_left !== null && d.days_left < 0 ? t('pocket.vehicle.expired') : d.days_left !== null && d.days_left <= 30 ? t('pocket.vehicle.daysLeft', { days: d.days_left }) : date(d.expires_at)}</Badge>
                </div>
              ))}
            </Card>
          ) : null}
          <Card className="divide-y divide-line px-3">
            <p className="py-2 text-xs text-muted">{t('pocket.vehicle.history')}</p>
            {data.history?.length === 0 ? <p className="py-2 text-sm text-muted">{t('pocket.vehicle.noHistory')}</p> : null}
            {data.history?.map((h) => (
              <div key={h.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                <span className="min-w-0"><span className="block truncate">{h.title}</span><span className="block text-xs text-muted">{date(h.done_date)}{h.odometer_km ? ` · ${h.odometer_km.toLocaleString('ru-RU')} ${t('pocket.vehicle.km')}` : ''}</span></span>
                {h.amount ? <b>{money(h.amount)}</b> : null}
              </div>
            ))}
          </Card>
          <Button icon={Plus} className="h-12! w-full" onClick={() => { setAdding(true) }}>{t('pocket.vehicle.addService')}</Button>
        </>
      ) : null}
      {adding ? <ServiceDialog onClose={() => { setAdding(false) }} /> : null}
    </div>
  )
}
