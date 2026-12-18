import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import { LabelChips } from '../../labels/LabelChip'
import { errorMessage } from '../../../shared/api/errors'
import { useSession } from '../../../shared/auth/useSession'
import { usePageFallback } from '../../../shared/hooks/usePageFallback'
import { Badge } from '../../../shared/ui/Badge'
import { Button } from '../../../shared/ui/Button'
import { DataTable, type Column } from '../../../shared/ui/DataTable'
import { DateTime } from '../../../shared/ui/DateTime'
import { EmptyState } from '../../../shared/ui/EmptyState'
import { Money } from '../../../shared/ui/Money'
import { Pagination } from '../../../shared/ui/Pagination'
import { useCurrencies, useOrderList } from '../hooks'
import { NextStepLink, useOrderProgress } from '../progress'
import type { Order, OrderListParams } from '../types'
import { NewOrderLink } from './NewOrderLink'
import { StatusControl } from './StatusControl'

/** Самая ранняя погрузка заказа по его грузам (как считает бэкенд для фильтра/канбана). */
export function loadingAt(order: Order): string | null {
  let best: string | null = null
  for (const c of order.consignments) {
    for (const p of c.points) {
      if (p.kind === 'load' && p.window_from && (best === null || p.window_from < best)) best = p.window_from
    }
  }
  return best
}

/** Наименования грузов заказа через запятую (мелким шрифтом под номером). */
export function cargoNames(order: Order): string {
  return order.consignments.map((c) => c.name).filter(Boolean).join(', ')
}

interface Props {
  params: OrderListParams
  filtered: boolean
  onChange: (patch: Partial<OrderListParams>) => void
  onReset: () => void
}

export function OrdersTable({ params, filtered, onChange, onReset }: Props) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { hasPermission } = useSession()
  const list = useOrderList(params)
  usePageFallback(list.error, params.page, () => { onChange({ page: 1 }) })
  const { codeOf } = useCurrencies()
  const rows = list.data?.results
  // этапы и следующий шаг - одним запросом на всю страницу списка
  const progress = useOrderProgress((rows ?? []).map((o) => o.id)).data
  const showFinance = hasPermission('finance.view') && (rows ?? []).some((o) => o.cost !== null)

  // кто везёт: перевозчики рейсов и свои машины («Своя 111ABC01»)
  const executors = (o: Order) => [...(o.carrier_names ?? []), ...(o.own_vehicles ?? []).map((plate) => t('orders.ownVehicle', { plate }))]
  const columns: Column<Order>[] = [
    {
      key: 'number',
      header: t('orders.number'),
      sortKey: 'number',
      cell: (o) => (
        <div className="space-y-0.5">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Link to={`/orders/${String(o.id)}`} className="name-link whitespace-nowrap">
              {o.number}
            </Link>
            <LabelChips labels={o.labels} />
          </span>
          {cargoNames(o) ? <p className="text-xs text-muted [overflow-wrap:anywhere] max-md:hidden">{cargoNames(o)}</p> : null}
        </div>
      ),
    },
    { key: 'client', header: t('orders.client'), cell: (o) => o.client_name },
    { key: 'route', header: t('orders.route'), cell: (o) => o.route },
    {
      key: 'carrier',
      hideOnMobile: true,
      header: t('orders.whoCarries'),
      // кто везёт: перевозчики рейсов и свои машины («Своя 111ABC01»); никого - жёлтая пометка
      cell: (o) => {
        const names = executors(o)
        if (names.length > 0) return <span className="[overflow-wrap:anywhere]">{names.join(', ')}</span>
        return o.has_carrier ? <Badge tone="success">{t('orders.carrierAssigned')}</Badge> : <Badge tone="warning">{t('orders.noCarrier')}</Badge>
      },
    },
    {
      key: 'status',
      header: t('common.status'),
      cell: (o) => <StatusControl orderId={o.id} number={o.number} statusId={o.status} statusName={o.status_name} bgColor={o.status_bg_color} textColor={o.status_text_color} />,
    },
    { key: 'loading', hideOnMobile: true, header: t('orders.loading'), cell: (o) => <DateTime value={loadingAt(o)} dateOnly /> },
    {
      key: 'rate',
      hideOnMobile: true,
      header: t('orders.rate'),
      align: 'right',
      cell: (o) => <Money value={o.client_rate} currency={codeOf(o.currency)} />,
    },
    ...(showFinance
      ? ([
          {
            key: 'profit', header: t('orders.profit'), align: 'right',
            // расходов ещё нет - прибыль равна ставке и вводит в заблуждение: так и пишем
            cell: (o: Order) => o.profit !== null && o.cost !== null && Number(o.cost) === 0 && Number(o.revenue ?? 0) > 0
              ? <span className="whitespace-nowrap text-xs text-amber-700 dark:text-amber-300" title={t('orders.noCostsHint')}>{t('orders.noCosts')}</span>
              : <Money value={o.profit} />,
          },
        ] satisfies Column<Order>[])
      : []),
    {
      key: 'next',
      header: t('orders.progress.column'),
      cell: (o) => <NextStepLink orderId={o.id} progress={progress?.[String(o.id)]} />,
    },
  ]

  return (
    <>
      <DataTable tableId="orders" fit
        onRowClick={(o) => { void navigate(`/orders/${String(o.id)}`) }}
        mobileRow={(o) => (
          <div className="space-y-0.5">
            <div className="flex items-center justify-between gap-2">
              <Link to={`/orders/${String(o.id)}`} className="shrink-0 whitespace-nowrap font-medium text-brand-700 dark:text-brand-300">{o.number}</Link>
              <span className="ml-auto flex shrink-0 items-center gap-1.5">{columns.find((c) => c.key === 'status')?.cell(o)}</span>
            </div>
            <p className="truncate text-xs text-muted">{[o.client_name, o.route].filter(Boolean).join(' · ')}</p>
            <div className="pt-0.5"><NextStepLink orderId={o.id} progress={progress?.[String(o.id)]} /></div>
            {/* кто везёт - как в колонке на компьютере */}
            <p className="truncate text-xs">{executors(o).length > 0 ? executors(o).join(', ') : <span className="text-amber-700 dark:text-amber-300">{t('orders.noCarrier')}</span>}</p>
          </div>
        )}
        caption={t('nav.orders')}
        columns={columns}
        rows={rows}
        rowKey={(o) => o.id}
        loading={list.isFetching}
        error={list.isError ? errorMessage(list.error, t) : undefined}
        onRetry={() => void list.refetch()}
        ordering={params.ordering}
        onOrderingChange={(ordering) => { onChange({ ordering }) }}
        empty={
          filtered ? (
            <EmptyState title={t('common.noResults')} hint={t('parties.tryOtherFilters')}>
              <Button onClick={onReset}>{t('common.reset')}</Button>
            </EmptyState>
          ) : (
            <EmptyState title={t('orders.empty')} hint={t('orders.emptyHint')}>
              <NewOrderLink />
            </EmptyState>
          )
        }
      />
      <Pagination
        page={params.page}
        pageSize={params.pageSize}
        count={list.data?.count ?? 0}
        onPage={(page) => { onChange({ page }) }}
        onPageSize={(pageSize) => { onChange({ pageSize }) }}
      />
    </>
  )
}
