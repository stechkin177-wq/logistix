import { useTranslation } from 'react-i18next'
import { NavLink, useLocation } from 'react-router'
import { useBranding } from '../shared/branding/useBranding'
import { useSession } from '../shared/auth/useSession'
import { visibleNav, type NavItem } from './nav'
import { applyNavPrefs, isDivider } from './navPrefs'
import { CountBadge, MessengerBadge } from './navBadges'

const LINK = 'flex items-center gap-2.5 rounded-control px-3 py-1.5 text-sm transition-colors'
const ACTIVE = 'bg-brand-50 font-medium text-brand-700 dark:bg-white/10 dark:text-brand-100'
const IDLE = 'text-muted hover:bg-surface-2 hover:text-ink'

function NavEntry({ item, child = false }: { item: NavItem; child?: boolean }) {
  const { t } = useTranslation()
  const { pathname } = useLocation()
  const Icon = item.icon
  const iconCls = child ? 'size-4' : 'size-[18px]'
  // Группа настроек - одна строка меню: подразделы открываются слева на самой странице настроек
  const isSettingsHub = item.path === undefined && item.key === 'settings'
  const to = isSettingsHub ? '/settings' : item.path
  if (to === undefined) return null
  const hubActive = isSettingsHub && pathname.startsWith('/settings')
  return (
    <li className={child ? 'relative before:absolute before:-left-2 before:top-1/2 before:h-px before:w-2 before:bg-line' : 'relative'}>
      <NavLink
        to={to}
        end={to === '/' || isSettingsHub}
        className={({ isActive }) => `${LINK} ${child ? 'gap-2 py-1.5 pl-2 pr-1.5 text-[13px]' : ''} ${isActive || hubActive ? ACTIVE : IDLE}`}
      >
        {Icon ? <Icon className={`${iconCls} shrink-0`} aria-hidden="true" /> : null}
        <span className="truncate">{t(item.labelKey)}</span>
        {item.badge === 'messenger' ? <MessengerBadge /> : item.badge ? <CountBadge kind={item.badge} /> : null}
      </NavLink>
      {!isSettingsHub && item.children ? (
        <ul className="mb-1 ml-[1.375rem] mt-0.5 space-y-0.5 border-l border-line pl-2">
          {item.children.map((c) => (
            <NavEntry key={c.key} item={c} child />
          ))}
        </ul>
      ) : null}
    </li>
  )
}

/** Боковое меню: полоса во всю высоту слева на компьютере (на телефоне - страница «Меню»). Пункты по умолчанию - разделами с заголовками. */
export function Sidebar() {
  const { t } = useTranslation()
  const { session } = useSession()
  const branding = useBranding()
  // порядок, вложенность, разделители, скрытие и иконки - личные настройки сотрудника (хранятся на сервере)
  const items = session ? applyNavPrefs(visibleNav(session), session.interface?.nav) : []
  return (
    <aside
      className="flex h-full w-60 shrink-0 flex-col border-r border-line bg-surface"
    >
      <div className="flex h-14 items-center gap-2.5 px-4">
        {branding.logo_url ? (
          <img src={branding.logo_url} alt="" className="size-7 rounded-md object-contain" />
        ) : (
          <span aria-hidden="true" className="inline-flex size-7 items-center justify-center rounded-md bg-brand-600 text-xs font-bold text-brand-fg">
            {branding.app_name.charAt(0).toUpperCase()}
          </span>
        )}
        <span className="truncate text-sm font-semibold">{branding.app_name}</span>
      </div>
      <nav aria-label={t('nav.label')} className="thin-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        <ul className="space-y-0.5">
          {items.map((item) => {
            if (!isDivider(item)) return <NavEntry key={item.key} item={item} />
            // заголовок раздела меню по умолчанию; последний раздел (корзина, настройки) и свои разделители - просто линия
            if (item.group && item.group !== 'system') {
              return <li key={item.key} role="presentation" className="px-3 pb-0.5 pt-2.5 text-xs font-semibold text-muted first:pt-1">{t(`nav.groups.${item.group}`)}</li>
            }
            return <li key={item.key} role="separator" className="my-1.5 border-t border-line" />
          })}
        </ul>
      </nav>
    </aside>
  )
}
