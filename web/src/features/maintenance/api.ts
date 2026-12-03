import { api } from '../../shared/api/client'
import type { Movement, MovementPayload, Overview, Part, PartPayload, Repair, RepairPayload, RepairsData, RulePayload, RulesData, Supplier } from './types'

const B = '/maintenance'
export const getOverview = (signal?: AbortSignal) => api.get<Overview>(`${B}/overview/`, undefined, { signal })
export const getRules = (signal?: AbortSignal) => api.get<RulesData>(`${B}/rules/`, undefined, { signal })
export const saveRule = (id: number | null, body: RulePayload) => (id === null ? api.post<unknown>(`${B}/rules/`, body) : api.patch<unknown>(`${B}/rules/${String(id)}/`, body))
export const deleteRule = (id: number) => api.delete(`${B}/rules/${String(id)}/`)
export const completeRule = (id: number, body: { vehicle: number; odometer_km?: number | null; note?: string }) => api.post<Repair>(`${B}/rules/${String(id)}/complete/`, body)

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
