import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { api } from '../shared/api/client'
import { useSession } from '../shared/auth/useSession'
import { PageHeader } from '../shared/ui/PageHeader'
import { Search } from '../shared/ui/icons'
import { SearchResults } from './GlobalSearch'

type Row = Record<string, unknown>
const str = (v: unknown) => (typeof v === 'string' ? v : '')
const SOURCES: { perm: string; path: string; pick: (r: Row) => string }[] = [
  { perm: 'clients.view', path: '/clients/', pick: (r) => str(r.name).replace(/^(ТОО|ИП|АО|ООО)\s+/u, '').split(/\s+/)[0] ?? '' },
  { perm: 'vehicles.view', path: '/vehicles/', pick: (r) => str(r.plate) },
  { perm: 'drivers.view', path: '/drivers/', pick: (r) => (str(r.last_name) || str(r.full_name)).split(/\s+/)[0] ?? '' },
  { perm: 'orders.view', path: '/orders/', pick: (r) => str(r.number).split('-').pop() ?? '' },
]

/** Примеры запроса - из первых записей доступных разделов (клиент, госномер, водитель, номер заказа). */
function useExamples() {
  const { hasPermission } = useSession()
  const allowed = SOURCES.filter((s) => hasPermission(s.perm))
  return useQuery({
    queryKey: ['search', 'examples', allowed.map((s) => s.path)],
    queryFn: async ({ signal }) => {
      const res = await Promise.allSettled(allowed.map((s) => api.get<{ results: Row[] }>(s.path, { page_size: 1 }, { signal })))
      return res.flatMap((r, i) => {
        const first = r.status === 'fulfilled' ? r.value.results[0] : undefined
        const word = first ? allowed[i]?.pick(first) ?? '' : ''
        return word.length >= 2 ? [word] : []
      })
    },
    staleTime: 5 * 60_000,
  })
}

/** «Поиск» на телефоне: отдельный экран со строкой «Найти всё», примерами и найденным по разделам. */
export function SearchPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { input.current?.focus() }, [])
  const examples = useExamples().data ?? []
  return (
    <div className="space-y-3">
      <PageHeader title={t('nav.search')} back={{ to: '/', label: t('common.back') }} />
      <div className="relative">
        <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
        <input ref={input} type="search" value={query} onChange={(e) => { setQuery(e.target.value) }}
          placeholder={t('search.placeholder')} aria-label={t('search.placeholder')}
          className="h-12 w-full rounded-control border-2 border-brand-500 bg-surface pl-9 pr-3 text-base outline-none placeholder:text-muted" />
      </div>
      {query.trim() === '' ? (
        examples.length > 0 ? (
          <div className="space-y-2">
            <p className="text-sm text-muted">{t('nav.searchHint')}</p>
            <div className="flex flex-wrap gap-2">
              {examples.map((e) => (
                <button key={e} type="button" onClick={() => { setQuery(e) }} className="h-10 rounded-control border border-line bg-surface px-3 text-sm font-semibold text-ink shadow-sm">{e}</button>
              ))}
            </div>
          </div>
        ) : null
      ) : (
        <div className="rounded-card border border-line bg-surface p-2">
          <SearchResults query={query} onPick={() => { void navigate(-1) }} />
        </div>
      )}
    </div>
  )
}
