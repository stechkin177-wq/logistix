import { documentForInvoice, downloadIssued, getInvoiceDoc } from '../documents/api'
import type { IssuedDocument } from '../documents/types'
import type { Invoice } from './types'

/** Документ счёта и его состояние: правили ли текст руками и разошёлся ли он со счётом. */
export interface InvoiceDocument {
  doc: IssuedDocument
  manualEdited: boolean
  stale: boolean
}

/**
 * Печатная форма счёта: один документ на счёт. Сервер находит его или создаёт; нетронутый руками документ
 * при изменении счёта пересобирается сам, правленый - остаётся, и расхождение видно на странице документа.
 * Так «Печать», «Скачать» и «Отправить» не плодят документы.
 */
export async function ensureInvoiceDocument(invoice: Invoice): Promise<InvoiceDocument> {
  const ref = await documentForInvoice(invoice.id)
  const doc = await getInvoiceDoc(ref.id)
  return { doc, manualEdited: ref.manual_edited, stale: ref.stale }
}

/** Текст готовой страницы документа (для печати браузером). */
export async function invoiceHtml(doc: IssuedDocument): Promise<string> {
  const { blob } = await downloadIssued(doc.id, 'html')
  return blob.text()
}
