import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { useFormat } from '../../shared/format/useFormat'
import { Badge } from '../../shared/ui/Badge'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Card } from '../../shared/ui/Card'
import { DataTable, type Column } from '../../shared/ui/DataTable'
import { Dialog } from '../../shared/ui/Dialog'
import { Select } from '../../shared/ui/Select'
import { Spinner } from '../../shared/ui/Spinner'
import { TextField } from '../../shared/ui/TextField'
import { WriteButton } from '../../shared/ui/WriteButton'
import { Plus } from '../../shared/ui/icons'
import { useAddMovement, useMovements, useParts, useRepairs, useSavePart, useSaveSupplier, useSuppliers } from './hooks'
import type { Movement, Part, Supplier } from './types'
import { EditButton } from '../../shared/ui/IconButton'

const decimal = (v: string) => v.replace(/[^\d.,]/g, '')

function PartDialog({ part, suppliers, onClose }: { part: Part | null; suppliers: Supplier[]; onClose: () => void }) {
  const { t } = useTranslation()
  const save = useSavePart()
  const [f, setF] = useState({ name: part?.name ?? '', sku: part?.sku ?? '', unit: part?.unit ?? 'шт', min: part?.min_stock ?? '0', supplier: part?.supplier ? String(part.supplier) : '' })
  const set = (p: Partial<typeof f>) => { setF({ ...f, ...p }) }
  return (
    <Dialog open title={part ? t('maintenance.editPart') : t('maintenance.addPart')} onClose={onClose} busy={save.isPending}
      footer={<><Button onClick={onClose}>{t('common.cancel')}</Button><Button variant="primary" disabled={save.isPending || f.name.trim() === ''} onClick={() => { save.mutate({ id: part?.id ?? null, body: { name: f.name.trim(), sku: f.sku, unit: f.unit, min_stock: f.min.replace(',', '.'), supplier: f.supplier ? Number(f.supplier) : null } }, { onSuccess: onClose }) }}>{t('common.save')}</Button></>}>
      <div className="space-y-2">
        {save.isError ? <Banner kind="error">{errorMessage(save.error, t)}</Banner> : null}
        <TextField label={t('maintenance.partName')} required value={f.name} onChange={(e) => { set({ name: e.target.value }) }} />
        <TextField label={t('maintenance.sku')} value={f.sku} onChange={(e) => { set({ sku: e.target.value }) }} />
        <div className="grid grid-cols-2 gap-2">
          <TextField label={t('maintenance.unit')} value={f.unit} onChange={(e) => { set({ unit: e.target.value }) }} />
          <TextField label={t('maintenance.minStock')} inputMode="decimal" value={f.min} onChange={(e) => { set({ min: decimal(e.target.value) }) }} />
        </div>
        <Select label={t('maintenance.supplier')} value={f.supplier} placeholder="-" options={suppliers.filter((s) => s.is_active).map((s) => ({ value: String(s.id), label: s.name }))} onChange={(supplier) => { set({ supplier }) }} />
      </div>
    </Dialog>
  )
}

function MovementDialog({ part, vehicles, onClose }: { part: Part; vehicles: { id: number; plate: string }[]; onClose: () => void }) {
  const { t } = useTranslation()
  const { date } = useFormat()
  const add = useAddMovement()
  const history = useMovements(part.id)
  const [f, setF] = useState({ kind: 'receipt' as Movement['kind'], quantity: '', vehicle: '', note: '' })
  const set = (p: Partial<typeof f>) => { setF({ ...f, ...p }) }
  return (
    <Dialog open title={t('maintenance.movementTitle', { name: part.name, stock: part.stock, unit: part.unit })} onClose={onClose} busy={add.isPending}
      footer={<><Button onClick={onClose}>{t('common.close')}</Button><Button variant="primary" disabled={add.isPending || Number(f.quantity.replace(',', '.')) < 0 || f.quantity === ''} onClick={() => { add.mutate({ id: part.id, body: { kind: f.kind, quantity: f.quantity.replace(',', '.'), vehicle: f.vehicle ? Number(f.vehicle) : null, note: f.note } }, { onSuccess: () => { setF({ ...f, quantity: '', note: '' }) } }) }}>{t('common.save')}</Button></>}>
      <div className="space-y-2">
        {add.isError ? <Banner kind="error">{errorMessage(add.error, t)}</Banner> : null}
        <Select label={t('maintenance.movementKind')} value={f.kind} options={(['receipt', 'writeoff', 'inventory'] as const).map((k) => ({ value: k, label: t(`maintenance.kinds.${k}`) }))} onChange={(kind) => { set({ kind: kind as Movement['kind'] }) }} />
        <TextField label={f.kind === 'inventory' ? t('maintenance.actualStock') : t('maintenance.quantity')} inputMode="decimal" required value={f.quantity} onChange={(e) => { set({ quantity: decimal(e.target.value) }) }} />
        {f.kind === 'writeoff' ? <Select label={t('maintenance.vehicle')} value={f.vehicle} placeholder="-" options={vehicles.map((v) => ({ value: String(v.id), label: v.plate }))} onChange={(vehicle) => { set({ vehicle }) }} /> : null}
        <TextField label={t('maintenance.note')} value={f.note} onChange={(e) => { set({ note: e.target.value }) }} />
        <ul className="max-h-48 divide-y divide-line overflow-y-auto rounded-card border border-line text-sm">
          {history.data?.results.map((m) => (
            <li key={m.id} className="flex justify-between gap-2 p-2"><span>{date(m.moved_on)} · {t(`maintenance.kinds.${m.kind}`)}{m.plate ? ` · ${m.plate}` : ''}</span><span className="font-medium">{Number(m.quantity) > 0 ? '+' : ''}{m.quantity}</span></li>
          ))}
        </ul>
      </div>
    </Dialog>
  )
}

export function StockTab() {
  const { t } = useTranslation()
  const parts = useParts()
  const suppliers = useSuppliers()
  const repairs = useRepairs('')
  const [edit, setEdit] = useState<Part | 'new' | null>(null)
  const [move, setMove] = useState<Part | null>(null)
  const columns: Column<Part>[] = [
    { key: 'name', header: t('maintenance.partName'), cell: (p) => <span className="font-medium">{p.name}{p.sku ? <span className="ml-1 text-xs text-muted">{p.sku}</span> : null}</span> },
    { key: 'stock', header: t('maintenance.stock'), align: 'right', cell: (p) => <span className="inline-flex items-center gap-2">{p.low ? <Badge tone="danger">{t('maintenance.low')}</Badge> : null}{p.stock} {p.unit}</span> },
    { key: 'min', header: t('maintenance.minStock'), align: 'right', cell: (p) => p.min_stock },
    { key: 'sup', header: t('maintenance.supplier'), cell: (p) => p.supplier_name || '-' },
    { key: 'act', header: '', align: 'right', cell: (p) => (
      <span className="flex justify-end gap-1">
        <WriteButton permission="fleet.update" onClick={() => { setMove(p) }}>{t('maintenance.movement')}</WriteButton>
        <EditButton permission="fleet.update" label={t('common.edit')} onClick={() => { setEdit(p) }} />
      </span>
    ) },
  ]
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted">{t('maintenance.stockHint')}</p>
        <WriteButton permission="fleet.update" icon={Plus} variant="primary" onClick={() => { setEdit('new') }}>{t('maintenance.addPart')}</WriteButton>
      </div>
      <DataTable caption={t('maintenance.tabs.stock')} columns={columns} rows={parts.data?.results} rowKey={(p) => p.id} loading={parts.isPending} error={parts.isError ? errorMessage(parts.error, t) : undefined} empty={<p className="p-6 text-center text-sm text-muted">{t('maintenance.noParts')}</p>} />
      {edit ? <PartDialog part={edit === 'new' ? null : edit} suppliers={suppliers.data?.results ?? []} onClose={() => { setEdit(null) }} /> : null}
      {move ? <MovementDialog part={parts.data?.results.find((p) => p.id === move.id) ?? move} vehicles={repairs.data?.vehicles ?? []} onClose={() => { setMove(null) }} /> : null}
    </div>
  )
}

function SupplierDialog({ supplier, onClose }: { supplier: Supplier | null; onClose: () => void }) {
  const { t } = useTranslation()
  const save = useSaveSupplier()
  const [f, setF] = useState({ name: supplier?.name ?? '', kind: supplier?.kind ?? 'sto', phone: supplier?.phone ?? '', address: supplier?.address ?? '', note: supplier?.note ?? '' })
  const set = (p: Partial<typeof f>) => { setF({ ...f, ...p }) }
  return (
    <Dialog open title={supplier ? t('maintenance.editSupplier') : t('maintenance.addSupplier')} onClose={onClose} busy={save.isPending}
      footer={<><Button onClick={onClose}>{t('common.cancel')}</Button><Button variant="primary" disabled={save.isPending || f.name.trim() === ''} onClick={() => { save.mutate({ id: supplier?.id ?? null, body: { ...f, name: f.name.trim() } }, { onSuccess: onClose }) }}>{t('common.save')}</Button></>}>
      <div className="space-y-2">
        {save.isError ? <Banner kind="error">{errorMessage(save.error, t)}</Banner> : null}
        <TextField label={t('maintenance.supplierName')} required value={f.name} onChange={(e) => { set({ name: e.target.value }) }} />
        <Select label={t('maintenance.supplierKind')} value={f.kind} options={(['sto', 'parts', 'both'] as const).map((k) => ({ value: k, label: t(`maintenance.supplierKinds.${k}`) }))} onChange={(kind) => { set({ kind: kind as Supplier['kind'] }) }} />
        <TextField label={t('maintenance.phone')} value={f.phone} onChange={(e) => { set({ phone: e.target.value }) }} />
        <TextField label={t('maintenance.address')} value={f.address} onChange={(e) => { set({ address: e.target.value }) }} />
        <TextField label={t('maintenance.note')} value={f.note} onChange={(e) => { set({ note: e.target.value }) }} />
      </div>
    </Dialog>
  )
}

export function SuppliersTab() {
  const { t } = useTranslation()
  const q = useSuppliers()
  const [edit, setEdit] = useState<Supplier | 'new' | null>(null)
  if (q.isPending) return <Spinner />
  if (q.isError) return <Banner kind="error">{errorMessage(q.error, t)}</Banner>
  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <WriteButton permission="fleet.update" icon={Plus} variant="primary" onClick={() => { setEdit('new') }}>{t('maintenance.addSupplier')}</WriteButton>
      </div>
      {q.data.results.length === 0 ? <p className="text-sm text-muted">{t('maintenance.noSuppliers')}</p> : (
        <div className="grid gap-2 sm:grid-cols-2">
          {q.data.results.map((s) => (
            <Card key={s.id} className="flex items-center justify-between gap-2 p-3" data-testid="supplier-card">
              <div>
                <p className="font-medium">{s.name} <span className="text-xs font-normal text-muted">{t(`maintenance.supplierKinds.${s.kind}`)}</span></p>
                <p className="text-xs text-muted">{[s.phone, s.address].filter(Boolean).join(' · ') || '-'}</p>
              </div>
              <EditButton permission="fleet.update" label={t('common.edit')} onClick={() => { setEdit(s) }} />
            </Card>
          ))}
        </div>
      )}
      {edit ? <SupplierDialog supplier={edit === 'new' ? null : edit} onClose={() => { setEdit(null) }} /> : null}
    </div>
  )
}
