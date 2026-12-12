import { useRef, useState, type ReactNode } from 'react'
import { FloatingPanel } from '../../../shared/ui/FloatingPanel'

export const TOOL_BTN =
  'inline-flex h-8 min-w-8 items-center justify-center gap-1 rounded-md px-1.5 text-[13px] text-ink transition-colors hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-40 aria-pressed:bg-brand-50 aria-pressed:text-brand-700 dark:aria-pressed:bg-white/10 dark:aria-pressed:text-brand-100'

export const MENU_ITEM =
  'flex w-full items-center justify-between gap-3 rounded-md px-2.5 py-1.5 text-left text-[13px] text-ink hover:bg-surface-2 focus:bg-surface-2 focus:outline-none disabled:cursor-not-allowed disabled:opacity-40'

export const MENU_PANEL = 'flex min-w-48 flex-col gap-0.5 rounded-card border border-line bg-surface p-1 shadow-pop'

/** Выпадающее меню панели инструментов: закрывается кликом вне, Escape и после выбора пункта. */
export function Dropdown({
  label, trigger, children, align = 'left', title,
}: {
  label: string
  trigger: ReactNode
  children: (close: () => void) => ReactNode
  align?: 'left' | 'right'
  title?: string
}) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={title ?? label}
        className={TOOL_BTN}
        // фокус остаётся в тексте: иначе выделение в редакторе пропадёт до выбора пункта
        onMouseDown={(e) => { e.preventDefault() }}
        onClick={() => { setOpen(!open) }}
      >
        {trigger}
      </button>
      <FloatingPanel open={open} anchor={box} onClose={() => { setOpen(false) }} align={align === 'right' ? 'end' : 'start'} role="menu" aria-label={label} className={MENU_PANEL}>
        {children(() => { setOpen(false) })}
      </FloatingPanel>
    </div>
  )
}
