import { useSyncExternalStore } from 'react'

export interface Toast {
  id: number
  kind: 'info' | 'success' | 'warning' | 'error'
  message: string
  /** Ссылка действия (например, на созданный рейс). */
  action?: { label: string; to: string }
  /** Время жизни, мс (полоса внизу окошка показывает остаток). */
  duration: number
}

/** Время жизни как в TransPRO: 5 секунд; с ссылкой действия - 10. */
export const TOAST_MS = 5000
export const TOAST_ACTION_MS = 10000

let toasts: Toast[] = []
let nextId = 1
const subscribers = new Set<() => void>()

function emit(): void {
  for (const fn of subscribers) fn()
}

export function dismissToast(id: number): void {
  toasts = toasts.filter((t) => t.id !== id)
  emit()
}

/**
 * Показывает уведомление (справа вверху, на 5 секунд, с ссылкой - на 10). message и action.label - уже переведённый текст.
 * Закрытие по таймеру и анимацию выхода ведёт сам Toaster (с паузой при наведении), здесь только очередь.
 */
export function pushToast(kind: Toast['kind'], message: string, action?: Toast['action']): void {
  const id = nextId++
  toasts = [...toasts, { id, kind, message, action, duration: action ? TOAST_ACTION_MS : TOAST_MS }].slice(-4)
  emit()
}

export function useToasts(): Toast[] {
  return useSyncExternalStore(
    (fn) => {
      subscribers.add(fn)
      return () => {
        subscribers.delete(fn)
      }
    },
    () => toasts,
  )
}
