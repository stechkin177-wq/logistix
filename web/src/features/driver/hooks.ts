import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { archiveDriverReport, deleteDriverReport, doTripAction, getDriverMe, getDriverTrip, listDriverReports, listDriverReportTypes, listDriverTrips, sendDriverReport } from './api'
import type { OcrDocType } from '../ocr/types'
import type { DriverAction, DriverScope } from './types'

export const useDriverMe = () => useQuery({ networkMode: 'offlineFirst', queryKey: ['driver', 'me'], queryFn: ({ signal }) => getDriverMe(signal) })
export const useDriverTrips = (scope: DriverScope) =>
  useQuery({ queryKey: ['driver', 'trips', scope], networkMode: 'offlineFirst', queryFn: ({ signal }) => listDriverTrips(scope, signal), placeholderData: keepPreviousData })
export const useDriverTrip = (id: number) => useQuery({ queryKey: ['driver', 'trip', id], networkMode: 'offlineFirst', queryFn: ({ signal }) => getDriverTrip(id, signal) })

export function useTripAction(id: number) {
  const qc = useQueryClient()
  return useMutation({
    meta: { toast: 'toasts.driver.tripUpdated' },
    mutationFn: (body: { action: DriverAction; vehicle_km?: number; engine_hours?: number }) => doTripAction(id, body),
    onSuccess: (trip) => {
      qc.setQueryData(['driver', 'trip', id], trip)
      void qc.invalidateQueries({ queryKey: ['driver', 'trip-report', id] })
      void qc.invalidateQueries({ queryKey: ['driver', 'trips'] })
      void qc.invalidateQueries({ queryKey: ['driver', 'reports-pending'] })
    },
  })
}

export const useDriverReports = (archived: boolean) => useQuery({ networkMode: 'offlineFirst', queryKey: ['driver', 'reports', archived], queryFn: ({ signal }) => listDriverReports(archived, signal) })
export const useDriverReportTypes = () => useQuery({ networkMode: 'offlineFirst', queryKey: ['driver', 'report-types'], queryFn: ({ signal }) => listDriverReportTypes(signal) })
export function useSendReport() {
  const qc = useQueryClient()
  return useMutation({
    meta: { toast: 'toasts.driver.reportSent' },
    networkMode: 'always',
    mutationFn: ({ file, name, docType, trip }: { file: Blob; name: string; docType: OcrDocType; trip: number | null }) => sendDriverReport(file, name, docType, trip),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['driver', 'reports'] }),
  })
}
export function useDeleteReport() {
  const qc = useQueryClient()
  return useMutation({ meta: { toast: 'toasts.driver.reportDeleted' }, mutationFn: (id: number) => deleteDriverReport(id), onSuccess: () => qc.invalidateQueries({ queryKey: ['driver', 'reports'] }) })
}

export function useArchiveReport() {
  const qc = useQueryClient()
  return useMutation({ meta: { toast: (_d, v: { archived: boolean }) => (v.archived ? 'toasts.driver.reportArchived' : 'toasts.driver.reportRestored') }, mutationFn: ({ id, archived }: { id: number; archived: boolean }) => archiveDriverReport(id, archived), onSuccess: () => qc.invalidateQueries({ queryKey: ['driver', 'reports'] }) })
}
