import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useSession } from '../../../shared/auth/useSession'
import { useHandbookValues } from '../../../shared/handbooks/useHandbook'
import { useUsers, userLabel } from '../../../shared/users/useUsers'
import { Card, CardBody, CardHeader } from '../../../shared/ui/Card'
import { DateTime } from '../../../shared/ui/DateTime'
import { Money } from '../../../shared/ui/Money'
import { getParty } from '../../parties/api'
import { useQuery } from '@tanstack/react-query'
import { useCurrencies, useTripsOfOrder, useUpdateOrder } from '../hooks'
import type { Order } from '../types'
import { OrderForm } from './OrderForm'
import { OrderSummary } from './OrderSummary'
import { useSetSubjectLabels } from '../../labels/hooks'
import { pushToast } from '../../../shared/ui/toast'

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[9rem_1fr] gap-2 border-b border-line py-2 text-sm">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  )
}

function useName(code: string, id: number | null) {
  const { all } = useHandbookValues(code)
  return id === null ? '—' : (all.find((v) => v.id === id)?.name ?? '—')
}

export function OverviewTab({ order }: { order: Order }) {
  const { t } = useTranslation()
  const update = useUpdateOrder(order.id)
  const setLabels = useSetSubjectLabels('order', order.id)
  const { hasPermission } = useSession()
  const { users } = useUsers()
  const trips = useTripsOfOrder(order, hasPermission('trips.view')).data ?? []
  const showMargin = hasPermission('finance.view')
  const { codeOf } = useCurrencies()
  const client = useQuery({
    queryKey: ['clients', 'detail', order.client],
    queryFn: ({ signal }) => getParty('clients', order.client, signal),
    enabled: order.contact !== null,
    staleTime: 60_000,
  })
  const transport = useName('transport_condition', order.transport_condition)
  const delay = useName('payment_delay_condition', order.payment_delay_condition)
  const userName = (id: number | null) => {
    if (id === null) return '—'
    const user = users.find((u) => u.user_id === id)
    return user ? userLabel(user) : id === order.manager ? order.manager_name : `#${String(id)}`
  }
  const contact = order.contact === null ? '—' : (client.data?.contacts.find((c) => c.id === order.contact)?.name ?? '—')

  // как в TransPRO: с правом правки карточка сразу открыта в режиме редактирования («Сохранить»);
  // без права - просмотр, поля только для чтения
  if (hasPermission('orders.update')) {
    return (
      <div className="space-y-6">
        <OrderSummary order={order} trips={trips} showMargin={showMargin} />
        <OrderForm
          mode="edit"
          order={order}
          submitting={update.isPending}
          error={update.error}
          onSubmit={(body, labels) => {
            update.mutate(body, {
              onSuccess: () => {
                const before = (order.labels ?? []).map((l) => l.id).sort().join(',')
                if (before !== [...labels].sort().join(',')) setLabels.mutate(labels)
                pushToast('success', t('orders.saved'))
              },
            })
          }}
        />
      </div>
    )
  }
  return (
    <div className="space-y-6">
    <OrderSummary order={order} trips={trips} showMargin={showMargin} />
    <Card aria-label={t('orders.tabOverview')}>
      <CardHeader title={t('orders.tabOverview')} />
      <CardBody>
      <dl className="grid gap-x-8 md:grid-cols-2">
        <Row label={t('orders.client')}>{order.client_name}</Row>
        <Row label={t('orders.contractNumber')}>{order.contract_number || '—'}</Row>
        <Row label={t('orders.clientRef')}>{order.client_ref || '—'}</Row>
        <Row label={t('orders.contact')}>{contact}</Row>
        <Row label={t('orders.manager')}>{order.manager_name}</Row>
        <Row label={t('orders.forwarder')}>{userName(order.forwarder)}</Row>
        <Row label={t('orders.extraManagers')}>{order.extra_managers.length ? order.extra_managers.map(userName).join(', ') : '—'}</Row>
        <Row label={t('orders.clientRate')}><Money value={order.client_rate} currency={codeOf(order.currency)} /></Row>
        <Row label={t('orders.transportCondition')}>{transport}</Row>
        <Row label={t('orders.deliveryDays')}>{order.delivery_days ?? '—'}</Row>
        <Row label={t('orders.paymentDelayDays')}>{order.payment_delay_days ?? '—'}</Row>
        <Row label={t('orders.paymentDelayCondition')}>{delay}</Row>
        <Row label={t('common.comment')}>{order.comment || '—'}</Row>
        <Row label={t('orders.route')}>{order.route || '—'}</Row>
        <Row label={t('parties.created')}><DateTime value={order.created_at} /></Row>
        <Row label={t('orders.completedAt')}><DateTime value={order.completed_at} /></Row>
      </dl>
      </CardBody>
    </Card>
    </div>
  )
}
