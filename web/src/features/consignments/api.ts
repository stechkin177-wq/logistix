import { api } from '../../shared/api/client'
import type { Paginated } from '../../shared/ui/Pagination'
import type { OrderConsignment } from '../orders/types'
import type { Consignment, ConsignmentBoxes, ConsignmentListParams, BoxInput } from './types'

const query = (p: ConsignmentListParams) => ({
  q: p.q,
  client: p.client,
  without_trip: p.withoutTrip ? 1 : undefined,
  only_consolidated: p.consolidated ? 1 : undefined,
  location_status: p.location || undefined,
  in_trip: p.inTrip ? 1 : undefined,
})

export function listConsignments(p: ConsignmentListParams, signal?: AbortSignal) {
  return api.get<Paginated<Consignment>>('/consignments/', { ...query(p), page: p.page, page_size: p.pageSize }, { signal })
}

export const exportConsignments = (p: ConsignmentListParams) => api.download('/consignments/export/', query(p))

export const getConsignment = (id: number, signal?: AbortSignal) =>
  api.get<OrderConsignment & { order: number; order_number: string; client: number; client_name: string }>(`/consignments/${String(id)}/`, undefined, { signal })

export const getBoxes = (id: number, signal?: AbortSignal) => api.get<ConsignmentBoxes>(`/consignments/${String(id)}/boxes/`, undefined, { signal })

export const putBoxes = (id: number, boxes: BoxInput[]) => api.put<ConsignmentBoxes>(`/consignments/${String(id)}/boxes/`, { boxes })
