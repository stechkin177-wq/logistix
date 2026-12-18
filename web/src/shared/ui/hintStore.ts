import { useSyncExternalStore } from 'react'

/**
 * Подсказка к разделу: спрятана, открывается значком «?» в верхней строке (рядом с колокольчиком).
 * Значок виден, только когда на странице есть подсказка (PageHint регистрирует себя).
 * Открыта/закрыта - одно состояние на все разделы, запоминается в браузере.
 */
const KEY = 'logistix.hint.open'
let mounted = 0
let open = (() => { try { return localStorage.getItem(KEY) === '1' } catch { return false } })()
const listeners = new Set<() => void>()
const emit = () => { listeners.forEach((l) => { l() }) }
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }

export function registerHint(): () => void {
  mounted += 1; emit()
  return () => { mounted -= 1; emit() }
}

export function toggleHint() {
  open = !open
  try { localStorage.setItem(KEY, open ? '1' : '0') } catch { /* хранилище недоступно */ }
  emit()
}

export function useHintOpen(): boolean { return useSyncExternalStore(subscribe, () => open) }
export function useHintAvailable(): boolean { return useSyncExternalStore(subscribe, () => mounted > 0) }
