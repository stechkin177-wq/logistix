import { createContext, useContext } from 'react'
import type { QueueItem } from './store'

export interface OfflineState {
  items: QueueItem[]
  syncing: boolean
  online: boolean
  /** Прочитать очередь заново (после постановки в очередь). */
  refresh: () => Promise<void>
  /** Отправить сейчас. */
  sync: () => Promise<void>
  discard: (id: string) => Promise<void>
  retry: (id: string) => Promise<void>
}

export const OfflineContext = createContext<OfflineState | null>(null)

export function useOffline(): OfflineState {
  const ctx = useContext(OfflineContext)
  if (!ctx) throw new Error('OfflineProvider отсутствует')
  return ctx
}
