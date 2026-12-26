import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { api } from '../../shared/api/client'
import { Check } from '../../shared/ui/icons'
import { TripStatusControl } from '../trips/components/TripStatusControl'
import { useTrip } from '../trips/hooks'

export type StepCode = 'order' | 'vehicle' | 'loading' | 'transit' | 'unloading' | 'invoice' | 'payment'
export type NextCode = 'create_trip' | 'assign_executor' | 'confirm_vehicle' | 'mark_loaded' | 'mark_arrived' | 'finish_trip' | 'issue_invoice' | 'get_payment'

export interface OrderProgress {
  steps: StepCode[]
  /** сколько этапов пройдено (следующий - steps[done]) */
  done: number
  cancelled: boolean
  next: { code: NextCode; step: StepCode; trip?: { id: number; number: string } | null; invoice?: number | null; left?: string | null } | null
}

/** Этапы и следующий шаг заказов одним запросом (для строк списка или одной карточки). */
export function useOrderProgress(ids: number[]) {
  const key = [...ids].sort((a, b) => a - b).join(',')
  return useQuery({
    queryKey: ['orders', 'progress', key],
    queryFn: ({ signal }) => api.get<Record<string, OrderProgress>>('/orders/progress/', { ids: key }, { signal }),
    enabled: ids.length > 0,
  })
}

/** Куда ведёт кнопка следующего шага: рейс, вкладка рейсов заказа, новый счёт или счёт к оплате. */
export function nextLink(orderId: number, next: NonNullable<OrderProgress['next']>): string {
  if (next.code === 'create_trip') return `/orders/${String(orderId)}?tab=trips`
  if (next.code === 'issue_invoice') return next.invoice ? `/finance/invoices/${String(next.invoice)}` : `/finance/invoices/new?order=${String(orderId)}`
  if (next.code === 'get_payment') return next.invoice ? `/finance/invoices/${String(next.invoice)}` : `/orders/${String(orderId)}?tab=invoices`
  return next.trip ? `/trips/${String(next.trip.id)}` : `/orders/${String(orderId)}?tab=trips`
}

/** Короткая ссылка «следующий шаг» для строки списка. */
export function NextStepLink({ orderId, progress }: { orderId: number; progress: OrderProgress | undefined }) {
  const { t } = useTranslation()
  if (!progress) return null
  if (progress.cancelled) return <span className="text-xs text-muted">—</span>
  if (!progress.next) return <span className="text-xs text-emerald-700 dark:text-emerald-400">{t('orders.progress.closed')}</span>
  return (
    <Link to={nextLink(orderId, progress.next)} onClick={(e) => { e.stopPropagation() }} className="block min-w-24 text-sm font-medium leading-snug text-brand-700 hover:underline dark:text-brand-300">
      {t(`orders.progress.next.${progress.next.code}`)}
    </Link>
  )
}

const TRIP_STEPS: NextCode[] = ['confirm_vehicle', 'mark_loaded', 'mark_arrived', 'finish_trip']

/** Кнопка смены статуса рейса прямо из блока (та же, что в карточке рейса: с пробегом, где он нужен). */
function TripStepButton({ tripId }: { tripId: number }) {
  const trip = useTrip(tripId).data
  if (!trip) return null
  return (
    <span className="[&_button]:h-9! [&_button]:rounded-control! [&_button]:bg-white! [&_button]:px-4! [&_button]:text-sm! [&_button]:text-brand-700! [&_button:hover]:bg-brand-50!">
      <TripStatusControl trip={trip} layout={({ next }) => next} />
    </span>
  )
}

/** Шкала этапов и синий блок «Следующий шаг» с кнопкой - вверху карточки заказа. */
export function OrderProgressPanel({ orderId, currency, money }: { orderId: number; currency?: string; money: (v: string, c?: string) => string }) {
  const { t } = useTranslation()
  const progress = useOrderProgress([orderId]).data?.[String(orderId)]
  if (!progress || progress.cancelled) return null
  const next = progress.next
  const hint = next?.trip ? t('orders.progress.tripHint', { number: next.trip.number })
    : next?.code === 'get_payment' && next.left ? t('orders.progress.leftHint', { amount: money(next.left, currency) })
      : next ? t(`orders.progress.hint.${next.code}`) : t('orders.progress.closedHint')
  return (
    <section aria-label={t('orders.progress.title')} className="space-y-3">
      <ol className="grid gap-y-3 rounded-card border border-line bg-surface p-4 shadow-card" style={{ gridTemplateColumns: `repeat(${String(progress.steps.length)}, minmax(0, 1fr))` }}>
        {progress.steps.map((step, i) => {
          const passed = i < progress.done
          const current = i === progress.done
          return (
            <li key={step} className="relative flex min-w-0 flex-col items-start gap-1.5" aria-current={current ? 'step' : undefined}>
              {i < progress.steps.length - 1 ? <span aria-hidden="true" className={`absolute left-8 right-1 top-3.5 h-0.5 ${passed ? 'bg-emerald-500' : 'bg-line'}`} /> : null}
              <span className={`relative z-10 flex size-7 items-center justify-center rounded-full text-xs font-semibold ${passed ? 'bg-emerald-500 text-white' : current ? 'bg-brand-600 text-brand-fg' : 'border border-line bg-surface text-muted'}`}>
                {passed ? <Check className="size-4" aria-hidden="true" /> : i + 1}
              </span>
              <span className={`truncate text-xs max-md:hidden ${current ? 'font-semibold text-ink' : passed ? 'text-ink' : 'text-muted'}`}>{t(`orders.progress.steps.${step}`)}</span>
            </li>
          )
        })}
        {/* на телефоне подписей под кружками нет: текущий этап - строкой */}
        <li className="col-span-full text-xs text-muted md:hidden" aria-hidden="true">
          {progress.done < progress.steps.length ? t('orders.progress.stepOf', { n: progress.done + 1, total: progress.steps.length, name: t(`orders.progress.steps.${progress.steps[progress.done] ?? 'order'}`) }) : t('orders.progress.closed')}
        </li>
      </ol>
      <div className={`flex flex-wrap items-center justify-between gap-3 rounded-card px-4 py-3 ${next ? 'bg-brand-700 text-white dark:bg-brand-800' : 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'}`}>
        <div className="min-w-0">
          <p className="text-xs opacity-80">{next ? t('orders.progress.nextTitle') : t('orders.progress.title')}</p>
          <p className="text-base font-semibold">{next ? t(`orders.progress.next.${next.code}`) : t('orders.progress.closed')}</p>
          <p className="text-xs opacity-80">{hint}</p>
        </div>
        {next ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2 max-sm:w-full">
            {next.trip && TRIP_STEPS.includes(next.code) ? <TripStepButton tripId={next.trip.id} /> : null}
            <Link to={nextLink(orderId, next)} className={`inline-flex h-9 items-center rounded-control px-4 text-sm font-semibold max-sm:flex-1 max-sm:justify-center ${next.trip && TRIP_STEPS.includes(next.code) ? 'border border-white/50 text-white hover:bg-white/10' : 'bg-white text-brand-700 hover:bg-brand-50'}`}>
              {t(`orders.progress.go.${next.code}`)}
            </Link>
          </div>
        ) : null}
      </div>
    </section>
  )
}
