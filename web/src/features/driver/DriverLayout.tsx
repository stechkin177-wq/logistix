import { useTranslation } from 'react-i18next'
import { NavLink, Outlet } from 'react-router'
import { useSession } from '../../shared/auth/useSession'
import { NotificationBell } from '../notifications/NotificationBell'
import { Toaster } from '../../shared/ui/Toaster'
import { ChartColumn, Route, UserRound, Wallet, Wrench } from '../../shared/ui/icons'
import { usePocket } from '../pocket/usePocket'
import { usePendingReports } from '../reports/hooks'
import { OfflineBanner } from './offline/OfflineBanner'
import { OfflineProvider } from './offline/OfflineProvider'
import { useDriverPwa } from './pwa'

const TABS = [
  { to: '/driver', end: true, icon: Route, key: 'trips', show: () => true },
  { to: '/driver/expenses', end: false, icon: Wallet, key: 'expenses', show: (m: Modules) => m.pocket },
  { to: '/driver/vehicle', end: false, icon: Wrench, key: 'vehicle', show: (m: Modules) => m.vehicle },
  { to: '/driver/summary', end: false, icon: ChartColumn, key: 'summary', show: (m: Modules) => m.pocket },
  { to: '/driver/profile', end: false, icon: UserRound, key: 'profile', show: () => true },
] as const
interface Modules { pocket: boolean; vehicle: boolean }

/** Оболочка водителя: название компании сверху, содержимое, нижняя панель с крупными вкладками. */
export function DriverLayout() {
  const { t } = useTranslation()
  const { session } = useSession()
  useDriverPwa()
  const pocket = usePocket()
  const modules: Modules = { pocket: pocket.pocket, vehicle: pocket.vehicle }
  const pending = usePendingReports(!pocket.pocket).data?.count ?? 0
  return (
    <OfflineProvider>
    <div className="fixed inset-0 flex flex-col overscroll-none bg-canvas text-ink">
      <header className="flex h-12 shrink-0 items-center border-b border-line bg-surface px-4 pt-[env(safe-area-inset-top)]">
        <span className="min-w-0 flex-1 truncate text-sm font-semibold">{session?.company.name ?? 'Logistix'}</span>
        <NotificationBell />
      </header>
      <OfflineBanner />
      <main className="min-h-0 flex-1 overflow-y-auto p-3">
        <Outlet />
      </main>
      <nav aria-label={t('driver.navLabel')} className="flex shrink-0 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)]">
        {TABS.filter((tab) => tab.show(modules)).map(({ to, end, icon: Icon, key }) => (
          <NavLink
            key={key}
            to={to}
            end={end}
            className={({ isActive }) => `flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs ${isActive ? 'font-medium text-brand-700 dark:text-brand-200' : 'text-muted'}`}
          >
            <span className="relative">
              <Icon className="size-6" aria-hidden="true" />
              {key === 'trips' && pending > 0 ? (
                <span className="absolute -top-1.5 -right-2.5 min-w-4 rounded-full bg-red-600 px-1 text-center text-[10px] leading-4 font-semibold text-white" aria-label={t('driver.pendingReportsBadge', { count: pending })} data-testid="pending-reports-badge">{pending}</span>
              ) : null}
            </span>
            <span>{t(`driver.tabs.${key}`)}</span>
          </NavLink>
        ))}
      </nav>
      <Toaster />
    </div>
    </OfflineProvider>
  )
}
