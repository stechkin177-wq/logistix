import type { TFunction } from 'i18next'
import type { IssuedDocument } from './types'

/** «Акт АКТ-2026-00001»; вид не повторяется, если номер с него и начинается («CMR-2026-00001»). */
export function documentName(t: TFunction, doc: Pick<IssuedDocument, 'kind' | 'number'>): string {
  const kind = t(`documents.kind.${doc.kind}`)
  return doc.number.startsWith(kind) ? doc.number : `${kind} ${doc.number}`.trim()
}
