import { api } from '../../shared/api/client'
import type { ComboOption } from '../../shared/ui/Combobox'
import type { Paginated } from '../../shared/ui/Pagination'
import type { Party } from '../parties/types'
import type { Trip, TripCreatePayload, TripListParams, TripPatchPayload } from './types'

const query = (p: TripListParams) => ({
  q: p.q,
  order: p.order,
  status: p.status,
  stage: p.stage || undefined,
  carrier: p.carrier,
  label: p.label ?? undefined,
  consignment: p.consignment ?? undefined,
  only_consolidated: p.consolidated ? 1 : undefined,
})

export function listTrips(p: TripListParams, signal?: AbortSignal) {
  return api.get<Paginated<Trip>>('/trips/', { ...query(p), page: p.page, page_size: p.pageSize }, { signal })
}

export const exportTrips = (p: TripListParams) => api.download('/trips/export/', query(p))

export const getTrip = (id: number, signal?: AbortSignal) => api.get<Trip>(`/trips/${String(id)}/`, undefined, { signal })

export const createTrip = (body: TripCreatePayload) => api.post<Trip>('/trips/', body)

export const patchTrip = (id: number, body: Partial<TripPatchPayload>) => api.patch<Trip>(`/trips/${String(id)}/`, body)

/** reason - причина выхода из «Завершён» (нужна только для такого перехода). */
export interface TripStatusExtra {
  reason?: string
  /** Официальный пробег (необязательно): только при выезде в рейс и при завершении. */
  vehicle_km?: number
  trailer_km?: number
  /** День завершения (ГГГГ-ММ-ДД), если рейс закончился не сегодня. */
  completed_on?: string
}

export const changeTripStatus = (id: number, status: number, extra: TripStatusExtra = {}) =>
  api.post<Trip>(`/trips/${String(id)}/status/`, { status, ...extra })

export const reassignTrip = (id: number, consignmentIds: number[], was: number[]) =>
  api.post<Trip>(`/trips/${String(id)}/reassign/`, { consignment_ids: consignmentIds, was_ids: was })

/** «Добавить в консолидацию»: добавить грузы к грузам рейса, не трогая прежние. */
export const addToTrip = (id: number, consignmentIds: number[]) =>
  api.post<Trip>(`/trips/${String(id)}/add-consignments/`, { consignment_ids: consignmentIds })

export const deleteTrip = (id: number) => api.delete(`/trips/${String(id)}/`)

/** Активные перевозчики для выбора в рейсе (сервер принимает только активных). */
export async function searchActiveCarriers(q: string, signal: AbortSignal): Promise<ComboOption[]> {
  const page = await api.get<Paginated<Party>>('/carriers/', { q, status: 'active', page_size: 20, ordering: 'name' }, { signal })
  return page.results.map((p) => ({ id: p.id, label: p.name }))
}

/** Активная техника для выбора в рейсе (kind - вид, например trailer для прицепа). */
export async function searchVehicles(q: string, signal: AbortSignal, kind = ''): Promise<ComboOption[]> {
  const page = await api.get<Paginated<{ id: number; plate: string; make: string; model: string }>>('/vehicles/', { q, status: 'active', kind: kind || undefined, page_size: 20, ordering: 'plate' }, { signal })
  return page.results.map((v) => ({ id: v.id, label: [v.plate, v.make, v.model].filter(Boolean).join(' ') }))
}

/** Работающие водители для выбора в рейсе. */
export async function searchDrivers(q: string, signal: AbortSignal): Promise<ComboOption[]> {
  const page = await api.get<Paginated<{ id: number; full_name: string }>>('/drivers/', { q, status: 'active', page_size: 20, ordering: 'full_name' }, { signal })
  return page.results.map((d) => ({ id: d.id, label: d.full_name }))
}
