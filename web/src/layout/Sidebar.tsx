import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { NavLink, useLocation } from 'react-router'
import { useBranding } from '../shared/branding/useBranding'
import { useSession } from '../shared/auth/useSession'
import { useUnread } from '../features/messenger/hooks'
import { visibleNav, type NavItem } from './nav'
import { applyNavPrefs, isDivider } from './navPrefs'
import { SearchField, SearchResults } from './GlobalSearch'
import { MobileAccount } from './MobileAccount'
import { useQuery } from '@tanstack/react-query'
import { api } from '../shared/api/client'

const LINK = 'flex items-center gap-2.5 rounded-control px-3 py-1.5 text-sm transition-colors'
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

/** Число активных заказов / рейсов в работе рядом с пунктом меню (как в макете): без завершённых и отменённых. */
function CountBadge({ kind }: { kind: 'orders' | 'trips' }) {
  const { t } = useTranslation()
  const data = useQuery({
    queryKey: [kind, 'status-counts', {}],
    queryFn: ({ signal }) => api.get<{ by_status: { code: string; is_final?: boolean; count: number }[] }>(`/${kind}/status-counts/`, {}, { signal }),
    staleTime: 60_000,
  }).data
  if (!data) return null
  const closed = (s: { code: string; is_final?: boolean }) => s.is_final === true || ['COMPLETED', 'CANCELLED', 'completed', 'cancelled'].includes(s.code)
  const n = (Array.isArray(data.by_status) ? data.by_status : []).filter((s) => !closed(s)).reduce((a, s) => a + s.count, 0)
  if (n === 0) return null
  return (
    <span className="ml-auto min-w-5 shrink-0 text-right text-xs tabular-nums text-muted" aria-label={t(`nav.activeCount.${kind}`, { count: n })}>
      {n > 999 ? '999+' : n}
    </span>
  )
}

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

/** Боковое меню: полоса во всю высоту слева на компьютере, шторка на телефоне. Пункты по умолчанию - разделами с заголовками. */
export function Sidebar({ onNavigate, flat = false }: { onNavigate?: () => void; flat?: boolean }) {
  const { t } = useTranslation()
  const { session } = useSession()
  const branding = useBranding()
  // порядок, вложенность, разделители, скрытие и иконки - личные настройки сотрудника (хранятся на сервере)
  const items = session ? applyNavPrefs(visibleNav(session), session.interface?.nav) : []
  // «Найти всё»: пока в поле есть текст, вместо пунктов меню показываются найденные записи
  const [query, setQuery] = useState('')
  const searching = query.trim() !== ''

  if (flat) return <MobileMenu items={items} onNavigate={onNavigate} />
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
      <SearchField value={query} onChange={setQuery} />
      {searching ? (
        <div className="thin-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          <SearchResults query={query} onPick={() => { setQuery(''); onNavigate?.() }} />
        </div>
      ) : (
      <nav aria-label={t('nav.label')} className="thin-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-2" onClick={(event) => { const link = (event.target as HTMLElement).closest('a')
          // Link сам вызывает preventDefault при переходе, поэтому признак «не закрывать» - отдельная метка у раскрывающей строки
          if (link && !link.dataset.keepOpen) onNavigate?.()
          if (link) delete link.dataset.keepOpen }}>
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
      )}
    </aside>
  )
}

/**
 * Меню на телефоне (как в макете): сверху сотрудник, профиль и настройки вида; ниже разделы
 * карточками с заголовком, пункты в две колонки. Порядок и скрытие - те же личные настройки меню.
 */
function MobileMenu({ items, onNavigate }: { items: ReturnType<typeof applyNavPrefs>; onNavigate?: () => void }) {
  const { t } = useTranslation()
  const groups: { key: string; title: string | null; items: NavItem[] }[] = []
  for (const item of items) {
    if (isDivider(item)) {
      groups.push({ key: item.key, title: item.group && item.group !== 'system' ? t(`nav.groups.${item.group}`) : null, items: [] })
      continue
    }
    if (groups.length === 0) groups.push({ key: 'top', title: null, items: [] })
    groups[groups.length - 1]?.items.push(item)
  }
  return (
    <nav aria-label={t('nav.label')} className="thin-scroll h-full space-y-3 overflow-y-auto bg-canvas p-3 pb-24"
      onClick={(event) => { const link = (event.target as HTMLElement).closest('a'); if (link) onNavigate?.() }}>
      <p className="px-1 text-2xl font-bold text-ink">{t('nav.menu')}</p>
      <MobileAccount onNavigate={onNavigate} />
      {groups.filter((g) => g.items.length > 0).map((g) => (
        <section key={g.key} className="rounded-card border border-line bg-surface p-2 shadow-card">
          {g.title ? <h2 className="px-2 pb-1 pt-1 text-xs font-semibold text-muted">{g.title}</h2> : null}
          <ul className="grid grid-cols-2 gap-0.5">
            {g.items.map((item) => <NavEntry key={item.key} item={{ ...item, children: undefined }} />)}
          </ul>
        </section>
      ))}
    </nav>
  )
}
