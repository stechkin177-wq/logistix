import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { onApiEvent } from '../api/events'
import { CircleAlert, CircleCheck, Info, TriangleAlert, X, type LucideIcon } from './icons'
import { dismissToast, pushToast, useToasts, type Toast } from './toast'
import { useWriteToasts } from './writeToasts'

const EXIT_MS = 200
const GAP = 16
const FIRST_HEIGHT = 52
const SWIPE_PX = 50

/** Цвета типов как у TransPRO (Nuxt UI): success - green-500, error - red-500, warning - yellow-500, info - blue-500. */
const LOOK: Record<Toast['kind'], { icon: LucideIcon; iconClass: string; barClass: string }> = {
  info: { icon: Info, iconClass: 'text-blue-500', barClass: 'bg-blue-500' },
  success: { icon: CircleCheck, iconClass: 'text-green-500', barClass: 'bg-green-500' },
  warning: { icon: TriangleAlert, iconClass: 'text-yellow-500', barClass: 'bg-yellow-500' },
  error: { icon: CircleAlert, iconClass: 'text-red-500', barClass: 'bg-red-500' },
}

/**
 * Одно уведомление (как UToast в TransPRO): белая карточка, значок статуса, заголовок и необязательное описание, крестик,
 * снизу полоса остатка времени. Пауза (наведение на стек, фокус, окно в фоне) приходит снаружи и общая для всех уведомлений:
 * таймер и полоса стоят и продолжают с места остановки. Escape и свайп вправо (на телефоне) закрывают.
 */
function ToastItem({ toast, offset, height, paused, onHeight }: { toast: Toast; offset: number; height: number; paused: boolean; onHeight: (id: number, h: number) => void }) {
  const { t } = useTranslation()
  const [closing, setClosing] = useState(false)
  const [swipeX, setSwipeX] = useState<number | null>(null)
  const el = useRef<HTMLDivElement>(null)
  const swipeStart = useRef<number | null>(null)
  const remaining = useRef(toast.duration)
  const startedAt = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const exitTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const { icon: Icon, iconClass, barClass } = LOOK[toast.kind]

  const close = useCallback(() => {
    clearTimeout(timer.current)
    clearTimeout(exitTimer.current)
    setClosing(true)
    exitTimer.current = setTimeout(() => { dismissToast(toast.id) }, EXIT_MS)
  }, [toast.id])
  useEffect(() => () => { clearTimeout(exitTimer.current) }, [])

  useLayoutEffect(() => {
    const node = el.current
    if (!node) return
    const report = () => {
      onHeight(toast.id, node.offsetHeight)
    }
    report()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(report)
    observer.observe(node)
    return () => { observer.disconnect() }
  }, [toast.id, onHeight])

  useEffect(() => {
    if (closing || paused) return
    startedAt.current = Date.now()
    timer.current = setTimeout(close, Math.max(0, remaining.current))
    return () => {
      clearTimeout(timer.current)
      remaining.current -= Date.now() - startedAt.current
    }
  }, [paused, closing, close])

  const onPointerDown = (event: React.PointerEvent) => {
    if (event.pointerType === 'mouse') return
    swipeStart.current = event.clientX
  }
  const onPointerMove = (event: React.PointerEvent) => {
    if (swipeStart.current === null) return
    setSwipeX(Math.max(0, event.clientX - swipeStart.current))
  }
  const onPointerEnd = () => {
    const dx = swipeX ?? 0
    swipeStart.current = null
    setSwipeX(null)
    if (dx > SWIPE_PX) close()
  }

  return (
    <div
      ref={el}
      role={toast.kind === 'error' ? 'alert' : 'status'}
      data-state={closing ? 'closed' : 'open'}
      data-kind={toast.kind}
      data-swiping={swipeX !== null}
      style={{ ['--toast-y' as string]: `${String(offset)}px`, ['--toast-sx' as string]: `${String(swipeX ?? 0)}px`, ['--toast-h' as string]: `${String(height)}px`, touchAction: 'pan-y' }}
      className="ui-toast pointer-events-auto absolute inset-x-0 top-0 flex items-start gap-2.5 overflow-hidden rounded-lg bg-surface p-4 text-ink shadow-lg ring-1 ring-line"
      onKeyDown={(event) => { if (event.key === 'Escape') close() }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
    >
      <Icon className={`size-5 shrink-0 ${iconClass}`} aria-hidden="true" />
      <div className="w-0 min-w-0 flex-1 text-sm">
        <p className="font-medium leading-5 text-ink">{toast.message}</p>
        {toast.description ? <p className="leading-5 text-muted">{toast.description}</p> : null}
        {toast.action ? (
          <Link to={toast.action.to} onClick={close} className="mt-1 inline-block font-medium text-brand-600 hover:text-brand-700 dark:text-brand-300">
            {toast.action.label}
          </Link>
        ) : null}
      </div>
      <button
        type="button"
        aria-label={t('common.close')}
        title={t('common.close')}
        onClick={close}
        className="inline-flex size-5 shrink-0 items-center justify-center text-muted transition-colors hover:text-ink"
      >
        <X className="size-5" aria-hidden="true" />
      </button>
      <div aria-hidden="true" data-testid="toast-track" className="absolute inset-x-0 bottom-0 h-1 overflow-hidden rounded-full bg-line">
        <div
          data-testid="toast-bar"
          data-paused={paused}
          className={`ui-toast-bar size-full rounded-full ${barClass}`}
          style={{ ['--toast-ms' as string]: `${String(toast.duration)}ms` }}
        />
      </div>
    </div>
  )
}

/**
 * Контейнер уведомлений (справа вверху, как в TransPRO): новое сверху, старые ниже с шагом «высота + 16px», до 5 штук.
 * Наведение на стек (включая промежутки), фокус внутри или окно в фоне ставят на паузу ВСЕ уведомления сразу.
 * Сам показывает отказ сервера «только чтение» (403 subscription_readonly).
 */
export function Toaster() {
  const { t } = useTranslation()
  const toasts = useToasts()
  useWriteToasts()
  const [hover, setHover] = useState(false)
  const [focusIn, setFocusIn] = useState(false)
  const [blurred, setBlurred] = useState(false)
  const [heights, setHeights] = useState<Record<number, number>>({})

  useEffect(
    () =>
      onApiEvent('readonly', () => {
        pushToast('warning', t('errors.subscriptionReadonly'))
      }),
    [t],
  )
  useEffect(() => {
    const onBlur = () => { setBlurred(true) }
    const onFocus = () => { setBlurred(false) }
    window.addEventListener('blur', onBlur)
    window.addEventListener('focus', onFocus)
    return () => {
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('focus', onFocus)
    }
  }, [])

  const onHeight = useCallback((id: number, h: number) => {
    setHeights((prev) => (prev[id] === h ? prev : { ...prev, [id]: h }))
  }, [])

  const ordered = [...toasts].reverse()
  const placed = ordered.reduce<{ toast: Toast; top: number; height: number }[]>((acc, toast) => {
    const prev = acc.at(-1)
    acc.push({ toast, top: prev ? prev.top + prev.height + GAP : 0, height: heights[toast.id] ?? FIRST_HEIGHT })
    return acc
  }, [])
  const last = placed.at(-1)
  const total = last ? last.top + last.height : 0
  const paused = hover || focusIn || blurred

  // в body, вне контекстов наложения страницы: уведомление видно и поверх открытых окон и панелей (их z-40)
  return createPortal(
    <div
      aria-live="polite"
      aria-atomic="false"
      data-testid="toaster"
      style={{ height: total }}
      className="fixed right-4 top-4 z-[100] w-[calc(100%-2rem)] sm:w-96"
      onPointerEnter={(event) => { if (event.pointerType !== 'touch') setHover(true) }}
      onPointerLeave={() => { setHover(false) }}
      onFocus={() => { setFocusIn(true) }}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFocusIn(false) }}
    >
      {placed.map(({ toast, top, height }) => (
        <ToastItem key={toast.id} toast={toast} offset={top} height={height} paused={paused} onHeight={onHeight} />
      ))}
    </div>,
    document.body,
  )
}
