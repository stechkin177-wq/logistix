import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../shared/api/client'
import { addToTrip, changeTripStatus, createTrip, deleteTrip, getTrip, listTrips, patchTrip, reassignTrip, type TripStatusExtra } from './api'
import type { TripCreatePayload, TripListParams, TripPatchPayload } from './types'

export function useTripList(params: TripListParams, enabled = true) {
  return useQuery({
    queryKey: ['trips', 'list', params],
    queryFn: ({ signal }) => listTrips(params, signal),
    placeholderData: keepPreviousData,
    enabled,
  })
}

/** Свободные машины: свои, исправные, без незавершённого рейса. */
export const useFreeVehicles = (enabled: boolean) => useQuery({
  queryKey: ['trips', 'free-vehicles'],
  queryFn: ({ signal }) => api.get<{ results: { id: number; plate: string; name: string; driver: string }[] }>('/trips/free-vehicles/', undefined, { signal }),
  enabled,
})

export function useTrip(id: number | null) {
  return useQuery({
    queryKey: ['trips', 'detail', id],
    queryFn: ({ signal }) => getTrip(id ?? 0, signal),
    enabled: id !== null,
  })
}

/** Рейсы меняют очередь грузов, вкладку «Рейсы» заказов и счётчики грузов. */
export function useInvalidateTrips() {
  const qc = useQueryClient()
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['trips'] }),
      qc.invalidateQueries({ queryKey: ['consignments'] }),
      qc.invalidateQueries({ queryKey: ['orders'] }),
      qc.invalidateQueries({ queryKey: ['dashboard'] }),
    ])
}

export function useCreateTrip() {
  const invalidate = useInvalidateTrips()
  return useMutation({ mutationFn: (body: TripCreatePayload) => createTrip(body), onSuccess: invalidate })
}

export function usePatchTrip() {
  const invalidate = useInvalidateTrips()
  return useMutation({ meta: { toast: 'toasts.trips.saved' }, mutationFn: ({ id, body }: { id: number; body: Partial<TripPatchPayload> }) => patchTrip(id, body), onSuccess: invalidate })
}

export function useChangeTripStatus() {
  const invalidate = useInvalidateTrips()
  return useMutation({ meta: { toast: 'toasts.trips.statusChanged' }, mutationFn: ({ id, status, ...extra }: { id: number; status: number } & TripStatusExtra) => changeTripStatus(id, status, extra), onSuccess: invalidate })
}

export function useReassignTrip() {
  const invalidate = useInvalidateTrips()
  return useMutation({ meta: { toast: 'toasts.trips.reassigned' }, mutationFn: ({ id, ids, was }: { id: number; ids: number[]; was: number[] }) => reassignTrip(id, ids, was), onSuccess: invalidate })
}

export function useAddToTrip() {
  const invalidate = useInvalidateTrips()
  return useMutation({ mutationFn: ({ id, ids }: { id: number; ids: number[] }) => addToTrip(id, ids), onSuccess: invalidate })
}

export function useDeleteTrip() {
  const invalidate = useInvalidateTrips()
  return useMutation({ meta: { toast: 'toasts.trips.deleted', trash: true }, mutationFn: (id: number) => deleteTrip(id), onSuccess: invalidate })
}
