import { useTranslation } from 'react-i18next'
import { useHandbookValues } from '../../../shared/handbooks/useHandbook'
import { Check } from '../../../shared/ui/icons'
import type { Trip } from '../types'
import { TripStatusControl } from './TripStatusControl'

/** Обычный путь рейса - те же коды, что у кнопки следующего шага. */
export const TRIP_FLOW = ['PLANNED', 'ASSIGNED', 'IN_PROGRESS', 'UNLOADING', 'COMPLETED'] as const

/** Мини-шкала хода рейса для строки списка: пройденные отрезки закрашены, текущий подписан. */
export function TripTrack({ code }: { code?: string }) {
  const { t } = useTranslation()
  const at = TRIP_FLOW.indexOf((code ?? '') as (typeof TRIP_FLOW)[number])
  if (code === 'CANCELLED') return <span className="text-xs text-muted">{t('trips.track.cancelled')}</span>
  const done = at === TRIP_FLOW.length - 1
  return (
    <span className="flex min-w-36 flex-col gap-1" aria-label={at >= 0 ? t('trips.track.label', { n: at + 1, total: TRIP_FLOW.length }) : undefined}>
      <span className="flex gap-0.5" aria-hidden="true">
        {TRIP_FLOW.map((step, i) => (
          <span key={step} className={`h-1.5 flex-1 rounded-full ${i <= at ? (done ? 'bg-emerald-500' : 'bg-brand-600') : 'bg-slate-200 dark:bg-slate-700'}`} />
        ))}
      </span>
    </span>
  )
}

/** Шкала этапов рейса и синий блок «Следующий шаг» с кнопкой смены статуса - вверху карточки рейса. */
export function TripProgressPanel({ trip }: { trip: Trip }) {
  const { t } = useTranslation()
  const statuses = useHandbookValues('trip_status')
  // код статуса: из рейса, иначе из справочника по id
  const code = trip.status_code || statuses.all.find((s) => s.id === trip.status)?.code || ''
  // пока справочник статусов не загружен, следующий шаг неизвестен: блок не показываем
  if (code === 'CANCELLED' || statuses.all.length === 0) return null
  const at = TRIP_FLOW.indexOf(code as (typeof TRIP_FLOW)[number])
  const nameOf = (c: string) => statuses.all.find((s) => s.code === c)?.name ?? t(`trips.track.steps.${c}`)
  // следующий - ближайший по пути статус, который есть в справочнике компании (как у кнопки)
  const next = at < 0 ? null : TRIP_FLOW.slice(at + 1).find((c) => statuses.all.some((s) => s.code === c && s.is_active)) ?? null
  return (
    <section aria-label={t('trips.track.panel')} className="space-y-3">
      <ol className="grid grid-cols-5 gap-y-2 rounded-card border border-line bg-surface p-4 shadow-card">
        {TRIP_FLOW.map((step, i) => {
          const passed = i < at || (i === at && step === 'COMPLETED')
          const current = i === at && step !== 'COMPLETED'
          return (
            <li key={step} className="relative flex min-w-0 flex-col items-start gap-1.5" aria-current={current ? 'step' : undefined}>
              {i < TRIP_FLOW.length - 1 ? <span aria-hidden="true" className={`absolute left-8 right-1 top-3.5 h-0.5 ${i < at ? 'bg-emerald-500' : 'bg-line'}`} /> : null}
              <span className={`relative z-10 flex size-7 items-center justify-center rounded-full text-xs font-semibold ${passed ? 'bg-emerald-500 text-white' : current ? 'bg-brand-600 text-brand-fg' : 'border border-line bg-surface text-muted'}`}>
                {passed ? <Check className="size-4" aria-hidden="true" /> : i + 1}
              </span>
              <span className={`truncate text-xs max-md:hidden ${current ? 'font-semibold text-ink' : passed ? 'text-ink' : 'text-muted'}`}>{nameOf(step)}</span>
            </li>
          )
        })}
        <li className="col-span-full text-xs text-muted md:hidden" aria-hidden="true">{at >= 0 ? t('trips.track.label', { n: at + 1, total: TRIP_FLOW.length }) + ': ' + nameOf(TRIP_FLOW[at] ?? 'PLANNED') : null}</li>
      </ol>
      <div className={`flex flex-wrap items-center justify-between gap-3 rounded-card px-4 py-3 ${next ? 'bg-brand-700 text-white dark:bg-brand-800' : 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'}`}>
        <div className="min-w-0">
          <p className="text-xs opacity-80">{next ? t('orders.progress.nextTitle') : t('trips.track.panel')}</p>
          <p className="text-base font-semibold">{next ? t(`trips.track.next.${next}`) : at >= 0 ? t('trips.track.done') : trip.status_name}</p>
          {next ? <p className="text-xs opacity-80">{t('trips.track.hint', { status: nameOf(next) })}</p> : null}
        </div>
        {next ? (
          <span className="shrink-0 max-sm:w-full [&_button]:h-9! [&_button]:rounded-control! [&_button]:bg-white! [&_button]:px-4! [&_button]:text-sm! [&_button]:text-brand-700! max-sm:[&_button]:w-full">
            <TripStatusControl trip={trip} layout={({ next: button }) => button} />
          </span>
        ) : null}
      </div>
    </section>
  )
}
