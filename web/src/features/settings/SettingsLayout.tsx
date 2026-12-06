import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { NavLink, Outlet, useLocation } from 'react-router'
import { isAllowed, NAV, type NavItem } from '../../layout/nav'
import { useSession } from '../../shared/auth/useSession'
import { useIsMobile } from '../../shared/hooks/useIsMobile'
import { MobilePinned } from '../../shared/ui/MobilePinned'

/** Вкладки профиля слева направо; подпись «Финансы» короче названия страницы. */
const PROFILE_TABS: { key: string; labelKey: string }[] = [
  { key: 'company', labelKey: 'nav.company' },
  { key: 'legalentity', labelKey: 'nav.legalEntity' },
  { key: 'branding', labelKey: 'nav.branding' },
  { key: 'users', labelKey: 'nav.users' },
  { key: 'roles', labelKey: 'nav.roles' },
  { key: 'departments', labelKey: 'nav.departments' },
  { key: 'modules', labelKey: 'nav.modules' },
  { key: 'financesettings', labelKey: 'nav.financeTab' },
  { key: 'audit', labelKey: 'nav.audit' },
]

/** Группы левой навигации настроек: порядок и ключ подписи (nav.section*). */
const SECTIONS: { section: NonNullable<NavItem['section']>; labelKey: string }[] = [
  { section: 'organization', labelKey: 'nav.sectionOrganization' },
  { section: 'data', labelKey: 'nav.sectionData' },
  { section: 'finance', labelKey: 'nav.sectionFinance' },
]

/**
 * Оболочка настроек. На компьютере слева одна навигация с группами («Организация», «Данные и документы», «Финансы»),
 * справа выбранная страница. На телефоне страницы профиля идут с горизонтальными вкладками сверху,
 * а «Данные и документы» открываются из бокового меню. Права и модули проверяются так же, как в меню (isAllowed).
 */
export function SettingsLayout() {
  const { t } = useTranslation()
  const { session } = useSession()
  const group = NAV.find((item) => item.key === 'settings')
  const { pathname } = useLocation()
  const mobile = useIsMobile()
  const navRef = useRef<HTMLElement>(null)
  // активная вкладка прокручивается в видимую область (узкий экран)
  useEffect(() => {
    const active = navRef.current?.querySelector('[aria-current="page"]')
    // в jsdom (тесты) scrollIntoView не реализован
    if (active && typeof active.scrollIntoView === 'function') active.scrollIntoView({ inline: 'center', block: 'nearest' })
  }, [pathname])
  const items = session ? (group?.children ?? []).filter((item) => isAllowed(item, session)) : []
  const tabs = PROFILE_TABS.flatMap((tab) => {
    const item = items.find((i) => i.key === tab.key)
    return item ? [{ ...tab, to: item.path ?? '/settings', icon: item.icon }] : []
  })
  const inProfile = tabs.some((tab) => pathname.startsWith(tab.to))
  const groups = SECTIONS.map((g) => ({ ...g, items: items.filter((i) => i.section === g.section && i.path !== undefined) })).filter((g) => g.items.length > 0)

  if (!mobile) {
    return (
      <div className="flex items-start gap-4">
        <nav
          aria-label={t('nav.settingsLabel')}
          className="thin-scroll sticky top-0 hidden max-h-[calc(100vh-5rem)] w-56 shrink-0 space-y-3 overflow-y-auto rounded-card border border-line bg-surface p-2 shadow-card md:block"
        >
          {groups.map((g) => (
            <div key={g.section}>
              <p className="px-2.5 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wide text-muted">{t(g.labelKey)}</p>
              <ul className="space-y-0.5">
                {g.items.map((item) => {
                  const Icon = item.icon
                  return (
                    <li key={item.key}>
                      <NavLink
                        to={item.path ?? '/settings'}
                        className={({ isActive }) =>
                          `flex items-center gap-2 rounded-control px-2.5 py-1.5 text-[13px] transition-colors ${
                            isActive ? 'bg-brand-50 font-medium text-brand-700 dark:bg-white/10 dark:text-brand-100' : 'text-muted hover:bg-surface-2 hover:text-ink'
                          }`
                        }
                      >
                        {Icon ? <Icon className="size-4 shrink-0" aria-hidden="true" /> : null}
                        <span className="truncate">{t(item.labelKey)}</span>
                      </NavLink>
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </nav>
        <div className="min-w-0 flex-1">
          <Outlet />
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {inProfile ? (
        <MobilePinned>
        <nav
          ref={navRef}
          aria-label={t('nav.settingsLabel')}
          className="thin-scroll scroll-shadow-x flex gap-1 overflow-x-auto max-md:touch-pan-x rounded-card border border-line bg-surface p-1 shadow-card [--scroll-bg:var(--ui-canvas)]"
        >
          {tabs.map((tab) => {
            const Icon = tab.icon
            return (
              <NavLink
                key={tab.key}
                to={tab.to}
                aria-label={t(tab.labelKey)}
                title={t(tab.labelKey)}
                className={({ isActive }) =>
                  `flex shrink-0 items-center gap-2 whitespace-nowrap rounded-control px-3 py-1.5 text-[13px] transition-colors max-md:flex-col max-md:justify-center max-md:gap-0.5 max-md:px-2.5 max-md:py-1 max-md:text-[11px] ${
                    isActive ? 'bg-brand-50 font-medium text-brand-700 dark:bg-white/10 dark:text-brand-100' : 'text-muted hover:bg-surface-2 hover:text-ink'
                  }`
                }
              >
                {Icon ? <Icon className="size-3.5 shrink-0" aria-hidden="true" /> : null}
                <span>{t(tab.labelKey)}</span>
              </NavLink>
            )
          })}
        </nav>
        </MobilePinned>
      ) : null}
      <div className="min-w-0">
        <Outlet />
      </div>
    </div>
  )
}
