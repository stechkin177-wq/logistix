import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useSession } from '../../../shared/auth/useSession'
import { Badge } from '../../../shared/ui/Badge'
import { Card } from '../../../shared/ui/Card'
import { Money } from '../../../shared/ui/Money'
import { HaulBadge } from '../../company/HaulBadge'
import { useHaul } from '../../company/haul'
import { NoFx } from '../../finance/ProfitSummary'
import { pct, useCostName, useShortMoney } from '../../finance/profit'
import { useCurrencies, useOrderMoney, useTripsOfOrder } from '../hooks'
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
 * Деньги заказа сверху вниз: доход, расходы, рейсы и прибыль. Суммы считает сервер. Расходы видны по
 * строкам, у рейса - его прибыль; рейсы до начала полной прибыли показаны по-прежнему.
 */
export function OrderMoneyCard({ order }: { order: Order }) {
  const { t } = useTranslation()
  const { hasPermission } = useSession()
  const { codeOf } = useCurrencies()
  const { haulOf, nobody } = useHaul()
  const trips = useTripsOfOrder(order, hasPermission('trips.view')).data ?? []
  const code = codeOf(order.currency) || undefined
  const hauls = trips.map(haulOf)
  const allHired = hauls.length > 0 && hauls.every((h) => h === 'hired')
  const moneyQuery = useOrderMoney(order.id)
  const detail = moneyQuery.data
  const short = useShortMoney()
  const costName = useCostName()
  const byTrip = new Map(detail?.trips.map((m) => [m.id, m]))
  const oldOwn = trips.some((x) => haulOf(x) === 'own' && byTrip.get(x.id)?.profit == null)
  const preliminary = detail?.preliminary ?? order.preliminary
  const loss = order.profit !== null && Number(order.profit) < 0
  const noCosts = order.cost !== null && Number(order.cost) === 0 && Number(order.revenue) > 0

  const side = (trip: TripRef) => {
    const m = byTrip.get(trip.id)
    if (m?.profit != null) {
      return (
        <span className="whitespace-nowrap tabular-nums">
          <span className={`font-semibold ${Number(m.profit) < 0 ? 'text-red-700 dark:text-red-300' : 'text-emerald-700 dark:text-emerald-400'}`}>{short(m.profit)}</span>
          <span className="block text-xs text-muted">{short(m.income ?? '0')} − {short(m.cost ?? '0')}</span>
        </span>
      )
    }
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
        <div className="font-semibold"><Row label={t(allHired ? 'reports.tripMoney.clientPrice' : 'orders.income')} note={trips.length > 1 && detail?.trips.some((m) => m.profit !== null) ? t('orders.orderMoney.equal') : undefined} value={<Money value={order.revenue} currency={code} />} /></div>
        <div className="border-t border-line pt-2 font-semibold"><Row label={t('reports.tripMoney.costs')} value={<Money value={order.cost} currency={code} />} /></div>
        {(detail?.costs ?? []).map((c, i) => <Row key={`${c.kind}-${c.title}-${String(i)}`} label={costName(c)} value={short(c.value)} />)}
      </dl>
      {trips.length > 0 ? (
        <ul aria-label={t('orders.orderMoney.trips')} className="mt-2 space-y-2">
          {trips.map((trip) => (
            <li key={trip.id} className="flex items-start justify-between gap-3 rounded-control border border-line px-3 py-2 text-sm">
              <div className="min-w-0">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1"><Link to={`/trips/${String(trip.id)}`} className="name-link">{trip.number}</Link><HaulBadge haul={haulOf(trip)} />{byTrip.get(trip.id)?.preliminary ? <Badge tone="neutral">{t('finance.profit.preliminary')}</Badge> : null}</span>
                <span className="block text-xs text-muted [overflow-wrap:anywhere]">{trip.carrier_name || [trip.vehicle_plate, trip.driver_name].filter(Boolean).join(' · ') || t(nobody)}</span>
                {(byTrip.get(trip.id)?.orders ?? 1) > 1 && byTrip.get(trip.id)?.profit != null ? <span className="block text-xs text-muted">{t('orders.orderMoney.split', { count: byTrip.get(trip.id)?.orders ?? 1 })}</span> : null}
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
              {order.margin_pct !== null && !noCosts ? t('reports.tripMoney.margin', { pct: pct(order.margin_pct) }) : null}
              {noCosts ? <span className="block text-amber-800 dark:text-amber-300">{t('orders.noCostsHint')}</span> : null}
              {preliminary ? <span className="block">{t(`orders.orderMoney.preliminary.${preliminary}`)}</span> : null}
              {!moneyQuery.isPending && oldOwn ? <span className="block text-amber-800 dark:text-amber-300">{t('orders.orderMoney.ownHint')}</span> : null}
            </>
          )}
          value={<span className={loss ? 'text-red-700 dark:text-red-300' : 'text-emerald-700 dark:text-emerald-400'}><Money value={order.profit} currency={code} /></span>}
        />
      </dl>
      {detail ? <NoFx sums={detail.no_fx} /> : null}
    </Card>
  )
}
