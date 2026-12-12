import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router'
import { useCanWrite } from '../../../shared/auth/useCanWrite'
import { useSession } from '../../../shared/auth/useSession'
import { Button } from '../../../shared/ui/Button'
import { WriteButton } from '../../../shared/ui/WriteButton'
import { Plus } from '../../../shared/ui/icons'

/** Параметр адреса списка заказов, открывающий окно «Новый заказ». */
export const NEW_ORDER_PARAM = 'new'

/** «Новый заказ»: кнопка открывает окно поверх списка заказов (с любой страницы); без права записи - отключена с пояснением или скрыта. */
export function NewOrderLink() {
  const { t } = useTranslation()
  const canWrite = useCanWrite('orders.create')
  const { hasPermission } = useSession()
  const navigate = useNavigate()
  const location = useLocation()
  if (canWrite) {
    const open = () => {
      // на странице заказов сохраняем фильтры списка, с других страниц - чистый список
      const params = new URLSearchParams(location.pathname === '/orders' ? location.search : '')
      params.set(NEW_ORDER_PARAM, '1')
      void navigate({ pathname: '/orders', search: `?${params.toString()}` })
    }
    return <Button variant="primary" icon={Plus} onClick={open}>{t('orders.new')}</Button>
  }
  return hasPermission('orders.create') ? (
    <WriteButton variant="primary" icon={Plus} permission="orders.create">{t('orders.new')}</WriteButton>
  ) : null
}
