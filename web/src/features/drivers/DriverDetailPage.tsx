import { useQuery } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams } from 'react-router'
import { useSession } from '../../shared/auth/useSession'
import { Badge } from '../../shared/ui/Badge'
import { DateTime } from '../../shared/ui/DateTime'
import { EmptyState } from '../../shared/ui/EmptyState'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Spinner } from '../../shared/ui/Spinner'
import { Tabs } from '../../shared/ui/Tabs'
import { TripsOfList } from '../../shared/ui/TripsOfList'
import { getDriver } from './api'
import { DriverEditor } from './DriverDrawer'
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
  const id = Number(useParams().id)
  const valid = Number.isInteger(id) && id > 0
  const [tab, setTab] = useState<TabKey>('main')
  const driver = useQuery({ queryKey: ['drivers', 'detail', id], queryFn: ({ signal }) => getDriver(id, signal), enabled: valid })
  if (!valid || driver.isError) return <EmptyState title={t('drivers.notFound')} />
  if (!driver.data) return <Spinner />
  const d = driver.data
  const trip = d.current_trip ?? null
  const today = new Date().toISOString().slice(0, 10)
  const licence = licenceOf(d)
  const expired = licence.expires !== null && licence.expires < today
  const canTrips = hasPermission('trips.view')
  const tabs = [
    { key: 'main', label: t('drivers.tabMain') },
    { key: 'documents', label: `${t('drivers.documents')}${d.documents.length ? ` (${String(d.documents.length)})` : ''}` },
    ...(canTrips ? [{ key: 'trips', label: t('nav.trips') }] : []),
  ]
  return (
    <div className="space-y-3">
      <PageHeader
        title={d.full_name}
        subtitle={t('drivers.one')}
        back={{ to: '/drivers', label: t('nav.drivers') }}
        meta={<Badge tone={d.status === 'active' ? 'success' : 'neutral'}>{t(`drivers.status.${d.status}`)}</Badge>}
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
    </div>
  )
}
