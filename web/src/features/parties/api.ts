import { api } from '../../shared/api/client'
import type { Paginated } from '../../shared/ui/Pagination'
import type { ComboOption } from '../../shared/ui/Combobox'
import type { Party, PartyKind, PartyListParams, PartyPayload } from './types'

export function listParties(kind: PartyKind, p: PartyListParams, signal?: AbortSignal) {
  return api.get<Paginated<Party>>(
    `/${kind}/`,
    { q: p.q, type: p.type, status: p.status, created_from: p.created_from, created_to: p.created_to, has_debt: p.hasDebt ? 1 : undefined, ordering: p.ordering, page: p.page, page_size: p.pageSize },
    { signal },
  )
}

export const createParty = (kind: PartyKind, body: PartyPayload) => api.post<Party>(`/${kind}/`, body)

export const updateParty = (kind: PartyKind, id: number, body: PartyPayload) =>
  api.patch<Party>(`/${kind}/${id}/`, body)

/** Архив / восстановление: меняется только статус (в архиве запись скрыта из выбора в заказах, но остаётся в истории). */
export const setPartyStatus = (kind: PartyKind, id: number, status: 'active' | 'inactive') =>
  api.patch<Party>(`/${kind}/${id}/`, { status })

export const deleteParty = (kind: PartyKind, id: number) => api.delete(`/${kind}/${id}/`)

/** Поиск для Combobox (заказ, фильтры): первые 20 по названию/БИН. */
export async function searchParties(kind: PartyKind, q: string, signal: AbortSignal, status?: 'active'): Promise<ComboOption[]> {
  const page = await api.get<Paginated<Party>>(`/${kind}/`, { q, page_size: 20, ordering: 'name', status }, { signal })
  return page.results.map((p) => ({ id: p.id, label: p.name }))
}

export function getParty(kind: PartyKind, id: number, signal?: AbortSignal) {
  return api.get<Party>(`/${kind}/${id}/`, undefined, { signal })
}

export interface PartySummary { total: number; active: number; inactive: number; with_debt: number; debts: Record<string, string>
  /** Сумма заказов клиента / рейсов перевозчика в базовой валюте (курс на дату заказа). */
  totals?: Record<string, string>
  /** У кого часть сумм не пересчитана: нет курса на дату. */
  totals_partial?: number[]
  totals_currency?: string
}

/** Числа для вкладок списка и долги по сторонам (в тенге; без финансов - пусто). */
export const partySummary = (kind: PartyKind, p: Pick<PartyListParams, 'q' | 'type' | 'created_from' | 'created_to'>, signal?: AbortSignal) =>
  api.get<PartySummary>(`/${kind}/summary/`, { q: p.q, type: p.type, created_from: p.created_from, created_to: p.created_to }, { signal })
