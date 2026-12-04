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
import { TextField } from '../../shared/ui/TextField'
import { WriteButton } from '../../shared/ui/WriteButton'
import { Plus } from '../../shared/ui/icons'
import { useCreateTire, useSaveTireSettings, useTire, useTireAction, useTireScheme, useTires } from './hooks'
import type { Tire, TireState } from './types'

const digits = (v: string) => v.replace(/\D/g, '')
const decimal = (v: string) => v.replace(/[^\d.,]/g, '')
const TONE: Record<TireState, 'success' | 'warning' | 'danger' | 'neutral'> = { ok: 'success', worn: 'danger', mileage: 'warning', scrapped: 'neutral' }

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

function TireDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  const create = useCreateTire()
  const [f, setF] = useState({ number: '', brand: '', model: '', size: '', season: 'all', tread: '', before: '' })
  const set = (p: Partial<typeof f>) => { setF({ ...f, ...p }) }
  return (
    <Dialog open title={t('maintenance.tires.add')} onClose={onClose} busy={create.isPending}
      footer={<><Button onClick={onClose}>{t('common.cancel')}</Button><Button variant="primary" disabled={!f.number.trim() || create.isPending} onClick={() => { create.mutate({ number: f.number, brand: f.brand, model: f.model, size: f.size, season: f.season, tread_mm: f.tread, km_before: f.before === '' ? 0 : Number(f.before) }, { onSuccess: onClose }) }}>{t('common.save')}</Button></>}>
      <div className="space-y-2">
        {create.isError ? <Banner kind="error">{errorMessage(create.error, t)}</Banner> : null}
        <TextField label={t('maintenance.tires.number')} required value={f.number} onChange={(e) => { set({ number: e.target.value }) }} />
        <div className="grid grid-cols-2 gap-2">
          <TextField label={t('maintenance.tires.brand')} value={f.brand} onChange={(e) => { set({ brand: e.target.value }) }} />
          <TextField label={t('maintenance.tires.model')} value={f.model} onChange={(e) => { set({ model: e.target.value }) }} />
          <TextField label={t('maintenance.tires.size')} value={f.size} onChange={(e) => { set({ size: e.target.value }) }} />
          <Select label={t('maintenance.tires.season')} value={f.season} options={['summer', 'winter', 'all'].map((s) => ({ value: s, label: t(`maintenance.tires.seasons.${s}`) }))} onChange={(v) => { set({ season: v }) }} />
          <TextField label={t('maintenance.tires.tread')} inputMode="decimal" value={f.tread} onChange={(e) => { set({ tread: decimal(e.target.value) }) }} />
          <TextField label={t('maintenance.tires.kmBefore')} inputMode="numeric" value={f.before} onChange={(e) => { set({ before: digits(e.target.value) }) }} />
        </div>
      </div>
    </Dialog>
  )
}

type Action = 'mount' | 'dismount' | 'move' | 'measure'

function ActionDialog({ tire, action, vehicles, onClose }: { tire: Tire; action: Action; vehicles: { id: number; plate: string }[]; onClose: () => void }) {
  const { t } = useTranslation()
  const label = usePosition()
  const run = useTireAction()
  const [vehicle, setVehicle] = useState(tire.vehicle ? String(tire.vehicle) : '')
  const [position, setPosition] = useState('')
  const [km, setKm] = useState('')
  const [tread, setTread] = useState('')
  const [scrap, setScrap] = useState(false)
  const scheme = useTireScheme(action === 'mount' || action === 'move' ? (vehicle === '' ? null : Number(vehicle)) : null)
  const free = (scheme.data?.positions ?? []).filter((p) => action === 'move' || p.tire === null)
  const body: Record<string, unknown> = { odometer_km: km === '' ? null : Number(km), tread_mm: tread }
  if (action === 'mount') Object.assign(body, { vehicle: Number(vehicle), position })
  if (action === 'move') Object.assign(body, { position })
  const ready = action === 'measure' ? tread !== '' : action === 'mount' ? vehicle !== '' && position !== '' : action === 'move' ? position !== '' : true
  const submit = () => { run.mutate({ id: tire.id, action: action === 'dismount' && scrap ? 'scrap' : action, body }, { onSuccess: onClose }) }
  return (
    <Dialog open title={t(`maintenance.tires.act.${action}`, { number: tire.number })} onClose={onClose} busy={run.isPending}
      footer={<><Button onClick={onClose}>{t('common.cancel')}</Button><Button variant="primary" disabled={!ready || run.isPending} onClick={submit}>{t('common.save')}</Button></>}>
      <div className="space-y-2">
        {run.isError ? <Banner kind="error">{errorMessage(run.error, t)}</Banner> : null}
        {action === 'mount' ? <Select label={t('maintenance.vehicle')} value={vehicle} placeholder="-" options={vehicles.map((v) => ({ value: String(v.id), label: v.plate }))} onChange={(v) => { setVehicle(v); setPosition('') }} /> : null}
        {action === 'mount' || action === 'move' ? (
          scheme.isPending && vehicle !== '' ? <Spinner /> : <Select label={t('maintenance.tires.position')} value={position} placeholder="-" options={free.map((p) => ({ value: p.code, label: p.tire && p.tire.id !== tire.id ? `${label(p.code)} · ${p.tire.number}` : label(p.code) }))} onChange={setPosition} />
        ) : null}
        {action !== 'move' ? <TextField label={t('maintenance.tires.tread')} required={action === 'measure'} inputMode="decimal" value={tread} onChange={(e) => { setTread(decimal(e.target.value)) }} /> : null}
        {action !== 'move' && action !== 'measure' ? <TextField label={t('maintenance.odometer')} hint={t('maintenance.tires.odometerHint')} inputMode="numeric" value={km} onChange={(e) => { setKm(digits(e.target.value)) }} /> : null}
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
          <div className="flex flex-wrap gap-2">
            {tire.status === 'stock' ? <WriteButton permission="fleet.update" onClick={() => { setAction('mount') }}>{t('maintenance.tires.mount')}</WriteButton> : null}
            {tire.status === 'mounted' ? (
              <>
                <WriteButton permission="fleet.update" onClick={() => { setAction('measure') }}>{t('maintenance.tires.measure')}</WriteButton>
                <WriteButton permission="fleet.update" onClick={() => { setAction('move') }}>{t('maintenance.tires.move')}</WriteButton>
                <WriteButton permission="fleet.update" onClick={() => { setAction('dismount') }}>{t('maintenance.tires.dismount')}</WriteButton>
              </>
            ) : null}
            {tire.status === 'stock' ? <WriteButton permission="fleet.update" onClick={() => { setAction('measure') }}>{t('maintenance.tires.measure')}</WriteButton> : null}
          </div>
          <h3 className="text-sm font-semibold">{t('maintenance.tires.history')}</h3>
          <ul className="divide-y divide-line rounded-card border border-line text-sm">
            {tire.events.map((e) => (
              <li key={e.id} className="p-2" data-testid="tire-event">
                <span className="font-medium">{t(`maintenance.tires.event.${e.kind}`)}</span> · {date(e.date)}
                <span className="block text-xs text-muted">{[e.plate, e.position ? label(e.position) : '', e.odometer_km !== null ? `${e.odometer_km.toLocaleString('ru-RU')} ${t('maintenance.km')}` : '', e.tread_mm ? `${e.tread_mm} ${t('maintenance.tires.mm')}` : '', e.note].filter(Boolean).join(' · ')}</span>
              </li>
            ))}
          </ul>
          {action ? <ActionDialog tire={tire} action={action} vehicles={vehicles} onClose={() => { setAction(null) }} /> : null}
        </div>
      ) : null}
    </Dialog>
  )
}

function SettingsDialog({ minTread, maxKm, onClose }: { minTread: string; maxKm: number; onClose: () => void }) {
  const { t } = useTranslation()
  const save = useSaveTireSettings()
  const [tread, setTread] = useState(minTread)
  const [km, setKm] = useState(String(maxKm))
  return (
    <Dialog open title={t('maintenance.tires.settings')} onClose={onClose} busy={save.isPending}
      footer={<><Button onClick={onClose}>{t('common.cancel')}</Button><Button variant="primary" disabled={tread === '' || save.isPending} onClick={() => { save.mutate({ min_tread_mm: tread, max_km: km === '' ? 0 : Number(km) }, { onSuccess: onClose }) }}>{t('common.save')}</Button></>}>
      <div className="space-y-2">
        {save.isError ? <Banner kind="error">{errorMessage(save.error, t)}</Banner> : null}
        <TextField label={t('maintenance.tires.minTread')} inputMode="decimal" value={tread} onChange={(e) => { setTread(decimal(e.target.value)) }} />
        <TextField label={t('maintenance.tires.maxKm')} inputMode="numeric" value={km} onChange={(e) => { setKm(digits(e.target.value)) }} />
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
              {p.tire ? <Button onClick={() => { onOpen(p.tire?.id ?? 0) }}>{p.tire.number}{p.tire.tread_mm ? ` · ${p.tire.tread_mm} ${t('maintenance.tires.mm')}` : ''}</Button> : <span className="text-muted">{t('maintenance.tires.free')}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Вкладка «Шины»: склад и установленные шины, схема осей техники, замеры, пороги износа. */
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
    { key: 'tread', header: t('maintenance.tires.tread'), align: 'right', cell: (r) => (r.tread_mm ? `${r.tread_mm} ${t('maintenance.tires.mm')}` : '-') },
    { key: 'km', header: t('maintenance.tires.km'), align: 'right', cell: (r) => r.km.toLocaleString('ru-RU') },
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
      {adding ? <TireDialog onClose={() => { setAdding(false) }} /> : null}
      {settings && q.data ? <SettingsDialog minTread={q.data.min_tread_mm} maxKm={q.data.max_km} onClose={() => { setSettings(false) }} /> : null}
      {open !== null ? <CardDialog id={open} vehicles={vehicles} onClose={() => { setOpen(null) }} /> : null}
    </div>
  )
}
