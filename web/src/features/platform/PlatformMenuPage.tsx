import { useTranslation } from 'react-i18next'
import { Navigate } from 'react-router'
import { MenuTiles } from '../../layout/MenuTiles'
import { useIsMobile } from '../../shared/hooks/useIsMobile'
import { BAR, LINKS } from './links'

/** «Меню» платформы на телефоне: разделы управления, которых нет на нижней полосе, - теми же плитками, что на сайте. */
export function PlatformMenuPage() {
  const { t } = useTranslation()
  if (!useIsMobile()) return <Navigate to="/platform/dashboard" replace />
  const tiles = LINKS.filter((l) => !BAR.includes(l.to)).map((l) => ({ key: l.to, label: t(l.to === '/platform/history' ? 'nav.short.history' : l.labelKey), to: l.to, icon: l.icon }))
  return (
    <>
      <h1 className="sr-only">{t('nav.menu')}</h1>
      <MenuTiles label={t('platformShell.nav')} big={tiles.slice(0, 2)} tiles={tiles.slice(2)} bottom={[]} />
    </>
  )
}
