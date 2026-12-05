import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../../shared/api/errors'
import { selectableValues, useHandbookValues } from '../../../shared/handbooks/useHandbook'
import { Banner } from '../../../shared/ui/Banner'
import { Button } from '../../../shared/ui/Button'
import { Select } from '../../../shared/ui/Select'
import { Spinner } from '../../../shared/ui/Spinner'
import { TextField } from '../../../shared/ui/TextField'
import { WriteButton } from '../../../shared/ui/WriteButton'
import { Plus, Trash2 } from '../../../shared/ui/icons'
import { useBoxes, useSaveBoxes } from '../hooks'
import type { BoxRow } from '../types'

interface RowForm {
  key: number
  id?: number
  weight_kg: string
  package_type: string
  quantity: string
  ldm: string
  volume_m3: string
  length_cm: string
  width_cm: string
  height_cm: string
}

let counter = 0
const emptyRow = (): RowForm => ({ key: (counter += 1), weight_kg: '', package_type: '', quantity: '1', ldm: '', volume_m3: '', length_cm: '', width_cm: '', height_cm: '' })
const fromApi = (b: BoxRow): RowForm => ({
  key: (counter += 1),
  id: b.id,
  weight_kg: b.weight_kg ?? '',
  package_type: b.package_type === null ? '' : String(b.package_type),
  quantity: String(b.quantity),
  ldm: b.ldm ?? '',
  volume_m3: b.volume_m3 ?? '',
  length_cm: b.length_cm ?? '',
  width_cm: b.width_cm ?? '',
  height_cm: b.height_cm ?? '',
})

const num = (v: string) => (v.trim() === '' ? 0 : Number(v.replace(',', '.')))
const NUMBER = /^\d{1,10}([.,]\d{1,3})?$/

/** Итог: места, вес и объём (значение строки x количество); считает и сервер, здесь - для живого показа. */
export function boxTotals(rows: Pick<RowForm, 'weight_kg' | 'quantity' | 'volume_m3'>[]) {
  let places = 0
  let weight = 0
  let volume = 0
  for (const r of rows) {
    const q = Math.max(1, Math.trunc(num(r.quantity)) || 1)
    places += q
    weight += num(r.weight_kg) * q
    volume += num(r.volume_m3) * q
  }
  return { places, weight: Math.round(weight * 100) / 100, volume: Math.round(volume * 1000) / 1000 }
}

function Editor({ id, initial }: { id: number; initial: BoxRow[] }) {
  const { t } = useTranslation()
  const packaging = useHandbookValues('packaging')
  const save = useSaveBoxes(id)
  const [rows, setRows] = useState<RowForm[]>(() => initial.map(fromApi))
  const [errors, setErrors] = useState<Record<number, string>>({})
  const totals = boxTotals(rows)
  const patch = (key: number, change: Partial<RowForm>) => { setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...change } : r))) }

  const submit = () => {
    const found: Record<number, string> = {}
    for (const r of rows) {
      const q = r.quantity.trim()
      if (!/^\d{1,6}$/.test(q) || Number(q) < 1) found[r.key] = t('consignments.boxQuantityInvalid')
      else if ([r.weight_kg, r.ldm, r.volume_m3, r.length_cm, r.width_cm, r.height_cm].some((v) => v.trim() !== '' && !NUMBER.test(v.trim()))) found[r.key] = t('errors.invalidNumber')
    }
    setErrors(found)
    if (Object.keys(found).length > 0) return
    const orNull = (v: string) => (v.trim() === '' ? null : v.trim().replace(',', '.'))
    save.mutate(
      rows.map((r) => ({
        ...(r.id === undefined ? {} : { id: r.id }),
        weight_kg: orNull(r.weight_kg),
        package_type: r.package_type ? Number(r.package_type) : null,
        quantity: Number(r.quantity),
        ldm: orNull(r.ldm),
        volume_m3: orNull(r.volume_m3),
        length_cm: orNull(r.length_cm),
        width_cm: orNull(r.width_cm),
        height_cm: orNull(r.height_cm),
      })),
      { onSuccess: (data) => { setRows(data.boxes.map(fromApi)) } },
    )
  }

  const field = (r: RowForm, key: keyof RowForm, label: string) => (
    <TextField label={label} inputMode="decimal" value={String(r[key] ?? '')} onChange={(e) => { patch(r.key, { [key]: e.target.value }) }} />
  )

  return (
    <div className="space-y-3">
      {save.isError ? <Banner kind="error">{errorMessage(save.error, t)}</Banner> : null}
      {rows.length === 0 ? <p className="text-sm text-muted">{t('consignments.boxesEmpty')}</p> : null}
      <ul className="space-y-2">
        {rows.map((r, index) => (
          <li key={r.key} className="rounded-card border border-line bg-surface p-3 shadow-card">
            <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
              {field(r, 'weight_kg', t('consignments.boxWeight'))}
              <Select label={t('consignments.boxPackage')} value={r.package_type} placeholder={t('common.none')} options={selectableValues(packaging.all, r.package_type ? Number(r.package_type) : null).map((v) => ({ value: String(v.id), label: v.name }))} onChange={(v) => { patch(r.key, { package_type: v }) }} />
              <TextField label={t('consignments.boxQuantity')} inputMode="numeric" value={r.quantity} error={errors[r.key]} onChange={(e) => { patch(r.key, { quantity: e.target.value }) }} />
              {field(r, 'ldm', t('consignments.boxLdm'))}
              {field(r, 'volume_m3', t('consignments.boxVolume'))}
              {field(r, 'length_cm', t('consignments.boxLength'))}
              {field(r, 'width_cm', t('consignments.boxWidth'))}
              {field(r, 'height_cm', t('consignments.boxHeight'))}
              <div className="flex items-end">
                <Button variant="dangerGhost" icon={Trash2} aria-label={t('consignments.boxRemove', { n: index + 1 })} onClick={() => { setRows((prev) => prev.filter((x) => x.key !== r.key)) }}>
                  {t('common.remove')}
                </Button>
              </div>
            </div>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button icon={Plus} onClick={() => { setRows((prev) => [...prev, emptyRow()]) }}>{t('consignments.boxAdd')}</Button>
        <p className="text-sm font-medium tabular-nums" aria-live="polite">
          {t('consignments.boxesTotal', { places: totals.places, weight: totals.weight, volume: totals.volume })}
        </p>
        <WriteButton variant="primary" permission="consignments.update" disabled={save.isPending} onClick={submit}>
          {save.isPending ? t('common.saving') : t('common.save')}
        </WriteButton>
      </div>
    </div>
  )
}

/** Вкладка «Параметры груза»: строки (вес, упаковка, количество, LDM, объём, габариты) и итог. */
export function BoxesEditor({ consignmentId }: { consignmentId: number }) {
  const { t } = useTranslation()
  const query = useBoxes(consignmentId)
  if (query.isError) return <Banner kind="error">{errorMessage(query.error, t)}</Banner>
  if (!query.data) return <Spinner label={t('common.loading')} />
  return <Editor id={consignmentId} initial={query.data.boxes} />
}
