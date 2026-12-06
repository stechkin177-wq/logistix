import type { Session } from '../shared/api/types'
import {
  Bell, Blocks, Wrench, ClipboardList, BookOpen, Boxes, Building, Building2, CarFront, FileCog, FileStack, FileText, Hash, LayoutDashboard, Library, MessageSquare, Network,
  KeyRound, Landmark, Mail, MapPin, Package, Palette, Radar, Route, ScanText, Settings, Tag, ShieldCheck, SlidersHorizontal, Trash2, Truck, UserRound, Users, Wallet,
  type LucideIcon,
} from '../shared/ui/icons'

export interface NavItem {
  key: string
  /** Ключ i18n подписи. */
  labelKey: string
  /** Путь; у группы без собственной страницы (Настройки) его нет. */
  path?: string
  /** Право, нужное для пункта. У группы без path права нет - видна, если виден хоть один дочерний. */
  permission?: string
  /** Модуль, который должен быть включён (иначе пункт скрыт). */
  module?: string
  /** Достаточно любого из модулей (пункт скрыт, если не включён ни один). */
  anyModule?: string[]
  /** Достаточно любого из прав. */
  anyPermission?: string[]
  /** Значок со счётчиком справа от подписи (непрочитанные сообщения). */
  badge?: 'messenger'
  /** Иконка пункта меню. */
  icon?: LucideIcon
  /** Раздел страницы настроек, в котором стоит пункт (для боковой навигации настроек). */
  section?: 'organization' | 'data' | 'finance'
  children?: NavItem[]
}

export const NAV: NavItem[] = [
  { key: 'dashboard', labelKey: 'nav.dashboard', path: '/', permission: 'orders.view', icon: LayoutDashboard },
  { key: 'clients', labelKey: 'nav.clients', path: '/clients', permission: 'clients.view', module: 'logistics', icon: Building2 },
  { key: 'carriers', labelKey: 'nav.carriers', path: '/carriers', permission: 'carriers.view', module: 'forwarding', icon: Truck },
  {
    key: 'orders',
    labelKey: 'nav.orders',
    path: '/orders',
    permission: 'orders.view',
    module: 'logistics',
    icon: Package,
    children: [
      { key: 'consignments', labelKey: 'nav.consignments', path: '/consignments', permission: 'consignments.view', module: 'logistics', icon: Boxes },
      { key: 'trips', labelKey: 'nav.trips', path: '/trips', permission: 'trips.view', module: 'logistics', icon: Route },
    ],
  },
  { key: 'board', labelKey: 'nav.board', path: '/board', anyPermission: ['board.view', 'board.publish'], anyModule: ['forwarding', 'fleet'], icon: Radar },
  { key: 'vehicles', labelKey: 'nav.vehicles', path: '/vehicles', permission: 'fleet.view', module: 'fleet', icon: CarFront },
  { key: 'gps', labelKey: 'nav.gps', path: '/gps', permission: 'gps.view', module: 'gps', icon: MapPin },
  { key: 'ocr', labelKey: 'nav.ocr', path: '/ocr', permission: 'ocr.view', module: 'ocr', icon: ScanText },
  { key: 'reports', labelKey: 'nav.reports', path: '/reports', anyPermission: ['ocr.view', 'finance.view', 'drivers.view'], module: 'drivers', icon: ClipboardList },
  { key: 'maintenance', labelKey: 'nav.maintenance', path: '/maintenance', permission: 'fleet.view', module: 'fleet', icon: Wrench },
  { key: 'drivers', labelKey: 'nav.drivers', path: '/drivers', permission: 'drivers.view', module: 'drivers', icon: UserRound },
  { key: 'finance', labelKey: 'nav.finance', path: '/finance', permission: 'finance.view', module: 'finance', icon: Wallet },
  { key: 'mail', labelKey: 'nav.mail', path: '/mail', permission: 'mail.view', icon: Mail },
  { key: 'messenger', labelKey: 'nav.messenger', path: '/messenger', permission: 'messenger.use', module: 'messenger', badge: 'messenger', icon: MessageSquare },
  { key: 'knowledge', labelKey: 'nav.knowledge', path: '/knowledge', permission: 'knowledge.view', icon: Library },
  { key: 'documents', labelKey: 'nav.documents', path: '/documents', permission: 'documents.view', module: 'documents', icon: FileText },
  { key: 'trash', labelKey: 'nav.trash', path: '/trash', permission: 'trash.view', icon: Trash2 },
  {
    key: 'settings',
    labelKey: 'nav.settings',
    icon: Settings,
    children: [
      { key: 'company', labelKey: 'nav.company', path: '/settings/company', permission: 'company.view', icon: Building, section: 'organization' },
      { key: 'legalentity', labelKey: 'nav.legalEntity', path: '/settings/legal-entity', permission: 'company.view', icon: Landmark, section: 'organization' },
      { key: 'branding', labelKey: 'nav.branding', path: '/settings/branding', permission: 'company.view', icon: Palette, section: 'organization' },
      { key: 'users', labelKey: 'nav.users', path: '/settings/users', permission: 'users.view', icon: Users, section: 'organization' },
      { key: 'departments', labelKey: 'nav.departments', path: '/settings/departments', permission: 'users.view', icon: Network, section: 'organization' },
      { key: 'roles', labelKey: 'nav.roles', path: '/settings/roles', permission: 'roles.view', icon: ShieldCheck, section: 'organization' },
      { key: 'audit', labelKey: 'nav.audit', path: '/settings/audit', permission: 'audit.view', icon: KeyRound, section: 'organization' },
      { key: 'modules', labelKey: 'nav.modules', path: '/settings/modules', permission: 'company.manage_modules', icon: Blocks, section: 'organization' },
      { key: 'gpssettings', labelKey: 'nav.gpsSettings', path: '/settings/gps', permission: 'gps.manage', module: 'gps', icon: MapPin, section: 'data' },
      { key: 'ocrsettings', labelKey: 'nav.ocrSettings', path: '/settings/ocr', permission: 'ocr.manage', module: 'ocr', icon: ScanText, section: 'data' },
      { key: 'notifsettings', labelKey: 'nav.notificationSettings', path: '/settings/notifications', module: 'notifications', icon: Bell, section: 'data' },
      { key: 'mailsettings', labelKey: 'nav.mailSettings', path: '/settings/mail', permission: 'mail.manage_account', icon: Mail, section: 'data' },
      { key: 'labels', labelKey: 'nav.labels', path: '/settings/labels', permission: 'labels.manage', icon: Tag, section: 'data' },
      { key: 'handbooks', labelKey: 'nav.handbooks', path: '/settings/handbooks', permission: 'handbooks.view', icon: BookOpen, section: 'data' },
      { key: 'doctypes', labelKey: 'nav.docTypes', path: '/settings/document-types', anyModule: ['fleet', 'drivers'], anyPermission: ['fleet.view', 'drivers.view'], icon: FileCog, section: 'data' },
      { key: 'numbering', labelKey: 'nav.numbering', path: '/settings/numbering', permission: 'numbering.view', icon: Hash, section: 'data' },
      { key: 'doctemplates', labelKey: 'nav.doctemplates', path: '/settings/document-templates', permission: 'documents.view', module: 'documents', icon: FileStack, section: 'data' },
      { key: 'financesettings', labelKey: 'nav.financeSettings', path: '/settings/finance', permission: 'finance.manage_settings', module: 'finance', icon: SlidersHorizontal, section: 'finance' },
    ],
  },
]

type Access = Pick<Session, 'permissions' | 'modules'>

export function isAllowed(item: NavItem, access: Access): boolean {
  if (item.permission && !access.permissions.includes(item.permission)) return false
  if (item.module && !access.modules.includes(item.module)) return false
  if (item.anyPermission && !item.anyPermission.some((p) => access.permissions.includes(p))) return false
  if (item.anyModule && !item.anyModule.some((m) => access.modules.includes(m))) return false
  return true
}

/** Пункты меню, доступные сессии. UI только скрывает - сервер всё равно проверяет. */
export function visibleNav(access: Access, items: NavItem[] = NAV): NavItem[] {
  const result: NavItem[] = []
  for (const item of items) {
    const children = item.children ? visibleNav(access, item.children) : undefined
    if (item.path === undefined) {
      if (children && children.length > 0) result.push({ ...item, children })
    } else if (isAllowed(item, access)) {
      result.push(children ? { ...item, children } : item)
    }
  }
  return result
}

export function flattenNav(items: NavItem[] = NAV): NavItem[] {
  return items.flatMap((item) => [item, ...flattenNav(item.children ?? [])])
}
