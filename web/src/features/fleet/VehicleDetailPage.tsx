import { useQuery } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams } from 'react-router'
import { api } from '../../shared/api/client'
import { useSession } from '../../shared/auth/useSession'
import { errorMessage } from '../../shared/api/errors'
import { Badge } from '../../shared/ui/Badge'
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog'
import { EmptyState } from '../../shared/ui/EmptyState'
import { DeleteButton } from '../../shared/ui/IconButton'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Spinner } from '../../shared/ui/Spinner'
import { getFuelStats } from './api'
import { useDeleteVehicle } from './hooks'
import type { Vehicle } from './types'
import { VehicleCardBody } from './VehicleDrawer'

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="text-sm font-semibold text-ink">{children}</dd>
    </div>
  )
}

/**
 * Страница машины (как в макете): госномер и «Тягач Volvo FH, 2020» в шапке, ниже строка
 * «Сейчас / средний расход», сроки (ТО, документы, страховка) - блоком над вкладками карточки.
 */
export function VehicleDetailPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const id = Number(useParams().id)
  const { hasPermission } = useSession()
  const remove = useDeleteVehicle()
  const [deleting, setDeleting] = useState(false)
  const valid = Number.isInteger(id) && id > 0
  const vehicle = useQuery({
    queryKey: ['vehicles', 'detail', id],
    queryFn: ({ signal }) => api.get<Vehicle>(`/vehicles/${String(id)}/`, undefined, { signal }),
    enabled: valid,
  })
  const fuel = useQuery({ queryKey: ['vehicles', id, 'fuel-stats'], queryFn: ({ signal }) => getFuelStats(id, signal), enabled: valid }).data
  if (!valid || vehicle.isError) return <EmptyState title={t('fleet.notFound')} />
  if (!vehicle.data) return <Spinner />
  const v = vehicle.data
  const trip = v.current_trip ?? null
  const moving = trip ? trip.code === 'IN_PROGRESS' || trip.code === 'UNLOADING' : false
  const subtitle = [[t(`fleet.kinds.${v.kind}`), v.make, v.model].filter(Boolean).join(' '), v.year ? String(v.year) : null].filter(Boolean).join(', ')
  return (
    <div className="space-y-3">
      <PageHeader
        title={v.plate}
        subtitle={subtitle}
        back={{ to: '/vehicles', label: t('nav.vehicles') }}
        meta={<Badge tone={v.status === 'active' ? 'success' : 'neutral'}>{t(`fleet.status.${v.status}`)}</Badge>}
        actions={hasPermission('fleet.delete') ? <DeleteButton permission="fleet.delete" label={t('common.delete')} onClick={() => { setDeleting(true) }} /> : undefined}
      />
      <dl aria-label={t('fleet.summary')} className="flex flex-wrap gap-x-10 gap-y-3 rounded-card border border-line bg-surface px-4 py-3 shadow-card">
        <Fact label={t('common.now')}>
          {trip ? <Link to={`/trips/${String(trip.id)}`} className={`hover:underline ${moving ? 'text-brand-700 dark:text-brand-300' : ''}`}>{trip.status}, {trip.number}</Link> : <span className="text-emerald-700 dark:text-emerald-400">{t('common.noTrip')}</span>}
        </Fact>
        {fuel?.average_l_per_100km ? <Fact label={t('fleet.avgFuel')}>{t('fleet.avgFuelValue', { value: Number(fuel.average_l_per_100km).toFixed(1) })}</Fact> : null}
      </dl>
      <VehicleCardBody vehicle={v} inline onClose={() => { void navigate('/vehicles') }} />
      <ConfirmDialog
        open={deleting}
        danger
        title={t('fleet.deleteTitle')}
        message={[trip ? t('fleet.deleteOnTrip', { number: trip.number }) : '', t('fleet.deleteMessage', { name: v.plate })].filter(Boolean).join(' ')}
        confirmLabel={t('common.delete')}
        busy={remove.isPending}
        error={remove.isError ? errorMessage(remove.error, t) : undefined}
        onConfirm={() => { remove.mutate(v.id, { onSuccess: () => void navigate('/vehicles', { replace: true }) }) }}
        onCancel={() => { setDeleting(false); remove.reset() }}
      />
    </div>
  )
}
