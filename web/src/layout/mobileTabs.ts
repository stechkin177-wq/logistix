import type { Session } from '../shared/api/types'
import { flattenNav, visibleNav, type NavItem } from './nav'

/**
 * Разделы нижней полосы телефона: дашборд, рейсы и отчёты водителей; у экспедитора вместо отчётов - заказы.
 * Недоступные заменяются следующими по списку. Посередине стоит «+», последним - «Меню».
 */
export function mobileTabs(session: Session): NavItem[] {
  const shown = flattenNav(visibleNav(session))
  const order = ['dashboard', 'trips', ...(session.company.activity === 'forwarder' ? [] : ['reports']), 'orders', 'finance', 'clients', 'vehicles']
  return order.map((key) => shown.find((i) => i.key === key && i.path !== undefined)).filter((i) => i !== undefined).slice(0, 3)
}
