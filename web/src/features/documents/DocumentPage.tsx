import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useBlocker, useNavigate, useParams } from 'react-router'
import { errorMessage } from '../../shared/api/errors'
import { Badge } from '../../shared/ui/Badge'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog'
import { DateTime } from '../../shared/ui/DateTime'
import { Dialog } from '../../shared/ui/Dialog'
import { DeleteButton } from '../../shared/ui/IconButton'
import { History, Link2, Mail, Paintbrush, Pencil, Eye, PanelTop, Printer, RotateCcw, Save } from '../../shared/ui/icons'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Spinner } from '../../shared/ui/Spinner'
import { Tabs } from '../../shared/ui/Tabs'
import { TextField } from '../../shared/ui/TextField'
import { pushToast } from '../../shared/ui/toast'
import { WriteButton } from '../../shared/ui/WriteButton'
import { ComposeMailDialog } from '../mail/ComposeMailDialog'
import { useMailStatus } from '../mail/hooks'
import {
  deleteInvoiceDoc, downloadIssued, getInvoiceDoc, listInvoiceDocRevisions, previewInvoiceDoc, resetInvoiceDoc,
  restoreInvoiceDocRevision, saveInvoiceDoc,
} from './api'
import { diffStat, lineDiff } from './docDiff'
import { CodeArea } from './editor/CodeArea'
import { formatHtml } from './editor/html'
import { RichEditor } from './editor/RichEditor'
import { printHtml } from './print'
import type { InvoiceDocContent, InvoiceDocRevision } from './types'

const PAGE_MM: Record<string, [number, number]> = { A4: [210, 297], A5: [148, 210], Letter: [216, 279] }
const MM_PX = 96 / 25.4
const PREVIEW_DEBOUNCE_MS = 800

function PagePreview({ title, html, size, landscape, maxHeight = 900 }: { title: string; html: string; size: string; landscape: boolean; maxHeight?: number }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    setWidth(el.clientWidth)
    if (typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(() => { setWidth(el.clientWidth) })
    ro.observe(el)
    return () => { ro.disconnect() }
  }, [])
  const [w, h] = PAGE_MM[size] ?? [210, 297]
  const pageW = Math.round((landscape ? h : w) * MM_PX)
  const pageH = Math.round((landscape ? w : h) * MM_PX)
  const scale = width > 0 ? Math.min(1, width / pageW) : 1
  return (
    <div ref={box} className="w-full overflow-hidden rounded-card border border-line bg-white" style={{ height: Math.min(pageH * scale, maxHeight) }}>
      <iframe
        title={title}
        sandbox="allow-same-origin allow-modals"
        srcDoc={html}
        style={{ width: pageW, height: pageH, transform: `scale(${scale})`, transformOrigin: 'top left', border: 0 }}
      />
    </div>
  )
}

/** История: версии слева; справа изменения построчно, код или версия целиком. Любую версию можно вернуть. */
function HistoryDialog({ doc, onClose, onRestored }: { doc: InvoiceDocContent; onClose: () => void; onRestored: (d: InvoiceDocContent) => void }) {
  const { t } = useTranslation()
  const revisions = useQuery({ queryKey: ['documents', 'invoice-doc', doc.id, 'revisions', doc.edited_at ?? ''], queryFn: ({ signal }) => listInvoiceDocRevisions(doc.id, signal), gcTime: 0 })
  const rows = revisions.data ?? []
  const [selected, setSelected] = useState<number | null>(null)
  const [mode, setMode] = useState<'diff' | 'code' | 'full'>('diff')
  const [confirm, setConfirm] = useState<InvoiceDocRevision | null>(null)
  const [error, setError] = useState('')
  const [full, setFull] = useState('')
  const current = rows.find((r) => r.number === selected) ?? rows[0]
  const index = current ? rows.indexOf(current) : -1
  const previous = index >= 0 ? rows[index + 1] : undefined
  const code = (r: InvoiceDocRevision | undefined) => (r ? formatHtml(`${r.header_html}${r.body_html}${r.footer_html}`) : '')
  const lines = useMemo(() => lineDiff(code(previous), code(current)), [previous, current])
  const stat = diffStat(lines)

  useEffect(() => {
    if (mode !== 'full' || !current) return
    let alive = true
    previewInvoiceDoc(doc.id, { revision: current.number }).then((r) => { if (alive) setFull(r.html) }, () => { if (alive) setFull('') })
    return () => { alive = false }
  }, [mode, current, doc.id])

  return (
    <Dialog open title={t('documents.doc.historyTitle')} onClose={onClose} width="max-w-6xl" footer={<Button onClick={onClose}>{t('common.close')}</Button>}>
      <p className="mb-3 text-sm text-muted">{t('documents.doc.historyHint')}</p>
      {revisions.isPending ? <Spinner label={t('common.loading')} /> : null}
      {revisions.isError ? <Banner kind="error">{errorMessage(revisions.error, t)}</Banner> : null}
      <div className="grid gap-4 md:grid-cols-[16rem_1fr]">
        <ul className="space-y-1.5" aria-label={t('documents.doc.versions')}>
          {rows.map((r, i) => {
            const before = rows[i + 1]
            const s = diffStat(lineDiff(code(before), code(r)))
            const active = r.number === current?.number
            return (
              <li key={r.id}>
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => { setSelected(r.number) }}
                  className={`w-full rounded-control border px-3 py-2 text-left text-sm ${active ? 'border-brand-500 bg-brand-50 dark:bg-brand-950' : 'border-line hover:bg-surface-2'}`}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="font-medium">{t(`documents.doc.revKind.${r.kind}`)}</span>
                    <span className="text-xs text-muted"><DateTime value={r.created_at} /></span>
                  </span>
                  <span className="flex items-center justify-between gap-2 text-xs text-muted">
                    <span>{r.created_by?.full_name ?? ''}</span>
                    <span><span className="text-green-600">+{s.added}</span> <span className="text-red-600">−{s.removed}</span></span>
                  </span>
                  {r.summary ? <span className="block text-xs text-muted">{r.summary}</span> : null}
                </button>
              </li>
            )
          })}
        </ul>
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            {(['diff', 'code', 'full'] as const).map((m) => (
              <Button key={m} variant={mode === m ? 'primary' : 'secondary'} onClick={() => { setMode(m) }}>{t(`documents.doc.mode.${m}`)}</Button>
            ))}
            {current && index > 0 ? (
              <WriteButton permission="documents.create" icon={RotateCcw} className="ml-auto" onClick={() => { setConfirm(current) }}>
                {t('documents.doc.restore')}
              </WriteButton>
            ) : null}
          </div>
          {mode === 'diff' && current ? (
            <>
              <p className="text-xs text-muted">{previous ? t('documents.doc.comparedWith') : t('documents.doc.firstVersion')} <span className="text-green-600">+{stat.added}</span> <span className="text-red-600">−{stat.removed}</span></p>
              <pre className="max-h-[60vh] overflow-auto rounded-card border border-line bg-surface p-2 font-mono text-[12px] leading-5" aria-label={t('documents.doc.mode.diff')}>
                {lines.map((l, i) => (
                  <div key={i} className={l.kind === 'add' ? 'bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-200' : l.kind === 'del' ? 'bg-red-100 text-red-900 line-through dark:bg-red-950 dark:text-red-200' : 'text-muted'}>
                    {l.kind === 'add' ? '+ ' : l.kind === 'del' ? '- ' : '  '}{l.text}
                  </div>
                ))}
              </pre>
            </>
          ) : null}
          {mode === 'code' && current ? <pre className="max-h-[60vh] overflow-auto rounded-card border border-line bg-surface p-2 font-mono text-[12px] leading-5">{code(current)}</pre> : null}
          {mode === 'full' && current ? <PagePreview title={t('documents.doc.mode.full')} html={full} size={doc.page.size} landscape={doc.page.landscape} maxHeight={560} /> : null}
        </div>
      </div>
      <ConfirmDialog
        open={confirm !== null}
        title={t('documents.doc.restoreTitle')}
        message={t('documents.doc.restoreMessage')}
        confirmLabel={t('documents.doc.restore')}
        error={error}
        onCancel={() => { setConfirm(null); setError('') }}
        onConfirm={() => {
          if (!confirm) return
          restoreInvoiceDocRevision(doc.id, confirm.number).then(
            (d) => { setConfirm(null); onRestored(d) },
            (e: unknown) => { setError(errorMessage(e, t)) },
          )
        }}
      />
    </Dialog>
  )
}

function StylesDialog({ css, onClose, onApply }: { css: string; onClose: () => void; onApply: (css: string) => void }) {
  const { t } = useTranslation()
  const [value, setValue] = useState(css)
  return (
    <Dialog open title={t('documents.doc.stylesTitle')} onClose={onClose} footer={<Button variant="primary" onClick={() => { onApply(value) }}>{t('documents.doc.ready')}</Button>}>
      <CodeArea label={t('documents.doc.css')} value={value} className="h-72" onChange={setValue} />
      <p className="mt-2 text-xs text-muted">{t('documents.doc.stylesHint')}</p>
    </Dialog>
  )
}

/** Окно-редактор текста документа поверх страницы (как у TransPRO): открывается из строки документа заказа. */
export function DocumentEditorDialog({ id, title, onClose }: { id: number; title?: string; onClose: () => void }) {
  const { t } = useTranslation()
  const query = useQuery({
    queryKey: ['documents', 'invoice-doc', id],
    queryFn: ({ signal }) => getInvoiceDoc(id, signal),
    refetchOnWindowFocus: false,
    staleTime: 0,
    gcTime: 0,
  })
  if (query.isPending || query.isError) {
    return (
      <Dialog open title={title ?? t('documents.doc.title')} onClose={onClose} width="max-w-6xl" footer={<Button onClick={onClose}>{t('common.close')}</Button>}>
        {query.isPending ? <Spinner label={t('common.loading')} /> : <Banner kind="error">{errorMessage(query.error, t)}</Banner>}
      </Dialog>
    )
  }
  return <DocumentEditor key={query.data.id} initial={query.data} onClose={onClose} />
}

export function DocumentPage() {
  const { t } = useTranslation()
  const { id } = useParams()
  const docId = Number(id)
  const query = useQuery({
    queryKey: ['documents', 'invoice-doc', docId],
    queryFn: ({ signal }) => getInvoiceDoc(docId, signal),
    refetchOnWindowFocus: false,
    staleTime: Infinity,
  })
  if (query.isPending) return <div className="p-6"><Spinner label={t('common.loading')} /></div>
  if (query.isError) {
    return (
      <div className="space-y-3">
        <PageHeader title={t('documents.doc.title')} back={{ to: '/documents', label: t('nav.documents') }} />
        <Banner kind="error">{errorMessage(query.error, t)}</Banner>
      </div>
    )
  }
  return <DocumentEditor key={query.data.id} initial={query.data} />
}

function DocumentEditor({ initial, onClose }: { initial: InvoiceDocContent; onClose?: () => void }) {
  const modal = onClose !== undefined
  const { t } = useTranslation()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const mail = useMailStatus()
  const [doc, setDoc] = useState(initial)
  const [title, setTitle] = useState(initial.title)
  const [number, setNumber] = useState(initial.number)
  const [body, setBody] = useState(initial.body_html)
  const [header, setHeader] = useState(initial.header_html)
  const [footer, setFooter] = useState(initial.footer_html)
  const [css, setCss] = useState(initial.css)
  const [revision, setRevision] = useState(0)
  const [tab, setTab] = useState<'edit' | 'view'>('edit')
  const [preview, setPreview] = useState('')
  const [error, setError] = useState('')
  const [titleError, setTitleError] = useState('')
  const [saving, setSaving] = useState(false)
  const [dialog, setDialog] = useState<'history' | 'styles' | 'send' | 'delete' | 'reset' | 'close' | null>(null)
  const [busy, setBusy] = useState(false)
  const seq = useRef(0)

  const dirty = title !== doc.title || number !== doc.number || body !== doc.body_html || header !== doc.header_html || footer !== doc.footer_html || css !== doc.css
  const draft = useMemo(() => ({ title, number, body_html: body, header_html: header, footer_html: footer, css }), [title, number, body, header, footer, css])

  const apply = useCallback((d: InvoiceDocContent) => {
    setDoc(d); setTitle(d.title); setNumber(d.number); setBody(d.body_html); setHeader(d.header_html); setFooter(d.footer_html); setCss(d.css)
    setRevision((r) => r + 1)
    qc.setQueryData(['documents', 'invoice-doc', d.id], d)
    void qc.invalidateQueries({ queryKey: ['documents', 'issued'] })
    void qc.invalidateQueries({ queryKey: ['order-documents'] })
  }, [qc])

  // предпросмотр справа и вкладка «Просмотр»: текущее (несохранённое) состояние, с задержкой после правки
  useEffect(() => {
    const n = ++seq.current
    const timer = setTimeout(() => {
      previewInvoiceDoc(doc.id, { body_html: body, header_html: header, footer_html: footer, css }).then(
        (r) => { if (n === seq.current) setPreview(r.html) },
        () => { /* предпросмотр необязателен: ошибка видна при сохранении */ },
      )
    }, PREVIEW_DEBOUNCE_MS)
    return () => { clearTimeout(timer) }
  }, [doc.id, body, header, footer, css])

  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname)
  useEffect(() => {
    if (!dirty) return
    const onUnload = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', onUnload)
    return () => { window.removeEventListener('beforeunload', onUnload) }
  }, [dirty])

  const save = async (): Promise<boolean> => {
    setError('')
    if (!title.trim()) { setTitleError(t('errors.requiredField')); return false }
    setTitleError('')
    if (!dirty) return true
    setSaving(true)
    try {
      const saved = await saveInvoiceDoc(doc.id, draft)
      apply(saved)
      pushToast('success', t('toasts.documents.invoiceDocSaved'))
      return true
    } catch (e) {
      setError(errorMessage(e, t))
      return false
    } finally {
      setSaving(false)
    }
  }

  const print = async () => {
    if (!(await save())) return
    try {
      const { blob } = await downloadIssued(doc.id, 'html')
      printHtml(await blob.text())
    } catch (e) {
      setError(errorMessage(e, t))
    }
  }

  const copyLink = () => {
    const url = `${window.location.origin}/documents/${String(doc.id)}`
    void navigator.clipboard.writeText(url).then(
      () => { pushToast('info', t('documents.doc.linkCopied')) },
      () => { pushToast('error', t('documents.doc.linkFailed')) },
    )
  }

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError('')
    try { await fn() } catch (e) { setError(errorMessage(e, t)) } finally { setBusy(false) }
  }

  const canSend = mail.allowed
  const unsentNote = dirty ? t('documents.doc.unsavedNote') : ''

  const requestClose = () => { if (dirty) setDialog('close'); else onClose?.() }
  const stateBadge = dirty ? <Badge tone="warning">{t('documents.editor.unsaved')}</Badge> : doc.manual_edited ? <Badge tone="info">{t('documents.doc.manual')}</Badge> : null

  const content = (
    <div className="space-y-4">
      {modal ? null : (
        <PageHeader
          title={t('documents.doc.title')}
          back={{ to: doc.order ? `/orders/${String(doc.order.id)}` : '/documents', label: doc.order ? doc.order.number : t('nav.documents') }}
          meta={stateBadge}
        />
      )}
      <section className="space-y-3">
        <div>
          {modal ? null : <h2 className="text-xl font-semibold">{doc.title}</h2>}
          <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted">
            <span>{t(`documents.kind.${doc.kind}`)}</span>
            <span>№ {doc.number}</span>
            <span>{t('documents.doc.created')} <DateTime value={doc.created_at} /></span>
            {doc.created_by ? <span>{doc.created_by.full_name}</span> : null}
            {doc.order ? <Link className="name-link font-mono" to={`/orders/${String(doc.order.id)}`}>{doc.order.number}</Link> : null}
            {doc.template_name ? <span>{t('documents.doc.template', { name: doc.template_name })}</span> : null}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {modal ? stateBadge : null}
          <Button icon={Printer} disabled={saving || busy} onClick={() => { void print() }}>{t('documents.doc.print')}</Button>
          <Button icon={Link2} onClick={copyLink}>{t('documents.doc.link')}</Button>
          {canSend ? <Button icon={Mail} onClick={() => { setDialog('send') }}>{t('documents.doc.send')}</Button> : null}
          <Button icon={History} onClick={() => { setDialog('history') }}>{t('documents.doc.history')}</Button>
          <Button icon={Paintbrush} onClick={() => { setDialog('styles') }}>{t('documents.doc.styles')}</Button>
          {(doc.invoice && (doc.manual_edited || doc.stale)) || (!doc.invoice && doc.order && doc.manual_edited) ? (
            <WriteButton permission="documents.create" icon={RotateCcw} onClick={() => { setDialog('reset') }}>{doc.invoice ? t('documents.doc.fromInvoice') : t('documents.doc.regenerate')}</WriteButton>
          ) : null}
          <DeleteButton permission="documents.delete" label={t('documents.doc.delete')} onClick={() => { setDialog('delete') }} />
          <WriteButton permission="documents.create" variant="primary" icon={Save} disabled={saving || !dirty} onClick={() => { void save() }}>
            {saving ? t('documents.editor.saving') : t('common.save')}
          </WriteButton>
        </div>
        {doc.stale ? (
          <Banner kind="warning">
            {doc.manual_edited ? t('documents.doc.staleEdited') : t('documents.doc.stale')}
            {doc.invoice ? <> <Link className="name-link" to={`/finance/invoices/${String(doc.invoice.id)}`}>{t('documents.doc.openInvoice', { number: doc.invoice.number })}</Link></> : null}
          </Banner>
        ) : doc.manual_edited ? <Banner kind="info">{t('documents.doc.manualNote')}</Banner> : null}
        {error ? <Banner kind="error">{error}</Banner> : null}
        {unsentNote ? <p className="text-xs text-muted">{unsentNote}</p> : null}
      </section>
      <Tabs
        label={t('documents.doc.tabs')}
        active={tab}
        onChange={(k) => { setTab(k as 'edit' | 'view') }}
        tabs={[
          { key: 'edit', label: t('documents.doc.edit'), icon: Pencil },
          { key: 'view', label: t('documents.doc.view'), icon: Eye },
        ]}
      />
      {tab === 'edit' ? (
        <div className={modal ? 'grid gap-4' : 'grid gap-4 xl:grid-cols-2'}>
          <div className="min-w-0 space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField label={t('documents.doc.name')} required maxLength={255} value={title} error={titleError} onChange={(e) => { setTitle(e.target.value) }} />
              <TextField label={t('documents.doc.number')} maxLength={64} value={number} onChange={(e) => { setNumber(e.target.value) }} />
            </div>
            <div className="space-y-1.5">
              <p className="text-sm font-medium">{t('documents.doc.content')}</p>
              <RichEditor key={`b-${String(revision)}`} label={t('documents.editor.body')} value={body} onChange={setBody} catalog={undefined} page={doc.page} noValues />
            </div>
            {header || footer ? (
              <details className="rounded-card border border-line p-2">
                <summary className="cursor-pointer text-sm"><PanelTop className="mr-1 inline size-4" aria-hidden="true" />{t('documents.doc.headers')}</summary>
                <div className="mt-2 space-y-3">
                  <RichEditor key={`h-${String(revision)}`} label={t('documents.editor.header')} value={header} onChange={setHeader} catalog={undefined} page={doc.page} compact noValues />
                  <RichEditor key={`f-${String(revision)}`} label={t('documents.editor.footer')} value={footer} onChange={setFooter} catalog={undefined} page={doc.page} compact noValues />
                </div>
              </details>
            ) : null}
          </div>
          {modal ? null : <section aria-label={t('documents.doc.previewTitle')} className="min-w-0 space-y-2">
            <h3 className="text-sm text-muted">{t('documents.doc.previewTitle')}</h3>
            <PagePreview title={t('documents.editor.previewFrame')} html={preview} size={doc.page.size} landscape={doc.page.landscape} />
          </section>}
        </div>
      ) : (
        <PagePreview title={t('documents.editor.previewFrame')} html={preview} size={doc.page.size} landscape={doc.page.landscape} maxHeight={1200} />
      )}
      {dialog === 'history' ? <HistoryDialog doc={doc} onClose={() => { setDialog(null) }} onRestored={(d) => { setDialog(null); apply(d); pushToast('success', t('toasts.documents.invoiceDocRestored')) }} /> : null}
      {dialog === 'styles' ? <StylesDialog css={css} onClose={() => { setDialog(null) }} onApply={(v) => { setCss(v); setDialog(null) }} /> : null}
      {dialog === 'send' ? (
        mail.configured ? (
          <ComposeMailDialog
            context={{ order: doc.order?.id, client: doc.client?.id }}
            defaults={{ subject: t('finance.invoices.send.subject', { number: doc.number }), body: t('finance.invoices.send.body', { number: doc.number }) }}
            attachments={[{ id: doc.id, name: doc.number }]}
            onClose={() => { setDialog(null) }}
          />
        ) : (
          <Dialog open title={t('mail.composeTitle')} onClose={() => { setDialog(null) }} footer={<Button onClick={() => { setDialog(null) }}>{t('common.close')}</Button>}>
            <p className="text-sm font-medium">{t('finance.invoices.send.noMailboxes')}</p>
            <p className="text-sm text-muted">{t('finance.invoices.send.noMailboxesHint')}</p>
          </Dialog>
        )
      ) : null}
      <ConfirmDialog
        open={dialog === 'delete'}
        title={t('documents.doc.deleteTitle')}
        message={t('documents.doc.deleteMessage', { name: doc.title })}
        confirmLabel={t('common.delete')}
        danger
        busy={busy}
        onCancel={() => { setDialog(null) }}
        onConfirm={() => {
          void run(async () => {
            await deleteInvoiceDoc(doc.id)
            setDialog(null)
            void qc.invalidateQueries({ queryKey: ['documents', 'issued'] })
            void qc.invalidateQueries({ queryKey: ['order-documents'] })
            void qc.invalidateQueries({ queryKey: ['trash'] })
            if (onClose) onClose()
            else void navigate(doc.order ? `/orders/${String(doc.order.id)}` : '/documents')
          })
        }}
      />
      <ConfirmDialog
        open={dialog === 'reset'}
        title={doc.invoice ? t('documents.doc.resetTitle') : t('documents.doc.resetTitleOrder')}
        message={doc.invoice ? t('documents.doc.resetMessage') : t('documents.doc.resetMessageOrder')}
        confirmLabel={doc.invoice ? t('documents.doc.fromInvoice') : t('documents.doc.regenerate')}
        busy={busy}
        onCancel={() => { setDialog(null) }}
        onConfirm={() => {
          void run(async () => {
            apply(await resetInvoiceDoc(doc.id))
            setDialog(null)
            pushToast('success', doc.invoice ? t('documents.doc.resetDone') : t('documents.doc.resetDoneOrder'))
          })
        }}
      />
      <ConfirmDialog
        open={blocker.state === 'blocked'}
        title={t('documents.editor.leaveTitle')}
        message={t('documents.editor.leaveMessage')}
        confirmLabel={t('documents.editor.leave')}
        danger
        onCancel={() => { blocker.reset?.() }}
        onConfirm={() => { blocker.proceed?.() }}
      />
      <ConfirmDialog
        open={dialog === 'close'}
        title={t('documents.editor.leaveTitle')}
        message={t('documents.editor.leaveMessage')}
        confirmLabel={t('documents.editor.leave')}
        danger
        onCancel={() => { setDialog(null) }}
        onConfirm={() => { setDialog(null); onClose?.() }}
      />
    </div>
  )
  return modal ? (
    <Dialog open title={doc.title || t('documents.doc.title')} onClose={requestClose} busy={saving} width="max-w-6xl" footer={<Button onClick={requestClose} disabled={saving}>{t('common.close')}</Button>}>
      {content}
    </Dialog>
  ) : content
}
