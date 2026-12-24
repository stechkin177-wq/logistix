import type { ReportDraft } from '../../reports/api'

/** Элемент очереди: то, что не удалось отправить без связи. Лежит на телефоне (IndexedDB), переживает перезапуск. */
export type QueueItem = {
  id: string
  userId: number
  createdAt: number
  /** Сколько раз пробовали отправить. */
  attempts: number
  /** Сервер отклонил отправку: ждёт решения водителя (исправить или удалить). */
  error?: string
} & (
  | { kind: 'report'; tripId: number; tripNumber: string; submit: boolean; draft: ReportDraft; /** метка правки: пока старая уходила, могла появиться новая */ rev?: string }
  | { kind: 'photo'; tripId: number | null; docType: string; name: string; blob: Blob }
  | { kind: 'reportPhoto'; tripId: number; docType: string; name: string; blob: Blob }
)

const DB = 'logistix-driver-offline'
const STORE = 'queue'

// без IndexedDB (тесты, закрытые режимы браузера) очередь живёт в памяти до перезагрузки
const memory = new Map<string, QueueItem>()

function open(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  return new Promise((resolve) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE, { keyPath: 'id' }) }
    req.onsuccess = () => { resolve(req.result) }
    req.onerror = () => { resolve(null) }
  })
}

function wrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => { resolve(req.result) }
    req.onerror = () => { reject(req.error ?? new Error('idb')) }
  })
}

export async function putItem(item: QueueItem): Promise<void> {
  const db = await open()
  if (!db) { memory.set(item.id, item); return }
  await wrap(db.transaction(STORE, 'readwrite').objectStore(STORE).put(item))
  db.close()
}

export async function deleteItem(id: string): Promise<void> {
  const db = await open()
  if (!db) { memory.delete(id); return }
  await wrap(db.transaction(STORE, 'readwrite').objectStore(STORE).delete(id))
  db.close()
}

export async function allItems(userId: number): Promise<QueueItem[]> {
  const db = await open()
  const rows = db ? (await wrap(db.transaction(STORE, 'readonly').objectStore(STORE).getAll())) as QueueItem[] : [...memory.values()]
  db?.close()
  return rows.filter((r) => r.userId === userId).sort((a, b) => a.createdAt - b.createdAt)
}

export const newId = (): string => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${String(Date.now())}-${String(Math.random()).slice(2)}`)
