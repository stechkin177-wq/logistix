import { useSession } from '../../shared/auth/useSession'

/** «Карман» владельца-водителя: водитель с правами на финансы (расходы и итоги); остальное - по правам и модулям. */
export function usePocket() {
  const { session } = useSession()
  const has = (permission: string) => Boolean(session?.permissions.includes(permission))
  const module = (code: string) => Boolean(session?.modules.includes(code))
  const pocket = has('driver.use') && has('finance.view') && module('finance')
  return {
    pocket,
    expenses: pocket,
    summary: pocket,
    vehicle: pocket && has('fleet.view') && module('fleet'),
    quickTrip: pocket && has('orders.create') && has('trips.create') && module('logistics'),
    receipts: pocket && has('finance.create') && module('ocr'),
  }
}

/** Месяц ГГГГ-ММ со сдвигом (для переключателя «назад/вперёд»). */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number]
  const d = new Date(Date.UTC(y, m - 1 + delta, 1))
  return `${String(d.getUTCFullYear())}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}
export const currentMonth = () => {
  const d = new Date()
  return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}`
}
