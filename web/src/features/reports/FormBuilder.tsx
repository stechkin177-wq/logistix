import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Card } from '../../shared/ui/Card'
import { Checkbox } from '../../shared/ui/Checkbox'
import { Select } from '../../shared/ui/Select'
import { Spinner } from '../../shared/ui/Spinner'
import { TextField } from '../../shared/ui/TextField'
import { WriteButton } from '../../shared/ui/WriteButton'
import { ArrowDown, ArrowUp, Plus, Save, Trash2 } from '../../shared/ui/icons'
import { useReportForm, useSaveReportForm } from './hooks'
import type { FieldKind, ReportField } from './types'
import { IconButton } from '../../shared/ui/IconButton'

const KINDS: FieldKind[] = ['text', 'number', 'yesno', 'date', 'choice']

/** Конструктор формы отчёта: названия, типы, обязательность, варианты выбора, порядок. Системные поля можно только отключить. */
export function FormBuilder({ canWrite }: { canWrite: boolean }) {
  const { t } = useTranslation()
  const query = useReportForm()
  if (query.isPending) return <Spinner />
  if (query.isError) return <Banner kind="error">{errorMessage(query.error, t)}</Banner>
  return <Builder initial={query.data.fields} canWrite={canWrite} />
}

function Builder({ initial, canWrite }: { initial: ReportField[]; canWrite: boolean }) {
  const { t } = useTranslation()
  const save = useSaveReportForm()
  const [fields, setFields] = useState<ReportField[]>(initial)
  const [saved, setSaved] = useState(false)
  const set = (i: number, patch: Partial<ReportField>) => { setSaved(false); setFields(fields.map((f, j) => (j === i ? { ...f, ...patch } : f))) }
  const move = (i: number, d: number) => {
    const next = [...fields]
    const [item] = next.splice(i, 1)
    if (!item) return
    next.splice(i + d, 0, item)
    setSaved(false)
    setFields(next)
  }
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">{t('reports.form.hint')}</p>
      {save.isError ? <Banner kind="error">{errorMessage(save.error, t)}</Banner> : null}
      {saved ? <Banner kind="info">{t('reports.form.saved')}</Banner> : null}
      {fields.map((f, i) => (
        <Card key={f.code || `new-${String(i)}`} className="space-y-2 p-3" data-testid="form-field">
          <div className="grid gap-2 sm:grid-cols-3">
            <TextField label={t('reports.form.label')} value={f.label} disabled={!canWrite} onChange={(e) => { set(i, { label: e.target.value }) }} />
            <Select label={t('reports.form.kind')} value={f.kind} disabled={!canWrite || f.is_system === true} options={KINDS.map((k) => ({ value: k, label: t(`reports.form.kinds.${k}`) }))} onChange={(v) => { set(i, { kind: v as FieldKind }) }} />
            <div className="flex flex-wrap items-end gap-3 pb-1">
              <Checkbox label={t('reports.form.required')} checked={f.required} disabled={!canWrite} onChange={(e) => { set(i, { required: e.target.checked }) }} />
              <Checkbox label={t('reports.form.active')} checked={f.is_active !== false} disabled={!canWrite} onChange={(e) => { set(i, { is_active: e.target.checked }) }} />
            </div>
          </div>
          {f.kind === 'choice' ? <TextField label={t('reports.form.options')} hint={t('reports.form.optionsHint')} value={f.options.join(', ')} disabled={!canWrite} onChange={(e) => { set(i, { options: e.target.value.split(',').map((o) => o.trimStart()) }) }} /> : null}
          {canWrite ? (
            <div className="flex gap-2">
              <Button icon={ArrowUp} aria-label={t('reports.form.up')} disabled={i === 0} onClick={() => { move(i, -1) }} />
              <Button icon={ArrowDown} aria-label={t('reports.form.down')} disabled={i === fields.length - 1} onClick={() => { move(i, 1) }} />
              <IconButton icon={Trash2} tone="danger" label={t('common.delete')} onClick={() => { setSaved(false); setFields(fields.filter((_, j) => j !== i)) }} />
            </div>
          ) : null}
        </Card>
      ))}
      {canWrite ? (
        <div className="flex flex-wrap gap-2">
          <Button icon={Plus} aria-label={t('reports.form.add')} title={t('reports.form.add')} onClick={() => { setSaved(false); setFields([...fields, { code: '', label: '', kind: 'text', required: false, options: [], is_active: true }]) }} />
          <WriteButton variant="primary" icon={Save} aria-label={t('common.save')} title={t('common.save')} disabled={save.isPending} onClick={() => { save.mutate(fields.map((f) => ({ ...f, options: f.options.map((o) => o.trim()).filter(Boolean) })), { onSuccess: (r) => { setFields(r.fields); setSaved(true) } }) }} />
        </div>
      ) : null}
    </div>
  )
}
