import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { onApiEvent } from '../api/events'
import { CircleAlert, CircleCheck, Info, TriangleAlert, X, type LucideIcon } from './icons'
import { dismissToast, pushToast, useToasts, type Toast } from './toast'

const EXIT_MS = 200

const LOOK: Record<Toast['kind'], { icon: LucideIcon; iconClass: string; barClass: string }> = {
  info: { icon: Info, iconClass: 'text-sky-600 dark:text-sky-400', barClass: 'bg-sky-500' },
  success: { icon: CircleCheck, iconClass: 'text-emerald-600 dark:text-emerald-400', barClass: 'bg-emerald-500' },
  warning: { icon: TriangleAlert, iconClass: 'text-amber-600 dark:text-amber-400', barClass: 'bg-amber-500' },
  error: { icon: CircleAlert, iconClass: 'text-red-600 dark:text-red-400', barClass: 'bg-red-500' },
}

/**
 * Одно уведомление (как UToast в TransPRO): белая карточка, цветной значок статуса, крестик, снизу бегущая полоса
 * остатка времени. Наведение/фокус ставят таймер и полосу на паузу; Escape закрывает.
 */
function ToastItem({ toast }: { toast: Toast }) {
  const { t } = useTranslation()
  const [closing, setClosing] = useState(false)
  const remaining = useRef(toast.duration)
  const startedAt = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const { icon: Icon, iconClass, barClass } = LOOK[toast.kind]

  const close = useCallback(() => {
    clearTimeout(timer.current)
    setClosing(true)
    timer.current = setTimeout(() => { dismissToast(toast.id) }, EXIT_MS)
  }, [toast.id])
  const resume = useCallback(() => {
    startedAt.current = Date.now()
    clearTimeout(timer.current)
    timer.current = setTimeout(close, remaining.current)
  }, [close])
  const pause = useCallback(() => {
    clearTimeout(timer.current)
    remaining.current = Math.max(500, remaining.current - (Date.now() - startedAt.current))
  }, [])
  useEffect(() => {
    resume()
    return () => { clearTimeout(timer.current) }
  }, [resume])

  return (
    <div
      role={toast.kind === 'error' ? 'alert' : 'status'}
      data-state={closing ? 'closed' : 'open'}
      data-kind={toast.kind}
      className="ui-toast pointer-events-auto relative flex items-start gap-2.5 overflow-hidden rounded-lg bg-surface p-4 text-ink shadow-lg ring-1 ring-line"
      onMouseEnter={pause}
      onMouseLeave={resume}
      onFocus={pause}
      onBlur={resume}
      onKeyDown={(event) => { if (event.key === 'Escape') close() }}
    >
      <Icon className={`mt-px size-5 shrink-0 ${iconClass}`} aria-hidden="true" />
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-medium leading-5 text-ink">{toast.message}</p>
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
        className="-m-1 inline-flex size-6 shrink-0 items-center justify-center rounded-control text-muted transition-colors hover:bg-surface-2 hover:text-ink"
      >
        <X className="size-4" aria-hidden="true" />
      </button>
      <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-1 bg-line/70">
        <div className={`ui-toast-bar size-full ${barClass}`} style={{ ['--toast-ms' as string]: `${String(toast.duration)}ms` }} />
      </div>
    </div>
  )
}

/** Контейнер уведомлений (справа вверху, как в TransPRO); сам показывает отказ сервера «только чтение» (403 subscription_readonly). */
export function Toaster() {
  const { t } = useTranslation()
  const toasts = useToasts()

  useEffect(
    () =>
      onApiEvent('readonly', () => {
        pushToast('warning', t('errors.subscriptionReadonly'))
      }),
    [t],
  )

  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      className="pointer-events-none fixed right-4 top-4 z-[60] flex w-[calc(100vw-2rem)] max-w-96 flex-col gap-2"
    >
      {toasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} />
      ))}
    </div>
  )
}
