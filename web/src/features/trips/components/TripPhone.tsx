import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { useSession } from '../../../shared/auth/useSession'
import { BackLink } from '../../../shared/ui/BackLink'
import { Badge } from '../../../shared/ui/Badge'
import { Banknote, Boxes, ClipboardList, FileText, Phone, Route, Wallet } from '../../../shared/ui/icons'
import { LinkRows, type LinkRow } from '../../../shared/ui/LinkRows'
import { usePageTitle } from '../../../shared/hooks/usePageTitle'
import { initials } from '../../../layout/ProfileMenu'
import { useShortMoney } from '../../finance/profit'
import { AdvanceDialog } from '../../reports/AdvanceDialog'
import { getTripAdvances, listTripReports } from '../../reports/api'
import { ReportBadge } from '../../reports/ReportBadge'
import { useTripMoney } from '../../reports/hooks'
import type { Trip } from '../types'
import { TripDue, tripRoute } from './TripDue'
import { TripStatusControl } from './TripStatusControl'
import { TripTrack } from './TripTrack'

function Expenses({ trip, children }: { trip: number; children: (sub: string | undefined) => React.ReactNode }) {
  const { t } = useTranslation()
  const short = useShortMoney()
  const d = useTripMoney(trip).data
  return children(d ? `${short(d.costs_total, d.currency)}${d.profit !== null ? `, ${t('trips.phone.profit', { value: short(d.profit) })}` : ''}` : undefined)
}

/** Рейс на телефоне: всё важное на одном экране и одна главная кнопка - следующий шаг. Остальное - в строках ниже. */
export function TripPhone({ trip }: { trip: Trip }) {
  const { t } = useTranslation()
  const short = useShortMoney()
  const { hasModule, hasPermission } = useSession()
  const [advancing, setAdvancing] = useState(false)
  const route = tripRoute(trip)
  usePageTitle(trip.number)
  const canFinance = hasModule('finance') && hasPermission('finance.view')
  const canReports = hasModule('drivers') && hasPermission('ocr.view') && trip.driver != null
  const advances = useQuery({ queryKey: ['trip-reports', 'advances', 'trip', trip.id], queryFn: ({ signal }) => getTripAdvances(trip.id, signal), enabled: canFinance && trip.driver != null }).data?.results
  const report = useQuery({ queryKey: ['trip-reports', 'list', 'trip', trip.id], queryFn: ({ signal }) => listTripReports(trip.id, signal), enabled: canReports }).data?.results[0]
  const given = Object.entries((advances ?? []).reduce<Record<string, number>>((a, x) => ({ ...a, [x.currency]: (a[x.currency] ?? 0) + Number(x.amount) }), {}))
    .map(([code, v]) => short(v.toFixed(2), code)).join(' + ')
  const tab = (name: string) => `/trips/${String(trip.id)}?tab=${name}`
  const rows = (costs?: string): LinkRow[] => [
    { key: 'cargo', icon: Boxes, label: t('trips.phone.cargo'), sub: trip.consignments.map((c) => c.name).join(', ') || t('trips.noCargo'), to: tab('cargo') },
    ...(hasModule('documents') && hasPermission('documents.view') ? [{ key: 'documents', icon: FileText, label: t('trips.tabDocuments'), to: tab('documents') }] : []),
    ...(canFinance ? [{ key: 'finance', icon: Wallet, label: t('trips.phone.expenses'), sub: costs, to: tab('finance') }] : []),
    ...(canFinance && trip.driver != null ? [{
      key: 'advance', icon: Banknote, label: t('trips.phone.given'), sub: given || t('trips.phone.nothing'),
      ...(hasPermission('finance.create') ? { onClick: () => { setAdvancing(true) } } : { to: tab('finance') }),
    }] : []),
    ...(canReports ? [{
      key: 'report', icon: ClipboardList, label: t('trips.phone.report'), sub: report ? undefined : t('trips.phone.noReport'), end: report ? <ReportBadge report={report} /> : undefined,
      to: report ? `/reports?open=${String(report.id)}` : '/reports',
    }] : []),
    { key: 'main', icon: Route, label: t('trips.phone.all'), sub: trip.number, to: tab('main') },
  ]
  const who = trip.driver_name || trip.carrier_name || ''
  return (
    <div className="space-y-3">
      <section className="rounded-card border border-line bg-surface p-4 shadow-card">
        <TripStatusControl trip={trip} layout={({ select }) => (
          <div className="flex items-center gap-3">
            <BackLink to="/trips" label={t('nav.trips')} />
            <h1 className="min-w-0 flex-1 text-[17px] font-bold leading-snug">{route || trip.number}</h1>
            {select}
          </div>
        )} />
        <div className="mt-3 space-y-2"><TripTrack code={trip.status_code} /><TripDue trip={trip} /></div>
      </section>
      <section className="flex items-center gap-3 rounded-card border border-line bg-surface px-4 py-3 shadow-card">
        {who ? <span aria-hidden="true" className="flex size-11 shrink-0 items-center justify-center rounded-full bg-brand-100 text-sm font-bold text-brand-700 dark:bg-brand-900 dark:text-brand-200">{initials(who)}</span> : null}
        <div className="min-w-0 flex-1">
          {who ? <p className="truncate text-sm font-semibold">{trip.carrier !== null && !trip.driver_name ? <Link to={`/carriers/${String(trip.carrier)}`}>{who}</Link> : who}</p> : <Badge tone="warning">{t('trips.phone.noDriver')}</Badge>}
          <p className="truncate text-[13px] text-muted">{[trip.vehicle_plate, trip.trailer_plate].filter(Boolean).join(' / ')}{trip.driver_name && trip.carrier_name ? `${trip.vehicle_plate ? ', ' : ''}${trip.carrier_name}` : ''}</p>
        </div>
        {trip.driver_phone ? (
          <a href={`tel:${trip.driver_phone}`} aria-label={t('trips.callDriver')} title={t('trips.callDriver')} className="flex size-11 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 active:scale-95 dark:bg-emerald-950 dark:text-emerald-300">
            <Phone className="size-5" aria-hidden="true" />
          </a>
        ) : null}
      </section>
      {canFinance ? <Expenses trip={trip.id}>{(sub) => <LinkRows label={t('trips.tabs')} rows={rows(sub)} />}</Expenses> : <LinkRows label={t('trips.tabs')} rows={rows()} />}
      <div className="sticky bottom-0 bg-canvas pt-1 after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-3 after:bg-canvas after:content-[''] empty:hidden"><TripStatusControl trip={trip} big layout={({ next }) => next} /></div>
      {advancing && trip.driver != null ? <AdvanceDialog driver={trip.driver} trip={trip.id} onClose={() => { setAdvancing(false) }} /> : null}
    </div>
  )
}
