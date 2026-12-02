import { api } from '../../shared/api/client'
import type { AddCarrierResult, City, ContactInfo, Listing, ListingFilters, MyListing, PublishBody, Suggestion } from './types'

export const listListings = (filters: ListingFilters, signal?: AbortSignal) =>
  api.get<{ results: Listing[] }>('/board/listings/', Object.fromEntries(Object.entries(filters).filter(([, v]) => v)), { signal })
export const openContact = (id: number) => api.post<ContactInfo>(`/board/listings/${String(id)}/contact/`)
export const listMine = (signal?: AbortSignal) => api.get<{ results: MyListing[] }>('/board/mine/', undefined, { signal })
export const publishListing = (body: PublishBody) => api.post<MyListing>('/board/mine/', body)
export const extendListing = (id: number) => api.post<MyListing>(`/board/mine/${String(id)}/extend/`)
export const withdrawListing = (id: number) => api.post<MyListing>(`/board/mine/${String(id)}/withdraw/`)
export const listCities = (q: string, signal?: AbortSignal) => api.get<{ results: City[] }>('/board/cities/', q ? { q } : undefined, { signal })
export const getSuggestion = (signal?: AbortSignal) => api.get<Suggestion>('/board/suggest/', undefined, { signal })
export const addToCarriers = (id: number) => api.post<AddCarrierResult>(`/board/listings/${String(id)}/add-carrier/`)
