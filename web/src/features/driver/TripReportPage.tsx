import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { Link, useParams, useSearchParams } from 'react-router'
import { useSession } from '../../shared/auth/useSession'
import { errorMessage } from '../../shared/api/errors'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Card } from '../../shared/ui/Card'
import { DateInput } from '../../shared/ui/DateInput'
import { Select } from '../../shared/ui/Select'
import { SelectBox } from '../../shared/ui/SelectBox'
import { Spinner } from '../../shared/ui/Spinner'
import { TextField } from '../../shared/ui/TextField'
import { ArrowLeft, Camera, Check, FileText, Plus, Trash2 } from '../../shared/ui/icons'
import { Badge } from '../../shared/ui/Badge'
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog'
import { PhotoDialog } from '../ocr/ImageViewer'
import { DOCUMENT_ACCEPT, prepareErrorKey, prepareUpload } from '../ocr/image'
import { getDriverReportImage } from './api'
import { useDriverReportTypes } from './hooks'
import { useFormat } from '../../shared/format/useFormat'
import { useOffline } from './offline/context'
import { discardQueuedReport, enqueueReport, enqueueReportPhoto, isOffline, queuedReport } from './offline/queue'
import { useDeleteReportDocument, useDriverReportForm, useSaveDriverReport, useUploadReportDocument } from '../reports/hooks'
import { saveDriverReport, type ReportDraft } from '../reports/api'
import { ReportView, StatusBadge } from '../reports/ReportView'
import type { DriverReportData, ReportDocument, ReportField, ReportLine, ReportValues, SheetHeader } from '../reports/types'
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

/** Строка отчёта. У строки с листа - причина сомнения, «было» (что прочитано) и кнопка «Верно». */
function LineEditor({ line, data, duplicate, compact, onExpand, onChange, onRemove }: {
  line: ReportLine; data: DriverReportData; duplicate?: boolean
  /** строка листа без сомнений - одной строкой; нажатие открывает форму */
  compact?: boolean; onExpand?: () => void
  onChange: (l: ReportLine) => void; onRemove: () => void
}) {
  const { t } = useTranslation()
  const { date } = useFormat()
  const fuel = line.kind === 'fuel'
  const set = (patch: Partial<ReportLine>) => { onChange({ ...line, ...patch }) }
  const sheet = line.source === 'sheet'
  const doubt = (line.flags ?? []).length > 0 && !line.confirmed
  const read = line.read_value?.amount
  const changed = sheet && read !== undefined && Number(read) !== Number(line.amount.replace(',', '.'))
  const title = line.note || (fuel ? t('reports.lines.fuel') : t('reports.lines.expense'))
  if (compact) {
    return (
      <Card className="flex items-center gap-2 px-3 py-2" data-testid="report-line" data-compact="true">
        <button type="button" className="group min-w-0 flex-1 cursor-pointer text-left" aria-label={t('reports.driver.editLine', { title })} onClick={onExpand}>
          <span className="block truncate text-sm font-medium group-hover:text-brand-700 group-hover:underline dark:group-hover:text-brand-300">{title}</span>
          <span className="block truncate text-xs text-muted">
            {[date(line.spent_on), fuel && line.liters ? t('reports.driver.litersShort', { value: line.liters }) : '', changed ? t('reports.driver.editedShort') : ''].filter(Boolean).join(' · ')}
          </span>
        </button>
        <span className="shrink-0 text-sm font-semibold tabular-nums">{line.amount} {line.currency}</span>
        <IconButton icon={Trash2} tone="danger" label={t('common.delete')} onClick={onRemove} />
      </Card>
    )
  }
  return (
    <Card className={`space-y-2 p-3 ${doubt ? 'border-amber-400 bg-amber-50 dark:border-amber-600 dark:bg-amber-950/40' : ''}`} data-testid="report-line" data-doubt={doubt ? 'true' : undefined}>
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-sm font-medium">{line.note || (fuel ? t('reports.lines.fuel') : t('reports.lines.expense'))}</span>
        <div className="flex shrink-0 items-center gap-1">
          {sheet ? <Badge tone="neutral">{t('reports.driver.fromSheet')}</Badge> : null}
          <IconButton icon={Trash2} tone="danger" label={t('common.delete')} onClick={onRemove} />
        </div>
      </div>
      {doubt ? <p className="text-xs text-amber-900 dark:text-amber-200">{t('reports.driver.doubt', { reasons: (line.flags ?? []).join('; ') })}</p> : null}
      <div className="grid gap-2 sm:grid-cols-2">
        {fuel ? null : <Select label={t('reports.lines.category')} value={line.category} placeholder="-" options={data.categories.filter((c) => c.code !== 'FUEL').map((c) => ({ value: c.code, label: c.name }))} onChange={(v) => { set({ category: v }) }} />}
        {fuel ? <TextField label={t('reports.lines.liters')} inputMode="decimal" value={line.liters ?? ''} onChange={(e) => { set({ liters: e.target.value.replace(/[^\d.,]/g, '') }) }} /> : null}
        <TextField label={t('reports.lines.amount')} inputMode="decimal" value={line.amount} onChange={(e) => { set({ amount: e.target.value.replace(/[^\d.,]/g, '') }) }} />
        <Select label={t('reports.lines.currency')} value={line.currency} options={data.currencies.map((c) => ({ value: c.code, label: c.code }))} onChange={(v) => { set({ currency: v }) }} />
        <DateInput label={t('reports.lines.date')} value={line.spent_on} onChange={(v) => { set({ spent_on: v }) }} />
        <TextField label={t('reports.lines.note')} value={line.note} onChange={(e) => { set({ note: e.target.value }) }} />
      </div>
      {changed ? <p className="text-xs text-muted">{t('reports.driver.wasRead', { value: read })}</p> : null}
      {duplicate ? <p className="text-xs text-amber-900 dark:text-amber-200" data-testid="line-duplicate">{t('reports.driver.duplicate')}</p> : null}
      {doubt ? <Button icon={Check} className="w-full" onClick={() => { set({ confirmed: true }) }}>{t('reports.driver.confirm')}</Button> : null}
    </Card>
  )
}

/** Шапка листа: что прочитано (одометр, топливо, моточасы, деньги) - для сверки глазами. */
function HeaderSummary({ header }: { header: SheetHeader }) {
  const { t } = useTranslation()
  const money = (m?: Record<string, number | string>) => (m ? Object.entries(m).map(([c, v]) => `${String(v)} ${c}`).join(', ') : '')
  const rows: [string, string][] = [
    [t('reports.driver.header.startKm'), String(header.start_odometer_km ?? '')],
    [t('reports.driver.header.endKm'), String(header.end_odometer_km ?? '')],
    [t('reports.driver.header.fuelTractor'), String(header.remaining_fuel_tractor_l ?? '')],
    [t('reports.driver.header.fuelReefer'), String(header.remaining_fuel_reefer_l ?? '')],
    [t('reports.driver.header.hours'), String(header.reefer_engine_hours ?? '')],
    [t('reports.driver.header.cashReceived'), money(header.cash_received)],
    [t('reports.driver.header.cashRemaining'), money(header.cash_remaining)],
  ]
  const shown = rows.filter(([, v]) => v !== '')
  if (shown.length === 0) return null
  return (
    <Card className="p-3" data-testid="sheet-header">
      <h3 className="mb-1 text-sm font-semibold">{t('reports.driver.header.title')}</h3>
      <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-sm">
        {shown.map(([k, v]) => <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd className="text-right font-medium">{v}</dd></div>)}
      </dl>
    </Card>
  )
}

/** Шаг с фото: снять или выбрать файл, список отправленных (нажатие - просмотр, корзина - убрать). */
function PhotoStep({ step, title, types, tripId, docs, beforeUpload, onOffline }: {
  step: number; title: string; types: { code: string; name: string; handler: string }[]; tripId: number; docs: ReportDocument[]
  /** перед фото - сохранить несохранённое; без связи - отложить его в очередь вслед за фото */
  beforeUpload: () => Promise<void>; onOffline: () => Promise<void>
}) {
  const { t } = useTranslation()
  const { session } = useSession()
  const offline = useOffline()
  const input = useRef<HTMLInputElement>(null)
  const upload = useUploadReportDocument(tripId)
  const remove = useDeleteReportDocument(tripId)
  const [error, setError] = useState<string>()
  const [queued, setQueued] = useState(false)
  // по умолчанию добавляется отчётный лист; остальное (чеки, CMR…) - подтверждения «к сведению»
  const [chosen, setChosen] = useState('')
  const selected = types.find((x) => x.code === chosen) ?? types.find((x) => x.handler === 'sheet') ?? types[0]
  const docType = selected?.code ?? ''
  const hint = selected?.handler === 'sheet' ? t('driver.report.sheetHint') : t('reports.driver.receiptsHint')
  const [viewing, setViewing] = useState<ReportDocument | null>(null)
  const [removing, setRemoving] = useState<ReportDocument | null>(null)
  const onFile = async (file: File | undefined) => {
    if (!file) return
    setError(undefined)
    setQueued(false)
    let shrunk: { blob: Blob; name: string } | undefined
    try {
      shrunk = await prepareUpload(file)
      await beforeUpload()
      await upload.mutateAsync({ file: shrunk.blob, name: shrunk.name, docType })
    } catch (e) {
      if (shrunk && isOffline(e) && session) {
        // фото первым: черновик за ним не сотрёт строки листа (сервер знает, какие листы видел водитель)
        await enqueueReportPhoto(session.user.id, tripId, shrunk.blob, shrunk.name, docType)
        await onOffline()
        await offline.refresh()
        setQueued(true)
      } else {
        const key = prepareErrorKey(e)
        setError(key ? t(key) : errorMessage(e, t))
      }
    } finally {
      if (input.current) input.current.value = ''
    }
  }
  return (
    <section className="space-y-2" aria-label={title}>
      <h2 className="text-sm font-semibold">{t('reports.driver.step', { n: step, title })}</h2>
      {docs.map((d) => (
        <Card key={d.id} className="flex items-center gap-2 px-3 py-2" data-testid="report-doc">
          <button type="button" className="group flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left" disabled={!d.has_file} onClick={() => { setViewing(d) }}>
            <FileText className="size-5 shrink-0 text-muted" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium group-hover:text-brand-700 group-hover:underline dark:group-hover:text-brand-300">{d.doc_type_name}</span>
              <span className="block truncate text-xs text-muted">
                {d.status === 'failed' ? d.error : d.flags_count > 0 ? t('reports.driver.docDoubts', { count: d.flags_count }) : t('reports.driver.docRead')}
              </span>
            </span>
          </button>
          <IconButton icon={Trash2} tone="danger" label={t('reports.driver.removePhoto')} disabled={remove.isPending} onClick={() => { setRemoving(d) }} />
        </Card>
      ))}
      <input ref={input} type="file" accept={DOCUMENT_ACCEPT} className="sr-only" data-testid={`report-file-${String(step)}`} aria-label={title} onChange={(e) => { void onFile(e.target.files?.[0]) }} />
      {types.length > 1 ? (
        <label className="block space-y-1 text-xs text-muted">
          <span>{t('reports.driver.docKind')}</span>
          <SelectBox>
            <select aria-label={t('reports.driver.docKind')} value={docType} disabled={upload.isPending} onChange={(e) => { setChosen(e.target.value) }}
              className="h-11 w-full appearance-none rounded-control border border-line bg-surface pl-3 pr-9 text-sm text-ink">
              {types.map((x) => <option key={x.code} value={x.code}>{x.name}</option>)}
            </select>
          </SelectBox>
        </label>
      ) : null}
      <Button variant={docs.length === 0 ? 'primary' : 'secondary'} icon={Camera} className="w-full" disabled={upload.isPending || docType === ''} onClick={() => { input.current?.click() }}>
        {upload.isPending ? t('driver.report.reading') : t('reports.driver.add')}
      </Button>
      <p className="text-xs text-muted">{hint}</p>
      {queued ? <Banner kind="info">{t('driver.offline.photoQueued')}</Banner> : null}
      {error ? <Banner kind="error">{error}</Banner> : null}
      {viewing ? <PhotoDialog title={viewing.doc_type_name} name={`${viewing.doc_type_name}.jpg`} queryKey={['driver', 'report-image', viewing.id]} load={() => getDriverReportImage(viewing.id)} onClose={() => { setViewing(null) }} /> : null}
      <ConfirmDialog
        open={removing !== null}
        danger
        busy={remove.isPending}
        title={t('reports.driver.removeTitle')}
        message={t('reports.driver.removeMessage')}
        confirmLabel={t('reports.driver.removePhoto')}
        error={remove.isError ? errorMessage(remove.error, t) : undefined}
        onCancel={() => { setRemoving(null); remove.reset() }}
        onConfirm={() => {
          if (!removing) return
          void beforeUpload()
            .then(() => { remove.mutate(removing.id, { onSuccess: () => { setRemoving(null) } }) })
            .catch((e: unknown) => { setError(errorMessage(e, t)); setRemoving(null) })
        }}
      />
    </section>
  )
}

const withConfirmed = (lines: ReportLine[]): ReportLine[] => lines.map((l) => ({ ...l, confirmed: l.confirmed ?? l.driver_confirmed ?? false }))

/** Строки с сервера (после фото, удаления фото, отправки очереди) вливаются в форму: правки
 * водителя в известных строках сохраняются, новые строки листа добавляются, удалённые уходят. */
export function mergeLines(local: ReportLine[], server: ReportLine[]): ReportLine[] {
  const ids = new Set(server.map((l) => l.id))
  const kept = local.filter((l) => l.id === undefined || ids.has(l.id))
  const known = new Set(kept.map((l) => l.id))
  return [...kept, ...withConfirmed(server.filter((l) => !known.has(l.id)))]
}

const sameMoney = (a: ReportLine, b: ReportLine) =>
  a.spent_on === b.spent_on && a.currency === b.currency && Number(a.amount.replace(',', '.')) === Number(b.amount.replace(',', '.'))

function Editor({ tripId, data, queued }: { tripId: number; data: DriverReportData; queued?: { draft: ReportDraft; submit: boolean } }) {
  const { t } = useTranslation()
  const { session } = useSession()
  const offline = useOffline()
  const types = useDriverReportTypes()
  const report = data.report
  const docIds = (report.documents ?? []).map((d) => d.id)
  // сохранённое на телефоне новее серверного: оно и показывается
  const [values, setValues] = useState<ReportValues>(queued?.draft.values ?? report.values ?? {})
  const [lines, setLines] = useState<ReportLine[]>(() => queued ? mergeLines(withConfirmed(queued.draft.lines), report.lines ?? []) : withConfirmed(report.lines ?? []))
  const [knownDocs, setKnownDocs] = useState<number[]>(docIds)
  const [baseline, setBaseline] = useState(() => JSON.stringify({ values: report.values ?? {}, lines: withConfirmed(report.lines ?? []) }))
  // сервер изменил отчёт (фото прочитано, фото убрано, ушла очередь): форма не пересоздаётся,
  // набранное остаётся, новые строки листа вливаются
  const [open, setOpen] = useState<Set<number>>(new Set())
  const [seen, setSeen] = useState(report.updated_at)
  if (report.updated_at !== seen) {
    setSeen(report.updated_at)
    const clean = JSON.stringify({ values, lines }) === baseline
    if (clean) {
      setValues(report.values ?? {})
      setLines(withConfirmed(report.lines ?? []))
    } else {
      setLines(mergeLines(lines, report.lines ?? []))
    }
    setKnownDocs(docIds)
    setBaseline(JSON.stringify({ values: report.values ?? {}, lines: withConfirmed(report.lines ?? []) }))
  }
  const mine = offline.items.find((i) => i.kind === 'report' && i.tripId === tripId && !i.error)
  const waiting = mine !== undefined
  const submitQueued = mine?.kind === 'report' && mine.submit
  const save = useSaveDriverReport(tripId, false)
  const submit = useSaveDriverReport(tripId, true)
  const busy = save.isPending || submit.isPending
  const defaultCurrency = data.currencies[0]?.code ?? ''
  const typeList = types.data?.results ?? []
  const sheetType = typeList.find((x) => x.handler === 'sheet')
  const docs = report.documents ?? []
  const addLine = (kind: ReportLine['kind']) => {
    setLines([...lines, { kind, category: kind === 'fuel' ? 'FUEL' : '', amount: '', currency: defaultCurrency, liters: kind === 'fuel' ? '' : null, spent_on: today(), note: '', source: 'manual' }])
  }
  const missing = data.fields.some((f) => f.required && (values[f.code] === undefined || values[f.code] === ''))
  const body: ReportDraft = { values, lines, known_docs: knownDocs }
  const dirty = JSON.stringify({ values, lines }) !== baseline
  const rawError = save.isError ? save.error : submit.isError ? submit.error : null
  const error = rawError && !isOffline(rawError) ? rawError : null
  const forgetQueued = async () => { if (session) { await discardQueuedReport(session.user.id, tripId); await offline.refresh() } }
  // перед фото несохранённые правки уходят на сервер напрямую (без пересоздания формы)
  const beforeUpload = async () => {
    if (!dirty) return
    await saveDriverReport(tripId, body)
    setBaseline(JSON.stringify({ values, lines }))
    await forgetQueued()
  }
  const enqueueDraft = async () => {
    if (dirty && session) await enqueueReport(session.user.id, tripId, report.trip_number, body, false)
  }
  // нет связи: состояние формы сохраняется на телефоне, очередь отправит его сама
  const run = (send: boolean) => {
    const mutation = send ? submit : save
    mutation.mutate(body, {
      onSuccess: () => { setBaseline(JSON.stringify({ values, lines })); void forgetQueued() },
      onError: (e) => {
        if (!isOffline(e) || !session) return
        void enqueueReport(session.user.id, tripId, report.trip_number, body, send).then(() => offline.refresh())
      },
    })
  }
  const sheetLines = lines.filter((l) => l.source === 'sheet')
  const isDuplicate = (l: ReportLine) => l.source !== 'sheet' && l.amount !== '' && sheetLines.some((s) => sameMoney(s, l))
  const doubts = lines.filter((l) => (l.flags ?? []).length > 0 && !l.confirmed)
  const setLine = (line: ReportLine, next: ReportLine) => { setLines(lines.map((x) => (x === line ? next : x))) }
  const dropLine = (line: ReportLine) => { setLines(lines.filter((x) => x !== line)) }
  const compact = (l: ReportLine) => l.source === 'sheet' && l.id !== undefined && !open.has(l.id) && !((l.flags ?? []).length > 0 && !l.confirmed)
  const renderLine = (l: ReportLine, i: number) => (
    <LineEditor
      key={l.id ?? `new-${String(i)}`} line={l} data={data} duplicate={isDuplicate(l)}
      compact={compact(l)} onExpand={() => { if (l.id !== undefined) setOpen(new Set([...open, l.id])) }}
      onChange={(nl) => { setLine(l, nl) }} onRemove={() => { dropLine(l) }}
    />
  )
  return (
    <div className="space-y-4">
      {report.status === 'rejected' && report.review_note ? <Banner kind="error">{t('reports.driver.returned', { note: report.review_note })}</Banner> : null}
      {error ? <Banner kind="error">{errorMessage(error, t)}</Banner> : null}
      {waiting ? <Banner kind="info">{t(submitQueued ? 'reports.driver.queuedSubmit' : 'reports.driver.queuedDraft')}</Banner> : null}
      {typeList.length > 0 ? (
        <PhotoStep step={1} title={t('reports.driver.docsStep')} types={typeList} tripId={tripId} docs={docs} beforeUpload={beforeUpload} onOffline={enqueueDraft} />
      ) : null}
      <section className="space-y-2" aria-label={t('reports.driver.checkStep')}>
        <h2 className="text-sm font-semibold">{t('reports.driver.step', { n: (typeList.length > 0 ? 1 : 0) + 1, title: t('reports.driver.checkStep') })}</h2>
        {doubts.length > 0 ? (
          <div className="space-y-2" data-testid="report-doubts">
            <p className="text-sm font-medium text-amber-900 dark:text-amber-200">{t('reports.driver.doubtsTitle', { count: doubts.length })}</p>
            {doubts.map((l) => renderLine(l, lines.indexOf(l)))}
          </div>
        ) : null}
        <HeaderSummary header={report.sheet_header ?? {}} />
        {lines.filter((l) => !doubts.includes(l)).map((l) => renderLine(l, lines.indexOf(l)))}
        {lines.length === 0 ? <p className="text-sm text-muted">{sheetType ? t('reports.driver.noLinesSheet') : t('reports.driver.noLines')}</p> : null}
        <details className="rounded-card border border-line bg-surface p-3" open={!sheetType}>
          <summary className="cursor-pointer text-sm font-medium">{t('reports.driver.addManual')}</summary>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button icon={Plus} onClick={() => { addLine('expense') }}>{t('reports.lines.addExpense')}</Button>
            <Button icon={Plus} onClick={() => { addLine('fuel') }}>{t('reports.lines.addFuel')}</Button>
          </div>
        </details>
        <div className="grid gap-2">
          {data.fields.map((f) => <FieldInput key={f.code} field={f} value={values[f.code]} onChange={(v) => { setValues({ ...values, [f.code]: v }) }} />)}
        </div>
      </section>
      <div className="grid gap-2">
        <Button disabled={busy || submitQueued || !dirty} onClick={() => { run(false) }}>{save.isPending ? t('common.saving') : t('reports.driver.saveDraft')}</Button>
        <Button variant="primary" disabled={busy || missing || submitQueued} onClick={() => { run(true) }}>{submit.isPending ? t('common.saving') : t('reports.driver.submit')}</Button>
        {missing ? <p className="text-xs text-muted">{t('reports.driver.requiredHint')}</p> : null}
        {doubts.length > 0 ? <p className="text-xs text-muted">{t('reports.driver.doubtsHint')}</p> : null}
      </div>
    </div>
  )
}

/** Отчёт по рейсу: фото отчётного листа и чеков, проверка прочитанного, вопросы формы, сдача.
 * Пока не принят офисом, водитель может править и подать снова. */
export function TripReportPage() {
  const { t } = useTranslation()
  const tripId = Number(useParams().id)
  const [params] = useSearchParams()
  const query = useDriverReportForm(tripId)
  const { session } = useSession()
  const userId = session?.user.id ?? 0
  const local = useQuery({ queryKey: ['driver', 'queued-report', userId, tripId], queryFn: () => queuedReport(userId, tripId), gcTime: 0, staleTime: 0 })
  const justDone = params.get('done') === '1'
  return (
    <div className="space-y-3">
      <Link to={`/driver/trips/${String(tripId)}`} className="inline-flex items-center gap-1 text-sm text-brand-700 dark:text-brand-300"><ArrowLeft className="size-4" aria-hidden="true" />{t('reports.driver.back')}</Link>
      {query.isPending || local.isPending ? <Spinner /> : query.isError ? <Banner kind="error">{errorMessage(query.error, t)}</Banner> : (
        <>
          <div className="flex items-start justify-between gap-2">
            <h1 className="text-lg font-semibold">{t('reports.driver.title', { number: query.data.report.trip_number })}</h1>
            <StatusBadge status={query.data.report.status} />
          </div>
          {justDone && (query.data.report.status === 'draft' || query.data.report.status === 'rejected') ? (
            <Banner kind="info">
              {t('reports.driver.justDone')}{' '}
              <Link to="/driver" className="font-medium underline">{t('reports.driver.later')}</Link>
            </Banner>
          ) : null}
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
