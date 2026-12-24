import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../../shared/api/errors'
import { sign, toNumber } from '../../../shared/format/sum'
import { Banner } from '../../../shared/ui/Banner'
import type { DriverReportData, TripData } from '../../reports/types'
import { useTripAction } from '../hooks'
import { isOffline } from '../offline/queue'
import type { DriverTripDetail } from '../types'
import { daysBetween, routeDays, today, usedCurrencies, type TripDraft } from './draft'
import { Chips, DayRow, digitsOnly, Head, InputRow, Primary } from './ui'

const clean = (v: string): string | undefined => { const n = toNumber(v); return n === null ? undefined : String(n) }

/** Шаг 1: даты, пробег, топливо, дни в странах. Здесь же рейс отмечается завершённым. */
export function FinishView({ data, draft, trip, onSave, onNext, onBack }: { data: DriverReportData; draft: TripDraft; trip?: DriverTripDetail; onSave: (d: TripData) => void; onNext: () => void; onBack: () => void }) {
  const { t } = useTranslation()
  const run = useTripAction(trip?.id ?? 0)
  const saved = draft.trip_data
  const completing = trip?.actions.includes('complete') ?? false
  const [start, setStart] = useState(saved.departed_on ?? data.form.departed_on ?? today())
  const [end, setEnd] = useState(saved.arrived_on ?? data.form.arrived_on ?? today())
  const [km, setKm] = useState('')
  const [hours, setHours] = useState('')
  const [fuel, setFuel] = useState(saved.fuel_left ?? '')
  const [fuelReefer, setFuelReefer] = useState(saved.fuel_left_reefer ?? '')
  // правки водителя главнее расчёта по смене страны
  const [edited, setEdited] = useState<Record<string, string> | null>(saved.days ? Object.fromEntries(Object.entries(saved.days).map(([k, v]) => [k, String(v)])) : null)
  const total = daysBetween(start, end)
  const counted = routeDays(saved.route, start, end)
  const shown = edited ?? Object.fromEntries(Object.entries(counted).map(([k, v]) => [k, String(v)]))
  const spent = Object.values(shown).reduce((s, v) => s + Number(v || 0), 0)
  const needKm = completing && Boolean(trip?.odometer_required)
  const needHours = completing && Boolean(trip?.engine_hours_required)
  const badDates = end < start
  const less = needKm && km !== '' && trip?.current_odometer_km != null && Number(km) < trip.current_odometer_km
  const ready = !badDates && !less && (!needKm || Number(km) > 0) && (!needHours || toNumber(hours) !== null)
  const next = () => {
    const days = edited ? Object.fromEntries(Object.entries(edited).filter(([, v]) => Number(v) > 0).map(([k, v]) => [k, Number(v)])) : undefined
    onSave({ ...saved, departed_on: start, arrived_on: end, fuel_left: clean(fuel), fuel_left_reefer: clean(fuelReefer), days: days && Object.keys(days).length > 0 ? days : undefined })
    if (!completing) { onNext(); return }
    run.mutate({ action: 'complete', ...(needKm ? { vehicle_km: Number(km) } : {}), ...(needHours ? { engine_hours: toNumber(hours) ?? 0 } : {}) }, { onSuccess: onNext })
  }
  return (
    <div className="flex min-h-full flex-col gap-2.5">
      <Head title={t(completing ? 'driver.actions.complete' : 'driver.money.tripData')} note={t('driver.money.step', { n: 1 })} onBack={onBack} />
      {run.isError ? <Banner kind="error">{isOffline(run.error) ? t('driver.money.finishOffline') : errorMessage(run.error, t)}</Banner> : null}
      <DayRow label={t('driver.money.departed')} value={start} max={today()} onChange={setStart} />
      <DayRow label={t('driver.money.arrived')} value={end} max={today()} onChange={setEnd} />
      {badDates ? <p className="text-sm text-red-700 dark:text-red-300">{t('driver.money.badDates')}</p> : null}
      {needKm ? <InputRow label={t('driver.money.km')} mode="numeric" value={km} onChange={setKm} /> : null}
      {less ? <p className="text-sm text-amber-800 dark:text-amber-300">{t('driver.money.kmLess', { km: trip.current_odometer_km })}</p> : null}
      <InputRow label={t('driver.money.fuelLeft')} mode="decimal" value={fuel} onChange={setFuel} />
      {data.form.reefer ? (
        <>
          <h2 className="mt-2 font-semibold">{t('driver.money.reeferUnit')}</h2>
          {needHours ? <InputRow label={t('driver.money.hours')} mode="decimal" value={hours} onChange={setHours} /> : null}
          <InputRow label={t('driver.money.fuelLeftReefer')} mode="decimal" value={fuelReefer} onChange={setFuelReefer} />
        </>
      ) : null}
      <h2 className="mt-2 flex items-baseline justify-between font-semibold">{t('driver.money.days')}<span className={`text-sm font-normal ${spent !== total ? 'text-amber-800 dark:text-amber-300' : 'text-muted'}`}>{t('driver.money.daysTotal', { spent, total })}</span></h2>
      <div className="grid grid-cols-3 gap-2">
        {data.form.countries.map((c) => (
          <label key={c.code} className="rounded-control border border-line bg-surface px-3 py-2 focus-within:border-brand-500">
            <span className="block truncate text-xs text-muted">{c.name}</span>
            <input aria-label={c.name} inputMode="numeric" value={shown[c.code] ?? ''} placeholder="0" className="w-full bg-transparent text-lg font-semibold outline-none!"
              onChange={(e) => { setEdited({ ...shown, [c.code]: e.target.value.replace(/\D/g, '').slice(0, 3) }) }} />
          </label>
        ))}
      </div>
      <p className="text-sm text-muted">{t('driver.money.daysHint')}</p>
      <div className="mt-auto pt-2"><Primary disabled={!ready || run.isPending} onClick={next}>{t('driver.money.next')}</Primary></div>
    </div>
  )
}

/** Шаг 2: сколько денег осталось. Расчётного остатка водитель не видит - пишет, что в руках. */
export function LeftView({ data, draft, onSave, onNext, onBack }: { data: DriverReportData; draft: TripDraft; onSave: (d: TripData) => void; onNext: () => void; onBack: () => void }) {
  const { t } = useTranslation()
  const order = data.currencies.map((c) => c.code)
  const [extra, setExtra] = useState<string[]>([])
  const [adding, setAdding] = useState(false)
  const [left, setLeft] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(draft.trip_data.remaining ?? {}).map(([k, v]) => [k, String(toNumber(v) ?? '').replace('.', ',')])))
  const used = usedCurrencies(draft, order)
  const shown = [...used, ...extra.filter((c) => !used.includes(c))]
  const rest = data.currencies.filter((c) => !shown.includes(c.code))
  const ready = used.every((c) => toNumber(left[c]) !== null)
  const next = () => {
    onSave({ ...draft.trip_data, remaining: Object.fromEntries(shown.flatMap((c) => { const v = clean(left[c] ?? ''); return v === undefined ? [] : [[c, v]] })) })
    onNext()
  }
  return (
    <div className="flex min-h-full flex-col gap-2.5">
      <Head title={t('driver.money.left')} note={t('driver.money.step', { n: 2 })} onBack={onBack} />
      <p className="text-sm leading-relaxed text-muted">{t('driver.money.leftHint')}</p>
      {shown.map((c) => <InputRow key={c} big label={`${data.currencies.find((x) => x.code === c)?.name ?? c}, ${sign(c)}`} mode="decimal" value={left[c] ?? ''} onChange={(v) => { setLeft({ ...left, [c]: digitsOnly(v) }) }} />)}
      {rest.length > 0 && !adding ? <button type="button" className="min-h-10 self-start font-semibold text-brand-700 dark:text-brand-300" onClick={() => { setAdding(true) }}>{t('driver.money.otherCurrency')}</button> : null}
      {adding ? <Chips label={t('driver.money.otherCurrency')} items={rest.map((c) => ({ value: c.code, label: `${c.name}, ${sign(c.code)}` }))} onPick={(c) => { setExtra([...extra, c]); setAdding(false) }} /> : null}
      <div className="mt-auto pt-2"><Primary disabled={!ready} onClick={next}>{t('driver.money.toReport')}</Primary></div>
    </div>
  )
}
