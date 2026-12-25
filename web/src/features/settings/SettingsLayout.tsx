import { useTranslation } from 'react-i18next'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router'
import { isAllowed, NAV, type NavItem } from '../../layout/nav'
import { useSession } from '../../shared/auth/useSession'
import { useIsMobile } from '../../shared/hooks/useIsMobile'
import { Settings } from '../../shared/ui/icons'
import { Tabs } from '../../shared/ui/Tabs'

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
  const navigate = useNavigate()
  const mobile = useIsMobile()
  const items = session ? (group?.children ?? []).filter((item) => isAllowed(item, session)) : []
  // телефон: одна панель вкладок, как в остальных разделах; остальные страницы - под «Ещё»
  const tabs = items.filter((i) => i.path !== undefined).sort((x, y) => SECTIONS.findIndex((g) => g.section === x.section) - SECTIONS.findIndex((g) => g.section === y.section)).map((item) => ({
    key: item.key, label: t(item.labelKey), short: item.key === 'financesettings' ? t('nav.financeTab') : item.key === 'legalentity' ? t('parties.tabRequisites') : undefined,
    to: item.path ?? '/settings', icon: item.icon ?? Settings,
  }))
  const inProfile = tabs.length > 0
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
        <Tabs
          pinned
          label={t('nav.settingsLabel')}
          tabs={tabs}
          active={tabs.find((x) => pathname === x.to || pathname.startsWith(`${x.to}/`))?.key ?? ''}
          onChange={(key) => { void navigate(tabs.find((x) => x.key === key)?.to ?? '/settings') }}
        />
      ) : null}
      <div className="min-w-0">
        <Outlet />
      </div>
    </div>
  )
}
