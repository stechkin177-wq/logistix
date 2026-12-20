import { useRef, useState, type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { useFormat } from '../../shared/format/useFormat'
import { Badge } from '../../shared/ui/Badge'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { IconButton } from '../../shared/ui/IconButton'
import { Card } from '../../shared/ui/Card'
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog'
import { EmptyState } from '../../shared/ui/EmptyState'
import { Select } from '../../shared/ui/Select'
import { Spinner } from '../../shared/ui/Spinner'
import { Tabs } from '../../shared/ui/Tabs'
import { Archive, ArchiveRestore, Camera, CircleCheck, Trash2 } from '../../shared/ui/icons'
import { PhotoDialog } from '../ocr/ImageViewer'
import { DOCUMENT_ACCEPT, prepareErrorKey, prepareUpload } from '../ocr/image'
import type { OcrDocument } from '../ocr/types'
import { useSession } from '../../shared/auth/useSession'
import { getDriverReportImage } from './api'
import { useOffline } from './offline/context'
import { enqueuePhoto, isOffline } from './offline/queue'
import { useArchiveReport, useDeleteReport, useDriverReportTypes, useDriverReports, useDriverTrips, useSendReport } from './hooks'

const NO_TRIP = 'none'

const SWIPE_OPEN_PX = 88

/** Строка архива: смахивание влево открывает кнопку «Удалить» (удаление насовсем с подтверждением). */
function ReportCard({ doc, archived }: { doc: OcrDocument; archived: boolean }) {
  const { t } = useTranslation()
  const { dateTime } = useFormat()
  const archive = useArchiveReport()
  const remove = useDeleteReport()
  const [photo, setPhoto] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [offset, setOffset] = useState(0)
  const [dragging, setDragging] = useState(false)
  const drag = useRef<{ x: number; y: number; from: number; moved: boolean } | null>(null)
  const onDown = (e: PointerEvent) => { drag.current = { x: e.clientX, y: e.clientY, from: offset, moved: false } }
  const onMove = (e: PointerEvent) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.x
    if (!d.moved && (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(e.clientY - d.y))) return
    d.moved = true
    setDragging(true)
    setOffset(Math.max(-SWIPE_OPEN_PX, Math.min(0, d.from + dx)))
  }
  const onUp = () => {
    const d = drag.current
    drag.current = null
    setDragging(false)
    if (d?.moved) setOffset(offset < -SWIPE_OPEN_PX / 2 ? -SWIPE_OPEN_PX : 0)
  }
  const subtitle = [dateTime(doc.created_at), doc.trip_number ? t('driver.report.tripNo', { number: doc.trip_number }) : ''].filter(Boolean).join(' · ')
  const card = (
    <Card className="px-3 py-2" data-testid="report-card">
      <div className="flex items-center justify-between gap-2">
        {doc.has_file ? (
          <button type="button" className="group min-w-0 flex-1 cursor-pointer text-left" aria-label={`${t('driver.report.viewFile')}: ${doc.doc_type_name}`} onClick={() => { setPhoto(true) }}>
            <span className="block truncate text-sm font-medium group-hover:text-brand-700 group-hover:underline group-focus-visible:text-brand-700 dark:group-hover:text-brand-300">{doc.doc_type_name}</span>
            <span className="block truncate text-xs text-muted">{subtitle}</span>
          </button>
        ) : (
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{doc.doc_type_name}</p>
            <p className="truncate text-xs text-muted">{subtitle}</p>
          </div>
        )}
        <div className="flex shrink-0 items-center gap-0.5">
          {doc.status === 'failed'
            ? <Badge tone="danger">{t('ocr.statuses.failed')}</Badge>
            : <CircleCheck className="mx-1 size-5 text-green-600 dark:text-green-400" role="img" aria-label={t('driver.report.sent')} />}
          <IconButton icon={archived ? ArchiveRestore : Archive} label={archived ? t('driver.report.restore') : t('driver.report.toArchive')} disabled={archive.isPending} onClick={() => { archive.mutate({ id: doc.id, archived: !archived }) }} />
        </div>
      </div>
      {doc.status === 'failed' ? <div className="mt-2"><Banner kind="error">{doc.error}</Banner></div> : null}
      {archive.isError ? <div className="mt-2"><Banner kind="error">{errorMessage(archive.error, t)}</Banner></div> : null}
      {photo ? <PhotoDialog title={doc.doc_type_name} name={doc.original_name} queryKey={['driver', 'report-image', doc.id]} load={() => getDriverReportImage(doc.id)} onClose={() => { setPhoto(false) }} /> : null}
    </Card>
  )
  if (!archived) return card
  return (
    <div className="relative overflow-hidden rounded-card" data-testid="report-swipe">
      <button
        type="button"
        className="absolute inset-y-0 right-0 flex w-[88px] cursor-pointer flex-col items-center justify-center gap-0.5 bg-red-600 text-xs font-medium text-white"
        tabIndex={offset === 0 ? -1 : 0}
        onClick={() => { setConfirm(true) }}
      >
        <Trash2 className="size-5" aria-hidden="true" />
        {t('driver.report.delete')}
      </button>
      <div
        className="relative touch-pan-y transition-transform duration-150 data-[drag=true]:transition-none"
        data-drag={dragging ? 'true' : undefined}
        style={{ transform: offset === 0 ? undefined : `translateX(${String(offset)}px)` }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        {card}
      </div>
      <ConfirmDialog
        open={confirm}
        danger
        busy={remove.isPending}
        title={t('driver.report.deleteTitle')}
        message={t('driver.report.deleteMessage')}
        confirmLabel={t('driver.report.delete')}
        error={remove.isError ? errorMessage(remove.error, t) : undefined}
        onCancel={() => { setConfirm(false); setOffset(0) }}
        onConfirm={() => { remove.mutate(doc.id, { onSuccess: () => { setConfirm(false) } }) }}
      />
    </div>
  )
}

/** Вкладка «Отчёт»: фото рукописного листа, чека или документа; распознаётся сразу, сомнительные
 * значения подсвечены; отправка в офис происходит самой загрузкой, до проверки офисом можно переснять. */
export function ReportPage() {
  const { t } = useTranslation()
  const gallery = useRef<HTMLInputElement>(null)
  const send = useSendReport()
  const { session } = useSession()
  const offline = useOffline()
  const [queued, setQueued] = useState(false)
  const types = useDriverReportTypes()
  const [tab, setTab] = useState<'send' | 'archive'>('send')
  const reports = useDriverReports(tab === 'archive')
  const current = useDriverTrips('current')
  const upcoming = useDriverTrips('upcoming')
  const [docType, setDocType] = useState('')
  const [tripId, setTripId] = useState('')
  const [error, setError] = useState<string>()
  const options = types.data?.results ?? []
  const effectiveType = options.some((o) => o.code === docType) ? docType : (options.find((o) => o.handler === 'sheet') ?? options[0])?.code ?? ''
  const handler = options.find((o) => o.code === effectiveType)?.handler
  const trips = [...(current.data?.results ?? []), ...(upcoming.data?.results ?? [])]
  // 'none' - водитель сам выбрал «Без рейса»; пока ничего не выбрано, берём ближайший рейс
  const effectiveTrip = tripId === NO_TRIP ? '' : tripId !== '' ? tripId : trips[0] ? String(trips[0].id) : ''
  const onFile = async (file: File | undefined) => {
    if (!file || effectiveType === '') return
    setError(undefined)
    setQueued(false)
    let shrunk: { blob: Blob; name: string } | undefined
    try {
      shrunk = await prepareUpload(file)
      await send.mutateAsync({ file: shrunk.blob, name: shrunk.name, docType: effectiveType, trip: effectiveTrip !== '' ? Number(effectiveTrip) : null })
    } catch (e) {
      if (shrunk && isOffline(e) && session) {
        // нет связи: фото сжато и сохранено на телефоне, уйдёт само
        await enqueuePhoto(session.user.id, shrunk.blob, shrunk.name, effectiveType, effectiveTrip !== '' ? Number(effectiveTrip) : null)
        await offline.refresh()
        setQueued(true)
      } else {
        const key = prepareErrorKey(e)
        setError(key ? t(key) : errorMessage(e, t))
      }
    } finally {
      if (gallery.current) gallery.current.value = ''
    }
  }
  return (
    <div className="space-y-3">
      <h1 className="text-lg font-semibold">{t('driver.tabs.report')}</h1>
      <Tabs variant="pills" label={t('driver.tabs.report')} active={tab} onChange={(k) => { setTab(k === 'archive' ? 'archive' : 'send') }} tabs={[{ key: 'send', label: t('driver.report.tabSend') }, { key: 'archive', label: t('driver.report.tabArchive') }]} />
      {tab === 'send' ? (
        <Card className="space-y-3 p-3">
          <Select label={t('ocr.docType')} value={effectiveType} options={options.map((o) => ({ value: o.code, label: o.name }))} onChange={setDocType} />
          <Select label={t('driver.report.trip')} value={effectiveTrip || NO_TRIP} options={[...trips.map((x) => ({ value: String(x.id), label: `${x.number} · ${x.from_city || '-'} → ${x.to_city || '-'}` })), { value: NO_TRIP, label: t('driver.report.noTrip') }]} onChange={setTripId} />
          <input ref={gallery} type="file" accept={DOCUMENT_ACCEPT} className="sr-only" data-testid="report-file" aria-label={t('driver.report.take')} onChange={(e) => { void onFile(e.target.files?.[0]) }} />
          <Button variant="primary" icon={Camera} className="w-full" disabled={send.isPending || effectiveType === ''} onClick={() => { gallery.current?.click() }}>
            {send.isPending ? t('driver.report.reading') : t('driver.report.take')}
          </Button>
          <p className="text-xs text-muted">{handler === 'sheet' ? t('driver.report.sheetHint') : t('driver.report.hint')}</p>
          {queued ? <Banner kind="info">{t('driver.offline.photoQueued')}</Banner> : null}
          {error ? <Banner kind="error">{error}</Banner> : null}
        </Card>
      ) : <p className="text-xs text-muted">{t('driver.report.archiveHint', { days: 180 })}</p>}
      {reports.isPending ? <Spinner /> : null}
      {reports.isError ? <Banner kind="error">{errorMessage(reports.error, t)}</Banner> : null}
      {reports.data?.results.length === 0 ? <EmptyState icon={Camera} title={tab === 'archive' ? t('driver.report.archiveEmpty') : t('driver.report.empty')} hint={tab === 'archive' ? undefined : t('driver.report.emptyHint')} /> : null}
      {reports.data?.results.map((d) => <ReportCard key={d.id} doc={d} archived={tab === 'archive'} />)}
    </div>
  )
}
