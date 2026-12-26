import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown } from './icons'

export interface StatusOption {
  id: number
  name: string
  disabled?: boolean
  title?: string
}

/** Запасной цвет плашки, когда у статуса в справочнике не задан. */
const FALLBACK_BG = '#f3f4f6'
const FALLBACK_FG = '#111827'

export function statusStyle(bg?: string, fg?: string): CSSProperties {
  return { backgroundColor: bg || FALLBACK_BG, color: fg || FALLBACK_FG }
}

/** Цветная плашка статуса (только просмотр). */
export function StatusPill({ name, bg, fg, className = '' }: { name: string; bg?: string; fg?: string; className?: string }) {
  return (
    <span
      style={statusStyle(bg, fg)}
      className={`inline-flex max-w-full items-center whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium ring-1 ring-inset ring-black/10 ${className}`}
    >
      <span className="truncate">{name}</span>
    </span>
  )
}

/**
 * Статус цветной плашкой с выпадающим списком (как в TransPRO). Пока список открыт, любой клик вне
 * него только закрывает список: строка таблицы и ссылки под курсором не срабатывают.
 */
export function StatusMenu({ name, bg, fg, options, value, onSelect, disabled, ariaLabel, className = '' }: {
  name: string
  bg?: string
  fg?: string
  options: StatusOption[]
  value: number
  onSelect: (id: number) => void
  disabled?: boolean
  ariaLabel: string
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number } | null>(null)
  const [active, setActive] = useState(-1)
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const listId = useId()

  useLayoutEffect(() => {
    if (!open || !button.current) return
    const r = button.current.getBoundingClientRect()
    const estimated = Math.min(options.length * 32 + 8, 280)
    const below = window.innerHeight - r.bottom
    setPos(below < estimated + 8 && r.top > below
      ? { left: r.left, bottom: window.innerHeight - r.top + 4 }
      : { left: r.left, top: r.bottom + 4 })
  }, [open, options.length])

  useEffect(() => {
    if (!open) return
    const inside = (target: EventTarget | null) =>
      target instanceof Node && ((button.current?.contains(target) ?? false) || (menu.current?.contains(target) ?? false))
    // клик вне списка: закрыть и поглотить, чтобы он не дошёл до строки/ссылки под курсором
    const swallow = (event: Event) => {
      if (inside(event.target)) return
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
    }
    const onScroll = (event: Event) => { if (!inside(event.target)) setOpen(false) }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); button.current?.focus() }
    }
    const close = () => { setOpen(false) }
    document.addEventListener('click', swallow, true)
    document.addEventListener('auxclick', swallow, true)
    document.addEventListener('keydown', onKey, true)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('click', swallow, true)
      document.removeEventListener('auxclick', swallow, true)
      document.removeEventListener('keydown', onKey, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [open])

  useEffect(() => {
    if (open) menu.current?.focus()
  }, [open, pos])

  const choose = (option: StatusOption) => {
    if (option.disabled) return
    setOpen(false)
    button.current?.focus()
    if (option.id !== value) onSelect(option.id)
  }

  const onMenuKey = (event: ReactKeyboardEvent) => {
    const enabled = options.map((o, i) => (o.disabled ? -1 : i)).filter((i) => i >= 0)
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const at = enabled.indexOf(active)
      const next = event.key === 'ArrowDown' ? enabled[(at + 1) % enabled.length] : enabled[(at <= 0 ? enabled.length : at) - 1]
      setActive(next ?? -1)
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      const option = options[active]
      if (option) choose(option)
    }
  }

  return (
    <>
      <button
        ref={button}
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        disabled={disabled}
        style={statusStyle(bg, fg)}
        onClick={() => {
          setActive(options.findIndex((o) => o.id === value))
          setOpen((v) => !v)
        }}
        className={`inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1.5 relative max-md:after:absolute max-md:after:-inset-y-1.5 max-md:after:inset-x-0 text-xs font-medium ring-1 ring-inset ring-black/10 transition-[filter] hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:cursor-not-allowed disabled:opacity-60 ${className}`}
      >
        <span className="truncate">{name}</span>
        <ChevronDown className="size-4 shrink-0" aria-hidden="true" />
      </button>
      {open && pos
        ? createPortal(
          <div
            ref={menu}
            id={listId}
            role="listbox"
            tabIndex={-1}
            aria-label={ariaLabel}
            aria-activedescendant={active >= 0 ? `${listId}-${String(active)}` : undefined}
            onKeyDown={onMenuKey}
            // портал: React-события всплывают к строке таблицы - выбор пункта не должен открывать запись
            onClick={(event) => { event.stopPropagation() }}
            style={{ left: pos.left, top: pos.top, bottom: pos.bottom }}
            className="fixed z-50 max-h-72 min-w-36 overflow-y-auto rounded-md border border-line bg-surface p-1 text-sm text-ink shadow-lg outline-none"
          >
            {options.map((option, index) => (
              <div
                key={option.id}
                id={`${listId}-${String(index)}`}
                role="option"
                aria-selected={option.id === value}
                aria-disabled={option.disabled || undefined}
                title={option.title}
                onClick={() => { choose(option) }}
                onMouseEnter={() => { if (!option.disabled) setActive(index) }}
                className={`flex cursor-pointer items-center justify-between gap-3 rounded px-2 py-1.5 ${index === active ? 'bg-surface-2' : ''} ${option.disabled ? 'cursor-not-allowed opacity-50' : ''}`}
              >
                <span className="truncate">{option.name}</span>
                {option.id === value ? <Check className="size-3.5 shrink-0 text-muted" aria-hidden="true" /> : null}
              </div>
            ))}
          </div>,
          document.body,
        )
        : null}
    </>
  )
}
