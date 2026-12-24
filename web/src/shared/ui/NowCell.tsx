import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { Badge } from './Badge'

export interface CurrentTrip { id: number; number: string; status: string; code: string }

/** «Сейчас»: рейс машины или водителя (ссылкой) либо «Без рейса». */
export function NowCell({ trip }: { trip: CurrentTrip | null | undefined }) {
  const { t } = useTranslation()
  if (!trip) return <Badge tone="neutral">{t('common.noTrip')}</Badge>
  const moving = trip.code === 'IN_PROGRESS' || trip.code === 'UNLOADING'
  return (
    <Link to={`/trips/${String(trip.id)}`} onClick={(e) => { e.stopPropagation() }} className="inline-flex flex-col items-start leading-tight max-md:items-end name-link-host">
      <Badge tone={moving ? 'info' : 'warning'}>{trip.status}</Badge>
      <span className="name-link pt-0.5 text-xs">{trip.number}</span>
    </Link>
  )
}
