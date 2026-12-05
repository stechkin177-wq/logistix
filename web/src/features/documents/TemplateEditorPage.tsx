import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useBlocker, useParams } from 'react-router'
import { ApiError, errorMessage } from '../../shared/api/errors'
import { useWriteBlockReason } from '../../shared/auth/useCanWrite'
import { Badge } from '../../shared/ui/Badge'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog'
import { Download, FileText, History, PanelBottom, PanelRightClose, PanelRightOpen, PanelTop, Paintbrush, RefreshCw, Save, Stamp, Type } from '../../shared/ui/icons'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Select } from '../../shared/ui/Select'
import { Spinner } from '../../shared/ui/Spinner'
import { Tabs } from '../../shared/ui/Tabs'
import { TextField } from '../../shared/ui/TextField'
import { pushToast } from '../../shared/ui/toast'
import { WriteButton } from '../../shared/ui/WriteButton'
import { checkTemplate, previewTemplate, saveDownloaded, templatePdf } from './api'
import { ChecklistPanel } from './editor/ChecklistPanel'
import { CodeArea } from './editor/CodeArea'
import { HistoryTab } from './editor/HistoryTab'
import { PageTab } from './editor/PageTab'
import { RichEditor, type RichEditorHandle } from './editor/RichEditor'
import { SealsTab } from './editor/SealsTab'
import { useCapabilities, usePlaceholders, useSaveTemplate, useTemplate } from './hooks'
import { printHtml } from './print'
import {
  DOCUMENT_KINDS, type Checklist, type DocTemplateDetail, type DocumentKind, type PreviewPayload, type PreviewResult, type Seal,
  type TemplateDraft, type TemplatePatch,
} from './types'

const LIST = '/settings/document-templates'
export const PREVIEW_DEBOUNCE_MS = 1000

type Section = 'body_html' | 'header_html' | 'footer_html'
type Tab = 'texts' | 'styles' | 'seals' | 'page' | 'history'

function toDraft(t: DocTemplateDetail): TemplateDraft {
  return {
    name: t.name, kind: t.kind, language: t.language, is_active: t.is_active,
    body_html: t.body_html, header_html: t.header_html, footer_html: t.footer_html, css: t.css, page: { ...t.page },
  }
}

/** Поля черновика, отличающиеся от сохранённого шаблона (только они уходят в PATCH). */
const PAGE_MM: Record<string, [number, number]> = { A4: [210, 297], A5: [148, 210], Letter: [216, 279] }
const PAGE_A4: [number, number] = [210, 297]
const MM_PX = 96 / 25.4

function ScaledPreview({ title, html, size, landscape }: { title: string; html: string; size: string; landscape: boolean }) {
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
  const [w, h] = PAGE_MM[size] ?? PAGE_A4
  const pageW = Math.round((landscape ? h : w) * MM_PX)
  const pageH = Math.round((landscape ? w : h) * MM_PX)
  const scale = width > 0 ? Math.min(1, width / pageW) : 1
  return (
    <div ref={box} className="w-full overflow-hidden rounded-card border border-line bg-white" style={{ height: Math.min(pageH * scale, 900) }}>
      <iframe
        title={title}
        sandbox="allow-same-origin allow-modals"
        srcDoc={html}
        style={{ width: pageW, height: pageH, transform: `scale(${scale})`, transformOrigin: 'top left', border: 0 }}
      />
    </div>
  )
}

export function diffDraft(saved: TemplateDraft, draft: TemplateDraft): TemplatePatch {
  const patch: Record<string, unknown> = {}
  for (const key of Object.keys(draft) as (keyof TemplateDraft)[]) {
    if (JSON.stringify(draft[key]) !== JSON.stringify(saved[key])) patch[key] = draft[key]
  }
  return patch
}

function previewBody(draft: TemplateDraft, seals: Seal[]): PreviewPayload {
  return {
    kind: draft.kind, name: draft.name, language: draft.language, body_html: draft.body_html, header_html: draft.header_html,
    footer_html: draft.footer_html, css: draft.css, page: draft.page, seals: seals.map((s) => s.id),
  }
}

/** Вызов через delay мс после последнего изменения deps; первый раз (открытие страницы) - сразу. */
function useDebounced(fn: () => void, deps: unknown[], delay: number) {
  const ref = useRef(fn)
  const first = useRef(true)
  useLayoutEffect(() => { ref.current = fn })
  useEffect(() => {
    const wait = first.current ? 0 : delay
    first.current = false
    const timer = setTimeout(() => { ref.current() }, wait)
    return () => { clearTimeout(timer) }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deps задаёт вызывающий
  }, deps)
}

function detail(error: unknown, t: (k: string) => string): string {
  if (error instanceof ApiError && error.status === 400 && error.detail) return error.detail
  return errorMessage(error, t)
}

/** Настройки -> Шаблоны документов -> шаблон: визуальный редактор HTML слева, предпросмотр листа справа. */
export function TemplateEditorPage() {
  const { t } = useTranslation()
  const { id } = useParams()
  const templateId = Number(id)
  const query = useTemplate(templateId)
  if (query.isPending) return <div className="p-6"><Spinner label={t('common.loading')} /></div>
  if (query.isError) {
    return (
      <div className="space-y-3">
        <PageHeader title={t('nav.doctemplates')} back={{ to: LIST, label: t('documents.editor.back') }} />
        <Banner kind="error">{errorMessage(query.error, t)}</Banner>
      </div>
    )
  }
  return <TemplateEditor key={query.data.id} template={query.data} />
}

function TemplateEditor({ template }: { template: DocTemplateDetail }) {
  const { t } = useTranslation()
  const readOnly = useWriteBlockReason('documents.update') !== null
  const qc = useQueryClient()
  const caps = useCapabilities()
  const save = useSaveTemplate()
  const [saved, setSaved] = useState<TemplateDraft>(() => toDraft(template))
  const [draft, setDraft] = useState<TemplateDraft>(() => toDraft(template))
  const [seals, setSeals] = useState<Seal[]>(template.seals)
  /** Меняется, когда содержимое пришло с сервера (возврат версии, санитизация): редакторы перечитывают текст. */
  const [revision, setRevision] = useState(0)
  const [tab, setTab] = useState<Tab>('texts')
  const [section, setSection] = useState<Section>('body_html')
  const [showPreview, setShowPreview] = useState(true)
  const [preview, setPreview] = useState<PreviewResult | null>(null)
  const [previewError, setPreviewError] = useState('')
  const [previewBusy, setPreviewBusy] = useState(false)
  const [checklist, setChecklist] = useState<Checklist | undefined>(undefined)
  const [error, setError] = useState('')
  const [nameError, setNameError] = useState('')
  const [pdfBusy, setPdfBusy] = useState(false)
  const editorRef = useRef<RichEditorHandle>(null)
  const previewSeq = useRef(0)
  const catalog = usePlaceholders(draft.kind, draft.language)

  const patch = useMemo(() => diffDraft(saved, draft), [saved, draft])
  const dirty = Object.keys(patch).length > 0
  const update = useCallback((p: Partial<TemplateDraft>) => { setDraft((d) => ({ ...d, ...p })) }, [])
  const setSectionHtml = useCallback((key: Section) => (html: string) => { setDraft((d) => ({ ...d, [key]: html })) }, [])

  const applyServer = (tpl: DocTemplateDetail) => {
    const next = toDraft(tpl)
    setSaved(next)
    setDraft(next)
    setSeals(tpl.seals)
    setRevision((r) => r + 1)
  }

  // --- предпросмотр: из текущего (несохранённого) состояния, с задержкой после правки и по кнопке
  const runPreview = useCallback(() => {
    const seq = ++previewSeq.current
    setPreviewBusy(true)
    previewTemplate(template.id, previewBody(draft, seals)).then(
      (res) => { if (seq === previewSeq.current) { setPreview(res); setPreviewError('') } },
      (e: unknown) => { if (seq === previewSeq.current) setPreviewError(errorMessage(e, t)) },
    ).finally(() => { if (seq === previewSeq.current) setPreviewBusy(false) })
  }, [draft, seals, t, template.id])
  useDebounced(() => { if (showPreview) runPreview() }, [draft, seals, showPreview], PREVIEW_DEBOUNCE_MS)

  // --- чеклист «что должно быть в документе»
  useDebounced(() => {
    checkTemplate({ kind: draft.kind, body_html: draft.body_html, header_html: draft.header_html, footer_html: draft.footer_html })
      .then(setChecklist, () => { setChecklist(undefined) })
  }, [draft.kind, draft.body_html, draft.header_html, draft.footer_html], PREVIEW_DEBOUNCE_MS)

  // --- уход со страницы с несохранёнными правками
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname)
  useEffect(() => {
    if (!dirty) return
    const onUnload = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', onUnload)
    return () => { window.removeEventListener('beforeunload', onUnload) }
  }, [dirty])

  const submit = () => {
    setError('')
    if (!draft.name.trim()) {
      setNameError(t('errors.requiredField'))
      return
    }
    setNameError('')
    if (!dirty) return
    const sent = draft
    save.mutate(
      { id: template.id, body: { ...patch, ...(patch.name !== undefined ? { name: draft.name.trim() } : {}) } },
      {
        onSuccess: (tpl) => {
          const next = toDraft(tpl)
          setSaved(next)
          setDraft(next)
          setSeals(tpl.seals)
          // сервер мог почистить разметку: тогда редакторы показывают сохранённый вариант
          const changed = (['body_html', 'header_html', 'footer_html'] as const).some((k) => next[k] !== sent[k])
          if (changed) setRevision((r) => r + 1)
          pushToast('info', t('documents.editor.saved'))
        },
        onError: (e) => { setError(detail(e, t)) },
      },
    )
  }

  const downloadPdf = async () => {
    setError('')
    setPdfBusy(true)
    const body = previewBody(draft, seals)
    try {
      if (caps.data?.pdf_available) {
        try {
          await saveDownloaded(templatePdf(template.id, body), `${draft.name || template.name}.pdf`)
          return
        } catch {
          // серверный PDF не получился: печатаем вёрстку браузером
        }
      }
      const res = await previewTemplate(template.id, body)
      printHtml(res.html)
    } catch (e) {
      setError(errorMessage(e, t))
    } finally {
      setPdfBusy(false)
    }
  }

  /** «Дописать» из чеклиста: в текст документа на место курсора, иначе - новым абзацем в конец. */
  const insertFromChecklist = (text: string) => {
    if (tab === 'texts' && section === 'body_html' && editorRef.current?.insert(text)) return
    setDraft((d) => ({ ...d, body_html: `${d.body_html}<p>${text}</p>` }))
    setRevision((r) => r + 1)
    setTab('texts')
    setSection('body_html')
  }

  const sectionLabels: Record<Section, string> = {
    body_html: t('documents.editor.body'),
    header_html: t('documents.editor.header'),
    footer_html: t('documents.editor.footer'),
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title={draft.name || template.name}
        back={{ to: LIST, label: t('documents.editor.back') }}
        meta={dirty ? <Badge tone="warning">{t('documents.editor.unsaved')}</Badge> : null}
        actions={
          <>
            <Button icon={showPreview ? PanelRightClose : PanelRightOpen} onClick={() => { setShowPreview(!showPreview) }}>
              {showPreview ? t('documents.editor.hidePreview') : t('documents.editor.showPreview')}
            </Button>
            <Button icon={RefreshCw} disabled={previewBusy} onClick={() => { setShowPreview(true); runPreview() }}>
              {t('documents.editor.preview')}
            </Button>
            <Button icon={Download} disabled={pdfBusy} onClick={() => { void downloadPdf() }}>{t('documents.editor.pdf')}</Button>
            <WriteButton permission="documents.update" variant="primary" icon={Save} disabled={save.isPending || !dirty} onClick={submit}>
              {save.isPending ? t('documents.editor.saving') : t('common.save')}
            </WriteButton>
          </>
        }
      />
      {error ? <Banner kind="error">{error}</Banner> : null}
      <div className={`grid gap-4 ${showPreview ? 'xl:grid-cols-2' : ''}`}>
        <div className="min-w-0 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label={t('documents.templates.name')}
              required
              maxLength={255}
              value={draft.name}
              error={nameError}
              disabled={readOnly}
              onChange={(e) => { update({ name: e.target.value }) }}
            />
            <Select
              label={t('documents.editor.kind')}
              value={draft.kind}
              disabled={readOnly}
              options={DOCUMENT_KINDS.map((k) => ({ value: k, label: t(`documents.kind.${k}`) }))}
              onChange={(v) => { update({ kind: v as DocumentKind }) }}
            />
          </div>
          <ChecklistPanel checklist={checklist} readOnly={readOnly} onInsert={insertFromChecklist} />
          <Tabs
            label={t('documents.editor.tabs')}
            active={tab}
            onChange={(k) => { setTab(k as Tab) }}
            tabs={[
              { key: 'texts', label: t('documents.editor.tabTexts'), icon: Type },
              { key: 'styles', label: t('documents.editor.tabStyles'), icon: Paintbrush },
              { key: 'seals', label: t('documents.editor.tabSeals'), icon: Stamp, count: seals.length },
              { key: 'page', label: t('documents.editor.tabPage'), icon: FileText },
              { key: 'history', label: t('documents.editor.tabHistory'), icon: History },
            ]}
          />
          <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="space-y-3">
            {tab === 'texts' ? (
              <>
                <Tabs
                  label={t('documents.editor.sections')}
                  active={section}
                  onChange={(k) => { setSection(k as Section) }}
                  tabs={[
                    { key: 'body_html', label: sectionLabels.body_html, icon: FileText },
                    { key: 'header_html', label: sectionLabels.header_html, icon: PanelTop },
                    { key: 'footer_html', label: sectionLabels.footer_html, icon: PanelBottom },
                  ]}
                />
                <div role="tabpanel" id={`panel-${section}`} aria-labelledby={`tab-${section}`}>
                  <RichEditor
                    key={`${section}-${String(revision)}`}
                    ref={editorRef}
                    label={sectionLabels[section]}
                    value={draft[section]}
                    onChange={setSectionHtml(section)}
                    catalog={catalog.data}
                    page={draft.page}
                    compact={section !== 'body_html'}
                    readOnly={readOnly}
                  />
                </div>
              </>
            ) : null}
            {tab === 'styles' ? (
              <div className="space-y-1.5">
                <p className="text-sm font-medium">{t('documents.editor.css')}</p>
                <CodeArea label={t('documents.editor.css')} value={draft.css} readOnly={readOnly} className="h-80" onChange={(css) => { update({ css }) }} />
                <p className="text-xs text-muted">{t('documents.editor.cssHint')}</p>
              </div>
            ) : null}
            {tab === 'seals' ? (
              <SealsTab
                templateId={template.id}
                seals={seals}
                readOnly={readOnly}
                onChange={(next) => {
                  setSeals(next)
                  // печати тоже пишут версию-снимок шаблона
                  void qc.invalidateQueries({ queryKey: ['documents', 'versions', template.id] })
                }}
              />
            ) : null}
            {tab === 'page' ? <PageTab draft={draft} readOnly={readOnly} onChange={update} onPage={(page) => { update({ page }) }} /> : null}
            {tab === 'history' ? (
              <HistoryTab
                templateId={template.id}
                dirty={dirty}
                onRestored={(tpl, notice) => { applyServer(tpl); pushToast('info', notice) }}
              />
            ) : null}
          </div>
        </div>
        {showPreview ? (
          <section aria-label={t('documents.editor.previewTitle')} className="min-w-0 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm text-ink">{t('documents.editor.previewTitle')}</h2>
              {previewBusy ? <span className="text-xs text-muted">{t('documents.editor.previewUpdating')}</span> : null}
            </div>
            {previewError ? <Banner kind="error">{previewError}</Banner> : null}
            {preview && preview.missing.length > 0 ? (
              <p className="text-xs text-muted">{t('documents.editor.previewMissing', { names: preview.missing.join(', ') })}</p>
            ) : null}
            <ScaledPreview
              title={t('documents.editor.previewFrame')}
              html={preview?.html ?? ''}
              size={draft.page.size}
              landscape={draft.page.landscape}
            />
          </section>
        ) : null}
      </div>
      <ConfirmDialog
        open={blocker.state === 'blocked'}
        title={t('documents.editor.leaveTitle')}
        message={t('documents.editor.leaveMessage')}
        confirmLabel={t('documents.editor.leave')}
        danger
        onCancel={() => { blocker.reset?.() }}
        onConfirm={() => { blocker.proceed?.() }}
      />
    </div>
  )
}
