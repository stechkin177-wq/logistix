import { api } from '../../shared/api/client'
import { safeFilename } from '../../shared/api/filename'
import { saveBlob } from '../../shared/api/saveBlob'
import type { Paginated } from '../../shared/ui/Pagination'
import type {
  Capabilities, Checklist, InvoiceDocContent, InvoiceDocRef, InvoiceDocRevision, InvoiceDocSave, DocTemplate, DocTemplateDetail, DocumentKind, FileFormat, IssuedDocument, IssuedFilters,
  IssuePayload, PlaceholderCatalog, PreviewPayload, PreviewResult, Seal, TemplatePatch, TemplateVersion,
} from './types'

const T = '/documents/templates/'
const tpl = (id: number) => `${T}${String(id)}/`

export const listTemplates = (signal?: AbortSignal) => api.get<DocTemplate[]>(T, undefined, { signal })
export const getTemplate = (id: number, signal?: AbortSignal) => api.get<DocTemplateDetail>(tpl(id), undefined, { signal })
export const createTemplate = (body: { kind: DocumentKind; name: string; language: string }) => api.post<DocTemplateDetail>(T, body)
export const patchTemplate = (id: number, body: TemplatePatch) => api.patch<DocTemplateDetail>(tpl(id), body)
export const deleteTemplate = (id: number) => api.delete(tpl(id))
export const resetTemplate = (id: number) => api.post<DocTemplateDetail>(`${tpl(id)}reset/`, {})

export const getPlaceholders = (kind: DocumentKind, language: string, signal?: AbortSignal) =>
  api.get<PlaceholderCatalog>(`${T}placeholders/`, { kind, language }, { signal })

/** Предпросмотр из текущего (несохранённого) состояния редактора; id = null - новый шаблон (kind обязателен). */
export const previewTemplate = (id: number | null, body: PreviewPayload) =>
  api.post<PreviewResult>(id === null ? `${T}preview/` : `${tpl(id)}preview/`, body)

/**
 * Серверный PDF шаблона (тестовые данные). В контракте API его нет: вызывается только при pdf_available,
 * любой сбой - и редактор печатает предпросмотр браузером.
 */
export const templatePdf = (id: number | null, body: PreviewPayload) =>
  api.downloadPost(id === null ? `${T}preview/` : `${tpl(id)}preview/`, body, { format: 'pdf' })

export const checkTemplate = (body: { kind: DocumentKind; body_html: string; header_html: string; footer_html: string }) =>
  api.post<Checklist>(`${T}checklist/`, body)

export const listVersions = (id: number, signal?: AbortSignal) => api.get<TemplateVersion[]>(`${tpl(id)}versions/`, undefined, { signal })
export const restoreVersion = (id: number, number: number) =>
  api.post<DocTemplateDetail>(`${tpl(id)}versions/${String(number)}/restore/`, {})

export interface SealFields { name: string; x_mm: number; y_mm: number; width_mm: number; enabled_default: boolean }

export function uploadSeal(id: number, file: File, fields: SealFields) {
  const form = new FormData()
  form.append('file', file)
  form.append('name', fields.name)
  form.append('x_mm', String(fields.x_mm))
  form.append('y_mm', String(fields.y_mm))
  form.append('width_mm', String(fields.width_mm))
  form.append('enabled_default', fields.enabled_default ? 'true' : 'false')
  return api.upload<Seal>(`${tpl(id)}seals/`, form)
}
export const patchSeal = (id: number, sealId: number, body: Partial<SealFields>) =>
  api.patch<Seal>(`${tpl(id)}seals/${String(sealId)}/`, body)
export const deleteSeal = (id: number, sealId: number) => api.delete(`${tpl(id)}seals/${String(sealId)}/`)
export const sealImage = (id: number, sealId: number, signal?: AbortSignal) =>
  api.download(`${tpl(id)}seals/${String(sealId)}/image/`, undefined, { signal })

export const listIssued = (f: IssuedFilters, signal?: AbortSignal) =>
  api.get<Paginated<IssuedDocument>>(
    '/documents/issued/',
    {
      order: f.order,
      trip: f.trip,
      client: f.client,
      invoice: f.invoice,
      without_order_docs: f.without_order_docs ? '1' : undefined,
      kind: f.kind || undefined,
      date_from: f.date_from || undefined,
      date_to: f.date_to || undefined,
      search: f.search || undefined,
      page: f.page,
      page_size: f.pageSize,
    },
    { signal },
  )
export const issueDocument = (body: IssuePayload) => api.post<IssuedDocument>('/documents/issued/', body)
export const downloadIssued = (issuedId: number, format: FileFormat) =>
  api.download(`/documents/issued/${String(issuedId)}/download/`, { format })
export const getCapabilities = (signal?: AbortSignal) => api.get<Capabilities>('/documents/capabilities/', undefined, { signal })

/** Скачивание с авторизацией: имя файла берётся из Content-Disposition ответа. */
export async function saveDownloaded(request: Promise<{ blob: Blob; filename: string | null }>, fallback: string): Promise<void> {
  const { blob, filename } = await request
  saveBlob(blob, safeFilename(filename, fallback))
}

const issued = (id: number) => `/documents/issued/${String(id)}/`

/** Печатная форма счёта: найти документ счёта или создать (одна на счёт). */
export const documentForInvoice = (invoice: number) => api.post<InvoiceDocRef>('/documents/issued/for-invoice/', { invoice })
export const getInvoiceDoc = (id: number, signal?: AbortSignal) => api.get<InvoiceDocContent>(`${issued(id)}content/`, undefined, { signal })
export const saveInvoiceDoc = (id: number, body: InvoiceDocSave) => api.put<InvoiceDocContent>(`${issued(id)}content/`, body)
export const resetInvoiceDoc = (id: number) => api.post<InvoiceDocContent>(`${issued(id)}reset/`, {})
export const listInvoiceDocRevisions = (id: number, signal?: AbortSignal) => api.get<InvoiceDocRevision[]>(`${issued(id)}revisions/`, undefined, { signal })
export const restoreInvoiceDocRevision = (id: number, number: number) =>
  api.post<InvoiceDocContent>(`${issued(id)}revisions/${String(number)}/restore/`, {})
export const previewInvoiceDoc = (id: number, body: InvoiceDocSave & { revision?: number }) =>
  api.post<{ html: string }>(`${issued(id)}preview/`, body)
export const deleteInvoiceDoc = (id: number) => api.delete(issued(id))
