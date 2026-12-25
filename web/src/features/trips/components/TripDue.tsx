import { useTranslation } from 'react-i18next'
import { useSession } from '../../../shared/auth/useSession'
import type { Trip } from '../types'

const LOADING = ['PLANNED', 'ASSIGNED']

/** Маршрут рейса: «Алматы → Москва»; города не заполнены - пусто. */
export const tripRoute = (trip: Pick<Trip, 'plan'>): string => (trip.plan?.from && trip.plan.to ? `${trip.plan.from} → ${trip.plan.to}` : '')

/** Срок рейса одной строкой: погрузка до выезда, прибытие в пути; опоздание - красным. У завершённых рейсов срока нет. */
export function TripDue({ trip, className = '' }: { trip: Pick<Trip, 'plan' | 'status_code'>; className?: string }) {
  const { t } = useTranslation()
  const { session } = useSession()
  const { plan, status_code: code = '' } = trip
  if (!plan || code === 'COMPLETED' || code === 'CANCELLED') return null
  const kind = LOADING.includes(code) ? 'load' : code === 'UNLOADING' ? 'unload' : 'arrive'
  const day = kind === 'load' ? plan.load : plan.unload
  if (!day) return null
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: session?.company.timezone }).format(new Date())
  const text = plan.late > 0
    ? t(kind === 'load' ? 'trips.due.loadLate' : 'trips.due.late', { count: plan.late })
    : t(`trips.due.${kind}`, { date: day === today ? t('trips.due.today') : day.split('-').reverse().slice(0, 2).join('.') })
  return <span className={`block text-[13px] ${plan.late > 0 ? 'text-red-700 dark:text-red-400' : 'text-muted'} ${className}`}>{text}</span>
}
