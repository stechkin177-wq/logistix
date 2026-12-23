import { useHaul } from '../../company/haul'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../../shared/api/client'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import { useSession } from '../../../shared/auth/useSession'
import { ApiError, errorMessage } from '../../../shared/api/errors'
import { codecs, useUrlState } from '../../../shared/hooks/useUrlState'
import { Banner } from '../../../shared/ui/Banner'
import { Button } from '../../../shared/ui/Button'
import { PAGE_SIZES } from '../../../shared/ui/Pagination'
import { safeFilename } from '../../../shared/api/filename'
import { saveBlob } from '../../../shared/api/saveBlob'
import { exportOrders } from '../api'
import { NEW_ORDER_PARAM, NewOrderLink } from '../components/NewOrderLink'
import { NewOrderDialog } from '../components/NewOrderDialog'
import { EMPTY_FILTERS, OrderFilters, hasFilters } from '../components/OrderFilters'
import { OrdersBoard } from '../components/OrdersBoard'
import { OrdersTable } from '../components/OrdersTable'
import { StatusTabs } from '../components/StatusTabs'
import type { OrderListFilters, OrderListParams } from '../types'
import { SegmentedControl } from '../../../shared/ui/SegmentedControl'
import { PageHeader } from '../../../shared/ui/PageHeader'
import { Package } from '../../../shared/ui/icons'

const ORDERINGS = ['-created_at', 'created_at', 'number', '-number'] as const

export const ORDERS_SCHEMA = {
  q: codecs.string(''),
  status: codecs.numberList(),
  client: codecs.id(),
  carrier: codecs.id(),
  label: codecs.id(),
  loading_from: codecs.date(),
  loading_to: codecs.date(),
  created_from: codecs.date(),
  created_to: codecs.date(),
  completed_from: codecs.date(),
  completed_to: codecs.date(),
  unassigned: codecs.flag(),
  manager: codecs.id(),
  ordering: codecs.oneOf(ORDERINGS, '-created_at'),
  page: codecs.positiveInt(1),
  pageSize: codecs.choiceInt(PAGE_SIZES, 50),
  view: codecs.oneOf(['list', 'board'] as const, 'list'),
}

export function OrdersPage() {
  const { onlyOwn, mixed } = useHaul()
  const { t } = useTranslation()
  const [state, setState] = useUrlState(ORDERS_SCHEMA, { pageKey: 'page' })
  const [searchParams, setSearchParams] = useSearchParams()
  const { hasPermission } = useSession()
  const newOrderOpen = searchParams.get(NEW_ORDER_PARAM) === '1' && hasPermission('orders.create')
  // новый заказ из карточки клиента: ?new=1&for=<id>&forName=<название>
  const forId = Number(searchParams.get('for') ?? '')
  const forClient = Number.isInteger(forId) && forId > 0 ? { id: forId, label: searchParams.get('forName') ?? '' } : null
  const closeNewOrder = () => {
    setSearchParams((prev) => { const next = new URLSearchParams(prev); next.delete(NEW_ORDER_PARAM); next.delete('for'); next.delete('forName'); return next }, { replace: true })
  }
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)

  const filters: OrderListFilters = {
    q: state.q, status: state.status, client: state.client, carrier: state.carrier, label: state.label,
    loading_from: state.loading_from, loading_to: state.loading_to, created_from: state.created_from,
    created_to: state.created_to, completed_from: state.completed_from, completed_to: state.completed_to,
    unassigned: state.unassigned,
    manager: state.manager,
  }
  // итог под названием (как в макете): «5 заказов, 2 без перевозчика» - по всему списку, без фильтров
  const totals = useQuery({
    queryKey: ['orders', 'status-counts', {}],
    queryFn: ({ signal }) => api.get<{ total: number; unassigned: number }>('/orders/status-counts/', {}, { signal }),
    staleTime: 60_000,
  }).data
  const headerSummary = totals && typeof totals.total === 'number'
    ? [t('summary.orders', { count: totals.total }), totals.unassigned > 0 ? t(onlyOwn ? 'summary.noVehicle' : mixed ? 'summary.noExecutor' : 'summary.unassigned', { count: totals.unassigned }) : null].filter(Boolean).join(', ')
    : undefined
  const params: OrderListParams = { ...filters, ordering: state.ordering, page: state.page, pageSize: state.pageSize }

  const download = async () => {
    setExporting(true)
    setExportError(null)
    try {
      const { blob, filename } = await exportOrders(params)
      saveBlob(blob, safeFilename(filename, 'orders.xlsx'))
    } catch (error) {
      setExportError(error instanceof ApiError && error.status === 400 && error.detail ? error.detail : errorMessage(error, t))
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="space-y-3">
      <PageHeader icon={Package} title={t('nav.orders')} hint="orders" summary={headerSummary}
        actions={
          <>
            <div className="flex flex-wrap items-center gap-2">
              <SegmentedControl
                label={t('orders.view')}
                value={state.view}
                options={[{ value: 'list', label: t('orders.viewList') }, { value: 'board', label: t('orders.viewBoard') }]}
                onChange={(view) => { setState({ view: view === 'board' ? 'board' : 'list' }, { replace: true }) }}
              />
              <Button onClick={() => void download()} disabled={exporting}>
                {exporting ? t('orders.exporting') : t('orders.excel')}
              </Button>
              {/* на телефоне «Новый заказ» - кнопка «+» в нижней панели */}
              <span className="max-md:hidden"><NewOrderLink /></span>
            </div>
          </>
        }
      />
      {state.view === 'list' ? <StatusTabs filters={filters} onChange={(patch) => { setState(patch) }} /> : null}
      <OrderFilters
        value={filters}
        onChange={(patch, opts) => { setState(patch, opts) }}
      />
      {exportError ? <Banner kind="error">{exportError}</Banner> : null}
      {state.view === 'board' ? (
        <OrdersBoard filters={filters} />
      ) : (
        <OrdersTable
          params={params}
          filtered={hasFilters(filters)}
          onChange={({ ordering, ...rest }) => {
            const valid = ORDERINGS.find((o) => o === ordering)
            setState({ ...rest, ...(valid ? { ordering: valid } : {}) })
          }}
          onReset={() => { setState(EMPTY_FILTERS) }}
        />
      )}
      {newOrderOpen ? <NewOrderDialog onClose={closeNewOrder} initialClient={forClient} /> : null}
    </div>
  )
}
