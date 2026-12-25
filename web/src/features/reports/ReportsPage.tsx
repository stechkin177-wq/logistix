import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import { useIsMobile } from '../../shared/hooks/useIsMobile'
import { CHIP_ICON } from '../../shared/ui/PhoneChips'
import { ReportBadge } from './ReportBadge'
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
import { Archive, ArchiveRestore, ArrowLeft, Check, ClipboardList, Eye, ListChecks, Undo2, Users } from '../../shared/ui/icons'
import { OcrDocsTab } from '../ocr/OcrPage'
import { FormBuilder } from './FormBuilder'
import { CurrencyFix } from './CurrencyFix'
import { AdvanceDialog } from './AdvanceDialog'
import { PayrollTab } from './PayrollTab'
import { ReportRules } from './ReportRules'
import { useArchivedReports, useArchiveReport, useFixReport, useReport, useReports, useReview, useToExpenses } from './hooks'
import { DaysBlock, MoneyTable, PayBlock, leaveOf, type CarryDraft } from './MoneyTable'
import { ReportChecks, remarks } from './ReportChecks'
import { ReportView, StatusBadge, totalsText } from './ReportView'
import type { FixBody, Report, ReportDocument } from './types'
import { Badge } from '../../shared/ui/Badge'
import { RemoteImage } from '../ocr/ImageViewer'
import { getOcrImage } from '../ocr/api'


/** Фото листа и чеков: вкладки по документам, просмотр с увеличением. */
function ReportPhotos({ docs }: { docs: ReportDocument[] }) {
  const { t } = useTranslation()
  const withFile = docs.filter((d) => d.has_file)
  const [active, setActive] = useState<number | null>(null)
  const current = withFile.find((d) => d.id === active) ?? withFile[0]
  if (!current) return <p className="text-sm text-muted">{t('reports.office.noPhotos')}</p>
  return (
    <div className="flex h-[60vh] flex-col gap-2 lg:h-full lg:min-h-[50vh]">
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
  const unresolved = report ? remarks(report).filter((c) => !c.resolved).length : 0
  const fix = useFixReport()
  const [carry, setCarry] = useState<CarryDraft>({})
  const money = report?.money ?? []
  const leave = leaveOf(money, carry)
  const accept = () => { if (leave) review.mutate({ id, decision: 'accept', transfer: canFinance && pending, leave }) }
  const onFix = (body: FixBody) => { fix.mutate({ id, ...body }) }
  return (
    <Dialog open fullOnMobile width={docs.length > 0 ? 'max-w-6xl' : money.length > 0 ? 'max-w-4xl' : undefined} title={report ? t('reports.detail', { number: report.trip_number }) : t('reports.title')} onClose={onClose} busy={review.isPending || toExpenses.isPending}
      footer={report?.status === 'submitted' && !rejecting ? (
        <>
          {unresolved > 0 ? <span className="mr-auto hidden text-xs text-muted sm:inline">{t('reports.fix.needAll')}</span> : null}
          <WriteButton permission="ocr.update" icon={Undo2} aria-label={t('reports.review.reject')} title={t('reports.review.reject')} disabled={review.isPending} onClick={() => { setRejecting(true) }} />
          <WriteButton permission="ocr.update" variant="primary" icon={Check} aria-label={canFinance && pending ? t('reports.review.acceptTransfer') : t('reports.review.accept')} title={canFinance && pending ? t('reports.review.acceptTransfer') : t('reports.review.accept')} disabled={review.isPending || unresolved > 0 || leave === null} onClick={accept} />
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
        <div className={docs.length > 0 ? 'grid grid-cols-1 gap-4 lg:grid-cols-2' : ''}>
          {docs.length > 0 ? (
            <div data-testid="report-photos" className="min-w-0">
              <details className="rounded-card border border-line p-2 lg:hidden"><summary className="cursor-pointer text-sm font-semibold">{t('reports.office.photos')}</summary><div className="mt-2"><ReportPhotos docs={docs} /></div></details>
              <div className="hidden h-full lg:block"><ReportPhotos docs={docs} /></div>
            </div>
          ) : null}
          <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-sm"><StatusBadge status={report.status} /><span className="text-muted">{[report.driver_name, report.vehicle_plate].filter(Boolean).join(' · ')}</span></div>
            {error ? <Banner kind="error">{errorMessage(error, t)}</Banner> : null}
            {created > 0 ? <Banner kind="info">{t('reports.review.transferred', { count: created })}</Banner> : null}
            {report.status === 'rejected' && report.review_note ? <Banner kind="warning">{t('reports.review.note', { note: report.review_note })}</Banner> : null}
            <ReportChecks report={report} />
            <DaysBlock report={report} busy={fix.isPending} onFix={onFix} />
            {fix.isError ? <Banner kind="error">{errorMessage(fix.error, t)}</Banner> : null}
            <MoneyTable report={report} carry={carry} onCarry={setCarry} busy={fix.isPending} onFix={onFix} />
            <PayBlock report={report} />
            <details className="rounded-card border border-line p-2"><summary className="cursor-pointer text-sm font-semibold">{t('reports.driver.header.title')}</summary><div className="mt-2"><SheetHeaderView report={report} /></div></details>
            <details className="rounded-card border border-line p-2" open={remarks(report).length === 0}><summary className="cursor-pointer text-sm font-semibold">{t('reports.lines.title')}</summary><div className="mt-2"><ReportView report={report} /></div></details>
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

/** Метки приложенных документов: «Лист», «CMR», «Чек ×3». */
function docLabels(docs: ReportDocument[]): string[] {
  const counts = new Map<string, number>()
  for (const d of docs) counts.set(d.doc_type_name, (counts.get(d.doc_type_name) ?? 0) + 1)
  return [...counts].map(([name, n]) => (n > 1 ? `${name} ×${String(n)}` : name))
}

/** Просмотр приложенных к отчёту файлов без решения по отчёту. */
function DocsViewer({ report, onClose }: { report: Report; onClose: () => void }) {
  const { t } = useTranslation()
  return (
    <Dialog open fullOnMobile width="max-w-4xl" title={t('reports.docsOf', { number: report.trip_number })} onClose={onClose}>
      <ReportPhotos docs={report.documents ?? []} />
    </Dialog>
  )
}

/** Сколько принятых (и архивных) отчётов показывать сразу; остальные - по кнопке. */
const RECENT = 10

function ReportsList({ archive, onArchive }: { archive: boolean; onArchive: (on: boolean) => void }) {
  const { t } = useTranslation()
  const { dateTime, date } = useFormat()
  const [open, setOpen] = useState<number | null>(() => { const v = Number(new URLSearchParams(window.location.search).get('open')); return Number.isInteger(v) && v > 0 ? v : null })
  const [viewing, setViewing] = useState<Report | null>(null)
  const active = useReports('', !archive)
  const stored = useArchivedReports(archive)
  const query = archive ? stored : active
  const move = useArchiveReport()
  const isMobile = useIsMobile()
  const [all, setAll] = useState(false)
  const every = query.data?.results ?? []
  const of = (status: Report['status']) => every.filter((r) => r.status === status)
  // сначала то, что ждёт решения; не сходится - выше остальных
  const toCheck = of('submitted').sort((x, y) => Number((y.warnings ?? 0) > 0) - Number((x.warnings ?? 0) > 0))
  const done = of('accepted')
  // каждый отчёт ровно в одном разделе: ждёт проверки, исправляет водитель, принят (или в архиве)
  const groups = (archive ? [{ key: 'archive', rows: every }] : [
    { key: 'check', rows: toCheck },
    { key: 'driver', rows: of('rejected') },
    { key: 'done', rows: done },
  ]).filter((g) => g.rows.length > 0)
  const toggle = (on: boolean) => { onArchive(on); setAll(false) }
  const archiveButton = (r: Report) => r.status !== 'accepted' ? null : (
    <WriteButton permission="ocr.update" variant="ghost" icon={r.archived ? ArchiveRestore : Archive} disabled={move.isPending}
      aria-label={t(r.archived ? 'reports.unarchive' : 'reports.toArchive')} title={t(r.archived ? 'reports.unarchive' : 'reports.toArchive')}
      onClick={(e) => { e.stopPropagation(); move.mutate({ id: r.id, archived: !r.archived }) }} />
  )
  // архив открывается значком в панели вкладок; здесь только возврат к отчётам
  const head = (title: ReactNode) => (title === null && !archive ? null :
    <div className="mb-2 flex items-center gap-2">
      {archive ? <button type="button" onClick={() => { toggle(false) }} aria-label={t('reports.archiveBack')} title={t('reports.archiveBack')} className={CHIP_ICON}><ArrowLeft className="size-[18px]" aria-hidden="true" /></button> : null}
      <div className="min-w-0 flex-1">{title}</div>
    </div>
  )
  const sub = (r: Report): string => {
    if (r.status === 'rejected' && r.review_note) return t('reports.sub.returned', { note: r.review_note })
    if (r.status === 'accepted' && r.reviewed_by_name) return t('reports.sub.accepted', { name: r.reviewed_by_name })
    if (r.submitted_at) return t('reports.sub.sent', { date: dateTime(r.submitted_at) })
    return ''
  }
  return (
    <div className="space-y-3">
      <CurrencyFix onOpen={setOpen} />
      {groups.length === 0 ? head(null) : null}
      {move.isError ? <Banner kind="error">{errorMessage(move.error, t)}</Banner> : null}
      {query.isPending ? <Spinner /> : query.isError ? <Banner kind="error">{errorMessage(query.error, t)}</Banner> : every.length === 0 ? <EmptyState title={t(archive ? 'reports.archiveEmpty' : 'reports.empty')} /> : (
        <div className="space-y-4">
          {groups.map((g) => {
            const long = (g.key === 'done' || g.key === 'archive') && !all && g.rows.length > RECENT
            const rows = long ? g.rows.slice(0, RECENT) : g.rows
            const title = <h2 className="px-1 text-sm font-semibold">{t(`reports.groups.${g.key}`)} <span className="font-normal tabular-nums text-muted">{g.rows.length}</span></h2>
            return (
            <section key={g.key} aria-label={t(`reports.groups.${g.key}`)}>
              {g === groups[0] ? head(title) : <div className="mb-2">{title}</div>}
              {isMobile ? (
                <ul className="divide-y divide-line rounded-card border border-line bg-surface shadow-card">
                  {rows.map((r) => (
                    <li key={r.id} data-testid="report-row" className="flex items-center">
                      <button type="button" onClick={() => { setOpen(r.id) }} className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left active:bg-surface-2">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold">{r.driver_name || r.vehicle_plate || r.trip_number}</span>
                          <span className="block truncate text-[13px] text-muted">{[r.route || r.trip_number, r.submitted_at ? date(r.submitted_at).slice(0, 5) : ''].filter(Boolean).join(', ')}</span>
                        </span>
                        <ReportBadge report={r} />
                      </button>
                      {r.status === 'accepted' ? <span className="-ml-2 pr-1.5">{archiveButton(r)}</span> : null}
                    </li>
                  ))}
                </ul>
              ) : (
        <div className="grid grid-cols-1 gap-2">
          {rows.map((r: Report) => {
            const docs = r.documents ?? []
            return (
              <div key={r.id} data-testid="report-row" onClick={() => { setOpen(r.id) }} className="flex cursor-pointer flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-card border border-line bg-surface px-4 py-3 hover:border-brand-600">
                <button type="button" className="min-w-0 flex-1 cursor-pointer text-left">
                  <span className="block truncate font-semibold">{[r.driver_name, r.vehicle_plate].filter(Boolean).join(' · ') || r.trip_number}</span>
                  <span className="block truncate text-sm text-muted">{[r.trip_number, r.route].filter(Boolean).join(' · ')}{totalsText(r) ? ` · ${totalsText(r)}` : ''}</span>
                  {sub(r) ? <span className="block truncate text-xs text-muted">{sub(r)}</span> : null}
                </button>
                <span className="order-last flex items-center gap-1.5"><ReportBadge report={r} />{archiveButton(r)}</span>
                <span className="flex flex-wrap items-center justify-end gap-1.5 empty:hidden max-md:w-full max-md:justify-start">
                  {docLabels(docs).map((label) => <Badge key={label} tone="neutral">{label}</Badge>)}
                  {docs.some((d) => d.has_file) ? (
                    <button type="button" aria-label={t('reports.viewDocs')} title={t('reports.viewDocs')} onClick={(e) => { e.stopPropagation(); setViewing(r) }}
                      className="grid size-8 cursor-pointer place-items-center rounded-control text-muted hover:bg-surface-2 hover:text-ink">
                      <Eye className="size-4" aria-hidden="true" />
                    </button>
                  ) : null}
                  {r.status === 'submitted' && (r.warnings ?? 0) > 0 ? <Badge tone="warning">{t('reports.office.warningsShort', { count: r.warnings })}</Badge> : null}
                  {r.status === 'submitted' && (r.returns_count ?? 0) > 0 ? <Badge tone="accent">{t('reports.fixedByDriver')}</Badge> : null}
                </span>
              </div>
            )
          })}
        </div>
              )}
              {long ? <Button className="mt-2" onClick={() => { setAll(true) }}>{t('reports.showAll', { count: g.rows.length })}</Button> : null}
            </section>
            )
          })}
        </div>
      )}
      {open !== null ? <ReportDialog id={open} onClose={() => { setOpen(null) }} /> : null}
      {viewing ? <DocsViewer report={viewing} onClose={() => { setViewing(null) }} /> : null}
    </div>
  )
}

/** Раздел «Отчётность»: отчёты водителей по рейсам (проверка офисом), документы, форма и правила сдачи. */
export function ReportsPage() {
  const { t } = useTranslation()
  const { session } = useSession()
  const has = (p: string) => Boolean(session?.permissions.includes(p))
  const canAdvance = Boolean(session?.modules.includes('finance')) && has('finance.create') && has('drivers.view')
  const reports = useReports('', has('ocr.view')).data?.results
  const toCheck = reports?.filter((r) => r.status === 'submitted').length
  const tabs = [
    ...(has('ocr.view') ? [{ key: 'list', icon: ClipboardList, label: t('reports.tabs.list'), short: t('reports.tabsShort.list'), count: toCheck }] : []),
    ...(session?.modules.includes('finance') && has('finance.view') ? [{ key: 'payroll', icon: Users, label: t('reports.tabs.payroll') }] : []),
    ...(has('ocr.view') ? [{ key: 'form', icon: ListChecks, label: t('reports.tabs.form'), short: t('reports.tabsShort.form') }] : []),
  ]
  const [params] = useSearchParams()
  const [tab, setTab] = useState<string | null>(null)
  // «Выдать аванс» открывается из «+» на телефоне (/reports?advance=1)
  const [advancing, setAdvancing] = useState(params.get('advance') === '1' && canAdvance)
  const wanted = tab ?? params.get('tab')
  // вкладки «Документы рейсов» в шапке нет (файлы смотрятся из строки отчёта), но прямая ссылка ?tab=docs по-прежнему открывает журнал сканов
  const docsOpen = wanted === 'docs' && has('ocr.view') && Boolean(session?.modules.includes('ocr'))
  const active = docsOpen ? 'docs' : tabs.some((x) => x.key === wanted) ? (wanted as string) : (tabs[0]?.key ?? 'list')
  const isMobile = useIsMobile()
  const [archive, setArchive] = useState(false)
  // телефон: зарплата, открытая из «Финансов», - отдельный экран со стрелкой назад
  const inner = isMobile && tab === null && active === 'payroll' && tabs.length > 1
  return (
    <div className="space-y-3">
      {inner
        ? <PageHeader icon={ClipboardList} title={t('reports.tabs.payroll')} back={{ to: '/finance', label: t('nav.finance') }} />
        : <PageHeader icon={ClipboardList} title={t('reports.title')} hint={isMobile ? undefined : 'reports'} />}
      {inner ? null : (
        <Tabs
          pinned
          label={t('reports.tabsLabel')}
          active={active}
          onChange={(k) => { setArchive(false); setTab(k) }}
          tabs={tabs}
          actions={has('ocr.view') ? [{ key: 'archive', icon: Archive, label: t('reports.archive'), on: archive && active === 'list', onClick: () => { setTab('list'); setArchive(active !== 'list' || !archive) } }] : []}
        />
      )}
      {active === 'list' ? <ReportsList archive={archive} onArchive={setArchive} /> : null}
      {active === 'payroll' ? <PayrollTab /> : null}
      {active === 'docs' ? <OcrDocsTab /> : null}
      {active === 'form' ? <div className="space-y-4"><FormBuilder canWrite={has('ocr.update')} /><ReportRules /></div> : null}
      {advancing ? <AdvanceDialog onClose={() => { setAdvancing(false) }} /> : null}
    </div>
  )
}
