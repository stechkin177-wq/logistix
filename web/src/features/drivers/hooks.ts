import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createDriver, createDriverDocument, deleteDriver, deleteDriverDocument, getDriver, grantDriverAccess, listDrivers, revokeDriverAccess, updateDriver } from './api'
import type { DriverDocument, DriverListParams, DriverPayload } from './types'

export function useDriverList(params: DriverListParams) {
  return useQuery({
    queryKey: ['drivers', 'list', params],
    queryFn: ({ signal }) => listDrivers(params, signal),
    placeholderData: keepPreviousData,
  })
}

export function useDriver(id: number | null) {
  return useQuery({
    queryKey: ['drivers', 'one', id],
    queryFn: ({ signal }) => getDriver(id as number, signal),
    enabled: id !== null,
  })
}

function useInvalidate() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: ['drivers'] })
}

export function useSaveDriver() {
  const invalidate = useInvalidate()
  return useMutation({
    meta: { toast: (_d, v: { id: number | null }) => (v.id === null ? 'toasts.drivers.driver.created' : 'toasts.drivers.driver.saved') },
    mutationFn: ({ id, body }: { id: number | null; body: DriverPayload }) => (id === null ? createDriver(body) : updateDriver(id, body)),
    onSuccess: invalidate,
  })
}

export function useDeleteDriver() {
  const qc = useQueryClient()
  // удалённую карточку не перезапрашиваем - её уже нет
  const invalidate = (_d: unknown, id: number) => qc.invalidateQueries({ queryKey: ['drivers'], predicate: (q) => q.queryKey[2] !== id })
  return useMutation({ meta: { toast: 'toasts.drivers.driverDeleted', trash: true }, mutationFn: (id: number) => deleteDriver(id), onSuccess: invalidate })
}

export function useAddDriverDocument() {
  const invalidate = useInvalidate()
  return useMutation({ meta: { toast: 'toasts.drivers.documentAdded' }, mutationFn: (body: Partial<DriverDocument>) => createDriverDocument(body), onSuccess: invalidate })
}

export function useDeleteDriverDocument() {
  const invalidate = useInvalidate()
  return useMutation({ meta: { toast: 'toasts.drivers.documentDeleted' }, mutationFn: (id: number) => deleteDriverDocument(id), onSuccess: invalidate })
}

export function useGrantDriverAccess() {
  const invalidate = useInvalidate()
  return useMutation({ meta: { toast: 'toasts.drivers.accessGranted' }, mutationFn: ({ id, password }: { id: number; password: string }) => grantDriverAccess(id, password), onSuccess: invalidate })
}

export function useRevokeDriverAccess() {
  const invalidate = useInvalidate()
  return useMutation({ meta: { toast: 'toasts.drivers.accessRevoked' }, mutationFn: (id: number) => revokeDriverAccess(id), onSuccess: invalidate })
}
