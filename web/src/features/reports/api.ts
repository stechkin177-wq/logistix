import { api } from '../../shared/api/client'
import type { DriverReportData, Report, ReportField, ReportLine, ReportList, ReportStatus, ReportValues } from './types'
import type { Advance, DriverRate, PayrollRow, Period, RatingRow, RatingSettings, TripCost } from './types'

export interface ReportDraft { values: ReportValues; lines: ReportLine[] }

export const getDriverReportForm = (trip: number, signal?: AbortSignal) => api.get<DriverReportData>(`/driver/trips/${String(trip)}/report/`, undefined, { signal })
export const saveDriverReport = (trip: number, body: ReportDraft) => api.put<Report>(`/driver/trips/${String(trip)}/report/`, body)
export const submitDriverReport = (trip: number, body: ReportDraft) => api.post<Report>(`/driver/trips/${String(trip)}/report/submit/`, body)

export const listReports = (status: ReportStatus | '', signal?: AbortSignal) => api.get<ReportList>('/trip-reports/', status ? { status } : undefined, { signal })
export const getReport = (id: number, signal?: AbortSignal) => api.get<Report>(`/trip-reports/${String(id)}/`, undefined, { signal })
export const reviewReport = (id: number, body: { decision: 'accept' | 'reject'; note?: string }) => api.post<Report>(`/trip-reports/${String(id)}/review/`, body)
export const reportToExpenses = (id: number) => api.post<{ created: number[]; report: Report }>(`/trip-reports/${String(id)}/to-expenses/`)
export const getReportForm = (signal?: AbortSignal) => api.get<{ fields: ReportField[] }>('/trip-reports/form/', undefined, { signal })
export const saveReportForm = (fields: ReportField[]) => api.put<{ fields: ReportField[] }>('/trip-reports/form/', { fields })

const q = (p: Period) => ({ from: p.from, to: p.to })
export const getTripCosts = (p: Period, signal?: AbortSignal) => api.get<{ results: TripCost[] }>('/trip-costs/', q(p), { signal })
export const getPayroll = (p: Period, signal?: AbortSignal) => api.get<{ results: PayrollRow[] }>('/payroll/', q(p), { signal })
export const getRates = (signal?: AbortSignal) => api.get<{ results: DriverRate[]; currencies: { code: string; name: string }[] }>('/driver-rates/', undefined, { signal })
export const saveRate = (body: { driver: number; currency: string; per_km: string; per_day: string; per_trip: string }) => api.put<DriverRate>('/driver-rates/', body)
export const getAdvances = (p: Period, signal?: AbortSignal) => api.get<{ results: Advance[] }>('/driver-advances/', q(p), { signal })
export const addAdvance = (body: { driver: number; trip?: number | null; amount: string; currency: string; given_on: string; note: string }) => api.post<Advance>('/driver-advances/', body)
export const deleteAdvance = (id: number) => api.delete(`/driver-advances/${String(id)}/`)
export const getRating = (p: Period, signal?: AbortSignal) => api.get<{ results: RatingRow[]; settings: RatingSettings }>('/driver-rating/', q(p), { signal })
export const saveRatingSettings = (body: RatingSettings) => api.put<RatingSettings>('/driver-rating/settings/', body)
