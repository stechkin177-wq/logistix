import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { errorMessage } from '../../shared/api/errors'
import { useSession } from '../../shared/auth/useSession'
import { Banner } from '../../shared/ui/Banner'
import { DateTime } from '../../shared/ui/DateTime'
import { Dialog } from '../../shared/ui/Dialog'
import { IconButton } from '../../shared/ui/IconButton'
import { Download, FilePenLine, FileText, Printer } from '../../shared/ui/icons'
import { Spinner } from '../../shared/ui/Spinner'
import { useDocumentSends } from '../mail/hooks'
import { SendDocumentMail } from '../mail/SendDocumentMail'
import { downloadIssued, saveDownloaded } from './api'
import { DocumentEditorDialog } from './DocumentPage'
import { DocumentPages } from './DocumentPages'
import { downloadIssuedPdf } from './download'
import { useCapabilities } from './hooks'
import { printer, printHtml } from './print'
import { TrashDocument } from './TrashDocument'
import { documentName } from './documentName'
import type { IssuedDocument } from './types'

function Sources({ doc }: { doc: IssuedDocument }) {
  const links = [
    doc.invoice ? { to: `/finance/invoices/${String(doc.invoice.id)}`, text: doc.invoice.number } : null,
    doc.order ? { to: `/orders/${String(doc.order.id)}`, text: doc.order.number } : null,
    doc.trip ? { to: `/trips/${String(doc.trip.id)}`, text: doc.trip.number } : null,
  ].filter((x) => x !== null)
  if (links.length === 0) return null
  return <span className="inline-flex flex-wrap gap-x-2">{links.map((l) => <Link key={l.to} className="name-link" to={l.to}>{l.text}</Link>)}</span>
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  )
}

/** PDF прежнего (DOCX) документа во встроенном просмотре браузера. */
function PdfFrame({ blob, title, frame }: { blob: Blob; title: string; frame: React.RefObject<HTMLIFrameElement | null> }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    const next = URL.createObjectURL(blob)
    // eslint-disable-next-line react-hooks/set-state-in-effect -- адрес живёт ровно столько, сколько окно
    setUrl(next)
    return () => { URL.revokeObjectURL(next) }
  }, [blob])
  return url ? <iframe ref={frame} title={title} src={url} className="h-[65vh] w-full rounded-control border border-line bg-white" /> : null
}

/**
 * Окно просмотра документа: сверху кто, когда и по чему выдал, ниже само содержимое; внизу значки «скачать», «печать»,
 * «письмом», «править» и корзина. Открытие ничего не скачивает и не печатает.
 */
export function DocumentViewer({ doc, title, onClose }: { doc: IssuedDocument; title?: string; onClose: () => void }) {
  const { t } = useTranslation()
  const { hasPermission } = useSession()
  const caps = useCapabilities()
  const sends = useDocumentSends([doc.id])
  const html = doc.format === 'html'
  const serverPdf = caps.data?.pdf_available === true
  const frame = useRef<HTMLIFrameElement>(null)
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const content = useQuery({
    queryKey: ['documents', 'view', doc.id, html ? 'html' : 'pdf'],
    queryFn: async () => {
      const { blob } = await downloadIssued(doc.id, html ? 'html' : 'pdf')
      return html ? { html: await blob.text(), pdf: null } : { html: null, pdf: blob }
    },
    enabled: html || serverPdf,
    retry: false,
    gcTime: 0,
  })
  const sentAt = sends.data?.[String(doc.id)]
  const heading = title ?? documentName(t, doc)
  const noPreview = !html && (content.isError || (caps.data !== undefined && !serverPdf))

  const download = async () => {
    if (busy) return
    setError('')
    setBusy(true)
    try {
      if (html || (serverPdf && !content.isError)) await downloadIssuedPdf(doc, serverPdf)
      else await saveDownloaded(downloadIssued(doc.id, 'docx'), `${doc.number}.docx`)
    } catch (e) {
      setError(errorMessage(e, t))
    } finally {
      setBusy(false)
    }
  }
  const print = () => {
    if (content.data?.html) printHtml(content.data.html)
    else if (frame.current?.contentWindow) printer.print(frame.current.contentWindow)
  }

  return (
    <>
      <Dialog
        open
        fullOnMobile
        width="max-w-4xl"
        title={heading}
        onClose={onClose}
        footer={
          <div className="flex w-full items-center gap-2">
            <TrashDocument doc={doc} onDone={onClose} />
            <span className="grow" />
            {html && hasPermission('documents.create') ? <IconButton icon={FilePenLine} label={t('orders.docs.editContent')} onClick={() => { setEditing(true) }} /> : null}
            <SendDocumentMail doc={doc} sentAt={sentAt} size="md" />
            <IconButton icon={Printer} label={t('documents.view.print')} disabled={!content.data} onClick={print} />
            <IconButton icon={Download} label={t('documents.view.download')} aria-busy={busy} className={busy ? 'animate-pulse' : ''} onClick={() => { void download() }} />
          </div>
        }
      >
        <div className="space-y-3">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
            <Fact label={t('documents.issued.number')}>{doc.number || '—'}</Fact>
            <Fact label={t('documents.issued.date')}><DateTime value={doc.issue_date} dateOnly /></Fact>
            {doc.party || doc.client ? (
              <Fact label={t('documents.issued.client')}>
                {doc.client ? <Link className="name-link" to={`/clients?q=${encodeURIComponent(doc.client.name)}`}>{doc.party || doc.client.name}</Link> : doc.party}
              </Fact>
            ) : null}
            {doc.invoice || doc.order || doc.trip ? <Fact label={t('documents.issued.source')}><Sources doc={doc} /></Fact> : null}
            {doc.created_by ? <Fact label={t('documents.issued.createdBy')}>{doc.created_by.full_name}</Fact> : null}
            {doc.template_name ? <Fact label={t('documents.view.template')}>{doc.template_name}</Fact> : null}
            {sentAt ? <Fact label={t('documents.view.sent')}><DateTime value={sentAt} dateOnly /></Fact> : null}
          </dl>
          {error ? <Banner kind="error">{error}</Banner> : null}
          {content.isError && html ? <Banner kind="error">{errorMessage(content.error, t)}</Banner> : null}
          {content.isLoading ? <Spinner label={t('common.loading')} /> : null}
          {content.data?.html ? <DocumentPages title={heading} html={content.data.html} /> : null}
          {content.data?.pdf ? <PdfFrame blob={content.data.pdf} title={heading} frame={frame} /> : null}
          {noPreview ? (
            <p className="flex items-center gap-2 rounded-control border border-line bg-surface-2 p-4 text-sm text-muted">
              <FileText className="size-5 shrink-0" aria-hidden="true" />{t('documents.view.noPreview')}
            </p>
          ) : null}
        </div>
      </Dialog>
      {editing ? <DocumentEditorDialog id={doc.id} onClose={() => { setEditing(false); void content.refetch() }} /> : null}
    </>
  )
}
