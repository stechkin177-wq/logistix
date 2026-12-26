import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { X } from './icons'

/** Длительность анимации закрытия (мс): окно остаётся в DOM, пока не доиграет ui-*[data-state=closed] из index.css. */
export const OVERLAY_EXIT_MS = 200

/** Анимация доступна: есть Web Animations (нет в jsdom - тесты видят мгновенное закрытие) и не включено «уменьшить движение». */
function canAnimate(): boolean {
  return typeof Element !== 'undefined' && typeof Element.prototype.animate === 'function' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

const TYPED = 'textarea, input:not([type]), input[type="text"], input[type="tel"], input[type="email"], input[type="number"], input[type="password"], input[type="url"]'

export interface OverlayProps {
  open: boolean
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  /** Нельзя закрыть Escape/кликом по фону (идёт сохранение). */
  busy?: boolean
  /** ARIA-роль: alertdialog для подтверждений. */
  role?: 'dialog' | 'alertdialog'
  width?: string
  /** Dialog на телефоне - во весь экран (длинные формы). */
  fullOnMobile?: boolean
}

/**
 * Доступное модальное окно: role=dialog + aria-modal, Escape закрывает, Tab зациклен внутри,
 * фокус при открытии уходит в окно, при закрытии возвращается на элемент, открывший его.
 */
export function Overlay({
  open, title, onClose, children, footer, busy = false, role = 'dialog', width, fullOnMobile = false,
}: OverlayProps) {
  const { t } = useTranslation()
  const titleId = useId()
  const panel = useRef<HTMLDivElement>(null)
  const backdrop = useRef<HTMLDivElement>(null)
  /** В окне набрали текст: случайный щелчок мимо его уже не закрывает (крестик и «Отмена» закрывают). */
  const typed = useRef(false)
  const openRef = useRef(open)
  useEffect(() => { openRef.current = open })
  const returnTo = useRef<Element | null>(null)
  // окно остаётся в DOM на время анимации закрытия (состояние выводится при рендере, чтобы не было кадра без окна)
  const [prevOpen, setPrevOpen] = useState(open)
  const [leaving, setLeaving] = useState(false)
  if (open !== prevOpen) {
    setPrevOpen(open)
    setLeaving(!open && canAnimate())
  }
  // Окно, которое родитель убрал из дерева, не дожидаясь закрытия (`{x ? <Dialog open /> : null}`): оставляем его
  // статичную копию на время анимации закрытия, чтобы и такие окна закрывались плавно.
  useLayoutEffect(() => () => {
    const node = backdrop.current
    if (!openRef.current || !node?.isConnected || !canAnimate()) return
    const ghost = node.cloneNode(true) as HTMLElement
    ghost.setAttribute('inert', '')
    ghost.setAttribute('aria-hidden', 'true')
    ghost.querySelectorAll('[data-state]').forEach((el) => { el.setAttribute('data-state', 'closed') })
    ghost.setAttribute('data-state', 'closed')
    ghost.classList.add('pointer-events-none')
    document.body.appendChild(ghost)
    setTimeout(() => { ghost.remove() }, OVERLAY_EXIT_MS)
  }, [])
  useEffect(() => {
    if (!leaving) return
    const id = setTimeout(() => { setLeaving(false) }, OVERLAY_EXIT_MS)
    return () => { clearTimeout(id) }
  }, [leaving])

  useEffect(() => {
    if (!open) return
    typed.current = false
    returnTo.current = document.activeElement
    const root = panel.current
    const first = root?.querySelector<HTMLElement>('[data-autofocus]') ?? root?.querySelector<HTMLElement>(FOCUSABLE)
    ;(first ?? root)?.focus()
    return () => {
      const target = returnTo.current
      if (target instanceof HTMLElement && target.isConnected) target.focus()
    }
  }, [open])

  if (!open && !leaving) return null
  const state = open ? 'open' : 'closed'

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!open) return
    if (event.key === 'Escape') {
      event.stopPropagation() // вложенное окно закрывается первым
      if (!busy) onClose()
      return
    }
    if (event.key !== 'Tab' || !panel.current) return
    const items = Array.from(panel.current.querySelectorAll<HTMLElement>(FOCUSABLE))
    if (items.length === 0) {
      event.preventDefault()
      return
    }
    const firstItem = items[0]
    const lastItem = items[items.length - 1]
    const active = document.activeElement
    if (event.shiftKey && (active === firstItem || active === panel.current)) {
      event.preventDefault()
      lastItem?.focus()
    } else if (!event.shiftKey && active === lastItem) {
      event.preventDefault()
      firstItem?.focus()
    }
  }

  return createPortal(
    <div
      ref={backdrop}
      data-state={state}
      className={`ui-overlay fixed inset-0 z-40 flex bg-slate-200/60 backdrop-blur-[2px] dark:bg-black/55 ${open ? '' : 'pointer-events-none'} items-end justify-center sm:items-center sm:p-3`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy && !typed.current) onClose()
      }}
    >
      <div
        ref={panel}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onInput={(event) => { if (event.target instanceof Element && event.target.matches(TYPED)) typed.current = true }}
        onKeyDown={onKeyDown}
        data-state={state}
        className={`ui-dialog flex max-h-full w-full flex-col rounded-t-card bg-surface text-ink shadow-pop outline-none sm:rounded-card ${width ?? 'max-w-md'} ${fullOnMobile ? 'max-sm:h-full max-sm:rounded-none' : ''}`}
      >
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 id={titleId} className="text-base font-semibold">
            {title}
          </h2>
          <button
            type="button"
            aria-label={t('common.close')}
            disabled={busy}
            onClick={onClose}
            className="inline-flex size-8 max-md:size-10 items-center justify-center rounded-control text-muted hover:bg-surface-2 hover:text-ink disabled:opacity-50"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
        <div className="thin-scroll min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
        {footer ? (
          <div className="flex flex-wrap justify-end gap-2 border-t border-line px-4 py-3">
            {footer}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  )
}
