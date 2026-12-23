/** Шина событий клиента API: клиент не знает о React, провайдеры подписываются. */
export type ApiEvent = 'logout' | 'blocked' | 'pending' | 'rejected' | 'readonly' | 'limit'

type Listener = () => void

const listeners: Record<ApiEvent, Set<Listener>> = {
  logout: new Set(),
  blocked: new Set(),
  pending: new Set(),
  rejected: new Set(),
  readonly: new Set(),
  limit: new Set(),
}

export function onApiEvent(event: ApiEvent, listener: Listener): () => void {
  listeners[event].add(listener)
  return () => {
    listeners[event].delete(listener)
  }
}

export function emitApiEvent(event: ApiEvent): void {
  for (const listener of [...listeners[event]]) listener()
}

/** Итог запроса на изменение данных (не GET): по нему Toaster показывает уведомление, если экран своего не показал. */
export interface ApiWrite {
  method: string
  path: string
  /** Пусто - запрос удался; иначе ошибка (ApiError или сетевой сбой). */
  error?: unknown
}
const writeListeners = new Set<(write: ApiWrite) => void>()

export function onApiWrite(listener: (write: ApiWrite) => void): () => void {
  writeListeners.add(listener)
  return () => {
    writeListeners.delete(listener)
  }
}

export function emitApiWrite(write: ApiWrite): void {
  for (const listener of [...writeListeners]) listener(write)
}
