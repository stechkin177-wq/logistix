import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { api } from '../../shared/api/client'
import { errorMessage } from '../../shared/api/errors'
import { codecs, useUrlState } from '../../shared/hooks/useUrlState'
import { Badge } from '../../shared/ui/Badge'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { DataTable, type Column } from '../../shared/ui/DataTable'
import { DateTime } from '../../shared/ui/DateTime'
import { EmptyState } from '../../shared/ui/EmptyState'
import { FilterBar, FilterItem } from '../../shared/ui/FilterBar'
import { PAGE_SIZES, Pagination, type Paginated } from '../../shared/ui/Pagination'
import { Select } from '../../shared/ui/Select'
import { ManageHeader } from './ManageHeader'

type SeatStatus = 'new' | 'done' | 'rejected'

interface SeatRequest {
  id: number
  company: number
  company_name: string
  requested_by_name: string
  seats: number
  comment: string
  status: SeatStatus
  created_at: string
  handled_at: string | null
}

const SCHEMA = {
  status: codecs.oneOf(['', 'new', 'done', 'rejected'] as const, ''),
  page: codecs.positiveInt(1),
  pageSize: codecs.choiceInt(PAGE_SIZES, 50),
}

const TONE = { new: 'warning', done: 'success', rejected: 'neutral' } as const

/** Запросы компаний на дополнительных пользователей: владелец платформы отмечает «выполнен» или «отклонён». */
export function SeatRequestsPage() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const [state, setState] = useUrlState(SCHEMA, { pageKey: 'page' })
  const list = useQuery({
    queryKey: ['platform', 'seat-requests', state],
    queryFn: ({ signal }) => api.get<Paginated<SeatRequest>>('/platform/seat-requests/', { status: state.status || undefined, page: state.page, page_size: state.pageSize }, { signal }),
  })
  const mark = useMutation({
    meta: { toast: 'toasts.platform.seatStatus' },
    mutationFn: ({ id, status }: { id: number; status: SeatStatus }) => api.patch<SeatRequest>(`/platform/seat-requests/${String(id)}/`, { status }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['platform', 'seat-requests'] }),
  })
  const columns: Column<SeatRequest>[] = [
    { key: 'when', header: t('platform.seats.when'), cell: (r) => <DateTime value={r.created_at} /> },
    { key: 'company', header: t('platform.seats.company'), cell: (r) => <span className="font-medium">{r.company_name}</span> },
    { key: 'who', header: t('platform.seats.who'), cell: (r) => r.requested_by_name || '—' },
    { key: 'seats', header: t('platform.seats.count'), align: 'right', cell: (r) => r.seats },
    { key: 'comment', header: t('platform.seats.comment'), cell: (r) => r.comment || '—' },
    { key: 'status', header: t('common.status'), cell: (r) => <Badge tone={TONE[r.status]}>{t(`platform.seats.status.${r.status}`)}</Badge> },
    {
      key: 'actions',
      header: <span className="sr-only">{t('common.actions')}</span>,
      align: 'right',
      cell: (r) => (
        <span className="flex justify-end gap-1">
          {r.status !== 'done' ? <Button variant="ghost" disabled={mark.isPending} onClick={() => { mark.mutate({ id: r.id, status: 'done' }) }}>{t('platform.seats.markDone')}</Button> : null}
          {r.status !== 'rejected' ? <Button variant="ghost" disabled={mark.isPending} onClick={() => { mark.mutate({ id: r.id, status: 'rejected' }) }}>{t('platform.seats.markRejected')}</Button> : null}
          {r.status !== 'new' ? <Button variant="ghost" disabled={mark.isPending} onClick={() => { mark.mutate({ id: r.id, status: 'new' }) }}>{t('platform.seats.reopen')}</Button> : null}
        </span>
      ),
    },
  ]
  return (
    <div className="space-y-3">
      <ManageHeader active="seats" />
      <Banner kind="info">{t('platform.seats.hint')}</Banner>
      <FilterBar canReset={state.status !== ''} onReset={() => { setState({ status: '' }) }}>
        <FilterItem>
          <Select
            label={t('common.status')} hideLabel
            value={state.status}
            placeholder={t('common.status')}
            options={(['new', 'done', 'rejected'] as const).map((k) => ({ value: k, label: t(`platform.seats.status.${k}`) }))}
            onChange={(v) => { setState({ status: v === 'new' || v === 'done' || v === 'rejected' ? v : '', page: 1 }) }}
          />
        </FilterItem>
      </FilterBar>
      {mark.isError ? <Banner kind="error">{errorMessage(mark.error, t)}</Banner> : null}
      <DataTable
        caption={t('platform.manage.tabs.seats')}
        columns={columns}
        rows={list.data?.results}
        rowKey={(r) => r.id}
        loading={list.isFetching}
        error={list.isError ? errorMessage(list.error, t) : undefined}
        onRetry={() => void list.refetch()}
        empty={<EmptyState title={t('platform.seats.empty')} />}
      />
      <Pagination page={state.page} pageSize={state.pageSize} count={list.data?.count ?? 0} onPage={(page) => { setState({ page }) }} onPageSize={(pageSize) => { setState({ pageSize }) }} />
    </div>
  )
}
