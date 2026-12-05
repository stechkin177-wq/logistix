import { useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { useSession } from '../shared/auth/useSession'

/** Флаг «стартовая страница уже открыта в этой вкладке»; сбрасывается на экране входа. */
export const START_DONE_KEY = 'logistix.start-page-done'

/** Страницы, на которые можно назначить старт: код из карточки сотрудника -> путь. */
const START_PATHS: Record<string, string> = {
  clients: '/clients',
  carriers: '/carriers',
  orders: '/orders',
  consignments: '/consignments',
  trips: '/trips',
  mail: '/mail',
}

/** После входа открывает стартовую страницу сотрудника (один раз), если вход был на корень. */
export function StartPageRedirect(): null {
  const { session } = useSession()
  const location = useLocation()
  const navigate = useNavigate()
  const code = session?.profile?.start_page ?? ''
  useEffect(() => {
    if (!session) return
    if (sessionStorage.getItem(START_DONE_KEY)) return
    sessionStorage.setItem(START_DONE_KEY, '1')
    const path = START_PATHS[code]
    if (path && location.pathname === '/') void navigate(path, { replace: true })
  }, [session, code, location.pathname, navigate])
  return null
}
