import { downloadIssued, issueDocument, listIssued } from '../documents/api'
import type { IssuedDocument } from '../documents/types'
import type { Invoice } from './types'

/**
 * Печатная форма счёта: берём последнюю выданную после последней правки счёта, иначе выдаём новую
 * (язык - из счёта; «без печатей» сервер учитывает сам). Так «Печать», «Скачать» и «Отправить» не плодят документы.
 */
export async function ensureInvoiceDocument(invoice: Invoice): Promise<IssuedDocument> {
  const found = await listIssued({ invoice: invoice.id, kind: 'invoice_print', date_from: '', date_to: '', search: '', page: 1, pageSize: 1 })
  const latest = found.results[0]
  if (latest && (!invoice.updated_at || latest.created_at >= invoice.updated_at)) return latest
  return issueDocument({ kind: 'invoice_print', invoice: invoice.id, ...(invoice.language ? { language: invoice.language } : {}) })
}

/** Текст готовой страницы документа (для печати браузером). */
export async function invoiceHtml(doc: IssuedDocument): Promise<string> {
  const { blob } = await downloadIssued(doc.id, 'html')
  return blob.text()
}
