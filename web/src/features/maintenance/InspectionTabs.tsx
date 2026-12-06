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
import { TextField } from '../../shared/ui/TextField'
import { WriteButton } from '../../shared/ui/WriteButton'
import { Plus } from '../../shared/ui/icons'
import { PhotoPanel } from './Photos'
import { useChecklist, useInspection, useInspections, useSaveChecklist } from './hooks'
import type { Checklist, InspectionItemDef, InspectionRow } from './types'
import { DeleteButton } from '../../shared/ui/IconButton'

function InspectionDialog({ id, onClose }: { id: number; onClose: () => void }) {
  const { t } = useTranslation()
  const { dateTime } = useFormat()
  const q = useInspection(id)
  const i = q.data
  return (
    <Dialog open title={i ? `${i.plate} · ${t(`maintenance.inspection.kind.${i.kind}`)}` : t('maintenance.tabs.inspections')} onClose={onClose}
      footer={<Button onClick={onClose}>{t('common.close')}</Button>}>
      {q.isPending ? <Spinner /> : q.isError ? <Banner kind="error">{errorMessage(q.error, t)}</Banner> : i ? (
        <div className="space-y-2">
          <p className="text-sm text-muted">{[dateTime(i.created_at), i.driver_name, i.trip_number, i.odometer_km !== null ? `${i.odometer_km.toLocaleString('ru-RU')} ${t('maintenance.km')}` : ''].filter(Boolean).join(' · ')}</p>
          <ul className="divide-y divide-line rounded-card border border-line text-sm">
            {i.results?.map((r) => (
              <li key={r.id} className="flex items-start justify-between gap-2 p-2" data-testid="inspection-result">
                <span>{r.title}{r.comment ? <span className="block text-xs text-muted">{r.comment}</span> : null}</span>
                {r.ok ? <Badge tone="success">{t('maintenance.inspection.ok')}</Badge> : <Badge tone={r.is_critical ? 'danger' : 'warning'}>{r.is_critical ? t('maintenance.inspection.critical') : t('maintenance.inspection.defect')}</Badge>}
              </li>
            ))}
          </ul>
          <PhotoPanel target={{ inspection: id }} />
        </div>
      ) : null}
    </Dialog>
  )
}

export function InspectionsTab() {
  const { t } = useTranslation()
  const { dateTime } = useFormat()
  const [status, setStatus] = useState('')
  const q = useInspections(status)
  const [open, setOpen] = useState<number | null>(null)
  const columns: Column<InspectionRow>[] = [
    { key: 'date', header: t('maintenance.date'), cell: (r) => dateTime(r.created_at) },
    { key: 'plate', header: t('maintenance.vehicle'), cell: (r) => <span className="font-medium">{r.plate}</span> },
    { key: 'driver', header: t('reports.money.driver'), cell: (r) => r.driver_name || '-' },
    { key: 'kind', header: t('maintenance.inspection.type'), cell: (r) => t(`maintenance.inspection.kind.${r.kind}`) },
    { key: 'status', header: t('maintenance.state'), cell: (r) => (r.status === 'ok' ? <Badge tone="success">{t('maintenance.inspection.clean')}</Badge> : <Badge tone={r.critical ? 'danger' : 'warning'}>{t('maintenance.inspection.defects', { n: r.defects })}</Badge>) },
    { key: 'act', header: '', align: 'right', cell: (r) => <Button onClick={() => { setOpen(r.id) }}>{t('maintenance.inspection.view')}</Button> },
  ]
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">{t('maintenance.inspection.hint')}</p>
      <Select label={t('maintenance.show')} hideLabel value={status} placeholder={t('maintenance.inspection.all')} options={[{ value: 'defects', label: t('maintenance.inspection.onlyDefects') }, { value: 'ok', label: t('maintenance.inspection.clean') }]} onChange={setStatus} />
      <DataTable caption={t('maintenance.tabs.inspections')} columns={columns} rows={q.data?.results} rowKey={(r) => r.id} loading={q.isPending} error={q.isError ? errorMessage(q.error, t) : undefined} empty={<p className="p-6 text-center text-sm text-muted">{t('maintenance.inspection.empty')}</p>} />
      {open !== null ? <InspectionDialog id={open} onClose={() => { setOpen(null) }} /> : null}
    </div>
  )
}

function ChecklistEditor({ data }: { data: Checklist }) {
  const { t } = useTranslation()
  const save = useSaveChecklist()
  const [items, setItems] = useState<InspectionItemDef[]>(data.items)
  const [block, setBlock] = useState(data.block_on_critical)
  const [saved, setSaved] = useState(false)
  const patch = (idx: number, p: Partial<InspectionItemDef>) => { setSaved(false); setItems(items.map((it, n) => (n === idx ? { ...it, ...p } : it))) }
  const valid = items.every((i) => i.title.trim() !== '')
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">{t('maintenance.inspection.checklistHint')}</p>
      {save.isError ? <Banner kind="error">{errorMessage(save.error, t)}</Banner> : null}
      {saved ? <Banner kind="info">{t('maintenance.inspection.saved')}</Banner> : null}
      <Checkbox label={t('maintenance.inspection.block')} checked={block} onChange={(e) => { setSaved(false); setBlock(e.target.checked) }} />
      <ul className="space-y-2">
        {items.map((it, idx) => (
          <li key={it.id ?? `new-${String(idx)}`} className="grid items-end gap-2 rounded-card border border-line bg-surface p-2 sm:grid-cols-[1fr_12rem_auto_auto_auto]" data-testid="checklist-item">
            <TextField label={t('maintenance.inspection.itemTitle')} value={it.title} onChange={(e) => { patch(idx, { title: e.target.value }) }} />
            <Select label={t('maintenance.appliesKind')} value={it.vehicle_kind} placeholder={t('maintenance.allKinds')} options={data.vehicle_kinds.map((k) => ({ value: k.code, label: k.name }))} onChange={(vehicle_kind) => { patch(idx, { vehicle_kind }) }} />
            <Checkbox label={t('maintenance.inspection.criticalItem')} checked={it.is_critical} onChange={(e) => { patch(idx, { is_critical: e.target.checked }) }} />
            <Checkbox label={t('maintenance.inspection.active')} checked={it.is_active} onChange={(e) => { patch(idx, { is_active: e.target.checked }) }} />
            <DeleteButton permission="fleet.update" label={t('common.delete')} onClick={() => { setSaved(false); setItems(items.filter((_, n) => n !== idx)) }} />
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <WriteButton permission="fleet.update" icon={Plus} onClick={() => { setSaved(false); setItems([...items, { id: null, title: '', vehicle_kind: '', is_critical: false, is_active: true }]) }}>{t('maintenance.inspection.addItem')}</WriteButton>
        <WriteButton permission="fleet.update" variant="primary" disabled={!valid || items.length === 0 || save.isPending} onClick={() => { save.mutate({ items, block_on_critical: block }, { onSuccess: () => { setSaved(true) } }) }}>{save.isPending ? t('common.saving') : t('common.save')}</WriteButton>
      </div>
    </div>
  )
}

export function ChecklistTab() {
  const { t } = useTranslation()
  const q = useChecklist()
  if (q.isPending) return <Spinner />
  if (q.isError) return <Banner kind="error">{errorMessage(q.error, t)}</Banner>
  return <ChecklistEditor data={q.data} />
}
