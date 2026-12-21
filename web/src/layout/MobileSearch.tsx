import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SearchResults } from './GlobalSearch'
import { Search, X } from '../shared/ui/icons'

/**
 * Поиск в шапке: по нажатию на лупу поле выезжает влево поверх шапки, результаты
 * раскрываются под ним небольшой панелью; закрывается крестиком, Escape или выбором результата.
 */
export function MobileSearch() {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [shown, setShown] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const close = () => { setOpen(false); setShown(false); setQuery('') }
  useEffect(() => {
    if (!open) return
    const frame = requestAnimationFrame(() => { setShown(true); input.current?.focus() })
    return () => { cancelAnimationFrame(frame) }
  }, [open])
  return (
    <div>
      <button type="button" aria-label={t('nav.openSearch')} title={t('nav.openSearch')} onClick={() => { setOpen(true) }}
        className="grid size-9 place-items-center rounded-control text-ink hover:bg-surface-2">
        <Search className="size-5" aria-hidden="true" />
      </button>
      {open ? (
        <>
          <button type="button" tabIndex={-1} aria-hidden="true" className="fixed inset-0 top-12 z-40 bg-slate-900/20 md:top-0 md:bg-transparent" onClick={close} />
          <div className="absolute inset-y-0 right-0 z-50 flex w-full items-center justify-end bg-surface px-2 md:w-[32rem] md:max-w-full md:bg-transparent md:px-5">
            <div className={`relative h-9 origin-right transition-[width] duration-200 ease-out ${shown ? 'w-full' : 'w-9'}`}>
              <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
              <input ref={input} type="search" value={query} onChange={(e) => { setQuery(e.target.value) }}
                onKeyDown={(e) => { if (e.key === 'Escape') close() }}
                placeholder={t('search.placeholder')} aria-label={t('search.placeholder')}
                className="h-9 w-full rounded-control border border-brand-500 bg-surface-2 pl-8 pr-9 text-base outline-none placeholder:text-muted [&::-webkit-search-cancel-button]:hidden" />
              <button type="button" aria-label={t('common.close')} onClick={close} className="absolute right-1 top-1/2 inline-flex size-7 -translate-y-1/2 items-center justify-center rounded text-muted hover:text-ink">
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>
          </div>
          {query.trim() !== '' ? (
            <div className="thin-scroll fixed inset-x-2 top-13 z-50 max-h-[60vh] md:inset-x-auto md:right-5 md:top-12 md:w-[32rem] md:max-h-[70vh] overflow-y-auto rounded-card border border-line bg-surface p-2 shadow-pop">
              <SearchResults query={query} onPick={close} />
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  )
}
