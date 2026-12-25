import { Fragment, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router'
import { useReportsToCheck } from '../features/reports/hooks'
import { useSession } from '../shared/auth/useSession'
import { Menu, Plus } from '../shared/ui/icons'
import { BarTab, BottomBar } from './MobileBar'
import { mobileTabs } from './mobileTabs'
import { visibleNav } from './nav'
import { QuickCreate, useQuickItems } from './QuickCreate'
import { currentSection } from './TopBar'

/** Нижняя полоса телефона: Дашборд, Рейсы, «+», Отчёты (или Заказы) и Меню со всеми остальными разделами. */
export function MobileTabBar() {
  const { t } = useTranslation()
  const { session } = useSession()
  const { pathname } = useLocation()
  const quick = useQuickItems()
  const toCheck = useReportsToCheck().length
  const [quickOpen, setQuickOpen] = useState(false)
  const tabs = session ? mobileTabs(session) : []
  const section = session ? currentSection(pathname, visibleNav(session))?.key : undefined
  return (
    <BottomBar label={t('nav.mobileLabel')}>
      {tabs.map((item, index) => (
        <Fragment key={item.key}>
          <BarTab to={item.path ?? '/'} end={item.path === '/'} icon={item.icon} label={t(item.shortKey ?? item.labelKey)}
            count={item.key === 'reports' ? toCheck : 0} countLabel={t('dashboard.cards.todo.reports', { count: toCheck })} />
          {index === 1 && quick.length > 0 ? (
            <span className="flex flex-1 items-center justify-center">
              <button type="button" aria-label={t('nav.quickCreate')} title={t('nav.quickCreate')} onClick={() => { setQuickOpen(true) }}
                className="flex size-[50px] -translate-y-2.5 items-center justify-center rounded-full bg-brand-700 text-white shadow-lg active:scale-95">
                <Plus className="size-6" aria-hidden="true" />
              </button>
            </span>
          ) : null}
        </Fragment>
      ))}
      <BarTab to="/menu" icon={Menu} label={t('nav.menu')} active={pathname === '/menu' || !tabs.some((i) => i.key === section)} />
      {quickOpen ? <QuickCreate items={quick} onClose={() => { setQuickOpen(false) }} /> : null}
    </BottomBar>
  )
}
