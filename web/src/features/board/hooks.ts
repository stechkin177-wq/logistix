import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { addToCarriers, extendListing, getSuggestion, listCities, listListings, listMine, openContact, publishListing, withdrawListing } from './api'
import type { ListingFilters } from './types'
import type { ToastMeta } from '../../shared/ui/mutationToast'

const KEY = ['board'] as const
export const useListings = (filters: ListingFilters) => useQuery({ queryKey: [...KEY, 'list', filters], queryFn: ({ signal }) => listListings(filters, signal) })
export const useMyListings = () => useQuery({ queryKey: [...KEY, 'mine'], queryFn: ({ signal }) => listMine(signal) })

export function useOpenContact() {
  const qc = useQueryClient()
  return useMutation({ meta: { toast: 'toasts.board.contactOpened' }, mutationFn: openContact, onSuccess: () => qc.invalidateQueries({ queryKey: [...KEY, 'list'] }) })
}
function useMineMutation<T>(fn: (v: T) => Promise<unknown>, toast?: ToastMeta) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: fn, meta: { toast }, onSuccess: () => qc.invalidateQueries({ queryKey: KEY }) })
}
export const usePublish = () => useMineMutation(publishListing, 'toasts.board.published')
export const useExtend = () => useMineMutation(extendListing, 'toasts.board.extended')
export const useWithdraw = () => useMineMutation(withdrawListing, 'toasts.board.withdrawn')

export const useCities = (q: string) => useQuery({ queryKey: [...KEY, 'cities', q], queryFn: ({ signal }) => listCities(q, signal), staleTime: 300_000 })
export const useSuggestion = () => useQuery({ queryKey: [...KEY, 'suggest'], queryFn: ({ signal }) => getSuggestion(signal), staleTime: 0, gcTime: 0 })
export function useAddToCarriers() {
  const qc = useQueryClient()
  return useMutation({ meta: { toast: 'toasts.board.addedToCarriers' }, mutationFn: addToCarriers, onSuccess: () => qc.invalidateQueries({ queryKey: ['carriers'] }) })
}
