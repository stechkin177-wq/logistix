import { api } from '../../shared/api/client'
import type { ExpenseBody, ExpensesMonth, PocketExpense, PocketMeta, QuickTripBody, QuickTripResult, ReceiptResult, RecentTrip, ServiceBody, Summary, VehicleState } from './types'

export const getPocketMeta = (signal?: AbortSignal) => api.get<PocketMeta>('/pocket/meta/', undefined, { signal })
export const createQuickTrip = (body: QuickTripBody) => api.post<QuickTripResult>('/pocket/trips/', body)
export const listRecentTrips = (signal?: AbortSignal) => api.get<{ results: RecentTrip[] }>('/pocket/trips/recent/', undefined, { signal })
export const getExpenses = (month: string, signal?: AbortSignal) => api.get<ExpensesMonth>('/pocket/expenses/', { month }, { signal })
export const createExpense = (body: ExpenseBody) => api.post<PocketExpense>('/pocket/expenses/', body)
export const deleteExpense = (id: number) => api.delete(`/pocket/expenses/${String(id)}/`)
export const uploadReceipt = (file: Blob, name: string) => {
  const form = new FormData()
  form.append('file', file, name)
  return api.upload<ReceiptResult>('/pocket/expenses/receipt/', form)
}
export const getVehicle = (signal?: AbortSignal) => api.get<VehicleState>('/pocket/vehicle/', undefined, { signal })
export const addService = (body: ServiceBody) => api.post<VehicleState>('/pocket/vehicle/service/', body)
export const getSummary = (month: string, signal?: AbortSignal) => api.get<Summary>('/pocket/summary/', { month }, { signal })
