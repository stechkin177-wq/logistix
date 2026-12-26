import { toNumber } from '../../../shared/format/sum'
import type { ReportDraft } from '../../reports/api'
import type { DriverForm, Report, ReportLine, ReportMove, TripData } from '../../reports/types'
import { newId } from '../offline/store'

/** Записи отчёта на телефоне. key - метка строки в форме: id сервера меняется при каждом сохранении. */
export type DraftLine = ReportLine & { key: string }
export type DraftMove = ReportMove & { key: string }
export interface TripDraft { values: ReportDraft['values']; lines: DraftLine[]; moves: DraftMove[]; trip_data: TripData; known_docs: number[]; /** Сколько возвратов видел водитель. */ returns?: number }

/** Дата телефона, а не UTC: ночью в Казахстане по UTC ещё вчера. */
export function today(): string {
  const d = new Date()
  return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const keyed = <T extends { id?: number; key?: string }>(items: T[]): (T & { key: string })[] => items.map((x) => ({ ...x, key: x.key ?? (x.id === undefined ? newId() : `s${String(x.id)}`) }))
const confirmed = (l: ReportLine): ReportLine => ({ ...l, confirmed: l.confirmed ?? l.driver_confirmed ?? false })
const own = (x: { source?: string; id?: number }) => x.id === undefined || (x.source ?? 'manual') === 'manual'

export const fromReport = (report: Report): TripDraft => ({
  values: report.values ?? {}, lines: keyed((report.lines ?? []).map(confirmed)), moves: keyed(report.moves ?? []),
  trip_data: report.trip_data ?? {}, known_docs: (report.documents ?? []).map((d) => d.id), returns: report.returns_count,
})

/** Правки водителя главнее: свои записи - с телефона; строки листа и остаток прошлого рейса ведёт сервер. */
function mergeItems<T extends { id?: number; source?: string; key: string }>(local: T[], server: T[]): T[] {
  const remote = server.filter((x) => !own(x))
  const ids = new Set(remote.map((x) => x.id))
  const kept = local.filter((x) => own(x) || ids.has(x.id))
  const known = new Set(kept.map((x) => x.id))
  return [...kept, ...remote.filter((x) => !known.has(x.id))]
}

export function mergeDraft(local: TripDraft, report: Report): TripDraft {
  const server = fromReport(report)
  // отчёт без записей о деньгах в ответе (старый кэш) не стирает набранное
  return { ...local, lines: mergeItems(local.lines, server.lines), moves: mergeItems(local.moves, server.moves), known_docs: server.known_docs, returns: server.returns }
}

const strip = <T extends { key: string }>(item: T): Omit<T, 'key'> => { const rest: Partial<T> = { ...item }; delete rest.key; return rest as Omit<T, 'key'> }
export const toBody = (d: TripDraft): ReportDraft => ({ values: d.values, lines: d.lines.map(strip), moves: d.moves.map(strip), trip_data: d.trip_data, known_docs: d.known_docs, returns: d.returns })
export const fromBody = (body: ReportDraft, report: Report): TripDraft => mergeDraft({
  values: body.values, lines: keyed(body.lines.map(confirmed)), moves: keyed(body.moves ?? []), trip_data: body.trip_data ?? {}, known_docs: body.known_docs ?? [],
}, report)

/** Сумма для сервера: «1 200,5» -> «1200.50». Пусто, ноль и минус - null. */
export function amountOf(text: string): string | null {
  const n = toNumber(text)
  return n !== null && n > 0 && n < 1e9 ? n.toFixed(2) : null
}

/** Валюты рейса: всё, что водитель получал, менял и тратил. */
export function usedCurrencies(d: TripDraft, order: string[]): string[] {
  const used = new Set<string>()
  for (const m of d.moves) { used.add(m.currency); if (m.to_currency) used.add(m.to_currency) }
  for (const l of d.lines) if (!l.fuel_card) used.add(l.currency)
  for (const c of Object.keys(d.trip_data.remaining ?? {})) used.add(c)
  return [...order.filter((c) => used.has(c)), ...[...used].filter((c) => !order.includes(c))]
}

/** Валюта и страна новой записи - как в прошлой. */
export function lastUsed(d: TripDraft, form: DriverForm, currencies: string[]): { currency: string; country: string } {
  const line = [...d.lines].reverse().find(own)
  const route = d.trip_data.route ?? []
  const valid = (c?: string) => (c && currencies.includes(c) ? c : undefined)
  return {
    currency: valid(line?.currency) ?? valid(form.last_currency) ?? currencies[0] ?? 'KZT',
    country: route[route.length - 1]?.country ?? line?.country ?? form.countries[0]?.code ?? '',
  }
}

/** Запись в другой стране - значит, водитель переехал: дни в стране потом посчитаются сами. */
export function withStop(data: TripData, country: string, on: string): TripData {
  if (!country) return data
  const route = [...(data.route ?? [])].sort((a, b) => a.on.localeCompare(b.on))
  const before = route.filter((x) => x.on <= on)
  if (before[before.length - 1]?.country === country) return data
  const rest = route.filter((x) => x.on > on)
  // следующая точка той же страны теперь лишняя
  if (rest[0]?.country === country) rest.shift()
  return { ...data, route: [...before, { country, on }, ...rest] }
}

/** Запись другой страны убрали, и больше в этой стране ничего нет: точка маршрута, которую она добавила, лишняя. */
export function withoutStop(data: TripData, removed: ReportLine | undefined, left: ReportLine[]): TripData {
  const country = removed?.country
  if (!country || left.some((l) => l.country === country)) return data
  const route = (data.route ?? []).filter((x) => x.country !== country || x.on !== removed.spent_on)
    .sort((a, b) => a.on.localeCompare(b.on)).filter((x, i, all) => all[i - 1]?.country !== x.country)
  return { ...data, route }
}

const DAY = 86_400_000
/** То же правило, что на сервере (trip_data.route_days): день границы - уже в новой стране. */
export function routeDays(route: TripData['route'], start: string, end: string): Record<string, number> {
  const steps = [...(route ?? [])].sort((a, b) => a.on.localeCompare(b.on))
  if (steps.length === 0 || !end) return {}
  if (start && steps[0]) steps[0] = { ...steps[0], on: start }
  const out: Record<string, number> = {}
  steps.forEach((step, i) => {
    const until = steps[i + 1] ? Date.parse(steps[i + 1]?.on ?? '') : Date.parse(end) + DAY
    const days = Math.round((until - Date.parse(step.on)) / DAY)
    if (days > 0) out[step.country] = (out[step.country] ?? 0) + days
  })
  return out
}

export const daysBetween = (start: string, end: string): number => (start && end ? Math.max(Math.round((Date.parse(end) - Date.parse(start)) / DAY) + 1, 0) : 0)

/** Похоже, та же трата уже есть на листе: дата, валюта и сумма совпали. */
export const isDuplicate = (line: ReportLine, lines: ReportLine[]): boolean =>
  own(line) && lines.some((s) => s.source === 'sheet' && s.spent_on === line.spent_on && s.currency === line.currency && toNumber(s.amount) === toNumber(line.amount))
export const isDoubt = (l: ReportLine): boolean => (l.flags ?? []).length > 0 && !l.confirmed

export type Group = 'expense' | 'fuel' | 'card' | 'money' | 'exchange'
export const lineGroup = (l: ReportLine): Group => (l.kind === 'expense' ? 'expense' : l.fuel_card ? 'card' : 'fuel')
export const moveGroup = (m: ReportMove): Group => (m.kind === 'exchange' ? 'exchange' : 'money')

/** Чем водитель пользуется чаще - ближе: сначала слова этого рейса, затем подсказки компании. */
export function chipsOf(d: TripDraft, form: DriverForm): string[] {
  const seen = new Set<string>()
  const recent = d.lines.filter((l) => own(l) && l.kind === 'expense' && l.note).map((l) => l.note).reverse()
  return [...recent, ...form.chips].filter((x) => {
    const low = x.toLowerCase()
    if (seen.has(low) || x.length > 40) return false
    seen.add(low)
    return true
  }).slice(0, 6)
}
