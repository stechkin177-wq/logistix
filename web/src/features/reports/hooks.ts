import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getDriverReportForm, getReport, getReportForm, listReports, reportToExpenses, reviewReport, saveDriverReport, saveReportForm, submitDriverReport, type ReportDraft } from './api'
import type { ReportField, ReportStatus } from './types'
import { addAdvance, deleteAdvance, getAdvances, getPayroll, getRates, getRating, getTripCosts, saveRate, saveRatingSettings } from './api'
import type { Period } from './types'

export const useDriverReportForm = (trip: number) => useQuery({ queryKey: ['driver', 'trip-report', trip], networkMode: 'offlineFirst', queryFn: ({ signal }) => getDriverReportForm(trip, signal) })
export function useSaveDriverReport(trip: number, submit: boolean) {
  const qc = useQueryClient()
  return useMutation({
    networkMode: 'always', // без связи не «пауза», а сразу ошибка сети: отчёт уходит в офлайн-очередь
    mutationFn: (body: ReportDraft) => (submit ? submitDriverReport(trip, body) : saveDriverReport(trip, body)),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['driver', 'trip-report', trip] }),
  })
}

export const useReports = (status: ReportStatus | '') => useQuery({ queryKey: ['trip-reports', 'list', status], queryFn: ({ signal }) => listReports(status, signal) })
export const useReport = (id: number | null) => useQuery({ queryKey: ['trip-reports', 'one', id], queryFn: ({ signal }) => getReport(id ?? 0, signal), enabled: id !== null })
function useReportMutation<T, R>(fn: (v: T) => Promise<R>) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: ['trip-reports'] }) })
}
export const useReview = () => useReportMutation(({ id, ...body }: { id: number; decision: 'accept' | 'reject'; note?: string }) => reviewReport(id, body))
export const useToExpenses = () => useReportMutation((id: number) => reportToExpenses(id))
export const useReportForm = () => useQuery({ queryKey: ['trip-reports', 'form'], queryFn: ({ signal }) => getReportForm(signal) })
export const useSaveReportForm = () => {
  const qc = useQueryClient()
  return useMutation({ mutationFn: (fields: ReportField[]) => saveReportForm(fields), onSuccess: () => qc.invalidateQueries({ queryKey: ['trip-reports'] }) })
}

export const useTripCosts = (p: Period) => useQuery({ queryKey: ['trip-reports', 'costs', p], queryFn: ({ signal }) => getTripCosts(p, signal) })
export const usePayroll = (p: Period) => useQuery({ queryKey: ['trip-reports', 'payroll', p], queryFn: ({ signal }) => getPayroll(p, signal) })
export const useRates = () => useQuery({ queryKey: ['trip-reports', 'rates'], queryFn: ({ signal }) => getRates(signal) })
export const useAdvances = (p: Period) => useQuery({ queryKey: ['trip-reports', 'advances', p], queryFn: ({ signal }) => getAdvances(p, signal) })
export const useRating = (p: Period) => useQuery({ queryKey: ['trip-reports', 'rating', p], queryFn: ({ signal }) => getRating(p, signal) })
export const useSaveRate = () => useReportMutation(saveRate)
export const useAddAdvance = () => useReportMutation(addAdvance)
export const useDeleteAdvance = () => useReportMutation(deleteAdvance)
export const useSaveRatingSettings = () => useReportMutation(saveRatingSettings)
