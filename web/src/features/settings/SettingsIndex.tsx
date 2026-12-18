import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { ForbiddenPage } from '../errors/ForbiddenPage'
import { flattenNav, isAllowed, NAV, type NavItem } from '../../layout/nav'
import { useSession } from '../../shared/auth/useSession'
import { ChevronRight, Search, Settings } from '../../shared/ui/icons'
import { PageHeader } from '../../shared/ui/PageHeader'

/** Группы главной страницы настроек - те же, что слева в настройках. */
const SECTIONS: { section: NonNullable<NavItem['section']>; labelKey: string }[] = [
  { section: 'organization', labelKey: 'nav.sectionOrganization' },
  { section: 'data', labelKey: 'nav.sectionData' },
  { section: 'finance', labelKey: 'nav.sectionFinance' },
]

/** /settings: все доступные разделы настроек карточками по группам и поиск по названию; без прав - 403. */
export function SettingsIndex() {
  const { t } = useTranslation()
  const { session } = useSession()
  const [query, setQuery] = useState('')
  const group = NAV.find((item) => item.key === 'settings')
  const items = session ? flattenNav(group?.children ?? []).filter((item) => item.path !== undefined && isAllowed(item, session)) : []
  if (items.length === 0) return <ForbiddenPage />
  const needle = query.trim().toLowerCase()
  const groups = SECTIONS.map((g) => ({
    ...g,
    items: items.filter((i) => i.section === g.section && (!needle || t(i.labelKey).toLowerCase().includes(needle))),
  })).filter((g) => g.items.length > 0)
  return (
    <div className="space-y-4">
      <PageHeader icon={Settings} title={t('nav.settings')} />
      <div className="relative max-w-md">
        <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
        <input
          type="search"
          value={query}
          onChange={(e) => { setQuery(e.target.value) }}
          placeholder={t('nav.settingsSearch')}
          aria-label={t('nav.settingsSearch')}
          className="h-10 w-full rounded-control border border-line bg-surface pl-9 pr-3 text-sm outline-none placeholder:text-muted focus:border-brand-500"
        />
      </div>
      {groups.length === 0 ? <p className="text-sm text-muted">{t('search.empty')}</p> : (
        <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
          {groups.map((g) => (
            <section key={g.section} aria-labelledby={`settings-${g.section}`} className="rounded-card border border-line bg-surface shadow-card">
              <h2 id={`settings-${g.section}`} className="px-4 pb-1 pt-3 text-sm font-semibold">{t(g.labelKey)}</h2>
              <ul className="divide-y divide-line">
                {g.items.map((item) => {
                  const Icon = item.icon
                  return (
                    <li key={item.key}>
                      <Link to={item.path ?? '/settings'} className="flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-surface-2">
                        {Icon ? <Icon className="size-4 shrink-0 text-muted" aria-hidden="true" /> : null}
                        <span className="min-w-0 flex-1 truncate">{t(item.labelKey)}</span>
                        <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden="true" />
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
