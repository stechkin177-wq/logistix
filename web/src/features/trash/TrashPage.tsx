import { useState } from 'react'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { api } from '../../shared/api/client'
import { errorMessage } from '../../shared/api/errors'
import { usePageFallback } from '../../shared/hooks/usePageFallback'
import { codecs, useUrlState } from '../../shared/hooks/useUrlState'
import { Button } from '../../shared/ui/Button'
import { DataTable, type Column } from '../../shared/ui/DataTable'
import { DateTime } from '../../shared/ui/DateTime'
import { EmptyState } from '../../shared/ui/EmptyState'
import { FilterBar, FilterItem } from '../../shared/ui/FilterBar'
import { PAGE_SIZES, Pagination, type Paginated } from '../../shared/ui/Pagination'
import { Select } from '../../shared/ui/Select'
import { TextField } from '../../shared/ui/TextField'
import { pushToast } from '../../shared/ui/toast'
import { WriteButton } from '../../shared/ui/WriteButton'
import { PageHeader } from '../../shared/ui/PageHeader'
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog'
import { ArchiveRestore, Trash2 } from '../../shared/ui/icons'

export const TRASH_CODES = ['clients', 'carriers', 'orders', 'consignments', 'trips', 'vehicles', 'drivers', 'payments', 'order_services', 'contracts', 'documents'] as const

interface TrashEntry {
  code: string
  id: number
  label: string
  /** Вторая строка: БИН, номер заказа, счёт и сумма с валютой. */
  subtitle: string
  deleted_at: string
  /** Почему запись сейчас нельзя восстановить (пусто - можно). */
  restore_blocker: string
}

type TrashPageData = Paginated<TrashEntry> & { counts?: Record<string, number> }

const SCHEMA = {
  q: codecs.string(''),
  code: codecs.oneOf(['', ...TRASH_CODES] as const, ''),
  page: codecs.positiveInt(1),
  pageSize: codecs.choiceInt(PAGE_SIZES, 50),
}

/** Тип объекта корзины: известные коды - через i18n, незнакомый показывается как есть. */
function useTypeLabel() {
  const { t, i18n } = useTranslation()
  return (code: string) => (i18n.exists(`trash.types.${code}`) ? t(`trash.types.${code}`) : code)
}

/** Корзина: удалённые объекты по типам, восстановление (trash.update + право типа проверяет сервер). */
export function TrashPage() {
  const { t } = useTranslation()
  const typeLabel = useTypeLabel()
  const qc = useQueryClient()
  const [state, setState] = useUrlState(SCHEMA, { pageKey: 'page' })
  const list = useQuery({
    queryKey: ['trash', 'list', state],
    queryFn: ({ signal }) =>
      api.get<TrashPageData>('/trash/', { code: state.code, q: state.q, page: state.page, page_size: state.pageSize }, { signal }),
    placeholderData: keepPreviousData,
  })
  usePageFallback(list.error, state.page, () => { setState({ page: 1 }) })

  const counts = list.data?.counts

  const restore = useMutation({
    mutationFn: (entry: TrashEntry) => api.post<{ code: string; id: number; label: string }>(`/trash/${entry.code}/${String(entry.id)}/restore/`),
    onSuccess: async (_, entry) => {
      pushToast('success', t('trash.restored', { label: entry.label || `#${String(entry.id)}` }))
      // восстановленный объект возвращается в свои списки
      await Promise.all(
        ['trash', entry.code, 'dashboard', 'orders', 'consignments', 'trips', 'finance'].map((key) => qc.invalidateQueries({ queryKey: [key] })),
      )
    },
    // 409 (конфликт / blocker) - текст сервера как есть; 404 - уже восстановлен или удалён навсегда
    onError: async (error) => {
      pushToast('error', errorMessage(error, t))
      await qc.invalidateQueries({ queryKey: ['trash'] })
    },
  })

  // что убираем навсегда: одна запись или всё показанное в корзине; спрашиваем подтверждение
  const [purging, setPurging] = useState<TrashEntry | 'all' | null>(null)
  const name = (e: TrashEntry) => e.label || `#${String(e.id)}`
  const total = list.data?.count ?? 0
  const filtered = state.code !== '' || state.q !== ''
  const purge = useMutation({
    mutationFn: async (what: TrashEntry | 'all') => {
      if (what !== 'all') { await api.delete(`/trash/${what.code}/${String(what.id)}/`); return null }
      return api.post<{ purged: number; kept: number }>('/trash/empty/', { code: state.code, q: state.q })
    },
    onSuccess: async (result, what) => {
      setPurging(null)
      if (what !== 'all') pushToast('success', t('trash.purged', { label: name(what) }))
      else if (result) pushToast(result.kept > 0 ? 'warning' : 'success', result.kept > 0 ? t('trash.emptiedPart', result) : t('trash.emptied', result))
      await qc.invalidateQueries({ queryKey: ['trash'] })
    },
    onError: async () => { await qc.invalidateQueries({ queryKey: ['trash'] }) },
  })
  const ask = (what: TrashEntry | 'all') => { purge.reset(); setPurging(what) }
  const actions = (e: TrashEntry) => (
    <span className="inline-flex shrink-0 items-center gap-1">
      <WriteButton
        permission="trash.update"
        variant="ghost"
        icon={ArchiveRestore}
        aria-label={t('trash.restoreNamed', { label: name(e) })}
        disabled={restore.isPending || e.restore_blocker !== ''}
        title={e.restore_blocker !== '' ? e.restore_blocker : t('trash.restore')}
        onClick={() => { restore.mutate(e) }}
      />
      <WriteButton permission="trash.delete" variant="dangerGhost" icon={Trash2} aria-label={t('trash.purgeNamed', { label: name(e) })} title={t('trash.purge')} onClick={() => { ask(e) }} />
    </span>
  )

  const columns: Column<TrashEntry>[] = [
    { key: 'type', header: t('trash.type'), cell: (e) => typeLabel(e.code) },
    {
      key: 'label',
      header: t('trash.object'),
      cell: (e) => (
        <div>
          <div className="font-medium">{e.label || `#${String(e.id)}`}</div>
          {e.subtitle !== '' && <div className="text-xs text-muted">{e.subtitle}</div>}
        </div>
      ),
    },
    { key: 'deleted', header: t('trash.deletedAt'), cell: (e) => <DateTime value={e.deleted_at} /> },
    {
      key: 'note',
      header: t('trash.note'),
      cell: (e) => (e.restore_blocker !== '' ? <span className="text-xs text-amber-700 dark:text-amber-300">{e.restore_blocker}</span> : null),
    },
    {
      key: 'actions',
      header: <span className="sr-only">{t('common.actions')}</span>,
      align: 'right',
      cell: actions,
    },
  ]

  return (
    <div className="space-y-3">
      <PageHeader icon={Trash2} title={t('nav.trash')} hint="trash" />
      <FilterBar
        search={<div className="flex w-full min-w-0 items-end gap-2 md:contents"><div className="min-w-0 flex-1 md:flex-[2_1_12rem] [&_[data-search]]:w-full!"><TextField label={t('common.search')} hideLabel type="search" placeholder={t('trash.search')} value={state.q} onChange={(e) => { setState({ q: e.target.value }, { replace: true }) }} /></div>
          <span className="shrink-0 md:order-last"><WriteButton permission="trash.delete" variant="dangerGhost" icon={Trash2} disabled={total === 0} aria-label={filtered ? t('trash.emptyFound') : t('trash.emptyAll')} title={filtered ? t('trash.emptyFound') : t('trash.emptyAll')} onClick={() => { ask('all') }} /></span></div>}
        canReset={state.code !== '' || state.q !== ''}
        onReset={() => { setState({ code: '', q: '' }) }}
      >
        <FilterItem className="w-52">
          <Select
            label={t('trash.type')} hideLabel
            value={state.code}
            placeholder={t('trash.type')}
            options={TRASH_CODES.filter((c) => counts === undefined || c in counts).map((c) => ({
              value: c,
              label: counts?.[c] !== undefined ? `${typeLabel(c)} (${String(counts[c])})` : typeLabel(c),
            }))}
            onChange={(v) => { setState({ code: TRASH_CODES.find((c) => c === v) ?? '' }) }}
          />
        </FilterItem>
      </FilterBar>
      <DataTable
        caption={t('nav.trash')}
        columns={columns}
        rows={list.data?.results}
        rowKey={(e) => `${e.code}:${String(e.id)}`}
        mobileRow={(e) => (
          <div className="flex items-center gap-2 py-1">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">{name(e)}</span>
              <span className="block truncate text-[13px] text-muted">{[typeLabel(e.code), e.subtitle].filter(Boolean).join(' · ')}</span>
              {e.restore_blocker !== '' ? <span className="block text-xs text-amber-700 dark:text-amber-300">{e.restore_blocker}</span> : null}
            </span>
            {actions(e)}
          </div>
        )}
        loading={list.isFetching}
        error={list.isError ? errorMessage(list.error, t) : undefined}
        onRetry={() => void list.refetch()}
        empty={
          state.code !== '' || state.q !== '' ? (
            <EmptyState title={t('common.noResults')}>
              <Button onClick={() => { setState({ code: '', q: '' }) }}>{t('common.reset')}</Button>
            </EmptyState>
          ) : (
            <EmptyState title={t('trash.empty')} hint={t('trash.emptyHint')} />
          )
        }
      />
      <Pagination page={state.page} pageSize={state.pageSize} count={list.data?.count ?? 0} onPage={(page) => { setState({ page }) }} onPageSize={(pageSize) => { setState({ pageSize }) }} />
      <ConfirmDialog
        open={purging !== null}
        danger
        title={purging === 'all' ? t(filtered ? 'trash.emptyFoundTitle' : 'trash.emptyTitle') : t('trash.purgeTitle')}
        message={purging === null ? '' : purging === 'all' ? t('trash.emptyConfirm', { count: total }) : t('trash.purgeConfirm', { label: name(purging) })}
        confirmLabel={purging === 'all' && !filtered ? t('trash.emptyAll') : t('trash.purge')}
        busy={purge.isPending}
        error={purge.isError ? errorMessage(purge.error, t) : undefined}
        onConfirm={() => { if (purging !== null) purge.mutate(purging) }}
        onCancel={() => { setPurging(null) }}
      />
    </div>
  )
}
