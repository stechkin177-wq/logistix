export const DOCUMENT_KINDS = ['contract', 'order_request', 'carrier_order', 'act', 'invoice_print', 'cmr', 'letter', 'reconcile_act'] as const
export type DocumentKind = (typeof DOCUMENT_KINDS)[number]

export const TEMPLATE_LANGUAGES = ['ru', 'kk'] as const

export const PAGE_SIZES = ['A4', 'A5', 'Letter'] as const
export type PageSize = (typeof PAGE_SIZES)[number]

export interface UserRef { id: number; full_name: string }

export interface PageSettings {
  size: PageSize
  landscape: boolean
  margin_top_mm: number
  margin_right_mm: number
  margin_bottom_mm: number
  margin_left_mm: number
}

export interface Seal {
  id: number
  name: string
  x_mm: number
  y_mm: number
  width_mm: number
  enabled_default: boolean
  content_type: string
}

/** Строка списка шаблонов (GET templates/): без больших полей. */
export interface DocTemplate {
  id: number
  kind: DocumentKind
  name: string
  language: string
  /** «Шаблон по умолчанию»: один на вид+язык. */
  is_active: boolean
  versions_count: number
  /** Число печатей и подписей шаблона. */
  seals_count?: number
  updated_at: string
}

/** Шаблон целиком (GET templates/{id}/). */
export interface DocTemplateDetail extends DocTemplate {
  body_html: string
  header_html: string
  footer_html: string
  css: string
  page: PageSettings
  seals: Seal[]
}

/** Изменяемые поля шаблона (PATCH и тело предпросмотра). */
export interface TemplateDraft {
  name: string
  kind: DocumentKind
  language: string
  is_active: boolean
  body_html: string
  header_html: string
  footer_html: string
  css: string
  page: PageSettings
}

export type TemplatePatch = Partial<TemplateDraft>

export interface PreviewPayload extends Partial<Omit<TemplateDraft, 'is_active'>> {
  seals?: number[]
}

export interface PreviewResult { html: string; missing: string[] }

export interface PlaceholderItem { name: string; label: string; example?: string }
export interface PlaceholderGroup { key: string; label: string; items: PlaceholderItem[] }
export interface PlaceholderTable { name: string; label: string; fields: { name: string; label: string }[] }
export interface PlaceholderCatalog { groups: PlaceholderGroup[]; tables: PlaceholderTable[] }

export interface ChecklistItem { key: string; title: string; hint: string; ok: boolean; insert: string | null }
export interface Checklist { items: ChecklistItem[]; ok_count: number; total: number }

export interface TemplateVersion {
  id: number
  number: number
  created_at: string
  created_by: UserRef | null
  is_starter: boolean
  is_current: boolean
  summary: string
}

export interface IssuedDocument {
  id: number
  kind: DocumentKind
  number: string
  issue_date: string
  language: string
  /** Вторая сторона документа: клиент, перевозчик договора-заявки или адресат письма. */
  party?: string
  client: { id: number; name: string } | null
  order: { id: number; number: string } | null
  trip: { id: number; number: string } | null
  invoice: { id: number; number: string } | null
  /** Универсальный субъект документа (например, drivers.driver); null у документов без субъекта. */
  subject_type?: string | null
  subject_id?: number | null
  template_version: { id: number; number: number; template: number }
  /** Название шаблона, по которому выдан документ. */
  template_name?: string
  /** html - новая версия шаблона (печать/PDF), docx - прежняя версия (DOCX/PDF). Нет поля - считаем docx. */
  format?: 'html' | 'docx'
  /** Название и признак «текст правили руками» (печатная форма счёта). */
  title?: string
  manual_edited?: boolean
  created_by: UserRef | null
  created_at: string
}

export interface IssuedFilters {
  /** Привязка к записи (сервер уже фильтрует по ним): документы заказа, рейса или клиента. */
  order?: number
  trip?: number
  client?: number
  invoice?: number
  /** Не показывать документы вкладки «Документы» заказа (карточка контрагента). */
  without_order_docs?: boolean
  kind: DocumentKind | ''
  date_from: string
  date_to: string
  search: string
  page: number
  pageSize: number
}

/** Источник документа: ровно одно поле (письмо можно привязать к заказу). */
export interface IssueSource {
  client?: number
  order?: number
  trip?: number
  invoice?: number
  /** Универсальный субъект поставщика модуля (например, drivers.driver, fleet.vehicle). */
  subject_type?: string
  subject_id?: number
  /** Параметры выдачи по субъекту поставщика (например, период и валюта акта сверки). */
  params?: Record<string, string>
}

export interface LetterPayload { recipient: string; subject: string; body: string }

export interface IssuePayload extends IssueSource {
  kind: DocumentKind
  letter?: LetterPayload
  language?: string
  /** Конкретный шаблон вместо активного (того же вида). */
  template?: number
  /** Включённые печати; без поля - печати «по умолчанию». */
  seals?: number[]
}

export interface Capabilities { pdf_available: boolean }

export type FileFormat = 'docx' | 'pdf' | 'html'

/** Страница «Документ» (печатная форма счёта): текст, стили и признаки расхождения со счётом. */
export interface InvoiceDocContent extends IssuedDocument {
  title: string
  body_html: string
  header_html: string
  footer_html: string
  /** Собственные стили документа (к стилям шаблона). */
  css: string
  page: PageSettings
  manual_edited: boolean
  /** Счёт изменился после сборки текста документа. */
  stale: boolean
  edited_at: string | null
  edited_by: UserRef | null
}

export interface InvoiceDocSave {
  title?: string
  number?: string
  body_html?: string
  header_html?: string
  footer_html?: string
  css?: string
}

export interface InvoiceDocRevision {
  id: number
  number: number
  kind: 'created' | 'edited' | 'regenerated' | 'restored'
  summary: string
  title: string
  doc_number: string
  body_html: string
  header_html: string
  footer_html: string
  css: string
  created_at: string
  created_by: UserRef | null
}

export interface InvoiceDocRef { id: number; created: boolean; manual_edited: boolean; stale: boolean }
