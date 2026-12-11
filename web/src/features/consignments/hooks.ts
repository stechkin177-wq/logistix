import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getBoxes, getConsignment, listConsignments, putBoxes } from './api'
import type { BoxInput, ConsignmentListParams } from './types'

export function useConsignmentList(params: ConsignmentListParams, enabled = true) {
  return useQuery({
    queryKey: ['consignments', 'list', params],
    queryFn: ({ signal }) => listConsignments(params, signal),
    placeholderData: keepPreviousData,
    enabled,
  })
}

export function useConsignment(id: number | null) {
  return useQuery({ queryKey: ['consignments', 'detail', id], queryFn: ({ signal }) => getConsignment(id ?? 0, signal), enabled: id !== null })
}

export function useBoxes(id: number) {
  return useQuery({ queryKey: ['consignments', 'boxes', id], queryFn: ({ signal }) => getBoxes(id, signal) })
}

export function useSaveBoxes(id: number) {
  const qc = useQueryClient()
  return useMutation({
    meta: { toast: 'toasts.consignments.boxesSaved' },
    mutationFn: (boxes: BoxInput[]) => putBoxes(id, boxes),
    // вес и объём груза пересчитываются на сервере: обновляем карточку, список грузов и заказы
    onSuccess: () => Promise.all(['consignments', 'orders'].map((k) => qc.invalidateQueries({ queryKey: [k] }))),
  })
}
