import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { Link, useParams } from 'react-router'
import { useSession } from '../../shared/auth/useSession'
import { errorMessage } from '../../shared/api/errors'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Card } from '../../shared/ui/Card'
import { DateInput } from '../../shared/ui/DateInput'
import { Select } from '../../shared/ui/Select'
import { Spinner } from '../../shared/ui/Spinner'
import { TextField } from '../../shared/ui/TextField'
import { ArrowLeft, Plus, Trash2 } from '../../shared/ui/icons'
import { useOffline } from './offline/context'
import { enqueueReport, isOffline, queuedReport } from './offline/queue'
import { useDriverReportForm, useSaveDriverReport } from '../reports/hooks'
import { ReportView, StatusBadge } from '../reports/ReportView'
import type { DriverReportData, ReportField, ReportLine, ReportValues } from '../reports/types'
import { IconButton } from '../../shared/ui/IconButton'

const today = () => new Date().toISOString().slice(0, 10)

function FieldInput({ field, value, onChange }: { field: ReportField; value: string | boolean | undefined; onChange: (v: string | boolean) => void }) {
  const { t } = useTranslation()
  if (field.kind === 'yesno') {
    return (
      <Select label={field.label} required={field.required} value={value === undefined ? '' : value === true ? 'yes' : 'no'} placeholder="-"
        options={[{ value: 'yes', label: t('common.yes') }, { value: 'no', label: t('common.no') }]} onChange={(v) => { onChange(v === 'yes') }} />
    )
  }
  if (field.kind === 'choice') {
    return <Select label={field.label} required={field.required} value={typeof value === 'string' ? value : ''} placeholder="-" options={field.options.map((o) => ({ value: o, label: o }))} onChange={onChange} />
  }
  if (field.kind === 'date') return <DateInput label={field.label} required={field.required} value={typeof value === 'string' ? value : ''} onChange={onChange} />
  return (
    <TextField label={field.label} required={field.required} inputMode={field.kind === 'number' ? 'decimal' : undefined}
      value={typeof value === 'string' ? value : ''} onChange={(e) => { onChange(field.kind === 'number' ? e.target.value.replace(/[^\d.,]/g, '') : e.target.value) }} />
  )
}

function LineEditor({ line, data, onChange, onRemove }: { line: ReportLine; data: DriverReportData; onChange: (l: ReportLine) => void; onRemove: () => void }) {
  const { t } = useTranslation()
  const fuel = line.kind === 'fuel'
  const set = (patch: Partial<ReportLine>) => { onChange({ ...line, ...patch }) }
  return (
    <Card className="space-y-2 p-3" data-testid="report-line">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">{fuel ? t('reports.lines.fuel') : t('reports.lines.expense')}</span>
        <IconButton icon={Trash2} tone="danger" label={t('common.delete')} onClick={onRemove} />
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {fuel ? null : <Select label={t('reports.lines.category')} value={line.category} placeholder="-" options={data.categories.filter((c) => c.code !== 'FUEL').map((c) => ({ value: c.code, label: c.name }))} onChange={(v) => { set({ category: v }) }} />}
        {fuel ? <TextField label={t('reports.lines.liters')} inputMode="decimal" value={line.liters ?? ''} onChange={(e) => { set({ liters: e.target.value.replace(/[^\d.,]/g, '') }) }} /> : null}
        <TextField label={t('reports.lines.amount')} inputMode="decimal" value={line.amount} onChange={(e) => { set({ amount: e.target.value.replace(/[^\d.,]/g, '') }) }} />
        <Select label={t('reports.lines.currency')} value={line.currency} options={data.currencies.map((c) => ({ value: c.code, label: c.code }))} onChange={(v) => { set({ currency: v }) }} />
        <DateInput label={t('reports.lines.date')} value={line.spent_on} onChange={(v) => { set({ spent_on: v }) }} />
        <TextField label={t('reports.lines.note')} value={line.note} onChange={(e) => { set({ note: e.target.value }) }} />
      </div>
    </Card>
  )
}

function Editor({ tripId, data, queued }: { tripId: number; data: DriverReportData; queued?: { draft: { values: ReportValues; lines: ReportLine[] }; submit: boolean } }) {
  const { t } = useTranslation()
  const { session } = useSession()
  const offline = useOffline()
  const report = data.report
  // сохранённое на телефоне новее серверного: оно и показывается
  const [values, setValues] = useState<ReportValues>(queued?.draft.values ?? report.values ?? {})
  const [lines, setLines] = useState<ReportLine[]>(queued?.draft.lines ?? report.lines ?? [])
  const [saved, setSaved] = useState(false)
  const mine = offline.items.find((i) => i.kind === 'report' && i.tripId === tripId && !i.error)
  const waiting = mine !== undefined
  const submitQueued = mine?.kind === 'report' && mine.submit
  const save = useSaveDriverReport(tripId, false)
  const submit = useSaveDriverReport(tripId, true)
  const busy = save.isPending || submit.isPending
  const defaultCurrency = data.currencies[0]?.code ?? ''
  const addLine = (kind: ReportLine['kind']) => {
    setLines([...lines, { kind, category: kind === 'fuel' ? 'FUEL' : '', amount: '', currency: defaultCurrency, liters: kind === 'fuel' ? '' : null, spent_on: today(), note: '' }])
  }
  const missing = data.fields.some((f) => f.required && (values[f.code] === undefined || values[f.code] === ''))
  const body = { values, lines }
  const rawError = save.isError ? save.error : submit.isError ? submit.error : null
  const error = rawError && !isOffline(rawError) ? rawError : null
  // нет связи: состояние формы сохраняется на телефоне, очередь отправит его сама
  const run = (send: boolean) => {
    setSaved(false)
    const mutation = send ? submit : save
    mutation.mutate(body, {
      onSuccess: () => { setSaved(!send) },
      onError: (e) => {
        if (!isOffline(e) || !session) return
        void enqueueReport(session.user.id, tripId, report.trip_number, body, send).then(() => offline.refresh())
      },
    })
  }
  return (
    <div className="space-y-3">
      {report.status === 'rejected' && report.review_note ? <Banner kind="error">{t('reports.driver.returned', { note: report.review_note })}</Banner> : null}
      {error ? <Banner kind="error">{errorMessage(error, t)}</Banner> : null}
      {waiting ? <Banner kind="info">{t(submitQueued ? 'reports.driver.queuedSubmit' : 'reports.driver.queuedDraft')}</Banner> : null}
      {saved && !error ? <Banner kind="info">{t('reports.driver.saved')}</Banner> : null}
      <div className="grid gap-2">
        {data.fields.map((f) => <FieldInput key={f.code} field={f} value={values[f.code]} onChange={(v) => { setValues({ ...values, [f.code]: v }) }} />)}
      </div>
      <section className="space-y-2">
        <h2 className="text-sm font-semibold">{t('reports.lines.title')}</h2>
        {lines.map((l, i) => (
          <LineEditor key={i} line={l} data={data} onChange={(nl) => { setLines(lines.map((x, j) => (j === i ? nl : x))) }} onRemove={() => { setLines(lines.filter((_, j) => j !== i)) }} />
        ))}
        <div className="flex flex-wrap gap-2">
          <Button icon={Plus} onClick={() => { addLine('expense') }}>{t('reports.lines.addExpense')}</Button>
          <Button icon={Plus} onClick={() => { addLine('fuel') }}>{t('reports.lines.addFuel')}</Button>
        </div>
      </section>
      <div className="grid gap-2">
        <Button disabled={busy || submitQueued} onClick={() => { run(false) }}>{save.isPending ? t('common.saving') : t('reports.driver.saveDraft')}</Button>
        <Button variant="primary" className="h-14! text-base!" disabled={busy || missing || submitQueued} onClick={() => { run(true) }}>{submit.isPending ? t('common.saving') : t('reports.driver.submit')}</Button>
        {missing ? <p className="text-xs text-muted">{t('reports.driver.requiredHint')}</p> : null}
      </div>
    </div>
  )
}

/** Отчёт по рейсу: форма настраивается заказчиком; пока не принят офисом, водитель может править и подать снова. */
export function TripReportPage() {
  const { t } = useTranslation()
  const tripId = Number(useParams().id)
  const query = useDriverReportForm(tripId)
  const { session } = useSession()
  const userId = session?.user.id ?? 0
  const local = useQuery({ queryKey: ['driver', 'queued-report', userId, tripId], queryFn: () => queuedReport(userId, tripId), gcTime: 0, staleTime: 0 })
  return (
    <div className="space-y-3">
      <Link to={`/driver/trips/${String(tripId)}`} className="inline-flex items-center gap-1 text-sm text-brand-700 dark:text-brand-300"><ArrowLeft className="size-4" aria-hidden="true" />{t('reports.driver.back')}</Link>
      {query.isPending || local.isPending ? <Spinner /> : query.isError ? <Banner kind="error">{errorMessage(query.error, t)}</Banner> : (
        <>
          <div className="flex items-start justify-between gap-2">
            <h1 className="text-lg font-semibold">{t('reports.driver.title', { number: query.data.report.trip_number })}</h1>
            <StatusBadge status={query.data.report.status} />
          </div>
          {query.data.report.status === 'submitted' || query.data.report.status === 'accepted'
            ? (
              <>
                <Banner kind="info">{t(query.data.report.status === 'accepted' ? 'reports.driver.accepted' : 'reports.driver.waiting')}</Banner>
                <ReportView report={query.data.report} />
              </>
            )
            : <Editor tripId={tripId} data={query.data} queued={local.data} />}
        </>
      )}
    </div>
  )
}
