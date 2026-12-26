import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { deleteReportDocument, fixReport, getDriverReportForm, getPendingReports, getReport, uploadReportDocument, getReportForm, listReports, reportToExpenses, reviewReport, saveDriverReport, saveReportForm, submitDriverReport, type ReportDraft } from './api'
import type { Leave } from './api'
import type { FixBody, ReportField, ReportStatus } from './types'
import { archiveReport, listArchivedReports } from './api'
import { fixCurrency, getCurrencyDoubts } from './api'
import { addAdvance, addPayout, deleteAdvance, deletePayout, getAdvances, getPayroll, getRates, getReportSettings, getTripMoney, saveRate, saveRatingSettings } from './api'
import type { Period } from './types'
import { useSession } from '../../shared/auth/useSession'
import type { ToastMeta } from '../../shared/ui/mutationToast'

export const useDriverReportForm = (trip: number) => useQuery({ queryKey: ['driver', 'trip-report', trip], networkMode: 'offlineFirst', queryFn: ({ signal }) => getDriverReportForm(trip, signal) })
export function useSaveDriverReport(trip: number, submit: boolean) {
  const qc = useQueryClient()
  return useMutation({
    meta: { toast: () => (submit ? 'toasts.reports.sent' : 'toasts.reports.draftSaved') },
    networkMode: 'always', // без связи не «пауза», а сразу ошибка сети: отчёт уходит в офлайн-очередь
    mutationFn: (body: ReportDraft) => (submit ? submitDriverReport(trip, body) : saveDriverReport(trip, body)),
    onSuccess: () => refreshDriverReport(qc, trip),
  })
}

const refreshDriverReport = (qc: ReturnType<typeof useQueryClient>, trip: number) => Promise.all([
  qc.invalidateQueries({ queryKey: ['driver', 'trip-report', trip] }),
  qc.invalidateQueries({ queryKey: ['driver', 'trips'] }),
  qc.invalidateQueries({ queryKey: ['driver', 'reports-pending'] }),
])

/** Фото листа или чека в отчёт по рейсу: лист читается сразу, строки приходят в ответе. */
export function useUploadReportDocument(trip: number) {
  const qc = useQueryClient()
  return useMutation({
    meta: { toast: 'toasts.reports.photoAdded' },
    networkMode: 'always',
    mutationFn: ({ file, name, docType, clientId }: { file: Blob; name: string; docType: string; clientId: string }) => uploadReportDocument(trip, file, name, docType, clientId),
    onSuccess: () => refreshDriverReport(qc, trip),
  })
}

export function useDeleteReportDocument(trip: number) {
  const qc = useQueryClient()
  return useMutation({
    meta: { toast: 'toasts.reports.photoRemoved' },
    mutationFn: (docId: number) => deleteReportDocument(trip, docId),
    onSuccess: () => refreshDriverReport(qc, trip),
  })
}

export const usePendingReports = (enabled = true) => useQuery({ queryKey: ['driver', 'reports-pending'], queryFn: ({ signal }) => getPendingReports(signal), enabled, staleTime: 60_000 })

/** Ждущие решения приходят целиком, принятые - первыми limit штук. */
export const useReports = (status: ReportStatus | '', enabled = true, limit = 10) => useQuery({ queryKey: ['trip-reports', 'list', status, limit], queryFn: ({ signal }) => listReports(status, limit, signal), enabled, placeholderData: keepPreviousData })
export const useArchivedReports = (enabled: boolean, limit = 10) => useQuery({ queryKey: ['trip-reports', 'list', 'archived', limit], queryFn: ({ signal }) => listArchivedReports(limit, signal), enabled, placeholderData: keepPreviousData })
/** Отчёты, которые ждут проверки (кто может их проверять): значок внизу телефона и «Требует решения». */
export function useReportsToCheck() {
  const { hasModule, hasPermission } = useSession()
  return useReports('submitted', hasModule('drivers') && hasPermission('ocr.view')).data?.results ?? []
}
export const useReport = (id: number | null) => useQuery({ queryKey: ['trip-reports', 'one', id], queryFn: ({ signal }) => getReport(id ?? 0, signal), enabled: id !== null })
/** wide - меняются деньги: финансы, рейсы и заказы на экранах тоже обновляются. */
function useReportMutation<T, R>(fn: (v: T) => Promise<R>, toast?: ToastMeta, wide = false) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: fn, meta: { toast }, onSuccess: () => qc.invalidateQueries(wide ? {} : { queryKey: ['trip-reports'] }) })
}
export const useReview = () => useReportMutation(({ id, ...body }: { id: number; decision: 'accept' | 'reject'; note?: string; transfer?: boolean; leave?: Leave }) => reviewReport(id, body), (_d, v: { decision: string; transfer?: boolean }) => `toasts.reports.review.${v.transfer ? 'acceptTransfer' : v.decision}`, true)
export const useArchiveReport = () => useReportMutation(({ id, archived }: { id: number; archived: boolean }) => archiveReport(id, archived), (_d, v: { archived: boolean }) => (v.archived ? 'toasts.reports.archived' : 'toasts.reports.unarchived'))
export const useFixReport = () => useReportMutation(({ id, ...body }: { id: number } & FixBody) => fixReport(id, body))
export const useCurrencyDoubts = (enabled: boolean) => useQuery({ queryKey: ['trip-reports', 'currency'], queryFn: ({ signal }) => getCurrencyDoubts(signal), enabled, staleTime: 60_000 })
/** Меняются расходы, значит и прибыль, заказы, рейсы: обновляем всё. */
export function useFixCurrency() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: fixCurrency, meta: { toast: 'toast.done' }, onSuccess: () => qc.invalidateQueries() })
}
export const useToExpenses = () => useReportMutation((id: number) => reportToExpenses(id), 'toasts.reports.toExpenses', true)
export const useReportForm = () => useQuery({ queryKey: ['trip-reports', 'form'], queryFn: ({ signal }) => getReportForm(signal) })
export const useSaveReportForm = () => {
  const qc = useQueryClient()
  return useMutation({ meta: { toast: 'toasts.reports.formSaved' }, mutationFn: (fields: ReportField[]) => saveReportForm(fields), onSuccess: () => qc.invalidateQueries({ queryKey: ['trip-reports'] }) })
}

export const useReportSettings = () => useQuery({ queryKey: ['trip-reports', 'settings'], queryFn: ({ signal }) => getReportSettings(signal) })
export const useRates = () => useQuery({ queryKey: ['trip-reports', 'rates'], queryFn: ({ signal }) => getRates(signal) })
export const useAdvances = (p: Period) => useQuery({ queryKey: ['trip-reports', 'advances', p], queryFn: ({ signal }) => getAdvances(p, signal) })
export const useAddAdvance = () => useReportMutation(addAdvance, 'toasts.reports.advanceAdded')
export const useDeleteAdvance = () => useReportMutation(deleteAdvance, 'toasts.reports.advanceDeleted')
export const useSaveRatingSettings = () => useReportMutation(saveRatingSettings, 'toasts.reports.ratingSaved')

/** Складывается из заказов, расходов, пробега и ставок: при каждом открытии считается заново. */
export const useTripMoney = (trip: number) => useQuery({ queryKey: ['trip-reports', 'trip-money', trip], queryFn: ({ signal }) => getTripMoney(trip, signal), refetchOnMount: 'always' })
export const usePayroll = (month: string) => useQuery({ queryKey: ['trip-reports', 'payroll', month], queryFn: ({ signal }) => getPayroll(month, signal) })
export function useAddPayout() {
  const qc = useQueryClient()
  // и после отказа: расчёт мог измениться, показываем свежий
  return useMutation({ mutationFn: addPayout, meta: { toast: 'toasts.reports.payoutAdded' }, onSettled: () => qc.invalidateQueries({ queryKey: ['trip-reports'] }) })
}
export const useDeletePayout = () => useReportMutation(deletePayout, 'toasts.reports.payoutDeleted')
export const useSaveRate = () => useReportMutation(saveRate, 'toasts.reports.rateSaved')
