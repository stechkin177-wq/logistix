import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import { errorMessage } from '../../../shared/api/errors'
import { useSession } from '../../../shared/auth/useSession'
import { Badge } from '../../../shared/ui/Badge'
import { ConfirmDialog } from '../../../shared/ui/ConfirmDialog'
import { DataTable, type Column } from '../../../shared/ui/DataTable'
import { EmptyState } from '../../../shared/ui/EmptyState'
import { DeleteButton, EditButton } from '../../../shared/ui/IconButton'
import { ExternalLink, Plus } from '../../../shared/ui/icons'
import { WriteButton } from '../../../shared/ui/WriteButton'
import { CreateTripDrawer } from '../../consignments/components/CreateTripDrawer'
import type { Consignment } from '../../consignments/types'
import { TripStatusControl } from '../../trips/components/TripStatusControl'
import { useDeleteTrip } from '../../trips/hooks'
import { useTripsOfOrder } from '../hooks'
import type { Order, OrderConsignment, TripRef } from '../types'

/** Груз заказа в виде строки списка грузов: так его принимает панель создания рейса. */
function asConsignment(order: Order, c: OrderConsignment): Consignment {
  return {
    id: c.id, order: order.id, order_number: order.number, client: order.client, client_name: order.client_name,
    name: c.name, weight_kg: c.weight_kg, volume_m3: c.volume_m3, pallets: c.pallets, status_name: c.status_name,
    points: c.points, stops: c.stops, route: c.route, trips_count: 0,
  } as Consignment
}

/**
 * Вкладка «Рейсы» заказа (как в TransPRO): «Добавить рейс» (панель создания с грузами этого заказа),
 * смена статуса рейса цветной плашкой и значки в строке: открыть, изменить, удалить - по правам.
 */
export function TripsTab({ order }: { order: Order }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { hasPermission, hasModule } = useSession()
  const trips = useTripsOfOrder(order, true)
  const remove = useDeleteTrip()
  const [creating, setCreating] = useState(false)
  const [deleting, setDeleting] = useState<TripRef | null>(null)
  const canCreate = hasModule('logistics') && hasPermission('trips.create')
  const columns: Column<TripRef>[] = [
    {
      key: 'number',
      header: t('orders.tripNumber'),
      cell: (trip) => (
        <Link to={`/trips/${String(trip.id)}`} className="name-link">
          {trip.number}
        </Link>
      ),
    },
    { key: 'status', header: t('common.status'), cell: (trip) => <TripStatusControl trip={trip} layout={({ select }) => select} /> },
    { key: 'carrier', header: t('orders.carrier'), cell: (trip) => trip.carrier_name ?? (trip.vehicle_plate ? t('orders.ownVehicleShort') : <Badge tone="warning">{t('orders.noCarrier')}</Badge>) },
    { key: 'vehicle', header: t('orders.vehicle'), cell: (trip) => [trip.vehicle_plate, trip.driver_name].filter(Boolean).join(' / ') },
    { key: 'consolidated', header: t('orders.consolidated'), cell: (trip) => (trip.is_consolidated ? t('common.yes') : t('common.no')) },
    {
      key: 'actions',
      header: <span className="sr-only">{t('common.actions')}</span>,
      align: 'right',
      cell: (trip) => (
        <span className="inline-flex items-center justify-end gap-0.5" onClick={(e) => { e.stopPropagation() }}>
          <Link
            to={`/trips/${String(trip.id)}`}
            aria-label={t('orders.openTripN', { number: trip.number })}
            title={t('orders.openTripN', { number: trip.number })}
            className="inline-flex size-7 shrink-0 items-center justify-center rounded-control text-muted outline-offset-2 transition-colors hover:bg-surface-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-brand-500"
          >
            <ExternalLink className="size-4" aria-hidden="true" />
          </Link>
          {hasPermission('trips.update') ? (
            <EditButton size="sm" permission="trips.update" label={t('orders.editTripN', { number: trip.number })} onClick={() => { void navigate(`/trips/${String(trip.id)}`) }} />
          ) : null}
          {hasPermission('trips.delete') ? (
            <DeleteButton size="sm" permission="trips.delete" label={t('orders.deleteTripN', { number: trip.number })} onClick={() => { setDeleting(trip) }} />
          ) : null}
        </span>
      ),
    },
  ]
  return (
    <div className="space-y-3">
      {canCreate ? (
        <div className="flex justify-end">
          <WriteButton permission="trips.create" variant="primary" icon={Plus} disabled={order.consignments.length === 0} title={order.consignments.length === 0 ? t('orders.createTripNoCargo') : undefined} onClick={() => { setCreating(true) }}>
            {t('orders.addTrip')}
          </WriteButton>
        </div>
      ) : null}
      <DataTable
        caption={t('orders.tabTrips')}
        columns={columns}
        rows={trips.data}
        rowKey={(trip) => trip.id}
        loading={trips.isFetching}
        error={trips.isError ? errorMessage(trips.error, t) : undefined}
        onRetry={() => void trips.refetch()}
        empty={<EmptyState title={t('orders.noTrips')} />}
      />
      {creating ? (
        <CreateTripDrawer
          selected={order.consignments.map((c) => asConsignment(order, c))}
          onClose={() => { setCreating(false) }}
          onCreated={() => { setCreating(false) }}
        />
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        danger
        title={t('trips.deleteTitle')}
        message={t('trips.deleteMessage', { number: deleting?.number ?? '' })}
        confirmLabel={t('common.delete')}
        busy={remove.isPending}
        error={remove.isError ? errorMessage(remove.error, t) : undefined}
        onCancel={() => { setDeleting(null); remove.reset() }}
        onConfirm={() => { if (deleting) remove.mutate(deleting.id, { onSuccess: () => { setDeleting(null) } }) }}
      />
    </div>
  )
}
