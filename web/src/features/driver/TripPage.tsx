import { BreakdownButton } from '../maintenance/Breakdown'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams } from 'react-router'
import { errorMessage } from '../../shared/api/errors'
import { useFormat } from '../../shared/format/useFormat'
import { Badge } from '../../shared/ui/Badge'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Dialog } from '../../shared/ui/Dialog'
import { Spinner } from '../../shared/ui/Spinner'
import { TextField } from '../../shared/ui/TextField'
import { ArrowLeft, ClipboardCheck, ClipboardList, Phone } from '../../shared/ui/icons'
import { useDriverTrip, useTripAction } from './hooks'
import { reportLabel } from './TripsPage'
import { usePendingReports } from '../reports/hooks'
import { usePocket } from '../pocket/usePocket'
import type { DriverAction, DriverTripDetail } from './types'

/** Действия по рейсу. Выезд: ничего вводить не нужно (пробег и моточасы берутся из прошлого рейса),
 * по желанию можно исправить. Завершение: отдельные экраны отчёта (пробег, дни, остаток денег);
 * окно с пробегом остаётся в карманном режиме, где отчётов нет. */
function ActionBar({ trip }: { trip: DriverTripDetail }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const pocket = usePocket()
  const pendingReports = usePendingReports(!pocket.pocket).data
  const run = useTripAction(trip.id)
  const [pending, setPending] = useState<DriverAction | null>(null)
  const [fix, setFix] = useState(false)
  const [vehicleKm, setVehicleKm] = useState('')
  const [hours, setHours] = useState('')
  const close = () => { setPending(null); setFix(false); setVehicleKm(''); setHours(''); run.reset() }
  const completing = pending === 'complete'
  const starting = pending === 'start'
  const needKm = completing && trip.odometer_required
  const needHours = completing && trip.engine_hours_required
  const kmMissing = needKm && (vehicleKm.trim() === '' || Number(vehicleKm) < 1)
  const hoursMissing = needHours && hours.trim() === ''
  const submit = () => {
    if (!pending) return
    const body: { action: DriverAction; vehicle_km?: number; engine_hours?: number } = { action: pending }
    if (pending === 'start' || pending === 'complete') {
      if (vehicleKm.trim() !== '') body.vehicle_km = Number(vehicleKm)
      if (hours.trim() !== '') body.engine_hours = Number(hours.replace(',', '.'))
    }
    run.mutate(body, { onSuccess: close })
  }
  if (trip.actions.length === 0) return null
  const showKm = trip.odometer_required && (completing || (starting && fix))
  const showHours = trip.engine_hours_required && (completing || (starting && fix))
  return (
    <>
      <div className="grid gap-2">
        {trip.actions.map((a) => (
          <Button key={a} variant={a === 'unloading' ? 'secondary' : 'primary'} className="h-14! text-base!" onClick={() => { if (a === 'complete' && !pocket.pocket) void navigate(`/driver/trips/${String(trip.id)}/report?view=finish`); else setPending(a) }}>
            {t(`driver.actions.${a}`)}
          </Button>
        ))}
      </div>
      <Dialog
        open={pending !== null}
        title={pending ? t(`driver.actions.${pending}`) : ''}
        onClose={close}
        busy={run.isPending}
        footer={
          <>
            <Button onClick={close} disabled={run.isPending}>{t('common.cancel')}</Button>
            <Button variant="primary" onClick={submit} disabled={run.isPending || kmMissing || hoursMissing || (starting && Boolean(pendingReports?.blocked))}>{run.isPending ? t('common.saving') : t('driver.confirm')}</Button>
          </>
        }
      >
        <div className="space-y-3">
          {run.isError ? <Banner kind="error">{errorMessage(run.error, t)}</Banner> : null}
          {starting && pendingReports && (pendingReports.overdue ?? 0) > 0 ? (
            <Banner kind={pendingReports.blocked ? 'error' : 'warning'}>
              {t(pendingReports.blocked ? 'driver.departureBlocked' : 'driver.departureWarning', { number: pendingReports.overdue_number })}{' '}
              {pendingReports.trip_id !== null ? <Link to={`/driver/trips/${String(pendingReports.trip_id)}/report`} className="font-medium underline">{t('driver.pendingReportsOpen')}</Link> : null}
            </Banner>
          ) : null}
          {starting ? (
            <>
              {trip.current_odometer_km !== null ? <p className="text-sm">{t('driver.currentKm', { km: trip.current_odometer_km })}</p> : null}
              {trip.engine_hours_required && trip.current_engine_hours !== null ? <p className="text-sm">{t('driver.currentHours', { hours: trip.current_engine_hours })}</p> : null}
              <p className="text-sm text-muted">{t('driver.startHint')}</p>
              {!fix && (trip.odometer_required || trip.engine_hours_required) ? <Button onClick={() => { setFix(true) }}>{t('driver.fix')}</Button> : null}
            </>
          ) : null}
          {pending === 'unloading' ? <p className="text-sm">{t('driver.confirmText')}</p> : null}
          {completing && (trip.odometer_required || trip.engine_hours_required) ? <p className="text-sm text-muted">{t('driver.completeHint')}</p> : null}
          {showKm ? <TextField label={starting ? t('driver.fixKm') : t('driver.vehicleKm')} required={needKm} inputMode="numeric" pattern="[0-9]*" value={vehicleKm} onChange={(e) => { setVehicleKm(e.target.value.replace(/\D/g, '')) }} /> : null}
          {showHours ? <TextField label={t('driver.engineHours', { plate: trip.reefer_plate })} required={needHours} inputMode="decimal" value={hours} onChange={(e) => { setHours(e.target.value.replace(/[^\d.,]/g, '')) }} /> : null}
        </div>
      </Dialog>
    </>
  )
}

/** Карточка рейса: маршрут по остановкам, грузы и крупные кнопки действий по статусу. */
export function TripPage() {
  const { t } = useTranslation()
  const { dateTime } = useFormat()
  const id = Number(useParams().id)
  const query = useDriverTrip(id)
  const pocket = usePocket()
  if (query.isPending) return <Spinner />
  if (query.isError) return <Banner kind="error">{errorMessage(query.error, t)}</Banner>
  const trip = query.data
  const report = pocket.pocket ? null : reportLabel(trip)
  return (
    <div className="space-y-4">
      <Link to="/driver" className="inline-flex items-center gap-1 text-sm text-brand-700 dark:text-brand-300"><ArrowLeft className="size-4" aria-hidden="true" />{t('driver.tabs.trips')}</Link>
      <div>
        <div className="flex items-start justify-between gap-2">
          <h1 className="text-lg font-semibold">{trip.number}</h1>
          <Badge tone="info">{trip.status.name}</Badge>
        </div>
        <p className="mt-1 text-sm text-muted">{[trip.vehicle_plate, trip.trailer_plate].filter(Boolean).join(' + ')}</p>
      </div>
      <ActionBar trip={trip} />
      <Link to={`/driver/trips/${String(trip.id)}/report`} className="flex items-center justify-center gap-2 rounded-card border border-line bg-surface p-3 text-sm font-medium" data-testid="trip-report-link">
        <ClipboardList className="size-4" aria-hidden="true" />{t(trip.actions.includes('complete') && trip.report_status !== 'rejected' ? 'driver.money.openEntry' : 'reports.driver.open')}
        {report ? <Badge tone={report.tone}>{t(`driver.reportStatus.${report.key}`)}</Badge> : null}
      </Link>
      {trip.vehicle_plate ? <Link to={`/driver/trips/${String(trip.id)}/inspection`} className="flex items-center justify-center gap-2 rounded-card border border-line bg-surface p-3 text-sm font-medium"><ClipboardCheck className="size-4" aria-hidden="true" />{t('maintenance.inspection.open')}</Link> : null}
      {trip.vehicle_plate ? <BreakdownButton trip={trip.id} /> : null}
      <section aria-label={t('driver.route')}>
        <h2 className="mb-2 text-sm font-semibold">{t('driver.route')}</h2>
        <ol className="space-y-2">
          {trip.stops.map((s) => (
            <li key={s.id} className="rounded-card border border-line bg-surface p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">{s.city || '-'}</span>
                <span className="text-xs text-muted">{t(`driver.stopKinds.${s.kind}`, s.kind)}</span>
              </div>
              {s.street ? <p className="text-sm">{s.street}</p> : null}
              <p className="text-xs text-muted">{dateTime(s.window_from)}{s.window_to ? ` - ${dateTime(s.window_to)}` : ''}</p>
              {s.contact ? <p className="mt-1 flex items-center gap-1 text-sm"><Phone className="size-4 text-muted" aria-hidden="true" />{s.contact}</p> : null}
              {s.note ? <p className="mt-1 text-xs text-muted">{s.note}</p> : null}
            </li>
          ))}
        </ol>
        {trip.stops.length === 0 ? <p className="text-sm text-muted">{t('driver.noStops')}</p> : null}
      </section>
      <section aria-label={t('driver.cargo')}>
        <h2 className="mb-2 text-sm font-semibold">{t('driver.cargo')}</h2>
        <ul className="space-y-1 text-sm">
          {trip.consignments.map((c, i) => <li key={`${c.name}-${String(i)}`}>{c.name}{c.weight_kg ? ` · ${c.weight_kg} ${t('driver.kg')}` : ''}</li>)}
        </ul>
      </section>
    </div>
  )
}
