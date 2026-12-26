import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError, errorMessage } from '../../../shared/api/errors'
import { useCanWrite } from '../../../shared/auth/useCanWrite'
import { Badge } from '../../../shared/ui/Badge'
import { ConfirmDialog } from '../../../shared/ui/ConfirmDialog'
import { StatusMenu, StatusPill } from '../../../shared/ui/StatusMenu'
import { pushToast } from '../../../shared/ui/toast'
import { useChangeOrderStatus, useOrderStatuses } from '../hooks'

export function statusTone(code: string | undefined, name: string): 'success' | 'danger' | 'info' | 'neutral' {
  if (code === 'completed') return 'success'
  if (code === 'cancelled') return 'danger'
  return name ? 'info' : 'neutral'
}

/**
 * Статус заказа цветной плашкой (цвет из справочника): с правом orders.update - выпадающий список
 * (POST /orders/{id}/status/), иначе просто плашка. Отказ сервера показывается уведомлением,
 * плашка возвращается к фактическому статусу (после refetch).
 */
export function StatusControl({ orderId, number, statusId, statusName, bgColor, textColor, compact }: {
  orderId: number
  number: string
  statusId: number
  statusName: string
  bgColor?: string
  textColor?: string
  compact?: boolean
}) {
  const { t } = useTranslation()
  const canUpdate = useCanWrite('orders.update')
  const { statuses } = useOrderStatuses()
  const change = useChangeOrderStatus()
  // отмена заказа с действующими счетами: сервер просит подтвердить
  const [asked, setAsked] = useState<{ status: number; text: string } | null>(null)
  const current = statuses.find((s) => s.id === statusId)
  const bg = bgColor || current?.bgColor
  const fg = textColor || current?.textColor

  if (!canUpdate || statuses.length === 0) {
    return bg ? <StatusPill name={statusName} bg={bg} fg={fg} /> : <Badge tone={statusTone(current?.code, statusName)}>{statusName}</Badge>
  }
  const move = (status: number, confirm = false) => {
    change.mutate({ id: orderId, status, ...(confirm ? { confirm } : {}) }, {
      onSuccess: () => { setAsked(null) },
      onError: (error) => {
        if (error instanceof ApiError && error.code === 'order_has_invoices') setAsked({ status, text: error.detail })
        else { setAsked(null); pushToast('error', errorMessage(error, t)) }
      },
    })
  }
  return (
    <>
    <StatusMenu
      name={statusName}
      bg={bg}
      fg={fg}
      value={statusId}
      ariaLabel={t('orders.statusOf', { number })}
      disabled={change.isPending}
      className={compact ? 'py-1' : ''}
      options={statuses.filter((s) => s.isActive || s.id === statusId).map((s) => ({ id: s.id, name: s.name }))}
      onSelect={(status) => { move(status) }}
    />
    {asked ? (
      <span onClick={(e) => { e.stopPropagation() }}>
        <ConfirmDialog
          open
          title={t('orders.cancelTitle', { number })}
          message={asked.text}
          confirmLabel={t('orders.cancelConfirm')}
          danger
          busy={change.isPending}
          onConfirm={() => { move(asked.status, true) }}
          onCancel={() => { setAsked(null) }}
        />
      </span>
    ) : null}
    </>
  )
}
