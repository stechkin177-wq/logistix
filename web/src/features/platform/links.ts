import { CreditCard, History, Landmark, Phone, Radar, Send, UserPlus, Users } from '../../shared/ui/icons'

/** Разделы управления - прямо в левой панели, на телефоне - на нижней полосе и в «Меню». */
export const LINKS = [
  { to: '/platform/companies', labelKey: 'platform.manage.tabs.companies', icon: Landmark, match: ['/platform/companies'] },
  { to: '/platform/plans', labelKey: 'platform.manage.tabs.plans', icon: CreditCard, match: ['/platform/plans'] },
  { to: '/platform/history', labelKey: 'platform.manage.tabs.history', icon: History, match: ['/platform/history'] },
  { to: '/platform/telegram', labelKey: 'platform.manage.tabs.telegram', icon: Send, match: ['/platform/telegram'] },
  { to: '/platform/signup', labelKey: 'platform.manage.tabs.signup', icon: UserPlus, match: ['/platform/signup'] },
  { to: '/platform/contacts', labelKey: 'platform.manage.tabs.contacts', icon: Phone, match: ['/platform/contacts'] },
  { to: '/platform/board', labelKey: 'platform.manage.tabs.board', icon: Radar, match: ['/platform/board'] },
  { to: '/platform/seats', labelKey: 'platform.manage.tabs.seats', icon: Users, match: ['/platform/seats'] },
]

/** Разделы, которые на телефоне стоят на нижней полосе. */
export const BAR = ['/platform/companies', '/platform/contacts']
