import { localDate } from '../../shared/format/today'
import { useQuery } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams } from 'react-router'
import { Paperclip, Route, UserRound } from '../../shared/ui/icons'
import { errorMessage } from '../../shared/api/errors'
import { useSession } from '../../shared/auth/useSession'
import { Badge } from '../../shared/ui/Badge'
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog'
import { DateTime } from '../../shared/ui/DateTime'
import { EmptyState } from '../../shared/ui/EmptyState'
import { DeleteButton } from '../../shared/ui/IconButton'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Spinner } from '../../shared/ui/Spinner'
import { Tabs } from '../../shared/ui/Tabs'
import { TripsOfList } from '../../shared/ui/TripsOfList'
import { getDriver } from './api'
import { DriverEditor } from './DriverDrawer'
import { useDeleteDriver } from './hooks'
import { licenceOf } from './types'

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="text-sm font-semibold text-ink">{children}</dd>
    </div>
  )
}

type TabKey = 'main' | 'documents' | 'trips'

/**
 * Страница водителя (как в макете): ФИО и статус в шапке, строка «Сейчас / телефон / права до»,
 * вкладки «Основное», «Документы», «Рейсы».
 */
export function DriverDetailPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { hasPermission } = useSession()
  const remove = useDeleteDriver()
  const [deleting, setDeleting] = useState(false)
  const id = Number(useParams().id)
  const valid = Number.isInteger(id) && id > 0
  const [tab, setTab] = useState<TabKey>('main')
  const driver = useQuery({ queryKey: ['drivers', 'detail', id], queryFn: ({ signal }) => getDriver(id, signal), enabled: valid })
  if (!valid || driver.isError) return <EmptyState title={t('drivers.notFound')} />
  if (!driver.data) return <Spinner />
  const d = driver.data
  const trip = d.current_trip ?? null
  const today = localDate()
  const licence = licenceOf(d)
  const expired = licence.expires !== null && licence.expires < today
  const canTrips = hasPermission('trips.view')
  const tabs = [
    { key: 'main', icon: UserRound, label: t('drivers.tabMain') },
    { key: 'documents', icon: Paperclip, label: t('drivers.documents'), short: t('trips.tabDocuments'), count: d.documents.length },
    ...(canTrips ? [{ key: 'trips', icon: Route, label: t('nav.trips') }] : []),
  ]
  return (
    <div className="space-y-3">
      <PageHeader
        title={d.full_name}
        subtitle={t('drivers.one')}
        back={{ to: '/drivers', label: t('nav.drivers') }}
        meta={<Badge tone={d.status === 'active' ? 'success' : 'neutral'}>{t(`drivers.status.${d.status}`)}</Badge>}
        actions={hasPermission('drivers.delete') ? <DeleteButton permission="drivers.delete" label={t('common.delete')} onClick={() => { setDeleting(true) }} /> : undefined}
      />
      <dl aria-label={t('drivers.summary')} className="flex flex-wrap gap-x-10 gap-y-3 rounded-card border border-line bg-surface px-4 py-3 shadow-card">
        <Fact label={t('common.now')}>
          {trip ? <Link to={`/trips/${String(trip.id)}`} className="hover:underline">{trip.status}, {trip.number}</Link> : <span className="text-emerald-700 dark:text-emerald-400">{t('common.noTrip')}</span>}
        </Fact>
        {d.phone ? <Fact label={t('drivers.phone')}><a href={`tel:${d.phone}`} className="hover:underline">{d.phone}</a></Fact> : null}
        <Fact label={t('drivers.licenseExpires')}>
          {licence.expires ? <span className={expired ? 'text-red-600 dark:text-red-400' : ''}><DateTime value={licence.expires} dateOnly />{expired ? `, ${t('drivers.expired')}` : ''}</span> : '—'}
        </Fact>
      </dl>
      <Tabs label={t('drivers.tabsLabel')} tabs={tabs} active={tab} onChange={(k) => { setTab(k as TabKey) }} />
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === 'main' ? <DriverEditor key={d.updated_at} driver={d} inline part="form" onClose={() => { void navigate('/drivers') }} /> : null}
        {tab === 'documents' ? <DriverEditor driver={d} inline part="documents" onClose={() => { void navigate('/drivers') }} /> : null}
        {tab === 'trips' ? <TripsOfList filter={{ driver: d.id }} /> : null}
      </div>
      <ConfirmDialog
        open={deleting}
        danger
        title={t('drivers.deleteTitle')}
        message={[
          trip ? t('drivers.deleteOnTrip', { number: trip.number }) : '',
          t('drivers.deleteMessage', { name: d.full_name }),
          d.user ? t('drivers.deleteAccess') : '',
        ].filter(Boolean).join(' ')}
        confirmLabel={t('common.delete')}
        busy={remove.isPending}
        error={remove.isError ? errorMessage(remove.error, t) : undefined}
        onConfirm={() => { remove.mutate(d.id, { onSuccess: () => void navigate('/drivers', { replace: true }) }) }}
        onCancel={() => { setDeleting(false); remove.reset() }}
      />
    </div>
  )
}
