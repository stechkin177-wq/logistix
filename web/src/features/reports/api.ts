import { api } from '../../shared/api/client'
import type { FixBody, DriverReportData, Report, ReportField, ReportLine, ReportList, ReportMove, ReportStatus, ReportValues, TripData } from './types'
import type { CurrencyDoubt, CurrencyFixResult } from './types'
import type { Advance, AdvancePurpose, DriverRate, PayrollRow, Period, RatingRow, RatingSettings, TripCost, TripMoney } from './types'

/** returns - сколько раз отчёт возвращали, когда водитель его видел: старый черновик не сдаётся поверх возврата.
 * known_docs - документы отчёта, которые видел водитель: строки невиденного листа сервер не удалит. */
export interface ReportDraft { values: ReportValues; lines: ReportLine[]; known_docs?: number[]; moves?: ReportMove[]; trip_data?: TripData; returns?: number }

/** Остаток при приёмке по валютам: сколько на следующий рейс, сколько сдано в кассу. */
export type Leave = Record<string, { carry: string; desk: string }>

export const getDriverReportForm = (trip: number, signal?: AbortSignal) => api.get<DriverReportData>(`/driver/trips/${String(trip)}/report/`, undefined, { signal })
export const saveDriverReport = (trip: number, body: ReportDraft) => api.put<Report>(`/driver/trips/${String(trip)}/report/`, body)
export const submitDriverReport = (trip: number, body: ReportDraft) => api.post<Report>(`/driver/trips/${String(trip)}/report/submit/`, body)

export const uploadReportDocument = (trip: number, file: Blob, name: string, docType: string, clientId: string) => {
  const form = new FormData()
  form.append('file', file, name)
  form.append('doc_type', docType)
  form.append('client_id', clientId)
  return api.upload<Report>(`/driver/trips/${String(trip)}/report/documents/`, form)
}
export const deleteReportDocument = (trip: number, docId: number) => api.delete<Report>(`/driver/trips/${String(trip)}/report/documents/${String(docId)}/`)
export const getPendingReports = (signal?: AbortSignal) => api.get<{ count: number; trip_id: number | null; overdue?: number; overdue_number?: string; blocked?: boolean }>('/driver/reports/pending/', undefined, { signal })

export const listArchivedReports = (limit: number, signal?: AbortSignal) => api.get<ReportList>('/trip-reports/', { archived: 1, limit }, { signal })
export const archiveReport = (id: number, archived: boolean) => api.post<Report>(`/trip-reports/${String(id)}/archive/`, { archived })
export const listReports = (status: ReportStatus | '', limit: number, signal?: AbortSignal) => api.get<ReportList>('/trip-reports/', status ? { status } : { limit }, { signal })
export const getReport = (id: number, signal?: AbortSignal) => api.get<Report>(`/trip-reports/${String(id)}/`, undefined, { signal })
export const reviewReport = (id: number, body: { decision: 'accept' | 'reject'; note?: string; transfer?: boolean; leave?: Leave }) => api.post<Report & { created: number[] }>(`/trip-reports/${String(id)}/review/`, body)
export const fixReport = (id: number, body: FixBody) => api.post<Report>(`/trip-reports/${String(id)}/fix/`, body)
export const getCurrencyDoubts = (signal?: AbortSignal) => api.get<{ results: CurrencyDoubt[] }>('/trip-reports/currency/', undefined, { signal })
export const fixCurrency = (items: { line: number; currency: string }[]) => api.post<CurrencyFixResult>('/trip-reports/currency/', { items })
export const reportToExpenses = (id: number) => api.post<{ created: number[]; report: Report }>(`/trip-reports/${String(id)}/to-expenses/`)
export const getReportForm = (signal?: AbortSignal) => api.get<{ fields: ReportField[] }>('/trip-reports/form/', undefined, { signal })
export const saveReportForm = (fields: ReportField[]) => api.put<{ fields: ReportField[] }>('/trip-reports/form/', { fields })

const q = (p: Period) => ({ from: p.from, to: p.to })
export const getTripCosts = (p: Period, signal?: AbortSignal) => api.get<{ results: TripCost[] }>('/trip-costs/', q(p), { signal })
export const getTripMoney = (trip: number, signal?: AbortSignal) => api.get<TripMoney>(`/trips/${String(trip)}/money/`, undefined, { signal })
export const getPayroll = (month: string, signal?: AbortSignal) => api.get<{ results: PayrollRow[] }>('/payroll/', { month }, { signal })
/** expected - «к выплате» на экране: если расчёт успел измениться, сервер откажет. */
export const addPayout = (body: { driver: number; month: string; amount: string; expected: string; paid_on: string }) => api.post<{ id: number }>('/driver-payouts/', body)
export const deletePayout = (id: number) => api.delete(`/driver-payouts/${String(id)}/`)
export const getRates = (signal?: AbortSignal) => api.get<{ results: DriverRate[]; currencies: { code: string; name: string }[] }>('/driver-rates/', undefined, { signal })
export const saveRate = (body: { driver: number; currency: string; per_km: string; per_day: string; per_trip: string; since?: string }) => api.put<DriverRate>('/driver-rates/', body)
export const getAdvances = (p: Period, signal?: AbortSignal) => api.get<{ results: Advance[] }>('/driver-advances/', q(p), { signal })
/** Всё выданное водителю по рейсу и отчёт рейса (для экрана рейса на телефоне). */
export const getTripAdvances = (trip: number, signal?: AbortSignal) => api.get<{ results: Advance[] }>('/driver-advances/', { trip }, { signal })
export const listTripReports = (trip: number, signal?: AbortSignal) => api.get<{ results: Report[] }>('/trip-reports/', { trip }, { signal })
export const addAdvance = (body: { driver: number; trip?: number | null; amount: string; currency: string; given_on: string; note: string; purpose: AdvancePurpose }) => api.post<Advance>('/driver-advances/', body)
export const deleteAdvance = (id: number) => api.delete(`/driver-advances/${String(id)}/`)
export const getRating = (p: Period, signal?: AbortSignal) => api.get<{ results: RatingRow[]; settings: RatingSettings }>('/driver-rating/', q(p), { signal })
export const getReportSettings = (signal?: AbortSignal) => api.get<RatingSettings>('/driver-rating/settings/', undefined, { signal })
export const saveRatingSettings = (body: Partial<RatingSettings>) => api.put<RatingSettings>('/driver-rating/settings/', body)

/** Помощник водителя: фраза или голос -> проверенные записи. В отчёт их добавляет телефон. */
export type ChatEntry = ({ type: 'line' } & ReportLine) | ({ type: 'move' } & ReportMove)
export interface ChatReply { heard: string; entries: ChatEntry[]; question: string; options: string[] }
export const askDriverChat = (trip: number, input: { text?: string; audio?: Blob; history: { role: string; text: string }[]; country: string; currency: string }) => {
  const path = `/driver/trips/${String(trip)}/report/chat/`
  const { audio, ...body } = input
  if (!audio) return api.post<ChatReply>(path, body)
  const form = new FormData()
  form.append('audio', audio, 'voice.wav')
  form.append('history', JSON.stringify(body.history))
  form.append('country', body.country)
  form.append('currency', body.currency)
  return api.upload<ChatReply>(path, form)
}
