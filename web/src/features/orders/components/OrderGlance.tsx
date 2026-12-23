import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { api } from '../../../shared/api/client'
import { useSession } from '../../../shared/auth/useSession'
import { DateTime } from '../../../shared/ui/DateTime'
import { Money } from '../../../shared/ui/Money'
import { StatusBadge } from '../../finance/StatusBadge'
import type { InvoiceStatus } from '../../finance/types'
import { useHaul } from '../../company/haul'
import { useCurrencies, useTripsOfOrder } from '../hooks'
import type { Order } from '../types'
import { plannedLoading } from './OrderSummary'

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-t border-line py-2 text-sm first:border-t-0">
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd className="min-w-0 text-right font-medium text-ink [overflow-wrap:anywhere]">{children}</dd>
    </div>
  )
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="rounded-card border border-line bg-surface p-4 shadow-card">
      <h2 className="pb-2 text-base font-semibold text-ink">{title}</h2>
      <dl>{children}</dl>
    </section>
  )
}

const DOC_KINDS = ['order_request', 'carrier_order', 'cmr', 'act'] as const
const num = (v: string | null | undefined) => (v === null || v === undefined || v === '' ? 0 : Number(v))

/**
 * «Обзор» заказа (как в макете): три блока - «Перевозка» (клиент, груз, вес и объём, кто везёт,
 * рейсы, погрузка), «Деньги» (ставка, цена перевозчика, прибыль, маржа, счёт клиенту) и
 * «Документы» (заявки, CMR, акт - выданы или нет). Поля для правки - на вкладке «Данные заказа».
 */
export function OrderGlance({ order }: { order: Order }) {
  const { t } = useTranslation()
  const { hasPermission, hasModule } = useSession()
  const { codeOf } = useCurrencies()
  const { onlyOwn, nobody, haulOf } = useHaul()
  const currency = codeOf(order.currency) || undefined
  const trips = useTripsOfOrder(order, hasPermission('trips.view')).data ?? []
  const canFinance = hasModule('finance') && hasPermission('finance.view')
  const canDocs = hasModule('documents') && hasPermission('documents.view')
  const invoices = useQuery({
    queryKey: ['orders', order.id, 'glance', 'invoices'],
    queryFn: ({ signal }) => api.get<{ results: { id: number; number: string; display_status: InvoiceStatus }[] }>('/finance/invoices/', { order: order.id, direction: 'out', page_size: 5 }, { signal }),
    enabled: canFinance,
  }).data?.results
  const tripIds = trips.map((x) => x.id)
  const docs = useQuery({
    queryKey: ['orders', order.id, 'glance', 'docs', tripIds],
    queryFn: async ({ signal }) => {
      const lists = await Promise.all([
        api.get<{ results: { kind: string }[] }>('/documents/issued/', { order: order.id, page_size: 100 }, { signal }),
        ...tripIds.map((id) => api.get<{ results: { kind: string }[] }>('/documents/issued/', { trip: id, page_size: 100 }, { signal })),
      ])
      return new Set(lists.flatMap((l) => l.results.map((d) => d.kind)))
    },
    enabled: canDocs,
  }).data
  const weight = order.consignments.reduce((a, c) => a + num(c.weight_kg), 0)
  const volume = order.consignments.reduce((a, c) => a + num(c.volume_m3), 0)
  const carriers = [...new Set(trips.map((x) => x.carrier_name || (x.vehicle_plate ? onlyOwn ? x.vehicle_plate : t('orders.ownVehicle', { plate: x.vehicle_plate }) : '')).filter(Boolean))]
  const loading = plannedLoading(order)
  const ownTrips = trips.filter((x) => haulOf(x) === 'own')
  // цена перевозчика и заявка ему нужны, только если рейс наёмный (или ещё не решено, кто везёт)
  const hires = trips.some((x) => haulOf(x) !== 'own') || (trips.length === 0 && !onlyOwn)
  const profit = order.profit
  // расходов в учёте ещё нет - прибыль равна ставке и вводит в заблуждение (как в списке заказов)
  const noCosts = profit !== null && order.cost !== null && num(order.cost) === 0 && num(order.revenue) > 0
  const loss = profit !== null && num(profit) < 0
  return (
    <div className="grid gap-3 lg:grid-cols-3">
      <Block title={t('orders.glance.transport')}>
        <Row label={t('orders.client')}><Link to={`/clients/${String(order.client)}`} className="hover:underline">{order.client_name}</Link></Row>
        <Row label={t('orders.glance.cargo')}>{order.consignments.map((c) => c.name).join(', ') || '—'}</Row>
        <Row label={t('orders.glance.weightVolume')}>{weight || volume ? t('orders.glance.weightVolumeValue', { t: Math.round(weight / 100) / 10, m3: Math.round(volume * 10) / 10 }) : '—'}</Row>
        <Row label={t('orders.whoCarries')}>{carriers.length ? carriers.join(', ') : <span className="text-amber-700 dark:text-amber-300">{t(nobody)}</span>}</Row>
        <Row label={t('orders.tabTrips')}>{trips.length ? trips.map((x, i) => <span key={x.id}>{i > 0 ? ', ' : ''}<Link to={`/trips/${String(x.id)}`} className="hover:underline">{x.number}</Link></span>) : '—'}</Row>
        <Row label={t('orders.summaryLoading')}>{loading ? <DateTime value={loading} /> : '—'}</Row>
      </Block>
      {canFinance ? (
        <Block title={t('orders.glance.money')}>
          <Row label={t('orders.clientRate')}><Money value={order.client_rate} currency={currency} /></Row>
          {hires || num(order.trips_cost) > 0 ? <Row label={t('orders.glance.carrierPrice')}>{num(order.trips_cost) > 0 ? <Money value={order.trips_cost ?? '0'} currency={currency} /> : '—'}</Row> : null}
          {ownTrips.map((x) => <Row key={x.id} label={t('orders.orderMoney.inTrip')}><Link to={`/trips/${String(x.id)}?tab=finance`} className="text-brand-700 hover:underline dark:text-brand-300">{x.number}</Link></Row>)}
          {num(order.extra_cost) > 0 ? <Row label={t('orders.summaryExtraCosts')}><Money value={order.extra_cost ?? '0'} currency={currency} /></Row> : null}
          <Row label={t('orders.glance.profit')}>{profit !== null && !noCosts ? <span className={loss ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}><Money value={profit} currency={currency} />{order.preliminary ? <span className="block text-xs font-normal text-muted">{t('finance.profit.preliminary')}</span> : null}</span> : <span className="text-amber-700 dark:text-amber-300" title={t('orders.noCostsHint')}>{t('orders.noCosts')}</span>}</Row>
          <Row label={t('orders.glance.margin')}>{order.margin_pct !== null && !noCosts ? `${String(Math.round(Number(order.margin_pct)))} %` : '—'}</Row>
          <Row label={t('orders.glance.invoice')}>{invoices === undefined ? '…' : invoices.length === 0 ? <span className="text-amber-700 dark:text-amber-300">{t('orders.glance.notIssued')}</span> : <StatusBadge status={invoices[0]?.display_status ?? 'issued'} />}</Row>
        </Block>
      ) : null}
      {canDocs ? (
        <Block title={t('orders.glance.documents')}>
          {DOC_KINDS.filter((k) => k !== 'carrier_order' || hires || docs?.has(k)).map((k) => (
            <Row key={k} label={t(`documents.kind.${k}`)}>{docs === undefined ? '…' : docs.has(k) ? <span className="text-emerald-700 dark:text-emerald-400">{t('orders.glance.issued')}</span> : <span className="text-muted">{t('orders.glance.notCreated')}</span>}</Row>
          ))}
        </Block>
      ) : null}
    </div>
  )
}
