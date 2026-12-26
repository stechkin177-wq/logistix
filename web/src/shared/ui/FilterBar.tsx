import { useRef, useState, type ReactNode, type SyntheticEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from './Button'
import { SlidersHorizontal } from './icons'
import { registerFilterActionsSlot } from './filterActionsSlot'

/** Строка фильтров: поля переносятся на узких экранах; «Сбросить» очищает всё. */
export function FilterBar({
  children, onReset, canReset = true, actions, search, phone,
}: {
  /** Телефон: всю панель открывает значок страницы - 'closed' не видна, 'open' сразу со всеми полями. */
  phone?: 'open' | 'closed'
  children?: ReactNode
  /** Поле поиска: на телефоне остаётся на виду, остальные фильтры - под кнопкой «Фильтры». */
  search?: ReactNode
  onReset?: () => void
  canReset?: boolean
  actions?: ReactNode
}) {
  const { t } = useTranslation()
  // на телефоне поля фильтров свёрнуты под кнопку: список виден сразу, без прокрутки через все поля
  const [open, setOpen] = useState(false)
  const slotRef = useRef<HTMLElement | null>(null)
  return (
    <form
      role="search"
      onSubmit={(event: SyntheticEvent) => {
        event.preventDefault()
      }}
      className={`${phone === 'closed' ? 'max-md:hidden ' : ''}md:sticky md:top-0 md:z-20 flex flex-wrap items-end gap-3 rounded-card border border-line bg-surface p-3 shadow-card`}
    >
      {search}
      {phone ? null : <Button className="h-8! gap-1! px-2.5! text-xs! md:hidden" icon={SlidersHorizontal} aria-expanded={open} onClick={() => { setOpen(!open) }}>
        {t('common.filters')}
      </Button>}
      <div className={open || phone ? 'contents' : 'hidden md:contents'}>
        {children}
        {onReset ? (
          <Button onClick={onReset} disabled={!canReset}>
            {t('common.reset')}
          </Button>
        ) : null}
      </div>
      <div
        ref={(el) => {
          if (el) { slotRef.current = el; registerFilterActionsSlot(el) } else { registerFilterActionsSlot(null, slotRef.current); slotRef.current = null }
        }}
        className="ml-auto flex shrink-0 flex-wrap items-end justify-end gap-2 empty:hidden max-sm:w-full max-sm:[&>*]:min-w-min max-sm:[&>*]:flex-1"
      >
        {actions}
      </div>
    </form>
  )
}

/**
 * Обёртка поля фильтра: поля растягиваются и делят свободную ширину панели поровну (поиск шире остальных);
 * className задаёт лишь порядок величины: w-auto - поиск, остальное - обычное поле.
 */
export function FilterItem({ children, className = 'w-44' }: { children: ReactNode; className?: string }) {
  const grow = className.includes('w-auto') ? 'flex-[2_1_12rem]' : 'flex-[1_1_7rem]'
  return <div className={`min-w-0 ${grow} max-sm:w-full max-sm:flex-none [&_[data-search]]:w-full!`}>{children}</div>
}
