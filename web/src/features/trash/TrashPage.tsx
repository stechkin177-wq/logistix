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
import { Trash2 } from '../../shared/ui/icons'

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
      cell: (e) => (
        <WriteButton
          permission="trash.update"
          aria-label={t('trash.restoreNamed', { label: e.label || `#${String(e.id)}` })}
          disabled={restore.isPending || e.restore_blocker !== ''}
          title={e.restore_blocker !== '' ? e.restore_blocker : undefined}
          onClick={() => { restore.mutate(e) }}
        >
          {t('trash.restore')}
        </WriteButton>
      ),
    },
  ]

  return (
    <div className="space-y-3">
      <PageHeader icon={Trash2} title={t('nav.trash')} hint="trash" />
      <FilterBar
        search={<FilterItem className="w-auto"><TextField label={t('common.search')} hideLabel type="search" placeholder={t('trash.search')} value={state.q} onChange={(e) => { setState({ q: e.target.value }, { replace: true }) }} /></FilterItem>}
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
    </div>
  )
}
