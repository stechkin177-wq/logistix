import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useSession } from '../../../shared/auth/useSession'
import { useFormat } from '../../../shared/format/useFormat'
import { Card } from '../../../shared/ui/Card'
import { Money } from '../../../shared/ui/Money'
import { HaulBadge } from '../../company/HaulBadge'
import { useHaul } from '../../company/haul'
import { useCurrencies, useTripsOfOrder } from '../hooks'
import type { Order, TripRef } from '../types'

function Row({ label, note, value }: { label: ReactNode; note?: ReactNode; value: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="min-w-0">{label}{note ? <span className="block text-xs font-normal text-muted">{note}</span> : null}</dt>
      <dd className="shrink-0 whitespace-nowrap tabular-nums">{value}</dd>
    </div>
  )
}

/**
 * Деньги заказа сверху вниз: доход, расходы, рейсы и прибыль. Суммы считает сервер. У наёмного рейса
 * видна оплата перевозчику, у своей машины - переход к расходам и зарплате рейса.
 */
export function OrderMoneyCard({ order }: { order: Order }) {
  const { t } = useTranslation()
  const { money } = useFormat()
  const { hasPermission } = useSession()
  const { codeOf } = useCurrencies()
  const { haulOf, nobody } = useHaul()
  const trips = useTripsOfOrder(order, hasPermission('trips.view')).data ?? []
  const code = codeOf(order.currency) || undefined
  const hauls = trips.map(haulOf)
  const allHired = hauls.length > 0 && hauls.every((h) => h === 'hired')
  const loss = order.profit !== null && Number(order.profit) < 0
  const noCosts = order.cost !== null && Number(order.cost) === 0 && Number(order.revenue) > 0

  const side = (trip: TripRef) => {
    if (haulOf(trip) === 'own') {
      return <Link to={`/trips/${String(trip.id)}?tab=finance`} className="text-brand-700 hover:underline dark:text-brand-300">{t('orders.orderMoney.inTrip')}</Link>
    }
    if (!trip.carrier_name) return null
    return (
      <>
        <span className="tabular-nums"><Money value={trip.carrier_price ?? '0'} currency={(trip.currency !== undefined && codeOf(trip.currency)) || undefined} /></span>
        <span className="block text-xs text-muted">{t(trip.is_consolidated ? 'orders.orderMoney.whole' : 'reports.tripMoney.carrierPay')}</span>
      </>
    )
  }

  return (
    <Card className="max-w-2xl p-4" data-testid="order-money">
      <dl className="space-y-2 text-sm">
        <div className="font-semibold"><Row label={t(allHired ? 'reports.tripMoney.clientPrice' : 'orders.income')} value={<Money value={order.revenue} currency={code} />} /></div>
        <div className="border-t border-line pt-2 font-semibold"><Row label={t('reports.tripMoney.costs')} value={<Money value={order.cost} currency={code} />} /></div>
      </dl>
      {trips.length > 0 ? (
        <ul aria-label={t('orders.orderMoney.trips')} className="mt-2 space-y-2">
          {trips.map((trip) => (
            <li key={trip.id} className="flex items-start justify-between gap-3 rounded-control border border-line px-3 py-2 text-sm">
              <div className="min-w-0">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1"><Link to={`/trips/${String(trip.id)}`} className="name-link">{trip.number}</Link><HaulBadge haul={haulOf(trip)} /></span>
                <span className="block text-xs text-muted [overflow-wrap:anywhere]">{trip.carrier_name || [trip.vehicle_plate, trip.driver_name].filter(Boolean).join(' · ') || t(nobody)}</span>
              </div>
              <div className="shrink-0 text-right">{side(trip)}</div>
            </li>
          ))}
        </ul>
      ) : null}
      <dl className="mt-3 border-t border-line pt-2 text-base font-semibold">
        <Row
          label={t('orders.profit')}
          note={(
            <>
              {order.margin_pct !== null && !noCosts ? t('reports.tripMoney.margin', { pct: money(order.margin_pct).replace(/,00$/, '') }) : null}
              {noCosts ? <span className="block text-amber-800 dark:text-amber-300">{t('orders.noCostsHint')}</span> : null}
              {hauls.includes('own') ? <span className="block text-amber-800 dark:text-amber-300">{t('orders.orderMoney.ownHint')}</span> : null}
            </>
          )}
          value={<span className={loss ? 'text-red-700 dark:text-red-300' : 'text-emerald-700 dark:text-emerald-400'}><Money value={order.profit} currency={code} /></span>}
        />
      </dl>
    </Card>
  )
}
