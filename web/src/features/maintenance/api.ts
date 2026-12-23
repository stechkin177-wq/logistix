import { api } from '../../shared/api/client'
import type { CostPayload, Movement, MovementPayload, Overview, Part, PartPayload, Repair, RepairPayload, RepairsData, RulePayload, RulesData, Supplier } from './types'

const B = '/maintenance'
export const getOverview = (signal?: AbortSignal) => api.get<Overview>(`${B}/overview/`, undefined, { signal })
export const getRules = (signal?: AbortSignal) => api.get<RulesData>(`${B}/rules/`, undefined, { signal })
export const saveRule = (id: number | null, body: RulePayload) => (id === null ? api.post<unknown>(`${B}/rules/`, body) : api.patch<unknown>(`${B}/rules/${String(id)}/`, body))
export const deleteRule = (id: number) => api.delete(`${B}/rules/${String(id)}/`)
export const completeRule = (id: number, body: { vehicle: number; odometer_km?: number | null; note?: string } & CostPayload) => api.post<Repair>(`${B}/rules/${String(id)}/complete/`, body)

export const getRepairs = (status: string, signal?: AbortSignal) => api.get<RepairsData>(`${B}/repairs/`, status ? { status } : undefined, { signal })
export const createRepair = (body: RepairPayload) => api.post<Repair>(`${B}/repairs/`, body)
export const updateRepair = (id: number, body: RepairPayload) => api.patch<Repair>(`${B}/repairs/${String(id)}/`, body)

export const getSuppliers = (signal?: AbortSignal) => api.get<{ results: Supplier[] }>(`${B}/suppliers/`, undefined, { signal })
export const saveSupplier = (id: number | null, body: Partial<Supplier>) => (id === null ? api.post<Supplier>(`${B}/suppliers/`, body) : api.patch<Supplier>(`${B}/suppliers/${String(id)}/`, body))

export const getParts = (signal?: AbortSignal) => api.get<{ results: Part[] }>(`${B}/parts/`, undefined, { signal })
export const savePart = (id: number | null, body: PartPayload) => (id === null ? api.post<Part>(`${B}/parts/`, body) : api.patch<Part>(`${B}/parts/${String(id)}/`, body))
export const getMovements = (id: number, signal?: AbortSignal) => api.get<{ results: Movement[] }>(`${B}/parts/${String(id)}/movements/`, undefined, { signal })
export const addMovement = (id: number, body: MovementPayload) => api.post<{ id: number; stock: string }>(`${B}/parts/${String(id)}/movements/`, body)

export const reportBreakdown = (text: string, trip?: number) => api.post<{ id: number; plate: string }>('/driver/breakdown/', { text, trip })

import type { Checklist, InspectionForm, InspectionPayload, InspectionRow } from './types'
export const getInspections = (status: string, signal?: AbortSignal) => api.get<{ results: InspectionRow[] }>('/inspections/', status ? { status } : undefined, { signal })
export const getInspection = (id: number, signal?: AbortSignal) => api.get<InspectionRow>(`/inspections/${String(id)}/`, undefined, { signal })
export const getChecklist = (signal?: AbortSignal) => api.get<Checklist>('/inspections/checklist/', undefined, { signal })
export const saveChecklist = (body: { items: Checklist['items']; block_on_critical: boolean }) => api.put<Checklist>('/inspections/checklist/', body)
export const getInspectionForm = (trip: number, vehicle: number | null, signal?: AbortSignal) => api.get<InspectionForm>('/driver/inspection/', { trip, vehicle: vehicle ?? undefined }, { signal })
export const sendInspection = (body: InspectionPayload) => api.post<InspectionRow>('/driver/inspection/', body)

import type { PhotoRow, PhotoTarget } from './types'
const targetForm = (target: PhotoTarget, file: Blob, name: string) => {
  const form = new FormData()
  form.append('file', file, name)
  if ('inspection' in target) form.append('inspection', String(target.inspection))
  else form.append('repair', String(target.repair))
  return form
}
export const getPhotos = (target: PhotoTarget, signal?: AbortSignal) => api.get<{ results: PhotoRow[] }>('/fleet/photos/', target, { signal })
export const uploadPhoto = (target: PhotoTarget, file: Blob, name: string) => api.upload<PhotoRow>('/fleet/photos/', targetForm(target, file, name))
export const uploadDriverPhoto = (inspection: number, file: Blob, name: string) => api.upload<PhotoRow>('/driver/inspection/photos/', targetForm({ inspection }, file, name))
export const deletePhoto = (id: number) => api.delete(`/fleet/photos/${String(id)}/`)
export const getPhotoImage = async (id: number) => (await api.download(`/fleet/photos/${String(id)}/`)).blob

import type { Tire, TireEvent, TirePayload, TireScheme, TiresData } from './types'
export const getTires = (status: string, signal?: AbortSignal) => api.get<TiresData>('/tires/', status ? { status } : undefined, { signal })
export const getTire = (id: number, signal?: AbortSignal) => api.get<Tire & { events: TireEvent[] }>(`/tires/${String(id)}/`, undefined, { signal })
export const getTireScheme = (vehicle: number, signal?: AbortSignal) => api.get<TireScheme>(`/tires/vehicle/${String(vehicle)}/`, undefined, { signal })
export const createTire = (body: TirePayload) => api.post<Tire>('/tires/', body)
export const tireAction = (id: number, action: 'mount' | 'dismount' | 'move' | 'note' | 'scrap', body: Record<string, unknown>) => api.post<Tire>(`/tires/${String(id)}/${action}/`, body)
export const saveTireSettings = (body: { default_resource_km: number; warn_percent: number }) => api.patch<{ default_resource_km: number; warn_percent: number }>('/tires/settings/', body)
export const updateTire = (id: number, body: TirePayload) => api.patch<Tire>(`/tires/${String(id)}/`, body)
