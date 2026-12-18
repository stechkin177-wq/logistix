import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { getReminders, listVehicles } from '../fleet/api'
import type { GpsUnit } from './types'

/** Состояние машины на карте: едет / свободна (или ждёт погрузки) / нельзя в рейс / не привязана к технике. */
export type UnitTone = 'moving' | 'free' | 'blocked' | 'none'
export interface UnitMark { tone: UnitTone; trip: { id: number; number: string; status: string } | null }

const MOVING = new Set(['IN_PROGRESS', 'UNLOADING'])

/** Цвет значка на карте и в списке (те же, что в макете: синий - едет, зелёный - свободна, красный - нельзя в рейс). */
export const TONE_COLOR: Record<UnitTone, string> = { moving: '#1d4ed8', free: '#047857', blocked: '#b91c1c', none: '#475569' }

/**
 * Состояние каждой машины на связи: по технике (ремонт, просроченные сроки ТО/документов/страховки),
 * текущему рейсу и скорости. Без привязки к технике - «none».
 */
export function useUnitMarks(units: GpsUnit[]): Record<number, UnitMark> {
  const linked = units.some((u) => u.vehicle !== null)
  const vehicles = useQuery({
    queryKey: ['gps', 'marks', 'vehicles'],
    queryFn: ({ signal }) => listVehicles({ q: '', kind: '', status: '', ordering: 'plate', page: 1, pageSize: 200 }, signal),
    enabled: linked,
  })
  const reminders = useQuery({ queryKey: ['gps', 'marks', 'reminders'], queryFn: ({ signal }) => getReminders(signal), enabled: linked })
  return useMemo(() => {
    const byId = new Map((vehicles.data?.results ?? []).map((v) => [v.id, v]))
    const overdue = new Set((reminders.data?.results ?? []).filter((r) => r.state === 'overdue').map((r) => r.vehicle))
    const out: Record<number, UnitMark> = {}
    for (const u of units) {
      const v = u.vehicle !== null ? byId.get(u.vehicle) : undefined
      const trip = v?.current_trip ?? null
      let tone: UnitTone = 'none'
      if (u.vehicle !== null) {
        if (v && (v.status === 'repair' || overdue.has(v.id))) tone = 'blocked'
        else if ((trip && MOVING.has(trip.code)) || (u.speed_kmh ?? 0) > 5) tone = 'moving'
        else tone = 'free'
      }
      out[u.id] = { tone, trip: trip ? { id: trip.id, number: trip.number, status: trip.status } : null }
    }
    return out
  }, [units, vehicles.data, reminders.data])
}
