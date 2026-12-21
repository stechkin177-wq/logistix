import { useCallback, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { Button } from '../../../shared/ui/Button'
import { ConfirmDialog } from '../../../shared/ui/ConfirmDialog'
import { Dialog } from '../../../shared/ui/Dialog'
import { WriteButton } from '../../../shared/ui/WriteButton'
import { setSubjectLabels } from '../../labels/api'
import { useCreateOrder } from '../hooks'
import { OrderForm } from './OrderForm'

/**
 * Окно «Новый заказ» поверх списка заказов. Закрытие с несохранёнными данными требует подтверждения;
 * после создания окно закрывается и открывается карточка заказа. На телефоне - во весь экран.
 */
export function NewOrderDialog({ onClose, initialClient }: { onClose: () => void; initialClient?: { id: number; label: string } | null }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const create = useCreateOrder()
  const formId = useId()
  const [dirty, setDirty] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const onDirtyChange = useCallback((value: boolean) => { setDirty(value) }, [])
  const requestClose = () => {
    if (dirty) setConfirming(true)
    else onClose()
  }
  return (
    <>
      <Dialog
        open
        title={t('orders.new')}
        width="h-full max-sm:rounded-none sm:h-auto sm:max-w-5xl"
        busy={create.isPending}
        onClose={requestClose}
        footer={
          <>
            <Button onClick={requestClose} disabled={create.isPending}>{t('common.cancel')}</Button>
            <WriteButton type="submit" form={formId} variant="primary" permission="orders.create" disabled={create.isPending}>
              {create.isPending ? t('common.saving') : t('common.create')}
            </WriteButton>
          </>
        }
      >
        <OrderForm
          mode="create"
          order={null}
          initialClient={initialClient}
          formId={formId}
          submitting={create.isPending}
          error={create.error}
          onDirtyChange={onDirtyChange}
          onSubmit={(body, labelIds) => {
            create.mutate(body, {
              onSuccess: (order) => {
                const go = () => void navigate(`/orders/${String(order.id)}`)
                if (labelIds.length === 0) go()
                else void setSubjectLabels('order', order.id, labelIds).finally(go)
              },
            })
          }}
        />
      </Dialog>
      <ConfirmDialog
        open={confirming}
        title={t('orders.discardTitle')}
        message={t('orders.discardMessage')}
        confirmLabel={t('orders.discardConfirm')}
        danger
        onConfirm={onClose}
        onCancel={() => { setConfirming(false) }}
      />
    </>
  )
}
