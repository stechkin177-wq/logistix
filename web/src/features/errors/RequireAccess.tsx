import type { ReactNode } from 'react'
import { useSession } from '../../shared/auth/useSession'
import { type NavItem, isAllowed } from '../../layout/nav'
import { ForbiddenPage } from './ForbiddenPage'
import { NotInPlanPage } from './NotInPlanPage'

/** Прямой заход по URL в раздел без права или модуля - страница 403. Сервер всё равно проверяет. */
export function RequireAccess({ item, children }: { item: NavItem; children: ReactNode }) {
  const { session } = useSession()
  if (!session) return <ForbiddenPage />
  if (!isAllowed(item, session)) {
    // право есть, но модуль не входит в тариф компании: честное «недоступно на вашем тарифе» вместо общего «Нет доступа»
    const permitted = isAllowed({ ...item, module: undefined, anyModule: undefined }, session)
    const missingModule = (item.module !== undefined && !session.modules.includes(item.module)) || (item.anyModule !== undefined && !item.anyModule.some((m) => session.modules.includes(m)))
    return permitted && missingModule ? <NotInPlanPage /> : <ForbiddenPage />
  }
  return children
}
