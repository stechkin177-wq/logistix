import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { errorMessage } from '../../../shared/api/errors'
import { Badge } from '../../../shared/ui/Badge'
import { DataTable, type Column } from '../../../shared/ui/DataTable'
import { EmptyState } from '../../../shared/ui/EmptyState'
import { StatusPill } from '../../../shared/ui/StatusMenu'
import { useTripList } from '../../trips/hooks'
import type { Trip } from '../../trips/types'

/** Вкладка «Рейсы» карточки груза: рейсы, которыми едет этот груз (как в TransPRO). */
export function ConsignmentTripsTab({ consignmentId }: { consignmentId: number }) {
  const { t } = useTranslation()
  const list = useTripList({ q: '', order: null, status: null, carrier: null, consolidated: false, consignment: consignmentId, page: 1, pageSize: 100 })
  const columns: Column<Trip>[] = [
    {
      key: 'number',
      header: t('trips.number'),
      cell: (trip) => (
        <span className="flex flex-wrap items-center gap-x-2">
          <Link to={`/trips/${String(trip.id)}`} className="font-medium text-brand-700 hover:underline dark:text-brand-300">{trip.number}</Link>
          {trip.is_consolidated ? <Badge tone="info">{t('trips.consolidatedShort')}</Badge> : null}
        </span>
      ),
    },
    { key: 'status', header: t('common.status'), cell: (trip) => <StatusPill name={trip.status_name} bg={trip.status_bg_color} fg={trip.status_text_color} /> },
    { key: 'carrier', header: t('trips.carrier'), cell: (trip) => trip.carrier_name ?? <Badge tone="warning">{t('orders.noCarrier')}</Badge> },
    { key: 'vehicle', header: t('trips.vehicleDriver'), cell: (trip) => [trip.vehicle_plate, trip.driver_name].filter(Boolean).join(' / ') || '—' },
  ]
  return (
    <DataTable
      caption={t('consignments.tabTrips')}
      columns={columns}
      rows={list.data?.results}
      rowKey={(trip) => trip.id}
      loading={list.isFetching}
      error={list.isError ? errorMessage(list.error, t) : undefined}
      onRetry={() => void list.refetch()}
      empty={<EmptyState title={t('consignments.noTripsTitle')} hint={t('consignments.noTripsHint')} />}
    />
  )
}
