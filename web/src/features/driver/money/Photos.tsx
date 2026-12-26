import { useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../../shared/api/errors'
import { useSession } from '../../../shared/auth/useSession'
import { Banner } from '../../../shared/ui/Banner'
import { Button } from '../../../shared/ui/Button'
import { Card } from '../../../shared/ui/Card'
import { ConfirmDialog } from '../../../shared/ui/ConfirmDialog'
import { IconButton } from '../../../shared/ui/IconButton'
import { SelectBox } from '../../../shared/ui/SelectBox'
import { Camera, FileText, Trash2 } from '../../../shared/ui/icons'
import { DOCUMENT_ACCEPT, prepareErrorKey, prepareUpload } from '../../ocr/image'
import { PhotoDialog } from '../../ocr/ImageViewer'
import { useDeleteReportDocument, useUploadReportDocument } from '../../reports/hooks'
import type { ReportDocument } from '../../reports/types'
import { getDriverReportImage } from '../api'
import { useOffline } from '../offline/context'
import { newId } from '../offline/store'
import { enqueueReportPhoto, isOffline } from '../offline/queue'

export interface DocType { code: string; name: string; handler: string }
export const receiptType = (types: DocType[]): DocType | undefined => types.find((x) => /чек|receipt/i.test(`${x.name} ${x.code}`)) ?? types.find((x) => x.handler !== 'sheet')

/** Отправка фото в отчёт: сначала уходит набранное, без связи фото ждёт в очереди. */
function useSendPhoto(tripId: number, flush: () => Promise<void>) {
  const { t } = useTranslation()
  const { session } = useSession()
  const offline = useOffline()
  const upload = useUploadReportDocument(tripId)
  const [state, setState] = useState<{ error?: string; queued?: boolean; done?: boolean }>({})
  const send = async (file: File | undefined, docType: string) => {
    if (!file) return
    setState({})
    const clientId = newId()
    let shrunk: { blob: Blob; name: string } | undefined
    try {
      shrunk = await prepareUpload(file)
      await flush()
      await upload.mutateAsync({ file: shrunk.blob, name: shrunk.name, docType, clientId })
      setState({ done: true })
    } catch (e) {
      if (shrunk && isOffline(e) && session) {
        await enqueueReportPhoto(session.user.id, tripId, shrunk.blob, shrunk.name, docType, clientId)
        await offline.refresh()
        setState({ queued: true })
      } else {
        const key = prepareErrorKey(e)
        setState({ error: key ? t(key) : errorMessage(e, t) })
      }
    }
  }
  return { send, busy: upload.isPending, ...state }
}

/** Кнопка «Записать» и камера рядом: чек прикладывается к отчёту как подтверждение. */
export function ReceiptButton({ tripId, types, flush, children }: { tripId: number; types: DocType[]; flush: () => Promise<void>; children: ReactNode }) {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const photo = useSendPhoto(tripId, flush)
  const type = receiptType(types)
  return (
    <>
      <div className="flex gap-2">
        <div className="min-w-0 flex-1">{children}</div>
        {type ? (
          <>
            <input ref={input} type="file" accept={DOCUMENT_ACCEPT} className="sr-only" aria-label={t('driver.money.receipt')} data-testid="receipt-file"
              onChange={(e) => { void photo.send(e.target.files?.[0], type.code).then(() => { if (input.current) input.current.value = '' }) }} />
            <button type="button" aria-label={t('driver.money.receipt')} title={t('driver.money.receipt')} disabled={photo.busy} onClick={() => { input.current?.click() }}
              className="grid min-h-13 w-14 shrink-0 place-items-center rounded-control border border-line bg-surface disabled:opacity-50">
              <Camera className={`size-5 ${photo.busy ? 'animate-pulse' : ''}`} aria-hidden="true" />
            </button>
          </>
        ) : null}
      </div>
      {photo.queued ? <Banner kind="info">{t('driver.offline.photoQueued')}</Banner> : null}
      {photo.done ? <Banner kind="info">{t('driver.money.receiptSent')}</Banner> : null}
      {photo.error ? <Banner kind="error">{photo.error}</Banner> : null}
    </>
  )
}

/** Документы отчёта: отчётный лист, чеки, CMR. Нажатие на строку - просмотр. */
export function PhotoStep({ title, types, tripId, docs, flush }: { title: string; types: DocType[]; tripId: number; docs: ReportDocument[]; flush: () => Promise<void> }) {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const photo = useSendPhoto(tripId, flush)
  const remove = useDeleteReportDocument(tripId)
  // по умолчанию добавляется отчётный лист; остальное (чеки, CMR…) - подтверждения «к сведению»
  const [chosen, setChosen] = useState('')
  const selected = types.find((x) => x.code === chosen) ?? types.find((x) => x.handler === 'sheet') ?? types[0]
  const docType = selected?.code ?? ''
  const [viewing, setViewing] = useState<ReportDocument | null>(null)
  const [removing, setRemoving] = useState<ReportDocument | null>(null)
  const [error, setError] = useState<string>()
  return (
    <section className="space-y-2" aria-label={title}>
      <h2 className="font-semibold">{title}</h2>
      {docs.map((d) => (
        <Card key={d.id} className="flex items-center gap-2 px-3 py-2" data-testid="report-doc">
          <button type="button" className="group flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left" disabled={!d.has_file} onClick={() => { setViewing(d) }}>
            <FileText className="size-5 shrink-0 text-muted" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium group-hover:underline">{d.doc_type_name}</span>
              <span className="block truncate text-xs text-muted">
                {d.status === 'failed' ? d.error : d.flags_count > 0 ? t('reports.driver.docDoubts', { count: d.flags_count }) : t('reports.driver.docRead')}
              </span>
            </span>
          </button>
          <IconButton icon={Trash2} tone="danger" label={t('reports.driver.removePhoto')} disabled={remove.isPending} onClick={() => { setRemoving(d) }} />
        </Card>
      ))}
      <input ref={input} type="file" accept={DOCUMENT_ACCEPT} className="sr-only" data-testid="report-file" aria-label={title} onChange={(e) => { void photo.send(e.target.files?.[0], docType).then(() => { if (input.current) input.current.value = '' }) }} />
      <div className="flex gap-2">
        <SelectBox className="min-w-0 flex-1">
          <select aria-label={t('reports.driver.docKind')} value={docType} disabled={photo.busy} onChange={(e) => { setChosen(e.target.value) }}
            className="h-12 w-full appearance-none rounded-control border border-line bg-surface pl-3.5 pr-9 text-[15px] text-ink">
            {types.map((x) => <option key={x.code} value={x.code}>{x.name}</option>)}
          </select>
        </SelectBox>
        <Button icon={Camera} className="h-12! w-14 [&_svg]:size-5" aria-label={t('reports.driver.take')} title={t('reports.driver.take')} disabled={photo.busy || docType === ''} onClick={() => { input.current?.click() }} />
      </div>
      <p className="text-xs text-muted">{photo.busy ? t('driver.report.reading') : t(selected?.handler === 'sheet' ? 'driver.money.sheetHint' : 'reports.driver.receiptsHint')}</p>
      {photo.queued ? <Banner kind="info">{t('driver.offline.photoQueued')}</Banner> : null}
      {photo.error ?? error ? <Banner kind="error">{photo.error ?? error}</Banner> : null}
      {viewing ? <PhotoDialog title={viewing.doc_type_name} name={`${viewing.doc_type_name}.jpg`} queryKey={['driver', 'report-image', viewing.id]} load={() => getDriverReportImage(viewing.id)} onClose={() => { setViewing(null) }} /> : null}
      <ConfirmDialog
        open={removing !== null} danger busy={remove.isPending}
        title={t('reports.driver.removeTitle')} message={t('reports.driver.removeMessage')} confirmLabel={t('reports.driver.removePhoto')}
        error={remove.isError ? errorMessage(remove.error, t) : undefined}
        onCancel={() => { setRemoving(null); remove.reset() }}
        onConfirm={() => {
          if (!removing) return
          void flush()
            .then(() => { remove.mutate(removing.id, { onSuccess: () => { setRemoving(null) } }) })
            .catch((e: unknown) => { setError(errorMessage(e, t)); setRemoving(null) })
        }}
      />
    </section>
  )
}
