import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import { errorMessage } from '../../shared/api/errors'
import { useSession } from '../../shared/auth/useSession'
import { useFormat } from '../../shared/format/useFormat'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Dialog } from '../../shared/ui/Dialog'
import { EmptyState } from '../../shared/ui/EmptyState'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Spinner } from '../../shared/ui/Spinner'
import { Tabs } from '../../shared/ui/Tabs'
import { TextArea } from '../../shared/ui/TextField'
import { WriteButton } from '../../shared/ui/WriteButton'
import { Banknote, Check, ClipboardList, Undo2 } from '../../shared/ui/icons'
import { OcrDocsTab } from '../ocr/OcrPage'
import { FormBuilder } from './FormBuilder'
import { AdvanceDialog } from './AdvanceDialog'
import { ReportRules } from './ReportRules'
import { QuickTabs } from '../../shared/ui/QuickTabs'
import { useReport, useReports, useReview, useToExpenses } from './hooks'
import { ReportView, StatusBadge, totalsText } from './ReportView'
import type { Report, ReportDocument, ReportStatus } from './types'
import { Badge } from '../../shared/ui/Badge'
import { RemoteImage } from '../ocr/ImageViewer'
import { getOcrImage } from '../ocr/api'

const STATUSES: ReportStatus[] = ['submitted', 'accepted', 'rejected']

/** Сводка автосверок: сначала то, что нужно проверить, затем к сведению. */
function ChecksSummary({ report }: { report: Report }) {
  const { t } = useTranslation()
  const checks = report.checks ?? []
  if (report.status === 'draft') return null
  if (checks.length === 0) return <Banner kind="info">{t('reports.office.noChecks')}</Banner>
  const warn = checks.filter((c) => c.level === 'warning')
  const info = checks.filter((c) => c.level !== 'warning')
  return (
    <div className="space-y-2" data-testid="report-checks">
      {warn.length > 0 ? (
        <Banner kind="warning">
          <p className="font-medium">{t('reports.office.warnings', { count: warn.length })}</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">{warn.map((c, i) => <li key={`${c.code}-${String(i)}`}>{c.message}</li>)}</ul>
        </Banner>
      ) : null}
      {info.length > 0 ? (
        <details className="rounded-card border border-line p-2 text-sm">
          <summary className="cursor-pointer font-medium">{t('reports.office.notes', { count: info.length })}</summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted">{info.map((c, i) => <li key={`${c.code}-${String(i)}`}>{c.message}</li>)}</ul>
        </details>
      ) : null}
    </div>
  )
}

/** Фото листа и чеков: вкладки по документам, просмотр с увеличением. */
function ReportPhotos({ docs }: { docs: ReportDocument[] }) {
  const { t } = useTranslation()
  const withFile = docs.filter((d) => d.has_file)
  const [active, setActive] = useState<number | null>(null)
  const current = withFile.find((d) => d.id === active) ?? withFile[0]
  if (!current) return <p className="text-sm text-muted">{t('reports.office.noPhotos')}</p>
  return (
    // на телефоне фото - после замечаний и строк, на широком экране - слева
    <div className="order-last flex h-[60vh] flex-col gap-2 lg:order-first lg:h-full lg:min-h-[50vh]" data-testid="report-photos">
      {withFile.length > 1 ? (
        <div className="flex flex-wrap gap-1" role="tablist" aria-label={t('reports.office.photos')}>
          {withFile.map((d, i) => (
            <button key={d.id} type="button" role="tab" aria-selected={d.id === current.id} className={`cursor-pointer rounded-full border px-3 py-1 text-xs ${d.id === current.id ? 'border-brand-600 bg-brand-50 text-brand-800 dark:bg-brand-950 dark:text-brand-200' : 'border-line'}`} onClick={() => { setActive(d.id) }}>
              {d.doc_type_name}{withFile.filter((x) => x.doc_type === d.doc_type).length > 1 ? ` ${String(i + 1)}` : ''}
            </button>
          ))}
        </div>
      ) : null}
      <RemoteImage key={current.id} queryKey={['ocr', 'image', current.id]} load={() => getOcrImage(current.id)} name={`${current.doc_type_name}.jpg`} className="flex-1" />
    </div>
  )
}

function SheetHeaderView({ report }: { report: Report }) {
  const { t } = useTranslation()
  const h = report.sheet_header ?? {}
  const money = (m?: Record<string, number | string>) => (m ? Object.entries(m).map(([c, v]) => `${String(v)} ${c}`).join(', ') : '')
  const rows: [string, string][] = [
    [t('reports.driver.header.startKm'), String(h.start_odometer_km ?? '')],
    [t('reports.driver.header.endKm'), String(h.end_odometer_km ?? '')],
    [t('reports.driver.header.fuelTractor'), String(h.remaining_fuel_tractor_l ?? '')],
    [t('reports.driver.header.fuelReefer'), String(h.remaining_fuel_reefer_l ?? '')],
    [t('reports.driver.header.hours'), String(h.reefer_engine_hours ?? '')],
    [t('reports.driver.header.cashReceived'), money(h.cash_received)],
    [t('reports.driver.header.cashRemaining'), money(h.cash_remaining)],
  ].filter(([, v]) => v !== '') as [string, string][]
  if (rows.length === 0) return null
  return (
    <section>
      <h3 className="mb-1 text-sm font-semibold">{t('reports.driver.header.title')}</h3>
      <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 rounded-card border border-line p-2 text-sm">
        {rows.map(([k, v]) => <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd className="text-right font-medium">{v}</dd></div>)}
      </dl>
    </section>
  )
}

function ReportDialog({ id, onClose }: { id: number; onClose: () => void }) {
  const { t } = useTranslation()
  const { session } = useSession()
  const query = useReport(id)
  const review = useReview()
  const toExpenses = useToExpenses()
  const [rejecting, setRejecting] = useState(false)
  const [note, setNote] = useState('')
  const report = query.data
  const canFinance = Boolean(session?.modules.includes('finance') && session.permissions.includes('finance.create'))
  const pending = report?.lines?.some((l) => !l.transferred) ?? false
  const error = review.isError ? review.error : toExpenses.isError ? toExpenses.error : null
  const docs = report?.documents ?? []
  const created = review.data?.created.length ?? (toExpenses.isSuccess ? toExpenses.data.created.length : 0)
  const accept = () => { review.mutate({ id, decision: 'accept', transfer: canFinance && pending }) }
  return (
    <Dialog open fullOnMobile width={docs.length > 0 ? 'max-w-6xl' : undefined} title={report ? t('reports.detail', { number: report.trip_number }) : t('reports.title')} onClose={onClose} busy={review.isPending || toExpenses.isPending}
      footer={report?.status === 'submitted' && !rejecting ? (
        <>
          <WriteButton permission="ocr.update" icon={Undo2} aria-label={t('reports.review.reject')} title={t('reports.review.reject')} disabled={review.isPending} onClick={() => { setRejecting(true) }} />
          <WriteButton permission="ocr.update" variant="primary" icon={Check} aria-label={canFinance && pending ? t('reports.review.acceptTransfer') : t('reports.review.accept')} title={canFinance && pending ? t('reports.review.acceptTransfer') : t('reports.review.accept')} disabled={review.isPending} onClick={accept} />
        </>
      ) : rejecting ? (
        <>
          <Button onClick={() => { setRejecting(false) }}>{t('common.cancel')}</Button>
          <WriteButton permission="ocr.update" variant="primary" icon={Undo2} aria-label={t('reports.review.sendBack')} title={t('reports.review.sendBack')} disabled={review.isPending || note.trim() === ''} onClick={() => { review.mutate({ id, decision: 'reject', note: note.trim() }, { onSuccess: () => { setRejecting(false); setNote('') } }) }} />
        </>
      ) : report?.status === 'accepted' && canFinance && pending ? (
        <WriteButton permission="finance.create" variant="primary" icon={Check} aria-label={t('reports.review.toExpenses')} title={t('reports.review.toExpenses')} disabled={toExpenses.isPending} onClick={() => { toExpenses.mutate(id) }} />
      ) : undefined}
    >
      {query.isPending ? <Spinner /> : query.isError ? <Banner kind="error">{errorMessage(query.error, t)}</Banner> : report ? (
        <div className={docs.length > 0 ? 'grid gap-4 lg:grid-cols-2' : ''}>
          {docs.length > 0 ? <ReportPhotos docs={docs} /> : null}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-sm"><StatusBadge status={report.status} /><span className="text-muted">{[report.driver_name, report.vehicle_plate].filter(Boolean).join(' · ')}</span></div>
            {error ? <Banner kind="error">{errorMessage(error, t)}</Banner> : null}
            {created > 0 ? <Banner kind="info">{t('reports.review.transferred', { count: created })}</Banner> : null}
            {report.status === 'rejected' && report.review_note ? <Banner kind="warning">{t('reports.review.note', { note: report.review_note })}</Banner> : null}
            <ChecksSummary report={report} />
            <SheetHeaderView report={report} />
            <ReportView report={report} />
            {(report.advances ?? []).length > 0 ? (
              <section data-testid="report-advances">
                <h3 className="mb-1 text-sm font-semibold">{t('reports.office.advances')}</h3>
                <ul className="divide-y divide-line rounded-card border border-line text-sm">
                  {(report.advances ?? []).map((a) => <li key={a.id} className="flex justify-between gap-2 p-2"><span>{a.given_on}{a.note ? ` · ${a.note}` : ''}</span><span className="font-medium">{a.amount} {a.currency}</span></li>)}
                </ul>
              </section>
            ) : null}
            {rejecting ? <TextArea label={t('reports.review.reason')} required value={note} onChange={(e) => { setNote(e.target.value) }} /> : null}
          </div>
        </div>
      ) : null}
    </Dialog>
  )
}

function ReportsList() {
  const { t } = useTranslation()
  const { dateTime } = useFormat()
  const [status, setStatus] = useState<ReportStatus | ''>('submitted')
  const [open, setOpen] = useState<number | null>(null)
  const query = useReports(status)
  const counts = query.data?.counts ?? {}
  const total = STATUSES.reduce((a, s) => a + (counts[s] ?? 0), 0)
  const tabs = [
    ...STATUSES.map((s) => ({ key: s, label: t(`reports.statusPlural.${s}`), count: counts[s] ?? 0, active: status === s, onClick: () => { setStatus(s) } })),
    { key: 'all', label: t('reports.all'), count: query.data ? total : undefined, active: status === '', onClick: () => { setStatus('') } },
  ]
  return (
    <div className="space-y-3">
      <QuickTabs label={t('reports.statusTabs')} tabs={tabs} />
      {query.isPending ? <Spinner /> : query.isError ? <Banner kind="error">{errorMessage(query.error, t)}</Banner> : query.data.results.length === 0 ? <EmptyState title={t('reports.empty')} /> : (
        <div className="grid gap-2">
          {query.data.results.map((r: Report) => (
            <button key={r.id} type="button" onClick={() => { setOpen(r.id) }} data-testid="report-row"
              className="flex w-full cursor-pointer flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-card border border-line bg-surface px-4 py-3 text-left hover:border-brand-600">
              <span className="min-w-0">
                <span className="block truncate font-semibold">{[r.driver_name, r.vehicle_plate].filter(Boolean).join(' · ') || r.trip_number}</span>
                <span className="block truncate text-sm text-muted">{r.trip_number}{r.submitted_at ? ` · ${dateTime(r.submitted_at)}` : ''}{totalsText(r) ? ` · ${totalsText(r)}` : ''}</span>
              </span>
              <span className="flex items-center gap-2">
                {r.status === 'submitted' && (r.warnings ?? 0) > 0 ? <Badge tone="warning">{t('reports.office.warningsShort', { count: r.warnings })}</Badge> : null}
                <StatusBadge status={r.status} />
              </span>
            </button>
          ))}
        </div>
      )}
      {open !== null ? <ReportDialog id={open} onClose={() => { setOpen(null) }} /> : null}
    </div>
  )
}

/** Раздел «Отчётность»: отчёты водителей по рейсам (проверка офисом), документы, форма и правила сдачи. */
export function ReportsPage() {
  const { t } = useTranslation()
  const { session } = useSession()
  const has = (p: string) => Boolean(session?.permissions.includes(p))
  const canAdvance = Boolean(session?.modules.includes('finance')) && has('finance.create') && has('drivers.view')
  const tabs = [
    ...(has('ocr.view') ? [{ key: 'list', label: t('reports.tabs.list') }] : []),
    ...(has('ocr.view') && session?.modules.includes('ocr') ? [{ key: 'docs', label: t('reports.tabs.docs') }] : []),
    ...(has('ocr.view') ? [{ key: 'form', label: t('reports.tabs.form') }] : []),
  ]
  const [params] = useSearchParams()
  const [tab, setTab] = useState<string | null>(null)
  const [advancing, setAdvancing] = useState(false)
  const wanted = tab ?? params.get('tab')
  const active = tabs.some((x) => x.key === wanted) ? (wanted as string) : (tabs[0]?.key ?? 'list')
  return (
    <div className="space-y-3">
      <PageHeader icon={ClipboardList} title={t('reports.title')} hint="reports"
        actions={canAdvance ? <Button icon={Banknote} aria-label={t('reports.money.advanceTitle')} title={t('reports.money.advanceTitle')} onClick={() => { setAdvancing(true) }} /> : undefined} />
      <Tabs label={t('reports.tabsLabel')} active={active} onChange={setTab} tabs={tabs} />
      {active === 'list' ? <ReportsList /> : null}
      {active === 'docs' ? <OcrDocsTab /> : null}
      {active === 'form' ? <div className="space-y-4"><FormBuilder canWrite={has('ocr.update')} /><ReportRules /></div> : null}
      {advancing ? <AdvanceDialog onClose={() => { setAdvancing(false) }} /> : null}
    </div>
  )
}
