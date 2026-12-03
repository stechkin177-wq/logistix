import { api } from '../../shared/api/client'
import type { DriverReportData, Report, ReportField, ReportLine, ReportList, ReportStatus, ReportValues } from './types'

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
