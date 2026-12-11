import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Ellipsis, type LucideIcon } from './icons'
import { IconButton } from './IconButton'

/** Меню «⋯» с дополнительными действиями (в шапке карточки): закрывается кликом снаружи, Escape и после выбора пункта. */
export function ActionMenu({ label, children }: { label: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent) => { if (root.current && !root.current.contains(event.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', onDown)
    return () => { document.removeEventListener('mousedown', onDown) }
  }, [open])
  return (
    <span ref={root} className="relative inline-flex" onKeyDown={(event) => { if (event.key === 'Escape') setOpen(false) }}>
      <IconButton icon={Ellipsis} label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => { setOpen(!open) }} />
      {open ? (
        <div role="menu" aria-label={label} className="absolute right-0 top-full z-30 mt-1 min-w-48 rounded-control border border-line bg-surface p-1 text-sm shadow-lg">
          {children(() => { setOpen(false) })}
        </div>
      ) : null}
    </span>
  )
}

export function ActionMenuItem({ icon: Icon, danger, disabled, title, onClick, children }: {
  icon: LucideIcon
  danger?: boolean
  disabled?: boolean
  title?: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      title={title}
      onClick={onClick}
      className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${danger ? 'text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950' : 'text-ink hover:bg-surface-2'}`}
    >
      <Icon className={`size-4 ${danger ? '' : 'text-muted'}`} aria-hidden="true" />
      {children}
    </button>
  )
}
