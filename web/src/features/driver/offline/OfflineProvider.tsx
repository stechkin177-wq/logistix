import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useSession } from '../../../shared/auth/useSession'
import { OfflineContext } from './context'
import { discardItem, flushQueue, listQueue, retryItem } from './queue'
import type { QueueItem } from './store'

const RETRY_MS = 30_000

/** Очередь отправки водителя: при появлении связи, при открытии и каждые 30 с (пока есть что слать) отправляет сохранённое. */
export function OfflineProvider({ children }: { children: ReactNode }) {
  const { session } = useSession()
  const userId = session?.user.id ?? 0
  const qc = useQueryClient()
  const [items, setItems] = useState<QueueItem[]>([])
  const [syncing, setSyncing] = useState(false)
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine)
  const running = useRef<Promise<void> | null>(null)
  const again = useRef(false)

  const refresh = useCallback(async () => {
    if (userId) setItems(await listQueue(userId))
  }, [userId])

  /** Возвращается, когда ушло всё, что лежало в очереди к моменту вызова (или связи нет). */
  const sync = useCallback(async () => {
    if (!userId) return
    if (running.current) { again.current = true; await running.current; return }
    const work = async () => {
      setSyncing(true)
      try {
        for (let more = true; more; more = again.current) {
          again.current = false
          const result = await flushQueue(userId)
          if (result.sent > 0) await qc.invalidateQueries({ queryKey: ['driver'] })
          setOnline(!result.offline)
          if (result.offline) break
        }
      } finally {
        running.current = null
        setSyncing(false)
        await refresh()
      }
    }
    running.current = work()
    await running.current
  }, [userId, qc, refresh])

  useEffect(() => { void sync() }, [sync])
  useEffect(() => {
    const on = () => { setOnline(true); void sync() }
    const off = () => { setOnline(false) }
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [sync])
  const waiting = items.some((i) => !i.error)
  useEffect(() => {
    if (!waiting) return
    const timer = window.setInterval(() => { void sync() }, RETRY_MS)
    return () => { window.clearInterval(timer) }
  }, [waiting, sync])

  const value = useMemo(() => ({
    items, syncing, online, refresh, sync,
    discard: async (id: string) => { await discardItem(id); await refresh() },
    retry: async (id: string) => { const item = items.find((i) => i.id === id); if (item) { await retryItem(item); await refresh(); await sync() } },
  }), [items, syncing, online, refresh, sync])
  return <OfflineContext.Provider value={value}>{children}</OfflineContext.Provider>
}
