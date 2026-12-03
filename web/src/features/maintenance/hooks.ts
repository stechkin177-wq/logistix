import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { addMovement, completeRule, createRepair, deleteRule, getMovements, getOverview, getParts, getRepairs, getRules, getSuppliers, reportBreakdown, saveRule, savePart, saveSupplier, updateRepair } from './api'
import type { MovementPayload, PartPayload, RepairPayload, RulePayload, Supplier } from './types'

const KEY = ['maintenance']
export const useOverview = () => useQuery({ queryKey: [...KEY, 'overview'], queryFn: ({ signal }) => getOverview(signal) })
export const useRules = () => useQuery({ queryKey: [...KEY, 'rules'], queryFn: ({ signal }) => getRules(signal) })
export const useRepairs = (status: string) => useQuery({ queryKey: [...KEY, 'repairs', status], queryFn: ({ signal }) => getRepairs(status, signal) })
export const useSuppliers = () => useQuery({ queryKey: [...KEY, 'suppliers'], queryFn: ({ signal }) => getSuppliers(signal) })
export const useParts = () => useQuery({ queryKey: [...KEY, 'parts'], queryFn: ({ signal }) => getParts(signal) })
export const useMovements = (id: number | null) => useQuery({ queryKey: [...KEY, 'movements', id], queryFn: ({ signal }) => getMovements(id ?? 0, signal), enabled: id !== null })

function useM<T, R>(fn: (v: T) => Promise<R>) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: KEY }) })
}
export const useSaveRule = () => useM(({ id, body }: { id: number | null; body: RulePayload }) => saveRule(id, body))
export const useDeleteRule = () => useM(deleteRule)
export const useCompleteRule = () => useM(({ id, ...body }: { id: number; vehicle: number; odometer_km?: number | null; note?: string }) => completeRule(id, body))
export const useCreateRepair = () => useM(createRepair)
export const useUpdateRepair = () => useM(({ id, body }: { id: number; body: RepairPayload }) => updateRepair(id, body))
export const useSaveSupplier = () => useM(({ id, body }: { id: number | null; body: Partial<Supplier> }) => saveSupplier(id, body))
export const useSavePart = () => useM(({ id, body }: { id: number | null; body: PartPayload }) => savePart(id, body))
export const useAddMovement = () => useM(({ id, body }: { id: number; body: MovementPayload }) => addMovement(id, body))
export const useBreakdown = () => useMutation({ mutationFn: ({ text, trip }: { text: string; trip?: number }) => reportBreakdown(text, trip) })
