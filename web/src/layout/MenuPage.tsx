import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate } from 'react-router'
import { useBranding } from '../shared/branding/useBranding'
import { useReadyInvoices } from '../features/finance/hooks'
import { useSession } from '../shared/auth/useSession'
import { useIsMobile } from '../shared/hooks/useIsMobile'
import { MenuTiles, type MenuTile } from './MenuTiles'
import { MessengerBadge, useActiveCount } from './navBadges'
import { mobileTabs } from './mobileTabs'
import { visibleNav, type NavItem } from './nav'
import { applyNavPrefs, isDivider } from './navPrefs'

const BIG = ['orders', 'finance', 'clients', 'carriers', 'vehicles']
const BOTTOM = ['trash', 'settings']

/** Страница «Меню» на телефоне: все разделы, которых нет на нижней полосе. Порядок, значки и скрытие - личные настройки меню. */
export function MenuPage() {
  const { t } = useTranslation()
  const { session } = useSession()
  const { app_name: appName } = useBranding()
  const isMobile = useIsMobile()
  const orders = useActiveCount('orders', session?.permissions.includes('orders.view') === true)
  const ready = useReadyInvoices().data?.count ?? 0
  useEffect(() => { document.title = `${t('nav.menu')} · ${appName}`; return () => { document.title = appName } }, [t, appName])
  if (!isMobile) return <Navigate to="/" replace />
  if (!session) return null
  const onBar = new Set(mobileTabs(session).map((i) => i.key))
  const flat = (list: NavItem[]): NavItem[] => list.flatMap((i) => (i.key === 'settings' ? [i] : [i, ...flat(i.children ?? [])]))
  const items = flat(applyNavPrefs(visibleNav(session), session.interface?.nav).filter((i): i is NavItem => !isDivider(i))).filter((i) => !onBar.has(i.key))
  const tile = (i: NavItem): MenuTile => ({
    key: i.key, label: t(i.shortKey ?? i.labelKey), to: i.key === 'settings' ? '/settings' : (i.path ?? '/'), icon: i.icon,
    badge: i.badge === 'messenger' ? <MessengerBadge /> : undefined,
  })
  const big = BIG.map((k) => items.find((i) => i.key === k)).filter((i) => i !== undefined).slice(0, 2)
  const note = (key: string) => (key === 'orders' && orders ? t('nav.menuNote.orders', { count: orders }) : key === 'finance' && ready > 0 ? t('nav.menuNote.ready', { count: ready }) : undefined)
  return (
    <>
      <h1 className="sr-only">{t('nav.menu')}</h1>
      <MenuTiles
        label={t('nav.label')}
        big={big.map((i) => ({ ...tile(i), note: note(i.key) }))}
        tiles={items.filter((i) => !big.includes(i) && !BOTTOM.includes(i.key)).map(tile)}
        bottom={items.filter((i) => BOTTOM.includes(i.key)).map(tile)}
      />
    </>
  )
}
