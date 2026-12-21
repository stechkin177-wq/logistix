import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { api } from '../shared/api/client'
import { Search, X } from '../shared/ui/icons'

export interface SearchItem { id: number; title: string; subtitle: string; url: string }
export interface SearchGroup { key: string; total: number; items: SearchItem[] }

export const SEARCH_MIN = 2

/** Поиск «Найти всё» по заказам, грузам, рейсам, контрагентам, технике, водителям и счетам (от двух букв). */
export function useGlobalSearch(q: string) {
  const query = q.trim()
  return useQuery({
    queryKey: ['global-search', query],
    queryFn: ({ signal }) => api.get<{ q: string; groups: SearchGroup[] }>('/search/', { q: query }, { signal }),
    enabled: query.length >= SEARCH_MIN,
    staleTime: 10_000,
  })
}

/** Значение с задержкой: запрос уходит, когда человек перестал печатать. */
function useDebounced(value: string, ms = 250) {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const id = setTimeout(() => { setDebounced(value) }, ms)
    return () => { clearTimeout(id) }
  }, [value, ms])
  return debounced
}

/** Поле «Найти всё» вверху меню. */
export function SearchField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { t } = useTranslation()
  return (
    <div className="relative px-2 pb-2">
      <Search aria-hidden="true" className="pointer-events-none absolute left-4.5 top-1/2 size-4 -translate-y-[calc(50%+4px)] text-muted" />
      <input
        type="search"
        value={value}
        onChange={(e) => { onChange(e.target.value) }}
        onKeyDown={(e) => { if (e.key === 'Escape') onChange('') }}
        placeholder={t('search.placeholder')}
        aria-label={t('search.placeholder')}
        className="h-9 w-full rounded-control border border-line bg-surface-2 pl-8 pr-8 text-sm outline-none placeholder:text-muted focus:border-brand-500 focus:bg-surface [&::-webkit-search-cancel-button]:hidden"
      />
      {value ? (
        <button
          type="button"
          onClick={() => { onChange('') }}
          aria-label={t('search.clear')}
          className="absolute right-3.5 top-1/2 inline-flex size-6 -translate-y-[calc(50%+4px)] items-center justify-center rounded text-muted hover:text-ink"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  )
}

/** Результаты поиска вместо пунктов меню: по группам, до 5 в каждой, и ссылка «Все» на список раздела. */
export function SearchResults({ query, onPick }: { query: string; onPick: () => void }) {
  const { t } = useTranslation()
  const debounced = useDebounced(query.trim())
  const { data, isFetching, isError } = useGlobalSearch(debounced)
  if (query.trim().length < SEARCH_MIN) {
    return <p className="px-3 py-2 text-xs text-muted">{t('search.minLength')}</p>
  }
  if (isError) return <p className="px-3 py-2 text-sm text-danger">{t('search.error')}</p>
  if (!data || (isFetching && data.q !== debounced)) return <p className="px-3 py-2 text-sm text-muted">{t('search.loading')}</p>
  if (data.groups.length === 0) return <p className="px-3 py-2 text-sm text-muted">{t('search.empty')}</p>
  return (
    <div className="space-y-2" aria-live="polite">
      {data.groups.map((group) => (
        <section key={group.key}>
          <h3 className="flex items-baseline justify-between px-3 pb-0.5 pt-1 text-xs font-semibold text-muted">
            <span>{t(`search.groups.${group.key}`)}</span>
            {group.total > group.items.length && listPath(group.key) ? (
              <Link to={`${listPath(group.key) ?? ''}?q=${encodeURIComponent(data.q)}`} onClick={onPick} className="font-normal text-brand-700 hover:underline dark:text-brand-100">
                {t('search.all', { count: group.total })}
              </Link>
            ) : null}
          </h3>
          <ul className="space-y-0.5">
            {group.items.map((item) => (
              <li key={item.id}>
                <Link to={item.url} onClick={onPick} className="block rounded-control px-3 py-1.5 hover:bg-surface-2">
                  <span className="block truncate text-sm text-ink">{item.title}</span>
                  {item.subtitle ? <span className="block truncate text-xs text-muted">{item.subtitle}</span> : null}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

// списки, которые берут текст поиска из адреса (?q=); у счетов такого нет - там без ссылки «Все»
const LISTS_WITH_Q = new Set(['orders', 'consignments', 'trips', 'clients', 'carriers', 'vehicles', 'drivers'])

/** Список раздела для ссылки «Все N» или null, если список не принимает поиск из адреса. */
export function listPath(key: string): string | null {
  return LISTS_WITH_Q.has(key) ? `/${key}` : null
}
