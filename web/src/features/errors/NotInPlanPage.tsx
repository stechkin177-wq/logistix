import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useSession } from '../../shared/auth/useSession'
import { EmptyState } from '../../shared/ui/EmptyState'
import { Blocks } from '../../shared/ui/icons'

/** Раздел есть, но его модуль не входит в тариф компании (или выключен): объясняем, что делать. */
export function NotInPlanPage() {
  const { t } = useTranslation()
  const { hasPermission } = useSession()
  return (
    <EmptyState heading icon={Blocks} title={t('errors.notInPlanTitle')} hint={t('errors.notInPlanHint')}>
      {hasPermission('company.manage_modules') ? (
        <Link to="/settings/modules" className="mt-2 text-sm text-brand-700 underline dark:text-brand-300">{t('errors.notInPlanModules')}</Link>
      ) : null}
      <Link to="/" className="mt-2 text-sm text-brand-700 underline dark:text-brand-300">{t('common.toHome')}</Link>
    </EmptyState>
  )
}
