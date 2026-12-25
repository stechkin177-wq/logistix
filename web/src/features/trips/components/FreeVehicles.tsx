import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../../shared/api/errors'
import { Banner } from '../../../shared/ui/Banner'
import { EmptyState } from '../../../shared/ui/EmptyState'
import { CarFront } from '../../../shared/ui/icons'
import { LinkRows } from '../../../shared/ui/LinkRows'
import { Spinner } from '../../../shared/ui/Spinner'
import { useFreeVehicles } from '../hooks'

/** «Свободны»: свои исправные машины, которых нет в незавершённых рейсах. */
export function FreeVehicles() {
  const { t } = useTranslation()
  const q = useFreeVehicles(true)
  if (q.isError) return <Banner kind="error">{errorMessage(q.error, t)}</Banner>
  if (!q.data) return <Spinner label={t('common.loading')} />
  if (q.data.results.length === 0) return <EmptyState title={t('trips.free.empty')} hint={t('trips.free.emptyHint')} />
  return <LinkRows label={t('trips.free.title')} rows={q.data.results.map((v) => ({ key: String(v.id), icon: CarFront, label: v.plate, sub: [v.name, v.driver].filter(Boolean).join(', '), to: `/vehicles/${String(v.id)}` }))} />
}
