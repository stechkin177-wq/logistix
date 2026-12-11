import { useSyncExternalStore } from 'react'

export interface Toast {
  id: number
  kind: 'info' | 'success' | 'warning' | 'error'
  message: string
  /** Вторая строка (приглушённая), как у TransPRO: «Его можно вернуть из корзины». */
  description?: string
  /** Ссылка действия (например, на созданный рейс). */
  action?: { label: string; to: string }
  /** Время жизни, мс (полоса внизу окошка показывает остаток). */
  duration: number
}

/** Время жизни как в TransPRO: 5 секунд; с ссылкой действия - 10. */
export const TOAST_MS = 5000
export const TOAST_ACTION_MS = 10000
/** Не больше 5 одновременно (как в TransPRO), самые старые уходят. */
export const TOAST_MAX = 5

let toasts: Toast[] = []
let nextId = 1
let pushed = 0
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
export function pushToast(kind: Toast['kind'], message: string, action?: Toast['action'], description?: string): void {
  const id = nextId++
  pushed++
  toasts = [...toasts, { id, kind, message, description, action, duration: action ? TOAST_ACTION_MS : TOAST_MS }].slice(-TOAST_MAX)
  emit()
}

/** Сколько уведомлений показано за всё время (чтобы запасное уведомление не дублировало своё). */
export const pushedCount = (): number => pushed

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
