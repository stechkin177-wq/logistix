import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { addService, createExpense, createQuickTrip, deleteExpense, getExpenses, getPocketMeta, getSummary, getVehicle, listRecentTrips, uploadReceipt } from './api'

const KEY = ['pocket'] as const
export const usePocketMeta = () => useQuery({ networkMode: 'offlineFirst', queryKey: [...KEY, 'meta'], queryFn: ({ signal }) => getPocketMeta(signal), staleTime: 60_000 })
export const useRecentTrips = () => useQuery({ queryKey: [...KEY, 'recent'], queryFn: ({ signal }) => listRecentTrips(signal) })
export const useExpenses = (month: string) => useQuery({ networkMode: 'offlineFirst', queryKey: [...KEY, 'expenses', month], queryFn: ({ signal }) => getExpenses(month, signal) })
export const useVehicle = () => useQuery({ networkMode: 'offlineFirst', queryKey: [...KEY, 'vehicle'], queryFn: ({ signal }) => getVehicle(signal) })
export const useSummary = (month: string) => useQuery({ networkMode: 'offlineFirst', queryKey: [...KEY, 'summary', month], queryFn: ({ signal }) => getSummary(month, signal) })

function useInvalidatePocket() {
  const qc = useQueryClient()
  return () => Promise.all([qc.invalidateQueries({ queryKey: KEY }), qc.invalidateQueries({ queryKey: ['driver', 'trips'] })])
}
export function useCreateQuickTrip() {
  const invalidate = useInvalidatePocket()
  return useMutation({ meta: { toast: 'toasts.pocket.tripCreated' }, mutationFn: createQuickTrip, onSuccess: invalidate })
}
export function useCreateExpense() {
  const invalidate = useInvalidatePocket()
  return useMutation({ meta: { toast: 'toasts.pocket.expenseAdded' }, mutationFn: createExpense, onSuccess: invalidate })
}
export function useDeleteExpense() {
  const invalidate = useInvalidatePocket()
  return useMutation({ meta: { toast: 'toasts.pocket.expenseDeleted' }, mutationFn: deleteExpense, onSuccess: invalidate })
}
export function useUploadReceipt() {
  const invalidate = useInvalidatePocket()
  return useMutation({ mutationFn: ({ file, name }: { file: Blob; name: string }) => uploadReceipt(file, name), onSuccess: invalidate })
}
export function useAddService() {
  const invalidate = useInvalidatePocket()
  return useMutation({ meta: { toast: 'toasts.pocket.serviceAdded' }, mutationFn: addService, onSuccess: invalidate })
}
