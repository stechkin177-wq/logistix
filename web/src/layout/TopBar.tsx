import { useTranslation } from 'react-i18next'
import { matchPath, useLocation } from 'react-router'
import { useSession } from '../shared/auth/useSession'
import { MobileSearch } from './MobileSearch'
import { LanguageSwitch } from '../shared/ui/LanguageSwitch'
import { flattenNav, visibleNav, type NavItem } from './nav'
import { NotificationBell } from '../features/notifications/NotificationBell'
import { HintButton } from '../shared/ui/HintButton'
import { ProfileMenu } from './ProfileMenu'

/** Раздел меню, которому принадлежит адрес: самый длинный совпавший путь (карточки заказов и рейсов - в своём разделе). */
export function currentSection(pathname: string, items: NavItem[]): NavItem | undefined {
  const flat = flattenNav(items).filter((i): i is NavItem & { path: string } => i.path !== undefined)
  const match = flat
    .filter((i) => (i.path === '/' ? pathname === '/' : matchPath({ path: i.path, end: false }, pathname) !== null))
    .sort((a, b) => b.path.length - a.path.length)[0]
  if (match) return match
  // страницы настроек без своего пункта (/settings) - сам раздел «Настройки»
  return items.find((i) => i.key === 'settings' && pathname.startsWith('/settings'))
}

/**
 * Верхняя полоса - системная: слева название раздела, справа поиск, подсказка, уведомления, язык и профиль.
 * Кнопки, значки и статусы страниц сюда не ставим - их место на самой странице (правило владельца).
 */
export function TopBar({ titleRef }: { titleRef?: (el: HTMLDivElement | null) => void }) {
  const { t } = useTranslation()
  const { session } = useSession()
  const { pathname } = useLocation()
  const items = session ? visibleNav(session) : []
  const section = currentSection(pathname, items)
  // организационные и финансовые страницы настроек - это «Профиль»
  const inProfile = section?.section === 'organization' || section?.section === 'finance'
  return (
    <header className="relative flex h-12 shrink-0 touch-none select-none items-center gap-3 border-b border-line bg-surface px-3 md:h-auto md:border-b-0 md:bg-transparent md:px-5 md:pb-0 md:pt-3">
      {section || pathname === '/menu' ? (
        <p className="min-w-0 truncate text-lg font-bold text-ink md:hidden">
          {inProfile ? t('nav.profileTitle') : t(section?.labelKey ?? 'nav.menu')}
        </p>
      ) : null}
      {/* название раздела (его ставит PageHeader на компьютере) */}
      <div ref={titleRef} className="hidden min-w-0 flex-1 md:flex" />
      <div className="ml-auto flex shrink-0 items-center gap-1 md:gap-2">
        <MobileSearch />
        <HintButton />
        <NotificationBell />
        <div className="hidden items-center md:flex">
          <LanguageSwitch />
        </div>
        {/* зазор, чтобы значки не слипались с кнопкой профиля */}
        <ProfileMenu className="md:ml-3" />
      </div>
    </header>
  )
}
