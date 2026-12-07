const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Обычный текст -> HTML письма: пустая строка разделяет абзацы, перенос строки - <br>. */
export function textToHtml(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .filter((p) => p.trim() !== '')
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('')
}

/** Подпись ящика внизу нового письма (пусто, если подписи нет). */
export const signatureHtml = (signature: string): string => (signature.trim() === '' ? '' : `<p></p>${textToHtml(signature)}`)

/** Заменяет прежнюю подпись на новую (при смене «От кого»); если прежней в тексте уже нет, письмо не трогаем. */
export function swapSignature(html: string, oldSignature: string, newSignature: string): string {
  const prev = signatureHtml(oldSignature)
  const next = signatureHtml(newSignature)
  if (prev === '') return html === '' ? next : html.includes(next) || next === '' ? html : html + next
  return html.includes(prev) ? html.replace(prev, next) : html
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} Б`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} КБ`
  return `${(bytes / 1024 / 1024).toFixed(1)} МБ`
}

export const splitAddresses = (raw: string): string[] => raw.split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean)
