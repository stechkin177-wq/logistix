import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { useFormat } from '../../shared/format/useFormat'
import { Badge } from '../../shared/ui/Badge'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Checkbox } from '../../shared/ui/Checkbox'
import { DataTable, type Column } from '../../shared/ui/DataTable'
import { Dialog } from '../../shared/ui/Dialog'
import { Select } from '../../shared/ui/Select'
import { Spinner } from '../../shared/ui/Spinner'
import { Tabs } from '../../shared/ui/Tabs'
import { TextArea, TextField } from '../../shared/ui/TextField'
import { WriteButton } from '../../shared/ui/WriteButton'
import { Plus } from '../../shared/ui/icons'
import { useCreateTire, useSaveTireSettings, useTire, useTireAction, useTireScheme, useTires, useUpdateTire } from './hooks'
import type { Tire, TireState } from './types'

const digits = (v: string) => v.replace(/\D/g, '')
const num = (n: number) => n.toLocaleString('ru-RU')
const TONE: Record<TireState, 'success' | 'warning' | 'danger' | 'neutral'> = { ok: 'success', soon: 'warning', mileage: 'danger', damaged: 'danger', scrapped: 'neutral' }

/** Код места («1L», «2RO», «spare») -> понятная подпись. */
function usePosition() {
  const { t } = useTranslation()
  return (code: string) => {
    if (code === 'spare') return t('maintenance.tires.pos.spare')
    const m = /^(\d)(L|R)(O|I)?$/.exec(code)
    if (!m) return code || '-'
    const side = t(`maintenance.tires.pos.${m[2] === 'L' ? 'left' : 'right'}`)
    const layer = m[3] ? ` ${t(`maintenance.tires.pos.${m[3] === 'O' ? 'outer' : 'inner'}`)}` : ''
    return `${t('maintenance.tires.pos.axle', { n: m[1] })}, ${side}${layer}`
  }
}

function TireDialog({ defaultResource, onClose }: { defaultResource: number; onClose: () => void }) {
  const { t } = useTranslation()
  const create = useCreateTire()
  const [f, setF] = useState({ number: '', brand: '', model: '', size: '', season: 'all', resource: String(defaultResource), before: '' })
  const set = (p: Partial<typeof f>) => { setF({ ...f, ...p }) }
  return (
    <Dialog open title={t('maintenance.tires.add')} onClose={onClose} busy={create.isPending}
      footer={<><Button onClick={onClose}>{t('common.cancel')}</Button><Button variant="primary" disabled={!f.number.trim() || create.isPending} onClick={() => { create.mutate({ number: f.number, brand: f.brand, model: f.model, size: f.size, season: f.season, resource_km: f.resource === '' ? undefined : Number(f.resource), km_before: f.before === '' ? 0 : Number(f.before) }, { onSuccess: onClose }) }}>{t('common.save')}</Button></>}>
      <div className="space-y-2">
        {create.isError ? <Banner kind="error">{errorMessage(create.error, t)}</Banner> : null}
        <TextField label={t('maintenance.tires.number')} required value={f.number} onChange={(e) => { set({ number: e.target.value }) }} />
        <div className="grid grid-cols-2 gap-2">
          <TextField label={t('maintenance.tires.brand')} value={f.brand} onChange={(e) => { set({ brand: e.target.value }) }} />
          <TextField label={t('maintenance.tires.model')} value={f.model} onChange={(e) => { set({ model: e.target.value }) }} />
          <TextField label={t('maintenance.tires.size')} value={f.size} onChange={(e) => { set({ size: e.target.value }) }} />
          <Select label={t('maintenance.tires.season')} value={f.season} options={['summer', 'winter', 'all'].map((s) => ({ value: s, label: t(`maintenance.tires.seasons.${s}`) }))} onChange={(v) => { set({ season: v }) }} />
          <TextField label={t('maintenance.tires.resource')} hint={t('maintenance.tires.resourceHint')} inputMode="numeric" value={f.resource} onChange={(e) => { set({ resource: digits(e.target.value) }) }} />
          <TextField label={t('maintenance.tires.kmBefore')} inputMode="numeric" value={f.before} onChange={(e) => { set({ before: digits(e.target.value) }) }} />
        </div>
      </div>
    </Dialog>
  )
}

type Action = 'mount' | 'dismount' | 'move' | 'note' | 'resource'

function ActionDialog({ tire, action, vehicles, onClose }: { tire: Tire; action: Action; vehicles: { id: number; plate: string }[]; onClose: () => void }) {
  const { t } = useTranslation()
  const label = usePosition()
  const run = useTireAction()
  const [vehicle, setVehicle] = useState(tire.vehicle ? String(tire.vehicle) : '')
  const [position, setPosition] = useState('')
  const [km, setKm] = useState('')
  const [text, setText] = useState('')
  const [resource, setResource] = useState(String(tire.resource_km))
  const [flag, setFlag] = useState(tire.needs_replacement)
  const update = useUpdateTire()
  const [scrap, setScrap] = useState(false)
  const scheme = useTireScheme(action === 'mount' || action === 'move' ? (vehicle === '' ? null : Number(vehicle)) : null)
  const free = (scheme.data?.positions ?? []).filter((p) => action === 'move' || p.tire === null)
  const body: Record<string, unknown> = { odometer_km: km === '' ? null : Number(km) }
  if (action === 'mount') Object.assign(body, { vehicle: Number(vehicle), position })
  if (action === 'move') Object.assign(body, { position })
  if (action === 'note') Object.assign(body, { note: text, needs_replacement: flag })
  const ready = action === 'resource' ? resource !== '' && Number(resource) > 0 : action === 'note' ? text.trim() !== '' : action === 'mount' ? vehicle !== '' && position !== '' : action === 'move' ? position !== '' : true
  const submit = () => {
    if (action === 'resource') { update.mutate({ id: tire.id, body: { number: tire.number, resource_km: Number(resource) } }, { onSuccess: onClose }); return }
    run.mutate({ id: tire.id, action: action === 'dismount' && scrap ? 'scrap' : action, body }, { onSuccess: onClose })
  }
  return (
    <Dialog open title={t(`maintenance.tires.act.${action}`, { number: tire.number })} onClose={onClose} busy={run.isPending || update.isPending}
      footer={<><Button onClick={onClose}>{t('common.cancel')}</Button><Button variant="primary" disabled={!ready || run.isPending || update.isPending} onClick={submit}>{t('common.save')}</Button></>}>
      <div className="space-y-2">
        {run.isError || update.isError ? <Banner kind="error">{errorMessage(run.error ?? update.error, t)}</Banner> : null}
        {action === 'mount' ? <Select label={t('maintenance.vehicle')} value={vehicle} placeholder="-" options={vehicles.map((v) => ({ value: String(v.id), label: v.plate }))} onChange={(v) => { setVehicle(v); setPosition('') }} /> : null}
        {action === 'mount' || action === 'move' ? (
          scheme.isPending && vehicle !== '' ? <Spinner /> : <Select label={t('maintenance.tires.position')} value={position} placeholder="-" options={free.map((p) => ({ value: p.code, label: p.tire && p.tire.id !== tire.id ? `${label(p.code)} · ${p.tire.number}` : label(p.code) }))} onChange={setPosition} />
        ) : null}
        {action === 'resource' ? <TextField label={t('maintenance.tires.resource')} hint={t('maintenance.tires.resourceHint')} required inputMode="numeric" value={resource} onChange={(e) => { setResource(digits(e.target.value)) }} /> : null}
        {action === 'note' ? (
          <>
            <TextArea label={t('maintenance.tires.noteText')} hint={t('maintenance.tires.noteHint')} required value={text} onChange={(e) => { setText(e.target.value) }} />
            <Checkbox label={t('maintenance.tires.needsReplacement')} checked={flag} onChange={(e) => { setFlag(e.target.checked) }} />
          </>
        ) : null}
        {action === 'note' ? <TextField label={t('maintenance.tires.noteOdometer')} inputMode="numeric" value={km} onChange={(e) => { setKm(digits(e.target.value)) }} /> : null}
        {action === 'mount' || action === 'dismount' ? <TextField label={t('maintenance.odometer')} hint={t('maintenance.tires.odometerHint')} inputMode="numeric" value={km} onChange={(e) => { setKm(digits(e.target.value)) }} /> : null}
        {action === 'dismount' ? <Checkbox label={t('maintenance.tires.scrap')} checked={scrap} onChange={(e) => { setScrap(e.target.checked) }} /> : null}
      </div>
    </Dialog>
  )
}

function CardDialog({ id, vehicles, onClose }: { id: number; vehicles: { id: number; plate: string }[]; onClose: () => void }) {
  const { t } = useTranslation()
  const { date } = useFormat()
  const label = usePosition()
  const q = useTire(id)
  const [action, setAction] = useState<Action | null>(null)
  const tire = q.data
  return (
    <Dialog open title={tire ? `${t('maintenance.tires.title')} ${tire.number}` : t('maintenance.tires.title')} onClose={onClose} footer={<Button onClick={onClose}>{t('common.close')}</Button>}>
      {q.isPending ? <Spinner /> : q.isError ? <Banner kind="error">{errorMessage(q.error, t)}</Banner> : tire ? (
        <div className="space-y-3">
          <p className="text-sm text-muted">{[tire.brand, tire.model, tire.size].filter(Boolean).join(' · ') || '-'}</p>
          <p className="flex flex-wrap items-center gap-2 text-sm" data-testid="tire-resource">
            <Badge tone={TONE[tire.state]}>{t(`maintenance.tires.state.${tire.state}`)}</Badge>
            {t('maintenance.tires.used', { km: num(tire.km), resource: num(tire.resource_km) })} · {t('maintenance.tires.leftShort', { km: num(tire.left_km) })}
          </p>
          <div className="flex flex-wrap gap-2">
            {tire.status === 'stock' ? <WriteButton permission="fleet.update" onClick={() => { setAction('mount') }}>{t('maintenance.tires.mount')}</WriteButton> : null}
            {tire.status === 'mounted' ? (
              <>
                <WriteButton permission="fleet.update" onClick={() => { setAction('move') }}>{t('maintenance.tires.move')}</WriteButton>
                <WriteButton permission="fleet.update" onClick={() => { setAction('dismount') }}>{t('maintenance.tires.dismount')}</WriteButton>
              </>
            ) : null}
            {tire.status !== 'scrapped' ? (
              <>
                <WriteButton permission="fleet.update" onClick={() => { setAction('note') }}>{t('maintenance.tires.note')}</WriteButton>
                <WriteButton permission="fleet.update" onClick={() => { setAction('resource') }}>{t('maintenance.tires.resourceEdit')}</WriteButton>
              </>
            ) : null}
          </div>
          <h3 className="text-sm font-semibold">{t('maintenance.tires.history')}</h3>
          <ul className="divide-y divide-line rounded-card border border-line text-sm">
            {tire.events.map((e) => (
              <li key={e.id} className="p-2" data-testid="tire-event">
                <span className="font-medium">{t(`maintenance.tires.event.${e.kind}`)}</span> · {date(e.date)}
                <span className="block text-xs text-muted">{[e.plate, e.position ? label(e.position) : '', e.odometer_km !== null ? `${num(e.odometer_km)} ${t('maintenance.km')}` : '', e.km !== null && e.kind !== 'add' ? t('maintenance.tires.used', { km: num(e.km), resource: num(tire.resource_km) }) : '', e.note].filter(Boolean).join(' · ')}</span>
              </li>
            ))}
          </ul>
          {action ? <ActionDialog tire={tire} action={action} vehicles={vehicles} onClose={() => { setAction(null) }} /> : null}
        </div>
      ) : null}
    </Dialog>
  )
}

function SettingsDialog({ resource, percent, onClose }: { resource: number; percent: number; onClose: () => void }) {
  const { t } = useTranslation()
  const save = useSaveTireSettings()
  const [km, setKm] = useState(String(resource))
  const [pct, setPct] = useState(String(percent))
  return (
    <Dialog open title={t('maintenance.tires.settings')} onClose={onClose} busy={save.isPending}
      footer={<><Button onClick={onClose}>{t('common.cancel')}</Button><Button variant="primary" disabled={km === '' || pct === '' || save.isPending} onClick={() => { save.mutate({ default_resource_km: Number(km), warn_percent: Number(pct) }, { onSuccess: onClose }) }}>{t('common.save')}</Button></>}>
      <div className="space-y-2">
        {save.isError ? <Banner kind="error">{errorMessage(save.error, t)}</Banner> : null}
        <TextField label={t('maintenance.tires.defaultResource')} inputMode="numeric" value={km} onChange={(e) => { setKm(digits(e.target.value)) }} />
        <TextField label={t('maintenance.tires.warnPercent')} inputMode="numeric" value={pct} onChange={(e) => { setPct(digits(e.target.value)) }} />
        <p className="text-xs text-muted">{t('maintenance.tires.settingsHint')}</p>
      </div>
    </Dialog>
  )
}

function SchemeView({ vehicles, onOpen }: { vehicles: { id: number; plate: string }[]; onOpen: (id: number) => void }) {
  const { t } = useTranslation()
  const label = usePosition()
  const [vehicle, setVehicle] = useState(vehicles[0] ? String(vehicles[0].id) : '')
  const q = useTireScheme(vehicle === '' ? null : Number(vehicle))
  return (
    <div className="space-y-3">
      <Select label={t('maintenance.vehicle')} value={vehicle} placeholder="-" options={vehicles.map((v) => ({ value: String(v.id), label: v.plate }))} onChange={setVehicle} />
      {q.isPending && vehicle !== '' ? <Spinner /> : q.isError ? <Banner kind="error">{errorMessage(q.error, t)}</Banner> : (
        <ul className="grid gap-2 sm:grid-cols-2" data-testid="tire-scheme">
          {q.data?.positions.map((p) => (
            <li key={p.code} className="flex items-center justify-between gap-2 rounded-card border border-line bg-surface p-2 text-sm">
              <span>{label(p.code)}</span>
              {p.tire ? <Button onClick={() => { onOpen(p.tire?.id ?? 0) }}>{p.tire.number} · {String(Math.round((p.tire.km * 100) / Math.max(1, p.tire.resource_km)))}%</Button> : <span className="text-muted">{t('maintenance.tires.free')}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Вкладка «Шины»: склад и установленные шины, схема осей, ресурс в км и заметки о состоянии. */
export function TiresTab() {
  const { t } = useTranslation()
  const label = usePosition()
  const [view, setView] = useState<'list' | 'scheme'>('list')
  const [status, setStatus] = useState('')
  const q = useTires(status)
  const [open, setOpen] = useState<number | null>(null)
  const [adding, setAdding] = useState(false)
  const [settings, setSettings] = useState(false)
  const vehicles = q.data?.vehicles ?? []
  const columns: Column<Tire>[] = [
    { key: 'number', header: t('maintenance.tires.number'), cell: (r) => <span className="font-medium">{r.number}</span> },
    { key: 'type', header: t('maintenance.tires.type'), cell: (r) => [r.brand, r.model, r.size].filter(Boolean).join(' ') || '-' },
    { key: 'status', header: t('maintenance.state'), cell: (r) => <Badge tone={TONE[r.state]}>{r.state === 'ok' ? t(`maintenance.tires.status.${r.status}`) : t(`maintenance.tires.state.${r.state}`)}</Badge> },
    { key: 'where', header: t('maintenance.tires.where'), cell: (r) => (r.status === 'mounted' ? `${r.plate} · ${label(r.position)}` : '-') },
    { key: 'km', header: t('maintenance.tires.km'), align: 'right', cell: (r) => num(r.km) },
    { key: 'left', header: t('maintenance.tires.left'), align: 'right', cell: (r) => (r.status === 'scrapped' ? '-' : num(r.left_km)) },
    { key: 'act', header: '', align: 'right', cell: (r) => <Button onClick={() => { setOpen(r.id) }}>{t('maintenance.inspection.view')}</Button> },
  ]
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">{t('maintenance.tires.hint')}</p>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <Tabs variant="pills" label={t('maintenance.tabs.tires')} active={view} onChange={(k) => { setView(k === 'scheme' ? 'scheme' : 'list') }} tabs={[{ key: 'list', label: t('maintenance.tires.viewList') }, { key: 'scheme', label: t('maintenance.tires.viewScheme') }]} />
        <div className="flex flex-wrap gap-2">
          <WriteButton permission="fleet.update" disabled={!q.data} onClick={() => { setSettings(true) }}>{t('maintenance.tires.settings')}</WriteButton>
          <WriteButton permission="fleet.update" icon={Plus} variant="primary" onClick={() => { setAdding(true) }}>{t('maintenance.tires.add')}</WriteButton>
        </div>
      </div>
      {view === 'list' ? (
        <>
          <Select label={t('maintenance.show')} value={status} placeholder={t('maintenance.tires.all')} options={['stock', 'mounted', 'scrapped'].map((s) => ({ value: s, label: t(`maintenance.tires.status.${s}`) }))} onChange={setStatus} />
          <DataTable caption={t('maintenance.tabs.tires')} columns={columns} rows={q.data?.results} rowKey={(r) => r.id} loading={q.isPending} error={q.isError ? errorMessage(q.error, t) : undefined} empty={<p className="p-6 text-center text-sm text-muted">{t('maintenance.tires.none')}</p>} />
        </>
      ) : <SchemeView vehicles={vehicles} onOpen={setOpen} />}
      {adding && q.data ? <TireDialog defaultResource={q.data.default_resource_km} onClose={() => { setAdding(false) }} /> : null}
      {settings && q.data ? <SettingsDialog resource={q.data.default_resource_km} percent={q.data.warn_percent} onClose={() => { setSettings(false) }} /> : null}
      {open !== null ? <CardDialog id={open} vehicles={vehicles} onClose={() => { setOpen(null) }} /> : null}
    </div>
  )
}
