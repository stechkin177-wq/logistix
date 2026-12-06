import { useTranslation } from 'react-i18next'
import { useFormat } from '../../shared/format/useFormat'

/** +77011112233 -> «+7 701 111 22 33»; чужой формат остаётся как есть. */
export function formatPhone(phone: string | null | undefined): string {
  const value = (phone ?? '').trim()
  const digits = value.replace(/\D/g, '')
  if (/^\+?7\d{10}$/.test(value.replace(/[\s()-]/g, ''))) {
    return `+7 ${digits.slice(1, 4)} ${digits.slice(4, 7)} ${digits.slice(7, 9)} ${digits.slice(9, 11)}`
  }
  return value
}

/** Совпадение строки поиска с именем или телефоном (телефон - по цифрам, без пробелов и скобок). */
export function matchesPerson(person: { name: string; phone: string }, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  if (person.name.toLowerCase().includes(q)) return true
  const digits = q.replace(/\D/g, '')
  return digits.length > 0 && person.phone.replace(/\D/g, '').includes(digits)
}

/** Разбить текст на обычные куски, ссылки и упоминания (@Имя - только для позванных). */
export type Part = { kind: 'text' | 'link' | 'mention'; text: string }

const URL_RE = /https?:\/\/[^\s<>"')]+/g

function linkify(text: string): Part[] {
  const parts: Part[] = []
  let last = 0
  for (const m of text.matchAll(URL_RE)) {
    const at = m.index
    if (at > last) parts.push({ kind: 'text', text: text.slice(last, at) })
    parts.push({ kind: 'link', text: m[0] })
    last = at + m[0].length
  }
  if (last < text.length) parts.push({ kind: 'text', text: text.slice(last) })
  return parts
}

export function splitMessage(text: string, mentioned: string[]): Part[] {
  if (mentioned.length === 0) return linkify(text)
  const parts: Part[] = []
  let rest = text
  for (;;) {
    const hit = mentioned
      .map((name) => ({ name, at: rest.indexOf(`@${name}`) }))
      .filter((m) => m.at >= 0)
      .sort((a, b) => a.at - b.at || b.name.length - a.name.length)[0]
    if (!hit) break
    if (hit.at > 0) parts.push(...linkify(rest.slice(0, hit.at)))
    parts.push({ kind: 'mention', text: `@${hit.name}` })
    rest = rest.slice(hit.at + hit.name.length + 1)
  }
  if (rest) parts.push(...linkify(rest))
  return parts
}

/** Время, день и подписи дат в часовом поясе компании и на языке интерфейса. */
export function useClock() {
  const { tz, date } = useFormat()
  const { t, i18n } = useTranslation()
  const locale = i18n.language === 'kk' ? 'kk-KZ' : 'ru-RU'
  const time = (iso: string) => new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: tz }).format(new Date(iso))
  const dayKey = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(iso))
  const today = dayKey(new Date().toISOString())
  const yesterday = dayKey(new Date(new Date().getTime() - 86_400_000).toISOString())
  /** Подпись дня-разделителя: «Сегодня», «Вчера» или дата. */
  const dayLabel = (iso: string) => {
    const key = dayKey(iso)
    return key === today ? t('messenger.today') : key === yesterday ? t('messenger.yesterday') : date(iso)
  }
  /** В списке разговоров: сегодня - время, иначе дата. */
  const listStamp = (iso: string) => (dayKey(iso) === today ? time(iso) : date(iso))
  return { time, dayKey, dayLabel, listStamp }
}
