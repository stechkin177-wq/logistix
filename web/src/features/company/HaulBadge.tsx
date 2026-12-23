import { useTranslation } from 'react-i18next'
import { Badge } from '../../shared/ui/Badge'
import { useHaul, type Haul } from './haul'

/** «Своя машина» или «Наёмная»; у компаний с одним видом перевозок пометка лишняя. */
export function HaulBadge({ haul }: { haul: Haul | null }) {
  const { t } = useTranslation()
  const { mixed } = useHaul()
  if (!mixed || haul === null) return null
  return <Badge tone={haul === 'own' ? 'info' : 'warning'}>{t(`trips.haul.${haul}`)}</Badge>
}

/** Кто везёт рейс: перевозчик или своя машина; никого - жёлтая пометка. */
export function TripExecutor({ trip }: { trip: Parameters<ReturnType<typeof useHaul>['haulOf']>[0] }) {
  const { t } = useTranslation()
  const { haulOf, mixed, nobody } = useHaul()
  const haul = haulOf(trip)
  if (haul === 'hired' && trip.carrier_name) return <span className="inline-flex flex-wrap items-center gap-1.5">{trip.carrier_name}<HaulBadge haul={haul} /></span>
  if (haul === 'own' && (trip.vehicle || trip.vehicle_plate || trip.own_transport)) return mixed ? <HaulBadge haul={haul} /> : <>{t('orders.ownVehicleShort')}</>
  return <Badge tone="warning">{t(nobody)}</Badge>
}
