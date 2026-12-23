import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { api } from '../../../shared/api/client'
import { useHaul } from '../../company/haul'
import { filterQuery } from '../api'
import type { OrderListFilters } from '../types'

interface StatusCounts {
  total: number
  unassigned: number
  by_status: { status_id: number; name: string; code: string; is_final: boolean; count: number }[]
}

/** Числа для вкладок: те же фильтры, что у списка, кроме статуса и «без исполнителя». */
function useStatusCounts(filters: OrderListFilters) {
  const query = filterQuery({ ...filters, status: [], unassigned: false })
  return useQuery({
    queryKey: ['orders', 'status-counts', query],
    queryFn: ({ signal }) => api.get<StatusCounts>('/orders/status-counts/', query, { signal }),
  })
}

/** Быстрые вкладки над списком заказов: «Все», статусы с заказами и «Без перевозчика» - с числами. */
export function StatusTabs({ filters, onChange }: {
  filters: OrderListFilters
  onChange: (patch: Pick<OrderListFilters, 'status' | 'unassigned'>) => void
}) {
  const { t } = useTranslation()
  const data = useStatusCounts(filters).data
  const { nobody } = useHaul()
  if (!data) return null
  const current = filters.status.length === 1 ? filters.status[0] : null
  const all = filters.status.length === 0 && !filters.unassigned
  // статусы с заказами и выбранный (даже если в нём пусто), отменённые без заказов не показываем
  const shown = data.by_status.filter((s) => s.count > 0 || s.status_id === current)
  const tab = (active: boolean) =>
    `inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-control border px-3 text-sm transition-colors ${
      active ? 'border-transparent bg-ink text-surface' : 'border-line bg-surface text-ink hover:border-brand-400'
    }`
  const num = (active: boolean) => `tabular-nums ${active ? 'opacity-80' : 'text-muted'}`
  return (
    <div role="toolbar" aria-label={t('orders.statusTabs')} className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-0.5 thin-scroll">
      <button type="button" aria-pressed={all} className={tab(all)} onClick={() => { onChange({ status: [], unassigned: false }) }}>
        {t('orders.tabAll')} <span className={num(all)}>{data.total}</span>
      </button>
      {shown.map((s) => {
        const active = current === s.status_id && !filters.unassigned
        return (
          <button key={s.status_id} type="button" aria-pressed={active} className={tab(active)} onClick={() => { onChange({ status: [s.status_id], unassigned: false }) }}>
            {s.name} <span className={num(active)}>{s.count}</span>
          </button>
        )
      })}
      {data.unassigned > 0 || filters.unassigned ? (
        <button type="button" aria-pressed={filters.unassigned} className={`${tab(filters.unassigned)} ${filters.unassigned ? '' : 'text-amber-700 dark:text-amber-300'}`} onClick={() => { onChange({ status: [], unassigned: true }) }}>
          {t(nobody)} <span className={num(filters.unassigned)}>{data.unassigned}</span>
        </button>
      ) : null}
    </div>
  )
}
