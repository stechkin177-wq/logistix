import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useIsMobile } from '../shared/hooks/useIsMobile'
import { NavLink, useLocation } from 'react-router'
import { useBranding } from '../shared/branding/useBranding'
import { useSession } from '../shared/auth/useSession'
import { ChevronDown } from '../shared/ui/icons'
import { useUnread } from '../features/messenger/hooks'
import { visibleNav, type NavItem } from './nav'
import { applyNavPrefs, isDivider } from './navPrefs'

const LINK = 'flex items-center gap-2.5 rounded-control px-3 py-2 text-sm transition-colors'
const ACTIVE = 'bg-brand-50 font-medium text-brand-700 dark:bg-white/10 dark:text-brand-100'
const IDLE = 'text-muted hover:bg-surface-2 hover:text-ink'

/** Число непрочитанных сообщений рядом с пунктом «Мессенджер». */
function MessengerBadge() {
  const { t } = useTranslation()
  const total = useUnread().data?.total ?? 0
  if (total === 0) return null
  return (
    <span className="ml-auto min-w-5 shrink-0 rounded-full bg-brand-600 px-1.5 text-center text-[11px] font-semibold leading-5 text-brand-fg" aria-label={t('messenger.unreadCount', { count: total })}>
      {total > 99 ? '99+' : total}
    </span>
  )
}

function NavEntry({ item, child = false }: { item: NavItem; child?: boolean }) {
  const { t } = useTranslation()
  const { pathname } = useLocation()
  const [manual, setManual] = useState<boolean | null>(null)
  const mobile = useIsMobile()
  const Icon = item.icon
  const iconCls = child ? 'size-4' : 'size-[18px]'
  // Группа настроек - одна строка меню: подразделы открываются слева на самой странице настроек
  const isSettingsHub = item.path === undefined && item.key === 'settings'
  const to = isSettingsHub ? '/settings' : item.path
  if (to === undefined) return null
  const hubActive = isSettingsHub && (pathname === '/settings' || (item.children ?? []).some((c) => c.section === 'data' && c.path !== undefined && pathname.startsWith(c.path)))
  // «Данные и документы» - раскрывающийся список под «Настройки»; сам открывается, когда в нём работаем
  const dataItems = isSettingsHub ? (item.children ?? []).filter((c) => c.section === 'data') : []
  const inData = dataItems.some((c) => c.path !== undefined && pathname.startsWith(c.path))
  const expanded = manual ?? inData
  return (
    <li className={child ? 'relative before:absolute before:-left-2 before:top-1/2 before:h-px before:w-2 before:bg-line' : 'relative'}>
      <NavLink
        to={to}
        end={to === '/' || isSettingsHub}
        // на телефоне нажатие на «Настройки» раскрывает список подразделов вниз, а не уходит на страницу
        onClick={(event) => {
          if (isSettingsHub && mobile && dataItems.length > 0) { event.preventDefault(); (event.currentTarget as HTMLElement).dataset.keepOpen = '1'; setManual(!expanded) }
        }}
        className={({ isActive }) => `${LINK} ${child ? 'gap-2 py-1.5 pl-2 pr-1.5 text-[13px]' : ''} ${dataItems.length > 0 ? 'pr-12' : ''} ${isActive || hubActive ? ACTIVE : IDLE}`}
      >
        {Icon ? <Icon className={`${iconCls} shrink-0`} aria-hidden="true" /> : null}
        <span className="truncate">{t(item.labelKey)}</span>
        {item.badge === 'messenger' ? <MessengerBadge /> : null}
      </NavLink>
      {dataItems.length > 0 ? (
        <>
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={t('nav.sectionData')}
            title={t('nav.sectionData')}
            onClick={(event) => { event.preventDefault(); event.stopPropagation(); setManual(!expanded) }}
            className="absolute right-0 top-0 inline-flex h-9 w-11 items-center justify-center rounded-control text-muted hover:text-ink md:h-9"
          >
            <ChevronDown className={`size-4 transition-transform ${expanded ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
          {expanded ? (
            <ul className="mb-1 ml-[1.375rem] mt-0.5 space-y-0.5 border-l border-line pl-2">
              {dataItems.map((c) => <NavEntry key={c.key} item={c} child />)}
            </ul>
          ) : null}
        </>
      ) : null}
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

/** Боковое меню: плавающая панель на компьютере, полноэкранная шторка на телефоне. */
export function Sidebar({ onNavigate, flat = false }: { onNavigate?: () => void; flat?: boolean }) {
  const { t } = useTranslation()
  const { session } = useSession()
  const branding = useBranding()
  // порядок, вложенность, разделители, скрытие и иконки - личные настройки сотрудника (хранятся на сервере)
  const items = session ? applyNavPrefs(visibleNav(session), session.interface?.nav) : []

  return (
    <aside
      className={`flex h-full shrink-0 flex-col bg-surface ${flat ? 'w-full' : 'w-60 rounded-card border border-line shadow-card'}`}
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
      <nav aria-label={t('nav.label')} className="thin-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-2" onClick={(event) => { const link = (event.target as HTMLElement).closest('a')
          // Link сам вызывает preventDefault при переходе, поэтому признак «не закрывать» - отдельная метка у раскрывающей строки
          if (link && !link.dataset.keepOpen) onNavigate?.()
          if (link) delete link.dataset.keepOpen }}>
        <ul className="space-y-0.5">
          {items.map((item) => (isDivider(item) ? <li key={item.key} role="separator" className="my-1.5 border-t border-line" /> : <NavEntry key={item.key} item={item} />))}
        </ul>
      </nav>
    </aside>
  )
}
