import { useTranslation } from 'react-i18next'
import { Badge } from '../../../shared/ui/Badge'
import { Card } from '../../../shared/ui/Card'
import { DateTime } from '../../../shared/ui/DateTime'
import { Money } from '../../../shared/ui/Money'
import { useHaul } from '../../company/haul'
import { useCurrencies } from '../hooks'
import type { Order, TripRef } from '../types'

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="mt-0.5 text-sm text-ink">{children}</dd>
    </div>
  )
}

const positive = (value: string | null | undefined) => value !== null && value !== undefined && Number(value) > 0

/** Самая ранняя плановая погрузка среди грузов заказа (по точкам погрузки). */
export function plannedLoading(order: Order): string | null {
  const times = order.consignments
    .flatMap((c) => c.points)
    .filter((p) => p.kind === 'load' && p.window_from)
    .map((p) => p.window_from)
    .sort()
  return times[0] ?? null
}

/** Сводка заказа во вкладке «Заказ» как в TransPRO: 4 колонки x 2 ряда (маршрут, состав, перевозчики, погрузка / ставка, сумма по рейсам, доп. расходы, маржа). */
export function OrderSummary({ order, trips, showMargin }: { order: Order; trips: TripRef[]; showMargin: boolean }) {
  const { t } = useTranslation()
  const { codeOf } = useCurrencies()
  const { onlyOwn, nobody } = useHaul()
  // перевозчики рейсов и свои машины (рейс без перевозчика с госномером - своя техника)
  const carriers = [...new Set(trips.map((x) => x.carrier_name || (x.vehicle_plate ? onlyOwn ? x.vehicle_plate : t('orders.ownVehicle', { plate: x.vehicle_plate }) : '')).filter((n) => n !== ''))]
  const loading = plannedLoading(order)
  const loss = order.profit !== null && Number(order.profit) < 0
  const currency = codeOf(order.currency) || undefined
  return (
    <Card aria-label={t('orders.summaryTitle')}>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-4 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <Fact label={t('orders.route')}>{order.route || '—'}</Fact>
        <Fact label={t('orders.summaryComposition')}>{t('orders.summaryCompositionValue', { cargo: order.consignments.length, trips: trips.length })}</Fact>
        <Fact label={t('orders.whoCarries')}>
          {carriers.length > 0 ? (
            <span className="flex flex-wrap gap-x-2">
              {carriers.map((name) => (
                <span key={name}>{name}</span>
              ))}
            </span>
          ) : (
            <Badge tone="warning">{t(nobody)}</Badge>
          )}
        </Fact>
        <Fact label={t('orders.summaryLoading')}>{loading ? <DateTime value={loading} /> : t('orders.summaryNotAssigned')}</Fact>
        <Fact label={t('orders.clientRate')}><Money value={order.client_rate} currency={currency} /></Fact>
        {showMargin && (!onlyOwn || positive(order.trips_cost)) ? (
          <Fact label={t('orders.summaryTripsTotal')}>
            {positive(order.trips_cost) ? <Money value={order.trips_cost ?? '0'} currency={currency} /> : '—'}
            {order.trips_cost_partial ? <span className="ml-1 cursor-help text-amber-600" title={t('orders.summaryTripsPartial')}>*</span> : null}
          </Fact>
        ) : null}
        {showMargin ? <Fact label={t('orders.summaryExtraCosts')}>{positive(order.extra_cost) ? <Money value={order.extra_cost ?? '0'} currency={currency} /> : '—'}</Fact> : null}
        {showMargin && order.profit !== null ? (
          <Fact label={t('orders.summaryMargin')}>
            <span className={loss ? 'text-red-600 dark:text-red-400' : undefined}>
              <Money value={order.profit} currency={currency} />
              {order.margin_pct !== null ? ` · ${String(Math.round(Number(order.margin_pct)))} %` : ''}
            </span>
          </Fact>
        ) : null}
      </dl>
    </Card>
  )
}
