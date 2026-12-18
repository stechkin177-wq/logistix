import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { useSession } from '../../shared/auth/useSession'
import { useFormat } from '../../shared/format/useFormat'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Card } from '../../shared/ui/Card'
import { Dialog } from '../../shared/ui/Dialog'
import { EmptyState } from '../../shared/ui/EmptyState'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Spinner } from '../../shared/ui/Spinner'
import { Tabs } from '../../shared/ui/Tabs'
import { TextArea } from '../../shared/ui/TextField'
import { WriteButton } from '../../shared/ui/WriteButton'
import { ClipboardList } from '../../shared/ui/icons'
import { FormBuilder } from './FormBuilder'
import { CostsTab, PayrollTab, RatingTab } from './MoneyTabs'
import { QuickTabs } from '../../shared/ui/QuickTabs'
import { useReport, useReports, useReview, useToExpenses } from './hooks'
import { ReportView, StatusBadge, totalsText } from './ReportView'
import type { Report, ReportStatus } from './types'

const STATUSES: ReportStatus[] = ['submitted', 'accepted', 'rejected']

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
  return (
    <Dialog open title={report ? t('reports.detail', { number: report.trip_number }) : t('reports.title')} onClose={onClose} busy={review.isPending || toExpenses.isPending}
      footer={report?.status === 'submitted' && !rejecting ? (
        <>
          <WriteButton permission="ocr.update" disabled={review.isPending} onClick={() => { setRejecting(true) }}>{t('reports.review.reject')}</WriteButton>
          <WriteButton permission="ocr.update" variant="primary" disabled={review.isPending} onClick={() => { review.mutate({ id, decision: 'accept' }) }}>{t('reports.review.accept')}</WriteButton>
        </>
      ) : rejecting ? (
        <>
          <Button onClick={() => { setRejecting(false) }}>{t('common.cancel')}</Button>
          <WriteButton permission="ocr.update" variant="primary" disabled={review.isPending || note.trim() === ''} onClick={() => { review.mutate({ id, decision: 'reject', note: note.trim() }, { onSuccess: () => { setRejecting(false); setNote('') } }) }}>{t('reports.review.sendBack')}</WriteButton>
        </>
      ) : report?.status === 'accepted' && canFinance && pending ? (
        <WriteButton permission="finance.create" variant="primary" disabled={toExpenses.isPending} onClick={() => { toExpenses.mutate(id) }}>{t('reports.review.toExpenses')}</WriteButton>
      ) : undefined}
    >
      {query.isPending ? <Spinner /> : query.isError ? <Banner kind="error">{errorMessage(query.error, t)}</Banner> : report ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-sm"><StatusBadge status={report.status} /><span className="text-muted">{[report.driver_name, report.vehicle_plate].filter(Boolean).join(' · ')}</span></div>
          {error ? <Banner kind="error">{errorMessage(error, t)}</Banner> : null}
          {toExpenses.isSuccess ? <Banner kind="info">{t('reports.review.transferred', { count: toExpenses.data.created.length })}</Banner> : null}
          {report.status === 'rejected' && report.review_note ? <Banner kind="warning">{t('reports.review.note', { note: report.review_note })}</Banner> : null}
          <ReportView report={report} />
          {rejecting ? <TextArea label={t('reports.review.reason')} required value={note} onChange={(e) => { setNote(e.target.value) }} /> : null}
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
            <Card key={r.id} className="flex flex-wrap items-center justify-between gap-2 p-3" data-testid="report-row">
              <div>
                <p className="font-medium">{r.trip_number} <span className="font-normal text-muted">· {r.driver_name}</span></p>
                <p className="text-xs text-muted">{r.submitted_at ? dateTime(r.submitted_at) : ''}{totalsText(r) ? ` · ${totalsText(r)}` : ''}</p>
              </div>
              <div className="flex items-center gap-2"><StatusBadge status={r.status} /><Button onClick={() => { setOpen(r.id) }}>{t('reports.open')}</Button></div>
            </Card>
          ))}
        </div>
      )}
      {open !== null ? <ReportDialog id={open} onClose={() => { setOpen(null) }} /> : null}
    </div>
  )
}

/** Раздел «Отчётность»: отчёты водителей по рейсам (проверка офисом) и конструктор формы отчёта. */
export function ReportsPage() {
  const { t } = useTranslation()
  const { session } = useSession()
  const has = (p: string) => Boolean(session?.permissions.includes(p))
  const finance = Boolean(session?.modules.includes('finance')) && has('finance.view')
  const tabs = [
    ...(has('ocr.view') ? [{ key: 'list', label: t('reports.tabs.list') }] : []),
    ...(finance ? [{ key: 'costs', label: t('reports.tabs.costs') }, { key: 'payroll', label: t('reports.tabs.payroll') }] : []),
    ...(has('drivers.view') ? [{ key: 'rating', label: t('reports.tabs.rating') }] : []),
    ...(has('ocr.view') ? [{ key: 'form', label: t('reports.tabs.form') }] : []),
  ]
  const [tab, setTab] = useState<string | null>(null)
  const active = tab ?? tabs[0]?.key ?? 'list'
  return (
    <div className="space-y-3">
      <PageHeader icon={ClipboardList} title={t('reports.title')} />
      <Tabs label={t('reports.tabsLabel')} active={active} onChange={setTab} tabs={tabs} />
      {active === 'list' ? <ReportsList /> : null}
      {active === 'costs' ? <CostsTab /> : null}
      {active === 'payroll' ? <PayrollTab /> : null}
      {active === 'rating' ? <RatingTab /> : null}
      {active === 'form' ? <FormBuilder canWrite={has('ocr.update')} /> : null}
    </div>
  )
}
