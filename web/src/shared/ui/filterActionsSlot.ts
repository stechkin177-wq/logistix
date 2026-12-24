import { useSyncExternalStore } from 'react'

/**
 * Место под кнопки страницы в строке фильтров (справа от поиска): его регистрирует FilterBar,
 * а PageHeader переносит туда кнопки, когда повторяющуюся строку заголовка убрали.
 * Нет строки фильтров - кнопки стоят над содержимым страницы.
 */
let node: HTMLElement | null = null
const listeners = new Set<() => void>()

export function registerFilterActionsSlot(el: HTMLElement | null, previous?: HTMLElement | null): void {
  // при размонтировании сбрасываем только свой узел: новый FilterBar мог успеть зарегистрироваться
  if (el === null && previous && node !== previous) return
  node = el
  listeners.forEach((l) => { l() })
}

export function useFilterActionsSlot(): HTMLElement | null {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => { listeners.delete(cb) } },
    () => node,
    () => null,
  )
}
