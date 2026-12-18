import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { api } from '../api/client'
import { Badge } from './Badge'
import { DateTime } from './DateTime'
import { Spinner } from './Spinner'

interface TripRow { id: number; number: string; status_name: string; status_code?: string; created_at: string; vehicle_plate?: string | null; driver_name?: string | null; carrier_name?: string | null }

/** Рейсы водителя или машины (вкладка «Рейсы» на их страницах): номер, статус, дата, машина/водитель. */
export function TripsOfList({ filter }: { filter: { driver: number } | { vehicle: number } }) {
  const { t } = useTranslation()
  const trips = useQuery({
    queryKey: ['trips', 'of', filter],
    queryFn: ({ signal }) => api.get<{ count: number; results: TripRow[] }>('/trips/', { ...filter, page_size: 50 }, { signal }),
  })
  if (trips.isPending) return <Spinner />
  const rows = trips.data?.results ?? []
  if (rows.length === 0) return <p className="rounded-card border border-line bg-surface p-4 text-sm text-muted shadow-card">{t('trips.noneYet')}</p>
  return (
    <ul className="divide-y divide-line rounded-card border border-line bg-surface shadow-card">
      {rows.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-sm">
          <Link to={`/trips/${String(r.id)}`} className="font-semibold text-ink hover:underline">{r.number}</Link>
          <Badge tone={r.status_code === 'COMPLETED' ? 'success' : r.status_code === 'IN_PROGRESS' || r.status_code === 'UNLOADING' ? 'info' : 'neutral'}>{r.status_name}</Badge>
          <span className="text-muted">{'driver' in filter ? r.vehicle_plate : r.driver_name || r.carrier_name}</span>
          <span className="ml-auto text-muted"><DateTime value={r.created_at} dateOnly /></span>
        </li>
      ))}
    </ul>
  )
}
