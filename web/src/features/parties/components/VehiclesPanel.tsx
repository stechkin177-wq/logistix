import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../../shared/api/client'
import { errorMessage } from '../../../shared/api/errors'
import { selectableValues, useHandbookValues } from '../../../shared/handbooks/useHandbook'
import { Banner } from '../../../shared/ui/Banner'
import { Button } from '../../../shared/ui/Button'
import { ConfirmDialog } from '../../../shared/ui/ConfirmDialog'
import { Dialog } from '../../../shared/ui/Dialog'
import { EmptyState } from '../../../shared/ui/EmptyState'
import { Plus, Truck } from '../../../shared/ui/icons'
import { DeleteButton, EditButton } from '../../../shared/ui/IconButton'
import { Select } from '../../../shared/ui/Select'
import { Spinner } from '../../../shared/ui/Spinner'
import { TextArea, TextField } from '../../../shared/ui/TextField'
import { WriteButton } from '../../../shared/ui/WriteButton'

interface CarrierVehicle {
  id: number
  carrier: number
  plate: string
  vehicle_type: number | null
  vehicle_type_name: string | null
  transport_group: number | null
  transport_group_name: string | null
  capacity_t: string | null
  volume_m3: string | null
  driver_name: string
  driver_phone: string
  note: string
}

const PERMISSION = 'carriers.update'

function fieldError(error: unknown, name: string): string | undefined {
  const fields = (error as { fields?: Record<string, string[] | string> } | null)?.fields
  const value = fields?.[name]
  return Array.isArray(value) ? value[0] : value
}

const num = (v: string | null) => (v === null ? '' : String(Number(v)))

function VehicleDialog({ carrierId, vehicle, onClose }: { carrierId: number; vehicle: CarrierVehicle | null; onClose: () => void }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const types = useHandbookValues('transport_type')
  const groups = useHandbookValues('transport_group')
  const [form, setForm] = useState({
    plate: vehicle?.plate ?? '', vehicle_type: vehicle?.vehicle_type != null ? String(vehicle.vehicle_type) : '',
    transport_group: vehicle?.transport_group != null ? String(vehicle.transport_group) : '', capacity_t: num(vehicle?.capacity_t ?? null),
    volume_m3: num(vehicle?.volume_m3 ?? null), driver_name: vehicle?.driver_name ?? '', driver_phone: vehicle?.driver_phone ?? '', note: vehicle?.note ?? '',
  })
  const [local, setLocal] = useState<Record<string, string>>({})
  const set = (k: keyof typeof form, v: string) => { setForm((f) => ({ ...f, [k]: v })) }
  const save = useMutation({
    meta: { toast: () => (vehicle ? 'toasts.parties.vehicleSaved' : 'toasts.parties.vehicleAdded') },
    mutationFn: () => {
      const body = {
        ...(vehicle ? {} : { carrier: carrierId }),
        plate: form.plate.trim(), vehicle_type: form.vehicle_type ? Number(form.vehicle_type) : null,
        transport_group: form.transport_group ? Number(form.transport_group) : null,
        capacity_t: form.capacity_t.trim() || null, volume_m3: form.volume_m3.trim() || null,
        driver_name: form.driver_name.trim(), driver_phone: form.driver_phone, note: form.note,
      }
      return vehicle ? api.patch(`/carrier-vehicles/${String(vehicle.id)}/`, body) : api.post('/carrier-vehicles/', body)
    },
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: ['carrier-vehicles'] }), qc.invalidateQueries({ queryKey: ['carriers'] })]).then(onClose),
  })
  const submit = () => {
    if (!form.plate.trim()) {
      setLocal({ plate: t('errors.requiredField') })
      return
    }
    setLocal({})
    save.mutate()
  }
  const opts = (all: typeof types.all, current: string) => selectableValues(all, current ? Number(current) : null).map((v) => ({ value: String(v.id), label: v.name }))
  return (
    <Dialog
      open
      title={vehicle ? t('parties.vehicles.edit') : t('parties.vehicles.new')}
      onClose={onClose}
      busy={save.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>{t('common.cancel')}</Button>
          <WriteButton permission={PERMISSION} variant="primary" disabled={save.isPending} onClick={submit}>
            {save.isPending ? t('common.saving') : vehicle ? t('common.save') : t('common.add')}
          </WriteButton>
        </>
      }
    >
      <form noValidate className="grid grid-cols-1 gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); submit() }}>
        {save.isError && !fieldError(save.error, 'plate') ? <div className="sm:col-span-2"><Banner kind="error">{errorMessage(save.error, t)}</Banner></div> : null}
        <TextField label={t('parties.vehicles.plate')} required placeholder="123 ABC 02" value={form.plate} error={local.plate ?? fieldError(save.error, 'plate')} onChange={(e) => { set('plate', e.target.value) }} />
        <Select label={t('parties.vehicles.type')} value={form.vehicle_type} placeholder={t('common.none')} options={opts(types.all, form.vehicle_type)} onChange={(v) => { set('vehicle_type', v) }} />
        <Select label={t('parties.vehicles.group')} value={form.transport_group} placeholder={t('common.none')} options={opts(groups.all, form.transport_group)} onChange={(v) => { set('transport_group', v) }} />
        <span className="hidden sm:block" />
        <TextField label={t('parties.vehicles.capacity')} inputMode="decimal" value={form.capacity_t} error={fieldError(save.error, 'capacity_t')} onChange={(e) => { set('capacity_t', e.target.value) }} />
        <TextField label={t('parties.vehicles.volume')} inputMode="decimal" value={form.volume_m3} error={fieldError(save.error, 'volume_m3')} onChange={(e) => { set('volume_m3', e.target.value) }} />
        <TextField label={t('parties.vehicles.driverName')} value={form.driver_name} onChange={(e) => { set('driver_name', e.target.value) }} />
        <TextField label={t('parties.vehicles.driverPhone')} type="tel" placeholder="+7 700 000 00 00" value={form.driver_phone} onChange={(e) => { set('driver_phone', e.target.value) }} />
        <div className="sm:col-span-2"><TextArea label={t('parties.vehicles.note')} value={form.note} onChange={(e) => { set('note', e.target.value) }} /></div>
      </form>
    </Dialog>
  )
}

/** Вкладка «Транспорт» перевозчика: справочный список его ТС с водителями. */
export function VehiclesPanel({ carrierId }: { carrierId: number }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const list = useQuery({ queryKey: ['carrier-vehicles', carrierId], queryFn: ({ signal }) => api.get<CarrierVehicle[]>('/carrier-vehicles/', { carrier: carrierId }, { signal }) })
  const remove = useMutation({
    meta: { toast: 'toasts.parties.vehicleDeleted' },
    mutationFn: (id: number) => api.delete(`/carrier-vehicles/${String(id)}/`),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: ['carrier-vehicles'] }), qc.invalidateQueries({ queryKey: ['carriers'] })]),
  })
  const [editing, setEditing] = useState<CarrierVehicle | 'new' | null>(null)
  const [toDelete, setToDelete] = useState<CarrierVehicle | null>(null)
  const rows = list.data ?? []
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted">{t('parties.vehicles.count', { count: rows.length })}</p>
        <WriteButton permission={PERMISSION} variant="primary" icon={Plus} onClick={() => { setEditing('new') }}>{t('parties.vehicles.add')}</WriteButton>
      </div>
      {list.isPending ? <Spinner label={t('common.loading')} /> : null}
      {list.isError ? <Banner kind="error">{errorMessage(list.error, t)}</Banner> : null}
      {list.data && rows.length === 0 ? <div className="rounded-card border border-line bg-surface"><EmptyState icon={Truck} title={t('parties.vehicles.empty')} hint={t('parties.vehicles.emptyHint')} /></div> : null}
      {rows.length > 0 ? (
        <div className="overflow-x-auto rounded-card border border-line bg-surface">
          <table className="stack-table w-full text-left text-sm">
            <thead className="border-b border-line text-sm text-ink">
              <tr>
                <th className="px-4 py-3 font-medium">{t('parties.vehicles.number')}</th>
                <th className="px-4 py-3 font-medium">{t('parties.vehicles.kind')}</th>
                <th className="px-4 py-3 font-medium">{t('parties.vehicles.load')}</th>
                <th className="px-4 py-3 font-medium">{t('parties.vehicles.driver')}</th>
                <th className="px-4 py-3 font-medium">{t('parties.contactPhone')}</th>
                <th className="w-24 px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((v) => (
                <tr key={v.id}>
                  <td data-label={t('parties.vehicles.number')} className="whitespace-nowrap px-4 py-3 font-mono text-[13px]">{v.plate}</td>
                  <td data-label={t('parties.vehicles.kind')} className="px-4 py-3">
                    {v.vehicle_type_name || v.transport_group_name ? (
                      <span className="inline-flex flex-wrap gap-1">
                        {[v.vehicle_type_name, v.transport_group_name].filter(Boolean).map((x) => (
                          <span key={x} className="rounded border border-line bg-surface-2 px-1.5 text-[11px] leading-5 uppercase text-muted">{x}</span>
                        ))}
                      </span>
                    ) : null}
                  </td>
                  <td data-label={t('parties.vehicles.load')} className="whitespace-nowrap px-4 py-3 text-muted">{[v.capacity_t ? `${num(v.capacity_t)} ${t('parties.vehicles.tonsShort')}` : '', v.volume_m3 ? `${num(v.volume_m3)} ${t('parties.vehicles.m3Short')}` : ''].filter(Boolean).join(' · ')}</td>
                  <td data-label={t('parties.vehicles.driver')} className="px-4 py-3 text-muted">{v.driver_name}</td>
                  <td data-label={t('parties.contactPhone')} className="whitespace-nowrap px-4 py-3 tabular-nums text-muted">{v.driver_phone}</td>
                  <td data-actions className="px-4 py-3">
                    <span className="flex justify-end gap-1">
                      <EditButton size="sm" permission={PERMISSION} label={t('parties.vehicles.editNamed', { plate: v.plate })} onClick={() => { setEditing(v) }} />
                      <DeleteButton size="sm" permission={PERMISSION} label={t('parties.vehicles.deleteNamed', { plate: v.plate })} onClick={() => { setToDelete(v) }} />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {editing ? <VehicleDialog key={editing === 'new' ? 'new' : editing.id} carrierId={carrierId} vehicle={editing === 'new' ? null : editing} onClose={() => { setEditing(null) }} /> : null}
      <ConfirmDialog
        open={toDelete !== null}
        danger
        title={t('parties.vehicles.deleteTitle')}
        message={t('parties.vehicles.deleteMessage', { plate: toDelete?.plate ?? '' })}
        confirmLabel={t('common.delete')}
        busy={remove.isPending}
        error={remove.isError ? errorMessage(remove.error, t) : undefined}
        onConfirm={() => { if (toDelete) remove.mutate(toDelete.id, { onSuccess: () => { setToDelete(null) } }) }}
        onCancel={() => { setToDelete(null); remove.reset() }}
      />
    </section>
  )
}
