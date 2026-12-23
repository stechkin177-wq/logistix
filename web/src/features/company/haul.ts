import { useSession } from '../../shared/auth/useSession'
import type { Activity } from './activity'

/** Кто везёт рейс: своя машина или наёмный перевозчик. */
export type Haul = 'own' | 'hired'

interface TripParty {
  carrier?: number | null
  carrier_name?: string | null
  vehicle?: number | null
  vehicle_plate?: string
  driver?: number | null
  own_transport?: boolean
}

/** Компания возит только сама: перевозчиков в её работе нет. */
export const onlyOwn = (activity: Activity | undefined) => activity === 'carrier' || activity === 'solo'

/**
 * Вид рейса выбирается сам: есть перевозчик - наёмная, иначе своя машина. Пока никто не назначен,
 * решает тип компании; у смешанной - null («не назначено»).
 */
export function haulOf(trip: TripParty, activity: Activity | undefined): Haul | null {
  if (trip.carrier || trip.carrier_name) return 'hired'
  if (trip.vehicle || trip.driver || trip.own_transport || onlyOwn(activity)) return 'own'
  if (activity === 'forwarder') return 'hired'
  return trip.vehicle_plate ? 'own' : null
}

/** Подпись «никто не назначен» по типу компании. */
export const nobodyKey = (activity: Activity | undefined) =>
  onlyOwn(activity) ? 'orders.needVehicle' : activity === 'forwarder_carrier' ? 'orders.noExecutor' : 'orders.noCarrier'

export function useHaul() {
  const activity = useSession().session?.company.activity
  return {
    activity,
    onlyOwn: onlyOwn(activity),
    /** Пометки «Своя машина» и «Наёмная» нужны, только когда бывает и то и другое. */
    mixed: activity === 'forwarder_carrier',
    nobody: nobodyKey(activity),
    haulOf: (trip: TripParty) => haulOf(trip, activity),
  }
}
