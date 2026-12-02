import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { extendListing, listListings, listMine, openContact, publishListing, withdrawListing } from './api'
import type { ListingFilters } from './types'

const KEY = ['board'] as const
export const useListings = (filters: ListingFilters) => useQuery({ queryKey: [...KEY, 'list', filters], queryFn: ({ signal }) => listListings(filters, signal) })
export const useMyListings = () => useQuery({ queryKey: [...KEY, 'mine'], queryFn: ({ signal }) => listMine(signal) })

export function useOpenContact() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: openContact, onSuccess: () => qc.invalidateQueries({ queryKey: [...KEY, 'list'] }) })
}
function useMineMutation<T>(fn: (v: T) => Promise<unknown>) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: KEY }) })
}
export const usePublish = () => useMineMutation(publishListing)
export const useExtend = () => useMineMutation(extendListing)
export const useWithdraw = () => useMineMutation(withdrawListing)
