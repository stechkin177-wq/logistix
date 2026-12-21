import { useEffect } from 'react'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  autoLinkGpsUnits, createGeofence, deleteGeofence, getGpsAccount, getUnitTrack, linkGpsUnit, listGeofenceEvents, listGeofences, listGpsUnits,
  refreshGps, saveGpsAccount, syncGps, testGpsAccount, unlinkGpsUnit, updateGeofence, type EventFilters, type UnitFilters,
} from './api'

export const useGpsAccount = () => useQuery({ queryKey: ['gps', 'account'], queryFn: ({ signal }) => getGpsAccount(signal) })
export const useGpsUnits = (f: UnitFilters) =>
  useQuery({ queryKey: ['gps', 'units', f], queryFn: ({ signal }) => listGpsUnits(f, signal), placeholderData: keepPreviousData, refetchInterval: 60_000 })

/**
 * Пока открыта карта или список машин, раз в минуту просит сервер обновить позиции из Wialon.
 * Сервер сам пропускает запрос, если данные свежее двух минут; ошибки Wialon не мешают странице.
 */
export function useGpsAutoRefresh() {
  const qc = useQueryClient()
  useEffect(() => {
    let stopped = false
    const run = () => {
      if (document.visibilityState === 'hidden') return
      refreshGps().then((r) => { if (!stopped && r.refreshed) void qc.invalidateQueries({ queryKey: ['gps'] }) }).catch(() => undefined)
    }
    run()
    const timer = setInterval(run, 60_000)
    return () => { stopped = true; clearInterval(timer) }
  }, [qc])
}
export const useGeofences = (page: number, q: string) =>
  useQuery({ queryKey: ['gps', 'geofences', page, q], queryFn: ({ signal }) => listGeofences(page, q, signal), placeholderData: keepPreviousData })
export const useGeofenceEvents = (f: EventFilters) =>
  useQuery({ queryKey: ['gps', 'events', f], queryFn: ({ signal }) => listGeofenceEvents(f, signal), placeholderData: keepPreviousData })

function useInvalidateGps() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: ['gps'] })
}

export function useSaveGpsAccount() {
  const invalidate = useInvalidateGps()
  return useMutation({ meta: { toast: 'toasts.gps.accountSaved' }, mutationFn: saveGpsAccount, onSuccess: invalidate })
}
export const useTestGpsAccount = () => useMutation({ mutationFn: testGpsAccount })
export function useSyncGps() {
  const invalidate = useInvalidateGps()
  return useMutation({ mutationFn: syncGps, onSuccess: invalidate })
}
export function useLinkUnit() {
  const invalidate = useInvalidateGps()
  return useMutation({ meta: { toast: 'toasts.gps.unitLinked' }, mutationFn: ({ id, vehicle }: { id: number; vehicle: number }) => linkGpsUnit(id, vehicle), onSuccess: invalidate })
}
export function useUnlinkUnit() {
  const invalidate = useInvalidateGps()
  return useMutation({ meta: { toast: 'toasts.gps.unitUnlinked' }, mutationFn: unlinkGpsUnit, onSuccess: invalidate })
}
export function useAutoLinkUnits() {
  const invalidate = useInvalidateGps()
  return useMutation({ meta: { toast: (d: { linked: number }) => ({ key: 'gps.autoLinked', params: { count: d.linked } }) }, mutationFn: autoLinkGpsUnits, onSuccess: invalidate })
}
export function useSaveGeofence() {
  const invalidate = useInvalidateGps()
  return useMutation({
    meta: { toast: (_d, v: { id: number | null }) => (v.id === null ? 'toasts.gps.geofence.created' : 'toasts.gps.geofence.saved') },
    mutationFn: ({ id, body }: { id: number | null; body: Parameters<typeof createGeofence>[0] }) => (id === null ? createGeofence(body) : updateGeofence(id, body)),
    onSuccess: invalidate,
  })
}
export function useDeleteGeofence() {
  const invalidate = useInvalidateGps()
  return useMutation({ meta: { toast: 'toasts.gps.geofenceDeleted' }, mutationFn: deleteGeofence, onSuccess: invalidate })
}

/** Трек юнита за период; запрашивается только по нажатию «Показать» (enabled). */
export const useUnitTrack = (id: number | null, dateFrom: string, dateTo: string, enabled: boolean) =>
  useQuery({
    queryKey: ['gps', 'track', id, dateFrom, dateTo],
    queryFn: ({ signal }) => getUnitTrack(id ?? 0, dateFrom, dateTo, signal),
    enabled: enabled && id !== null,
    staleTime: 60_000,
  })
