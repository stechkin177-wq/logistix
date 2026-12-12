import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'

/** Отступ панели от края экрана и зазор до якоря (px). */
const EDGE = 8
const GAP = 4
/** Минимальная высота, ниже которой панель не сжимаем (иначе прокручивать нечего). */
const MIN_HEIGHT = 120

interface Props extends Omit<HTMLAttributes<HTMLDivElement>, 'children' | 'style'> {
  open: boolean
  /** Элемент, под которым открывается панель (кнопка или обёртка поля); клик по нему не считается кликом «снаружи». */
  anchor: RefObject<HTMLElement | null>
  /** Закрытие по клику снаружи и Escape. */
  onClose: () => void
  /** Край якоря, по которому выровнена панель. */
  align?: 'start' | 'end'
  /** Предельная высота (px), дальше - прокрутка; меньше - если не хватает места на экране. */
  maxHeight?: number
  /** Ширина панели = ширине якоря (поля формы). */
  matchWidth?: boolean
  /** Закрывать по клику снаружи (у Combobox список закрывает blur поля). */
  closeOnOutside?: boolean
  /** Escape закрывает панель и не доходит до окна вокруг. */
  closeOnEscape?: boolean
  /** Оставить в DOM при закрытии (скрытой): внутри живёт состояние. */
  keepMounted?: boolean
  children: ReactNode
}

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [href], select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * Плавающая панель (выпадающее меню/список): рендерится порталом в body с position: fixed, поэтому её не обрезают
 * overflow-контейнеры (таблицы, окна с прокруткой). Координаты - от якоря; если снизу тесно, открывается вверх; высота и
 * ширина ограничены экраном; пересчёт при любой прокрутке и resize. Выше окон Dialog (z-40) и меню статуса (z-50).
 */
export function FloatingPanel({
  open, anchor, onClose, align = 'start', maxHeight = 360, matchWidth = false, closeOnOutside = true, closeOnEscape = true, keepMounted = false,
  className = '', children, ...rest
}: Props) {
  const panel = useRef<HTMLDivElement>(null)
  const [style, setStyle] = useState<CSSProperties>({ left: 0, top: 0, visibility: 'hidden' })
  const onCloseRef = useRef(onClose)
  useEffect(() => { onCloseRef.current = onClose })
  const hadFocus = useRef(false)

  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const a = anchor.current
      const p = panel.current
      if (!a || !p) return
      const r = a.getBoundingClientRect()
      const vw = document.documentElement.clientWidth
      const vh = window.innerHeight
      const width = matchWidth ? r.width : undefined
      const w = width ?? p.offsetWidth
      const chrome = p.offsetHeight - p.clientHeight // рамки
      const natural = p.scrollHeight + chrome
      const below = vh - r.bottom - GAP - EDGE
      const above = r.top - GAP - EDGE
      const up = natural > below && above > below
      const room = Math.min(maxHeight, Math.max(MIN_HEIGHT, up ? above : below))
      const left = Math.min(Math.max(EDGE, align === 'end' ? r.right - w : r.left), Math.max(EDGE, vw - EDGE - w))
      setStyle((prev) => {
        const next: CSSProperties = {
          left, width, maxHeight: room, maxWidth: vw - EDGE * 2,
          ...(up ? { bottom: vh - r.top + GAP } : { top: r.bottom + GAP }),
        }
        const same = JSON.stringify(prev) === JSON.stringify(next)
        return same ? prev : next
      })
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place)
    if (panel.current) observer?.observe(panel.current)
    if (anchor.current) observer?.observe(anchor.current)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
      observer?.disconnect()
    }
  }, [open, anchor, align, matchWidth, maxHeight])

  useEffect(() => {
    if (!open) return
    const inside = (target: EventTarget | null) =>
      target instanceof Node && ((panel.current?.contains(target) ?? false) || (anchor.current?.contains(target) ?? false))
    const onDown = (event: Event) => { if (closeOnOutside && !inside(event.target)) onCloseRef.current() }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !closeOnEscape) return
      event.stopPropagation() // закрываем панель, а не окно вокруг
      onCloseRef.current()
    }
    document.addEventListener('mousedown', onDown, true)
    document.addEventListener('touchstart', onDown, true)
    document.addEventListener('keydown', onKey, true)
    const node = panel.current
    const anchorNode = anchor.current
    const mark = () => { hadFocus.current = true }
    node?.addEventListener('focusin', mark)
    return () => {
      document.removeEventListener('mousedown', onDown, true)
      document.removeEventListener('touchstart', onDown, true)
      document.removeEventListener('keydown', onKey, true)
      node?.removeEventListener('focusin', mark)
      // фокус был внутри панели (выбрали пункт) - вернуть на якорь, иначе он пропадёт вместе с пунктом
      if (hadFocus.current) {
        hadFocus.current = false
        if (anchorNode?.matches(FOCUSABLE)) anchorNode.focus()
        else anchorNode?.querySelector<HTMLElement>(FOCUSABLE)?.focus()
      }
    }
  }, [open, anchor, closeOnOutside, closeOnEscape])

  if (!open && !keepMounted) return null
  return createPortal(
    <div ref={panel} hidden={!open} {...rest} style={{ position: 'fixed', ...style }} className={`z-[60] overflow-auto ${className}`}>
      {children}
    </div>,
    document.body,
  )
}
