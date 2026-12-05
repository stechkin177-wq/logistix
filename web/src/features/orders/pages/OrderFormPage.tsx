import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { useSession } from '../../../shared/auth/useSession'
import { PageHeader } from '../../../shared/ui/PageHeader'
import { Package } from '../../../shared/ui/icons'
import { ForbiddenPage } from '../../errors/ForbiddenPage'
import { OrderForm } from '../components/OrderForm'
import { setSubjectLabels } from '../../labels/api'
import { useCreateOrder } from '../hooks'

/** /orders/new: форма «Новый заказ» (Контакты, Ценник, Груз, Маршрут). */
export function OrderFormPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { hasPermission } = useSession()
  const create = useCreateOrder()
  if (!hasPermission('orders.create')) return <ForbiddenPage />
  return (
    <div className="space-y-4">
      <PageHeader icon={Package} back={{ to: '/orders', label: t('nav.orders') }} title={t('orders.new')} />
      <OrderForm
        mode="create"
        order={null}
        submitting={create.isPending}
        error={create.error}
        onSubmit={(body, labelIds) => {
          create.mutate(body, {
            onSuccess: (order) => {
              const go = () => void navigate(`/orders/${String(order.id)}`)
              if (labelIds.length === 0) go()
              else void setSubjectLabels('order', order.id, labelIds).finally(go)
            },
          })
        }}
        onCancel={() => void navigate('/orders')}
      />
    </div>
  )
}
