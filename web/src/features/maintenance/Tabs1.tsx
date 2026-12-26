import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { useFormat } from '../../shared/format/useFormat'
import { Badge, type Tone } from '../../shared/ui/Badge'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Card } from '../../shared/ui/Card'
import { DataTable, type Column } from '../../shared/ui/DataTable'
import { DateInput } from '../../shared/ui/DateInput'
import { Dialog } from '../../shared/ui/Dialog'
import { Select } from '../../shared/ui/Select'
import { Spinner } from '../../shared/ui/Spinner'
import { Stat } from '../../shared/ui/Stat'
import { TextField } from '../../shared/ui/TextField'
import { WriteButton } from '../../shared/ui/WriteButton'
import { Camera, Check, Plus } from '../../shared/ui/icons'
import { CostFields, costBody, NO_COST, useCanCost } from '../fleet/CostFields'
import { PhotoPanel } from './Photos'
import { useCompleteRule, useCreateRepair, useDeleteRule, useOverview, useRepairs, useRules, useSaveRule, useUpdateRepair } from './hooks'
import type { Repair, RepairStatus, Rule, RuleState, RuleStatus } from './types'
import { DeleteButton, EditButton } from '../../shared/ui/IconButton'

const STATE_TONE: Record<RuleState, Tone> = { overdue: 'danger', due_soon: 'warning', never: 'neutral', no_km: 'neutral', ok: 'success' }
const int = (v: string) => v.replace(/\D/g, '')

function Due({ r }: { r: RuleStatus }) {
  const { t } = useTranslation()
  const { date } = useFormat()
  const parts = [r.due_date ? date(r.due_date) : '', r.due_km !== null ? `${r.due_km.toLocaleString('ru-RU')} ${t('maintenance.km')}` : ''].filter(Boolean)
  return <>{parts.length ? parts.join(' · ') : '-'}</>
}

function RuleStatusTable({ rows, onDone }: { rows: RuleStatus[]; onDone?: (r: RuleStatus) => void }) {
  const { t } = useTranslation()
  const columns: Column<RuleStatus>[] = [
    { key: 'plate', header: t('maintenance.vehicle'), cell: (r) => <span className="font-medium">{r.plate}</span> },
    { key: 'title', header: t('maintenance.rule'), cell: (r) => r.title },
    { key: 'state', header: t('maintenance.state'), cell: (r) => <Badge tone={STATE_TONE[r.state]}>{t(`maintenance.states.${r.state}`)}</Badge> },
    { key: 'due', header: t('maintenance.next'), cell: (r) => <Due r={r} /> },
    ...(onDone ? [{ key: 'act', header: '', align: 'right' as const, cell: (r: RuleStatus) => <WriteButton permission="fleet.update" icon={Check} onClick={() => { onDone(r) }}>{t('maintenance.done')}</WriteButton> }] : []),
  ]
  return <DataTable caption={t('maintenance.tabs.rules')} columns={columns} rows={rows} rowKey={(r) => `${String(r.rule_id)}-${String(r.vehicle)}`} empty={<p className="p-6 text-center text-sm text-muted">{t('maintenance.noRules')}</p>} />
}

function CompleteDialog({ row, onClose }: { row: RuleStatus; onClose: () => void }) {
  const { t } = useTranslation()
  const done = useCompleteRule()
  const [km, setKm] = useState(row.current_km === null ? '' : String(row.current_km))
  const [note, setNote] = useState('')
  const canCost = useCanCost()
  const [cost, setCost] = useState(NO_COST)
  return (
    <Dialog open title={t('maintenance.completeTitle', { rule: row.title, plate: row.plate })} onClose={onClose} busy={done.isPending}
      footer={<><Button onClick={onClose}>{t('common.cancel')}</Button><Button variant="primary" disabled={done.isPending} onClick={() => { done.mutate({ id: row.rule_id, vehicle: row.vehicle, odometer_km: km === '' ? null : Number(km), note, ...costBody(cost) }, { onSuccess: onClose }) }}>{t('maintenance.done')}</Button></>}>
      <div className="space-y-2">
        {done.isError ? <Banner kind="error">{errorMessage(done.error, t)}</Banner> : null}
        <TextField label={t('maintenance.odometer')} inputMode="numeric" value={km} onChange={(e) => { setKm(int(e.target.value)) }} />
        <TextField label={t('maintenance.note')} value={note} onChange={(e) => { setNote(e.target.value) }} />
        {canCost ? <CostFields value={cost} onChange={setCost} /> : null}
      </div>
    </Dialog>
  )
}

export function OverviewTab({ goTo }: { goTo: (tab: string) => void }) {
  const { t } = useTranslation()
  const { date } = useFormat()
  const q = useOverview()
  const [completing, setCompleting] = useState<RuleStatus | null>(null)
  if (q.isPending) return <Spinner />
  if (q.isError) return <Banner kind="error">{errorMessage(q.error, t)}</Banner>
  const o = q.data
  const overdue = o.rules.filter((r) => r.state === 'overdue').length
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <Stat label={t('maintenance.stat.overdue')} value={String(overdue)} tone={overdue ? 'danger' : undefined} />
        <Stat label={t('maintenance.stat.inRepair')} value={String(o.in_repair.length)} sub={o.in_repair.map((v) => v.plate).join(', ')} />
        <Stat label={t('maintenance.stat.requests')} value={String(o.open_requests)} sub={t('maintenance.stat.inWork', { n: o.open_repairs })} />
        <Stat label={t('maintenance.stat.lowStock')} value={String(o.low_stock.length)} tone={o.low_stock.length ? 'danger' : undefined} />
      </div>
      <section className="space-y-2">
        <h2 className="text-sm font-semibold">{t('maintenance.upcoming')}</h2>
        {o.rules.length === 0 ? <p className="text-sm text-muted">{t('maintenance.allGood')}</p> : <RuleStatusTable rows={o.rules} onDone={setCompleting} />}
      </section>
      {o.low_stock.length ? (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">{t('maintenance.stat.lowStock')}</h2>
          <ul className="divide-y divide-line rounded-card border border-line bg-surface">
            {o.low_stock.map((p) => (
              <li key={p.id} className="flex justify-between gap-2 p-2 text-sm"><span>{p.name}</span><span className="text-muted">{p.stock} / {p.min_stock} {p.unit}</span></li>
            ))}
          </ul>
          <Button onClick={() => { goTo('stock') }}>{t('maintenance.tabs.stock')}</Button>
        </section>
      ) : null}
      {o.tires_attention?.length ? (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">{t('maintenance.tires.attention')}</h2>
          <ul className="divide-y divide-line rounded-card border border-line bg-surface">
            {o.tires_attention.map((x) => (
              <li key={x.id} className="flex justify-between gap-2 p-2 text-sm" data-testid="tire-attention"><span>{x.plate} · {x.number}</span><span className="text-muted">{t(`maintenance.tires.state.${x.state}`)} · {x.km.toLocaleString('ru-RU')} / {x.resource_km.toLocaleString('ru-RU')} {t('maintenance.km')}</span></li>
            ))}
          </ul>
          <Button onClick={() => { goTo('tires') }}>{t('maintenance.tabs.tires')}</Button>
        </section>
      ) : null}
      {o.warranty_soon.length ? (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">{t('maintenance.warranty')}</h2>
          <ul className="divide-y divide-line rounded-card border border-line bg-surface">
            {o.warranty_soon.map((w) => (
              <li key={w.id} className="flex justify-between gap-2 p-2 text-sm"><span>{w.plate} · {w.title}</span><span className="text-muted">{date(w.warranty_until)}</span></li>
            ))}
          </ul>
        </section>
      ) : null}
      {completing ? <CompleteDialog row={completing} onClose={() => { setCompleting(null) }} /> : null}
    </div>
  )
}

function RuleDialog({ rule, data, onClose }: { rule: Rule | null; data: { vehicles: { id: number; plate: string }[]; kinds: { code: string; name: string }[] }; onClose: () => void }) {
  const { t } = useTranslation()
  const save = useSaveRule()
  const [f, setF] = useState({
    title: rule?.title ?? '', vehicle: rule?.vehicle ? String(rule.vehicle) : '', kind: rule?.vehicle_kind ?? '',
    km: rule?.interval_km ? String(rule.interval_km) : '', days: rule?.interval_days ? String(rule.interval_days) : '',
  })
  const set = (p: Partial<typeof f>) => { setF({ ...f, ...p }) }
  const ready = f.title.trim() !== '' && (f.km !== '' || f.days !== '')
  const submit = () => {
    save.mutate({ id: rule?.id ?? null, body: { title: f.title.trim(), vehicle: f.vehicle ? Number(f.vehicle) : null, vehicle_kind: f.kind, interval_km: f.km ? Number(f.km) : null, interval_days: f.days ? Number(f.days) : null } }, { onSuccess: onClose })
  }
  return (
    <Dialog open title={rule ? t('maintenance.editRule') : t('maintenance.addRule')} onClose={onClose} busy={save.isPending}
      footer={<><Button onClick={onClose}>{t('common.cancel')}</Button><Button variant="primary" disabled={!ready || save.isPending} onClick={submit}>{t('common.save')}</Button></>}>
      <div className="space-y-2">
        {save.isError ? <Banner kind="error">{errorMessage(save.error, t)}</Banner> : null}
        <TextField label={t('maintenance.rule')} required value={f.title} onChange={(e) => { set({ title: e.target.value }) }} />
        <Select label={t('maintenance.appliesVehicle')} value={f.vehicle} placeholder={t('maintenance.allVehicles')} options={data.vehicles.map((v) => ({ value: String(v.id), label: v.plate }))} onChange={(vehicle) => { set({ vehicle }) }} />
        <Select label={t('maintenance.appliesKind')} value={f.kind} placeholder={t('maintenance.allKinds')} options={data.kinds.map((k) => ({ value: k.code, label: k.name }))} onChange={(kind) => { set({ kind }) }} />
        <div className="grid grid-cols-2 gap-2">
          <TextField label={t('maintenance.intervalKm')} inputMode="numeric" value={f.km} onChange={(e) => { set({ km: int(e.target.value) }) }} />
          <TextField label={t('maintenance.intervalDays')} inputMode="numeric" value={f.days} onChange={(e) => { set({ days: int(e.target.value) }) }} />
        </div>
        <p className="text-xs text-muted">{t('maintenance.intervalHint')}</p>
      </div>
    </Dialog>
  )
}

export function RulesTab() {
  const { t } = useTranslation()
  const q = useRules()
  const repairs = useRepairs('')
  const remove = useDeleteRule()
  const [edit, setEdit] = useState<Rule | 'new' | null>(null)
  const [completing, setCompleting] = useState<RuleStatus | null>(null)
  if (q.isPending) return <Spinner />
  if (q.isError) return <Banner kind="error">{errorMessage(q.error, t)}</Banner>
  const vehicles = repairs.data?.vehicles ?? []
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted">{t('maintenance.rulesHint')}</p>
        <WriteButton permission="fleet.update" icon={Plus} variant="primary" onClick={() => { setEdit('new') }}>{t('maintenance.addRule')}</WriteButton>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {q.data.results.map((r) => (
          <Card key={r.id} className="flex items-center justify-between gap-2 p-3" data-testid="rule-card">
            <div>
              <p className="font-medium">{r.title}</p>
              <p className="text-xs text-muted">{[r.plate || t('maintenance.allVehicles'), r.interval_km ? `${r.interval_km.toLocaleString('ru-RU')} ${t('maintenance.km')}` : '', r.interval_days ? `${String(r.interval_days)} ${t('maintenance.days')}` : ''].filter(Boolean).join(' · ')}</p>
            </div>
            <span className="flex gap-1">
              <EditButton permission="fleet.update" label={t('common.edit')} onClick={() => { setEdit(r) }} />
              <DeleteButton permission="fleet.update" label={t('common.delete')} onClick={() => { remove.mutate(r.id) }} disabled={remove.isPending} />
            </span>
          </Card>
        ))}
      </div>
      <h2 className="text-sm font-semibold">{t('maintenance.status')}</h2>
      <RuleStatusTable rows={q.data.status} onDone={setCompleting} />
      {edit ? <RuleDialog rule={edit === 'new' ? null : edit} data={{ vehicles, kinds: q.data.vehicle_kinds }} onClose={() => { setEdit(null) }} /> : null}
      {completing ? <CompleteDialog row={completing} onClose={() => { setCompleting(null) }} /> : null}
    </div>
  )
}

const REPAIR_TONE: Record<RepairStatus, Tone> = { planned: 'warning', in_progress: 'info', done: 'success', cancelled: 'neutral' }
const REPAIR_NEXT: Partial<Record<RepairStatus, RepairStatus>> = { planned: 'in_progress', in_progress: 'done' }

function RepairDialog({ vehicles, categories, onClose }: { vehicles: { id: number; plate: string }[]; categories: { code: string; name: string }[]; onClose: () => void }) {
  const { t } = useTranslation()
  const create = useCreateRepair()
  const [f, setF] = useState({ vehicle: vehicles[0] ? String(vehicles[0].id) : '', title: '', category: '', description: '' })
  const set = (p: Partial<typeof f>) => { setF({ ...f, ...p }) }
  return (
    <Dialog open title={t('maintenance.addRepair')} onClose={onClose} busy={create.isPending}
      footer={<><Button onClick={onClose}>{t('common.cancel')}</Button><Button variant="primary" disabled={create.isPending || f.vehicle === '' || f.title.trim() === ''} onClick={() => { create.mutate({ vehicle: Number(f.vehicle), title: f.title.trim(), category: f.category, description: f.description }, { onSuccess: onClose }) }}>{t('common.save')}</Button></>}>
      <div className="space-y-2">
        {create.isError ? <Banner kind="error">{errorMessage(create.error, t)}</Banner> : null}
        <Select label={t('maintenance.vehicle')} value={f.vehicle} options={vehicles.map((v) => ({ value: String(v.id), label: v.plate }))} onChange={(vehicle) => { set({ vehicle }) }} />
        <TextField label={t('maintenance.what')} required value={f.title} onChange={(e) => { set({ title: e.target.value }) }} />
        <Select label={t('maintenance.category')} value={f.category} placeholder="-" options={categories.map((c) => ({ value: c.code, label: c.name }))} onChange={(category) => { set({ category }) }} />
        <TextField label={t('maintenance.note')} value={f.description} onChange={(e) => { set({ description: e.target.value }) }} />
      </div>
    </Dialog>
  )
}

export function RepairsTab({ openNew = false }: { openNew?: boolean }) {
  const { t } = useTranslation()
  const { date, money } = useFormat()
  const canCost = useCanCost()
  const [status, setStatus] = useState('open')
  const q = useRepairs(status)
  const update = useUpdateRepair()
  const [adding, setAdding] = useState(openNew)
  const [warranty, setWarranty] = useState<Repair | null>(null)
  const [photos, setPhotos] = useState<Repair | null>(null)
  const columns: Column<Repair>[] = [
    { key: 'plate', header: t('maintenance.vehicle'), cell: (r) => <span className="font-medium">{r.plate}</span> },
    { key: 'title', header: t('maintenance.what'), cell: (r) => <span>{r.title}{r.reported_by ? <span className="block text-xs text-muted">{t('maintenance.reportedBy', { name: r.reported_by })}</span> : null}</span> },
    { key: 'cat', header: t('maintenance.category'), cell: (r) => r.category_name || '-' },
    { key: 'status', header: t('maintenance.state'), cell: (r) => <Badge tone={REPAIR_TONE[r.status]}>{t(`maintenance.repairStatus.${r.status}`)}</Badge> },
    { key: 'date', header: t('maintenance.date'), cell: (r) => { const d = r.done_date ?? r.planned_date; return d ? date(d) : '-' } },
    ...(canCost ? [{ key: 'cost', header: t('finance.profit.cost'), align: 'right' as const, cell: (r: Repair) => <span className="inline-flex items-center gap-1 whitespace-nowrap tabular-nums">{r.cost ? money(r.cost, r.cost_currency ?? undefined) : '-'}{r.status === 'done' ? <EditButton permission="fleet.update" label={t('maintenance.resultTitle', { title: r.title })} onClick={() => { setWarranty(r) }} /> : null}</span> }] : []),
    { key: 'photos', header: '', align: 'right', cell: (r) => <Button icon={Camera} aria-label={t('maintenance.photos.title')} onClick={() => { setPhotos(r) }} /> },
    { key: 'act', header: '', align: 'right', cell: (r) => { const next = REPAIR_NEXT[r.status]; return next ? <WriteButton permission="fleet.update" disabled={update.isPending} onClick={() => { update.mutate({ id: r.id, body: { status: next } }, { onSuccess: () => { if (next === 'done') setWarranty(r) } }) }}>{t(`maintenance.to.${next}`)}</WriteButton> : null } },
  ]
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <Select label={t('maintenance.show')} hideLabel value={status} options={['open', 'done', 'cancelled'].map((s) => ({ value: s, label: t(`maintenance.filter.${s}`) }))} onChange={setStatus} />
        <WriteButton permission="fleet.create" icon={Plus} variant="primary" disabled={!q.data} onClick={() => { setAdding(true) }}>{t('maintenance.addRepair')}</WriteButton>
      </div>
      {update.isError ? <Banner kind="error">{errorMessage(update.error, t)}</Banner> : null}
      <DataTable caption={t('maintenance.tabs.repairs')} columns={columns} rows={q.data?.results} rowKey={(r) => r.id} loading={q.isPending} error={q.isError ? errorMessage(q.error, t) : undefined} empty={<p className="p-6 text-center text-sm text-muted">{t('maintenance.noRepairs')}</p>} />
      {adding && q.data ? <RepairDialog vehicles={q.data.vehicles} categories={q.data.categories} onClose={() => { setAdding(false) }} /> : null}
      {photos ? <Dialog open title={t('maintenance.photos.title') + ' · ' + photos.title} onClose={() => { setPhotos(null) }} footer={<Button onClick={() => { setPhotos(null) }}>{t('common.close')}</Button>}><PhotoPanel target={{ repair: photos.id }} /></Dialog> : null}
      {warranty ? <WarrantyDialog repair={warranty} onClose={() => { setWarranty(null) }} /> : null}
    </div>
  )
}

function WarrantyDialog({ repair, onClose }: { repair: Repair; onClose: () => void }) {
  const { t } = useTranslation()
  const update = useUpdateRepair()
  const [until, setUntil] = useState(repair.warranty_until ?? '')
  const canCost = useCanCost()
  const [cost, setCost] = useState({ cost: repair.cost ?? '', cost_currency: repair.cost_currency ?? NO_COST.cost_currency, paid_on: repair.paid_on ?? '' })
  const body = { ...(until !== (repair.warranty_until ?? '') ? { warranty_until: until || null } : {}), ...(canCost ? costBody(cost, Boolean(repair.cost)) : {}) }
  return (
    <Dialog open title={t(canCost ? 'maintenance.resultTitle' : 'maintenance.warrantyTitle', { title: repair.title })} onClose={onClose} busy={update.isPending}
      footer={<><Button onClick={onClose}>{t(repair.status === 'done' ? 'common.cancel' : 'maintenance.skip')}</Button><Button variant="primary" disabled={Object.keys(body).length === 0 || update.isPending} onClick={() => { update.mutate({ id: repair.id, body }, { onSuccess: onClose }) }}>{t('common.save')}</Button></>}>
      <div className="space-y-2">
        {update.isError ? <Banner kind="error">{errorMessage(update.error, t)}</Banner> : null}
        {canCost ? <CostFields value={cost} onChange={setCost} /> : null}
        <DateInput label={t('maintenance.warrantyUntil')} value={until} onChange={setUntil} />
      </div>
    </Dialog>
  )
}
