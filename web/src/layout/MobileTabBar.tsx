import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { NavLink } from 'react-router'
import { useSession } from '../shared/auth/useSession'
import { Menu, Plus } from '../shared/ui/icons'
import { flattenNav, visibleNav } from './nav'
import { QuickCreate, useQuickItems } from './QuickCreate'

/** Разделы, вынесенные на нижнюю панель телефона (по порядку, только доступные сессии). */
const PRIMARY = ['dashboard', 'orders', 'trips', 'finance', 'clients']

/** Нижняя навигация для телефона: главные разделы, «+» (что создать) посередине и кнопка «Меню» с остальными. */
export function MobileTabBar({ onMenu }: { onMenu: () => void }) {
  const { t } = useTranslation()
  const { session } = useSession()
  const shown = session ? flattenNav(visibleNav(session)) : []
  const quick = useQuickItems()
  const [quickOpen, setQuickOpen] = useState(false)
  // «+» посередине - новый заказ (кто может создавать заказы); тогда разделов три, «Финансы» - в меню
  const canCreate = quick.length > 0
  const tabs = PRIMARY.map((key) => shown.find((i) => i.key === key && i.path !== undefined)).filter((i) => i !== undefined).slice(0, canCreate ? 3 : 4)
  const plus = canCreate ? (
    <div key="plus" className="flex flex-1 items-center justify-center">
      <button
        type="button"
        aria-label={t('nav.quickCreate')}
        onClick={() => { setQuickOpen(true) }}
        className="flex size-12 -translate-y-2 items-center justify-center rounded-full bg-brand-600 text-brand-fg shadow-lg active:scale-95"
      >
        <Plus className="size-6" aria-hidden="true" />
      </button>
    </div>
  ) : null
  return (
    <nav
      aria-label={t('nav.mobileLabel')}
      className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      {tabs.map((item) => {
        const Icon = item.icon
        return (
          <NavLink
            key={item.key}
            to={item.path ?? '/'}
            end={item.path === '/'}
            className={({ isActive }) =>
              `flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 px-1 text-[11px] ${isActive ? 'font-medium text-brand-700 dark:text-brand-200' : 'text-muted'}`
            }
          >
            {Icon ? <Icon className="size-5" aria-hidden="true" /> : null}
            <span className="max-w-full truncate">{t(item.labelKey)}</span>
          </NavLink>
        )
      }).flatMap((node, index) => (index === 1 && plus ? [node, plus] : [node]))}
      <button
        type="button"
        onClick={onMenu}
        className="flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 px-1 text-[11px] text-muted"
      >
        <Menu className="size-5" aria-hidden="true" />
        <span>{t('nav.menu')}</span>
      </button>
      {quickOpen ? <QuickCreate items={quick} onClose={() => { setQuickOpen(false) }} /> : null}
    </nav>
  )
}
