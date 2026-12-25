import { safeFilename } from '../../shared/api/filename'
import { saveBlob } from '../../shared/api/saveBlob'
import { downloadIssued, saveDownloaded } from './api'
import { pdfMaker } from './pdf'
import type { IssuedDocument } from './types'

/**
 * Скачать PDF выданного документа: серверный (Gotenberg), если он есть; иначе - или при его сбое - файл собирается
 * в браузере из готовой страницы документа. Окно печати при скачивании не открывается.
 */
export async function downloadIssuedPdf(doc: Pick<IssuedDocument, 'id' | 'number' | 'format'>, serverPdf: boolean): Promise<void> {
  const name = safeFilename(null, `${doc.number || String(doc.id)}.pdf`)
  if (serverPdf) {
    try {
      await saveDownloaded(downloadIssued(doc.id, 'pdf'), name)
      return
    } catch (error) {
      // у прежних (DOCX) версий собирать не из чего: ошибку сервера показываем как есть
      if (doc.format !== 'html') throw error
    }
  }
  const { blob } = await downloadIssued(doc.id, 'html')
  saveBlob(await pdfMaker.make(await blob.text()), name)
}
