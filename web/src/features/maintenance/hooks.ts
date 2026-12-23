import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { addMovement, completeRule, createRepair, deleteRule, getMovements, getOverview, getParts, getRepairs, getRules, getSuppliers, reportBreakdown, saveRule, savePart, saveSupplier, updateRepair } from './api'
import type { CostPayload, MovementPayload, PartPayload, RepairPayload, RulePayload, Supplier } from './types'

const KEY = ['maintenance']
export const useOverview = () => useQuery({ queryKey: [...KEY, 'overview'], queryFn: ({ signal }) => getOverview(signal) })
export const useRules = () => useQuery({ queryKey: [...KEY, 'rules'], queryFn: ({ signal }) => getRules(signal) })
export const useRepairs = (status: string) => useQuery({ queryKey: [...KEY, 'repairs', status], queryFn: ({ signal }) => getRepairs(status, signal) })
export const useSuppliers = () => useQuery({ queryKey: [...KEY, 'suppliers'], queryFn: ({ signal }) => getSuppliers(signal) })
export const useParts = () => useQuery({ queryKey: [...KEY, 'parts'], queryFn: ({ signal }) => getParts(signal) })
export const useMovements = (id: number | null) => useQuery({ queryKey: [...KEY, 'movements', id], queryFn: ({ signal }) => getMovements(id ?? 0, signal), enabled: id !== null })

function useM<T, R>(fn: (v: T) => Promise<R>, toast?: ToastMeta) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: fn, meta: { toast }, onSuccess: () => {
    // стоимость ремонта - это расход: он меняет прибыль и карточку машины
    for (const key of ['dashboard', 'finance', 'fleet']) void qc.invalidateQueries({ queryKey: [key] })
    return qc.invalidateQueries({ queryKey: KEY })
  } })
}
export const useSaveRule = () => useM(({ id, body }: { id: number | null; body: RulePayload }) => saveRule(id, body), (_d, v: { id: number | null }) => (v.id === null ? 'toasts.maintenance.ruleCreated' : 'toasts.maintenance.ruleSaved'))
export const useDeleteRule = () => useM(deleteRule, 'toasts.maintenance.ruleDeleted')
export const useCompleteRule = () => useM(({ id, ...body }: { id: number; vehicle: number; odometer_km?: number | null; note?: string } & CostPayload) => completeRule(id, body), 'toasts.maintenance.ruleCompleted')
export const useCreateRepair = () => useM(createRepair, 'toasts.maintenance.repairCreated')
export const useUpdateRepair = () => useM(({ id, body }: { id: number; body: RepairPayload }) => updateRepair(id, body), 'toasts.maintenance.repairSaved')
export const useSaveSupplier = () => useM(({ id, body }: { id: number | null; body: Partial<Supplier> }) => saveSupplier(id, body), (_d, v: { id: number | null }) => (v.id === null ? 'toasts.maintenance.supplierCreated' : 'toasts.maintenance.supplierSaved'))
export const useSavePart = () => useM(({ id, body }: { id: number | null; body: PartPayload }) => savePart(id, body), (_d, v: { id: number | null }) => (v.id === null ? 'toasts.maintenance.partCreated' : 'toasts.maintenance.partSaved'))
export const useAddMovement = () => useM(({ id, body }: { id: number; body: MovementPayload }) => addMovement(id, body), 'toasts.maintenance.movementAdded')
export const useBreakdown = () => useMutation({ meta: { toast: 'toasts.maintenance.breakdownSent' }, mutationFn: ({ text, trip }: { text: string; trip?: number }) => reportBreakdown(text, trip) })

import { getChecklist, getInspection, getInspectionForm, getInspections, saveChecklist, sendInspection } from './api'
import type { Checklist, InspectionPayload } from './types'
import type { ToastMeta } from '../../shared/ui/mutationToast'
export const useInspections = (status: string) => useQuery({ queryKey: [...KEY, 'inspections', status], queryFn: ({ signal }) => getInspections(status, signal) })
export const useInspection = (id: number | null) => useQuery({ queryKey: [...KEY, 'inspection', id], queryFn: ({ signal }) => getInspection(id ?? 0, signal), enabled: id !== null })
export const useChecklist = () => useQuery({ queryKey: [...KEY, 'checklist'], queryFn: ({ signal }) => getChecklist(signal) })
export const useSaveChecklist = () => useM((body: { items: Checklist['items']; block_on_critical: boolean }) => saveChecklist(body), 'toasts.maintenance.checklistSaved')
export const useInspectionForm = (trip: number, vehicle: number | null) => useQuery({ queryKey: ['driver', 'inspection', trip, vehicle], queryFn: ({ signal }) => getInspectionForm(trip, vehicle, signal) })
export const useSendInspection = () => {
  const qc = useQueryClient()
  return useMutation({ meta: { toast: 'toasts.maintenance.inspectionSent' }, mutationFn: (body: InspectionPayload) => sendInspection(body), onSuccess: () => qc.invalidateQueries({ queryKey: ['driver', 'inspection'] }) })
}

import { createTire, getTire, getTires, getTireScheme, saveTireSettings, tireAction, updateTire } from './api'
import type { TirePayload } from './types'
export const useTires = (status: string) => useQuery({ queryKey: [...KEY, 'tires', status], queryFn: ({ signal }) => getTires(status, signal) })
export const useTire = (id: number | null) => useQuery({ queryKey: [...KEY, 'tire', id], queryFn: ({ signal }) => getTire(id ?? 0, signal), enabled: id !== null })
export const useTireScheme = (vehicle: number | null) => useQuery({ queryKey: [...KEY, 'tire-scheme', vehicle], queryFn: ({ signal }) => getTireScheme(vehicle ?? 0, signal), enabled: vehicle !== null })
export const useCreateTire = () => useM((body: TirePayload) => createTire(body), 'toasts.maintenance.tireCreated')
export const useTireAction = () => useM(({ id, action, body }: { id: number; action: 'mount' | 'dismount' | 'move' | 'note' | 'scrap'; body: Record<string, unknown> }) => tireAction(id, action, body), (_d, v: { action: string }) => `toasts.maintenance.tire.${v.action}`)
export const useSaveTireSettings = () => useM(saveTireSettings)
export const useUpdateTire = () => useM(({ id, body }: { id: number; body: TirePayload }) => updateTire(id, body))
