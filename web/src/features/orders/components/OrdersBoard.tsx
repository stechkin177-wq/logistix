import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { errorMessage } from '../../../shared/api/errors'
import { Badge } from '../../../shared/ui/Badge'
import { Banner } from '../../../shared/ui/Banner'
import { Button } from '../../../shared/ui/Button'
import { DateTime } from '../../../shared/ui/DateTime'
import { Money } from '../../../shared/ui/Money'
import { Spinner } from '../../../shared/ui/Spinner'
import { useOrderBoard } from '../hooks'
import type { BoardCard, OrderListFilters } from '../types'
import { useHaul } from '../../company/haul'
import { StatusControl } from './StatusControl'

function Card({ card, statusId, statusName, bg, fg }: { card: BoardCard; statusId: number; statusName: string; bg?: string; fg?: string }) {
  const { t } = useTranslation()
  const { onlyOwn, nobody } = useHaul()
  return (
    <li className="name-link-host space-y-1 rounded-control border border-line bg-surface p-2 text-xs shadow-sm dark:bg-slate-900">
      <Link to={`/orders/${String(card.id)}`} className="block text-sm name-link">
        {card.number}
      </Link>
      <p className="truncate">{card.client}</p>
      {card.route ? <p className="truncate text-muted">{card.route}</p> : null}
      <p className="flex flex-wrap items-center gap-1">
        {card.carriers.length + (card.own_vehicles?.length ?? 0) > 0 ? <span className="truncate">{[...card.carriers, ...(card.own_vehicles ?? []).map((plate) => onlyOwn ? plate : t('orders.ownVehicle', { plate }))].join(', ')}</span> : <Badge tone="warning">{t(nobody)}</Badge>}
      </p>
      <p className="flex justify-between gap-2 text-muted">
        <Money value={card.rate} currency={card.currency} />
        {card.loading_at ? <DateTime value={card.loading_at} /> : null}
      </p>
      <StatusControl compact orderId={card.id} number={card.number} statusId={statusId} statusName={statusName} bgColor={bg} textColor={fg} />
    </li>
  )
}

/** Канбан: колонка на каждый статус (пустые тоже), счётчик, пометка «показаны не все»; смена статуса - в карточке. */
export function OrdersBoard({ filters }: { filters: OrderListFilters }) {
  const { t } = useTranslation()
  const board = useOrderBoard(filters, true)
  if (board.isError) {
    return (
      <div className="space-y-2">
        <Banner kind="error">{errorMessage(board.error, t)}</Banner>
        <Button onClick={() => void board.refetch()}>{t('common.retry')}</Button>
      </div>
    )
  }
  if (!board.data) return <Spinner label={t('common.loading')} />
  return (
    <div className="flex gap-3 overflow-x-auto pb-2" aria-busy={board.isFetching ? true : undefined}>
      {board.data.map((column) => (
        <section key={column.status.id} aria-label={column.status.name} className="w-64 shrink-0 rounded bg-slate-100 p-2 dark:bg-slate-800">
          <h3 className="mb-2 flex items-center justify-between text-xs font-semibold uppercase text-muted">
            <span className="flex min-w-0 items-center gap-1.5">
              <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full ring-1 ring-black/10" style={{ backgroundColor: column.status.bg_color || '#f3f4f6' }} />
              <span className="truncate">{column.status.name}</span>
            </span>
            <span className="rounded-full bg-surface px-2 py-0.5 tabular-nums dark:bg-slate-900" aria-label={t('orders.columnCount', { count: column.count })}>{column.count}</span>
          </h3>
          {column.orders.length === 0 ? (
            <p className="py-4 text-center text-xs text-muted">{t('orders.columnEmpty')}</p>
          ) : (
            <ul className="space-y-2">
              {column.orders.map((card) => (
                <Card key={card.id} card={card} statusId={column.status.id} statusName={column.status.name} bg={column.status.bg_color} fg={column.status.text_color} />
              ))}
            </ul>
          )}
          {column.has_more ? (
            <p className="mt-2 text-xs text-muted">{t('orders.hasMore', { shown: column.orders.length, total: column.count })}</p>
          ) : null}
        </section>
      ))}
    </div>
  )
}
